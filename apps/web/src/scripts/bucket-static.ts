import { integer, label, opaqueId } from '@permahub/shared/contracts/v2';
import { getWorkspaceScope, workspaceCommand, type WorkspaceScope } from './workspace';
import { record, type Row } from './v2-api';
import { errorText } from './ui';
import type { BucketCommit } from './bucket-deploy';

interface Asset {
  path: string;
  locator: string;
  sha256: string;
  size: number;
}
export function siteAssets(raw: unknown): Asset[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 128) throw new Error('Supply 1–128 compiled files.');
  const seen = new Set<string>();
  const assets: Asset[] = [];
  for (const item of raw) {
    if (
      !record(item) ||
      Object.keys(item).length !== 4 ||
      typeof item.path !== 'string' ||
      !/^[^\x00-\x20\x7f\\?#%]{1,512}$/u.test(item.path) ||
      item.path.split('/').some((part) => !part || part.startsWith('.')) ||
      typeof item.locator !== 'string' ||
      !/^(?:chunks_)?[A-Za-z0-9_-]{43,44}$/.test(item.locator) ||
      typeof item.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(item.sha256) ||
      typeof item.size !== 'number' ||
      !Number.isSafeInteger(item.size) ||
      item.size < 0 ||
      seen.has(item.path)
    ) {
      throw new Error(
        'Each asset needs a unique relative public path, native Devnet object ID, SHA-256, and byte size.',
      );
    }
    seen.add(item.path);
    assets.push({ path: item.path, locator: item.locator, sha256: item.sha256, size: item.size });
  }
  if (!assets.some((asset) => asset.path === 'index.html'))
    throw new Error('The build must include index.html at its root.');
  return assets.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
const selectChannel = (raw: string) => {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(raw) ||
    raw.includes('..') ||
    raw.endsWith('.') ||
    raw.split('/').some((part) => !part || part.startsWith('.') || part.endsWith('.lock'))
  ) {
    throw new Error('Enter a valid Site channel.');
  }
  return raw;
};
function sameAssets(row: Row, contents: Asset[]): boolean {
  try {
    const values = typeof row.contents_json === 'string' ? JSON.parse(row.contents_json) : row.contents;
    return JSON.stringify(siteAssets(values)) === JSON.stringify(contents);
  } catch {
    return false;
  }
}

