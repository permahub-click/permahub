import {
  ContractError,
  strictObject,
  text,
  integer,
  literal,
  enumeration,
  optional,
  opaqueId,
  label,
  commandFields,
  type Parser,
} from '@permahub/shared/contracts/v2';
import { normalizeDomain, RESERVED_DOMAINS } from '@permahub/shared';

// These limits bound control-plane requests; they are not approved storage/compute entitlements.
export const digest = text(/^[0-9a-f]{64}$/, 64);
export const image = text(
  /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?\/[a-z0-9]+(?:[._/-][a-z0-9]+)*@sha256:[0-9a-f]{64}$/,
  512,
);
export const pathName: Parser<string> = (value, field = 'path') => {
  const result = text(/^[^\x00-\x20\x7f\\?#%]+$/, 512)(value, field);
  if (result.startsWith('/') || result.split('/').some((p) => !p || p === '.' || p === '..'))
    throw new ContractError(field, 'A normalized relative path is required');
  return result;
};
export const list =
  <T>(parser: Parser<T>, max = 128): Parser<T[]> =>
  (value, field = 'items') => {
    if (!Array.isArray(value) || value.length < 1 || value.length > max) throw new ContractError(field);
    return value.map((v, i) => parser(v, `${field}.${i}`));
  };
export const positive: Parser<number> = (v, f) => {
  const n = integer(v, f);
  if (n < 1) throw new ContractError(f ?? 'value');
  return n;
};
export const branch: Parser<string> = (v, f = 'branch') => {
  const b = text(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/, 128)(v, f);
  if (
    b.includes('..') ||
    b.includes('//') ||
    b.endsWith('/') ||
    b.endsWith('.') ||
    b.split('/').some((s) => s.startsWith('.') || s.endsWith('.lock'))
  )
    throw new ContractError(f, 'Invalid branch name');
  return b;
};
export const createResource = strictObject({ ...commandFields, project_id: opaqueId, name: label });
export const createRepository = strictObject({
  ...commandFields,
  name: text(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/, 100),
  visibility: enumeration(['private', 'public'] as const),
  default_branch: branch,
});
export const content = strictObject({
  path: pathName,
  locator: text(/^[a-zA-Z0-9_-]{1,128}$/, 128),
  sha256: digest,
  size: integer,
});
export const createGeneration = strictObject({
  ...commandFields,
  network: literal('irys-devnet'),
  predecessor_id: optional(opaqueId),
  contents: list(content),
});
export const versionCommand = strictObject(commandFields);
export const activateGeneration = strictObject({ ...commandFields, generation_id: opaqueId });
export const createSiteRelease = strictObject({ ...commandFields, label, generation_id: opaqueId });
export const activateSite = strictObject({ ...commandFields, release_id: opaqueId, branch });
const siteHostname: Parser<string> = (value, field = 'fqdn') => {
  const input = text(/^[A-Za-z0-9.-]+$/, 253)(value, field);
  if (!input.includes('.')) throw new ContractError(field, 'A fully-qualified assigned subdomain is required');
  let fqdn: string;
  try {
    fqdn = normalizeDomain(input);
  } catch {
    throw new ContractError(field, 'Invalid assigned subdomain');
  }
  const subdomain = fqdn.endsWith('.permahub.click') ? fqdn.slice(0, -'.permahub.click'.length) : '';
  if (!subdomain || subdomain.includes('.') || RESERVED_DOMAINS.has(fqdn))
    throw new ContractError(field, 'Only non-reserved subdomains under permahub.click can be bound');
  return fqdn;
};
export const siteBindingCreate = strictObject({ ...commandFields, fqdn: siteHostname });
export const siteBindingUnbind = strictObject(commandFields);
export const siteBindingId: Parser<string> = (value, field = 'binding') => {
  const binding = text(/^[A-Za-z0-9.-]+$/, 253)(value, field);
  return binding === 'main' ? binding : siteHostname(binding, field);
};
export const spec = strictObject({
  cpu_millis: positive,
  memory_mib: positive,
  ephemeral_disk_mib: positive,
  replicas: positive,
  port: (v, f) => {
    const n = positive(v, f);
    if (n > 65535) throw new ContractError(f ?? 'port');
    return n;
  },
  platform: enumeration(['linux/amd64', 'linux/arm64'] as const),
});
export type WorkloadSpec = ReturnType<typeof spec>;
export const createServiceRelease = strictObject({ ...commandFields, label, image, spec });
export const preview = strictObject({
  ...commandFields,
  release_id: opaqueId,
  network: literal('akash-sandbox'),
  expires_at: positive,
});
export const stop = strictObject({ ...commandFields, reason: enumeration(['user'] as const) });
export const metadata = strictObject({
  name: label,
  description: optional(text(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]{0,4096}$/u, 4096)),
  homepage: optional(text(/^https:\/\/[^\s@]+$/, 512)),
});
const ociRef = strictObject({ kind: literal('oci-image'), path: pathName, image, size: integer, sha256: digest });
const storageRef = strictObject({
  kind: enumeration(['archive', 'source', 'document'] as const),
  path: pathName,
  backend: literal('irys'),
  network: literal('irys-devnet'),
  locator: text(/^[a-zA-Z0-9_-]{1,128}$/, 128),
  sha256: digest,
  size: integer,
});
export const artifact: Parser<ReturnType<typeof ociRef> | ReturnType<typeof storageRef>> = (v, f) => {
  if (v && typeof v === 'object' && 'kind' in v && v.kind === 'oci-image') {
    const ref = ociRef(v, f);
    if (!ref.image.endsWith(`@sha256:${ref.sha256}`))
      throw new ContractError(f ?? 'artifact', 'OCI digest must match image reference');
    return ref;
  }
  return storageRef(v, f);
};
export const manifest = strictObject({ schema_version: literal(1), artifacts: list(artifact) });
export const draft = strictObject({ ...commandFields, metadata, manifest });
export const forgeRelease = strictObject({ ...commandFields, label, draft_version: positive });
export const forgePreview = strictObject({
  ...commandFields,
  artifact_path: pathName,
  service_id: opaqueId,
  spec,
  network: literal('akash-sandbox'),
  expires_at: positive,
});
export const query = strictObject({
  project_id: optional(opaqueId),
  resource_id: optional(opaqueId),
  cursor: optional(text(/^[A-Za-z0-9+/]+={0,2}$/, 1024)),
  limit: optional((v, f) => {
    const n = positive(v, f);
    if (n > 100) throw new ContractError(f ?? 'limit');
    return n;
  }),
});
export function uniquePaths(items: { path: string }[]) {
  if (new Set(items.map((i) => i.path)).size !== items.length)
    throw new ContractError('payload.contents', 'Paths must be unique');
}
