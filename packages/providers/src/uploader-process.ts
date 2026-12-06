import { publishFromEnvironment } from './uploader';
import { ProviderError } from './validation';

// One bounded JSON request on stdin, exactly one JSON reply on stdout. Invoke via a fixed executable/argv, never a shell.
// 96 MiB is a transport ceiling, not a product quota. The approved policy applies before SDK initialization.
try {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 96 * 1024 * 1024)
      throw new ProviderError('PAYLOAD_TOO_LARGE', 'Uploader request exceeds protocol ceiling');
    chunks.push(Buffer.from(chunk));
  }
  const result = await publishFromEnvironment(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  process.stdout.write(JSON.stringify({ schema_version: 1, status: 'verified', result }) + '\n');
} catch (error) {
  const e =
    error instanceof ProviderError
      ? error
      : new ProviderError('DEPENDENCY_UNAVAILABLE', 'Uploader dependency or configuration unavailable');
  process.stdout.write(
    JSON.stringify({
      schema_version: 1,
      status: e.outcome === 'unknown' ? 'outcome_unknown' : 'blocked',
      error: { code: e.code, message: e.message, retryable: false, ...(e.locator ? { locator: e.locator } : {}) },
    }) + '\n',
  );
  process.exitCode = 1;
}