export function setupBucketStatic(
  root: HTMLElement,
  context: () => WorkspaceScope | null,
  selected: () => BucketCommit | null,
): void {
  const form = root.querySelector<HTMLFormElement>('[data-bucket-static]')!;
  const output = root.querySelector<HTMLElement>('[data-bucket-static-result]')!;
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const lock = [...form.elements].filter(
    (node): node is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement,
  );
  const importer = form.querySelector<HTMLButtonElement>('[data-bucket-import]')!;
  const outputDir = form.querySelector<HTMLInputElement>('[data-bucket-output]')!;
  const assetField = form.querySelector<HTMLTextAreaElement>('[name=assets]')!;
  let imported: { identity: string; value: string } | undefined;
  const sourceIdentity = (source: BucketCommit) => JSON.stringify([source.id, source.commit, source.branch]);
  let importing = false;
  let running = false;
  root.addEventListener('permahub:bucket-selection', () => {
    const item = selected();
    importer.disabled = !item || !context() || importing || running;
    if (imported && (!item || sourceIdentity(item) !== imported.identity)) {
      if (assetField.value === imported.value) assetField.value = '';
      imported = undefined;
    }
  });
  importer.addEventListener('click', () => {
    const source = selected();
    const scope = context();
    if (!source || !scope || running || importing) return;
    const directory = outputDir.value.trim();
    if (!directory || directory === '.') {
      output.textContent = 'Enter the committed build output directory, for example dist.';
      return;
    }
    importing = true;
    importer.disabled = true;
    output.textContent = 'Reading the pinned commit’s compiled assets…';
    void scope.client
      .request(
        `/api/v2/bucket/${opaqueId(source.id)}/git/read`,
        'bucket.git.read',
        {
          repo: source.repo,
          kind: 'static-assets',
          sha: source.commit,
          ref: 'refs/heads/' + source.branch,
          directory,
        },
        scope.signal,
      )
      .then((result) => {
        const now = selected();
        if (
          scope.signal.aborted ||
          context()?.generation !== scope.generation ||
          now?.commit !== source.commit ||
          now.id !== source.id ||
          outputDir.value.trim() !== directory
        )
          return;
        if (!record(result) || result.commit !== source.commit || result.directory !== directory)
          throw new Error('Asset response does not match the pinned commit and directory.');
        const assets = siteAssets(result.contents);
        assetField.value = JSON.stringify(assets, null, 2);
        imported = { identity: sourceIdentity(source), value: assetField.value };
        output.textContent = `${assets.length} compiled files imported. Review the list before publishing. No generation or release was created.`;
      })
      .catch((error) => {
        if (!scope.signal.aborted && context()?.generation === scope.generation) output.textContent = errorText(error);
      })
      .finally(() => {
        importing = false;
        importer.disabled = !selected() || !context() || running;
      });
  });
  let staged:
    | {
        fingerprint: string;
        client: WorkspaceScope['client'];
        generation: string;
        release: string;
        channelVersion: number;
      }
    | undefined;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const scope = context();
    const source = selected();
    if (running || importing || !scope?.project || !source) return;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? '');
    if (!data.has('confirm_public')) return;
    running = true;
    form.setAttribute('aria-busy', 'true');
    button.disabled = true;
    importer.disabled = true;
    lock.forEach((control) => {
      control.disabled = true;
    });
    void (async () => {
      let attempt: typeof staged;
      try {
        const projectId = scope.project!.id;
        const site = opaqueId(value('target'));
        const channel = selectChannel(value('channel').trim());
        const releaseLabel = label(value('label').trim());
        const contents = siteAssets(JSON.parse(value('assets')));
        const fingerprint = JSON.stringify([
          projectId,
          site,
          source.id,
          source.commit,
          channel,
          releaseLabel,
          contents,
        ]);
        const sameScope = () => {
          const now = getWorkspaceScope();
          const current = selected();
          if (
            scope.signal.aborted ||
            context()?.generation !== scope.generation ||
            now?.client !== scope.client ||
            !current ||
            current.id !== source.id ||
            current.commit !== source.commit
          ) {
            throw new Error(
              'Workspace or source selection changed. No further steps were sent. Inspect the Site history before resuming.',
            );
          }
        };
        const query = async (kind: string) => {
          const items: Row[] = [];
          const seen = new Set<string>();
          let cursor: string | null = null;
          do {
            sameScope();
            const page = await scope.client.query(
              kind,
              { project_id: projectId, resource_id: site, limit: 100, ...(cursor ? { cursor } : {}) },
              scope.signal,
            );
            items.push(...page.items);
            cursor = page.next_cursor;
            if (cursor && (seen.size >= 20 || seen.has(cursor)))
              throw new Error('Site history is incomplete; no further changes were sent.');
            if (cursor) seen.add(cursor);
          } while (cursor);
          sameScope();
          return items;
        };
        const write = async (path: string, action: string, payload: Row) => {
          sameScope();
          const result = await workspaceCommand(path, action, payload, scope.client);
          if (result.status !== 'succeeded')
            throw new Error(
              `Operation ${result.operation_id} is ${result.status}. Check Operations before continuing.`,
            );
          return result;
        };
        output.textContent = 'Checking destination and channel…';
        let siteRow = (await query('sites')).find((row) => row.id === site && row.project_id === projectId);
        if (!siteRow) throw new Error('Site not found in the selected project.');
        const oldChannel = (await query('sites/channels')).find((row) => row.branch === channel);
        const channelVersion = integer(oldChannel?.version ?? 0);
        if (staged?.fingerprint !== fingerprint || staged.client !== scope.client) {
          staged = { fingerprint, client: scope.client, generation: '', release: '', channelVersion };
        }
        const progress = staged;
        attempt = progress;
        const generationRows = await query('generations');
        const releaseRows = await query('sites/releases');
        const sameVersion = releaseRows.find((row) => row.label === releaseLabel);
        if (sameVersion) {
          const original = generationRows.find((row) => row.id === sameVersion.generation_id);
          if (!original || !sameAssets(original, contents))
            throw new Error(
              'This release label already exists with different or unavailable assets. Choose a new label.',
            );
          progress.release = opaqueId(sameVersion.id);
          progress.generation = opaqueId(sameVersion.generation_id);
        }
        if (oldChannel?.active_release_id && oldChannel.active_release_id === progress.release) {
          output.textContent = `Release ${progress.release} is already active on ${channel}. Check the assigned hostname separately.`;
          return;
        }
        if (channelVersion !== progress.channelVersion) {
          throw new Error(
            'Channel changed after this attempt started. Review Deployments and use the regular activation controls if you still want to replace it.',
          );
        }
        if (!progress.release) {
          let generation = generationRows.find((row) => row.id === progress.generation);
          generation ??= generationRows.find(
            (row) => ['preparing', 'verified'].includes(String(row.state)) && sameAssets(row, contents),
          );
          if (generation) progress.generation = opaqueId(generation.id);
          else {
            output.textContent = 'Registering Site asset generation…';
            const created = await write(`/api/v2/sites/${site}/generations`, 'sites.generations.create', {
              expected_version: integer(siteRow.version),
              network: 'irys-devnet',
              contents,
            });
            progress.generation = created.resource_id;
            generation = { id: created.resource_id, version: created.resource_version, state: 'preparing' };
          }
          if (generation.state !== 'verified') {
            output.textContent = `Verifying generation ${progress.generation}…`;
            await write(`/api/v2/generations/${opaqueId(progress.generation)}/verify`, 'generations.verify', {
              expected_version: integer(generation.version),
            });
            if (
              !(await query('generations')).some((row) => row.id === progress.generation && row.state === 'verified')
            ) {
              throw new Error('Generation verification is not confirmed. No release was activated.');
            }
          }
          siteRow = (await query('sites')).find((row) => row.id === site && row.project_id === projectId);
          if (!siteRow) throw new Error('Site no longer available.');
          output.textContent = `Creating release from verified generation ${progress.generation}…`;
          const released = await write(`/api/v2/sites/${site}/releases`, 'sites.releases.create', {
            expected_version: integer(siteRow.version),
            label: releaseLabel,
            generation_id: progress.generation,
          });
          progress.release = released.resource_id;
        }
        sameScope();
        output.textContent = `Release ${progress.release} created. Activating channel ${channel}…`;
        await write(`/api/v2/sites/${site}/activate`, 'sites.activate', {
          expected_version: progress.channelVersion,
          release_id: opaqueId(progress.release),
          branch: channel,
        });
        const active = (await query('sites/channels')).find(
          (row) => row.branch === channel && row.active_release_id === progress.release,
        );
        if (!active)
          throw new Error(
            'Activation returned a result but the current channel did not confirm this release. Check Deployments.',
          );
        output.textContent = `Release ${progress.release} is active on ${channel} for the selected assets. Check hosting and TLS separately.`;
        window.dispatchEvent(new CustomEvent('permahub:resources-changed'));
      } catch (error) {
        const prior = attempt?.generation ? ` Generation ${attempt.generation}.` : '';
        const released = attempt?.release ? ` Release ${attempt.release}.` : '';
        output.textContent = errorText(error) + prior + released;
      } finally {
        running = false;
        form.removeAttribute('aria-busy');
        lock.forEach((control) => {
          control.disabled = false;
        });
        button.disabled = !selected() || !context();
        importer.disabled = !selected() || !context();
      }
    })();
  });
}
