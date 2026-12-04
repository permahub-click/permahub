import { expect, test } from 'bun:test';
import { displayLogPage } from './log-viewer';
test('bounds log output and redacts common secret forms across chunks', () => {
  const page = {state:'available',chunks:[{text:'Authorization: Bearer abcsecret\nTOKEN='},{text:'topsecret\n-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----\nhello'}],next_cursor:'next',truncated:true};
  const shown = displayLogPage(page);
  expect(shown.text).not.toContain('abcsecret');
  expect(shown.text).not.toContain('topsecret');
  expect(shown.text).not.toContain('BEGIN PRIVATE');
  expect(shown.text).toContain('hello');
  expect(shown.nextCursor).toBe('next');
  expect(displayLogPage({ ...page,chunks:[{text:'a'.repeat(100000)}] }).text.length).toBeLessThanOrEqual(64000);
});
