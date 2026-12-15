import { Hono } from 'hono';
import { base64url, decoder, treeEntries, SHA1_RE, type ObjectMapping } from '@permahub/shared';
import { ContractError, enumeration, opaqueId, optional, strictObject, text } from '@permahub/shared/contracts/v2';
import { HttpError, catalog, repoStub, rpc, verifyObject, type Env } from '../../core';
import {
  authenticateRequest,
  ControlError,
  currentPrincipal,
  executePrivateQuery,
  resourceAccount,
} from '../control-plane/commands';
import { attachResourceAuthority, legacyBucketPolicy, liveResourcePredicate, resourcePermission } from './policy';
import { consumeEgress } from '../products/quota';
import { staticBucketAssets, validateStaticOutputDirectory } from './static-bucket';
import { MAX_SITE_CHUNKED_BYTES } from '../products/site-assets';

const readPayload = strictObject({
  repo: text(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/, 100),
  kind: enumeration(['refs', 'object', 'static-assets'] as const),
  sha: optional(text(SHA1_RE, 40)),
  ref: optional(text(/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/, 139)),
  directory: optional(text(/^[A-Za-z0-9_~][A-Za-z0-9._/~+@-]{0,255}$/, 256)),
});
export interface GitReadPorts {
  readObject?: (env: Env, sha: string) => Promise<{ mapping: ObjectMapping; data: Uint8Array }>;
  readRefs?: (env: Env, owner: string, repo: string) => Promise<{ refs: Record<string, string>; head: string }>;
}
// Request-local work counters. Never share a positive authorization between requests.
export class GitReadBudget {
  private remaining: { owners: number; repositories: number; objects: number; bytes: number };
  constructor(bytes = 64 * 1024 * 1024) {
    this.remaining = { owners: 512, repositories: 512, objects: 4096, bytes };
  }
  consume(kind: keyof GitReadBudget['remaining'], amount = 1) {
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > this.remaining[kind])
      throw new ControlError('QUOTA_EXCEEDED', 429, 'Git read exceeds the request budget');
    this.remaining[kind] -= amount;
  }
  checkSize(size: number) {
    if (!Number.isSafeInteger(size) || size < 0 || size > this.remaining.bytes)
      throw new ControlError('QUOTA_EXCEEDED', 429, 'Git read exceeds the content budget');
  }
}

/** Content-addressed objects need a repository reachability check as well as bucket ACL.
 * A member of one bucket must not read an arbitrary hash from another private bucket. */
export async function reachableGitObject(
  target: string,
  refs: Record<string, string>,
  read: (sha: string) => Promise<{ mapping: ObjectMapping; data: Uint8Array } | null>,
  budget = new GitReadBudget(),
): Promise<{ mapping: ObjectMapping; data: Uint8Array }> {
  const queue: string[] = [],
    seen = new Set<string>();
  function enqueue(sha: string) {
    if (seen.has(sha) || !SHA1_RE.test(sha)) return;
    budget.consume('objects');
    seen.add(sha);
    queue.push(sha);
  }
  for (const sha of Object.values(refs)) enqueue(sha);

  while (queue.length) {
    const sha = queue.pop()!;
    const result = await read(sha);
    if (!result) continue; // A non-target blob has no outgoing Git edges.
    budget.consume('bytes', result.data.length);
    if (sha === target) return result;
    if (result.mapping.object_type === 'tree') {
      for (const entry of treeEntries(result.data)) if (entry.mode !== '160000') enqueue(entry.sha);
    } else if (result.mapping.object_type === 'commit' || result.mapping.object_type === 'tag') {
      const headers = decoder.decode(result.data).split('\n\n', 1)[0]!;
      for (const match of headers.matchAll(/^(?:tree|parent|object) ([0-9a-f]{40})$/gm)) enqueue(match[1]!);
    }
  }
  throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Object is not reachable from this repository');
}
// Before repository_objects existed, registration recorded only the canonical
// uploader. This lookup is private to a traversal from authorized current refs;
// possession of an arbitrary hash never authorizes returning it to a caller.
async function readRepositoryObject(
  env: Env,
  owner: string,
  repo: string,
  sha: string,
  target: string,
  budget: GitReadBudget,
  staticOnly = false,
) {
  const mapping = ((await rpc(catalog(env), '/repo-object', { owner, repo, sha })) ??
    (await rpc(catalog(env), '/owned-object', { owner, sha }))) as ObjectMapping | null;
  if (!mapping) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Object is not registered for this owner');
  if (mapping.object_type === 'blob' && sha !== target) return null;
  if (
    staticOnly &&
    (mapping.size > (mapping.object_type === 'blob' && mapping.chunked ? MAX_SITE_CHUNKED_BYTES : 95_000) ||
      (mapping.chunked && mapping.object_type !== 'blob') ||
      (mapping.object_type === 'blob' && (mapping.backend !== 'irys' || mapping.network !== 'irys-devnet')))
  )
    throw new ControlError(
      'ARTIFACT_INVALID',
      422,
      'Direct import requires bounded native Devnet assets. Use uploaded asset references.',
    );
  budget.checkSize(mapping.size);
  return { mapping, data: await verifyObject(mapping, env, staticOnly ? mapping.size : undefined) };
}

