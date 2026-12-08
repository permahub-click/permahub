import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import * as expert from '../index.js';

assert.ok(process.env.DSH_INSTALL_DIR, 'Run these tests from a DSH shell with DSH_INSTALL_DIR set.');
const runtime = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'));
const load = name => import(pathToFileURL(runtime.resolve(name)).href);
const { Context } = await load('@deepseek-ai/cordis');
const { SkillRegistry, renderSkillContent } = await load('@deepseek-ai/dsh-skill');
const { createScope } = await load('@deepseek-ai/dsh-scope');
const { SystemPrompt, renderPrompt } = await load('@deepseek-ai/dsh-system-prompt');
const persona = await load('@deepseek-ai/dsh-persona');
const yaml = runtime('js-yaml');
const root = fileURLToPath(new URL('../', import.meta.url));
const expression = new yaml.Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  construct: value => ({ __jsExpr: value }),
});
const patches = yaml.load(await readFile(join(root, 'cordis.patch.yml'), 'utf8'), {
  schema: yaml.DEFAULT_SCHEMA.extend([expression]),
});
const preset = patches[0].insert.find(row => row.id === 'preset-ui-ux-expert').config;

async function withSkills(t) {
  const ctx = new Context();
  const registry = await ctx.plugin(SkillRegistry);
  t.after(async () => { await registry.dispose(); });
  return ctx;
}

test('the real registry loads the skill and resolves its packaged references', async t => {
  const ctx = await withSkills(t);
  const plugin = await ctx.plugin(expert);
  t.after(async () => { await plugin.dispose(); });

  const catalog = await ctx.skills.snapshot();
  assert.equal(catalog.complete, true);
  assert.equal(catalog.skills.filter(skill => skill.name === 'ui-ux-expert').length, 1);
  const skill = await ctx.skills.get('ui-ux-expert');
  assert.ok(skill);
  assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true });
  assert.equal(skill.content, await readFile(skill.path, 'utf8'));
  assert.equal(skill.resourceBase.kind, 'directory');
  for (const match of skill.content.matchAll(/`(references\/[^`]+\.md)`/g)) {
    assert.ok((await stat(join(skill.resourceBase.path, match[1]))).isFile());
  }
  assert.match(renderSkillContent(skill), /<skill_content name="ui-ux-expert">/);
  assert.match(renderSkillContent(skill), /Base directory for this skill:/);
});

test('unload removes the skill and re-enable restores it without duplicate entries', async t => {
  const ctx = await withSkills(t);
  const first = await ctx.plugin(expert);
  assert.ok(await ctx.skills.get('ui-ux-expert'));
  await first.dispose();
  assert.equal(await ctx.skills.get('ui-ux-expert'), undefined);
  assert.equal((await ctx.skills.list()).length, 0);

  const second = await ctx.plugin(expert);
  t.after(async () => { await second.dispose(); });
  assert.equal((await ctx.skills.list()).filter(skill => skill.name === 'ui-ux-expert').length, 1);
});

test('the preset persona is scoped and preserves other prompt contributions', async t => {
  const ctx = new Context();
  const prompt = await ctx.plugin(SystemPrompt, { personaPrefix: 'Original persona.' });
  t.after(async () => { await prompt.dispose(); });
  const key = {};
  const scope = createScope(ctx, key);
  t.after(async () => { await scope.dispose(); });
  const personaRow = preset.plugins.find(row => row.id === 'persona');
  await scope.ctx.plugin(persona, personaRow.config);
  ctx.systemPrompt.variable('model', () => 'test-model');
  ctx.systemPrompt.section({ name: 'test:tool-guidance', order: 100, text: 'Keep tool guidance.' });
  ctx.systemPrompt.context({ name: 'test:runtime', order: 100, text: 'Keep runtime context.' });

  const global = renderPrompt(await ctx.systemPrompt.assemble());
  assert.match(global, /Original persona\./);
  assert.doesNotMatch(global, /You are UI\/UX Expert/);
  const assembly = await ctx.systemPrompt.assemble({ scope: key });
  const scoped = renderPrompt(assembly);
  assert.match(scoped, /You are UI\/UX Expert/);
  assert.match(scoped, /powered by test-model/);
  assert.match(scoped, /Keep tool guidance\./);
  assert.doesNotMatch(scoped, /Original persona\./);
  assert.ok(assembly.contexts.some(context => context.text === 'Keep runtime context.'));
});

test('the bundle uses resolvable runtime capabilities and valid display resources', async () => {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@local/dsh-ui-ux-expert');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(manifest.scripts.install, undefined);
  assert.equal(manifest.scripts.postinstall, undefined);
  assert.equal(Object.keys(manifest.dependencies ?? {}).length, 0);
  assert.equal(preset.id, 'ui-ux-expert');
  assert.equal(preset.name, 'UI/UX Expert');
  const allIds = new Set();
  function visit(rows) {
    for (const row of rows) {
      assert.ok(!allIds.has(row.id), `Duplicate row id: ${row.id}`);
      allIds.add(row.id);
      if (row.name === 'cordis:group') visit(row.config);
      else if (row.name === manifest.name) assert.equal(row.id, 'ui-ux-expert-skills');
      else runtime.resolve(row.name);
    }
  }
  visit(patches[0].insert);
  visit(preset.plugins);
  for (const language of ['en', 'vi']) {
    const locale = JSON.parse(await readFile(join(root, 'locale', `${language}.json`), 'utf8'));
    assert.ok(locale.meta.title && locale.meta.description);
    assert.match(locale.meta.description, /UI\/UX Expert/);
    assert.match(locale.meta.description, /ui-ux-expert/);
    assert.equal(locale.meta.detail, undefined);
  }
  const iconPath = join(root, manifest.exports['./icon']);
  assert.ok((await stat(iconPath)).size < 256 * 1024);
  const icon = await readFile(iconPath, 'utf8');
  assert.match(icon, /<svg[^>]+viewBox="0 0 36 36"/);
  assert.doesNotMatch(icon, /<script|<style|<image|<foreignObject|<text|\bon\w+=|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);
  assert.equal(dirname(fileURLToPath(new URL('../index.js', import.meta.url))), root.replace(/\/$/, ''));
});
