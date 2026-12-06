/** Small strict runtime schemas. No Node imports in the public source graph. */
export class BuildError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_ARGUMENT'
      | 'SOURCE_INVALID'
      | 'INTEGRITY_MISMATCH'
      | 'POLICY_UNCONFIGURED'
      | 'DEPENDENCY_UNAVAILABLE'
      | 'PROTOCOL_INVALID',
    message: string,
  ) {
    super(message);
    this.name = 'BuildError';
  }
}
export function requireValue(
  condition: unknown,
  message: string,
  code: BuildError['code'] = 'PROTOCOL_INVALID',
): asserts condition {
  if (!condition) throw new BuildError(code, message);
}
export function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected object');
  const result = value as Record<string, unknown>;
  requireValue(
    Object.keys(result).every((key) => keys.includes(key)),
    'Unknown field',
  );
  return result;
}
export function text(value: unknown): string {
  requireValue(
    typeof value === 'string' && value.length > 0 && value.length <= 2048 && !/[\u0000-\u001f\u007f]/u.test(value),
    'Invalid text',
  );
  return value;
}
export function id(value: unknown): string {
  requireValue(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value), 'Invalid identifier');
  return value;
}
export function integer(value: unknown, minimum = 0): number {
  requireValue(typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum, 'Invalid finite integer');
  return value;
}
export type Digest = `sha256:${string}`;
export function digest(value: unknown): Digest {
  requireValue(typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value), 'Invalid SHA-256 digest');
  return value as Digest;
}
export function timestamp(value: unknown): string {
  const result = text(value);
  requireValue(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(result) &&
      Number.isFinite(Date.parse(result)) &&
      new Date(result).toISOString() === result,
    'Invalid UTC timestamp',
  );
  return result;
}
export function choice<const T extends readonly string[]>(value: unknown, choices: T): T[number] {
  requireValue(typeof value === 'string' && choices.includes(value), 'Unsupported value');
  return value as T[number];
}
export function schema<T>(parse: (value: unknown) => T) {
  return { parse };
}
export async function sha256(bytes: Uint8Array): Promise<Digest> {
  const result = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice()));
  return `sha256:${Array.from(result, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
/** Canonical JSON subset; rejects values JSON.stringify would silently alter. */
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    requireValue(Number.isSafeInteger(value), 'Canonical numbers must be safe integers');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  requireValue(
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype,
    'Invalid canonical object',
  );
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
    .join(',')}}`;
}
export const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
export const hashJSON = (value: unknown): Promise<Digest> => sha256(encode(canonical(value)));
/** Bound remote dependencies even if a custom transport ignores AbortSignal. */
export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('Operation deadline exceeded', 'AbortError'));
    if (signal.aborted) {
      promise.catch(() => {});
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}
export function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) immutable(nested);
    Object.freeze(value);
  }
  return value;
}
