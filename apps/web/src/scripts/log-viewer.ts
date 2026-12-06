import { record } from './v2-api';
// Rendering bound, not an entitlement. Backend independently bounds each signed log page.
const MAX_DISPLAY = 64000;
export function displayLogPage(value: unknown): { text: string; nextCursor: string | null } {
  if (!record(value) || !Array.isArray(value.chunks)) throw new Error('Unsupported log page');
  const raw = value.chunks.map(chunk => {
    if (!record(chunk) || typeof chunk.text !== 'string') throw new Error('Unsupported log chunk');
    return chunk.text;
  }).join('');
  // Join before redaction so secrets split across transport chunks stay covered.
  const text = raw
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, '$1[REDACTED]')
    .replace(/((?:password|passwd|secret|token|api[_-]?key|private[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]');
  return { text: `${value.state}${value.truncated || raw.length > MAX_DISPLAY ? ' · truncated' : ''}${value.gapped ? ' · gaps' : ''}\n${text}`.slice(0, MAX_DISPLAY), nextCursor: typeof value.next_cursor === 'string' ? value.next_cursor : null };
}
