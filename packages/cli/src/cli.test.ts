import { test, expect, afterEach, spyOn } from 'bun:test';
import { mkdtemp, readFile, stat, chmod, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hex, fromBase64, privateKey, verifyEnvelope, type KeyFile } from '@permahub/shared';
import { main } from './index';
import { storageUpload, uploadChunksDeduplicated, uploadContent, uploadItem } from './upload';
import { NativeIrysStorage, sha256 as nativeSha256, encodeLocator } from '../../providers/src/storage';
import { nativeFixture } from '../../providers/test/fixture';
import { createSocket } from 'node:dgram';
import { connect as connectTcp } from 'node:net';
import { forwardDns as forwardResolverDns, resolverPort as parseResolverPort, startResolver } from './resolver';
function mockFetch(fn: (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>) { return spyOn(globalThis, 'fetch').mockImplementation(Object.assign(fn, { preconnect: globalThis.fetch.preconnect })); }
const cleanup: string[] = [];
afterEach(async () => { for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true }); });
async function home(): Promise<string> { const path = await mkdtemp(join(tmpdir(), 'permahub-test-')); cleanup.push(path); return path; }
async function cli(home: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const process = Bun.spawn([Bun.which('bun')!, new URL('./index.ts', import.meta.url).pathname, ...args], { env: { ...Bun.env, HOME: home }, stdout: 'pipe', stderr: 'pipe' });
  return { code: await process.exited, stdout: await new Response(process.stdout).text(), stderr: await new Response(process.stderr).text() };
}
test('PH-20 deduplicates equal chunk bytes concurrently while preserving both manifest positions', async () => {
  const first = new Uint8Array(90_000).fill(7), same = Uint8Array.from(first), different = new Uint8Array(90_000).fill(8);
  let uploads = 0;
  const locators = await uploadChunksDeduplicated([first, same, different], async () => {
    const id = ++uploads;
    await Promise.resolve();
    return 'locator-' + id;
  });
  expect(uploads).toBe(2);
  expect(locators).toHaveLength(3);
  expect(locators[0]).toBe(locators[1]);
  expect(locators[2]).not.toBe(locators[0]);
});
test('init creates independent protected keys and never replaces an existing identity', async () => {
  const path = await home(), first = await cli(path, ['init']); expect(first.code).toBe(0); expect(first.stdout.trim()).toMatch(/^ed25519:[a-f0-9]{64}$/);
  const identity = await readFile(join(path, '.permahub/key.json'), 'utf8'), upload = await readFile(join(path, '.permahub/upload-key.json'), 'utf8'); expect(identity).not.toBe(upload);
  expect((await stat(join(path, '.permahub/key.json'))).mode & 0o777).toBe(0o600);
  expect((await cli(path, ['init'])).stdout).toBe(first.stdout); expect(await readFile(join(path, '.permahub/key.json'), 'utf8')).toBe(identity);
  await chmod(join(path, '.permahub/key.json'), 0o644); const invalid = await cli(path, ['init']); expect(invalid.code).toBe(1); expect(invalid.stderr).toContain('0600');
});
test('deploy rejects missing index and symlink assets before any network request', async () => {
  const path = await home(), dist = join(path, 'dist'); await mkdir(dist);
  const empty = await cli(path, ['deploy', dist, '--project', 'site']); expect(empty.code).toBe(1); expect(empty.stderr).toContain('index.html');
  await writeFile(join(dist, 'index.html'), '<h1>Test fixture</h1>'); await symlink('/etc/passwd', join(dist, 'leak'));
  const linked = await cli(path, ['deploy', dist, '--project', 'site']); expect(linked.code).toBe(1); expect(linked.stderr).toContain('Symlinks');
});
test('deploy fails before publication or v1 activation until native reader integration exists', async () => {
  const path = await home(), dist = join(path, 'dist');
  await mkdir(dist);
  await writeFile(join(dist, 'index.html'), '<h1>Deploy regression</h1>');
  await writeFile(join(dist, '__proto__'), 'safe filename');
  expect((await cli(path, ['init'])).code).toBe(0);
  const originalHome = process.env.HOME;
  let calls = 0;
  const fetch = mockFetch(async () => { calls++; throw new Error('Network must not be called'); });
  try {
    process.env.HOME = path;
    await expect(main(['deploy', dist, '--project', 'site'])).rejects.toThrow('NATIVE_ACTIVATION_UNAVAILABLE');
    expect(calls).toBe(0);
  } finally {
    if (originalHome === undefined) delete process.env.HOME; else process.env.HOME = originalHome;
    fetch.mockRestore();
  }
});
test('native controlled fixture returns an explicit locator only after receipt and readback verification', async () => {
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey('07'.repeat(32))), key: KeyFile = { version: 1, algorithm: 'ed25519', private_key: '07'.repeat(32), public_key: hex(fromBase64(jwk.x!)) };
  const data = new Uint8Array([1, 2, 3]), fixture = nativeFixture(data);
  const result = await new NativeIrysStorage(fixture.sdk, fixture.policy, fixture.journal, fixture.fetcher).publish('cli-fixture', data, await nativeSha256(data), {});
  expect(encodeLocator(result.locator)).toBe('irys:devnet:' + 'a'.repeat(43));
  expect(result.verification).toBe('receipt_signature_and_readback');
  expect(fixture.events).toEqual(['sign', 'quote', 'balance', 'claim', 'upload', 'verify', 'readback', 'complete']);
  await expect(uploadContent(new Uint8Array(450_001), key, { Module: 'Deploy' })).rejects.toThrow('NATIVE_ACTIVATION_UNAVAILABLE');
  await expect(uploadItem(new Uint8Array(95_001), key, {})).rejects.toThrow('95,000');
});
test('FlashNS signs normalized domains and prints cloud HTTPS aliases', async () => {
  const path = await home(); expect((await cli(path, ['init'])).code).toBe(0);
  const originalHome = process.env.HOME, output: string[] = [], calls: string[] = [];
  const log = spyOn(console, 'log').mockImplementation(value => { output.push(String(value)); });
  const fetch = mockFetch(async (_url, init) => {
    const e = JSON.parse(init!.body as string); await verifyEnvelope(e, 'flashns', '/api/v1/flashns'); calls.push(e.payload.fqdn);
    expect(e.payload.ttl).toBe(600); expect(e.payload.mode).toBe('permanent');
    return Response.json(e.payload);
  });
  try {
    process.env.HOME = path;
    for (const domain of ['Preview', 'MyApp.Bernie', 'WeAre.Permahub']) await main(['flashns', 'link', domain, '--manifest', 'a'.repeat(43), '--ttl', '600', '--mode', 'permanent']);
    expect(calls).toEqual(['preview.permahub.click', 'myapp.bernie', 'weare.permahub']);
    expect(output.join('\n')).toContain('Custom FQDN: myapp.bernie');
    expect(output.join('\n')).toContain('Live HTTPS: https://myapp--bernie.permahub.click');
    expect(output.join('\n')).toContain('Live HTTPS: https://weare.permahub.click');
    expect(output.join('\n')).not.toContain('/api/v1/flashns/resolve');
    expect(output.join('\n')).toContain('Live HTTPS: https://preview.permahub.click');
    await expect(main(['flashns', 'link', 'bad..bernie', '--manifest', 'a'.repeat(43)])).rejects.toThrow();
    expect(calls).toHaveLength(3);
  } finally { if (originalHome === undefined) delete process.env.HOME; else process.env.HOME = originalHome; fetch.mockRestore(); log.mockRestore(); }
});
function dnsQuestion(name = 'site.permahub.click', type = 1): Uint8Array {
  const parts = name.split('.').flatMap(label => [label.length, ...Buffer.from(label)]);
  return Uint8Array.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...parts, 0, type >> 8, type & 255, 0, 1]);
}
function dnsAnswer(q: Uint8Array, data: Uint8Array, authoritative = true): Uint8Array {
  const out = new Uint8Array(q.length + 12 + data.length); out.set(q);
  out[2] = authoritative ? 0x85 : 0x81; out[3] = 0x80; out[7] = 1;
  const p = q.length; out.set([0xc0, 0x0c, q[q.length - 4]!, q[q.length - 3]!, 0, 1, 0, 0, 0, 60, data.length >> 8, data.length & 255], p); out.set(data, p + 12);
  return out;
}
function dnsFixture() {
  let registered = true, authoritative = true, failProof = false;
  const upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    const wire = new Uint8Array(await request.arrayBuffer()), type = wire[wire.length - 3];
    if (type === 16 && failProof) return new Response('Unavailable', { status: 503 });
    const text = Buffer.from(registered ? 'permahub-manifest=' + 'a'.repeat(43) : 'ordinary TXT');
    const data = type === 16 ? Uint8Array.from([text.length, ...text]) : type === 28 ? Uint8Array.from({ length: 16 }, (_, i) => i + 1) : Uint8Array.of(203, 0, 113, 7);
    return new Response(dnsAnswer(wire, data, authoritative).slice().buffer, { headers: { 'Content-Type': 'application/dns-message' } });
  } });
  return { api: upstream.url.origin, close: () => upstream.stop(true), ordinary: () => { registered = false; }, publicMarker: () => { authoritative = false; }, proofFailure: () => { failProof = true; } };
}
test('resolver validates CLI port ranges', async () => {
  expect(parseResolverPort('80')).toBe(80); expect(parseResolverPort('53')).toBe(53);
  for (const value of ['0', '-1', '65536', '1.5', '1e3', '', ' 80']) expect(() => parseResolverPort(value)).toThrow();
  await expect(main(['resolver', '--http-port', '0'])).rejects.toThrow('1 to 65535');
  await expect(main(['resolver', '--dns-port', '65536'])).rejects.toThrow('1 to 65535');
});
test('DNS rewrites registered A and AAAA only, preserving public and unconfirmed answers byte-for-byte', async () => {
  const upstream = dnsFixture();
  try {
    const a = await forwardResolverDns(dnsQuestion(), upstream.api); expect([...a.slice(-4)]).toEqual([127, 0, 0, 1]);
    const aaaa = await forwardResolverDns(dnsQuestion('site.permahub.click', 28), upstream.api); expect([...aaaa.slice(-16)]).toEqual([...new Uint8Array(15), 1]);
    upstream.proofFailure(); expect(await forwardResolverDns(dnsQuestion(), upstream.api)).toEqual(dnsAnswer(dnsQuestion(), Uint8Array.of(203, 0, 113, 7)));
  } finally { await upstream.close(); }
  const publicDns = dnsFixture();
  try {
    publicDns.publicMarker(); expect(await forwardResolverDns(dnsQuestion(), publicDns.api)).toEqual(dnsAnswer(dnsQuestion(), Uint8Array.of(203, 0, 113, 7), false));
    publicDns.ordinary(); expect(await forwardResolverDns(dnsQuestion(), publicDns.api)).toEqual(dnsAnswer(dnsQuestion(), Uint8Array.of(203, 0, 113, 7), false));
  } finally { await publicDns.close(); }
  const unregistered = dnsFixture();
  try { unregistered.ordinary(); expect(await forwardResolverDns(dnsQuestion(), unregistered.api)).toEqual(dnsAnswer(dnsQuestion(), Uint8Array.of(203, 0, 113, 7))); } finally { await unregistered.close(); }
});
test('public names are never redirected even with an authoritative Permahub marker', async () => {
  const upstream = dnsFixture();
  try {
    const q = dnsQuestion('example.com');
    expect(await forwardResolverDns(q, upstream.api)).toEqual(dnsAnswer(q, Uint8Array.of(203, 0, 113, 7)));
  } finally { await upstream.close(); }
});
test('DNS rejects malformed compression and returns SERVFAIL for unavailable upstream', async () => {
  const malformed = Uint8Array.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12, 0, 1, 0, 1]);
  expect((await forwardResolverDns(malformed, 'http://127.0.0.1:1'))[3]! & 15).toBe(1);
  expect((await forwardResolverDns(dnsQuestion(), 'http://127.0.0.1:1'))[3]! & 15).toBe(2);
});
test('local UDP and TCP DNS listeners handle fragmented and pipelined frames', async () => {
  const upstream = dnsFixture(), resolver = await startResolver({ api: upstream.api, httpPort: 0, dnsPort: 0 });
  const udp = createSocket('udp4');
  try {
    const response = await new Promise<Buffer>((resolve, reject) => { udp.once('error', reject); udp.once('message', resolve); udp.send(dnsQuestion(), resolver.dnsPort, '127.0.0.1'); });
    expect([...response.slice(-4)]).toEqual([127, 0, 0, 1]);
    const results = await new Promise<Buffer[]>((resolve, reject) => {
      const socket = connectTcp(resolver.dnsPort, '127.0.0.1'), replies: Buffer[] = []; let pending = Buffer.alloc(0);
      socket.on('error', reject); socket.setTimeout(3000, () => { socket.destroy(); reject(new Error('DNS TCP timeout')); });
      socket.on('connect', () => {
        const q = dnsQuestion(), frame = Buffer.alloc(q.length + 2); frame.writeUInt16BE(q.length); frame.set(q, 2);
        socket.write(frame.subarray(0, 1)); setTimeout(() => socket.write(Buffer.concat([frame.subarray(1), frame])), 5);
      });
      socket.on('data', chunk => {
        pending = Buffer.concat([pending, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
        while (pending.length >= 2 && pending.length >= pending.readUInt16BE(0) + 2) { const end = pending.readUInt16BE(0) + 2; replies.push(pending.subarray(2, end)); pending = pending.subarray(end); }
        if (replies.length === 2) { socket.destroy(); resolve(replies); }
      });
    });
    expect(results).toHaveLength(2); for (const result of results) expect([...result.slice(-4)]).toEqual([127, 0, 0, 1]);
  } finally { udp.close(); await resolver.close(); await upstream.close(); }
});
test('HTTP proxy preserves streaming bytes, status, headers, redirects, Host normalization, and IPv6 loopback', async () => {
  const seen: { url: string; host: string | null; override: string | null; body: string; removed: string | null }[] = [];
  const upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    seen.push({ url: request.url, host: request.headers.get('Host'), override: request.headers.get('X-Permahub-Host'), body: await request.text(), removed: request.headers.get('x-remove') });
    if (new URL(request.url).pathname === '/redirect') return new Response(null, { status: 302, headers: { Location: 'https://example.com/elsewhere' } });
    const bytes = Bun.gzipSync('streamed payload');
    return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.slice(0, 5)); controller.enqueue(bytes.slice(5)); controller.close(); } }), { status: 201, headers: { 'Content-Encoding': 'gzip', 'Content-Length': String(bytes.length), 'X-Upstream': 'present' } });
  } });
  const resolver = await startResolver({ api: upstream.url.origin, httpPort: 0, dnsPort: 0 });
  try {
    const response = await fetch(`http://127.0.0.1:${resolver.httpPort}/asset?q=1`, { method: 'POST', headers: { Host: 'MiXeD.Permahub.Click:8080', 'X-Permahub-Host': 'attacker.test', Connection: 'x-remove', 'X-Remove': 'secret' }, body: 'request body', decompress: false });
    expect(response.status).toBe(201); expect(response.headers.get('x-upstream')).toBe('present'); expect(response.headers.get('content-encoding')).toBe('gzip');
    const bytes = new Uint8Array(await response.arrayBuffer()); expect(bytes.length).toBe(Number(response.headers.get('content-length'))); expect(Buffer.from(Bun.gunzipSync(bytes)).toString()).toBe('streamed payload');
    expect(seen[0]!.override).toBe('mixed.permahub.click'); expect(seen[0]!.host).toBe(upstream.url.host); expect(seen[0]!.body).toBe('request body'); expect(seen[0]!.url).toEndWith('/asset?q=1'); expect(seen[0]!.removed).toBeNull();
    const redirect = await fetch(`http://[::1]:${resolver.httpPort}/redirect`, { headers: { Host: 'site.permahub.click' }, redirect: 'manual' });
    expect(redirect.status).toBe(302); expect(redirect.headers.get('location')).toBe('https://example.com/elsewhere');
    expect((await fetch(`http://127.0.0.1:${resolver.httpPort}/`, { headers: { Host: 'bad..test' } })).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${resolver.httpPort}/`, { headers: { Host: 'example.com' } })).status).toBe(403);
    expect(seen).toHaveLength(2);
  } finally { await resolver.close(); await upstream.stop(true); }
});
test('ambiguous native uploads do not retry and the Rust bridge rejects seed or endpoint fields', async () => {
  const data = new Uint8Array([1]), fixture = nativeFixture(data);
  let attempts = 0;
  fixture.transaction.upload = async () => { attempts++; throw new Error('429 or lost reply'); };
  await expect(new NativeIrysStorage(fixture.sdk, fixture.policy, fixture.journal, fixture.fetcher).publish('ambiguous', data, await nativeSha256(data), {})).rejects.toMatchObject({ outcome: 'unknown', locator: 'irys:devnet:' + 'a'.repeat(43) });
  expect(attempts).toBe(1);
  await expect(storageUpload({ version: 1, content_base64: 'AQ==', content_sha256: '0'.repeat(64), tags: {}, private_key: 'secret' })).rejects.toThrow('Unknown field');
});
