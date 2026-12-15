import { integer, label, opaqueId } from '@permahub/shared/contracts/v2';
import { errorText } from './ui';
import { record, V2Error, type Row, type V2Client } from './v2-api';
import { workspaceCommand, type WorkspaceScope } from './workspace';

type Source = { remote: string; commit: string; branch: string };
type Spec = {
  cpu_millis: number;
  memory_mib: number;
  ephemeral_disk_mib: number;
  replicas: number;
  port: number;
  platform: 'linux/amd64' | 'linux/arm64';
};
type PreviewAttempt = { payload: Row; accepted?: { workload: string; operation?: string } };
const imagePattern =
  /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?\/[a-z0-9]+(?:[._/-][a-z0-9]+)*@sha256:[0-9a-f]{64}$/;

function exactSpec(value: unknown, expected: Spec): boolean {
  return (
    record(value) &&
    Object.keys(value).length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, field]) => value[key] === field)
  );
}

function changed(error: unknown): boolean {
  return error instanceof V2Error && ['CONFLICT', 'VERSION_CONFLICT'].includes(error.code);
}

async function findMatching(
  scope: WorkspaceScope,
  query: string,
  filters: Row,
  matches: (row: Row) => boolean,
): Promise<Row | undefined> {
  let cursor: string | null = null;
  for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
    const page = await scope.client.query(
      query,
      { ...filters, limit: 100, ...(cursor ? { cursor } : {}) },
      scope.signal,
    );
    const row = page.items.find(matches);
    if (row) return row;
    cursor = page.next_cursor;
    if (!cursor) return undefined;
  }
  throw new Error('Too many existing records to check for a duplicate. Review the service history before retrying.');
}

async function serviceVersion(scope: WorkspaceScope, project: string, id: string): Promise<number> {
  const service = await scope.client.query(
    'services',
    { project_id: project, resource_id: id, limit: 1 },
    scope.signal,
  );
  const row = service.items[0];
  if (service.items.length !== 1 || row?.id !== id || row.project_id !== project)
    throw new Error('The selected service is not available in this Fullstack project.');
  return integer(row.version);
}

