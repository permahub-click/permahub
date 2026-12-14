import { DIRECT_LIMIT, NAME_RE, SHA1_RE, TX_RE, validRef, type ObjectMapping, type RefUpdate } from '@permahub/shared';
import { ContractError, integer, literal, opaqueId, strictObject, text } from '@permahub/shared/contracts/v2';

export const ZERO_SHA = '0'.repeat(40);
export const MAX_GIT_PUSH_OBJECTS = 1600;
export const GIT_PUSH_BATCH_SIZE = 16;
// D1 v20 stores indices 0..99. Use the smallest window that fits,
// keeping old persisted batches (up to 16) readable on replay.
export const permitWindow = (count: number) => Math.max(2, Math.ceil(count / 100));
export const GIT_PUSH_TTL_SECONDS = 30 * 60;
export const MAX_GIT_OBJECT_BYTES = 64 * 1024 * 1024;

const objectType = (value: unknown): ObjectMapping['object_type'] => {
  if (value !== 'blob' && value !== 'tree' && value !== 'commit' && value !== 'tag')
    throw new ContractError('payload.objects.object_type');
  return value;
};
const descriptor = strictObject({
  git_sha1: text(SHA1_RE, 40),
  object_type: objectType,
  size: (value: unknown) => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_GIT_OBJECT_BYTES)
      throw new ContractError('payload.objects.size');
    return value;
  },
  chunked: (value: unknown) => {
    if (typeof value !== 'boolean') throw new ContractError('payload.objects.chunked');
    return value;
  },
});
const update = strictObject({
  name: (value: unknown) => {
    if (
      typeof value !== 'string' ||
      !validRef(value) ||
      !(value.startsWith('refs/heads/') || value.startsWith('refs/tags/'))
    )
      throw new ContractError('payload.updates.name');
    return value;
  },
  old: text(SHA1_RE, 40),
  new: text(SHA1_RE, 40),
  force: (value: unknown) => {
    if (typeof value !== 'boolean') throw new ContractError('payload.updates.force');
    return value;
  },
});

export interface GitObjectDescriptor {
  git_sha1: string;
  object_type: ObjectMapping['object_type'];
  size: number;
  chunked: boolean;
}
export interface GitPushUpdate extends RefUpdate {}
export interface GitPushPayload {
  idempotency_key: string;
  repo: string;
  updates: GitPushUpdate[];
  objects: GitObjectDescriptor[];
  head?: string;
}
export function parseGitPushPayload(value: unknown): GitPushPayload {
  const parsed = strictObject({
    idempotency_key: opaqueId,
    repo: text(NAME_RE, 63),
    updates: (input: unknown) => {
      if (!Array.isArray(input) || input.length < 1 || input.length > 128) throw new ContractError('payload.updates');
      const values = input.map((item) => update(item) as GitPushUpdate);
      if (new Set(values.map((item) => item.name)).size !== values.length) throw new ContractError('payload.updates');
      return values;
    },
    objects: (input: unknown) => {
      if (!Array.isArray(input) || input.length > MAX_GIT_PUSH_OBJECTS) throw new ContractError('payload.objects');
      const values = input.map((item) => descriptor(item) as GitObjectDescriptor);
      if (new Set(values.map((item) => item.git_sha1)).size !== values.length)
        throw new ContractError('payload.objects');
      if (values.some((item) => item.chunked !== item.size > DIRECT_LIMIT))
        throw new ContractError('payload.objects.chunked');
      return values.sort((a, b) => a.git_sha1.localeCompare(b.git_sha1));
    },
    head: (input: unknown) => {
      if (input === undefined) return undefined;
      if (typeof input !== 'string' || !validRef(input) || !input.startsWith('refs/heads/'))
        throw new ContractError('payload.head');
      return input;
    },
  })(value) as GitPushPayload;
  const hashes = new Map(parsed.objects.map((item) => [item.git_sha1, item]));
  for (const item of parsed.updates) {
    if (
      item.name.length > 256 ||
      (item.new !== ZERO_SHA && item.name.startsWith('refs/heads/') && hashes.get(item.new)?.object_type !== 'commit')
    )
      throw new ContractError('payload.updates.name');
    if (
      item.new !== ZERO_SHA &&
      item.old !== ZERO_SHA &&
      item.new !== item.old &&
      item.name.startsWith('refs/tags/') &&
      !item.force
    )
      throw new ContractError('payload.updates.force');
    if (item.new !== ZERO_SHA && !hashes.has(item.new))
      throw new ContractError('payload.objects', 'Every new ref target must be in the advertised object closure');
  }
  if (
    parsed.objects.some((item) => item.git_sha1 === ZERO_SHA) ||
    (parsed.objects.length && parsed.updates.every((item) => item.new === ZERO_SHA))
  )
    throw new ContractError('payload.objects');
  return parsed;
}

const batchFields = { operation_id: opaqueId, batch_index: integer };
export const parseOperation = strictObject({ operation_id: opaqueId });
export const parsePermit = strictObject(batchFields);
const mapping = strictObject({
  git_sha1: text(SHA1_RE, 40),
  tx_id: text(TX_RE, 128),
  object_type: objectType,
  size: integer,
  backend: literal('irys'),
  network: literal('irys-devnet'),
  chunked: (v: unknown) => {
    if (typeof v !== 'boolean') throw new ContractError('payload.objects.chunked');
    return v;
  },
});
export const parseRegistration = strictObject({
  ...batchFields,
  objects: (v: unknown) => {
    if (!Array.isArray(v) || !v.length || v.length > GIT_PUSH_BATCH_SIZE) throw new ContractError('payload.objects');
    return v.map((item) => mapping(item)).sort((a, b) => a.git_sha1.localeCompare(b.git_sha1));
  },
});
export interface GitBatch {
  batch_index: number;
  shas: string[];
  batch_sha256: string;
}
