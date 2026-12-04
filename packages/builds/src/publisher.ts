import { buildRequestSchema, verifyBuildRequest, type BuildPolicy, type BuildRequest } from './protocol.ts';
import { digest, hashJSON, id, immutable, integer, record, requireValue, schema, type Digest } from './validation.ts';

/** Internal builder -> trusted publisher protocol. Staging references are opaque owned
 * objects, never user-controlled URLs, registry credentials, commands or image tags.
 * Publisher must validate staged OCI bytes and scanner receipts before push, recompute
 * registry readback digests and sign the Provenance protocol with its dedicated key.
 */
export interface PublicationRequest {
  schema_version: 1;
  request: BuildRequest;
  request_sha256: Digest;
  staging_ref: string;
  output_sha256: Digest;
  output_bytes: number;
  scan_receipt_ref: string;
  authorization_ref: string;
}
export const publicationRequestSchema = schema<PublicationRequest>((value) => {
  const item = record(value, [
    'schema_version',
    'request',
    'request_sha256',
    'staging_ref',
    'output_sha256',
    'output_bytes',
    'scan_receipt_ref',
    'authorization_ref',
  ]);
  requireValue(item.schema_version === 1, 'Unsupported publication protocol');
  return immutable({
    schema_version: 1,
    request: buildRequestSchema.parse(item.request),
    request_sha256: digest(item.request_sha256),
    staging_ref: id(item.staging_ref),
    output_sha256: digest(item.output_sha256),
    output_bytes: integer(item.output_bytes, 1),
    scan_receipt_ref: id(item.scan_receipt_ref),
    authorization_ref: id(item.authorization_ref),
  });
});
export async function validatePublicationRequest(
  value: unknown,
  policy: BuildPolicy,
  now: number,
): Promise<PublicationRequest> {
  const publication = publicationRequestSchema.parse(value);
  await verifyBuildRequest(publication.request, policy, now);
  requireValue(
    publication.request_sha256 === (await hashJSON(publication.request)),
    'Publication request digest mismatch',
    'INTEGRITY_MISMATCH',
  );
  requireValue(publication.output_bytes <= policy.maxOutputBytes, 'Publication output exceeds policy');
  return publication;
}
export interface PublisherPort {
  /** Authenticated service implementations persist an inbox keyed by request_sha256 and
   * owned build_id before effects. A timeout remains unknown and must be reconciled.
   * Completion still passes verifyCompletedBuild; this acceptance is never readiness.
   */
  publish(request: PublicationRequest): Promise<{ state: 'accepted' | 'unknown'; publication_id: string | null }>;
}
