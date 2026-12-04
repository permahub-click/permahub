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
  state: 'accepted' | 'blocked' | 'reconciling' | 'outcome_unknown' | 'observed';
  result: { status: number; body: unknown } | null;
  updated_at: string;
}
export class SqliteJournal {
  constructor(path: string, config: { maxOperations: number; maxInbox: number });
  get(id: string): JournalOperation | null;
  admit(
    command: { operation_id: string; account_id: string; workload_id: string; kind: string },
    credential: ServiceCredential & { request_id: string },
    now: string,
    storageId?: string,
  ): { operation: JournalOperation | null; replay: boolean };
  record(id: string, state: JournalOperation['state'], result: JournalOperation['result'], now: string): void;
  close(): void;
}
export interface SdkReader {
  observe(deployment: {
    owner: string;
    dseq: string;
  }): Promise<{ deployment_id: string; chain: 'confirmed'; lease: 'unknown'; runtime: 'unknown' }>;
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
  authorize(input: {
    command: AdapterCommand | ObservationQuery;
    credential: ServiceCredential;
    path: string;
  }): Promise<OwnedBinding | null>;
  now?: () => number;
}): (request: Request) => Promise<Response>;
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
