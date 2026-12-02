import { createSocket } from 'node:dgram';
import { createServer, type Socket } from 'node:net';
import { normalizeDomain, flashNamespace } from '@permahub/shared';

type Question = { name: string; type: number; qclass: number; end: number };
type RecordEntry = { name: string; type: number; qclass: number; start: number; end: number };
function view(data: Uint8Array): DataView { return new DataView(data.buffer, data.byteOffset, data.byteLength); }
function nameAt(data: Uint8Array, start: number): { name: string; end: number } {
  let offset = start, end = -1;
  const labels: string[] = [], visited = new Set<number>();
  while (true) {
    if (offset >= data.length || visited.has(offset) || visited.size >= 128) throw new Error('Invalid DNS name');
    visited.add(offset);
    const length = data[offset++]!;
    if (!length) break;
    if ((length & 0xc0) === 0xc0) {
      if (offset >= data.length) throw new Error('Truncated DNS pointer');
      if (end < 0) end = offset + 1;
      offset = ((length & 63) << 8) | data[offset]!;
      continue;
    }
    if (length > 63 || offset + length > data.length) throw new Error('Invalid DNS label');
    labels.push(Buffer.from(data.subarray(offset, offset + length)).toString('latin1').toLowerCase());
    offset += length;
  }
  const name = labels.join('.');
  if (name.length > 253) throw new Error('DNS name too long');
  return { name, end: end < 0 ? offset : end };
}
function question(data: Uint8Array): Question {
  if (data.length < 12 || view(data).getUint16(4) !== 1) throw new Error('Expected one DNS question');
  const name = nameAt(data, 12);
  if (name.end + 4 > data.length) throw new Error('Truncated DNS question');
  return { name: name.name, type: view(data).getUint16(name.end), qclass: view(data).getUint16(name.end + 2), end: name.end + 4 };
}
function records(data: Uint8Array, q: Question): { answers: RecordEntry[]; additional: RecordEntry[] } {
  const v = view(data), answers: RecordEntry[] = [], additional: RecordEntry[] = [];
  let offset = q.end;
  for (let section = 0; section < 3; section++) {
    for (let i = 0; i < v.getUint16(6 + section * 2); i++) {
      const name = nameAt(data, offset); offset = name.end;
      if (offset + 10 > data.length) throw new Error('Truncated DNS record');
      const entry = { name: name.name, type: v.getUint16(offset), qclass: v.getUint16(offset + 2), start: offset + 10, end: offset + 10 + v.getUint16(offset + 8) };
      if (entry.end > data.length) throw new Error('Truncated DNS record data');
      if (section === 0) answers.push(entry);
      if (section === 2) additional.push(entry);
      offset = entry.end;
    }
  }
  return { answers, additional };
}
function dnsReply(query: Uint8Array, code: number, truncated = false): Uint8Array {
  let end = 12;
  try { end = question(query).end; } catch { /* Malformed packets have no usable question. */ }
  const out = new Uint8Array(end); out.set(query.subarray(0, end));
  const v = view(out);
  v.setUint16(2, 0x8080 | ((query[2] ?? 0) & 1) << 8 | code | (truncated ? 0x200 : 0));
  v.setUint16(4, end > 12 ? 1 : 0); v.setUint16(6, 0); v.setUint16(8, 0); v.setUint16(10, 0);
  return out;
}
function txtQuery(query: Uint8Array, q: Question): Uint8Array {
  const labels = q.name ? q.name.split('.').map(label => Buffer.from(label, 'latin1')) : [];
  const out = new Uint8Array(12 + labels.reduce((n, label) => n + label.length + 1, 0) + 5);
  const v = view(out); v.setUint16(0, view(query).getUint16(0)); v.setUint16(2, 0x100); v.setUint16(4, 1);
  let offset = 12;
  for (const label of labels) { out[offset++] = label.length; out.set(label, offset); offset += label.length; }
  v.setUint16(offset + 1, 16); v.setUint16(offset + 3, 1);
  return out;
}
export async function forwardDns(query: Uint8Array, api: string): Promise<Uint8Array> {
  let q: Question;
  try {
    q = question(query);
    if (view(query).getUint16(2) & 0xf800) throw new Error('Not a standard query');
    records(query, q);
  } catch { return dnsReply(query, 1); }
  const doh = async (wire: Uint8Array): Promise<Uint8Array> => {
    const response = await fetch(new URL('/dns-query', api), { method: 'POST', headers: { Accept: 'application/dns-message', 'Content-Type': 'application/dns-message' }, body: Uint8Array.from(wire).buffer, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok || response.headers.get('Content-Type')?.split(';')[0] !== 'application/dns-message') throw new Error('DoH request failed');
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.length > 65535) throw new Error('Oversized DNS response');
    const rq = question(data), expected = question(wire);
    if (!(view(data).getUint16(2) & 0x8000) || view(data).getUint16(0) !== view(wire).getUint16(0) || rq.name !== expected.name || rq.type !== expected.type || rq.qclass !== expected.qclass) throw new Error('Mismatched DoH response');
    records(data, rq);
    return data;
  };
  try {
    const response = await doh(query);
    if (!flashNamespace(q.name) || q.qclass !== 1 || ![1, 28].includes(q.type) || (view(response).getUint16(2) & 0x20f)) return response;
    let confirmed = false;
    try {
      const proof = await doh(txtQuery(query, q));
      if ((view(proof).getUint16(2) & 0x60f) === 0x400) {
        confirmed = records(proof, question(proof)).answers.some(record => {
          if (record.name !== q.name || record.type !== 16 || record.qclass !== 1) return false;
          let offset = record.start, text = '';
          while (offset < record.end) {
            const length = proof[offset++]!;
            if (offset + length > record.end) return false;
            text += Buffer.from(proof.subarray(offset, offset + length)).toString('utf8'); offset += length;
          }
          return /^permahub-manifest=\S+$/.test(text);
        });
      }
    } catch { return response; }
    if (!confirmed) return response;
    const result = response.slice(); let changed = false;
    for (const record of records(result, question(result)).answers) {
      if (record.name !== q.name || record.qclass !== 1) continue;
      if (record.type === 1 && record.end - record.start === 4) { result.set([127, 0, 0, 1], record.start); changed = true; }
      if (record.type === 28 && record.end - record.start === 16) { result.fill(0, record.start, record.end); result[record.end - 1] = 1; changed = true; }
    }
    if (changed) view(result).setUint16(2, view(result).getUint16(2) & ~0x20);
    return result;
  } catch { return dnsReply(query, 2); }
}
const hopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
function cleanHeaders(source: Headers): Headers {
  const headers = new Headers(source);
  for (const name of [...hopHeaders, ...(source.get('connection') ?? '').split(',').map(value => value.trim()).filter(Boolean)]) headers.delete(name);
  return headers;
}
export function resolverPort(value: string): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 65535) throw new Error('Resolver ports must be integers from 1 to 65535');
  return Number(value);
}
export async function startResolver(options: { api: string; httpPort: number; dnsPort: number }): Promise<{ httpPort: number; dnsPort: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>(), controllers = new Set<AbortController>();
  const httpServers: Bun.Server<undefined>[] = [];
  const udp = createSocket('udp4'), tcp = createServer();
  let udpBound = false, closed = false;
  const close = async () => {
    if (closed) return; closed = true;
    for (const controller of controllers) controller.abort();
    for (const socket of sockets) socket.destroy();
    for (const server of httpServers) await server.stop(true);
    if (udpBound) await new Promise<void>(resolve => udp.close(() => resolve()));
    if (tcp.listening) await new Promise<void>(resolve => tcp.close(() => resolve()));
  };
  const proxy = async (request: Request): Promise<Response> => {
    let fqdn: string;
    try {
      const host = request.headers.get('host') ?? '';
      if (!/^[^:\s/]+(?::\d+)?$/.test(host)) throw new Error('Invalid Host');
      fqdn = normalizeDomain(host.replace(/:\d+$/, ''));
      if (!flashNamespace(fqdn)) return new Response('Host outside FlashNS namespaces', { status: 403 });
    } catch { return new Response('Invalid Host header', { status: 400 }); }
    const controller = new AbortController(); controllers.add(controller);
    try {
      const incoming = new URL(request.url), target = new URL(options.api);
      target.pathname = incoming.pathname; target.search = incoming.search;
      const headers = cleanHeaders(request.headers); headers.delete('host'); headers.set('X-Permahub-Host', fqdn);
      const response = await fetch(target, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, redirect: 'manual', decompress: false, signal: AbortSignal.any([request.signal, controller.signal, AbortSignal.timeout(120_000)]) });
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: cleanHeaders(response.headers) });
    } catch { return new Response('Permahub upstream unavailable', { status: 502 }); }
    finally { controllers.delete(controller); }
  };
  try {
    httpServers.push(Bun.serve({ hostname: '127.0.0.1', port: options.httpPort, fetch: proxy }));
    const httpPort = httpServers[0]!.port!;
    httpServers.push(Bun.serve({ hostname: '::1', port: httpPort, fetch: proxy }));
    await new Promise<void>((resolve, reject) => {
      udp.once('error', reject); udp.bind(options.dnsPort, '127.0.0.1', () => { udpBound = true; udp.removeListener('error', reject); resolve(); });
    });
    const dnsPort = udp.address().port;
    udp.on('error', error => console.error(`DNS UDP error: ${error.message}`));
    udp.on('message', (message, peer) => {
      void forwardDns(message, options.api).then(response => {
        if (closed) return;
        let limit = 512;
        try { limit = Math.min(65507, Math.max(512, records(message, question(message)).additional.find(record => record.type === 41)?.qclass ?? 512)); } catch { /* Malformed requests receive FORMERR. */ }
        udp.send(response.length > limit ? dnsReply(message, 0, true) : response, peer.port, peer.address, () => {});
      });
    });
    tcp.on('connection', socket => {
      sockets.add(socket); socket.setTimeout(30_000, () => socket.destroy()); socket.on('error', () => {}); socket.once('close', () => sockets.delete(socket));
      let pending = Buffer.alloc(0), chain = Promise.resolve();
      socket.on('data', chunk => {
        pending = Buffer.concat([pending, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
        while (pending.length >= 2) {
          const length = pending.readUInt16BE(0);
          if (!length) { socket.destroy(); return; }
          if (pending.length < length + 2) break;
          const message = pending.subarray(2, length + 2); pending = pending.subarray(length + 2);
          socket.pause();
          chain = chain.then(async () => {
            const response = await forwardDns(message, options.api);
            if (socket.destroyed) return;
            const frame = Buffer.alloc(response.length + 2); frame.writeUInt16BE(response.length); frame.set(response, 2);
            await new Promise<void>(resolve => socket.write(frame, () => resolve()));
          }).finally(() => { if (!socket.destroyed) socket.resume(); });
        }
      });
    });
    await new Promise<void>((resolve, reject) => { tcp.once('error', reject); tcp.listen(dnsPort, '127.0.0.1', () => { tcp.removeListener('error', reject); resolve(); }); });
    tcp.on('error', error => console.error(`DNS TCP error: ${error.message}`));
    return { httpPort, dnsPort, close };
  } catch (error) { await close(); throw error; }
}
export async function runResolver(options: { api: string; httpPort: number; dnsPort: number }): Promise<void> {
  const resolver = await startResolver(options);
  console.log(`HTTP resolver listening on 127.0.0.1:${resolver.httpPort} and [::1]:${resolver.httpPort}\nDNS resolver listening on 127.0.0.1:${resolver.dnsPort} (UDP/TCP)`);
  await new Promise<void>(resolve => {
    const stop = () => { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); void resolver.close().then(resolve); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
  });
}
