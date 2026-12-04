import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { finite } from './protocol.mjs';

/** Bind only behind an authenticated TLS internal ingress. No permissive CORS or unauthenticated health route. */
export function createAdapterServer(handler, { maxRequestBytes, requestTimeoutMs, maxConnections, headersTimeoutMs }) {
  for (const v of [maxRequestBytes, requestTimeoutMs, maxConnections, headersTimeoutMs]) finite(v);
  const server = createServer(
    { requestTimeout: requestTimeoutMs, headersTimeout: headersTimeoutMs, maxHeaderSize: maxRequestBytes },
    async (incoming, outgoing) => {
      try {
        const controller = new AbortController();
        incoming.on('aborted', () => controller.abort());
        const request = new Request(`http://internal${incoming.url}`, {
          method: incoming.method,
          headers: incoming.headers,
          ...(incoming.method !== 'GET' && incoming.method !== 'HEAD'
            ? { body: Readable.toWeb(incoming), duplex: 'half' }
            : {}),
          signal: controller.signal,
        });
        const response = await handler(request);
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      } catch {
        outgoing.writeHead(503, { 'content-type': 'application/json' });
        outgoing.end(
          JSON.stringify({ error: { code: 'DEPENDENCY_UNAVAILABLE', retryable: false, outcome_unknown: true } }),
        );
      }
    },
  );
  server.maxConnections = maxConnections;
  return server;
}
