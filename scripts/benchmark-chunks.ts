// Synthetic provider. Compare one upload per position with the current CLI path.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { uploadChunksDeduplicated } from '../packages/cli/src/upload';

for (const distinct of [1, 8, 64]) {
  const pieces = Array.from({ length: 64 }, (_, i) => new Uint8Array(90_000).fill(i % distinct));
  const timings: number[][] = [[], []];
  for (let trial = 0; trial < 8; trial++) {
    let expected: string[] | undefined;
    for (const mode of trial % 2 ? [1, 0] : [0, 1]) {
      let requests = 0;
      const upload = async (data: Uint8Array) => {
        requests++;
        return createHash('sha256').update(data).digest('hex');
      };
      const start = performance.now();
      const output = mode ? await uploadChunksDeduplicated(pieces, upload) : await Promise.all(pieces.map(upload));
      const elapsed = performance.now() - start;
      assert.equal(requests, mode ? distinct : pieces.length);
      if (expected) assert.deepEqual(output, expected);
      expected = output;
      if (trial) timings[mode]!.push(elapsed);
    }
  }
  const medians = timings.map((values) => Number(values.sort((a, b) => a - b)[3]!.toFixed(3)));
  console.log(
    JSON.stringify({
      distinct,
      positions: 64,
      referenceBytes: 64 * 90000,
      coalescedBytes: distinct * 90000,
      referenceMedianMs: medians[0],
      coalescedMedianMs: medians[1],
    }),
  );
}