export function setupBucketFullstack(
  root: HTMLElement,
  context: () => WorkspaceScope | null,
  selected: () => Source | null,
): void {
  const form = root.querySelector<HTMLFormElement>('[data-bucket-fullstack]');
  const result = root.querySelector<HTMLElement>('[data-bucket-fullstack-result]');
  if (!form || !result) return;
  const attempts = new WeakMap<V2Client, Map<string, PreviewAttempt>>();
  let pending = false;

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (pending) return;
    const scope = context();
    const source = selected();
    const project = scope?.project;
    const feedback = (message: string, error = false) => {
      result.textContent = message;
      result.dataset.error = String(error);
    };
    if (!source || !scope || project?.kind !== 'fullstack') {
      feedback('Select a Bucket commit and an authorized Fullstack project first.', true);
      return;
    }
    const fields = new FormData(form);
    const value = (name: string) => String(fields.get(name) ?? '').trim();
    const sameIntent = () => {
      const recent = context(),
        chosen = selected();
      return (
        !scope.signal.aborted &&
        recent?.client === scope.client &&
        recent.generation === scope.generation &&
        recent.workspace.id === scope.workspace.id &&
        recent.project?.id === project.id &&
        chosen?.remote === source.remote &&
        chosen.commit === source.commit &&
        chosen.branch === source.branch &&
        form.elements.namedItem('target') instanceof HTMLSelectElement &&
        (form.elements.namedItem('target') as HTMLSelectElement).value === fields.get('target')
      );
    };
    const assertCurrent = () => {
      if (!sameIntent()) throw new DOMException('Fullstack source or workspace changed.', 'AbortError');
    };
    pending = true;
    form.setAttribute('aria-busy', 'true');
    feedback('Checking the pinned image and authorized service…');

    void (async () => {
      let release: string | undefined;
      try {
        const projectId = opaqueId(project.id),
          serviceId = opaqueId(value('target')),
          title = label(value('label')),
          image = value('image');
        if (image.length > 512 || !imagePattern.test(image))
          throw new Error(
            'Enter an existing registry image pinned as registry/repository@sha256:<64 lowercase hex digits>.',
          );
        const positive = (input: string, max = Number.MAX_SAFE_INTEGER) => {
          const raw = value(input);
          const parsed = integer(Number(raw), input);
          if (!/^\d+$/.test(raw) || parsed < 1 || parsed > max)
            throw new Error(`Enter a valid positive value for ${input}.`);
          return parsed;
        };
        const platform = value('platform');
        if (platform !== 'linux/amd64' && platform !== 'linux/arm64')
          throw new Error('Choose the platform that was used to build the image.');
        const spec: Spec = {
          cpu_millis: positive('cpu_millis'),
          memory_mib: positive('memory_mib'),
          ephemeral_disk_mib: positive('ephemeral_disk_mib'),
          replicas: positive('replicas'),
          port: positive('port', 65535),
          platform,
        };
        const shouldPreview = fields.has('request_preview');
        const expires = shouldPreview ? Date.parse(`${value('expires_at')}Z`) / 1000 : null;
        if (expires !== null && (!Number.isSafeInteger(expires) || expires <= Date.now() / 1000))
          throw new Error('Choose a future UTC expiry for the Sandbox Preview.');
        const expected = await serviceVersion(scope, projectId, serviceId);
        const filters = { project_id: projectId, resource_id: serviceId };
        const locateRelease = () =>
          findMatching(
            scope,
            'services/releases',
            filters,
            (row) => row.service_id === serviceId && row.label === title,
          );
        const useRelease = (row: Row): string => {
          const parsed: unknown = typeof row.spec_json === 'string' ? JSON.parse(row.spec_json) : row.spec;
          if (row.image !== image || !exactSpec(parsed, spec))
            throw new Error(
              'This release label already refers to a different image or runtime configuration. Choose a new label.',
            );
          return opaqueId(row.id);
        };
        const existing = await locateRelease();
        assertCurrent();
        if (existing) release = useRelease(existing);
        else {
          try {
            const saved = await workspaceCommand(
              `/api/v2/services/${serviceId}/releases`,
              'services.releases.create',
              { expected_version: expected, label: title, image, spec },
              scope.client,
            );
            release = opaqueId(saved.resource_id);
          } catch (error) {
            assertCurrent();
            const saved = await locateRelease();
            if (!saved) throw error;
            release = useRelease(saved);
          }
        }
        assertCurrent();
        const registered = `Release ${release} saved. Image provenance is not established by registering metadata.`;
        if (expires === null) {
          feedback(registered);
          window.dispatchEvent(new Event('permahub:resources-changed'));
          return;
        }
        feedback(`${registered} Checking Sandbox Preview admission…`);
        const releaseId = release;
        const previews = attempts.get(scope.client) ?? new Map<string, PreviewAttempt>();
        attempts.set(scope.client, previews);
        const fingerprint = JSON.stringify([projectId, serviceId, releaseId, expires]);
        let attempt = previews.get(fingerprint);
        if (!attempt?.accepted) {
          const existingPreview = await findMatching(
            scope,
            'workloads',
            { project_id: projectId },
            (row) =>
              row.service_id === serviceId &&
              row.desired_release_id === releaseId &&
              row.desired_state === 'running' &&
              row.network === 'akash-sandbox' &&
              row.expires_at === expires,
          );
          assertCurrent();
          if (existingPreview) {
            feedback(
              `Release ${releaseId} saved. Preview ${opaqueId(existingPreview.id)} already requested. Check Deployments for provider readiness.`,
            );
            return;
          }
          if (!attempt) {
            const latestVersion = await serviceVersion(scope, projectId, serviceId);
            assertCurrent();
            attempt = {
              payload: {
                expected_version: latestVersion,
                release_id: releaseId,
                network: 'akash-sandbox',
                expires_at: expires,
              },
            };
            previews.set(fingerprint, attempt);
          }
          try {
            const preview = await workspaceCommand(
              `/api/v2/services/${serviceId}/preview`,
              'services.preview',
              attempt.payload,
              scope.client,
            );
            attempt.accepted = { workload: opaqueId(preview.resource_id), operation: opaqueId(preview.operation_id) };
          } catch (error) {
            if (
              changed(error) ||
              (error instanceof V2Error &&
                ['POLICY_UNCONFIGURED', 'DEPENDENCY_UNAVAILABLE'].includes(error.code) &&
                [403, 503].includes(error.httpStatus) &&
                !error.operationId)
            )
              previews.delete(fingerprint);
            throw error;
          }
        }
        assertCurrent();
        feedback(
          `Release ${releaseId} saved. Sandbox Preview ${attempt.accepted.workload} requested · Operation ${attempt.accepted.operation}. Provider readiness is not yet verified.`,
        );
        window.dispatchEvent(new Event('permahub:resources-changed'));
      } catch (error) {
        if (!sameIntent()) return;
        const detail = errorText(error);
        feedback(release ? `Release ${release} saved. Preview not confirmed: ${detail}` : detail, true);
        if (release) window.dispatchEvent(new Event('permahub:resources-changed'));
      } finally {
        pending = false;
        form.removeAttribute('aria-busy');
      }
    })();
  });
}