/** A private sibling must not hide objects reachable from a live public repo.
 * Unscoped legacy reads remain closed unless a public graph proves access. */
export async function requirePublicGitObject(env: Env, sha: string, budget = new GitReadBudget()): Promise<void> {
  const uploaders = (await rpc(catalog(env), '/object-owners', { sha })) as string[];
  if (!uploaders.length) return; // Object lookup still needs to report missing hashes.
  for (const owner of uploaders) {
    budget.consume('owners');
    const policy = await legacyBucketPolicy(env, owner);
    if (!policy.restricted) return;
    if (!env.CONTROL_DB || !policy.accountId) continue;
    const repositories = await env.CONTROL_DB.withSession('first-primary')
      .prepare(
        `SELECT DISTINCT r.name FROM bucket_git r WHERE r.account_id=? AND r.visibility='public' AND ${liveResourcePredicate('r.bucket_id')} ORDER BY r.name LIMIT 128`,
      )
      .bind(policy.accountId)
      .all<{ name: string }>();
    // Older public repositories live only in the catalog, without a D1 row.
    const historical = (await rpc(catalog(env), '/repos-for-read', { owner })) as { repos: string[] };
    const names = new Set([...repositories.results.map(({ name }) => name), ...historical.repos]);
    for (const name of names) {
      budget.consume('repositories');
      if ((await legacyBucketPolicy(env, owner, name)).restricted) continue;
      const snapshot = (await rpc(repoStub(env, owner, name), '/refs')) as { refs: Record<string, string> };
      try {
        await reachableGitObject(
          sha,
          snapshot.refs,
          (id) => readRepositoryObject(env, owner, name, id, sha, budget),
          budget,
        );
      } catch (error) {
        if (error instanceof ControlError && error.code === 'RESOURCE_NOT_FOUND') continue;
        throw error;
      }
      if (!(await legacyBucketPolicy(env, owner, name)).restricted) return;
    }
  }
  throw new HttpError(404, 'Repository requires authenticated bucket access');
}

