import { build } from 'esbuild';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { outputFiles } = await build({
  stdin: { contents: 'export * from "./src/modules/habits/records"', resolveDir: new URL('..', import.meta.url).pathname },
  bundle: true, write: false, format: 'esm',
});
const { readDays, rewriteDay } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const ds = '2024-02-29';
const mode = { kind: 'measure', unit: 'pages' };

test('equivalent duplicates count once; differing records and active/skip pairs are reported', () => {
  const a = readDays(`- [x] ${ds} 1.125\n* [X] ${ds} 1.125 pages\n`, mode);
  assert.equal(a.get(ds).value, 1.125);
  for (const other of [`- [x] ${ds} 2`, `- [ ] ${ds}`]) {
    assert.equal(readDays(`- [x] ${ds} 1.125\n${other}\n`, mode).get(ds).conflict, true);
  }
});

test('a write preserves unrelated Markdown byte-for-byte, including examples and CRLF', () => {
  const text = `---\r\nnotes: |\r\n  - [x] ${ds} 9\r\n---\r\n# Diary\r\n~~~md\r\n- [x] ${ds} 5\r\n~~~\r\n- [x] ${ds} 1.125 pages <!-- keep -->\r\n- [x] ${ds} 1.125\r\nNot a task\r\n`;
  assert.equal(rewriteDay(text, ds, 1.125, 2.34789, mode), text.replace(`1.125 pages`, `2.34789`).replace(`- [x] ${ds} 1.125\r\n`, ''));
});

test('a stale edit is rejected, an already applied operation is idempotent', () => {
  const text = `- [x] ${ds} 2\n`;
  assert.throws(() => rewriteDay(text, ds, 1, 3, mode), /conflict/i);
  assert.equal(rewriteDay(text, ds, 1, 2, mode), text);
  assert.throws(() => rewriteDay(text + `- [ ] ${ds}\n`, ds, 2, 2, mode), /conflict/i);
});

test('validates dates, rejects invalid quantities, and parses legacy time in the declared unit', () => {
  assert.equal(readDays('- [x] 2023-02-29 1\n', mode).size, 0);
  for (const value of [-1, NaN, Infinity]) assert.throws(() => rewriteDay('', ds, null, value, mode));
  assert.equal(readDays(`- [x] ${ds} 45 minutes`, { kind: 'measure', unit: 'minutes' }).get(ds).value, 45);
  assert.equal(readDays(`- [x] ${ds} 1h30m`, { kind: 'measure', unit: 'hours' }).get(ds).value, 1.5);
});

test('a stale checkmark cannot clear a newer hand-edited payload', () => {
  const check = { kind: 'check' };
  const before = `- [x] ${ds} Old item\n`;
  const after = before.replace('Old item', 'New item');
  assert.throws(() => rewriteDay(after, ds, true, null, check, readDays(before, check).get(ds).signature), /conflict/i);
});

test('Obsidian comments and fenced examples are not habit data', () => {
  const text = `%%\n- [x] ${ds} 5\n%%\n~~~txt\n- [x] ${ds} 5\n~~~\n`;
  assert.equal(readDays(text, mode).size, 0);
  assert.ok(rewriteDay(text, ds, null, 1, mode).endsWith(text));
});

test('check and item completion remain separate from a legacy unchecked day', () => {
  const text = `# Workout\n- [ ] ${ds}\n`;
  const items = { kind: 'items' };
  const result = rewriteDay(text, ds, null, ['Squat 10', 'Plank'], items);
  assert.deepEqual(readDays(result, items).get(ds).value, ['Squat 10', 'Plank']);
  assert.equal(readDays(result, { kind: 'check' }).get(ds).value, true);
  assert.equal(rewriteDay(result, ds, ['Squat 10', 'Plank'], null, items), '# Workout\n');
});
