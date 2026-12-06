import type { Row } from './v2-api';
type Snapshot = { items: Row[]; steps?: Row[] };
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'expired']);
export async function pollOperation(
  query: () => Promise<Snapshot>,
  render: (snapshot: Snapshot) => void,
  signal: AbortSignal,
  wait = () => new Promise<void>(resolve => {
    const timer = setTimeout(done, 2000);
    function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
    signal.addEventListener('abort', done, { once: true });
  }),
): Promise<void> {
  while (!signal.aborted) {
    const snapshot = await query();
    if (signal.aborted) return;
    render(snapshot);
    if (!snapshot.items.length || snapshot.items.every(row => terminal.has(String(row.status)))) return;
    await wait();
  }
}
