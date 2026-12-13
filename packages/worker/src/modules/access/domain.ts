import { initializeBucketGit } from '../products/bucket-git';
import {
  ControlError,
  changedOne,
  executeDomainCommand,
  executePrivateQuery,
  type ControlContext,
  type SqlGuard,
  type DomainCommandPlan,
} from '../control-plane/commands';
import * as C from './contracts';
import {
  getScope,
  policyGuard,
  resourcePermission,
  workspacePermission,
  liveResourcePredicate,
  nowSeconds,
  VIEWER_TENURE,
  COLLABORATOR_TENURE,
  ADMIN_TENURE,
  ADMIN_DELETE_INTERVAL,
  OWNER_DELETE_INTERVAL,
  BUCKET_RESTORE_WINDOW,
  WORKSPACE_RESTORE_WINDOW,
  type Scope,
  type ScopeRow,
  type Role,
  type Capability,
} from './policy';

interface Member {
  account_id: string;
  role: Role;
  role_since: number;
  version: number;
  removed_at: number | null;
}
const missing = () => new ControlError('RESOURCE_NOT_FOUND', 404, 'Resource not found');
const forbidden = (message: string) => new ControlError('FORBIDDEN', 403, message);
const conflict = (message: string) => new ControlError('VERSION_CONFLICT', 409, message);
export function roleEligibleAt(role: Role, since: number): number | null {
  return role === 'viewer'
    ? since + VIEWER_TENURE
    : role === 'collaborator'
      ? since + COLLABORATOR_TENURE
      : role === 'admin'
        ? since + ADMIN_TENURE
        : null;
}
async function member(ctx: ControlContext, scope: Scope, id: string, account: string): Promise<Member | null> {
  return ctx.db
    .prepare('SELECT * FROM access_members WHERE scope=? AND resource_id=? AND account_id=?')
    .bind(scope, id, account)
    .first<Member>();
}
function scopeVersion(row: ScopeRow, expected: number): SqlGuard {
  return policyGuard(
    'acl-version',
    `EXISTS(SELECT 1 FROM ${row.scope === 'workspace' ? 'workspace_access' : 'bucket_access'} WHERE ${row.scope === 'workspace' ? 'workspace_id' : 'bucket_id'}=? AND version=?)`,
    [row.resource_id, expected],
    'VERSION_CONFLICT',
    409,
    'Refresh access settings; permissions changed',
  );
}
function bump(ctx: ControlContext, row: ScopeRow): D1PreparedStatement {
  return ctx.db
    .prepare(
      `UPDATE ${row.scope === 'workspace' ? 'workspace_access' : 'bucket_access'} SET version=version+1 WHERE ${row.scope === 'workspace' ? 'workspace_id' : 'bucket_id'}=?`,
    )
    .bind(row.resource_id);
}
function permissionGuard(
  ctx: ControlContext,
  row: ScopeRow,
  cap: Capability = 'manage',
  includeDeleted = false,
): SqlGuard {
  const p =
    row.scope === 'workspace'
      ? workspacePermission('?', ctx.envelope.account_id, cap, includeDeleted)
      : resourcePermission('?', ctx.envelope.account_id, cap, includeDeleted);
  return policyGuard(`scope-permission:${row.resource_id}`, p.predicate, [row.resource_id, ...p.values]);
}
async function managed(ctx: ControlContext, scope: Scope, id: string, cap: Capability = 'manage'): Promise<ScopeRow> {
  const row = await getScope(ctx, scope, id);
  if (scope === 'bucket' && row.workspace_id) throw forbidden('Manage inherited bucket access from its workspace');
  if (cap === 'owner' ? row.role !== 'owner' : !['owner', 'admin'].includes(row.role))
    throw forbidden('Owner or admin required');
  ctx.authorityAccountId = row.storage_account_id;
  return row;
}
function activeMemberGuard(scope: Scope, id: string, m: Member, minimumTenure?: number): SqlGuard {
  return policyGuard(
    'member-version',
    `EXISTS(SELECT 1 FROM access_members WHERE scope=? AND resource_id=? AND account_id=? AND role=? AND version=? AND removed_at IS NULL${minimumTenure === undefined ? '' : ' AND role_since<=unixepoch()-?'})`,
    [scope, id, m.account_id, m.role, m.version, ...(minimumTenure === undefined ? [] : [minimumTenure])],
    'VERSION_CONFLICT',
    409,
    'Member role or continuous tenure changed',
  );
}
function setRole(ctx: ControlContext, scope: Scope, id: string, account: string, role: Role): D1PreparedStatement {
  return ctx.db
    .prepare(
      'INSERT INTO access_members(scope,resource_id,account_id,role,role_since,version,removed_at) VALUES(?,?,?,?,unixepoch(),1,NULL) ON CONFLICT(scope,resource_id,account_id) DO UPDATE SET role=excluded.role,role_since=excluded.role_since,version=access_members.version+1,removed_at=NULL',
    )
    .bind(scope, id, account, role);
}
function basePlan(row: ScopeRow, expected: number): DomainCommandPlan {
  return { resourceId: row.resource_id, resourceVersion: expected + 1, guards: [scopeVersion(row, expected)] };
}
const profileMatch = `EXISTS(SELECT 1 FROM account_profiles ip WHERE ip.account_id=? AND ip.email_verified=1 AND ip.email=ai.recipient_email)`;
const invitationRecipient = `((ai.recipient_account_id IS NOT NULL AND ai.recipient_account_id=?) OR (ai.recipient_account_id IS NULL AND ${profileMatch}))`;

