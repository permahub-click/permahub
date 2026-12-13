export class ProviderError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly outcome: 'not_started' | 'unknown' = 'not_started',
    public readonly locator?: string,
  ) {
    super(message);
  }
}
export function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ProviderError('INVALID_ARGUMENT', 'Expected object');
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some((key) => !keys.includes(key)))
    throw new ProviderError('INVALID_ARGUMENT', 'Unknown field');
  return result;
}
export function text(value: unknown, max = 256): string {
  if (typeof value !== 'string' || !value.length || value.length > max || /[\x00-\x1f\x7f]/.test(value))
    throw new ProviderError('INVALID_ARGUMENT', 'Invalid string');
  return value;
}
export function integer(value: unknown, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min)
    throw new ProviderError('INVALID_ARGUMENT', 'Invalid integer');
  return value;
}
export function digest(value: unknown): string {
  if (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value))
    throw new ProviderError('INVALID_ARGUMENT', 'Expected lowercase SHA-256 digest');
  return value;
}
export function timestamp(value: unknown): string {
  const s = text(value);
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString() !== s
  )
    throw new ProviderError('INVALID_ARGUMENT', 'Expected canonical UTC timestamp');
  return s;
}
export function https(value: unknown): URL {
  const url = new URL(text(value, 2048));
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search)
    throw new ProviderError('INVALID_ARGUMENT', 'Expected configured HTTPS URL');
  return url;
}
export async function sha256(data: Uint8Array): Promise<string> {
  return 'sha256:' + Buffer.from(await crypto.subtle.digest('SHA-256', Uint8Array.from(data))).toString('hex');
}
export async function boundedBody(response: Response, maximum: number, signal?: AbortSignal): Promise<Uint8Array> {
  if (!response.body) throw new ProviderError('PROVIDER_UNAVAILABLE', 'Missing response body');
  const reader = response.body.getReader();
  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      if (signal?.aborted) throw new ProviderError('PROVIDER_UNAVAILABLE', 'Provider response timed out');
      const { value, done } = await reader.read();
      if (signal?.aborted) throw new ProviderError('PROVIDER_UNAVAILABLE', 'Provider response timed out');
      if (done) break;
      size += value.length;
      if (size > maximum) throw new ProviderError('PAYLOAD_TOO_LARGE', 'Provider response exceeds bound');
      parts.push(value);
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await reader.cancel();
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
