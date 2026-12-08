import { bytes, publicKey, unhex } from '@permahub/shared';
import {
  claimAccountPayload,
  createWorkspacePayload,
  createProjectPayload,
  keyChangePayload,
  keyPossessionMessage,
  revokeKeyPayload,
} from '@permahub/shared/contracts/v2';
import { ControlError, changedOne, executeDomainCommand, type ControlContext, type SqlGuard } from './commands';
import type { Env } from '../../core';
import { workspacePermission, policyGuard } from '../access/policy';
import { resourceAccount } from './commands';
import { projectCountQuota, workspaceCountQuota } from '../products/quota';
export async function claimAccount(ctx: ControlContext) {
  const e = ctx.envelope,
    p = claimAccountPayload(e.payload);
  if (
    e.account_id !== `acct_${e.public_key}` ||
    e.key_id !== `key_${e.public_key}` ||
    p.legacy_owner !== `ed25519:${e.public_key}` ||
    p.expected_version !== 0
  )
    throw new ControlError(
      'FORBIDDEN',
      403,
      'Claim requires the exact legacy owner key and deterministic account/key IDs',
    );
  return executeDomainCommand(ctx, p, () => {
    const workspaceId = crypto.randomUUID(),
      now = Math.floor(Date.now() / 1000);
    const guard: SqlGuard = {
      name: 'claim',
      predicate:
        'NOT EXISTS(SELECT 1 FROM accounts WHERE id=?) AND NOT EXISTS(SELECT 1 FROM legacy_owners WHERE owner=?) AND NOT EXISTS(SELECT 1 FROM account_keys WHERE public_key=?)',
      values: [e.account_id, p.legacy_owner, e.public_key],
      code: 'CONFLICT',
      status: 409,
      message: 'Identity is already claimed',
    };
    return {
      resourceId: workspaceId,
      resourceVersion: 1,
      guards: [guard],
      bootstrap: [
        ctx.db.prepare("INSERT INTO accounts VALUES(?,'active',1,?)").bind(e.account_id, now),
        ctx.db
          .prepare(
            "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)",
          )
          .bind(e.key_id, e.account_id, e.public_key, now),
        ctx.db.prepare('INSERT INTO legacy_owners VALUES(?,?,2)').bind(p.legacy_owner, e.account_id),
        ctx.db
          .prepare("INSERT INTO workspaces VALUES(?,?,?,'active',1,?)")
          .bind(workspaceId, e.account_id, p.workspace_name, now),
      ],
    };
  });
}
export async function createWorkspace(ctx: ControlContext) {
  const p = createWorkspacePayload(ctx.envelope.payload);
  if (p.expected_version !== 0)
    throw new ControlError('VERSION_CONFLICT', 409, 'New workspace requires expected_version=0');
  return executeDomainCommand(ctx, p, () => {
    const id = crypto.randomUUID();
    return {
      resourceId: id,
      resourceVersion: 1,
      guards: [workspaceCountQuota(ctx, ctx.envelope.account_id)],
      statements: [
        ctx.db
          .prepare("INSERT INTO workspaces VALUES(?,?,?,'active',1,?)")
          .bind(id, ctx.envelope.account_id, p.name, Math.floor(Date.now() / 1000)),
      ],
    };
  });
}
export async function createProject(ctx: ControlContext) {
  const p = createProjectPayload(ctx.envelope.payload),
    e = ctx.envelope;
  const permission = workspacePermission('?', e.account_id, 'write');
  const authority = await ctx.db
    .prepare(`SELECT account_id FROM workspaces WHERE id=? AND ${permission.predicate}`)
    .bind(p.workspace_id, p.workspace_id, ...permission.values)
    .first<{ account_id: string }>();
  if (!authority) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Workspace not found or permission denied');
  ctx.authorityAccountId = authority.account_id;
  ctx.accessGuards = [
    ...(ctx.accessGuards ?? []),
    policyGuard('workspace-access', permission.predicate, [p.workspace_id, ...permission.values]),
  ];
  return executeDomainCommand(ctx, p, (commandId) => {
    const id = crypto.randomUUID();
    return {
      resourceId: id,
      resourceVersion: 1,
      guards: [
        projectCountQuota(ctx, p.workspace_id),
        {
          name: 'workspace-owner',
          predicate: "EXISTS(SELECT 1 FROM workspaces WHERE account_id=? AND id=? AND status='active')",
          values: [resourceAccount(ctx), p.workspace_id],
          code: 'RESOURCE_NOT_FOUND',
          status: 404,
          message: 'Workspace not found',
        },
        {
          name: 'workspace-version',
          predicate: 'EXISTS(SELECT 1 FROM workspaces WHERE account_id=? AND id=? AND version=?)',
          values: [resourceAccount(ctx), p.workspace_id, p.expected_version],
          code: 'VERSION_CONFLICT',
          status: 409,
          message: 'Workspace version changed',
        },
      ],
      statements: [
        ctx.db
          .prepare('UPDATE workspaces SET version=version+1 WHERE account_id=? AND id=? AND version=?')
          .bind(resourceAccount(ctx), p.workspace_id, p.expected_version),
        changedOne(ctx, commandId, 'workspace-cas'),
        ctx.db
          .prepare("INSERT INTO projects VALUES(?,?,?,?,?,'active',1,?)")
          .bind(id, resourceAccount(ctx), p.workspace_id, p.slug, p.kind, Math.floor(Date.now() / 1000)),
      ],
    };
  });
}
export async function changeKey(ctx: ControlContext, rotate: boolean) {
  const p = keyChangePayload(ctx.envelope.payload),
    e = ctx.envelope;
  const action = rotate ? 'keys.rotate' : 'keys.add';
  const valid = await crypto.subtle.verify(
    'Ed25519',
    await publicKey(p.public_key),
    bytes(unhex(p.possession_signature)),
    bytes(
      keyPossessionMessage(
        e.account_id,
        p.key_id,
        p.public_key,
        e.environment,
        action,
        p.idempotency_key,
        p.expected_version,
      ),
    ),
  );
  if (!valid) throw new ControlError('UNAUTHENTICATED', 401, 'New key possession proof is invalid');
  return executeDomainCommand(ctx, p, (commandId) => {
    const now = Math.floor(Date.now() / 1000);
    const statements = [
      ctx.db
        .prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=? AND auth_version=?')
        .bind(e.account_id, p.expected_version),
      changedOne(ctx, commandId, 'account-cas'),
      ctx.db
        .prepare(
          "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)",
        )
        .bind(p.key_id, e.account_id, p.public_key, now),
    ];
    if (rotate)
      statements.push(
        ctx.db
          .prepare(
            "UPDATE account_keys SET status='revoked',revoked_at=? WHERE account_id=? AND id=? AND status='active'",
          )
          .bind(now, e.account_id, e.key_id),
        changedOne(ctx, commandId, 'rotate-key'),
      );
    return {
      resourceId: e.account_id,
      resourceVersion: p.expected_version + 1,
      guards: [
        {
          name: 'auth-version',
          predicate: 'EXISTS(SELECT 1 FROM accounts WHERE id=? AND auth_version=?)',
          values: [e.account_id, p.expected_version],
          code: 'VERSION_CONFLICT',
          status: 409,
          message: 'Account authorization version changed',
        },
      ],
      statements,
      eventType: rotate ? 'identity.key.rotated' : 'identity.key.added',
    };
  });
}
export async function revokeKey(ctx: ControlContext) {
  const p = revokeKeyPayload(ctx.envelope.payload),
    e = ctx.envelope;
  return executeDomainCommand(ctx, p, (commandId) => ({
    resourceId: e.account_id,
    resourceVersion: p.expected_version + 1,
    guards: [
      {
        name: 'key-owner',
        predicate: 'EXISTS(SELECT 1 FROM account_keys WHERE account_id=? AND id=?)',
        values: [e.account_id, p.key_id],
        code: 'RESOURCE_NOT_FOUND',
        status: 404,
        message: 'Key not found',
      },
      {
        name: 'account-version',
        predicate: 'EXISTS(SELECT 1 FROM accounts WHERE id=? AND auth_version=?)',
        values: [e.account_id, p.expected_version],
        code: 'VERSION_CONFLICT',
        status: 409,
        message: 'Account authorization version changed',
      },
      {
        name: 'retain-owner',
        predicate:
          "EXISTS(SELECT 1 FROM account_keys WHERE account_id=? AND id<>? AND role='owner' AND status='active')",
        values: [e.account_id, p.key_id],
        code: 'FORBIDDEN',
        status: 403,
        message: 'Cannot revoke the last owner key; recovery policy is not configured',
      },
    ],
    statements: [
      ctx.db
        .prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=? AND auth_version=?')
        .bind(e.account_id, p.expected_version),
      changedOne(ctx, commandId, 'revoke-account'),
      ctx.db
        .prepare(
          "UPDATE account_keys SET status='revoked',revoked_at=? WHERE account_id=? AND id=? AND status='active'",
        )
        .bind(Math.floor(Date.now() / 1000), e.account_id, p.key_id),
      changedOne(ctx, commandId, 'revoke-key'),
    ],
    eventType: 'identity.key.revoked',
  }));
}
// Compatibility check is intentionally a D1 primary read, never KV. Legacy DOs
// retain authority over refs/manifests; this is not a distributed D1+DO transaction.
export async function assertLegacyOwnerAuthorized(env: Env, owner: string): Promise<void> {
  if (!env.CONTROL_DB || !env.CONTROL_ENVIRONMENT) {
    if (
      env.PERMAHUB_ENV === 'production' ||
      env.CONTROL_ENVIRONMENT === 'production' ||
      env.ALLOW_LEGACY_FALLBACK !== 'true'
    ) {
      throw new ControlError(
        'POLICY_UNCONFIGURED',
        503,
        'POLICY_UNCONFIGURED: Control plane bindings missing. Legacy fallback disabled for safety.',
      );
    }
    return;
  }
  let row: { denied: number } | null;
  try {
    row = await env.CONTROL_DB.withSession('first-primary')
      .prepare(`SELECT 1 AS denied WHERE
    EXISTS(SELECT 1 FROM account_keys k JOIN accounts a ON a.id=k.account_id WHERE k.public_key=? AND (k.status<>'active' OR a.status<>'active'))
    OR EXISTS(SELECT 1 FROM legacy_owners l JOIN accounts a ON a.id=l.account_id WHERE l.owner=? AND (a.status<>'active' OR NOT EXISTS(SELECT 1 FROM account_keys k WHERE k.account_id=a.id AND k.public_key=? AND k.status='active')))`)
      .bind(owner.slice(8), owner, owner.slice(8))
      .first();
  } catch {
    throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Current owner authorization is unavailable', true);
  }
  if (row) throw new ControlError('KEY_REVOKED', 403, 'Legacy owner key is no longer authorized; use a current v2 key');
}
