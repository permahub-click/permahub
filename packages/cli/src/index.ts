#!/usr/bin/env bun
import { readdir, readFile, lstat, realpath } from 'node:fs/promises';
import { resolve, join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { DIRECT_LIMIT, normalizeDomain, cloudAlias, NAME_RE, TX_RE, previewName, signEnvelope, canonicalize, encoder, type KeyFile, type PathManifest } from '@permahub/shared';
import { initKeys, loadKey, migrateKey } from './keys';
import { uploadContent, uploadItem, storageUpload } from './upload';
import { resolverPort, runResolver } from './resolver';
import { controlRequest, resolveControlRoute, readCommandInput } from './control';
import { loadAccountBinding, loginAccount } from './auth';
import { gitAuthRequest } from './git-auth';
import { environment } from '@permahub/shared/contracts/v2';
const api = process.env.PERMAHUB_API_URL ?? 'https://api.permahub.click';
const identityKey = () => loadKey(process.env.PERMAHUB_KEY_FILE ?? 'key.json');
async function stdinObject(): Promise<Record<string, unknown>> {
  const reader = Bun.stdin.stream().getReader(), decoder = new TextDecoder();
  let size = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.length; if (size > 1_000_000) throw new Error('Helper request exceeds transport limit');
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally { await reader.cancel(); }
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Helper request must be an object');
  return value as Record<string, unknown>;
}
async function mutate(key: KeyFile, action: string, target: string, payload: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(new URL(target, api), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(await signEnvelope(key, action, target, payload)), signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`API request failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  return response.json();
}
async function scan(root: string, dir = root): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not deployable: ${relative(root, path)}`);
    if (entry.isDirectory()) files.push(...await scan(root, path));
    else if (entry.isFile()) files.push(relative(root, path).split(sep).join('/'));
    else throw new Error(`Unsupported filesystem entry: ${path}`);
  }
  return files.sort();
}
export async function main(args = process.argv.slice(2)): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: { input: { type: 'string' }, environment: { type: 'string' }, account: { type: 'string' }, 'key-id': { type: 'string' }, project: { type: 'string' }, branch: { type: 'string', default: 'main' }, manifest: { type: 'string' }, mode: { type: 'string', default: 'ephemeral' }, ttl: { type: 'string', default: '86400' }, 'http-port': { type: 'string', default: '8080' }, 'dns-port': { type: 'string', default: '5353' }, help: { type: 'boolean' } } });
  const [command, arg, subdomain] = positionals;
  if (command === 'login' && positionals.length === 1 && !values.help) {
    const configuredEnvironment = values.environment ?? process.env.PERMAHUB_ENVIRONMENT;
    if (!configuredEnvironment) throw new Error('Set --environment local|sandbox|production for account login');
    const binding = await loginAccount({ api, environment: environment(configuredEnvironment), filename: process.env.PERMAHUB_KEY_FILE ?? 'key.json' });
    console.log(`Signed in to ${binding.account_id}\nDevice key: ${binding.key_id}`); return;
  }
  if (command === 'key' && arg === 'encrypt' && positionals.length <= 4) {
    const filename = await migrateKey(subdomain ?? 'key.json', positionals[3]);
    console.log(`Encrypted copy: ${filename}\nOriginal file preserved. Set PERMAHUB_KEY_FILE=${filename} to use the encrypted copy.`); return;
  }
  if ((command === 'storage-upload' || command === 'storage-reconcile') && positionals.length === 1) {
    console.log(JSON.stringify(await storageUpload(await stdinObject(), command === 'storage-reconcile'))); return;
  }
  if (command === 'git-auth' && positionals.length === 1) {
    console.log(JSON.stringify(await gitAuthRequest(await stdinObject()))); return;
  }
  if (command === 'git-identity' && positionals.length === 1) {
    const key = await identityKey(); console.log(JSON.stringify({ owner: `ed25519:${key.public_key}` })); return;
  }
  if (command === 'git-sign' && positionals.length === 1) {
    const input = await stdinObject(), key = await identityKey();
    const owner = `ed25519:${key.public_key}`;
    if (Object.keys(input).some(field => !['action', 'target', 'payload'].includes(field)) || !input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) throw new Error('Invalid Git signing request');
    const target = String(input.target), action = String(input.action);
    if (!(action === 'objects.register' && target === '/api/v1/bucket/objects/register') && !(action === 'refs' && target.startsWith(`/api/v1/bucket/${owner}/`) && /^\/api\/v1\/bucket\/ed25519:[a-f0-9]{64}\/[a-z0-9][a-z0-9-]{0,62}\/refs$/.test(target))) throw new Error('Unsupported Git signing target');
    console.log(JSON.stringify(await signEnvelope(key, action, target, input.payload as Record<string, unknown>))); return;
  }
  const route = values.help ? undefined : resolveControlRoute(command ?? '', arg ?? '', subdomain);
  if (values.help || !command) console.log('permahub key <add|revoke> <account-id> --input command.json --environment local|sandbox|production');
  if (route) {
    if (positionals.length > 3) throw new Error('Control-plane commands take a command, action and optional resource ID; pass JSON using --input <file>');
    const configuredEnvironment = values.environment ?? process.env.PERMAHUB_ENVIRONMENT;
    if (!configuredEnvironment) throw new Error('Set --environment local|sandbox|production to bind the signed command to its control plane');
    const payload = values.input ? await readCommandInput(values.input) : {};
    const key = await identityKey(), selectedEnvironment = environment(configuredEnvironment);
    const binding = await loadAccountBinding(api, selectedEnvironment, key);
    const accountId = values.account ?? binding?.account_id;
    const keyId = values['key-id'] ?? (accountId === binding?.account_id ? binding?.key_id : undefined);
    const result = await controlRequest({ api, key, environment: selectedEnvironment, accountId, keyId }, route.path, route.action, payload);
    console.log(JSON.stringify(result, null, 2)); return;
  }
  if (values.help || !command) { console.log('permahub login --environment local|sandbox|production\npermahub init\npermahub key encrypt [source.json] [encrypted-copy.json]\npermahub <account|workspace|project|usage|activity|operation> <action> [--input command.json] --environment local|sandbox|production [--account account-id] [--key-id key-id]\n  account: claim, identity; workspace/project: create, list; usage/activity/operation: list\npermahub <bucket|generation|site|fullstack|workload|appforge|source|build-config|build|evidence> <action> [resource-id] --environment local|sandbox|production [--input command.json]\n  See DEVELOPMENT.md and product/build API contracts for actions, payloads and versions.\n  Mutations require explicit idempotency_key and expected_version in command.json. Retain the same file on retry.\npermahub deploy <dist-dir> --project <name> [--branch <branch>]\npermahub flashns link <domain_or_subdomain> --manifest <tx_id> [--mode ephemeral|permanent] [--ttl <seconds>]\npermahub resolver [--http-port <port>] [--dns-port <port>]'); return; }
  if (command === 'resolver' && positionals.length === 1) { await runResolver({ api, httpPort: resolverPort(values['http-port']!), dnsPort: resolverPort(values['dns-port']!) }); return; }
  if (command === 'init' && positionals.length === 1) { const key = await initKeys(); console.log(`ed25519:${key.public_key}`); return; }
  if (command === 'deploy') {
    if (!arg || positionals.length !== 2 || !values.project || !NAME_RE.test(values.project)) throw new Error('Deploy requires a directory and a DNS-safe --project name');
    const project = values.project, branch = values.branch!;
    if (!branch || branch.length > 128 || /[\r\n\0]/.test(branch)) throw new Error('Invalid branch name');
    const domain = branch === 'main' ? project : previewName(branch, project);
    const root = await realpath(resolve(arg));
    if (!(await lstat(root)).isDirectory()) throw new Error('Deploy source must be a directory');
    const files = await scan(root);
    if (!files.includes('index.html')) throw new Error('Deployment requires index.html');
    const key = await identityKey(), uploadKey = await loadKey('upload-key.json');
    const paths: PathManifest['paths'] = Object.create(null);
    for (const path of files) {
      if (path.split('/').some(part => part === '.' || part === '..') || /[\x00-\x1f\\]/.test(path)) throw new Error('Invalid asset path');
      const data = new Uint8Array(await readFile(join(root, path)));
      const result = await uploadContent(data, uploadKey, { Module: 'Deploy', 'Content-Type': Bun.file(join(root, path)).type || 'application/octet-stream' });
      paths[path] = { id: result.id, chunked: result.chunked };
      console.error(`Uploaded ${path} (${data.length} bytes)`);
    }
    const manifest: PathManifest = { manifest: 'irys/paths', version: '0.1.0', index: { path: 'index.html' }, paths };
    const encoded = encoder.encode(canonicalize(manifest));
    if (encoded.length > DIRECT_LIMIT) throw new Error('Path manifest exceeds 95,000 bytes');
    const id = await uploadItem(encoded, uploadKey, { Module: 'Deploy', 'Permahub-Kind': 'manifest', 'Content-Type': 'application/x.irys-manifest+json' });
    await mutate(key, 'deploy', '/api/v1/deploy', { project, branch, manifest_tx_id: id });
    console.log(`https://${domain}.permahub.click\nManifest: ${id}`); return;
  }
  if (command === 'flashns' && arg === 'link' && subdomain && positionals.length === 3) {
    const fqdn = normalizeDomain(subdomain), cloud = cloudAlias(fqdn);
    if (!values.manifest || !TX_RE.test(values.manifest) || !['ephemeral', 'permanent'].includes(values.mode!)) throw new Error('Invalid FlashNS link arguments');
    const ttl = Number(values.ttl);
    if (!Number.isSafeInteger(ttl) || ttl < 60 || ttl > 31_536_000) throw new Error('TTL must be 60–31536000 seconds');
    await mutate(await identityKey(), 'flashns', '/api/v1/flashns', { fqdn, manifest_tx_id: values.manifest, mode: values.mode, ttl });
    console.log(`Custom FQDN: ${fqdn}\nLive HTTPS: https://${cloud}`);
    return;
  }
  throw new Error('Unknown command; use --help for usage');
}
if (import.meta.main) main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
