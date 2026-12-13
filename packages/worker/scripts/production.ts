import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { OWNER_RE } from '@permahub/shared';
import { isHttpsEndpoint, providerReadiness } from '../src/modules/provider-readiness';

type Config = Record<string, unknown>;
const record = (v: unknown): Config => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Config) : {});
const invalid = 'Invalid Worker configuration. Check JSONC syntax and duplicate keys.';

export function parseProfile(source: string): Config {
  // Bun.JSONC.parse accepts trailing input. Reject ambiguous profiles and never
  // include the source or parser diagnostics in an operator-facing error.
  const parsed = ts.parseConfigFileTextToJson('wrangler.jsonc', source);
  if (parsed.error || !Object.keys(record(parsed.config)).length) throw new Error(invalid);
  function checkKeys(node: ts.Node) {
    if (ts.isObjectLiteralExpression(node)) {
      const names = new Set<string>();
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteral(prop.name)) throw new Error(invalid);
        const name = prop.name.text;
        if (names.has(name) || name === '__proto__') throw new Error(invalid);
        names.add(name);
      }
    }
    ts.forEachChild(node, checkKeys);
  }
  checkKeys(ts.parseJsonText('wrangler.jsonc', source));
  return parsed.config;
}

function binding(list: unknown, name: string, key = 'binding'): Config {
  if (!Array.isArray(list)) return {};
  const matches = list.map(record).filter((item) => item[key] === name);
  return matches.length === 1 ? matches[0]! : {};
}

function cron(value: unknown) {
  if (typeof value !== 'string' || value.trim().split(/\s+/).length !== 5) return false;
  try {
    return Bun.cron.parse(value) !== null;
  } catch {
    return false;
  }
}

