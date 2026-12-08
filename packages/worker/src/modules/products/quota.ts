import type { ControlContext, SqlGuard } from '../control-plane/commands';
type QuotaSqlValue = string | number | null;

type CountLimit =
  | 'workspace_count_limit'
  | 'project_count_limit'
  | 'repository_count_limit'
  | 'site_count_limit'
  | 'fullstack_count_limit'
  | 'appforge_count_limit';

/** A transaction-fenced free-v1 count quota. The policy is seeded by migration and
 * the guard runs in the same D1 batch as the resource insert. */
export function countQuotaGuard(
  ctx: ControlContext,
  input: {
    name: string;
    noun: string;
    limit: CountLimit;
    countSql: string;
    values: QuotaSqlValue[];
    maximum: number;
  },
): SqlGuard {
  void ctx;
  return {
    name: input.name,
    predicate:
      '(' +
      input.countSql +
      ') < (SELECT ' +
      input.limit +
      " FROM entitlement_versions WHERE policy_version='free-v1')",
    values: input.values,
    code: 'QUOTA_EXCEEDED',
    status: 429,
    message: 'Free-v1 ' + input.noun + ' quota exceeded (limit ' + input.maximum + ').',
  };
}

export function workspaceCountQuota(ctx: ControlContext, accountId: string): SqlGuard {
  return countQuotaGuard(ctx, {
    name: 'quota:workspaces',
    noun: 'workspace',
    limit: 'workspace_count_limit',
    countSql:
      "SELECT COUNT(*) FROM workspaces WHERE account_id=? AND status='active' AND NOT EXISTS(SELECT 1 FROM standalone_bucket_containers c WHERE c.workspace_id=workspaces.id)",
    values: [accountId],
    maximum: 3,
  });
}

export function projectCountQuota(ctx: ControlContext, workspaceId: string): SqlGuard {
  return countQuotaGuard(ctx, {
    name: 'quota:projects',
    noun: 'project per workspace',
    limit: 'project_count_limit',
    countSql: "SELECT COUNT(*) FROM projects WHERE workspace_id=? AND status='active'",
    values: [workspaceId],
    maximum: 10,
  });
}

export function repositoryCountQuota(ctx: ControlContext, bucketId: string): SqlGuard {
  return countQuotaGuard(ctx, {
    name: 'quota:repositories',
    noun: 'repository per workspace',
    limit: 'repository_count_limit',
    countSql:
      'SELECT COUNT(*) FROM bucket_repositories r ' +
      'JOIN product_resources b ON b.id=r.bucket_id JOIN projects p ON p.id=b.project_id ' +
      'WHERE p.workspace_id=(SELECT p2.workspace_id FROM product_resources b2 ' +
      'JOIN projects p2 ON p2.id=b2.project_id WHERE b2.id=?)',
    values: [bucketId],
    maximum: 20,
  });
}

export function productCountQuota(
  ctx: ControlContext,
  projectId: string,
  kind: 'site' | 'service' | 'forge_app',
): SqlGuard {
  const limits = {
    site: ['site_count_limit', 5],
    service: ['fullstack_count_limit', 3],
    forge_app: ['appforge_count_limit', 5],
  } as const;
  const [limit, maximum] = limits[kind];
  const noun = {
    site: 'site per workspace',
    service: 'fullstack app per workspace',
    forge_app: 'AppForge app per workspace',
  }[kind];
  return countQuotaGuard(ctx, {
    name: 'quota:' + kind,
    noun,
    limit,
    countSql:
      'SELECT COUNT(*) FROM product_resources r JOIN projects p ON p.id=r.project_id ' +
      'WHERE p.workspace_id=(SELECT workspace_id FROM projects WHERE id=?) AND r.kind=?',
    values: [projectId, kind],
    maximum,
  });
}

export function dailyWriteQuotaGuard(ctx: ControlContext): SqlGuard {
  return {
    name: 'quota:writes-daily',
    predicate:
      "(SELECT COUNT(*) FROM commands WHERE account_id=? AND date(created_at,'unixepoch')=date('now')) < (SELECT writes_daily_limit FROM entitlement_versions WHERE policy_version='free-v1')",
    values: [ctx.envelope.account_id],
    code: 'QUOTA_EXCEEDED',
    status: 429,
    message: 'Free-v1 daily writes quota exceeded (limit 100 writes per UTC day).',
  };
}

