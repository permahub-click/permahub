import { ProviderError } from './validation';

export const FREE_UPLOAD = {
  signedBytes: 100_000,
  tagBytes: 4096,
  tagCount: 128,
  intervalMs: 250,
} as const;

// Avro encodes positive lengths as zigzag varints, then UTF-8 bytes.
// All allowed lengths fit two bytes. Include block length and terminator.
export function checkTags(tags: { name: string; value: string }[]) {
  const prefix = (n: number) => (n < 64 ? 1 : 2);
  let total = prefix(tags.length) + 1;
  for (const { name, value } of tags) {
    for (const field of [name, value]) {
      const n = Buffer.byteLength(field);
      total += prefix(n) + n;
    }
  }
  if (tags.length > FREE_UPLOAD.tagCount || total > FREE_UPLOAD.tagBytes)
    throw new ProviderError('INVALID_ARGUMENT', 'Normalized Irys tags exceed 128 entries or 4096 encoded bytes');
}

// One atomic gate per private journal, including parallel CLI processes.
// A crashed holder consumes one interval only. Never reserve a future burst.
export async function waitForUploadSlot(path: string) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path);
  try {
    db.exec(
      'PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS pacing(id INTEGER PRIMARY KEY, next_ms INTEGER NOT NULL)',
    );
    const claim = db.prepare(
      'INSERT INTO pacing VALUES(1,?) ON CONFLICT(id) DO UPDATE SET next_ms=excluded.next_ms WHERE next_ms<=?',
    );
    for (;;) {
      const now = Date.now();
      if (claim.run(now + FREE_UPLOAD.intervalMs, now).changes) return;
      const next = Number(db.prepare('SELECT next_ms FROM pacing WHERE id=1').get()?.next_ms);
      if (!Number.isSafeInteger(next) || next > now + 5000)
        throw new ProviderError('RATE_LIMIT_CLOCK', 'Check clock before retrying upload');
      await new Promise((resolve) => setTimeout(resolve, Math.max(1, next - Date.now())));
    }
  } finally {
    db.close();
  }
}
