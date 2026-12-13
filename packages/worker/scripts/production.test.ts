import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gate, inspectProduction, parseProfile } from './production';

const profile = () => ({
  name: 'permahub-api',
  main: 'src/index.ts',
  vars: {
    CONTROL_ENVIRONMENT: 'production',
    WORKOS_CLIENT_ID: 'client_fixture',
    WORKOS_REDIRECT_URI: 'https://api.invalid/api/auth/callback',
    AUTH_WEB_ORIGIN: 'https://web.invalid',
  } as Record<string, unknown>,
  secrets: { required: ['WORKOS_API_KEY'] },
  ratelimits: [{ name: 'GIT_READ_LIMITER', namespace_id: '123', simple: { limit: 600, period: 60 } }],
  triggers: { crons: ['*/5 * * * *'] },
  d1_databases: [
    { binding: 'CONTROL_DB', database_id: 'c406fcee-8870-4e89-84fb-699fbe115231', database_name: 'fixture' },
  ],
  kv_namespaces: [{ binding: 'PERMAHUB_KV', id: 'a'.repeat(32) }],
  durable_objects: {
    bindings: [
      { name: 'REPOS', class_name: 'RepoCoordinator' },
      { name: 'OBJECTS', class_name: 'ObjectCoordinator' },
    ],
  },
});
const load = (name: string) => parseProfile(readFileSync(resolve(import.meta.dir, '..', name), 'utf8'));
const local = load('wrangler.local.jsonc');
const beta = load('wrangler.beta.jsonc');
const check = (p: Record<string, unknown>) => inspectProduction(p, [local, beta]);