export function generationStorageGuards(
  accountId: string,
  resourceId: string,
  requestedBytes: number,
  renewalGenerationId = '',
): SqlGuard[] {
  const requested = Math.max(0, Math.trunc(requestedBytes));
  // Final renewal insertion replaces its provisional publication attribution.
  // Exclude only that row, retaining all other outstanding publication liability.
  const excludeRenewal = "(source_kind<>'renewal' OR source_id<>?)";
  return [
    {
      name: 'quota:storage-account',
      predicate: `COALESCE((SELECT SUM(bytes) FROM storage_byte_attribution WHERE account_id=? AND ${excludeRenewal}),0)+? <= (SELECT storage_bytes_limit FROM entitlement_versions WHERE policy_version='free-v1')`,
      values: [accountId, renewalGenerationId, requested],
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Free-v1 account storage quota exceeded (limit 536870912 bytes).',
    },
    {
      name: 'quota:storage-workspace',
      predicate: `COALESCE((SELECT SUM(bytes) FROM storage_byte_attribution WHERE account_id=? AND workspace_id=(SELECT p.workspace_id FROM product_resources r JOIN projects p ON p.id=r.project_id AND p.account_id=r.account_id WHERE r.id=? AND r.account_id=?) AND ${excludeRenewal}),0)+? <= (SELECT storage_workspace_bytes_limit FROM entitlement_versions WHERE policy_version='free-v1')`,
      values: [accountId, resourceId, accountId, renewalGenerationId, requested],
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Free-v1 workspace storage quota exceeded (limit 1073741824 bytes).',
    },
    {
      name: 'quota:storage-global',
      predicate: `COALESCE((SELECT SUM(bytes) FROM storage_byte_attribution WHERE ${excludeRenewal}),0)+? <= (SELECT storage_global_bytes_limit FROM entitlement_versions WHERE policy_version='free-v1')`,
      values: [renewalGenerationId, requested],
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Permahub storage capacity reached (global limit 10737418240 bytes).',
    },
  ];
}

export function previewQuotaGuards(accountId: string, expiresAt: number, excludeWorkloadId?: string): SqlGuard[] {
  const exclusion = excludeWorkloadId ? ' AND id<>?' : '';
  const values: QuotaSqlValue[] = excludeWorkloadId ? [accountId, excludeWorkloadId] : [accountId];
  const globalValues: QuotaSqlValue[] = excludeWorkloadId ? [excludeWorkloadId] : [];
  return [
    {
      name: 'quota:preview-lifetime',
      predicate:
        "? <= unixepoch()+((SELECT preview_lifetime_days FROM entitlement_versions WHERE policy_version='free-v1')*86400)",
      values: [expiresAt],
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Free-v1 preview lifetime exceeded (limit 7 days).',
    },
    {
      name: 'quota:preview-account-concurrency',
      predicate:
        "(SELECT COUNT(*) FROM product_workloads WHERE account_id=? AND desired_state='running' AND expires_at>unixepoch()" +
        exclusion +
        ") < (SELECT preview_concurrency_limit FROM entitlement_versions WHERE policy_version='free-v1')",
      values,
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Free-v1 concurrent previews per account exceeded (limit 1).',
    },
    {
      name: 'quota:preview-global-concurrency',
      predicate:
        "(SELECT COUNT(*) FROM product_workloads WHERE desired_state='running' AND expires_at>unixepoch()" +
        (excludeWorkloadId ? ' AND id<>?' : '') +
        ") < (SELECT preview_global_concurrency_limit FROM entitlement_versions WHERE policy_version='free-v1')",
      values: globalValues,
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Permahub concurrent previews reached (global limit 25).',
    },
  ];
}

export function buildQuotaGuards(accountId: string, durationMs: number, monthStart: number): SqlGuard[] {
  const active = "state NOT IN ('ready','failed','cancelled','expired')";
  return [
    {
      name: 'quota:build-max-time',
      predicate: "? <= (SELECT build_max_time_minutes*60000 FROM entitlement_versions WHERE policy_version='free-v1')",
      values: [durationMs],
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Free-v1 maximum build time exceeded (limit 15 minutes per build).',
    },
    {
      name: 'quota:build-account-concurrency',
      predicate:
        '(SELECT COUNT(*) FROM source_builds WHERE account_id=? AND ' +
        active +
        ") < (SELECT build_concurrency_limit FROM entitlement_versions WHERE policy_version='free-v1')",
      values: [accountId],
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Free-v1 concurrent builds per account exceeded (limit 1).',
    },
    {
      name: 'quota:build-monthly-minutes',
      predicate:
        "COALESCE((SELECT SUM(u.consumed) FROM usage_receipts u JOIN reservations r ON r.id=u.reservation_id WHERE r.account_id=? AND r.meter='build_wall_ms' AND u.created_at>=?),0)+COALESCE((SELECT SUM(r.amount) FROM reservations r JOIN commands c ON c.id=r.command_id WHERE r.account_id=? AND r.meter='build_wall_ms' AND r.state='held' AND c.created_at>=?),0)+? <= (SELECT build_minutes_monthly_limit*60000 FROM entitlement_versions WHERE policy_version='free-v1')",
      values: [accountId, monthStart, accountId, monthStart, durationMs],
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Free-v1 monthly build time quota exceeded (limit 60 minutes per UTC month).',
    },
  ];
}

export function previewEscrowGuard(accountId: string, window: string, amountUakt: number): SqlGuard {
  return {
    name: 'quota:preview-escrow-monthly',
    predicate:
      "COALESCE((SELECT used+reserved FROM usage_counters WHERE account_id=? AND meter='preview_escrow_uakt' AND window=?),0)+? <= CAST(REPLACE((SELECT preview_escrow_monthly_limit FROM entitlement_versions WHERE policy_version='free-v1'),' AKT','') AS INTEGER)*1000000",
    values: [accountId, window, amountUakt],
    code: 'QUOTA_EXCEEDED',
    status: 429,
    message: 'Free-v1 monthly preview escrow quota exceeded (limit 5000000 uAKT / 5 AKT).',
  };
}

