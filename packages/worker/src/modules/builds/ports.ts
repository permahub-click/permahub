import type { BuildClientOptions, BuildConfig, BuildPolicy, BuildRequest, SourceSnapshot } from '@permahub/builds';
import type { ControlContext } from '../control-plane/commands';

export interface SourceVerificationEvidence {
  evidence_ref: string;
  source_sha256: string;
  entries_sha256: string;
  config_sha256: string;
  archive_bytes: number;
  expanded_bytes: number;
  verified_at: string;
}
/** Trusted server configuration only. The verifier resolves an OWNED immutable archive,
 * applies source limits and verifySourceInput outside the Worker, and never executes it.
 * No arbitrary archive URL or downloaded source bytes enter this Worker module.
 */
export interface BuildPipeline {
  configuration: BuildClientOptions;
  verifySource(input: {
    account_id: string;
    source: SourceSnapshot;
    config: BuildConfig;
    config_sha256: string;
    policy: BuildPolicy;
    signal: AbortSignal;
  }): Promise<SourceVerificationEvidence>;
  /** Issue a short-lived owned-build capability; never a user seed/provider wallet. */
  authorizeBuild(input: {
    ctx: ControlContext;
    build_id: string;
    operation_id: string;
    deadline_at: string;
    policy_version: string;
    signal: AbortSignal;
  }): Promise<string>;
}
export interface BuildsPorts {
  pipeline?: BuildPipeline;
}
export interface BuildRow {
  id: string;
  account_id: string;
  project_id: string;
  source_snapshot_id: string;
  config_id: string;
  operation_id: string;
  request_json: string;
  request_sha256: string;
  policy_version: string;
  policy_sha256: string;
  source_evidence_ref: string;
  state: string;
  dispatch_state: 'created' | 'authorized' | 'submitted' | 'running' | 'completed';
  cancel_requested: number;
  version: number;
  observation_sequence: number;
  observation_sha256: string | null;
  observed_at: string | null;
  reason_code: string | null;
  image_json: string | null;
  provenance_json: string | null;
  provenance_sha256: string | null;
  verified_at: string | null;
  created_at: string;
  deadline_at: string;
}
export interface StoredBuildRequest {
  row: BuildRow;
  request: BuildRequest;
}