export function createBucketDataRouter(ports: GitReadPorts = {}) {
  const router = new Hono<{ Bindings: Env }>();
  router.onError((error, c) => {
    const status =
      error instanceof ControlError || error instanceof HttpError
        ? error.status
        : error instanceof ContractError || error instanceof SyntaxError
          ? 400
          : 500;
    return c.json(
      {
        error: {
          code:
            error instanceof ControlError
              ? error.code
              : status === 400
                ? 'INVALID_ARGUMENT'
                : status === 500
                  ? 'INTERNAL_ERROR'
                  : 'RESOURCE_NOT_FOUND',
          message: status === 500 ? 'Repository read failed' : error.message,
          retryable: false,
          request_id: crypto.randomUUID(),
        },
      },
      status as 400,
    );
  });
  router.post('/bucket/:id/git/read', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (new URL(c.req.url).search) throw new ContractError('path');
    const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, 'bucket.git.read');
    const id = opaqueId(c.req.param('id')),
      payload = readPayload(ctx.envelope.payload);
    if (
      (payload.kind === 'refs' && (payload.sha || payload.ref || payload.directory)) ||
      (payload.kind === 'object' && (!payload.sha || payload.ref || payload.directory)) ||
      (payload.kind === 'static-assets' && (!payload.sha || !payload.ref || !payload.directory))
    )
      throw new ContractError('payload', 'Invalid fields for this Git read action');
    if (payload.directory) validateStaticOutputDirectory(payload.directory);
    await attachResourceAuthority(ctx, id, 'read');
    const result = await executePrivateQuery<{ owner: string; default_branch: string }>(ctx, [
      ctx.db
        .prepare(
          'SELECT l.owner,r.default_branch FROM bucket_git r JOIN legacy_owners l ON l.account_id=r.account_id WHERE r.bucket_id=? AND r.name=? AND r.account_id=?',
        )
        .bind(id, payload.repo, resourceAccount(ctx)),
    ]);
    const owner = result[0]?.results[0]?.owner;
    if (!owner) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Repository not found');
    const snapshot = ports.readRefs
      ? await ports.readRefs(c.env, owner, payload.repo)
      : ((await rpc(repoStub(c.env, owner, payload.repo), '/refs')) as { refs: Record<string, string>; head: string });
    const budget = new GitReadBudget(payload.kind === 'static-assets' ? MAX_SITE_CHUNKED_BYTES + 200_000 : undefined);
    const read = async (sha: string) => {
      if (ports.readObject) return ports.readObject(c.env, sha);
      return readRepositoryObject(c.env, owner, payload.repo, sha, payload.sha!, budget);
    };
    let response: unknown;
    if (payload.kind === 'refs') {
      response = { ...snapshot, head: `refs/heads/${result[0]!.results[0]!.default_branch}` };
    } else if (payload.kind === 'static-assets') {
      if (!Object.hasOwn(snapshot.refs, payload.ref!) || snapshot.refs[payload.ref!] !== payload.sha)
        throw new ControlError('VERSION_CONFLICT', 409, 'Branch moved; reselect it to pin the new commit.');
      const contents = await staticBucketAssets(payload.sha!, payload.directory!, async (sha) => {
        const entry = ports.readObject
          ? await ports.readObject(c.env, sha)
          : await readRepositoryObject(c.env, owner, payload.repo, sha, sha, budget, true);
        if (!entry) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Git object not found in selected repository');
        budget.consume('bytes', entry.data.length);
        return entry;
      });
      response = { commit: payload.sha, directory: payload.directory, contents };
    } else {
      const value = await reachableGitObject(payload.sha!, snapshot.refs, read, budget);
      response = { mapping: value.mapping, content_base64: base64url(value.data) };
    }
    // External DO/gateway reads cannot share the D1 transaction. Recheck authority
    // before releasing their result, and never project private results into KV/cache.
    await currentPrincipal(ctx.db, ctx.envelope);
    const permission = resourcePermission('?', ctx.envelope.account_id, 'read');
    const allowed = await ctx.db
      .prepare(`SELECT 1 WHERE ${permission.predicate}`)
      .bind(id, ...permission.values)
      .first();
    if (!allowed) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Repository access changed');
    const charge = await consumeEgress(
      ctx.db,
      resourceAccount(ctx),
      new TextEncoder().encode(JSON.stringify(response)).byteLength,
    );
    if (!charge.allowed) throw new ControlError('QUOTA_EXCEEDED', 429, 'Account egress quota exceeded');
    return c.json(response);
  });
  return router;
}
export const bucketDataRouter = createBucketDataRouter();