export function inspectProduction(profile: Config, nonProduction: Config[]) {
  const issues: string[] = [];
  const vars = record(profile.vars);
  const required = record(profile.secrets).required;
  const names: string[] = Array.isArray(required) && required.every((name) => typeof name === 'string') ? required : [];
  const providers = providerReadiness(vars, names);
  const bindings = [
    'CONTROL_DB',
    'PERMAHUB_KV',
    'GIT_READ_LIMITER',
    'REPOS',
    'OBJECTS',
    'STORAGE_RENEWAL',
    'BUILD_PIPELINE',
    'AKASH_OBSERVATION_ADAPTER',
    'OUTBOX_EVENTS',
    'WORKLOAD_CREDENTIALS',
  ];
  if (bindings.some((key) => Object.hasOwn(vars, key) || names.includes(key)))
    issues.push('A variable or secret shadows a Worker binding');
  if (profile.name !== 'permahub-api' || profile.main !== 'src/index.ts')
    issues.push('Production Worker name or entrypoint');
  if (
    vars.CONTROL_ENVIRONMENT !== 'production' ||
    (vars.PERMAHUB_ENV !== undefined && vars.PERMAHUB_ENV !== 'production')
  )
    issues.push('vars.CONTROL_ENVIRONMENT must be production without a conflicting PERMAHUB_ENV');
  if (vars.ALLOW_LEGACY_FALLBACK === 'true') issues.push('Disable ALLOW_LEGACY_FALLBACK');
  const db = binding(profile.d1_databases, 'CONTROL_DB');
  const kv = binding(profile.kv_namespaces, 'PERMAHUB_KV');
  const foreign = nonProduction.some((p) => {
    const other = binding(p.d1_databases, 'CONTROL_DB');
    return other.database_id === db.database_id || other.database_name === db.database_name;
  });
  if (
    typeof db.database_name !== 'string' ||
    !db.database_name.trim() ||
    typeof db.database_id !== 'string' ||
    !/^(?!00000000-0000-0000-0000-)[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(db.database_id) ||
    foreign
  )
    issues.push('Unique CONTROL_DB with a dedicated production D1 database name and ID');
  if (
    typeof kv.id !== 'string' ||
    !/^(?!0{32}$)[a-f0-9]{32}$/.test(kv.id) ||
    nonProduction.some((p) => binding(p.kv_namespaces, 'PERMAHUB_KV').id === kv.id)
  )
    issues.push('Unique PERMAHUB_KV with a dedicated production namespace ID');
  for (const [name, className] of [
    ['REPOS', 'RepoCoordinator'],
    ['OBJECTS', 'ObjectCoordinator'],
  ] as const) {
    const object = binding(record(profile.durable_objects).bindings, name, 'name');
    if (object.class_name !== className || object.script_name !== undefined || object.environment !== undefined)
      issues.push(`Local Durable Object binding ${name} to ${className}`);
  }
  const limiter = binding(profile.ratelimits, 'GIT_READ_LIMITER', 'name');
  const simple = record(limiter.simple);
  if (
    typeof limiter.namespace_id !== 'string' || !/^[0-9]+$/.test(limiter.namespace_id) ||
    !Number.isSafeInteger(simple.limit) || Number(simple.limit) < 1 ||
    (simple.period !== 10 && simple.period !== 60)
  ) issues.push('Unique GIT_READ_LIMITER with a numeric namespace and a positive request limit per 10 or 60 seconds');
  const crons = record(profile.triggers).crons;
  if (!Array.isArray(crons) || !crons.length || !crons.every(cron)) issues.push('Valid maintenance triggers.crons');
  if (
    vars.PERMAHUB_SYSTEM_OWNER !== undefined &&
    (typeof vars.PERMAHUB_SYSTEM_OWNER !== 'string' || !OWNER_RE.test(vars.PERMAHUB_SYSTEM_OWNER))
  )
    issues.push('Invalid public PERMAHUB_SYSTEM_OWNER identity');
  if (typeof vars.WORKOS_CLIENT_ID !== 'string' || !/^client_[a-zA-Z0-9]+$/.test(vars.WORKOS_CLIENT_ID))
    issues.push('Production WORKOS_CLIENT_ID');
  if (!isHttpsEndpoint(vars.WORKOS_REDIRECT_URI, '/api/auth/callback'))
    issues.push('HTTPS WORKOS_REDIRECT_URI callback');
  if (!isHttpsEndpoint(vars.AUTH_WEB_ORIGIN)) issues.push('HTTPS AUTH_WEB_ORIGIN');
  if (
    nonProduction.some((p) =>
      ['WORKOS_CLIENT_ID', 'WORKOS_REDIRECT_URI', 'AUTH_WEB_ORIGIN'].some(
        (key) => vars[key] !== undefined && vars[key] === record(p.vars)[key],
      ),
    )
  )
    issues.push('Separate production and non-production WorkOS settings');
  if (!names.includes('WORKOS_API_KEY')) issues.push('Declare WORKOS_API_KEY in secrets.required');
  if (
    new Set(names).size !== names.length ||
    names.some((name) => !name.trim() || Object.hasOwn(vars, name)) ||
    Object.keys(vars).some((key) => /(?:_TOKEN|_API_KEY|_SECRET|_PRIVATE_KEY)$/i.test(key))
  )
    issues.push('Use distinct secret names in secrets.required and keep credentials out of vars');
  if (vars.IRYS_DEVNET_GATEWAY !== undefined && providers.ports.irysReadback.status !== 'CONFIGURED_UNVERIFIED')
    issues.push('Invalid IRYS_DEVNET_GATEWAY');
  if (vars.RENEWAL_PUBLISHER_URL !== undefined || names.includes('RENEWAL_PUBLISHER_TOKEN')) {
    if (providers.ports.renewal.status !== 'CONFIGURED_UNVERIFIED')
      issues.push(
        'Renewal needs a native gateway, HTTPS publisher origin and RENEWAL_PUBLISHER_TOKEN in secrets.required',
      );
    issues.push('Production Devnet renewal has no approved live evidence');
  }
  if (vars.ENABLE_V2_IRYS_WRITE === 'true') issues.push('Production Devnet writes have no approved live evidence');
  return { issues, providers };
}

const cwd = resolve(import.meta.dir, '..');
const config = resolve(cwd, 'wrangler.jsonc');
export function inspectCheckout() {
  const load = (name: string) => parseProfile(readFileSync(resolve(cwd, name), 'utf8'));
  return inspectProduction(load(config), [load('wrangler.local.jsonc'), load('wrangler.beta.jsonc')]);
}

export function gate(
  args: string[],
  environment: string | undefined,
  inspect: typeof inspectCheckout,
  deploy: () => number,
) {
  const [mode] = args;
  if (args.length !== 1 || !['preflight', 'readiness', 'deploy'].includes(mode!) || environment) {
    console.error('Use the fixed production profile without CLOUDFLARE_ENV or extra arguments.');
    return 1;
  }
  const { issues, providers } = inspect();
  if (mode === 'readiness') {
    console.log(JSON.stringify(providers, null, 2));
    return 0;
  }
  if (issues.length) {
    for (const issue of issues) console.error(`Production preflight failed. ${issue}`);
    return 1;
  }
  console.log('Static production checks passed. Live bindings, migrations and providers remain unverified.');
  return mode === 'deploy' ? deploy() : 0;
}

if (import.meta.main) {
  try {
    process.exitCode = gate(process.argv.slice(2), process.env.CLOUDFLARE_ENV, inspectCheckout, () => {
      const result = Bun.spawnSync([resolve(cwd, 'node_modules/.bin/wrangler'), 'deploy', '--config', config], {
        cwd,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      });
      return result.exitCode ?? 1;
    });
  } catch {
    console.error('Production command failed. Check the Worker profiles and local toolchain.');
    process.exitCode = 1;
  }
}
