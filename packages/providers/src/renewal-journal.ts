import { DatabaseSync } from 'node:sqlite';
import { constants } from 'node:fs';
import { open, lstat } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { ProviderError } from './validation';
import type { NativeReceipt } from './storage';

export interface RenewalAsset {
  path: string;
  sha256: string;
  size: number;
  locator: string;
  signedTransaction: string;
  receipt?: NativeReceipt;
  readbackVerified?: boolean;
}
export interface RenewalStage {
  sourceId: string;
  requestHash: string;
  expiresAt: number;
  assets: RenewalAsset[];
  generationId?: string;
  manifestSha256?: string;
  state: 'prepared' | 'publishing' | 'verified';
  receiptRef?: string;
}
/** Durable intent/attempt journal. An attempted upload is never made retryable by
 * expiry or restart. Only never-attempted prepared stages can expire safely. */
export class RenewalJournal {
  private constructor(private db: DatabaseSync) {}
  static async open(path: string): Promise<RenewalJournal> {
    if (!isAbsolute(path)) throw new ProviderError('POLICY_UNCONFIGURED', 'Renewal journal path must be absolute');
    const parent = await lstat(dirname(path));
    if (!parent.isDirectory() || parent.isSymbolicLink() || parent.mode & 0o077 || parent.uid !== process.getuid?.())
      throw new ProviderError('POLICY_UNCONFIGURED', 'Renewal journal requires an owned private directory');
    const file = await open(path, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.mode & 0o077 || stat.uid !== process.getuid?.())
        throw new ProviderError('POLICY_UNCONFIGURED', 'Renewal journal must be an owned private file');
    } finally {
      await file.close();
    }
    const db = new DatabaseSync(path);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS renewal_stages (
        source_id TEXT PRIMARY KEY, request_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
        generation_id TEXT UNIQUE, locator_hash TEXT, state TEXT NOT NULL CHECK(state IN ('prepared','publishing','verified')),
        document TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS renewal_stage_locators ON renewal_stages(locator_hash);
    `);
    return new RenewalJournal(db);
  }
  get(sourceId: string): RenewalStage | undefined {
    const row = this.db.prepare('SELECT document FROM renewal_stages WHERE source_id=?').get(sourceId) as
      | { document: string }
      | undefined;
    return row ? (JSON.parse(row.document) as RenewalStage) : undefined;
  }
  private locatorHash(locators: readonly string[]): string {
    return createHash('sha256')
      .update(JSON.stringify([...locators].sort()))
      .digest('hex');
  }
  expirePrepared(now: number): void {
    this.db.prepare("DELETE FROM renewal_stages WHERE state='prepared' AND expires_at<=?").run(now);
  }
  prepared(stage: RenewalStage): RenewalStage {
    // The admission cap and unique source claim share one SQLite writer transaction.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare(
          "SELECT COUNT(*) AS n FROM renewal_stages WHERE state='publishing' OR (state='prepared' AND expires_at>?)",
        )
        .get(Math.floor(Date.now() / 1000)) as {
        n: number;
      };
      if (!this.get(stage.sourceId) && row.n >= 256)
        throw new ProviderError('RESOURCE_BUSY', 'Renewal staging capacity requires maintenance');
      this.db
        .prepare(
          "INSERT OR IGNORE INTO renewal_stages(source_id,request_hash,expires_at,locator_hash,state,document) VALUES(?,?,?,?,'prepared',?)",
        )
        .run(
          stage.sourceId,
          stage.requestHash,
          stage.expiresAt,
          this.locatorHash(stage.assets.map((asset) => asset.locator)),
          JSON.stringify(stage),
        );
      const winner = this.get(stage.sourceId)!;
      if (winner.requestHash !== stage.requestHash)
        throw new ProviderError('IDEMPOTENCY_CONFLICT', 'Renewal source intent differs');
      this.db.exec('COMMIT');
      return winner;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  find(locators: readonly string[]): RenewalStage | undefined {
    const rows = this.db
      .prepare('SELECT document FROM renewal_stages WHERE locator_hash=?')
      .all(this.locatorHash(locators)) as { document: string }[];
    return rows
      .map((row) => JSON.parse(row.document) as RenewalStage)
      .find(
        (stage) =>
          stage.assets.length === locators.length && stage.assets.every((asset) => locators.includes(asset.locator)),
      );
  }
  refresh(stage: RenewalStage, expiresAt: number): RenewalStage {
    const refreshed = { ...stage, expiresAt };
    this.db
      .prepare(
        "UPDATE renewal_stages SET expires_at=?,document=? WHERE source_id=? AND request_hash=? AND state='prepared'",
      )
      .run(expiresAt, JSON.stringify(refreshed), stage.sourceId, stage.requestHash);
    return this.get(stage.sourceId)!;
  }
  publication(generationId: string): RenewalStage | undefined {
    const row = this.db.prepare('SELECT document FROM renewal_stages WHERE generation_id=?').get(generationId) as
      | { document: string }
      | undefined;
    return row ? (JSON.parse(row.document) as RenewalStage) : undefined;
  }
  claim(stage: RenewalStage, generationId: string, manifestSha256: string, now: number): RenewalStage {
    const attempted: RenewalStage = { ...stage, generationId, manifestSha256, state: 'publishing' };
    const result = this.db
      .prepare(
        "UPDATE renewal_stages SET generation_id=?,state='publishing',document=? WHERE source_id=? AND request_hash=? AND state='prepared' AND locator_hash=? AND expires_at>?",
      )
      .run(
        generationId,
        JSON.stringify(attempted),
        stage.sourceId,
        stage.requestHash,
        this.locatorHash(stage.assets.map((asset) => asset.locator)),
        now,
      );
    if (!result.changes)
      throw new ProviderError('OUTCOME_UNKNOWN', 'Publication already attempted or stage expired', 'unknown');
    return attempted;
  }
  recordAsset(stage: RenewalStage, locator: string, receipt: NativeReceipt, readbackVerified = false): RenewalStage {
    const current = this.publication(stage.generationId!);
    if (!current || current.state !== 'publishing')
      throw new ProviderError('OUTCOME_UNKNOWN', 'Publication claim changed', 'unknown');
    const previous = JSON.stringify(current);
    const asset = current.assets.find((item) => item.locator === locator);
    if (!asset) throw new ProviderError('INTEGRITY_MISMATCH', 'Unknown published asset');
    if (asset.receipt && JSON.stringify(asset.receipt) !== JSON.stringify(receipt))
      throw new ProviderError('INTEGRITY_MISMATCH', 'Published receipt changed');
    asset.receipt = receipt;
    asset.readbackVerified = asset.readbackVerified || readbackVerified;
    const result = this.db
      .prepare(
        "UPDATE renewal_stages SET document=? WHERE source_id=? AND generation_id=? AND state='publishing' AND document=?",
      )
      .run(JSON.stringify(current), current.sourceId, current.generationId!, previous);
    if (!result.changes) throw new ProviderError('OUTCOME_UNKNOWN', 'Publication evidence changed', 'unknown');
    return current;
  }
  complete(stage: RenewalStage, receiptRef: string): void {
    const current = this.publication(stage.generationId!);
    if (
      !current ||
      current.state !== 'publishing' ||
      current.assets.some((asset) => !asset.receipt || !asset.readbackVerified)
    )
      throw new ProviderError('OUTCOME_UNKNOWN', 'Complete publication evidence missing', 'unknown');
    const verified = { ...current, state: 'verified', receiptRef };
    const result = this.db
      .prepare(
        "UPDATE renewal_stages SET state='verified',document=? WHERE source_id=? AND generation_id=? AND state='publishing'",
      )
      .run(JSON.stringify(verified), stage.sourceId, stage.generationId!);
    if (!result.changes) throw new ProviderError('OUTCOME_UNKNOWN', 'Publication journal claim changed', 'unknown');
  }
  close(): void {
    this.db.close();
  }
}
