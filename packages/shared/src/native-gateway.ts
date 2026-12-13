/** Public Devnet reads only. Follow the provider's sandbox CDN redirect without
 * forwarding credentials or permitting arbitrary origins/network fallback. */
export async function fetchNativeGateway(origin: string, id: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Response> {
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash || !/^[A-Za-z0-9_-]{43,44}$/.test(id)) throw new Error('Invalid native gateway request');
  let url = new URL(`/${id}`, base);
  const official = ['devnet.irys.xyz', 'gateway.irys.xyz'].includes(base.hostname) && !base.port;
  for (let hop = 0; ; hop++) {
    let response: Response | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await fetcher(url.href, {method:'GET', redirect:'manual', signal, headers:{'Accept-Encoding':'identity','Cache-Control':'no-cache'}});
        if (!official || attempt >= 2 || ![404,429,500,502,503,504].includes(response.status)) break;
        await response.body?.cancel();
      } catch (error) { if (!official || attempt >= 2 || signal?.aborted) throw error; }
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    }
    if (!response) throw new Error('Native gateway read unavailable');
    if (![301,302,303,307,308].includes(response.status)) return response;
    await response.body?.cancel();
    const location = response.headers.get('Location');
    if (hop >= 3 || !location) throw new Error('Native gateway redirect limit or missing location');
    const next = new URL(location, url);
    const sandbox = official && /^[a-z2-7]{52}\.devnet-1\.datasprite-cdn\.com$/.test(next.hostname) && !next.port;
    if (next.protocol !== 'https:' || next.username || next.password || next.search || next.hash || (next.origin !== base.origin && !sandbox) || ![`/${id}`,`/${id}/`].includes(next.pathname)) throw new Error('Native gateway redirect target is not allowed');
    url = next;
  }
}