export async function consumeEgress(
  db: D1DatabaseSession,
  accountId: string | null,
  bytes: number,
  now = Date.now(),
): Promise<{ allowed: true } | { allowed: false; scope: 'account' | 'global'; limit: number }> {
  const amount = Math.max(0, Math.trunc(bytes));
  if (!amount) return { allowed: true };
  const window = new Date(now).toISOString().slice(0, 7);
  const checkId = crypto.randomUUID();
  const oneRow = (name: string) =>
    db
      .prepare(
        'INSERT INTO quota_usage_guards(check_id,guard_name,allowed) VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)',
      )
      .bind(checkId, name);
  try {
    const statements: D1PreparedStatement[] = [];
    if (accountId) {
      statements.push(
        db
          .prepare(
            "INSERT INTO quota_usage_account(account_id,window,used_bytes,updated_at) SELECT ?,?,?,? WHERE ? <= (SELECT egress_monthly_bytes_limit FROM entitlement_versions WHERE policy_version='free-v1') ON CONFLICT(account_id,window) DO UPDATE SET used_bytes=used_bytes+excluded.used_bytes,updated_at=excluded.updated_at WHERE quota_usage_account.used_bytes+excluded.used_bytes <= (SELECT egress_monthly_bytes_limit FROM entitlement_versions WHERE policy_version='free-v1')",
          )
          .bind(accountId, window, amount, Math.floor(now / 1000), amount),
        oneRow('account-egress'),
      );
    }
    statements.push(
      db
        .prepare(
          "INSERT INTO quota_usage_global(window,used_bytes,updated_at) SELECT ?,?,? WHERE ? <= (SELECT egress_global_monthly_bytes_limit FROM entitlement_versions WHERE policy_version='free-v1') ON CONFLICT(window) DO UPDATE SET used_bytes=used_bytes+excluded.used_bytes,updated_at=excluded.updated_at WHERE quota_usage_global.used_bytes+excluded.used_bytes <= (SELECT egress_global_monthly_bytes_limit FROM entitlement_versions WHERE policy_version='free-v1')",
        )
        .bind(window, amount, Math.floor(now / 1000), amount),
      oneRow('global-egress'),
      db.prepare('DELETE FROM quota_usage_guards WHERE check_id=?').bind(checkId),
    );
    await db.batch(statements);
    return { allowed: true };
  } catch (error) {
    if (!String(error).includes('CHECK constraint failed: allowed=1')) throw error;
    const [account, global] = await Promise.all([
      accountId
        ? db
            .prepare('SELECT used_bytes FROM quota_usage_account WHERE account_id=? AND window=?')
            .bind(accountId, window)
            .first<{ used_bytes: number }>()
        : Promise.resolve(null),
      db
        .prepare('SELECT used_bytes FROM quota_usage_global WHERE window=?')
        .bind(window)
        .first<{ used_bytes: number }>(),
    ]);
    const accountLimit = 10_737_418_240,
      globalLimit = 107_374_182_400;
    if (accountId && (account?.used_bytes ?? 0) + amount > accountLimit)
      return { allowed: false, scope: 'account', limit: accountLimit };
    return { allowed: false, scope: 'global', limit: globalLimit };
  }
}

export async function consumeBuildLogRate(
  db: D1DatabaseSession,
  accountId: string,
  buildId: string,
  bytes: number,
  now = Date.now(),
): Promise<boolean> {
  const amount = Math.max(0, Math.trunc(bytes));
  if (!amount) return true;
  const second = Math.floor(now / 1000),
    checkId = crypto.randomUUID();
  try {
    await db.batch([
      db
        .prepare(
          "INSERT INTO quota_log_rate(account_id,build_id,second,used_bytes) SELECT ?,?,?,? WHERE ? <= (SELECT log_rate_bytes_per_second FROM entitlement_versions WHERE policy_version='free-v1') ON CONFLICT(account_id,build_id,second) DO UPDATE SET used_bytes=used_bytes+excluded.used_bytes WHERE quota_log_rate.used_bytes+excluded.used_bytes <= (SELECT log_rate_bytes_per_second FROM entitlement_versions WHERE policy_version='free-v1')",
        )
        .bind(accountId, buildId, second, amount, amount),
      db
        .prepare(
          'INSERT INTO quota_usage_guards(check_id,guard_name,allowed) VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)',
        )
        .bind(checkId, 'build-log-rate'),
      db.prepare('DELETE FROM quota_usage_guards WHERE check_id=?').bind(checkId),
      db.prepare('DELETE FROM quota_log_rate WHERE second<?').bind(second - 60),
    ]);
    return true;
  } catch (error) {
    if (String(error).includes('CHECK constraint failed: allowed=1')) return false;
    throw error;
  }
}