export async function queryAccess(ctx: ControlContext) {
  const p = C.scopeQuery(ctx.envelope.payload),
    row = await getScope(ctx, p.scope, p.resource_id),
    s = row.workspace_id && p.scope === 'bucket' ? 'workspace' : p.scope,
    id = s === 'workspace' ? (row.workspace_id ?? p.resource_id) : p.resource_id;
  const guard = permissionGuard(ctx, row, 'read');
  ctx.accessGuards = [guard];
  const managePermission =
    s === 'workspace'
      ? workspacePermission('?', ctx.envelope.account_id, 'manage')
      : resourcePermission('?', ctx.envelope.account_id, 'manage');
  const result = await executePrivateQuery<Record<string, unknown>>(ctx, [
    ctx.db
      .prepare(
        'SELECT account_id,role,role_since,version FROM access_members WHERE scope=? AND resource_id=? AND removed_at IS NULL ORDER BY role,account_id LIMIT 100',
      )
      .bind(s, id),
    ctx.db
      .prepare(
        `SELECT id,recipient_account_id,recipient_email,role,expires_at,status,version FROM access_invitations WHERE scope=? AND resource_id=? AND status='pending' AND expires_at>unixepoch() AND ${managePermission.predicate} ORDER BY created_at DESC LIMIT 100`,
      )
      .bind(s, id, id, ...managePermission.values),
    ctx.db
      .prepare(
        `SELECT id,account_id,requested_by,created_at,expires_at,version FROM access_promotions WHERE workspace_id=? AND status='pending' AND expires_at>unixepoch() AND ${managePermission.predicate} ORDER BY created_at DESC LIMIT 100`,
      )
      .bind(id, id, ...managePermission.values),
    ctx.db
      .prepare('SELECT scope_key,next_delete_at FROM delete_cooldowns WHERE scope_key IN (?,?,?)')
      .bind(
        `actor:${ctx.envelope.account_id}:owner`,
        `actor:${ctx.envelope.account_id}:admin`,
        `workspace:${id}:admin`,
      ),
  ]);
  return {
    ...row,
    scope: p.scope,
    resource_id: p.resource_id,
    inherited_from: row.workspace_id && p.scope === 'bucket' ? row.workspace_id : null,
    members: result[0]!.results.map((m) => ({
      ...m,
      eligible_at: s === 'workspace' ? roleEligibleAt(m.role as Role, Number(m.role_since)) : null,
    })),
    invitations: result[1]!.results,
    pending_promotions: result[2]!.results,
    deletion_policy: {
      admin_interval_seconds: ADMIN_DELETE_INTERVAL,
      owner_interval_seconds: OWNER_DELETE_INTERVAL,
      bucket_restore_seconds: BUCKET_RESTORE_WINDOW,
      workspace_restore_seconds: WORKSPACE_RESTORE_WINDOW,
      owner_batch_max: 20,
      cooldowns: result[3]!.results,
    },
    observed_at: nowSeconds(),
  };
}
export async function queryInvitations(ctx: ControlContext) {
  C.empty(ctx.envelope.payload);
  const now = nowSeconds();
  const r = await executePrivateQuery(ctx, [
    ctx.db
      .prepare(
        `SELECT ai.id,ai.scope,ai.resource_id,ai.role,ai.invited_by,ai.expires_at,ai.version,COALESCE((SELECT name FROM workspaces WHERE id=ai.resource_id),(SELECT name FROM product_resources WHERE id=ai.resource_id)) AS resource_name FROM access_invitations ai WHERE ai.status='pending' AND ai.expires_at>unixepoch() AND ${invitationRecipient} ORDER BY ai.created_at DESC LIMIT 100`,
      )
      .bind(ctx.envelope.account_id, ctx.envelope.account_id),
  ]);
  return { items: r[0]!.results, next_cursor: null, observed_at: now };
}
export async function createInvitation(ctx: ControlContext) {
  const p = C.invite(ctx.envelope.payload),
    row = await managed(ctx, p.scope, p.resource_id),
    role = p.role ?? 'collaborator';
  if ((!p.account_id && !p.email) || (p.account_id && p.email))
    throw new ControlError('INVALID_ARGUMENT', 400, 'Supply either account_id or email');
  const email = p.email?.trim().toLowerCase() ?? null;
  let recipient = p.account_id ?? null;
  if (email) {
    const found = await ctx.db
      .prepare('SELECT account_id FROM account_profiles WHERE email=? AND email_verified=1 LIMIT 2')
      .bind(email)
      .all<{ account_id: string }>();
    if (found.results.length > 1)
      throw new ControlError('CONFLICT', 409, 'Several accounts use this email; invite the intended account ID');
    recipient = found.results[0]?.account_id ?? null;
  }
  if (recipient === row.owner_account_id) throw forbidden('Owner already has access');
  if (recipient) {
    const existing = await member(ctx, p.scope, p.resource_id, recipient);
    if (existing?.removed_at === null) throw new ControlError('CONFLICT', 409, 'Account is already a member');
    if (p.scope === 'workspace' && existing?.role === 'viewer' && role !== 'viewer')
      throw forbidden('Former viewers must rejoin as viewer and complete three continuous days');
  }
  return executeDomainCommand(ctx, p, () => {
    const id = crypto.randomUUID(),
      plan = basePlan(row, p.expected_version);
    return {
      ...plan,
      resourceId: id,
      resourceVersion: 1,
      guards: [
        ...plan.guards!,
        permissionGuard(ctx, row),
        policyGuard(
          'recipient-active',
          recipient ? "EXISTS(SELECT 1 FROM accounts WHERE id=? AND status='active')" : '1=1',
          recipient ? [recipient] : [],
          'INVALID_ARGUMENT',
          400,
          'Recipient account not found',
        ),
        policyGuard(
          'invite-limit',
          "(SELECT COUNT(*) FROM access_invitations WHERE scope=? AND resource_id=? AND status='pending' AND expires_at>unixepoch())<100",
          [p.scope, p.resource_id],
          'QUOTA_EXCEEDED',
          429,
          'Too many pending invitations',
        ),
      ],
      statements: [
        bump(ctx, row),
        ctx.db
          .prepare(
            "INSERT INTO access_invitations(id,scope,resource_id,recipient_account_id,recipient_email,role,invited_by,owner_at_invite,created_at,expires_at,status) VALUES(?,?,?,?,?,?,?,?,unixepoch(),unixepoch()+604800,'pending')",
          )
          .bind(id, p.scope, p.resource_id, recipient, email, role, ctx.envelope.account_id, row.owner_account_id),
      ],
    };
  });
}
interface Invitation {
  id: string;
  scope: Scope;
  resource_id: string;
  role: 'viewer' | 'collaborator';
  owner_at_invite: string;
  invited_by: string;
  version: number;
}
export async function acceptInvitation(ctx: ControlContext, id: string) {
  const p = C.command(ctx.envelope.payload),
    actor = ctx.envelope.account_id;
  const invitation = await ctx.db
    .prepare(
      `SELECT * FROM access_invitations ai WHERE ai.id=? AND ai.status='pending' AND ai.expires_at>unixepoch() AND ${invitationRecipient}`,
    )
    .bind(id, actor, actor)
    .first<Invitation>();
  if (!invitation) throw missing();
  const row = await getScope(ctx, invitation.scope, invitation.resource_id, false, invitation.invited_by);
  if (row.owner_account_id !== invitation.owner_at_invite)
    throw forbidden('Invitation expired after ownership changed');
  const existing = await member(ctx, invitation.scope, invitation.resource_id, actor);
  if (existing?.removed_at === null) throw new ControlError('CONFLICT', 409, 'Account is already a member');
  if (invitation.scope === 'workspace' && existing?.role === 'viewer' && invitation.role !== 'viewer')
    throw forbidden('Rejoin as viewer before becoming collaborator');
  const inviterPermission =
    invitation.scope === 'workspace'
      ? workspacePermission('?', invitation.invited_by, 'manage')
      : resourcePermission('?', invitation.invited_by, 'manage');
  return executeDomainCommand(ctx, p, () => ({
    resourceId: invitation.resource_id,
    resourceVersion: row.version + 1,
    guards: [
      policyGuard(
        'pending-invitation',
        `EXISTS(SELECT 1 FROM access_invitations ai WHERE ai.id=? AND ai.version=? AND ai.status='pending' AND ai.expires_at>unixepoch() AND ${invitationRecipient})`,
        [id, p.expected_version, actor, actor],
        'VERSION_CONFLICT',
        409,
        'Invitation was consumed, revoked or expired',
      ),
      policyGuard('inviter-authority', inviterPermission.predicate, [
        invitation.resource_id,
        ...inviterPermission.values,
      ]),
      policyGuard(
        'invitation-owner',
        invitation.scope === 'workspace'
          ? 'EXISTS(SELECT 1 FROM workspace_access WHERE workspace_id=? AND owner_account_id=?)'
          : "EXISTS(SELECT 1 FROM bucket_access WHERE bucket_id=? AND scope='standalone' AND owner_account_id=?)",
        [invitation.resource_id, invitation.owner_at_invite],
      ),
      policyGuard(
        'not-member',
        'NOT EXISTS(SELECT 1 FROM access_members WHERE scope=? AND resource_id=? AND account_id=? AND removed_at IS NULL)',
        [invitation.scope, invitation.resource_id, actor],
        'CONFLICT',
        409,
        'Already a member',
      ),
      policyGuard(
        'no-viewer-invite-bypass',
        invitation.scope === 'workspace' && invitation.role === 'collaborator'
          ? "NOT EXISTS(SELECT 1 FROM access_members WHERE scope=? AND resource_id=? AND account_id=? AND role='viewer')"
          : '1=1',
        invitation.scope === 'workspace' && invitation.role === 'collaborator'
          ? [invitation.scope, invitation.resource_id, actor]
          : [],
      ),
    ],
    statements: [
      ctx.db
        .prepare(
          "UPDATE access_invitations SET status='accepted',accepted_by=?,accepted_at=unixepoch(),version=version+1 WHERE id=? AND version=? AND status='pending'",
        )
        .bind(actor, id, p.expected_version),
      setRole(ctx, invitation.scope, invitation.resource_id, actor, invitation.role),
      bump(ctx, { ...row, scope: invitation.scope, resource_id: invitation.resource_id }),
    ],
  }));
}
export async function changeRole(ctx: ControlContext) {
  const p = C.memberRole(ctx.envelope.payload),
    row = await managed(ctx, p.scope, p.resource_id),
    m = await member(ctx, p.scope, p.resource_id, p.account_id),
    now = nowSeconds();
  if (!m || m.removed_at !== null) throw missing();
  if (p.account_id === row.owner_account_id || p.account_id === ctx.envelope.account_id)
    throw forbidden('Cannot change your own role or the owner role');
  if (p.scope === 'bucket' && p.role === 'admin')
    throw forbidden('Standalone buckets support viewer and collaborator only');
  if (m.role === p.role) throw new ControlError('CONFLICT', 409, 'Member already holds this role');
  if (row.role === 'admin' && (m.role === 'admin' || (p.role !== 'admin' && m.role === 'owner')))
    throw forbidden('Only owner may change an admin');
  let cutoff: number | undefined;
  if (p.scope === 'workspace' && p.role === 'collaborator' && m.role === 'viewer') {
    cutoff = now - VIEWER_TENURE;
    if (m.role_since > cutoff) throw forbidden(`Viewer may become collaborator at ${m.role_since + VIEWER_TENURE}`);
  }
  if (p.role === 'admin') {
    if (m.role !== 'collaborator') throw forbidden('Admin promotion requires the collaborator role');
    cutoff = now - COLLABORATOR_TENURE;
    if (m.role_since > cutoff)
      throw forbidden(`Collaborator may become admin at ${m.role_since + COLLABORATOR_TENURE}`);
  }
  if (row.role === 'admin' && p.role === 'viewer' && m.role !== 'collaborator')
    throw forbidden('Only owner may demote elevated roles');
  return executeDomainCommand(ctx, p, () => {
    const plan = basePlan(row, p.expected_version),
      guards = [
        ...plan.guards!,
        permissionGuard(ctx, row),
        activeMemberGuard(
          p.scope,
          p.resource_id,
          m,
          cutoff === undefined ? undefined : m.role === 'viewer' ? VIEWER_TENURE : COLLABORATOR_TENURE,
        ),
      ];
    if (p.role === 'admin' && row.role === 'admin') {
      const id = crypto.randomUUID();
      return {
        ...plan,
        resourceId: id,
        resourceVersion: 1,
        guards,
        statements: [
          bump(ctx, row),
          ctx.db
            .prepare(
              "INSERT INTO access_promotions(id,workspace_id,account_id,member_version,requested_by,owner_at_request,created_at,expires_at,status) VALUES(?,?,?,?,?,?,unixepoch(),unixepoch()+604800,'pending')",
            )
            .bind(id, p.resource_id, p.account_id, m.version, ctx.envelope.account_id, row.owner_account_id),
        ],
      };
    }
    return {
      ...plan,
      guards,
      statements: [setRole(ctx, p.scope, p.resource_id, p.account_id, p.role), bump(ctx, row)],
    };
  });
}
export async function approvePromotion(ctx: ControlContext, id: string) {
  const p = C.command(ctx.envelope.payload),
    now = nowSeconds(),
    promotion = await ctx.db
      .prepare("SELECT * FROM access_promotions WHERE id=? AND status='pending' AND expires_at>unixepoch()")
      .bind(id)
      .first<{
        workspace_id: string;
        account_id: string;
        member_version: number;
        requested_by: string;
        owner_at_request: string;
      }>();
  if (!promotion) throw missing();
  const row = await managed(ctx, 'workspace', promotion.workspace_id, 'owner'),
    m = await member(ctx, 'workspace', promotion.workspace_id, promotion.account_id);
  if (
    row.owner_account_id !== promotion.owner_at_request ||
    !m ||
    m.version !== promotion.member_version ||
    m.role !== 'collaborator' ||
    m.removed_at !== null ||
    m.role_since > now - COLLABORATOR_TENURE
  )
    throw conflict('Promotion is stale or member no longer eligible');
  const requester = workspacePermission('?', promotion.requested_by, 'manage');
  return executeDomainCommand(ctx, p, () => ({
    resourceId: promotion.workspace_id,
    resourceVersion: row.version + 1,
    guards: [
      permissionGuard(ctx, row, 'owner'),
      policyGuard(
        'promotion-pending',
        "EXISTS(SELECT 1 FROM access_promotions WHERE id=? AND version=? AND status='pending' AND expires_at>unixepoch() AND owner_at_request=?)",
        [id, p.expected_version, row.owner_account_id],
        'VERSION_CONFLICT',
        409,
        'Promotion is stale',
      ),
      policyGuard('promotion-requester', requester.predicate, [promotion.workspace_id, ...requester.values]),
      activeMemberGuard('workspace', promotion.workspace_id, m, COLLABORATOR_TENURE),
    ],
    statements: [
      setRole(ctx, 'workspace', promotion.workspace_id, promotion.account_id, 'admin'),
      ctx.db.prepare("UPDATE access_promotions SET status='approved',version=version+1 WHERE id=?").bind(id),
      bump(ctx, row),
    ],
  }));
}
export async function removeMember(ctx: ControlContext) {
  const p = C.memberRemove(ctx.envelope.payload),
    row = await managed(ctx, p.scope, p.resource_id),
    m = await member(ctx, p.scope, p.resource_id, p.account_id);
  if (!m || m.removed_at !== null) throw missing();
  if (m.role === 'owner' || p.account_id === row.owner_account_id)
    throw forbidden('Transfer ownership before removing the owner');
  if (row.role !== 'owner' && m.role === 'admin') throw forbidden('Only owner may remove an admin');
  return executeDomainCommand(ctx, p, () => {
    const plan = basePlan(row, p.expected_version);
    return {
      ...plan,
      guards: [...plan.guards!, permissionGuard(ctx, row), activeMemberGuard(p.scope, p.resource_id, m)],
      statements: [
        ctx.db
          .prepare(
            'UPDATE access_members SET removed_at=unixepoch(),role_since=unixepoch(),version=version+1 WHERE scope=? AND resource_id=? AND account_id=?',
          )
          .bind(p.scope, p.resource_id, p.account_id),
        bump(ctx, row),
      ],
    };
  });
}
export async function transferWorkspace(ctx: ControlContext, id: string) {
  const p = C.transfer(ctx.envelope.payload),
    row = await managed(ctx, 'workspace', id, 'owner'),
    m = await member(ctx, 'workspace', id, p.account_id),
    now = nowSeconds();
  if (!m || m.role !== 'admin' || m.removed_at !== null || m.role_since > now - ADMIN_TENURE)
    throw forbidden('New owner must hold admin continuously for seven days');
  return executeDomainCommand(ctx, p, () => {
    const plan = basePlan(row, p.expected_version);
    return {
      ...plan,
      guards: [
        ...plan.guards!,
        permissionGuard(ctx, row, 'owner'),
        activeMemberGuard('workspace', id, m, ADMIN_TENURE),
      ],
      statements: [
        ctx.db
          .prepare('UPDATE workspace_access SET owner_account_id=?,version=version+1 WHERE workspace_id=?')
          .bind(p.account_id, id),
        setRole(ctx, 'workspace', id, p.account_id, 'owner'),
        setRole(ctx, 'workspace', id, ctx.envelope.account_id, 'admin'),
        ctx.db
          .prepare(
            "UPDATE access_invitations SET status='revoked',version=version+1 WHERE scope='workspace' AND resource_id=? AND status='pending'",
          )
          .bind(id),
        ctx.db
          .prepare(
            "UPDATE access_promotions SET status='cancelled',version=version+1 WHERE workspace_id=? AND status='pending'",
          )
          .bind(id),
      ],
    };
  });
}
function cooldownGuard(key: string): SqlGuard {
  return policyGuard(
    `cooldown:${key}`,
    'NOT EXISTS(SELECT 1 FROM delete_cooldowns WHERE scope_key=? AND next_delete_at>unixepoch())',
    [key],
    'QUOTA_EXCEEDED',
    429,
    'Deletion cooldown is active; restoration and role changes do not reset it',
  );
}
function cooldownWrite(ctx: ControlContext, key: string, interval: number): D1PreparedStatement {
  return ctx.db
    .prepare(
      'INSERT INTO delete_cooldowns(scope_key,next_delete_at) VALUES(?,unixepoch()+?) ON CONFLICT(scope_key) DO UPDATE SET next_delete_at=MAX(delete_cooldowns.next_delete_at,excluded.next_delete_at)',
    )
    .bind(key, interval);
}
function deleteStatements(
  ctx: ControlContext,
  kind: 'bucket' | 'workspace',
  id: string,
  owner: string,
): D1PreparedStatement[] {
  const deletionId = crypto.randomUUID(),
    window = kind === 'bucket' ? BUCKET_RESTORE_WINDOW : WORKSPACE_RESTORE_WINDOW;
  return [
    ctx.db
      .prepare(
        "INSERT INTO resource_deletions(kind,resource_id,deletion_id,deleted_at,restore_until,deleted_by,restore_owner,status,version) VALUES(?,?,?,unixepoch(),unixepoch()+?, ?,?,'deleted',1) ON CONFLICT(kind,resource_id) DO UPDATE SET deletion_id=excluded.deletion_id,deleted_at=excluded.deleted_at,restore_until=excluded.restore_until,deleted_by=excluded.deleted_by,restore_owner=excluded.restore_owner,status='deleted',version=resource_deletions.version+1,restored_at=NULL",
      )
      .bind(kind, id, deletionId, window, ctx.envelope.account_id, owner),
    ctx.db
      .prepare(
        "INSERT INTO deletion_history SELECT ?,kind,resource_id,deletion_id,'delete',?,deleted_at,restore_until FROM resource_deletions WHERE kind=? AND resource_id=?",
      )
      .bind(crypto.randomUUID(), ctx.envelope.account_id, kind, id),
  ];
}
function noDeletionGuard(kind: string, id: string): SqlGuard {
  return policyGuard(
    `not-deleted:${id}`,
    "NOT EXISTS(SELECT 1 FROM resource_deletions WHERE kind=? AND resource_id=? AND status='deleted')",
    [kind, id],
    'CONFLICT',
    409,
    'Resource is already deleted',
  );
}
export async function deleteBuckets(ctx: ControlContext) {
  const p = C.bucketDelete(ctx.envelope.payload);
  if (p.expected_version !== 0) throw conflict('Bucket batch deletion requires expected_version=0');
  const rows = await Promise.all(p.resource_ids.map((id) => getScope(ctx, 'bucket', id)));
  if (rows.some((r) => !['owner', 'admin'].includes(r.role)))
    throw forbidden('Only workspace admin or owner may delete buckets');
  const admin = rows.some((r) => r.role === 'admin');
  if (admin && (rows.length !== 1 || !rows[0]!.workspace_id))
    throw forbidden('Admins may delete one workspace bucket per 25 hours');
  const keys = admin
      ? [`actor:${ctx.envelope.account_id}:admin`, `workspace:${rows[0]!.workspace_id}:admin`]
      : [`actor:${ctx.envelope.account_id}:owner`],
    interval = admin ? ADMIN_DELETE_INTERVAL : OWNER_DELETE_INTERVAL;
  return executeDomainCommand(ctx, p, () => ({
    resourceId: rows[0]!.resource_id,
    resourceVersion: 1,
    guards: [
      ...keys.map((k) => cooldownGuard(k)),
      ...rows.flatMap((row) => [
        permissionGuard(ctx, row, row.role === 'owner' ? 'owner' : 'delete'),
        noDeletionGuard('bucket', row.resource_id),
        policyGuard(
          `restore-lock:${row.resource_id}`,
          'NOT EXISTS(SELECT 1 FROM bucket_restore_locks WHERE bucket_id=? AND locked_until>unixepoch())',
          [row.resource_id],
          'QUOTA_EXCEEDED',
          429,
          'Restored bucket is protected for 25 hours',
        ),
      ]),
    ],
    statements: [
      ...rows.flatMap((row) => deleteStatements(ctx, 'bucket', row.resource_id, row.owner_account_id)),
      ...keys.map((k) => cooldownWrite(ctx, k, interval)),
    ],
  }));
}
export async function deleteWorkspace(ctx: ControlContext, id: string) {
  const p = C.command(ctx.envelope.payload),
    row = await managed(ctx, 'workspace', id, 'owner'),
    key = `actor:${ctx.envelope.account_id}:owner`;
  return executeDomainCommand(ctx, p, () => ({
    resourceId: id,
    resourceVersion: p.expected_version + 1,
    guards: [
      scopeVersion(row, p.expected_version),
      permissionGuard(ctx, row, 'owner'),
      cooldownGuard(key),
      noDeletionGuard('workspace', id),
      policyGuard(
        'workspace-restored-buckets',
        `NOT EXISTS(SELECT 1 FROM bucket_restore_locks l JOIN bucket_access b ON b.bucket_id=l.bucket_id WHERE b.workspace_id=? AND l.locked_until>unixepoch())`,
        [id],
        'QUOTA_EXCEEDED',
        429,
        'Workspace contains a restored bucket protected for 25 hours',
      ),
    ],
    statements: [
      ...deleteStatements(ctx, 'workspace', id, row.owner_account_id),
      cooldownWrite(ctx, key, OWNER_DELETE_INTERVAL),
      bump(ctx, row),
    ],
  }));
}
export async function restoreResource(ctx: ControlContext, kind: 'bucket' | 'workspace', id: string) {
  const p = C.command(ctx.envelope.payload),
    row = await getScope(ctx, kind === 'workspace' ? 'workspace' : 'bucket', id, true);
  if (row.role !== 'owner') throw forbidden('Only owner may restore');
  const deletion = await ctx.db
    .prepare(
      "SELECT * FROM resource_deletions WHERE kind=? AND resource_id=? AND status='deleted' AND restore_until>unixepoch()",
    )
    .bind(kind, id)
    .first<{ deletion_id: string; restore_until: number; version: number }>();
  if (!deletion) throw missing();
  if (kind === 'bucket' && row.workspace_id) {
    const live = await ctx.db
      .prepare("SELECT 1 FROM resource_deletions WHERE kind='workspace' AND resource_id=? AND status='deleted'")
      .bind(row.workspace_id)
      .first();
    if (live) throw forbidden('Restore the workspace first');
  }
  return executeDomainCommand(ctx, p, () => ({
    resourceId: id,
    resourceVersion: p.expected_version + 1,
    guards: [
      permissionGuard(ctx, row, 'owner', true),
      policyGuard(
        'restore-deadline',
        "EXISTS(SELECT 1 FROM resource_deletions WHERE kind=? AND resource_id=? AND deletion_id=? AND version=? AND status='deleted' AND restore_until>unixepoch())",
        [kind, id, deletion.deletion_id, p.expected_version],
        'VERSION_CONFLICT',
        409,
        'Deletion changed, was restored, or recovery deadline passed',
      ),
      ...(kind === 'bucket' && row.workspace_id
        ? [
            policyGuard(
              'workspace-live',
              "NOT EXISTS(SELECT 1 FROM resource_deletions WHERE kind='workspace' AND resource_id=? AND status='deleted')",
              [row.workspace_id],
            ),
          ]
        : []),
    ],
    statements: [
      ctx.db
        .prepare(
          "UPDATE resource_deletions SET status='restored',restored_at=unixepoch(),version=version+1 WHERE kind=? AND resource_id=?",
        )
        .bind(kind, id),
      ctx.db
        .prepare(
          "INSERT INTO deletion_history SELECT ?,kind,resource_id,deletion_id,'restore',?,restored_at,restore_until FROM resource_deletions WHERE kind=? AND resource_id=?",
        )
        .bind(crypto.randomUUID(), ctx.envelope.account_id, kind, id),
      ...(kind === 'bucket'
        ? [
            ctx.db
              .prepare(
                "INSERT INTO bucket_restore_locks SELECT resource_id,restored_at+? FROM resource_deletions WHERE kind='bucket' AND resource_id=? ON CONFLICT(bucket_id) DO UPDATE SET locked_until=MAX(bucket_restore_locks.locked_until,excluded.locked_until)",
              )
              .bind(ADMIN_DELETE_INTERVAL, id),
          ]
        : [
            ctx.db
              .prepare(
                "INSERT INTO bucket_restore_locks(bucket_id,locked_until) SELECT bucket_id,(SELECT restored_at FROM resource_deletions WHERE kind='workspace' AND resource_id=?)+? FROM bucket_access WHERE workspace_id=? ON CONFLICT(bucket_id) DO UPDATE SET locked_until=MAX(bucket_restore_locks.locked_until,excluded.locked_until)",
              )
              .bind(id, ADMIN_DELETE_INTERVAL, id),
          ]),
    ],
  }));
}
export async function queryTrash(ctx: ControlContext) {
  C.empty(ctx.envelope.payload);
  const bucket = resourcePermission('d.resource_id', ctx.envelope.account_id, 'owner', true),
    ws = workspacePermission('d.resource_id', ctx.envelope.account_id, 'owner', true);
  const r = await executePrivateQuery(ctx, [
    ctx.db
      .prepare(
        `SELECT d.*,COALESCE((SELECT name FROM workspaces WHERE d.kind='workspace' AND id=d.resource_id),(SELECT name FROM product_resources WHERE d.kind='bucket' AND id=d.resource_id)) AS name FROM resource_deletions d WHERE d.status='deleted' AND ((d.kind='bucket' AND ${bucket.predicate}) OR (d.kind='workspace' AND ${ws.predicate})) ORDER BY d.deleted_at DESC LIMIT 100`,
      )
      .bind(...bucket.values, ...ws.values),
  ]);
  return { items: r[0]!.results, next_cursor: null, observed_at: nowSeconds() };
}
export async function createStandalone(ctx: ControlContext) {
  const p = C.standalone(ctx.envelope.payload),
    now = nowSeconds(),
    actor = ctx.envelope.account_id;
  if (p.expected_version !== 0) throw conflict('New bucket requires expected_version=0');
  const container = await ctx.db
    .prepare('SELECT workspace_id,project_id FROM standalone_bucket_containers WHERE account_id=?')
    .bind(actor)
    .first<{ workspace_id: string; project_id: string }>();
  return executeDomainCommand(ctx, p, () => {
    const project = container?.project_id ?? crypto.randomUUID(),
      workspace = container?.workspace_id ?? crypto.randomUUID(),
      id = crypto.randomUUID();
    return {
      resourceId: id,
      resourceVersion: 1,
      guards: [
        policyGuard(
          'personal-bucket-quota',
          "(SELECT COUNT(*) FROM bucket_access WHERE owner_account_id=? AND scope='standalone')<(SELECT repository_count_limit FROM entitlement_versions WHERE policy_version='free-v1')",
          [actor],
          'QUOTA_EXCEEDED',
          429,
          'Personal bucket quota exceeded (limit 20)',
        ),
        ...(container
          ? []
          : [
              policyGuard(
                'personal-container-race',
                'NOT EXISTS(SELECT 1 FROM standalone_bucket_containers WHERE account_id=?)',
                [actor],
                'VERSION_CONFLICT',
                409,
                'Personal container was created concurrently; retry',
              ),
            ]),
      ],
      statements: [
        ...(container
          ? []
          : [
              ctx.db
                .prepare("INSERT INTO workspaces VALUES(?,?,'Personal buckets','active',1,?)")
                .bind(workspace, actor, now),
              ctx.db
                .prepare("INSERT INTO projects VALUES(?,?,?,'personal','bucket','active',1,?)")
                .bind(project, actor, workspace, now),
              ctx.db.prepare('INSERT INTO standalone_bucket_projects VALUES(?)').bind(project),
              ctx.db.prepare('INSERT INTO standalone_bucket_containers VALUES(?,?,?)').bind(actor, workspace, project),
            ]),
        ctx.db
          .prepare("INSERT INTO product_resources VALUES(?,?,?,'bucket',?,1,?)")
          .bind(id, actor, project, p.name, now),
        initializeBucketGit(ctx.db, id, actor, now),
        ctx.db.prepare("UPDATE bucket_access SET scope='standalone',workspace_id=NULL WHERE bucket_id=?").bind(id),
        setRole(ctx, 'bucket', id, actor, 'owner'),
      ],
    };
  });
}
