// Dependency-free runtime contracts. Parsers reject unknown fields rather than stripping them.
export class ContractError extends Error {
  constructor(public readonly field: string, message = 'Invalid argument') { super(message); }
}
export type Parser<T> = (value: unknown, field?: string) => T;
export type Infer<P> = P extends Parser<infer T> ? T : never;
export const text = (pattern: RegExp, max = 256): Parser<string> => (value, field = 'value') => {
  if (typeof value !== 'string' || value.length > max || !pattern.test(value)) throw new ContractError(field);
  return value;
};
export const integer: Parser<number> = (value, field = 'value') => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new ContractError(field);
  return value as number;
};
export const literal = <T extends string | number>(expected: T): Parser<T> => (value, field = 'value') => {
  if (value !== expected) throw new ContractError(field); return expected;
};
export const enumeration = <T extends string>(values: readonly T[]): Parser<T> => (value, field = 'value') => {
  if (!values.includes(value as T)) throw new ContractError(field); return value as T;
};
export const optional = <T>(parser: Parser<T>): Parser<T | undefined> => (value, field) => value === undefined ? undefined : parser(value, field);
export function strictObject<S extends Record<string, Parser<unknown>>>(shape: S): Parser<{ [K in keyof S]: Infer<S[K]> }> {
  return (value, field = 'payload') => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new ContractError(field);
    const input = value as Record<string, unknown>;
    for (const key of Object.keys(input)) if (!Object.hasOwn(shape, key)) throw new ContractError(`${field}.${key}`, 'Unknown field');
    const result: Record<string, unknown> = {};
    for (const [key, parser] of Object.entries(shape)) {
      const parsed = parser(input[key], `${field}.${key}`);
      if (parsed !== undefined) result[key] = parsed;
    }
    return result as { [K in keyof S]: Infer<S[K]> };
  };
}
export const opaqueId = text(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/, 128);
export const publicHex = text(/^[0-9a-f]{64}$/, 64);
export const signatureHex = text(/^[0-9a-f]{128}$/, 128);
export const nonce = text(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 36);
export const label = text(/^[^\x00-\x1f\x7f]{1,128}$/u, 128);
export const slug = text(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 63);
export const environment = enumeration(['local', 'sandbox', 'production'] as const);
export type Environment = Infer<typeof environment>;
export const productKind = enumeration(['bucket', 'sites', 'fullstack', 'appforge'] as const);
export type ProductKind = Infer<typeof productKind>;
export const creditKind = enumeration(['STORAGE_CREDIT', 'COMPUTE_CREDIT'] as const);
export type CreditKind = Infer<typeof creditKind>;
export const publicHandle = slug;
export const commandFields = { idempotency_key: opaqueId, expected_version: integer };
export const claimAccountPayload = strictObject({ ...commandFields, legacy_owner: text(/^ed25519:[0-9a-f]{64}$/, 72), workspace_name: label });
export const createWorkspacePayload = strictObject({ ...commandFields, name: label });
export const keyChangePayload = strictObject({ ...commandFields, public_key: publicHex, key_id: opaqueId, possession_signature: signatureHex });
export const revokeKeyPayload = strictObject({ ...commandFields, key_id: opaqueId });
export const createProjectPayload = strictObject({ ...commandFields, workspace_id: opaqueId, slug, kind: productKind });
export const queryPayload = strictObject({ workspace_id: optional(opaqueId), resource_id: optional(opaqueId), operation_id: optional(opaqueId), cursor: optional(opaqueId), limit: optional((value, field) => { const n = integer(value, field); if (n < 1 || n > 100) throw new ContractError(field ?? 'limit'); return n; }) });
export type QueryPayload = Infer<typeof queryPayload>;
export const ERROR_CODES = ['INVALID_ARGUMENT','UNAUTHENTICATED','KEY_REVOKED','FORBIDDEN','NETWORK_DISABLED','ENTITLEMENT_DISABLED','RESOURCE_NOT_FOUND','CONFLICT','VERSION_CONFLICT','NONCE_REPLAY','IDEMPOTENCY_CONFLICT','RESOURCE_BUSY','PAYLOAD_TOO_LARGE','SOURCE_INVALID','ARTIFACT_INVALID','POLICY_REJECTED','INTEGRITY_MISMATCH','QUOTA_EXCEEDED','RATE_LIMITED','PROVIDER_FAILURE','PROVIDER_UNAVAILABLE','DEPENDENCY_UNAVAILABLE','POLICY_UNCONFIGURED','INTERNAL_ERROR'] as const;
export type ErrorCode = typeof ERROR_CODES[number];
export interface ApiError { error: { code: ErrorCode; message: string; retryable: boolean; request_id: string; operation_id?: string; field_errors?: Record<string, string> } }
export const operationStatus = enumeration(['accepted', 'running', 'succeeded', 'failed', 'cancelled'] as const);
export type OperationStatus = Infer<typeof operationStatus>;
export interface CommandResult {
  operation_id: string;
  status: OperationStatus;
  resource_id: string;
  resource_version: number;
  status_url: '/api/v2/operations/query';
  released_fqdn?: string;
  build_state?: 'ready' | 'failed' | 'cancelled' | 'expired';
  outcome?: 'already_terminated' | 'cancelled' | 'auto_completed_terminal';
}
export const parseCommandResult = strictObject({
  operation_id: opaqueId,
  status: operationStatus,
  resource_id: opaqueId,
  resource_version: integer,
  status_url: literal('/api/v2/operations/query'),
  released_fqdn: optional(text(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/, 253)),
  build_state: optional(enumeration(['ready', 'failed', 'cancelled', 'expired'] as const)),
  outcome: optional(enumeration(['already_terminated', 'cancelled', 'auto_completed_terminal'] as const)),
});
