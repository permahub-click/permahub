import { DurableObject } from 'cloudflare:workers';
import { canonicalize, sha256, encoder, verifyEnvelope, OWNER_RE, NAME_RE, TX_RE, SHA1_RE, DIRECT_LIMIT, parseTree, validRef, previewName, normalizeDomain, availableFlashNamespace, cloudAlias, RESERVED_DOMAINS, systemDomainOwner, type Envelope, type ObjectMapping, type RefUpdate } from '@permahub/shared';
import { type Env, HttpError, requireValue, verifyObject, pathManifest, rpc, catalog, gateway, DurableKV } from './core';
import { ControlError, verifyLegacyAliasOperation } from './modules/control-plane/commands';
import { assertLegacyOwnerAuthorized } from './modules/control-plane/identity';
import { legacyBucketPolicy } from './modules/access/policy';
import { assertLegacyRepositoryWrite, readGitPush } from './modules/git-push/authority';
import { hashJson, batchObjects } from './modules/git-push/admission';
import { requireGitGateway } from './modules/git-push/router';
import type { GitObjectDescriptor } from './modules/git-push/contracts';
const ZERO = '0'.repeat(40);
export interface Domain { fqdn: string; cloud_fqdn?: string; subdomain?: string; ttl: number; owner: string; mode: 'ephemeral' | 'permanent'; expires_at: number | null; manifest_tx_id: string | null; repo?: string; branch?: string }
function errorResponse(e: unknown): Response { return Response.json({ error: e instanceof Error ? e.message : 'Internal error' }, { status: e instanceof HttpError || e instanceof ControlError ? e.status : 500 }); }
export class ObjectCoordinator extends DurableObject<Env> {
  private staleDomainOwners = new Set<string>();
  private cache: DurableKV;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.cache = new DurableKV(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS nonces (owner TEXT NOT NULL, nonce TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(owner, nonce));
      CREATE INDEX IF NOT EXISTS nonce_expiration ON nonces(expires);
      CREATE TABLE IF NOT EXISTS git_batch_receipts(operation_id TEXT NOT NULL,batch_index INTEGER NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(operation_id,batch_index));
      CREATE TABLE IF NOT EXISTS objects (sha TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS object_owners (sha TEXT NOT NULL, owner TEXT NOT NULL, PRIMARY KEY(sha, owner));
      CREATE TABLE IF NOT EXISTS repository_objects (owner TEXT NOT NULL,repo TEXT NOT NULL,sha TEXT NOT NULL,PRIMARY KEY(owner,repo,sha));
      CREATE TABLE IF NOT EXISTS object_edges (sha TEXT NOT NULL,child TEXT NOT NULL,PRIMARY KEY(sha,child));
      CREATE TABLE IF NOT EXISTS commit_parents (sha TEXT PRIMARY KEY, parents TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS repos (owner TEXT NOT NULL, repo TEXT NOT NULL, PRIMARY KEY(owner, repo));
      CREATE TABLE IF NOT EXISTS deployments (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, project TEXT NOT NULL, branch TEXT NOT NULL, manifest TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS deployment_lookup ON deployments(owner, project, id);
      CREATE TABLE IF NOT EXISTS active (owner TEXT NOT NULL, project TEXT NOT NULL, branch TEXT NOT NULL, deployment INTEGER NOT NULL, PRIMARY KEY(owner, project, branch));
      CREATE TABLE IF NOT EXISTS domains (name TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL, expires INTEGER);
       CREATE TABLE IF NOT EXISTS domain_aliases (name TEXT PRIMARY KEY, alias TEXT NOT NULL UNIQUE);
       CREATE TABLE IF NOT EXISTS alias_deploy_receipts (operation_id TEXT PRIMARY KEY, result TEXT NOT NULL);`);
    ctx.storage.transactionSync(() => {
      for (const row of ctx.storage.sql.exec<{ name: string; data: string; owner: string; expires: number | null }>('SELECT * FROM domains').toArray()) {
        const record = JSON.parse(row.data);
        const fqdn = record.fqdn ? normalizeDomain(record.fqdn) : normalizeDomain(row.name);
        record.fqdn = fqdn;
        if (!record.ttl) record.ttl = 86400;
        if (row.name !== fqdn) {
          ctx.storage.sql.exec('DELETE FROM domains WHERE name=?', row.name);
          ctx.storage.sql.exec('INSERT OR IGNORE INTO domains VALUES(?,?,?,?)', fqdn, row.owner, JSON.stringify(record), row.expires);
        }
        try {
          record.cloud_fqdn = cloudAlias(fqdn);
          ctx.storage.sql.exec('INSERT OR IGNORE INTO domain_aliases(name, alias) VALUES(?,?)', fqdn, record.cloud_fqdn);
        } catch { delete record.cloud_fqdn; }
        ctx.storage.sql.exec('UPDATE domains SET data=? WHERE name=?', JSON.stringify(record), fqdn);
      }
    });
  }
  private consume(e: Envelope): void {
    const sql = this.ctx.storage.sql, now = Math.floor(Date.now() / 1000);
    sql.exec('DELETE FROM nonces WHERE expires < ?', now);
    requireValue(!sql.exec('SELECT 1 FROM nonces WHERE owner = ? AND nonce = ?', e.owner, e.nonce).toArray().length, 'Nonce has already been used', 409);
    sql.exec('INSERT INTO nonces VALUES (?, ?, ?)', e.owner, e.nonce, e.timestamp + 301);
  }
  private domainRecord(name: string): Domain | null {
    const row = this.ctx.storage.sql.exec<{ data: string; expires: number | null }>('SELECT data, expires FROM domains WHERE name = ?', normalizeDomain(name)).toArray()[0];
    return row ? { ...JSON.parse(row.data), expires_at: row.expires } : null;
  }
  private domain(name: string): Domain | null {
    const record = this.domainRecord(name);
    return record && (record.expires_at === null || record.expires_at > Math.floor(Date.now() / 1000)) ? record : null;
  }
  private domainByAlias(alias: string): Domain | null {
    const row = this.ctx.storage.sql.exec<{ name: string }>('SELECT name FROM domain_aliases WHERE alias=?', normalizeDomain(alias)).toArray()[0];
    return row ? this.domainRecord(row.name) : null;
  }
  // This admission check spans a D1 read and a separate DO write. A v2 bind
  // can race with it; the DO transaction cannot make both stores atomic.
  private async assertSiteHostnameVacant(fqdn: string, alias?: string): Promise<void> {
    if (!this.env.CONTROL_DB) return;
    if (alias === undefined) {
      try { alias = cloudAlias(fqdn); } catch { alias = fqdn; }
    }
    let claimed: { fqdn: string } | null;
    try {
      claimed = await this.env.CONTROL_DB.withSession('first-primary')
        .prepare('SELECT fqdn FROM site_channels WHERE fqdn IN (?,?) LIMIT 1')
        .bind(fqdn, alias)
        .first<{ fqdn: string }>();
    } catch {
      throw new HttpError(503, 'Unable to check site hostname availability');
    }
    requireValue(!claimed, 'Hostname or cloud alias is already assigned to a site', 409);
  }
  private putDomain(record: Domain): void {
    const existing = this.domain(record.fqdn);
    const ownerLocked = ['permahub.click', 'www.permahub.click'].includes(record.fqdn);
    const ownershipRecord = ownerLocked ? this.domainRecord(record.fqdn) : existing;
    if (ownerLocked) requireValue(systemDomainOwner(record.fqdn, record.owner, this.env.PERMAHUB_SYSTEM_OWNER), 'System domain requires configured system owner', 403);
    requireValue(!RESERVED_DOMAINS.has(record.fqdn) || ownerLocked, 'Reserved system domain', 403);
    requireValue(!ownershipRecord || ownershipRecord.owner === record.owner, 'Domain belongs to another owner', ownerLocked ? 403 : 409);
    const alias = cloudAlias(record.fqdn);
    requireValue(!RESERVED_DOMAINS.has(alias) || alias === record.fqdn, 'Reserved system domain', 403);
    const aliasOwner = this.ctx.storage.sql.exec<{ name: string }>('SELECT name FROM domain_aliases WHERE alias=?', alias).toArray()[0]?.name;
    if (aliasOwner && aliasOwner !== record.fqdn) {
      requireValue(!this.domainRecord(alias), 'Cloud alias conflicts with a registered direct domain', 409);
      requireValue(!this.domain(aliasOwner), 'Cloud alias already belongs to another domain', 409);
      this.ctx.storage.sql.exec('DELETE FROM domain_aliases WHERE name=?', aliasOwner);
    }
    requireValue(!this.domainRecord(alias) || alias === record.fqdn, 'Cloud alias conflicts with a registered direct domain', 409);
    record.cloud_fqdn = alias;
    this.ctx.storage.sql.exec('INSERT INTO domain_aliases(name, alias) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET alias=excluded.alias', record.fqdn, alias);
    const previousOwner = this.ctx.storage.sql.exec<{ owner: string }>('SELECT owner FROM domains WHERE name=?', record.fqdn).toArray()[0]?.owner;
    if (previousOwner && previousOwner !== record.owner) this.staleDomainOwners.add(previousOwner);
    this.ctx.storage.sql.exec('INSERT INTO domains VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET owner=excluded.owner, data=excluded.data, expires=excluded.expires', record.fqdn, record.owner, JSON.stringify(record), record.expires_at);
  }
  private async cacheDomain(record: Domain): Promise<void> {
    const ttl = record.expires_at === null ? undefined : Math.max(60, record.expires_at - Math.floor(Date.now() / 1000));
    await this.cache.put(`flashns:${record.fqdn}`, JSON.stringify(record), ttl ? { expirationTtl: ttl } : undefined);
    const owners = new Set([record.owner, ...this.staleDomainOwners]); this.staleDomainOwners.clear();
    for (const owner of owners) {
      const domains = this.ctx.storage.sql.exec<{ data: string; expires: number | null }>('SELECT data, expires FROM domains WHERE owner=? ORDER BY name', owner).toArray().filter(r => r.expires === null || r.expires > Math.floor(Date.now() / 1000)).map(r => JSON.parse(r.data));
      await this.cache.put(`flashns_owner:${owner}`, JSON.stringify({ domains }));
    }
  }
  private async validateMappings(payload: Record<string, unknown>): Promise<{ parents: Map<string, string[]>; edges: Map<string, string[]> }> {
    const mappings = payload.objects;
    requireValue(Array.isArray(mappings) && mappings.length > 0 && mappings.length <= 32, 'Expected 1–32 object mappings');
    requireValue(!mappings.some((mapping: ObjectMapping | null) => mapping?.backend === 'irys' || mapping?.network === 'irys-devnet') || !!this.env.CONTROL_DB && !!this.env.CONTROL_ENVIRONMENT && this.env.ENABLE_V2_IRYS_WRITE === 'true', 'POLICY_UNCONFIGURED: Native Irys writes require control plane bindings and explicit enablement', 503);
    const parents = new Map<string, string[]>(), edges = new Map<string, string[]>();
    for (const m of mappings as ObjectMapping[]) {
      requireValue(m && SHA1_RE.test(m.git_sha1) && TX_RE.test(m.tx_id) && ['commit', 'tree', 'blob', 'tag'].includes(m.object_type) && Number.isSafeInteger(m.size) && m.size >= 0 && typeof m.chunked === 'boolean' && m.chunked === (m.size > DIRECT_LIMIT), 'Invalid object mapping');
      requireValue(!m.backend || m.backend === 'irys' && m.network === 'irys-devnet' || m.backend === 'legacy-arweave' && m.network === 'arweave', 'Unsupported object storage backend/network', 422);
      requireValue(!!m.backend || !m.network, 'Object storage network requires an explicit backend', 422);
      requireValue(m.backend !== 'irys' && m.network !== 'irys-devnet' || !!this.env.CONTROL_DB && !!this.env.CONTROL_ENVIRONMENT && this.env.ENABLE_V2_IRYS_WRITE === 'true', 'POLICY_UNCONFIGURED: Native Irys writes require control plane bindings and explicit enablement', 503);
      const data = await verifyObject(m, this.env);
      if (m.object_type === 'tree') edges.set(m.git_sha1, parseTree(data).filter(entry => entry.mode !== '160000').map(entry => entry.sha));
      else if (m.object_type === 'commit' || m.object_type === 'tag') {
        const header = new TextDecoder().decode(data).split('\n\n')[0]!;
        edges.set(m.git_sha1, [...header.matchAll(/^(?:tree|parent|object) ([0-9a-f]{40})$/gm)].map(match => match[1]!));
      } else edges.set(m.git_sha1, []);
      if (m.object_type === 'commit') {
        const header = new TextDecoder().decode(data).split('\n\n')[0]!;
        requireValue(/^tree [0-9a-f]{40}$/m.test(header), 'Commit has no valid tree', 422);
        parents.set(m.git_sha1, header.split('\n').filter(line => /^parent [0-9a-f]{40}$/.test(line)).map(line => line.slice(7)));
      }
    }
    return { parents, edges };
  }
  private async registerGitBatch(id: string, index: number): Promise<Response> {
    requireGitGateway(this.env);
    const push = await readGitPush(this.env,id,['uploading','registering','committing','committed','outcome_unknown']);
    const expected = batchObjects(push,index);
    const batch = await this.env.CONTROL_DB!.withSession('first-primary').prepare(
      `SELECT receipt_json,receipt_sha256,batch_sha256 FROM git_push_batches WHERE operation_id=? AND batch_index=? AND state IN ('registering','registered')`,
    ).bind(id,index).first<{receipt_json:string;receipt_sha256:string;batch_sha256:string}>();
    requireValue(batch && batch.batch_sha256===await hashJson(expected.objects),'Batch has no admitted receipt',409);
    const objects = JSON.parse(batch.receipt_json) as ObjectMapping[];
    requireValue(await hashJson(objects)===batch.receipt_sha256,'Registration receipt changed',409);
    const sql=this.ctx.storage.sql;
    const registered=()=>sql.exec<{digest:string}>('SELECT digest FROM git_batch_receipts WHERE operation_id=? AND batch_index=?',id,index).toArray()[0];
    if(!registered()) {
      const {parents,edges}=await this.validateMappings({objects});
      const current=await readGitPush(this.env,id,['uploading','registering','committing','committed','outcome_unknown']);
      if(!registered()) {
        requireValue(current.state==='outcome_unknown' || (current.expires_at>Math.floor(Date.now()/1000) && ['uploading','registering'].includes(current.state)),'Upload permit expired',409);
        this.ctx.storage.transactionSync(()=>{
          for(const m of objects) {
            // The first verified locator remains canonical even if another
            // account verified a different Devnet transaction for this SHA.
            sql.exec('INSERT OR IGNORE INTO objects VALUES (?,?)',m.git_sha1,JSON.stringify(m));
            sql.exec('INSERT OR IGNORE INTO object_owners VALUES (?,?)',m.git_sha1,push.legacy_owner);
          }
          for(const [sha,children] of edges)for(const child of children)sql.exec('INSERT OR IGNORE INTO object_edges VALUES (?,?)',sha,child);
          for(const [sha,ids] of parents)sql.exec('INSERT OR IGNORE INTO commit_parents VALUES (?,?)',sha,JSON.stringify(ids));
          sql.exec('INSERT INTO git_batch_receipts VALUES(?,?,?)',id,index,batch.receipt_sha256);
        });
      }
    }
    requireValue(registered()?.digest===batch.receipt_sha256,'Registration receipt conflict',409);
    return Response.json({ok:true});
  }
  async fetch(request: Request): Promise<Response> {
    try {
      const path = new URL(request.url).pathname;
      const body: any = request.method === 'POST' ? await request.json() : {};
      const sql = this.ctx.storage.sql;
      if (path === '/git-register') return await this.registerGitBatch(body.operation_id, body.batch_index);
      if (path === '/legacy-alias-write') return await this.ctx.blockConcurrencyWhile(async () => {
        try {
        const alias = await verifyLegacyAliasOperation(this.env, body.envelope, body.operation_id);
        requireValue(alias.action === 'deploy', 'Wrong alias action');
        const p = alias.payload, owner = alias.legacy_owner;
        requireValue(Object.keys(p).every(k => ['project','branch','manifest_tx_id','rollback_id'].includes(k)), 'Unknown deploy field');
        requireValue(p.project === alias.repo && !['api','www'].includes(alias.repo) && typeof p.branch === 'string' && p.branch.length > 0 && p.branch.length <= 128 && !/[\r\n\0]/.test(p.branch), 'Invalid project or branch');
        const name = p.branch === 'main' ? alias.repo : previewName(p.branch, alias.repo);
        const prior = sql.exec<{result:string}>('SELECT result FROM alias_deploy_receipts WHERE operation_id=?', body.operation_id).toArray()[0];
        let result: {id:number;manifest_tx_id:string};
        if (prior) result = JSON.parse(prior.result);
        else {
          let manifest = p.manifest_tx_id;
          if (p.rollback_id !== undefined) {
            requireValue(Number.isSafeInteger(p.rollback_id), 'Invalid rollback ID');
            manifest = sql.exec<{manifest:string}>('SELECT manifest FROM deployments WHERE id=? AND owner=? AND project=? AND branch=?', p.rollback_id as number, owner, alias.repo, p.branch).toArray()[0]?.manifest;
          }
          requireValue(typeof manifest === 'string' && TX_RE.test(manifest), 'Invalid manifest transaction ID');
          await pathManifest(manifest);
          const fqdn = normalizeDomain(name);
          await this.assertSiteHostnameVacant(fqdn);
          await verifyLegacyAliasOperation(this.env, body.envelope, body.operation_id);
          result = this.ctx.storage.transactionSync(() => {
            const {id} = sql.exec<{id:number}>('INSERT INTO deployments(owner,project,branch,manifest,created) VALUES(?,?,?,?,?) RETURNING id', owner, alias.repo, p.branch as string, manifest as string, Math.floor(Date.now()/1000)).one();
            sql.exec('INSERT INTO active VALUES (?,?,?,?) ON CONFLICT(owner,project,branch) DO UPDATE SET deployment=excluded.deployment', owner, alias.repo, p.branch as string, id);
            this.putDomain({fqdn,owner,ttl:86400,mode:p.branch==='main'?'permanent':'ephemeral',expires_at:p.branch==='main'?null:Math.floor(Date.now()/1000)+86400,manifest_tx_id:manifest as string});
            const receipt = {id,manifest_tx_id:manifest as string};
            sql.exec('INSERT INTO alias_deploy_receipts VALUES(?,?)',body.operation_id,JSON.stringify(receipt));
            return receipt;
          });
        }
        try { const domain=this.domain(name); if(domain)await this.cacheDomain(domain); return Response.json({...result,status:'committed'}); }
        catch { return Response.json({...result,status:'committed_projection_pending'}); }
        } catch(error) { return errorResponse(error); }
      });
      if (path === '/object') { const row = sql.exec<{ data: string }>('SELECT data FROM objects WHERE sha = ?', body.sha).toArray()[0]; return Response.json(row ? JSON.parse(row.data) : null); }
      if (path === '/object-owners') return Response.json(sql.exec<{ owner: string }>('SELECT owner FROM object_owners WHERE sha=? LIMIT 513', body.sha).toArray().map(row => row.owner));
      if (path === '/owned-object') {
        requireValue(OWNER_RE.test(body.owner) && SHA1_RE.test(body.sha), 'Invalid owner or object hash');
        const row = sql.exec<{ data: string }>('SELECT o.data FROM objects o JOIN object_owners u ON u.sha=o.sha WHERE u.owner=? AND o.sha=?', body.owner, body.sha).toArray()[0];
        return Response.json(row ? JSON.parse(row.data) : null);
      }
      if (path === '/repo-object') {
        const row = sql.exec<{ data: string }>('SELECT o.data FROM objects o JOIN repository_objects r ON r.sha=o.sha WHERE r.owner=? AND r.repo=? AND r.sha=?', body.owner, body.repo, body.sha).toArray()[0];
        return Response.json(row ? JSON.parse(row.data) : null);
      }
      if (path === '/repo-closure') {
        requireValue(Array.isArray(body.roots) && body.roots.length <= 128 && body.roots.every((sha: string) => SHA1_RE.test(sha)), 'Invalid root hashes');
        const push = body.operation_id ? await readGitPush(this.env,body.operation_id,['committing','committed']) : null;
        const advertised = push ? new Set((JSON.parse(push.objects_json) as GitObjectDescriptor[]).map(o=>o.git_sha1)) : null;
        if(push)requireValue(push.repo===body.repo && push.legacy_owner===body.owner,'Repository identity changed',403);
        const queue = [...body.roots] as string[], seen = new Set<string>();
        while (queue.length) {
          const sha = queue.pop()!; if (seen.has(sha)) continue; seen.add(sha);
          requireValue(seen.size <= 4096, 'Push exceeds repository object verification budget', 422);
          if(advertised)requireValue(advertised.has(sha),'Object outside admitted closure',422);
          else requireValue(sql.exec('SELECT 1 FROM repository_objects WHERE owner=? AND repo=? AND sha=?', body.owner, body.repo, sha).toArray().length > 0, 'Object is not registered for this repository', 422);
          queue.push(...sql.exec<{ child: string }>('SELECT child FROM object_edges WHERE sha=?', sha).toArray().map(row => row.child));
        }
        if(advertised) {
          requireValue(seen.size===advertised.size,'Unreachable object in push',422);
          this.ctx.storage.transactionSync(()=>{
            for(const sha of seen)sql.exec('INSERT OR IGNORE INTO repository_objects VALUES (?,?,?)',body.owner,body.repo,sha);
          });
        }
        return Response.json({ ok: true });
      }
      if (path === '/object-owner') { const row = sql.exec<{ owner: string }>('SELECT owner FROM object_owners WHERE sha=? ORDER BY rowid LIMIT 1', body.sha).toArray()[0]; return Response.json(row?.owner ?? null); }
      if (path === '/ancestor') {
        requireValue(SHA1_RE.test(body.ancestor) && SHA1_RE.test(body.descendant), 'Invalid ancestry query');
        const queue = [body.descendant], seen = new Set<string>();
        while (queue.length) {
          const sha = queue.pop()!; if (sha === body.ancestor) return Response.json(true); if (seen.has(sha)) continue; seen.add(sha);
          requireValue(seen.size <= 100_000, 'Commit ancestry exceeds the verification budget', 422);
          const row = sql.exec<{ parents: string }>('SELECT parents FROM commit_parents WHERE sha=?', sha).toArray()[0];
          requireValue(row, 'Commit ancestry contains an unregistered commit', 422); queue.push(...JSON.parse(row.parents));
        }
        return Response.json(false);
      }
      if (path === '/lookup') {
        requireValue(Array.isArray(body.shas) && body.shas.length <= 256 && body.shas.every((sha: string) => SHA1_RE.test(sha)), 'Expected at most 256 Git hashes');
        const objects: Record<string, ObjectMapping> = {};
        for (const sha of body.shas) { const row = sql.exec<{ data: string }>('SELECT data FROM objects WHERE sha=?', sha).toArray()[0]; if (row) objects[sha] = JSON.parse(row.data); }
        return Response.json({ objects });
      }
      if (path === '/repos-for-read') {
        const rows = sql.exec<{ repo: string }>('SELECT repo FROM repos WHERE owner=? ORDER BY repo LIMIT 513', body.owner);
        return Response.json({ repos: rows.toArray().map(row => row.repo) });
      }
      if (path === '/repos') {
        const result = { repos: sql.exec<{ repo: string }>('SELECT repo FROM repos WHERE owner=? ORDER BY repo', body.owner).toArray().map(r => r.repo) };
        await this.cache.put(`repos:${body.owner}`, JSON.stringify(result)); return Response.json(result);
      }
      if (path === '/domain') return Response.json(this.domain(body.fqdn));
      if (path === '/domain-record') return Response.json(this.domainRecord(body.fqdn));
      if (path === '/domain-alias') return Response.json(this.domainByAlias(body.alias));
      if (path === '/domains') return Response.json({ domains: sql.exec<{ data: string; expires: number | null }>('SELECT data, expires FROM domains WHERE owner=? ORDER BY name', body.owner).toArray().filter(r => r.expires === null || r.expires > Math.floor(Date.now() / 1000)).map(r => JSON.parse(r.data)) });
      if (path === '/deployments') {
        const rows = sql.exec<{ id: number; project: string; branch: string; manifest_tx_id: string; created_at: number }>('SELECT id, project, branch, manifest AS manifest_tx_id, created AS created_at FROM deployments WHERE owner=? ORDER BY id DESC LIMIT 1000', body.owner).toArray();
        const active = sql.exec<{ project: string; branch: string; deployment: number }>('SELECT project, branch, deployment FROM active WHERE owner=?', body.owner).toArray();
        const projects = [...new Set(rows.map(r => r.project))].filter(p => !body.project || p === body.project).map(project => ({ project, active: active.filter(a => a.project === project).map(a => rows.find(r => r.id === a.deployment)).filter(Boolean), history: rows.filter(r => r.project === project) }));
        return Response.json({ projects });
      }
      if (path === '/repo-record') {
        const previews: Domain[] = [];
        for (const branch of body.branches as string[]) {
          if (branch === 'main') continue;
          let name: string; try { name = previewName(branch, body.repo); } catch { continue; }
          const existing = this.domain(name); if (existing && existing.owner !== body.owner) continue;
          const fqdn = normalizeDomain(name);
          try { cloudAlias(fqdn); } catch { continue; }
          try { await this.assertSiteHostnameVacant(fqdn); } catch (error) {
            if (error instanceof HttpError && error.status === 409) continue;
            throw error;
          }
          previews.push({ fqdn, subdomain: name, ttl: 86400, owner: body.owner, mode: 'ephemeral', expires_at: Math.floor(Date.now() / 1000) + 86400, manifest_tx_id: null, repo: body.repo, branch });
        }
        sql.exec('INSERT OR IGNORE INTO repos VALUES (?, ?)', body.owner, body.repo);
        for (const record of previews) {
          const existing = this.domain(record.fqdn);
          if (existing && existing.owner !== body.owner) continue;
          try { this.putDomain(record); } catch (error) {
            if (error instanceof HttpError && error.status === 409) continue;
            throw error;
          }
          await this.cacheDomain(record);
        }
        return Response.json({ ok: true });
      }
      requireValue(['/authorize', '/register', '/deploy', '/flashns'].includes(path), 'Unknown operation', 404);
      const e = body as Envelope;
      const action = path === '/register' ? 'objects.register' : path === '/authorize' ? 'refs' : path.slice(1);
      const target = path === '/register' ? '/api/v1/bucket/objects/register' : path === '/authorize' ? e.target : `/api/v1${path}`;
      try { await verifyEnvelope(e, action, target); } catch (error) { throw new HttpError(401, (error as Error).message); }
      try { await assertLegacyOwnerAuthorized(this.env, e.owner); } catch (error) { throw new HttpError((error as { status?: number }).status ?? 503, (error as Error).message); }
      if (path === '/register' || path === '/authorize') requireValue(!(await legacyBucketPolicy(this.env, e.owner, path === '/authorize' ? e.target.split('/')[5] : undefined)).restricted, 'Use authenticated bucket access for this repository', 404);
      requireValue(!sql.exec('SELECT 1 FROM nonces WHERE owner=? AND nonce=? AND expires>=?', e.owner, e.nonce, Math.floor(Date.now() / 1000)).toArray().length, 'Nonce has already been used', 409);
      if (path === '/authorize') { await assertLegacyRepositoryWrite(this.env, e.owner, e.target.split('/')[5]!); requireValue(e.target.startsWith(`/api/v1/bucket/${e.owner}/`) && e.target.endsWith('/refs'), 'Owner does not match repository', 403); this.ctx.storage.transactionSync(() => this.consume(e)); return Response.json({ owner: e.owner }); }
      const p: any = e.payload;
      if (path === '/register') {
        if (Array.isArray(p.objects) && p.objects.some((m: ObjectMapping) => m?.backend === 'irys' || m?.network === 'irys-devnet')) {
          requireGitGateway(this.env);
          throw new HttpError(403, 'Native object registration requires signed Git push admission');
        }
        const { parents, edges } = await this.validateMappings(p);
        await assertLegacyOwnerAuthorized(this.env, e.owner);
        requireValue(!(await legacyBucketPolicy(this.env, e.owner)).restricted, 'Use authenticated bucket access for this repository', 404);
        this.ctx.storage.transactionSync(() => {
          this.consume(e);
          for (const m of p.objects as ObjectMapping[]) {
            sql.exec('INSERT OR IGNORE INTO objects VALUES (?, ?)', m.git_sha1, JSON.stringify(m));
            sql.exec('INSERT OR IGNORE INTO object_owners VALUES (?, ?)', m.git_sha1, e.owner);
          }
          for (const [sha, children] of edges) for (const child of children) sql.exec('INSERT OR IGNORE INTO object_edges VALUES (?,?)', sha, child);
          for (const [sha, ids] of parents) sql.exec('INSERT OR IGNORE INTO commit_parents VALUES (?, ?)', sha, JSON.stringify(ids));
        });
        for (const m of p.objects as ObjectMapping[]) {
          const row = sql.exec<{ data: string }>('SELECT data FROM objects WHERE sha=?', m.git_sha1).one();
          await this.cache.put(`obj:${m.git_sha1}`, row.data);
        }
        return Response.json({ ok: true });
      }
      if (path === '/deploy') {
        requireValue(NAME_RE.test(p.project) && !['api', 'www'].includes(p.project) && typeof p.branch === 'string' && p.branch.length > 0 && p.branch.length <= 128 && !/[\r\n\0]/.test(p.branch), 'Invalid project or branch');
        let manifest = p.manifest_tx_id;
        if (p.rollback_id !== undefined) {
          requireValue(Number.isSafeInteger(p.rollback_id), 'Invalid rollback ID');
          const previous = sql.exec<{ manifest: string }>('SELECT manifest FROM deployments WHERE id=? AND owner=? AND project=? AND branch=?', p.rollback_id, e.owner, p.project, p.branch).toArray()[0];
          requireValue(previous, 'Rollback deployment not found', 404); manifest = previous.manifest;
        }
        requireValue(typeof manifest === 'string' && TX_RE.test(manifest), 'Invalid manifest transaction ID');
        await pathManifest(manifest);
        let id = 0;
        const name = p.branch === 'main' ? p.project : previewName(p.branch, p.project);
        const fqdn = normalizeDomain(name);
        await this.assertSiteHostnameVacant(fqdn);
        await assertLegacyOwnerAuthorized(this.env, e.owner);
        this.ctx.storage.transactionSync(() => {
          this.consume(e);
          const row = sql.exec<{ id: number }>('INSERT INTO deployments(owner,project,branch,manifest,created) VALUES(?,?,?,?,?) RETURNING id', e.owner, p.project, p.branch, manifest, Math.floor(Date.now() / 1000)).one(); id = row.id;
          sql.exec('INSERT INTO active VALUES (?,?,?,?) ON CONFLICT(owner,project,branch) DO UPDATE SET deployment=excluded.deployment', e.owner, p.project, p.branch, id);
          this.putDomain({ fqdn, subdomain: name, ttl: 86400, owner: e.owner, mode: p.branch === 'main' ? 'permanent' : 'ephemeral', expires_at: p.branch === 'main' ? null : Math.floor(Date.now() / 1000) + 86400, manifest_tx_id: manifest });
        });
        const domain = this.domain(fqdn)!; await this.cacheDomain(domain);
        return Response.json({ id, manifest_tx_id: manifest });
      }
      requireValue(typeof (p.fqdn ?? p.subdomain) === 'string' && TX_RE.test(p.manifest_tx_id) && ['ephemeral', 'permanent'].includes(p.mode), 'Invalid domain mapping');
      let fqdn: string;
      try { fqdn = normalizeDomain(p.fqdn ?? p.subdomain); } catch { throw new HttpError(400, 'Invalid domain name'); }
      requireValue(await availableFlashNamespace(fqdn), 'Domain is outside an available FlashNS namespace; public DNS ownership verification is not supported', 403);
      let alias: string;
      try { alias = cloudAlias(fqdn); } catch { throw new HttpError(400, 'Domain cannot be represented by a valid cloud HTTPS alias'); }
      const ttl = p.ttl ?? 86400;
      requireValue(Number.isSafeInteger(ttl) && ttl >= 60 && ttl <= 31_536_000, 'TTL must be 60–31536000 seconds');
      await pathManifest(p.manifest_tx_id);
      const record: Domain = { fqdn, ttl, owner: e.owner, mode: p.mode, expires_at: p.mode === 'permanent' ? null : Math.floor(Date.now() / 1000) + ttl, manifest_tx_id: p.manifest_tx_id };
      await this.assertSiteHostnameVacant(fqdn, alias);
      await assertLegacyOwnerAuthorized(this.env, e.owner);
      this.ctx.storage.transactionSync(() => { this.consume(e); this.putDomain(record); }); await this.cacheDomain(record);
      return Response.json(record);
    } catch (e) { return errorResponse(e); }
  }
}
export class RepoCoordinator extends DurableObject<Env> {
  private cache: DurableKV;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.cache = new DurableKV(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS refs (name TEXT PRIMARY KEY, sha TEXT NOT NULL); CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS command_receipts(operation_id TEXT NOT NULL,ref_name TEXT NOT NULL,committed_sha TEXT NOT NULL,committed_at INTEGER NOT NULL,PRIMARY KEY(operation_id,ref_name));
      CREATE TABLE IF NOT EXISTS ref_commands(operation_id TEXT PRIMARY KEY,owner TEXT NOT NULL,repo TEXT NOT NULL,request_hash TEXT NOT NULL,snapshot TEXT NOT NULL);`);
  }
  private snapshot(): { refs: Record<string, string>; head: string } {
    const refs = Object.fromEntries(this.ctx.storage.sql.exec<{ name: string; sha: string }>('SELECT name, sha FROM refs ORDER BY name').toArray().map(r => [r.name, r.sha]));
    const head = this.ctx.storage.sql.exec<{ value: string }>("SELECT value FROM settings WHERE key='head'").toArray()[0]?.value ?? 'refs/heads/main';
    return { refs, head };
  }
  private async receipt(operationId:string,owner:string,repo:string,requestHash:string, project=true):Promise<Response|null> {
    const sql=this.ctx.storage.sql;
    const prior=sql.exec<{owner:string;repo:string;request_hash:string;snapshot:string}>('SELECT * FROM ref_commands WHERE operation_id=?',operationId).toArray()[0];
    if(!prior)return null;
    requireValue(prior.owner===owner && prior.repo===repo && prior.request_hash===requestHash,'Operation ID has different ref intent',409);
    const snapshot = JSON.parse(prior.snapshot);
    if (snapshot.status === 'rejected') return Response.json(snapshot);
    const receipts=sql.exec<{operation_id:string;ref_name:string;committed_sha:string;committed_at:number}>('SELECT * FROM command_receipts WHERE operation_id=? ORDER BY ref_name',operationId).toArray();
    if (!project) return Response.json({...snapshot,operation_id:operationId,receipts,status:'committed_projection_pending'});
    let status='committed';
    try {
      // Rebuild from current authority, never overwrite projection with an old receipt snapshot.
      const current=this.snapshot();
      await this.cache.put(`refs:${owner}/${repo}`,JSON.stringify(current));
      await rpc(catalog(this.env),'/repo-record',{owner,repo,branches:Object.keys(current.refs).filter(n=>n.startsWith('refs/heads/')).map(n=>n.slice(11))});
    } catch { status='committed_projection_pending'; }
    return Response.json({...snapshot,operation_id:operationId,receipts,status});
  }
  async fetch(request: Request): Promise<Response> {
    try {
      if (request.method === 'GET' && new URL(request.url).pathname.startsWith('/chunk/')) {
        const id = new URL(request.url).pathname.slice(7);
        return new Response(await gateway(id), { headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (request.method === 'GET') return Response.json(this.snapshot());
      const body:any = await request.json();
      const compatibility = new URL(request.url).pathname === '/legacy-alias-write';
      const statusOnly = new URL(request.url).pathname === '/git-status';
      const push = statusOnly || new URL(request.url).pathname === '/git-commit' ? await readGitPush(this.env, body.operation_id, ['committing','committed']) : null;
      const alias = compatibility ? await verifyLegacyAliasOperation(this.env,body.envelope,body.operation_id) : null;
      if(alias)requireValue(alias.action==='refs/update','Wrong alias action');
      const owner:string=push?.legacy_owner??alias?.legacy_owner??body.owner,repo:string=push?.repo??alias?.repo??body.repo;
      const p:{updates:RefUpdate[];head?:string;operation_id?:string}= push ? { updates: JSON.parse(push.updates_json), head: push.head! } : (alias?.payload??body.payload) as any;
      const operationId:string=body.operation_id;
      requireValue(typeof operationId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(operationId),'Invalid operation ID');
      const requestHash=await sha256(encoder.encode(canonicalize({owner,repo,payload:p})));
      requireValue(OWNER_RE.test(owner) && NAME_RE.test(repo), 'Invalid repository');
      const authorize=async()=>{
        if(push)await readGitPush(this.env,operationId,['committing','committed']);
        else if(compatibility)await verifyLegacyAliasOperation(this.env,body.envelope,operationId);
        else {
          await assertLegacyOwnerAuthorized(this.env,owner);
          await assertLegacyRepositoryWrite(this.env,owner,repo);
          requireValue(!(await legacyBucketPolicy(this.env,owner,repo)).restricted,'Use authenticated bucket access for this repository',404);
        }
      };
      await authorize();
      const prior=await this.ctx.blockConcurrencyWhile(async()=>{try{return await this.receipt(operationId,owner,repo,requestHash,!statusOnly);}catch(error){return errorResponse(error);}});
      if(prior)return prior;
      if(statusOnly || new URL(request.url).pathname==='/receipt')return Response.json(null);
      requireValue(Array.isArray(p.updates) && p.updates.length > 0 && p.updates.length <= 128 && new Set(p.updates.map(u => u.name)).size === p.updates.length, 'Expected distinct ref updates');
      for (const u of p.updates) {
        requireValue(validRef(u.name) && SHA1_RE.test(u.old) && SHA1_RE.test(u.new) && typeof u.force === 'boolean', 'Invalid ref update');
        if (u.new !== ZERO) {
          const mapping = await rpc(catalog(this.env), '/object', { sha: u.new }); requireValue(mapping, 'Referenced object is not registered', 422);
          if (u.name.startsWith('refs/heads/')) requireValue(mapping.object_type === 'commit', 'Branch must reference a commit', 422);
          if (!u.force && u.old !== ZERO && u.new !== u.old) {
            requireValue(u.name.startsWith('refs/heads/'), 'Updating a tag requires force', 409);
            requireValue(await rpc(catalog(this.env), '/ancestor', { ancestor: u.old, descendant: u.new }), 'Non-fast-forward update requires force', 409);
          }
        }
      }
      if (push || (await legacyBucketPolicy(this.env, owner, repo)).bucketIds.length) await rpc(catalog(this.env), '/repo-closure', { owner, repo, roots: p.updates.map(update => update.new).filter(sha => sha !== ZERO), operation_id:push?.id });
      if (p.head !== undefined) requireValue(validRef(p.head) && p.head.startsWith('refs/heads/'), 'Invalid symbolic HEAD');
      return await this.ctx.blockConcurrencyWhile(async () => {
        try {
        await authorize();
        const managedHead = push ? undefined : (await legacyBucketPolicy(this.env,owner,repo)).defaultBranch;
        const remoteHead = push?.head ?? (managedHead ? 'refs/heads/' + managedHead : null);
        const raced=await this.receipt(operationId,owner,repo,requestHash);if(raced)return raced;
        this.ctx.storage.transactionSync(() => {
          const sql = this.ctx.storage.sql;
          for (const u of p.updates) {
            const current = sql.exec<{ sha: string }>('SELECT sha FROM refs WHERE name=?', u.name).toArray()[0]?.sha ?? ZERO;
            if (current === u.old) continue;
            if (!push) throw new HttpError(409, `Ref conflict: ${u.name}`);
            // Persist the negative decision in the same serial order as successful writes.
            const rejected = {operation_id:operationId,status:'rejected',code:'VERSION_CONFLICT'};
            sql.exec('INSERT INTO ref_commands VALUES(?,?,?,?,?)',operationId,owner,repo,requestHash,JSON.stringify(rejected));
            return;
          }
          for (const u of p.updates) { if (u.new === ZERO) sql.exec('DELETE FROM refs WHERE name=?', u.name); else sql.exec('INSERT INTO refs VALUES(?,?) ON CONFLICT(name) DO UPDATE SET sha=excluded.sha', u.name, u.new); }
          const snapshot = this.snapshot();
          const requestedHead = remoteHead ?? (p.head && snapshot.refs[p.head] ? p.head : undefined);
          if (requestedHead) sql.exec("INSERT INTO settings VALUES('head',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", requestedHead);
          else if (!snapshot.refs[snapshot.head]) { const head = snapshot.refs['refs/heads/main'] ? 'refs/heads/main' : Object.keys(snapshot.refs).find(r => r.startsWith('refs/heads/')); if (head) sql.exec("INSERT INTO settings VALUES('head',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", head); }
          const committedAt=Math.floor(Date.now()/1000);
          for(const u of p.updates)sql.exec('INSERT INTO command_receipts VALUES(?,?,?,?)',operationId,u.name,u.new,committedAt);
          sql.exec('INSERT INTO ref_commands VALUES(?,?,?,?,?)',operationId,owner,repo,requestHash,JSON.stringify(this.snapshot()));
        });
        return (await this.receipt(operationId,owner,repo,requestHash))!;
        } catch (e) { return errorResponse(e); }
      });
    } catch (e) { return errorResponse(e); }
  }
}
