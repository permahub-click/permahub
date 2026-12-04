import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';

const db = env.CONTROL_DB.withSession('first-primary');
const canonicalResult = '{"status":"cancelled"}';
const operationType = 'recovery.cancel';
const nowValue = '2026-12-05T12:00:00.000Z';

interface Fixture {
  accountId: string;
  keyId: string;
  requestId: string;
  operationId: string;
  idempotencyKey: string;
  requestHash: string;
}

interface TriggerSupport {
  ignore: boolean;
  abort: boolean;
}

let triggerSupport: TriggerSupport = { ignore: false, abort: false };

function unique(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return errorMessage(error);
  }
  throw new Error('Expected the D1 operation to reject');
}

async function fixture(options: {
  accountStatus?: 'active' | 'suspended';
  authVersion?: number;
  createdAuthVersion?: number;
  keyRole?: 'owner' | 'recovery' | 'member';
  keyStatus?: 'active' | 'revoked';
} = {}): Promise<Fixture> {
  const accountId = unique('parity_account');
  const keyId = unique('parity_key');
  const requestId = unique('parity_request');
  const seeded: Fixture = {
    accountId,
    keyId,
    requestId,
    operationId: unique('parity_operation'),
    idempotencyKey: unique('parity_idempotency'),
    requestHash: unique('hash'),
  };
  await db.batch([
    db
      .prepare('INSERT INTO parity_accounts(id,auth_version,status) VALUES(?,?,?)')
      .bind(accountId, options.authVersion ?? 7, options.accountStatus ?? 'active'),
    db
      .prepare('INSERT INTO parity_keys(id,account_id,role,status) VALUES(?,?,?,?)')
      .bind(keyId, accountId, options.keyRole ?? 'owner', options.keyStatus ?? 'active'),
    db
      .prepare(
        'INSERT INTO parity_requests(id,account_id,recovery_key_id,state,created_auth_version,not_before,deadline,terminal_operation_id,transitioned_at) VALUES(?,?,?,\'pending\',?,?,?,NULL,NULL)',
      )
      .bind(
        requestId,
        accountId,
        keyId,
        options.createdAuthVersion ?? options.authVersion ?? 7,
        '2026-12-01T00:00:00.000Z',
        '2026-12-31T00:00:00.000Z',
      ),
  ]);
  return seeded;
}

function auditInsert(f: Fixture, now: string, detail: string | null = '{"state":"cancelled"}') {
  return db
    .prepare(
      "INSERT INTO parity_audit(id,account_id,actor,operation_id,event_type,resource_id,detail,created_at) SELECT ?,?, ?,?,'recovery.cancel',?,?,? FROM parity_requests WHERE id=? AND account_id=? AND state='cancelled' AND terminal_operation_id=?",
    )
    .bind(
      unique('parity_audit'),
      f.accountId,
      f.keyId,
      f.operationId,
      f.requestId,
      detail,
      now,
      f.requestId,
      f.accountId,
      f.operationId,
    );
}

