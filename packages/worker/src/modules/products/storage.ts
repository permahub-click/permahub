import { integer, opaqueId, strictObject } from '@permahub/shared/contracts/v2';

const workspaceUsage = strictObject({
  workspace_id: opaqueId,
  attributed_bytes: integer,
  preparing_bytes: integer,
  verified_bytes: integer,
});

export type WorkspaceStorageUsage = ReturnType<typeof workspaceUsage>;
export interface StorageUsage {
  account_id: string;
  unit: 'bytes';
  basis: 'registered-content';
  generation_policy: 'lifetime-verified';
  attributed_bytes: number;
  preparing_bytes: number;
  verified_bytes: number;
  workspaces: WorkspaceStorageUsage[];
}

/** Execute alongside the signed usage query's authorization/nonce fences so
 * account totals and workspace totals observe the same transaction snapshot. */
export function storageUsageStatement(db: D1DatabaseSession, accountId: string): D1PreparedStatement {
  return db
    .prepare(
      "SELECT w.id AS workspace_id,COALESCE(SUM(s.bytes),0) AS attributed_bytes,COALESCE(SUM(CASE WHEN s.state='preparing' THEN s.bytes ELSE 0 END),0) AS preparing_bytes,COALESCE(SUM(CASE WHEN s.state='verified' THEN s.bytes ELSE 0 END),0) AS verified_bytes FROM workspaces w LEFT JOIN storage_byte_attribution s ON s.account_id=w.account_id AND s.workspace_id=w.id WHERE w.account_id=? GROUP BY w.id ORDER BY w.id",
    )
    .bind(accountId);
}

export function summarizeStorageUsage(accountId: string, rows: unknown[]): StorageUsage {
  const workspaces = rows.map((row) => workspaceUsage(row));
  const usage: StorageUsage = {
    account_id: accountId,
    unit: 'bytes',
    basis: 'registered-content',
    generation_policy: 'lifetime-verified',
    attributed_bytes: 0,
    preparing_bytes: 0,
    verified_bytes: 0,
    workspaces,
  };
  for (const workspace of workspaces) {
    usage.attributed_bytes += workspace.attributed_bytes;
    usage.preparing_bytes += workspace.preparing_bytes;
    usage.verified_bytes += workspace.verified_bytes;
  }
  // Do not silently round storage totals beyond the JSON safe-integer range.
  integer(usage.attributed_bytes, 'storage.attributed_bytes');
  integer(usage.preparing_bytes, 'storage.preparing_bytes');
  integer(usage.verified_bytes, 'storage.verified_bytes');
  return usage;
}