describe('production Worker preflight', () => {
  beforeEach(() => {
    spyOn(console, 'error').mockImplementation(() => {});
    spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    spyOn(console, 'error').mockRestore();
    spyOn(console, 'log').mockRestore();
  });

  it('parses actual JSONC and rejects malformed, duplicate and ambiguous config without printing its values', () => {
    expect(load('wrangler.jsonc').name).toBe('permahub-api');
    expect(parseProfile('{/* comment */ "url":"https://example.invalid",}')).toEqual({
      url: 'https://example.invalid',
    });
    for (const source of [
      'null',
      '[]',
      '{',
      '{"a":true} trailing',
      '{"vars":{"x":1,"\\u0078":2}}',
      '{"bad":"sentinel"',
    ]) {
      expect(() => parseProfile(source)).toThrow(/^Invalid Worker configuration\./);
    }
    expect(console.error).not.toHaveBeenCalled();
  });

  it('blocks non-production profiles, including their D1 or KV bindings copied in isolation', () => {
    for (const other of [local, beta]) {
      expect(check(other).issues.length).toBeGreaterThan(0);
      for (const key of ['d1_databases', 'kv_namespaces']) {
        expect(check({ ...profile(), [key]: other[key] }).issues.length).toBeGreaterThan(0);
      }
    }
    expect(
      check({
        ...profile(),
        vars: { ...profile().vars, ...(beta.vars as object), CONTROL_ENVIRONMENT: 'production' },
      }).issues.join(),
    ).toContain('WorkOS');
  });

  it('refuses every incomplete subset of required infrastructure and never invokes the deploy callback', () => {
    const keys = Object.keys(profile());
    let calls = 0;
    for (let bits = 0; bits < 2 ** keys.length - 1; bits++) {
      const candidate = Object.fromEntries(Object.entries(profile()).filter((_, i) => bits & (1 << i)));
      expect(
        gate(
          ['deploy'],
          undefined,
          () => check(candidate),
          () => ++calls,
        ),
      ).toBe(1);
    }
    expect(calls).toBe(0);
  });

  it('guards the fixed target, propagates deploy errors and keeps inspect modes free of deploy effects', () => {
    let calls = 0;
    const run = (args: string[], environment?: string) =>
      gate(
        args,
        environment,
        () => check(profile()),
        () => {
          calls++;
          return 23;
        },
      );
    expect(check(profile()).issues).toEqual([]);
    expect(run(['preflight'])).toBe(0);
    expect(run(['readiness'])).toBe(0);
    expect(run(['deploy', '--config', 'wrangler.beta.jsonc'])).toBe(1);
    expect(run(['deploy', '--var', 'CONTROL_ENVIRONMENT:sandbox'])).toBe(1);
    expect(run(['deploy'], 'beta')).toBe(1);
    expect(calls).toBe(0);
    expect(run(['deploy'])).toBe(23);
    expect(calls).toBe(1);
  });

  it('rejects an empty, impossible or malformed trigger and ambiguous or misdirected bindings', () => {
    const p = profile();
    for (const crons of [null, [], [''], ['no schedule'], ['0 0 31 2 *'], ['*/5 * * * *', 0]]) {
      expect(check({ ...p, triggers: { crons } }).issues.join()).toContain('crons');
    }
    const db = p.d1_databases[0]!;
    for (const list of [[db, db], [{ ...db, database_id: 'not-a-database' }], [{ ...db, database_name: '  ' }]])
      expect(check({ ...p, d1_databases: list }).issues.join()).toContain('CONTROL_DB');
    const [repo, objects] = p.durable_objects.bindings;
    for (const bindings of [[repo], [objects], [repo, repo, objects], [{ ...repo, script_name: 'elsewhere' }, objects]])
      expect(check({ ...p, durable_objects: { bindings } }).issues.join()).toContain('Durable Object');
  });

  it('refuses incomplete login, conflicting environments and implicit legacy fallback', () => {
    const p = profile();
    for (const [name, value] of Object.entries({
      PERMAHUB_ENV: 'sandbox',
      CONTROL_ENVIRONMENT: 'local',
      ALLOW_LEGACY_FALLBACK: 'true',
      WORKOS_CLIENT_ID: ' ',
      WORKOS_REDIRECT_URI: 'http://api.invalid/api/auth/callback',
      AUTH_WEB_ORIGIN: 'https://web.invalid/path',
    }))
      expect(check({ ...p, vars: { ...p.vars, [name]: value } }).issues.length).toBeGreaterThan(0);
    expect(check({ ...p, secrets: { required: [] } }).issues.join()).toContain('WORKOS_API_KEY');
  });

  it('rejects plain variables and secret declarations that shadow runtime bindings', () => {
    for (const key of ['CONTROL_DB', 'OBJECTS', 'STORAGE_RENEWAL', 'BUILD_PIPELINE', 'AKASH_OBSERVATION_ADAPTER']) {
      const p = profile();
      p.vars[key] = 'fixture';
      expect(check(p).issues.join()).toContain('shadows');
      delete p.vars[key];
      p.secrets.required.push(key);
      expect(check(p).issues.join()).toContain('shadows');
    }
  });

  it('never includes plaintext credential or endpoint values in a result', () => {
    const p = profile();
    Object.assign(p.vars, {
      WORKOS_API_KEY: 'sentinel',
      RENEWAL_PUBLISHER_TOKEN: 'sentinel',
      RENEWAL_PUBLISHER_URL: 'https://sentinel@private.invalid',
    });
    const result = check(p);
    expect(result.issues.join()).toContain('credentials');
    expect(JSON.stringify(result)).not.toContain('sentinel');
    expect(JSON.stringify(result)).not.toContain('private.invalid');
  });

  it('requires the renewal secret declaration and keeps Devnet mutation out of production', () => {
    const p = profile();
    p.vars.IRYS_DEVNET_GATEWAY = 'https://native.invalid';
    expect(check(p).issues).toEqual([]);
    p.vars.RENEWAL_PUBLISHER_URL = 'https://publisher.invalid';
    expect(check(p).issues.join()).toContain('RENEWAL_PUBLISHER_TOKEN');
    p.secrets.required.push('RENEWAL_PUBLISHER_TOKEN');
    expect(check(p).issues.join()).toContain('Devnet renewal');
    expect(check(p).providers.ports.renewal.status).toBe('CONFIGURED_UNVERIFIED');
    p.vars.ENABLE_V2_IRYS_WRITE = 'true';
    expect(check(p).issues.join()).toContain('Devnet writes');
  });
});

it('rejects invalid or duplicate Git read limiter bindings', () => {
  const limiter = profile().ratelimits[0]!;
  for (const ratelimits of [[limiter, limiter], [{ ...limiter, namespace_id: '' }], [{ ...limiter, simple: {limit:0,period:60} }], [{ ...limiter, simple: {limit:1,period:20} }]]) {
    expect(check({...profile(),ratelimits}).issues.join()).toContain('GIT_READ_LIMITER');
  }
});