function commandBatch(
  f: Fixture,
  options: {
    now?: string;
    detail?: string | null;
    matchS6?: boolean;
    duplicateAudit?: boolean;
    accountId?: string;
    requestId?: string;
    keyId?: string;
    requestHash?: string;
  } = {},
) {
  const now = options.now ?? nowValue;
  const accountId = options.accountId ?? f.accountId;
  const requestId = options.requestId ?? f.requestId;
  const keyId = options.keyId ?? f.keyId;
  const audit = auditInsert(f, now, options.detail === undefined ? '{"state":"cancelled"}' : options.detail);
  const statements = [
    db
      .prepare(
        "INSERT INTO parity_commands(id,account_id,key_id,type,idempotency_key,request_hash,status,result,created_at,completed_at) VALUES(?,?,?,?,?,?,'running','{}',?,NULL)",
      )
      .bind(
        f.operationId,
        accountId,
        keyId,
        operationType,
        f.idempotencyKey,
        options.requestHash ?? f.requestHash,
        now,
      ),
    db
      .prepare(
        "INSERT INTO parity_guards(operation_id,phase,account_id,request_id,allowed) SELECT ?,'pre',?,?,COALESCE((SELECT CASE WHEN r.state='pending' AND a.status='active' AND a.auth_version=r.created_auth_version AND k.status='active' AND k.role='owner' THEN 1 ELSE 0 END FROM parity_requests r JOIN parity_accounts a ON a.id=r.account_id JOIN parity_keys k ON k.id=r.recovery_key_id AND k.account_id=r.account_id WHERE r.id=? AND r.account_id=?),0)",
      )
      .bind(f.operationId, accountId, requestId, requestId, accountId),
    db
      .prepare(
        "UPDATE parity_requests SET state='cancelled',terminal_operation_id=?,transitioned_at=? WHERE id=? AND account_id=? AND state='pending'",
      )
      .bind(f.operationId, now, requestId, accountId),
    audit,
    db
      .prepare(
        "INSERT INTO parity_guards(operation_id,phase,account_id,request_id,allowed) SELECT ?,'post',?,?,CASE WHEN (SELECT COUNT(*) FROM parity_audit WHERE operation_id=? AND event_type='recovery.cancel' AND resource_id=? AND account_id=?)=1 AND (SELECT COUNT(*) FROM parity_requests WHERE id=? AND account_id=? AND state='cancelled' AND terminal_operation_id=?)=1 THEN 1 ELSE 0 END",
      )
      .bind(
        f.operationId,
        accountId,
        requestId,
        f.operationId,
        requestId,
        accountId,
        requestId,
        accountId,
        f.operationId,
      ),
    db
      .prepare(
        "UPDATE parity_commands SET status='succeeded',result=?,completed_at=? WHERE id=? AND status=?",
      )
      .bind(canonicalResult, now, f.operationId, options.matchS6 === false ? 'blocked' : 'running'),
    db
      .prepare(
        "INSERT INTO parity_guards(operation_id,phase,account_id,request_id,allowed) SELECT ?,'result',?,?,CASE WHEN (SELECT COUNT(*) FROM parity_commands WHERE id=? AND account_id=? AND status='succeeded' AND result=? AND completed_at IS NOT NULL)=1 THEN 1 ELSE 0 END",
      )
      .bind(f.operationId, accountId, requestId, f.operationId, accountId, canonicalResult),
  ];
  if (options.duplicateAudit) statements.splice(4, 0, auditInsert(f, now));
  return statements;
}

