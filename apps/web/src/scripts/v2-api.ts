import { signBrowserEnvelope, type SigningKey } from './browser-signing';
import {
  environment,
  opaqueId,
  parseCommandResult,
  type CommandResult,
  type Environment,
} from '@permahub/shared/contracts/v2';

export type Row = Record<string, unknown>;
export interface Page {
  items: Row[];
  next_cursor: string | null;
  observed_at: number;
  policy_status?: string;
  storage?: unknown;
  steps?: Row[];
}
export function record(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export function parsePage(value: unknown): Page {
  if (
    !record(value) ||
    !Array.isArray(value.items) ||
    !value.items.every(record) ||
    !(value.next_cursor === null || typeof value.next_cursor === 'string') ||
    typeof value.observed_at !== 'number'
  )
    throw new Error('Unsupported query response');
  return value as unknown as Page;
}
export class V2Error extends Error {
  constructor(
    public code: string,
    message: string,
    public requestId = '',
    public retryable = false,
    public operationId = '',
    public httpStatus = 0,
  ) {
    super(message);
  }
}
export interface BrowserIdentity {
  key: SigningKey;
  accountId: string;
  keyId: string;
  environment: Environment;
}
export class V2Client {
  private bookmark = '';
  private controller = new AbortController();
  constructor(
    private identity: BrowserIdentity | null,
    private base = import.meta.env.PUBLIC_PERMAHUB_API_URL ||
      import.meta.env.PUBLIC_API_URL ||
      'https://api.permahub.click',
    private transport: typeof fetch = fetch.bind(globalThis),
  ) {
    if (!identity) throw new Error('Signing identity required');
    environment(identity.environment);
    opaqueId(identity.accountId);
    opaqueId(identity.keyId);
  }
  dispose(): void {
    this.controller.abort();
    this.bookmark = '';
    this.identity = null;
  }
  async request(path: string, action: string, payload: Row, signal?: AbortSignal): Promise<unknown> {
    const identity = this.identity;
    if (!identity) throw new DOMException('Signing identity cleared', 'AbortError');
    const envelope = await signBrowserEnvelope(
      identity.key,
      { path, action, environment: identity.environment, account_id: identity.accountId, key_id: identity.keyId },
      payload,
    );
    const combined = AbortSignal.any([
      this.controller.signal,
      AbortSignal.timeout(30_000),
      ...(signal ? [signal] : []),
    ]);
    combined.throwIfAborted();
    const response = await this.transport(new URL(path, this.base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(this.bookmark ? { 'X-D1-Bookmark': this.bookmark } : {}) },
      body: JSON.stringify(envelope),
      signal: combined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new V2Error(
        'DEPENDENCY_UNAVAILABLE',
        `API response could not be read (${response.status}). Check operation history before retrying a command.`,
        '',
        false,
        '',
        response.status,
      );
    }
    if (!response.ok) {
      const error = record(data) && record(data.error) ? data.error : {};
      throw new V2Error(
        typeof error.code === 'string' ? error.code : 'DEPENDENCY_UNAVAILABLE',
        typeof error.message === 'string' ? error.message : `Request failed (${response.status})`,
        typeof error.request_id === 'string' ? error.request_id : '',
        error.retryable === true,
        typeof error.operation_id === 'string' ? error.operation_id : '',
        response.status,
      );
    }
    this.bookmark = response.headers.get('X-D1-Bookmark') || this.bookmark;
    return data;
  }
  async query(kind: string, payload: Row = {}, signal?: AbortSignal): Promise<Page> {
    return parsePage(
      await this.request(
        `/api/v2/${kind}/query`,
        kind === 'build-configs' ? 'builds.configs.query' : `${kind.replaceAll('/', '.')}.query`,
        payload,
        signal,
      ),
    );
  }
  async command(path: string, action: string, payload: Row, signal?: AbortSignal): Promise<CommandResult> {
    return parseCommandResult(await this.request(path, action, payload, signal));
  }
}
