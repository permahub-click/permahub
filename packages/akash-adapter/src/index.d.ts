import type { AdapterCommand, ObservationQuery, OwnedBinding, ServiceCredential } from './protocol.mjs';
export * from './protocol.mjs';
export interface AdapterConfig {
  allowedChainIds: string[];
  registryHosts: string[];
  platforms: string[];
  callerPublicKeys: Record<string, string>;
  maxRequestBytes: number;
  maxCredentialTtlMs: number;
  maxClockSkewMs: number;
  maxInflight: number;
}
export interface JournalOperation {
  operation_id: string;
  account_id: string;
  workload_id: string;
  request_hash: string;
  command: unknown;
  state: 'accepted' | 'blocked' | 'dispatching' | 'reconciling' | 'outcome_unknown' | 'observed';
  result: { status: number; body: unknown } | null;
  updated_at: string;
}
export class SqliteJournal {
  constructor(path: string, config: { maxOperations: number; maxInbox: number });
  capacity(): { operations: number; inbox: number; maxOperations: number; maxInbox: number; full: boolean };
  exportSnapshot(parent: string): string;
  get(id: string): JournalOperation | null;
  admit(
    command: { operation_id: string; account_id: string; workload_id: string; kind: string },
    credential: ServiceCredential & { request_id: string },
    now: string,
    storageId?: string,
  ): { operation: JournalOperation | null; replay: boolean };
  record(id: string, state: JournalOperation['state'], result: JournalOperation['result'], now: string): void;
  claimDispatch(id: string, now: string): boolean;
  close(): void;
}
export interface SdkReader {
  observe(deployment: { owner: string; dseq: string }): Promise<{
    deployment_id: string;
    chain: 'confirmed';
    lease: 'unknown' | 'active';
    runtime: 'unknown';
    lease_id?: string;
    provider_id?: string;
  }>;
  close(): Promise<void>;
}
export function createSdkReader(config: {
  chainId: string;
  allowedChainIds: string[];
  grpcOrigin: string;
  timeoutMs: number;
  maxResponseBytes: number;
}): SdkReader;
export function createAdapter(options: {
  config: AdapterConfig;
  journal: SqliteJournal;
  reader?: SdkReader;
  executor?: SandboxFixtureExecutor | SandboxLiveExecutor;
  authorize(input: {
    command: AdapterCommand | ObservationQuery;
    credential: ServiceCredential;
    path: string;
  }): Promise<OwnedBinding | null>;
  now?: () => number;
}): (request: Request) => Promise<Response>;
export interface SandboxFixtureExecutor {
  mode: 'sandbox-fixture';
  execute(
    command: AdapterCommand,
    binding: OwnedBinding,
  ): Promise<{
    deployment: { owner: string; dseq: string };
    observation: { chain: 'confirmed'; lease: 'unknown'; runtime: 'unknown' };
  }>;
}
export function createSandboxFixtureExecutor(options: {
  network: 'akash-sandbox';
  chainId: string;
  allowedChainIds: string[];
  signer: { mode: 'mock'; authorize(command: AdapterCommand, binding: OwnedBinding): Promise<unknown> };
  sdk: {
    mode: 'mock';
    getChainId(): Promise<string>;
    create(input: unknown): Promise<{ owner: string; dseq: string }>;
    update(input: unknown): Promise<{ owner: string; dseq: string }>;
    stop(input: unknown): Promise<{ owner: string; dseq: string }>;
    observe(deployment: {
      owner: string;
      dseq: string;
    }): Promise<{ chain: 'confirmed'; lease: 'unknown'; runtime: 'unknown' }>;
  };
}): SandboxFixtureExecutor;
export interface SandboxLiveExecutor {
  mode: 'sandbox-live';
  cleanupOwner: string;
  fundingCeilingUakt: bigint;
  execute(
    command: AdapterCommand,
    binding: OwnedBinding,
  ): Promise<{
    deployment: { owner: string; dseq: string };
    observation: unknown;
  }>;
}
export function createSandboxLiveExecutor(options: {
  network: 'akash-sandbox';
  chainId: string;
  allowedChainIds: readonly string[];
  fundingCeilingUakt?: bigint;
  cleanupOwner: string;
  signer: { mode: 'live-sandbox'; authorize(command: AdapterCommand, binding: OwnedBinding): Promise<unknown> };
  sdk: {
    mode: 'live-sandbox';
    getChainId(): Promise<string>;
    create(input: unknown): Promise<{ owner: string; dseq: string }>;
    update(input: unknown): Promise<{ owner: string; dseq: string }>;
    stop(input: unknown): Promise<{ owner: string; dseq: string }>;
    observe(deployment: { owner: string; dseq: string }): Promise<unknown>;
  };
}): SandboxLiveExecutor;
export interface AdapterServer {
  listen(port: number, host?: string): this;
  close(callback?: (error?: Error) => void): this;
}
export function createAdapterServer(
  handler: (request: Request) => Promise<Response>,
  config: {
    maxRequestBytes: number;
    requestTimeoutMs: number;
    maxConnections: number;
    headersTimeoutMs: number;
  },
): AdapterServer;
