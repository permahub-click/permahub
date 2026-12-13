import { canonicalize, sha256 } from '@permahub/shared';
import { ControlError, settleReservation } from '../control-plane/commands';
import { assertCommandAuthorization, type OutboxEvent } from '../control-plane/delivery';
import type { ProductPorts } from './domain';
import * as C from './contracts';
import { resourcePermission } from '../access/policy';

/** Outbox consumer for an already admitted, reserved scoped backup. The trusted
 * publisher owns its journal: publish claims once; reconcile MUST NOT repeat a
 * write. A missing receipt leaves the durable job and reservation unresolved. */
export async function dispatchForgeBackupEvent(db: D1DatabaseSession, event: OutboxEvent, ports: ProductPorts) {
  const now = () => Math.floor(Date.now() / 1000);
  if (event.type !== 'appforge.backup') throw new ControlError('INVALID_ARGUMENT', 400, 'Not a backup event');
  const owned = await db
    .prepare(
      'SELECT 1 FROM outbox WHERE event_id=? AND command_id=? AND account_id=? AND resource_id=? AND type=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL',
    )
    .bind(
      event.event_id,
      event.command_id,
      event.account_id,
      event.resource_id,
      event.type,
      event.version,
      event.lease_owner,
      now(),
    )
    .first();
  if (!owned) throw new ControlError('VERSION_CONFLICT', 409, 'Backup outbox lease is stale');
  const job = await db
    .prepare(
      `SELECT j.*,c.account_id AS actor FROM forge_backup_jobs j JOIN commands c ON c.id=j.command_id AND c.type='appforge.backup' AND c.resource_id=j.release_id WHERE j.command_id=? AND j.release_id=? AND j.account_id=?`,
    )
    .bind(event.command_id, event.resource_id, event.account_id)
    .first<{
      command_id: string;
      actor: string;
      release_id: string;
      account_id: string;
      document: string;
      content_sha256: string;
      size: number;
      verification_ref: string;
      phase: string;
      version: number;
    }>();
  if (!job) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Admitted backup job not found');
  const document = JSON.parse(job.document);
  C.metadata(document.metadata);
  C.manifest(document.manifest);
  if (
    canonicalize(document) !== job.document ||
    document.scope !== 'metadata-manifest-references' ||
    document.account_id !== event.account_id ||
    document.release_id !== event.resource_id ||
    (await sha256(new TextEncoder().encode(job.document))) !== job.content_sha256 ||
    new TextEncoder().encode(job.document).length !== job.size
  )
    throw new ControlError('INTEGRITY_MISMATCH', 422, 'Stored scoped backup document is inconsistent');
  let receipt = await db
    .prepare('SELECT locator,evidence_ref FROM forge_backups WHERE command_id=?')
    .bind(event.command_id)
    .first<{ locator: string; evidence_ref: string }>();
  if (!receipt) {
    if (!ports.backupForge)
      throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Trusted backup publisher unavailable');
    const access = resourcePermission('f.app_id', job.actor, 'write');
    const canPublish = `EXISTS(SELECT 1 FROM forge_releases f WHERE f.id=forge_backup_jobs.release_id AND f.account_id=forge_backup_jobs.account_id AND ${access.predicate})`;
    if (job.phase === 'prepared') {
      await assertCommandAuthorization(db, event.command_id);
      if (
        !(await db
          .prepare(`SELECT 1 FROM forge_backup_jobs WHERE command_id=? AND ${canPublish}`)
          .bind(event.command_id, ...access.values)
          .first())
      )
        throw new ControlError('FORBIDDEN', 403, 'Current AppForge write permission is required');
      const admitted = await db
        .prepare(
          "SELECT 1 FROM reservations r JOIN meter_policies p ON p.account_id=r.account_id AND p.meter=r.meter AND p.window=r.window AND p.version=r.policy_version WHERE r.command_id=? AND r.state='held' AND r.amount=? AND r.expires_at>? AND p.approved_by IS NOT NULL AND p.approved_at IS NOT NULL AND p.limit_amount IS NOT NULL",
        )
        .bind(event.command_id, job.size, now())
        .first();
      if (!admitted) throw new ControlError('POLICY_UNCONFIGURED', 503, 'Backup admission expired or policy changed');
    }
    const claimed =
      job.phase === 'prepared' &&
      (await db
        .prepare(
          `UPDATE forge_backup_jobs SET phase='attempted',version=version+1 WHERE command_id=? AND phase='prepared' AND version=? AND EXISTS(SELECT 1 FROM outbox WHERE event_id=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL) AND EXISTS(SELECT 1 FROM commands c JOIN accounts a ON a.id=c.account_id JOIN account_keys k ON k.id=c.key_id AND k.account_id=c.account_id WHERE c.id=forge_backup_jobs.command_id AND c.account_id=? AND a.status='active' AND a.auth_version=c.auth_version AND k.status='active' AND k.role='owner' AND c.status IN ('accepted','running')) AND EXISTS(SELECT 1 FROM reservations r JOIN meter_policies p ON p.account_id=r.account_id AND p.meter=r.meter AND p.window=r.window AND p.version=r.policy_version WHERE r.command_id=forge_backup_jobs.command_id AND r.state='held' AND r.amount=forge_backup_jobs.size AND r.expires_at>? AND p.approved_by IS NOT NULL AND p.approved_at IS NOT NULL AND p.limit_amount IS NOT NULL) AND ${canPublish} RETURNING command_id`,
        )
        .bind(
          event.command_id,
          job.version,
          event.event_id,
          event.version,
          event.lease_owner,
          now(),
          job.actor,
          now(),
          ...access.values,
        )
        .first());
    if (job.phase === 'prepared' && !claimed)
      throw new ControlError('VERSION_CONFLICT', 409, 'Backup admission or lease changed before publication');
    const result = await ports.backupForge({
      accountId: event.account_id,
      releaseId: event.resource_id,
      operationId: 'forge-backup:' + event.command_id,
      mode: claimed ? 'publish' : 'reconcile',
      network: 'irys-devnet',
      scope: 'metadata-manifest-references',
      document: job.document,
      contentSha256: job.content_sha256,
      verificationEvidenceRef: job.verification_ref,
    });
    if (!result) throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Backup outcome requires reconciliation', true);
    if (
      result.network !== 'irys-devnet' ||
      !/^[A-Za-z0-9_-]{43,44}$/.test(result.locator) ||
      result.contentSha256 !== job.content_sha256 ||
      result.size !== job.size ||
      !result.evidenceRef ||
      result.evidenceRef.length > 512 ||
      !Number.isSafeInteger(result.verifiedAt) ||
      result.verifiedAt > now() + 30 ||
      result.verifiedAt < now() - 300
    )
      throw new ControlError('INTEGRITY_MISMATCH', 422, 'Backup receipt does not match scoped Devnet document');
    await db.batch([
      db
        .prepare(
          "INSERT INTO command_guards VALUES(?,'backup-delivery',CASE WHEN EXISTS(SELECT 1 FROM outbox WHERE event_id=? AND version=? AND lease_owner=? AND lease_until>? AND delivered_at IS NULL) THEN 1 ELSE 0 END)",
        )
        .bind(crypto.randomUUID(), event.event_id, event.version, event.lease_owner, now()),
      db
        .prepare(
          "INSERT INTO forge_backups(command_id,release_id,account_id,scope,network,locator,content_sha256,size,evidence_ref,verified_at) VALUES(?,?,?,'metadata-manifest-references','irys-devnet',?,?,?,?,?) ON CONFLICT(command_id) DO NOTHING",
        )
        .bind(
          event.command_id,
          event.resource_id,
          event.account_id,
          result.locator,
          result.contentSha256,
          result.size,
          result.evidenceRef,
          result.verifiedAt,
        ),
      db
        .prepare("UPDATE forge_backup_jobs SET phase='verified',version=version+1 WHERE command_id=?")
        .bind(event.command_id),
    ]);
    receipt = { locator: result.locator, evidence_ref: result.evidenceRef };
  }
  const reservation = await db
    .prepare('SELECT id FROM reservations WHERE command_id=?')
    .bind(event.command_id)
    .first<{ id: string }>();
  if (!reservation) throw new ControlError('INTEGRITY_MISMATCH', 422, 'Backup reservation missing');
  await settleReservation(db, reservation.id, 'forge-backup:' + event.command_id, job.size);
  await db
    .prepare(
      "UPDATE commands SET status='succeeded',result=json_set(result,'$.status','succeeded') WHERE id=? AND type='appforge.backup' AND status IN ('accepted','running')",
    )
    .bind(event.command_id)
    .run();
  // Caller (dispatchOutbox) acknowledges delivery once this consumer returns.
  return receipt;
}