async function count(table: string, where: string, ...values: string[]): Promise<number> {
  const result = await db
    .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${where}`)
    .bind(...values)
    .first<{ count: number }>();
  return result?.count ?? 0;
}

async function expectRolledBack(f: Fixture, requestId = f.requestId, accountId = f.accountId) {
  expect(await count('parity_commands', 'id=?', f.operationId)).toBe(0);
  expect(await count('parity_audit', 'operation_id=?', f.operationId)).toBe(0);
  expect(await count('parity_guards', 'operation_id=?', f.operationId)).toBe(0);
  const request = await db
    .prepare('SELECT state,terminal_operation_id,transitioned_at FROM parity_requests WHERE id=? AND account_id=?')
    .bind(requestId, accountId)
    .first<{ state: string; terminal_operation_id: string | null; transitioned_at: string | null }>();
  if (request) expect(request).toEqual({ state: 'pending', terminal_operation_id: null, transitioned_at: null });
}

async function setupTables() {
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS parity_accounts(id TEXT PRIMARY KEY,auth_version INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('active','suspended'))) ",
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS parity_keys(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('owner','recovery','member')),status TEXT NOT NULL CHECK(status IN ('active','revoked'))) ",
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS parity_requests(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,recovery_key_id TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('pending','cancelled','finalized','expired','superseded')),created_auth_version INTEGER NOT NULL,not_before TEXT NOT NULL,deadline TEXT NOT NULL,terminal_operation_id TEXT,transitioned_at TEXT,CHECK((state='pending')=(terminal_operation_id IS NULL)))",
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS parity_commands(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,key_id TEXT NOT NULL,type TEXT NOT NULL,idempotency_key TEXT NOT NULL,request_hash TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('running','succeeded','failed')),result TEXT NOT NULL,created_at TEXT NOT NULL,completed_at TEXT,UNIQUE(account_id,type,idempotency_key))",
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS parity_audit(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,actor TEXT NOT NULL,operation_id TEXT NOT NULL,event_type TEXT NOT NULL,resource_id TEXT NOT NULL,detail TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(operation_id,event_type,resource_id))',
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS parity_guards(operation_id TEXT NOT NULL,phase TEXT NOT NULL CHECK(phase IN ('pre','post','result')),account_id TEXT NOT NULL,request_id TEXT NOT NULL,allowed INTEGER NOT NULL CHECK(allowed=1),PRIMARY KEY(operation_id,phase))",
    ),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS parity_requests_one_pending ON parity_requests(account_id) WHERE state=\'pending\''),
    db.prepare('CREATE TABLE IF NOT EXISTS parity_trigger_probe(id TEXT PRIMARY KEY)'),
  ]);
}

async function probeTriggers(): Promise<TriggerSupport> {
  const token = unique('parity_probe').replaceAll('_', '');
  const ignoreName = `${token}_ignore`;
  const abortName = `${token}_abort`;
  const probeId = unique('probe');
  const support: TriggerSupport = { ignore: false, abort: false };
  try {
    await db
      .prepare(
        `CREATE TRIGGER ${ignoreName} BEFORE INSERT ON parity_trigger_probe WHEN NEW.id='${probeId}_ignore' BEGIN SELECT RAISE(IGNORE); END`,
      )
      .run();
    const results = await db.batch([
      db.prepare('INSERT INTO parity_trigger_probe(id) VALUES(?)').bind(`${probeId}_ignore`),
      db.prepare('INSERT INTO parity_trigger_probe(id) VALUES(?)').bind(`${probeId}_keep`),
    ]);
    support.ignore = results[0]?.success === true && results[0]?.meta.changes === 0 && results[1]?.meta.changes === 1;
  } catch {
    support.ignore = false;
  } finally {
    await db.prepare(`DROP TRIGGER IF EXISTS ${ignoreName}`).run();
  }
  try {
    await db
      .prepare(
        `CREATE TRIGGER ${abortName} BEFORE INSERT ON parity_trigger_probe WHEN NEW.id='${probeId}_abort' BEGIN SELECT RAISE(ABORT,'parity trigger abort probe'); END`,
      )
      .run();
    try {
      await db.batch([
        db.prepare('INSERT INTO parity_trigger_probe(id) VALUES(?)').bind(`${probeId}_abort`),
        db.prepare('INSERT INTO parity_trigger_probe(id) VALUES(?)').bind(`${probeId}_tail`),
      ]);
    } catch {
      support.abort =
        (await count('parity_trigger_probe', 'id=?', `${probeId}_abort`)) === 0 &&
        (await count('parity_trigger_probe', 'id=?', `${probeId}_tail`)) === 0;
    }
  } catch {
    support.abort = false;
  } finally {
    await db.prepare(`DROP TRIGGER IF EXISTS ${abortName}`).run();
  }
  await db.prepare('DELETE FROM parity_trigger_probe WHERE id LIKE ?').bind(`${probeId}_%`).run();
  return support;
}

describe('OR-05 D1 runtime parity matrix', () => {
  beforeAll(async () => {
    await setupTables();
    triggerSupport = await probeTriggers();
  });

  it('P01 CHECK failure mid-batch rolls back every earlier statement', async () => {
    const f = await fixture({ keyStatus: 'revoked' });
    const message = await rejectionMessage(db.batch(commandBatch(f)));
    expect(message).toContain('CHECK constraint failed');
    await expectRolledBack(f);
  });

  it('P02 concurrent idempotency claims commit exactly once and leave no loser effects', async () => {
    const f = await fixture();
    const operations = [unique('parity_op'), unique('parity_op')];
    const claims = operations.map((operationId) =>
      db.batch(commandBatch({ ...f, operationId }, { now: nowValue })),
    );
    const results = await Promise.allSettled(claims);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const winner = results.find((result) => result.status === 'fulfilled')!;
    const committedId =
      winner.status === 'fulfilled'
        ? (await db
            .prepare('SELECT id FROM parity_commands WHERE account_id=? AND type=? AND idempotency_key=?')
            .bind(f.accountId, operationType, f.idempotencyKey)
            .first<{ id: string }>())?.id
        : undefined;
    expect(committedId).toBeDefined();
    expect(await count('parity_commands', 'account_id=? AND type=? AND idempotency_key=?', f.accountId, operationType, f.idempotencyKey)).toBe(1);
    expect(await count('parity_audit', 'account_id=?', f.accountId)).toBe(1);
    expect(await count('parity_guards', 'operation_id=?', committedId!)).toBe(3);
    const losingId = operations.find((id) => id !== committedId)!;
    expect(await count('parity_commands', 'id=?', losingId)).toBe(0);
    expect(await count('parity_audit', 'operation_id=?', losingId)).toBe(0);
    expect(await count('parity_guards', 'operation_id=?', losingId)).toBe(0);
    expect((await db.prepare('SELECT state,terminal_operation_id FROM parity_requests WHERE id=?').bind(f.requestId).first()).terminal_operation_id).toBe(committedId);
  });

  it('P03 NOT NULL failure mid-batch rolls back the command and request transition', async () => {
    const f = await fixture();
    const message = await rejectionMessage(db.batch(commandBatch(f, { detail: null })));
    expect(message).toContain('NOT NULL constraint failed');
    await expectRolledBack(f);
  });

  it('P04 zero-row UPDATE is successful with zero changes and does not roll back neighbors', async () => {
    const first = unique('parity_zero_a');
    const absent = unique('parity_zero_absent');
    const last = unique('parity_zero_b');
    const results = await db.batch([
      db.prepare('INSERT INTO parity_accounts(id,auth_version,status) VALUES(?,1,\'active\')').bind(first),
      db.prepare('UPDATE parity_accounts SET status=\'suspended\' WHERE id=?').bind(absent),
      db.prepare('INSERT INTO parity_accounts(id,auth_version,status) VALUES(?,1,\'active\')').bind(last),
    ]);
    expect(results[1]?.success).toBe(true);
    expect(results[1]?.meta.changes).toBe(0);
    expect(await count('parity_accounts', 'id IN (?,?)', first, last)).toBe(2);
    console.info(`P04 meta.changes=${results[1]?.meta.changes}; success=${results[1]?.success}`);
  });

  it('P05 S4 reads the transition performed by S3 in the same D1 batch', async () => {
    const f = await fixture();
    const results = await db.batch(commandBatch(f));
    expect(results).toHaveLength(7);
    expect(await count('parity_audit', 'operation_id=? AND resource_id=?', f.operationId, f.requestId)).toBe(1);
    expect(await count('parity_guards', 'operation_id=? AND phase=?', f.operationId, 'post')).toBe(1);
    const [request, audit] = await Promise.all([
      db.prepare('SELECT state,terminal_operation_id,transitioned_at FROM parity_requests WHERE id=?').bind(f.requestId).first(),
      db.prepare('SELECT created_at,detail FROM parity_audit WHERE operation_id=?').bind(f.operationId).first(),
    ]);
    expect(request).toEqual({ state: 'cancelled', terminal_operation_id: f.operationId, transitioned_at: nowValue });
    expect(audit).toEqual({ created_at: nowValue, detail: '{"state":"cancelled"}' });
  });

  it('P06 records D1 RAISE(IGNORE) and RAISE(ABORT) trigger support', () => {
    const status = {
      ignore: triggerSupport.ignore ? 'SUPPORTED' : 'UNSUPPORTED',
      abort: triggerSupport.abort ? 'SUPPORTED' : 'UNSUPPORTED',
    };
    console.info(`P06 RAISE(IGNORE)=${status.ignore}; RAISE(ABORT)=${status.abort}`);
    expect(['SUPPORTED', 'UNSUPPORTED']).toContain(status.ignore);
    expect(['SUPPORTED', 'UNSUPPORTED']).toContain(status.abort);
  });

  it('P07 records actual D1 UNIQUE and CHECK error surfaces', async () => {
    const f = await fixture();
    await db
      .prepare(
        "INSERT INTO parity_commands(id,account_id,key_id,type,idempotency_key,request_hash,status,result,created_at) VALUES(?,?,?,'probe',?,'hash','running','{}',?)",
      )
      .bind(unique('parity_command'), f.accountId, f.keyId, f.idempotencyKey, nowValue)
      .run();
    const uniqueMessage = await rejectionMessage(
      db
        .prepare(
          "INSERT INTO parity_commands(id,account_id,key_id,type,idempotency_key,request_hash,status,result,created_at) VALUES(?,?,?,'probe',?,'hash','running','{}',?)",
        )
        .bind(unique('parity_command_duplicate'), f.accountId, f.keyId, f.idempotencyKey, nowValue)
        .run(),
    );
    const checkMessage = await rejectionMessage(
      db.prepare("INSERT INTO parity_guards(operation_id,phase,account_id,request_id,allowed) VALUES(?,'pre',?,?,0)").bind(unique('parity_check'), f.accountId, f.requestId).run(),
    );
    expect(uniqueMessage).toContain('UNIQUE constraint failed');
    expect(checkMessage).toContain('CHECK constraint failed');
    // P07 runtime mapping: idempotency collisions surface as
    // `D1_ERROR: UNIQUE constraint failed: parity_commands.account_id, parity_commands.type, parity_commands.idempotency_key: SQLITE_CONSTRAINT`;
    // failed guards surface as `D1_ERROR: CHECK constraint failed: allowed=1: SQLITE_CONSTRAINT`.
    console.info(`P07 UNIQUE=${uniqueMessage}`);
    console.info(`P07 CHECK=${checkMessage}`);
  });

  it('P08 partial unique index blocks a second pending request per account', async () => {
    const f = await fixture();
    const message = await rejectionMessage(
      db
        .prepare(
          "INSERT INTO parity_requests(id,account_id,recovery_key_id,state,created_auth_version,not_before,deadline,terminal_operation_id,transitioned_at) VALUES(?,?,?,'pending',7,'2026-12-01','2026-12-31',NULL,NULL)",
        )
        .bind(unique('parity_second_pending'), f.accountId, f.keyId)
        .run(),
    );
    expect(message).toContain('UNIQUE constraint failed');
    expect(await count('parity_requests', 'account_id=? AND state=?', f.accountId, 'pending')).toBe(1);
  });

  it('P09 result guard aborts and rolls back when S6 matches zero rows', async () => {
    const f = await fixture();
    let message: string;
    let matchedS6 = false;
    if (triggerSupport.ignore) {
      const triggerName = unique('parity_s6_ignore').replaceAll('-', '');
      await db
        .prepare(
          `CREATE TRIGGER ${triggerName} BEFORE UPDATE ON parity_commands WHEN OLD.id='${f.operationId}' AND NEW.status='succeeded' BEGIN SELECT RAISE(IGNORE); END`,
        )
        .run();
      try {
        message = await rejectionMessage(db.batch(commandBatch(f)));
        matchedS6 = true;
      } finally {
        await db.prepare(`DROP TRIGGER IF EXISTS ${triggerName}`).run();
      }
    } else {
      message = await rejectionMessage(db.batch(commandBatch(f, { matchS6: false })));
    }
    expect(matchedS6 || !triggerSupport.ignore).toBe(true);
    expect(message).toContain('CHECK constraint failed');
    await expectRolledBack(f);
  });

  it('P10 authorization, isolation, idempotency, crash and duplicate-audit invariants hold', async () => {
    const deniedFixtures = [
      await fixture({ keyStatus: 'revoked' }),
      await fixture({ keyRole: 'member' }),
      await fixture({ accountStatus: 'suspended' }),
      await fixture({ authVersion: 8, createdAuthVersion: 7 }),
    ];
    for (const f of deniedFixtures) {
      const message = await rejectionMessage(db.batch(commandBatch(f)));
      expect(message).toContain('CHECK constraint failed');
      await expectRolledBack(f);
    }

    const crossAccount = await fixture();
    const foreign = await fixture();
    const crossMessage = await rejectionMessage(
      db.batch(
        commandBatch(foreign, {
          accountId: foreign.accountId,
          keyId: foreign.keyId,
          requestId: crossAccount.requestId,
        }),
      ),
    );
    expect(crossMessage).toContain('CHECK constraint failed');
    await expectRolledBack(foreign, crossAccount.requestId, crossAccount.accountId);
    expect(await count('parity_requests', 'id=? AND state=?', crossAccount.requestId, 'pending')).toBe(1);

    const nonexistent = await fixture();
    const nonexistentId = unique('parity_missing_request');
    const missingMessage = await rejectionMessage(
      db.batch(commandBatch(nonexistent, { requestId: nonexistentId })),
    );
    expect(missingMessage).toContain('CHECK constraint failed');
    await expectRolledBack(nonexistent, nonexistentId);
    expect(await count('parity_requests', 'id=?', nonexistent.requestId)).toBe(1);

    const duplicateClaim = await fixture();
    await db.batch(commandBatch(duplicateClaim));
    const duplicateMessage = await rejectionMessage(db.batch(commandBatch(duplicateClaim)));
    expect(duplicateMessage).toContain('UNIQUE constraint failed');
    expect(await count('parity_commands', 'id=?', duplicateClaim.operationId)).toBe(1);
    expect(await count('parity_audit', 'operation_id=?', duplicateClaim.operationId)).toBe(1);
    expect(await count('parity_guards', 'operation_id=?', duplicateClaim.operationId)).toBe(3);

    const sameKey = await fixture();
    await db.batch(commandBatch(sameKey));
    const differentHashRequest = unique('parity_changed_request');
    await db
      .prepare(
        "INSERT INTO parity_requests(id,account_id,recovery_key_id,state,created_auth_version,not_before,deadline,terminal_operation_id,transitioned_at) VALUES(?,?,?,'pending',7,'2026-12-01','2026-12-31',NULL,NULL)",
      )
      .bind(differentHashRequest, sameKey.accountId, sameKey.keyId)
      .run();
    const differentHashMessage = await rejectionMessage(
      db.batch(
        commandBatch({ ...sameKey, operationId: unique('parity_changed_operation') }, {
          requestId: differentHashRequest,
          requestHash: unique('different_hash'),
        }),
      ),
    );
    expect(differentHashMessage).toContain('UNIQUE constraint failed');
    expect(await count('parity_requests', 'id=? AND state=?', differentHashRequest, 'pending')).toBe(1);
    expect(await count('parity_commands', 'account_id=? AND type=? AND idempotency_key=?', sameKey.accountId, operationType, sameKey.idempotencyKey)).toBe(1);

    const crashed = await fixture();
    if (triggerSupport.abort) {
      const triggerName = unique('parity_crash_abort').replaceAll('-', '');
      await db
        .prepare(
          `CREATE TRIGGER ${triggerName} BEFORE INSERT ON parity_audit WHEN NEW.operation_id='${crashed.operationId}' BEGIN SELECT RAISE(ABORT,'parity simulated mid-batch crash'); END`,
        )
        .run();
      try {
        const crashMessage = await rejectionMessage(db.batch(commandBatch(crashed)));
        expect(crashMessage).toContain('parity simulated mid-batch crash');
      } finally {
        await db.prepare(`DROP TRIGGER IF EXISTS ${triggerName}`).run();
      }
    } else {
      const crashMessage = await rejectionMessage(db.batch(commandBatch(crashed, { detail: null })));
      expect(crashMessage).toContain('NOT NULL constraint failed');
    }
    await expectRolledBack(crashed);

    const doubleAudit = await fixture();
    const auditMessage = await rejectionMessage(
      db.batch(commandBatch(doubleAudit, { duplicateAudit: true })),
    );
    expect(auditMessage).toContain('UNIQUE constraint failed');
    await expectRolledBack(doubleAudit);
  });
});
