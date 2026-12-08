import { HttpError, type Env } from '../../core';
import { liveResourcePredicate } from '../access/policy';
import { resolveSiteActiveGeneration } from './domain';

export interface ResolvedSiteAsset {
  path: string;
  locator: string;
  sha256: string;
  size: number;
}

export interface ActiveSiteGeneration {
  id: string;
  network: 'irys-devnet';
  assets: ResolvedSiteAsset[];
}

export interface SiteHostRoute {
  site_id: string;
  account_id: string;
  active_release_id: string;
}

/** Resolve only explicitly active site host routes; misses remain eligible for legacy serving. */
export async function resolveSiteByHost(env: Env, hostname: string): Promise<SiteHostRoute | null> {
  if (!env.CONTROL_DB) return null;
  const fqdn = hostname.toLowerCase().replace(/\.$/, '');
  if (['permahub.click', 'www.permahub.click', 'api.permahub.click', 'dashboard.permahub.click'].includes(fqdn))
    return null;
  const route = await env.CONTROL_DB.withSession('first-primary')
    .prepare(
      `SELECT site_id,account_id,active_release_id,${liveResourcePredicate('site_id')} AS live FROM site_channels WHERE fqdn=? AND route_state='active' LIMIT 1`,
    )
    .bind(fqdn)
    .first<SiteHostRoute & { live: number }>();
  if (route && !route.live) throw new HttpError(410, 'Workspace is deleted');
  return route;
}

/** Resolve the immutable release and its verified D1 asset list for a site. */
export async function resolveActiveGeneration(
  env: Env,
  siteId: string,
  accountId: string,
  releaseId: string,
): Promise<ActiveSiteGeneration | null> {
  if (!env.CONTROL_DB) return null;
  const db = env.CONTROL_DB.withSession('first-primary');
  const release = await db
    .prepare(
      `SELECT id FROM site_releases WHERE id=? AND site_id=? AND account_id=? AND ${liveResourcePredicate('site_id')}`,
    )
    .bind(releaseId, siteId, accountId)
    .first<{ id: string }>();
  if (!release) return null;
  const generationId = await resolveSiteActiveGeneration({ db, envelope: { account_id: accountId } }, releaseId);
  if (!generationId) return null;

  const generation = await db
    .prepare(
      "SELECT g.id,g.network FROM product_generations g JOIN product_resources r ON r.id=g.resource_id AND r.account_id=g.account_id WHERE g.id=? AND g.resource_id=? AND g.account_id=? AND r.kind='site' AND g.state='verified' AND g.content_scope='site-assets'",
    )
    .bind(generationId, siteId, accountId)
    .first<{ id: string; network: 'irys-devnet' }>();
  if (!generation) return null;

  const { results } = await db
    .prepare(
      'SELECT path,locator,content_sha256 AS sha256,size FROM product_generation_contents WHERE generation_id=? ORDER BY path',
    )
    .bind(generation.id)
    .all<ResolvedSiteAsset>();
  if (!results.length || !results.some((asset) => asset.path === 'index.html')) return null;

  return { ...generation, assets: results };
}
