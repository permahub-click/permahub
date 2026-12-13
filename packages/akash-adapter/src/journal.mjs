import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { AdapterError, finite, hash } from './protocol.mjs';

// One local durable volume; SQLite serializes admission and dispatch across processes.
export class SqliteJournal {
  constructor(path, { maxOperations, maxInbox }) {
    finite(maxOperations);
    finite(maxInbox);
    if (path === ':memory:') throw new Error('A persistent journal path is required.');
    this.maxOperations = maxOperations;
    this.maxInbox = maxInbox;
    this.db = new DatabaseSync(path);
    chmodSync(path, 0o600);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS operations (
        operation_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, workload_id TEXT NOT NULL,
        request_hash TEXT NOT NULL, command TEXT NOT NULL, state TEXT NOT NULL,
        result TEXT, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS inbox (
        key_id TEXT NOT NULL, request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
        operation_id TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY(key_id,request_id));`);
  }
  get(id) {
    const row = this.db.prepare('SELECT * FROM operations WHERE operation_id=?').get(id);
    return row
      ? { ...row, command: JSON.parse(row.command), result: row.result ? JSON.parse(row.result) : null }
      : null;
  }
  admit(command, credential, now, storageId = command.operation_id) {
    const semanticHash = hash(command);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const inbox = this.db
        .prepare('SELECT * FROM inbox WHERE key_id=? AND request_id=?')
        .get(credential.key_id, credential.request_id);
      if (inbox && (inbox.request_hash !== semanticHash || inbox.operation_id !== storageId))
        throw new AdapterError('NONCE_REPLAY', 409, 'Request ID was used for different content.');
      const existing = this.get(storageId);
      if (existing && existing.request_hash !== semanticHash && command.kind !== 'operation_status')
        throw new AdapterError('IDEMPOTENCY_CONFLICT', 409, 'Operation ID has different content.');
      if (!inbox) {
        if (this.db.prepare('SELECT count(*) AS count FROM inbox').get().count >= this.maxInbox)
          throw new AdapterError('JOURNAL_CAPACITY', 503, 'Journal capacity requires operator attention.');
        this.db
          .prepare('INSERT INTO inbox VALUES(?,?,?,?,?)')
          .run(credential.key_id, credential.request_id, semanticHash, storageId, now);
      }
      if (!existing && command.kind !== 'operation_status') {
        if (this.db.prepare('SELECT count(*) AS count FROM operations').get().count >= this.maxOperations)
          throw new AdapterError('JOURNAL_CAPACITY', 503, 'Journal capacity requires operator attention.');
        // authorization_ref is a lookup reference, never a bearer signer capability.
        this.db
          .prepare('INSERT INTO operations VALUES(?,?,?,?,?,?,?,?)')
          .run(
            storageId,
            command.account_id,
            command.workload_id,
            semanticHash,
            JSON.stringify(command),
            'accepted',
            null,
            now,
          );
      }
      this.db.exec('COMMIT');
      return { operation: existing ?? this.get(storageId), replay: Boolean(inbox) };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  record(id, state, result, now) {
    this.db
      .prepare('UPDATE operations SET state=?,result=?,updated_at=? WHERE operation_id=?')
      .run(state, JSON.stringify(result), now, id);
  }
  claimDispatch(id, now) {
    return (
      this.db
        .prepare("UPDATE operations SET state='dispatching',updated_at=? WHERE operation_id=? AND state='accepted'")
        .run(now, id).changes === 1
    );
  }
  capacity() {
    const { operations, inbox } = this.db
      .prepare('SELECT (SELECT count(*) FROM operations) AS operations, (SELECT count(*) FROM inbox) AS inbox')
      .get();
    return {
      operations,
      inbox,
      maxOperations: this.maxOperations,
      maxInbox: this.maxInbox,
      full: operations >= this.maxOperations || inbox >= this.maxInbox,
    };
  }
  // Offline maintenance only. Keep the original ledger and all replay records intact.
  exportSnapshot(parent) {
    const dir = mkdtempSync(join(parent, 'akash-snapshot-'));
    const file = join(dir, 'journal.sqlite');
    this.db.prepare('VACUUM INTO ?').run(file);
    chmodSync(file, 0o600);
    return file;
  }
  close() {
    this.db.close();
  }
}
