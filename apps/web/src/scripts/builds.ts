import { integer, opaqueId } from '@permahub/shared/contracts/v2';
import { getWorkspaceScope, refreshWorkspaceProjects, workspaceCommand } from './workspace';
import { record, V2Error, type Row } from './v2-api';
import { displayLogPage } from './log-viewer';
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
};
const reason = (error: unknown) =>
  error instanceof V2Error
    ? `${error.code}: ${error.message} · Request ${error.requestId}`
    : error instanceof Error
      ? error.message
      : String(error);
for (const root of document.querySelectorAll<HTMLElement>('[data-build-workflow]')) {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  let read = new AbortController(),
    turn = 0,
    pending = false;
  const scope = () => {
    const current = getWorkspaceScope();
    return current?.project?.kind === root.dataset.buildWorkflow ? current : null;
  };
  const feedback = find('[data-build-feedback]');
  function buttons(): void {
    root.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      button.disabled = pending || !scope();
    });
  }
  async function refresh(): Promise<void> {
    read.abort();
    read = new AbortController();
    const revision = ++turn,
      context = scope();
    const target = find('[data-build-records]');
    target.replaceChildren();
    find('[data-build-logs]').hidden = true;
    feedback.textContent = '';
    find('[data-build-context]').textContent = context
      ? `${context.workspace.name} / ${context.project!.slug} · project v${context.project!.version}`
      : 'Select an authorized matching project to manage source snapshots and builds.';
    buttons();
    if (!context) return;
    const results = await Promise.allSettled(
      ['sources', 'build-configs', 'builds'].map(async (kind) => ({
        kind,
        page: await context.client.query(kind, { project_id: context.project!.id, limit: 50 }, read.signal),
      })),
    );
    if (revision !== turn || context.generation !== getWorkspaceScope()?.generation) return;
    results.forEach((result, index) => {
      const section = el('section', '', 'section-block');
      section.append(el('h3', ['Source snapshots', 'Build configurations', 'Build history'][index]!));
      if (result.status === 'rejected') section.append(el('p', `History unavailable: ${reason(result.reason)}`));
      else {
        const { page, kind } = result.value;
        section.append(el('p', `Observed ${new Date(page.observed_at * 1000).toLocaleString()}`, 'muted'));
        const append = (items: Row[]) => {
          for (const item of items) {
            const details = el('details', '', 'record-row');
            details.append(
              el('summary', `${String(item.id)} · ${String(item.state ?? 'metadata recorded')}`),
              el('pre', JSON.stringify(item, null, 2)),
            );
            if (kind === 'builds') {
              const choose = el('button', 'Select this build', 'button quiet');
              choose.type = 'button';
              choose.addEventListener('click', () => {
                root.querySelectorAll<HTMLInputElement>('[name=build_id]').forEach((input) => {
                  input.value = String(item.id);
                });
                const version = root.querySelector<HTMLInputElement>(
                  '[data-build-command=cancel] [name=expected_version]',
                );
                if (version) version.value = String(item.version);
                feedback.textContent = 'Build selected for logs or cancellation.';
              });
              details.append(choose);
            }
            if (kind === 'sources' || kind === 'build-configs') {
              const choose = el(
                'button',
                kind === 'sources' ? 'Use this source' : 'Use this configuration',
                'button quiet',
              );
              choose.type = 'button';
              choose.addEventListener('click', () => {
                const field = find<HTMLInputElement>(
                  kind === 'sources' ? '[name=source_snapshot_id]' : '[name=config_id]',
                );
                field.value = String(item.id);
                feedback.textContent = 'Build input selected.';
              });
              details.append(choose);
            }
            section.append(details);
          }
        };
        append(page.items);
        if (!page.items.length) section.append(el('p', 'No records returned.'));
        if (page.next_cursor) {
          const more = el('button', 'Load more records', 'button quiet');
          let cursor = page.next_cursor;
          more.addEventListener('click', async () => {
            more.disabled = true;
            try {
              const next = await context.client.query(
                kind,
                { project_id: context.project!.id, limit: 50, cursor },
                read.signal,
              );
              if (revision !== turn) return;
              more.remove();
              append(next.items);
              if (next.next_cursor) {
                cursor = next.next_cursor;
                section.append(more);
              }
            } catch (error) {
              if (!read.signal.aborted) feedback.textContent = reason(error);
            } finally {
              more.disabled = false;
            }
          });
          section.append(more);
        }
      }
      target.append(section);
    });
  }
  root.querySelectorAll<HTMLFormElement>('[data-build-command]').forEach((form) =>
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (pending) return;
      const context = scope();
      if (!context) return;
      const values = new FormData(form),
        command = form.dataset.buildCommand;
      const value = (name: string) => String(values.get(name) ?? '');
      void (async () => {
        pending = true;
        buttons();
        feedback.textContent = 'Signing locally…';
        feedback.dataset.error = 'false';
        try {
          if (command === 'logs') {
            const logs = find('[data-build-logs]');
            logs.hidden = false;
            logs.textContent = '';
            let cursor: string | null = null;
            let rawText = '';
            const seen = new Set<string>();
            do {
              const result = await context.client.request(
                `/api/v2/builds/${opaqueId(value('build_id'))}/logs/query`,
                'builds.logs.query',
                { cursor },
                read.signal,
              );
              if (context.generation !== getWorkspaceScope()?.generation) return;
              if (!record(result) || !Array.isArray(result.chunks)) throw new Error('Unsupported log page');
              // Keep a bounded prefix and redact the accumulated text so secrets
              // split at page boundaries are never rendered as separate fragments.
              rawText = (
                rawText +
                result.chunks
                  .map((chunk) => {
                    if (!record(chunk) || typeof chunk.text !== 'string') throw new Error('Unsupported log chunk');
                    return chunk.text;
                  })
                  .join('')
              ).slice(0, 64000);
              const page = displayLogPage({ ...result, chunks: [{ text: rawText }] });
              logs.textContent = page.text;
              cursor = page.nextCursor;
              if (cursor && seen.has(cursor)) throw new Error('Repeated log cursor; refresh logs.');
              if (cursor) seen.add(cursor);
            } while (cursor && seen.size < 10 && rawText.length < 64000 && !read.signal.aborted);
            feedback.textContent = cursor
              ? 'Log page limit reached. Display retains the latest bounded output.'
              : 'Authorized build logs loaded with common secrets redacted. Review before sharing. Runtime log transport is unavailable.';
            return;
          }
          let path: string,
            action: string,
            payload: Row = { expected_version: context.project!.version, project_id: context.project!.id };
          if (command === 'source') {
            path = '/api/v2/sources';
            action = 'sources.create';
            payload = {
              ...payload,
              archive_ref: opaqueId(value('archive_ref')),
              content_sha256: value('content_sha256'),
              entries_sha256: value('entries_sha256'),
              archive_bytes: integer(Number(value('archive_bytes'))),
              expanded_bytes: integer(Number(value('expanded_bytes'))),
              commit_sha: value('commit_sha') || null,
            };
          } else if (command === 'config') {
            const config: unknown = JSON.parse(value('config'));
            if (!record(config)) throw new Error('Enter a build configuration object.');
            path = '/api/v2/build-configs';
            action = 'builds.configs.create';
            payload = {
              ...payload,
              config,
              recipe_version: value('recipe_version'),
              recipe_sha256: value('recipe_sha256'),
              builder_image_sha256: value('builder_image_sha256'),
            };
          } else if (command === 'build') {
            const deadline = Math.floor(new Date(`${value('deadline_at')}Z`).getTime() / 1000);
            if (!Number.isSafeInteger(deadline) || deadline <= Date.now() / 1000)
              throw new Error('Choose a future UTC build deadline.');
            path = '/api/v2/builds';
            action = 'builds.create';
            payload = {
              ...payload,
              source_snapshot_id: opaqueId(value('source_snapshot_id')),
              config_id: opaqueId(value('config_id')),
              deadline_at: new Date(deadline * 1000).toISOString(),
            };
          } else if (command === 'cancel') {
            path = `/api/v2/builds/${opaqueId(value('build_id'))}/cancel`;
            action = 'builds.cancel';
            payload = { expected_version: integer(Number(value('expected_version'))) };
          } else throw new Error('Unsupported build action');
          const result = await workspaceCommand(path, action, payload, context.client);
          if (context.generation !== getWorkspaceScope()?.generation) return;
          const text = `${result.status === 'accepted' ? 'Request durably accepted' : 'Metadata recorded'} · Operation ${result.operation_id} · Resource ${result.resource_id} · v${result.resource_version}. This does not assert execution, readiness, cancellation completion or deployment.`;
          if (command !== 'cancel') await refreshWorkspaceProjects();
          else await refresh();
          feedback.textContent = text;
        } catch (error) {
          if (context.generation === getWorkspaceScope()?.generation) {
            feedback.textContent = reason(error);
            feedback.dataset.error = 'true';
          }
        } finally {
          pending = false;
          buttons();
        }
      })();
    }),
  );
  find('[data-build-refresh]').addEventListener('click', () => void refresh());
  window.addEventListener('permahub:workspace', () => void refresh());
  buttons();
}
