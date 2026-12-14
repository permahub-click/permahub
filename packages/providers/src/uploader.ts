import { waitForUploadSlot } from './free-upload';
import { constants } from 'node:fs';
import { mkdir, open, link, unlink, lstat } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import type { UploadKey } from './native-sdk';
import {
  NativeIrysStorage,
  validateNativePolicy,
  type NativePolicy,
  type PreparedWrite,
  type VerifiedWrite,
  type WriteJournal,
} from './storage';
import { digest, record, sha256, text, ProviderError } from './validation';

export type UploadRequest = {
  schema_version: 1;
  operation_id: string;
  network: 'irys-devnet';
  content_base64: string;
  content_sha256: string;
  tags: Record<string, string>;
};
export function parseUploadRequest(value: unknown, maximumBytes: number): UploadRequest {
  const r = record(value, ['schema_version', 'operation_id', 'network', 'content_base64', 'content_sha256', 'tags']);
  if (r.schema_version !== 1 || r.network !== 'irys-devnet')
    throw new ProviderError('NETWORK_DISABLED', 'Expected uploader protocol v1 and Irys Devnet');
  const operation_id = text(r.operation_id, 128),
    content_sha256 = digest(r.content_sha256);
  if (
    typeof r.content_base64 !== 'string' ||
    r.content_base64.length > Math.ceil(maximumBytes / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(r.content_base64)
  )
    throw new ProviderError('INVALID_ARGUMENT', 'Invalid or oversized base64 content');
  if (
    Buffer.from(r.content_base64, 'base64').toString('base64') !== r.content_base64 ||
    Buffer.from(r.content_base64, 'base64').length > maximumBytes
  )
    throw new ProviderError('INVALID_ARGUMENT', 'Noncanonical or oversized content');
  if (!r.tags || typeof r.tags !== 'object' || Array.isArray(r.tags))
    throw new ProviderError('INVALID_ARGUMENT', 'Expected tags object');
  const entries = Object.entries(r.tags);
  if (
    entries.length > 128 ||
    entries.some(([k, v]) => !k.length || typeof v !== 'string') ||
    JSON.stringify(r.tags).length > 16384
  )
    throw new ProviderError('INVALID_ARGUMENT', 'Invalid tags');
  return {
    schema_version: 1,
    operation_id,
    network: 'irys-devnet',
    content_base64: r.content_base64,
    content_sha256,
    tags: Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b))) as Record<string, string>,
  };
}
export type Configuration = {
  policy: NativePolicy;
  rpc_url: string;
  upload_key_file: string;
  journal_directory: string;
};
const limits = { private: 65536, prepared: 256 * 1024, verified: 65536 } as const;
type Kind = keyof typeof limits;
export async function readPrivateJson(path: string, kind: Kind = 'private'): Promise<unknown> {
  if (!isAbsolute(path)) throw new ProviderError('POLICY_UNCONFIGURED', 'Configuration/key path must be absolute');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile())
      throw new ProviderError('POLICY_UNCONFIGURED', `Configuration/key must be a regular file: ${path}`);
    if (stat.uid !== process.getuid?.())
      throw new ProviderError(
        'POLICY_UNCONFIGURED',
        `Configuration/key must be owned by the current user (file uid ${stat.uid}, process uid ${process.getuid?.()}): ${path}`,
      );
    if ((stat.mode & 0o077) !== 0)
      throw new ProviderError(
        'POLICY_UNCONFIGURED',
        `Configuration/key permissions are too broad (mode ${(stat.mode & 0o777).toString(8)}; run chmod 600): ${path}`,
      );
    const max = limits[kind];
    const tooLarge = () =>
      new ProviderError(
        kind === 'private' ? 'POLICY_UNCONFIGURED' : 'JOURNAL_TOO_LARGE',
        `${kind} file is too large (limit ${max} bytes): ${path}`,
      );
    if (stat.size > max) throw tooLarge();
    const bytes = Buffer.allocUnsafe(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > max) throw tooLarge();
    if (offset !== stat.size) throw new ProviderError('JOURNAL_CHANGED', 'File changed while reading');
    return JSON.parse(bytes.toString('utf8', 0, offset));
  } finally {
    await file.close();
  }
}
async function configuration(): Promise<Configuration> {
  const path = process.env.PERMAHUB_IRYS_CONFIG;
  if (!path)
    throw new ProviderError(
      'POLICY_UNCONFIGURED',
      'PERMAHUB_IRYS_CONFIG must name an approved private Devnet uploader configuration',
    );
  const r = record(await readPrivateJson(path), ['policy', 'rpc_url', 'upload_key_file', 'journal_directory']);
  const p = record(r.policy, [
    'network',
    'policy_version',
    'max_bytes',
    'max_price_atomic',
    'receipt_public_keys',
    'gateway',
  ]);
  const policy = p as NativePolicy;
  validateNativePolicy(policy);
  return {
    policy,
    rpc_url: text(r.rpc_url, 2048),
    upload_key_file: text(r.upload_key_file, 2048),
    journal_directory: text(r.journal_directory, 2048),
  };
}
// Publish a complete inode without overwriting another process's claim.
async function exclusiveJson(path: string, value: unknown, kind: 'prepared' | 'verified'): Promise<void> {
  const bytes = Buffer.from(JSON.stringify(value));
  if (bytes.length > limits[kind])
    throw new ProviderError('JOURNAL_TOO_LARGE', `${kind} journal exceeds ${limits[kind]} bytes`);
  const tmp = path + '.' + randomUUID();
  const file = await open(tmp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(tmp, path);
  } finally {
    await unlink(tmp);
  }
}
export class FileWriteJournal implements WriteJournal {
  constructor(private directory: string) {}
  async initialize(): Promise<void> {
    if (!isAbsolute(this.directory))
      throw new ProviderError('POLICY_UNCONFIGURED', 'Journal directory must be absolute');
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const stat = await lstat(this.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.())
      throw new ProviderError('POLICY_UNCONFIGURED', 'Journal must be an owned private directory');
  }
  private path(operation: string, suffix: string): string {
    return join(this.directory, createHash('sha256').update(operation).digest('hex') + suffix);
  }
  async lookup(operation: string, requestHash: string): Promise<VerifiedWrite | PreparedWrite | undefined> {
    let prepared: PreparedWrite;
    try {
      prepared = (await readPrivateJson(this.path(operation, '.prepared.json'), 'prepared')) as PreparedWrite;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        try {
          await lstat(this.path(operation, '.verified.json'));
        } catch (missing) {
          if ((missing as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw missing;
        }
        throw new ProviderError('INTEGRITY_MISMATCH', 'Verified receipt missing its prepared journal', 'unknown');
      }
      throw error;
    }
    record(prepared, ['request_sha256', 'tx_id', 'signed_transaction_base64', 'content_sha256', 'size']);
    if (
      typeof prepared.signed_transaction_base64 !== 'string' ||
      !prepared.signed_transaction_base64 ||
      Buffer.from(prepared.signed_transaction_base64, 'base64').toString('base64') !==
        prepared.signed_transaction_base64
    )
      throw new ProviderError('INTEGRITY_MISMATCH', 'Invalid journal transaction encoding', 'unknown');
    if (prepared.request_sha256 !== requestHash)
      throw new ProviderError('IDEMPOTENCY_CONFLICT', 'Operation content or policy differs');
    let result: VerifiedWrite;
    try {
      result = (await readPrivateJson(this.path(operation, '.verified.json'), 'verified')) as VerifiedWrite;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return prepared;
      throw error;
    }
    if (
      result.schema_version !== 1 ||
      result.verification !== 'receipt_signature_and_readback' ||
      result.locator.backend !== 'irys' ||
      result.locator.network !== 'irys-devnet' ||
      result.locator.tx_id !== prepared.tx_id ||
      result.receipt.id !== prepared.tx_id ||
      result.content_sha256 !== prepared.content_sha256 ||
      result.size !== prepared.size ||
      result.receipt_sha256 !== (await sha256(Buffer.from(JSON.stringify(result.receipt))))
    )
      throw new ProviderError('INTEGRITY_MISMATCH', 'Journal verification does not match prepared write');
    return result;
  }
  async claim(operation: string, prepared: PreparedWrite): Promise<void | VerifiedWrite> {
    try {
      await exclusiveJson(this.path(operation, '.prepared.json'), prepared, 'prepared');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const previous = await this.lookup(operation, prepared.request_sha256);
      if (!previous) throw new ProviderError('OUTCOME_UNKNOWN', 'Concurrent journal change', 'unknown');
      if ('locator' in previous) return previous;
      throw new ProviderError(
        'OUTCOME_UNKNOWN',
        'Existing signed upload requires reconciliation',
        'unknown',
        `irys:devnet:${previous.tx_id}`,
      );
    }
    // Persist the directory entry before any remote write.
    const directory = await open(this.directory, 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
  async complete(operation: string, result: VerifiedWrite): Promise<void> {
    await exclusiveJson(this.path(operation, '.verified.json'), result, 'verified');
    const directory = await open(this.directory, 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
}
export type UploadOptions = {
  reconcileOnly?: boolean;
  configuration?: Configuration;
  requireFree?: boolean;
  unlockUploadKey?: (path: string) => Promise<UploadKey>;
};
export async function readUploadKey(path: string, unlock?: UploadOptions['unlockUploadKey']): Promise<UploadKey> {
  const value = await readPrivateJson(path);
  if (value && typeof value === 'object' && (value as { version?: unknown }).version === 2) {
    if (!unlock) throw new ProviderError('POLICY_UNCONFIGURED', 'Encrypted upload key requires the local CLI unlocker');
    return unlock(path);
  }
  return record(value, ['version', 'algorithm', 'private_key', 'public_key']) as UploadKey;
}
/** Local trusted-process boundary: request holds bytes/digest/tags, never an API seed or user-supplied RPC URL. */
export async function publishFromEnvironment(value: unknown, options: UploadOptions = {}): Promise<VerifiedWrite> {
  const config = options.configuration ?? (await configuration());
  validateNativePolicy(config.policy);
  if (options.requireFree && config.policy.max_price_atomic !== '0')
    throw new ProviderError('POLICY_REJECTED', 'Free plan forbids paid upload configuration');
  const request = parseUploadRequest(value, config.policy.max_bytes);
  const data = Buffer.from(request.content_base64, 'base64');

  const journal = new FileWriteJournal(config.journal_directory);
  await journal.initialize();
  const connect = async () => {
    const key = await readUploadKey(config.upload_key_file, options.unlockUploadKey);
    const { connectNativeDevnet } = await import('./native-sdk');
    return connectNativeDevnet(key, config.rpc_url);
  };
  const pace =
    config.policy.max_price_atomic === '0'
      ? () => waitForUploadSlot(join(config.journal_directory, 'free-rate.sqlite'))
      : undefined;
  return new NativeIrysStorage(connect, config.policy, journal, fetch, pace).publish(
    request.operation_id,
    data,
    request.content_sha256,
    request.tags,
    options.reconcileOnly,
  );
}
export async function publishBytesFromEnvironment(
  data: Uint8Array,
  tags: Record<string, string>,
  options: UploadOptions = {},
): Promise<VerifiedWrite> {
  const content_sha256 = await sha256(data);
  const normalizedTags = Object.fromEntries(Object.entries(tags).sort(([a], [b]) => a.localeCompare(b)));
  const operation_id =
    'content-' + (await sha256(Buffer.from(JSON.stringify({ content_sha256, tags: normalizedTags })))).slice(7);
  return publishFromEnvironment(
    {
      schema_version: 1,
      operation_id,
      network: 'irys-devnet',
      content_base64: Buffer.from(data).toString('base64'),
      content_sha256,
      tags: normalizedTags,
    },
    options,
  );
}
