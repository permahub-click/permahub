import {
  commandFields,
  ContractError,
  integer,
  opaqueId,
  optional,
  strictObject,
  text,
  type Parser,
} from '@permahub/shared/contracts/v2';
import { buildConfigSchema, digest, type BuildConfig } from '@permahub/builds';

const digestParser: Parser<ReturnType<typeof digest>> = (value) => digest(value);
const positive: Parser<number> = (value, field) => {
  const n = integer(value, field);
  if (n < 1) throw new ContractError(field ?? 'value');
  return n;
};
const commit: Parser<string | null> = (value, field) => {
  if (value === null) return null;
  return text(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, 64)(value, field);
};
const config: Parser<BuildConfig> = (value) => buildConfigSchema.parse(value);
export const sourceCreate = strictObject({
  ...commandFields,
  project_id: opaqueId,
  archive_ref: opaqueId,
  content_sha256: digestParser,
  archive_bytes: positive,
  expanded_bytes: integer,
  entries_sha256: digestParser,
  commit_sha: commit,
});
export const configCreate = strictObject({
  ...commandFields,
  project_id: opaqueId,
  config,
  recipe_version: opaqueId,
  recipe_sha256: digestParser,
  builder_image_sha256: digestParser,
});
export const buildCreate = strictObject({
  ...commandFields,
  project_id: opaqueId,
  source_snapshot_id: opaqueId,
  config_id: opaqueId,
  deadline_at: text(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, 24),
});
export const cancel = strictObject(commandFields);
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
export const logsQuery = strictObject({ cursor: (value, field) => (value === null ? null : opaqueId(value, field)) });
