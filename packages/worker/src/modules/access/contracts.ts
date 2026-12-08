import {
  commandFields,
  strictObject,
  enumeration,
  opaqueId,
  optional,
  label,
  text,
  ContractError,
} from '@permahub/shared/contracts/v2';
export const scope = enumeration(['workspace', 'bucket'] as const);
export const role = enumeration(['viewer', 'collaborator', 'admin'] as const);
export const scopeQuery = strictObject({ scope, resource_id: opaqueId });
export const invite = strictObject({
  ...commandFields,
  scope,
  resource_id: opaqueId,
  account_id: optional(opaqueId),
  email: optional(text(/^[^\s@]{1,64}@[^\s@]{1,189}\.[^\s@]{1,63}$/, 254)),
  role: optional(enumeration(['viewer', 'collaborator'] as const)),
});
export const memberRole = strictObject({ ...commandFields, scope, resource_id: opaqueId, account_id: opaqueId, role });
export const memberRemove = strictObject({ ...commandFields, scope, resource_id: opaqueId, account_id: opaqueId });
export const transfer = strictObject({ ...commandFields, account_id: opaqueId });
export const command = strictObject(commandFields);
export const empty = strictObject({});
export const bucketDelete = strictObject({
  ...commandFields,
  resource_ids: (v: unknown, f = 'resource_ids'): string[] => {
    if (!Array.isArray(v) || v.length < 1 || v.length > 20)
      throw new ContractError(f, 'Select between 1 and 20 buckets');
    const ids = v.map((x, i) => opaqueId(x, `${f}.${i}`));
    if (new Set(ids).size !== ids.length) throw new ContractError(f, 'Duplicate bucket');
    return ids;
  },
});
export const standalone = strictObject({ ...commandFields, name: label });
