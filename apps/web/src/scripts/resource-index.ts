import { V2Error, type Row } from './v2-api';

export interface ResourceScope<K extends string> {
  kind: K;
  project: Row;
  rows: Row[];
  pending: boolean;
  failure?: string;
}

/** A project snapshot is replaced only after every page is valid. An explicit
 * denial or removal invalidates the old snapshot even within the same client. */
export async function refreshScope<K extends string>(
  scope: ResourceScope<K>,
  read: () => Promise<Row[]>,
  signal: AbortSignal,
  describe: (error: unknown) => string,
): Promise<void> {
  if (signal.aborted) return;
  scope.pending = true;
  try {
    const rows = await read();
    if (signal.aborted) return;
    if (
      !rows.every(
        (row) =>
          typeof row.id === 'string' &&
          row.id.length > 0 &&
          typeof row.name === 'string' &&
          Number.isSafeInteger(row.version) &&
          (row.project_id === undefined || row.project_id === scope.project.id),
      )
    )
      throw new Error('Unsupported resource metadata.');
    scope.rows = rows;
    scope.failure = undefined;
  } catch (error) {
    if (signal.aborted) return;
    if (
      error instanceof V2Error &&
      ([401, 403, 404, 410].includes(error.httpStatus) ||
        ['UNAUTHORIZED', 'FORBIDDEN', 'RESOURCE_NOT_FOUND'].includes(error.code))
    )
      scope.rows = [];
    scope.failure = describe(error) || 'Query unavailable.';
  } finally {
    scope.pending = false;
  }
}
