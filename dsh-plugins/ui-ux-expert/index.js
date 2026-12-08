import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const name = 'ui-ux-expert';
export const inject = ['skills'];

/** Register the on-demand playbook for all presets that expose DSH skills. */
export function apply(ctx) {
  const directory = new URL('./skills/ui-ux-expert/', import.meta.url);
  const instructionFile = new URL('SKILL.md', directory);
  const content = readFileSync(instructionFile, 'utf8');

  ctx.effect(() => ctx.skills.register({
    name: 'ui-ux-expert',
    description: 'Review, design, or implement a user interface: user flows, visual hierarchy, responsive layouts, design tokens, UX writing, and WCAG 2.2 AA checks. Use for a UI/UX audit, accessibility review, design specification, or frontend improvement; loading this skill alone does not authorize edits.',
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'bundled',
    path: fileURLToPath(instructionFile),
    resourceBase: { kind: 'directory', path: fileURLToPath(directory) },
    content,
  }), 'ui-ux-expert.skill');
}
