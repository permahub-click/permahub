import { test, expect } from 'bun:test';
import { fetchNativeGateway } from './native-gateway';
const id = 'a'.repeat(44), sandbox = `${'b'.repeat(52)}.devnet-1.datasprite-cdn.com`;
test('native read follows only bounded official Devnet sandbox redirects', async () => {
  const calls: string[] = [];
  const fetcher = Object.assign(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(url)); expect(init?.redirect).toBe('manual');
    return calls.length === 1 ? new Response(null,{status:307,headers:{Location:`https://${sandbox}/${id}/`}}) : new Response('verified bytes');
  }, {preconnect:fetch.preconnect});
  expect(await (await fetchNativeGateway('https://devnet.irys.xyz',id,fetcher)).text()).toBe('verified bytes');
  expect(calls).toHaveLength(2);
});
test('native read rejects arbitrary hosts, other networks, credentials, changed IDs and redirect loops', async () => {
  for (const target of [`https://evil.invalid/${id}`, `https://arweave.net/${id}`, `http://${sandbox}/${id}`, `https://user@${sandbox}/${id}`, `https://${sandbox}/${'c'.repeat(43)}`, `https://${sandbox}/${id}?token=x`]) {
    let calls=0;
    const fetcher=Object.assign(async()=>{calls++;return new Response(null,{status:302,headers:{Location:target}});},{preconnect:fetch.preconnect});
    await expect(fetchNativeGateway('https://devnet.irys.xyz',id,fetcher)).rejects.toThrow(); expect(calls).toBe(1);
  }
  let calls=0;
  const loop=Object.assign(async()=>{calls++;return new Response(null,{status:307,headers:{Location:`https://devnet.irys.xyz/${id}`}});},{preconnect:fetch.preconnect});
  await expect(fetchNativeGateway('https://devnet.irys.xyz',id,loop)).rejects.toThrow();expect(calls).toBe(4);
});

test('official gateway retries transient GET readback without repeating a write', async () => {
  let calls=0;
  const fetcher=Object.assign(async()=>++calls===1?new Response(null,{status:503}):new Response('ready'),{preconnect:fetch.preconnect});
  expect(await(await fetchNativeGateway('https://devnet.irys.xyz',id,fetcher)).text()).toBe('ready');expect(calls).toBe(2);
});
