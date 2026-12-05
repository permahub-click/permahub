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
      '(' + input.countSql + ") < (SELECT " + input.limit + " FROM entitlement_versions WHERE policy_version='free-v1')",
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
    countSql: "SELECT COUNT(*) FROM workspaces WHERE account_id=? AND status='active'",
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
    countSql: 'SELECT COUNT(*) FROM bucket_repositories r ' +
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
    countSql: 'SELECT COUNT(*) FROM product_resources r JOIN projects p ON p.id=r.project_id ' +
      'WHERE p.workspace_id=(SELECT workspace_id FROM projects WHERE id=?) AND r.kind=?',
    values: [projectId, kind],
    maximum,
  });
}
