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
      CREATE INDEX IF NOT EXISTS renewal_stage_expiry ON renewal_stages(state,expires_at);
      CREATE TABLE IF NOT EXISTS renewal_asset_evidence (
        generation_id TEXT NOT NULL REFERENCES renewal_stages(generation_id), locator TEXT NOT NULL,
        receipt TEXT NOT NULL, readback_verified INTEGER NOT NULL CHECK(readback_verified IN (0,1)),
        PRIMARY KEY (generation_id,locator)
      ) WITHOUT ROWID;
    `);
    return new RenewalJournal(db);
  }
  get(sourceId: string): RenewalStage | undefined {
    const row = this.db.prepare('SELECT document FROM renewal_stages WHERE source_id=?').get(sourceId) as
      | { document: string }
      | undefined;
    return row ? this.restore(row.document) : undefined;
  }
  private restore(document: string): RenewalStage {
    const stage = JSON.parse(document) as RenewalStage;
    if (stage.state !== 'publishing' || !stage.generationId) return stage;
    const assets = new Map(stage.assets.map((asset) => [asset.locator, asset]));
    const rows = this.db
      .prepare('SELECT locator,receipt,readback_verified FROM renewal_asset_evidence WHERE generation_id=?')
      .all(stage.generationId) as { locator: string; receipt: string; readback_verified: number }[];
    for (const row of rows) {
      const asset = assets.get(row.locator);
      if (!asset || (asset.receipt && JSON.stringify(asset.receipt) !== row.receipt))
        throw new ProviderError('INTEGRITY_MISMATCH', 'Publication evidence differs from stage');
      asset.receipt = JSON.parse(row.receipt);
      asset.readbackVerified = asset.readbackVerified || row.readback_verified === 1;
    }
    return stage;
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
    const result = this.db
      .prepare(
        "UPDATE renewal_stages SET expires_at=?,document=? WHERE source_id=? AND request_hash=? AND state='prepared' AND document=?",
      )
      .run(expiresAt, JSON.stringify(refreshed), stage.sourceId, stage.requestHash, JSON.stringify(stage));
    if (!result.changes) throw new ProviderError('RESOURCE_BUSY', 'Prepared stage changed during refresh');
    return refreshed;
  }
  publication(generationId: string): RenewalStage | undefined {
    const row = this.db.prepare('SELECT document FROM renewal_stages WHERE generation_id=?').get(generationId) as
      | { document: string }
      | undefined;
    return row ? this.restore(row.document) : undefined;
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
  // Persist only the small proof for each asset. Rewriting every signed payload
  // on every acknowledgement makes the per-generation byte cost quadratic.
  recordAsset(stage: RenewalStage, locator: string, receipt: NativeReceipt, readbackVerified = false): void {
    const asset = stage.assets.find((item) => item.locator === locator);
    const encoded = JSON.stringify(receipt);
    if (!asset || locator !== receipt.id || (asset.receipt && JSON.stringify(asset.receipt) !== encoded))
      throw new ProviderError('INTEGRITY_MISMATCH', 'Published receipt changed');
    const result = this.db
      .prepare(`INSERT INTO renewal_asset_evidence(generation_id,locator,receipt,readback_verified)
        SELECT generation_id,?,?,? FROM renewal_stages WHERE generation_id=? AND source_id=? AND state='publishing'
        ON CONFLICT(generation_id,locator) DO UPDATE SET readback_verified=MAX(readback_verified,excluded.readback_verified)
        WHERE receipt=excluded.receipt`)
      .run(locator, encoded, Number(readbackVerified), stage.generationId!, stage.sourceId);
    if (!result.changes) throw new ProviderError('OUTCOME_UNKNOWN', 'Publication evidence changed', 'unknown');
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
