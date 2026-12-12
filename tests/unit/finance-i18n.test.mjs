import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { i18n, setLanguage } from './src/core/i18n';
      export * from './src/modules/finance/locale';
      export { paths, resolveBookPaths } from './src/modules/finance/domain/book';
      export { formatUnits } from './src/modules/finance/domain/market-prices';
    `,
    resolveDir: fileURLToPath(new URL('../..', import.meta.url)),
  },
  bundle: true, write: false, format: 'esm',
});
const { i18n, setLanguage, tf, decimalSeparator, dateFormat, formatUnits, paths, resolveBookPaths } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
);

test('finance registers both languages with the shared engine and defaults to Russian', async () => {
  assert.ok(i18n.hasResourceBundle('ru', 'finance'));
  assert.ok(i18n.hasResourceBundle('en', 'finance'));
  assert.equal(tf($ => $.dashboard.overview), 'Обзор');
  assert.equal(decimalSeparator(), ',');
  await setLanguage('en');
  assert.equal(tf($ => $.dashboard.overview), 'Overview');
  assert.equal(decimalSeparator(), '.');
});

test('transaction save uses grammatical count forms', async () => {
  for (const [language, expected] of Object.entries({
    ru: ['Сохранить 1 операцию', 'Сохранить 2 операции', 'Сохранить 5 операций', 'Сохранить 21 операцию'],
    en: ['Save 1 transaction', 'Save 2 transactions', 'Save 5 transactions', 'Save 21 transactions'],
  })) {
    await setLanguage(language);
    assert.deepEqual([1, 2, 5, 21].map(count => tf($ => $.entry.saveTransactions, { count })), expected);
  }
});

test('book validation translates the diagnostic, not paths or resolution states', async () => {
  const localeCases = [
    ['ru', 'Путь книги занят папкой.'],
    ['en', 'A folder occupies a book path.'],
  ];
  for (const [language, reason] of localeCases) {
    await setLanguage(language);
    assert.deepEqual(resolveBookPaths(() => 'folder'), { kind: 'conflict', reason });
    assert.equal(resolveBookPaths(path => paths.includes(path) ? 'file' : undefined).main, paths[0]);
  }
  const path = 'personal-tools/finance/<Книга & Co>.beancount.md';
  assert.equal(tf($ => $.book.requiredInclude, { path }),
    `The main file must include ${path} exactly once. Add include "${path}".`);
});

test('existing finance formatters follow the shared language without changing the amount', async () => {
  const month = dateFormat({ month: 'long', timeZone: 'UTC' });
  const date = new Date('2026-12-01T00:00:00Z');
  await setLanguage('ru');
  assert.equal(month.format(date), 'декабрь');
  assert.equal(formatUnits('1234.50'), '1\u00a0234,50');
  await setLanguage('en');
  assert.equal(month.format(date), 'December');
  assert.equal(formatUnits('1234.50'), '1,234.50');
});

test('an unverified save warns about duplicate transactions in either language', async () => {
  for (const [language, warning] of [['ru', /Повторная запись может создать дубли/], ['en', /Saving again may create duplicates/]]) {
    await setLanguage(language);
    assert.match(tf($ => $.entry.unknownSaveOutcome), warning);
  }
});

function flatten(tree, prefix = '') {
  return Object.entries(tree).flatMap(([key, value]) => typeof value === 'string'
    ? [[prefix + key, value]] : flatten(value, `${prefix}${key}.`));
}

test('finance catalog keys, named placeholders and locale plural variants agree', () => {
  const placeholders = value => [...new Set([...value.matchAll(/{{\s*([A-Za-z]\w*)\s*}}/g)].map(match => match[1]))].sort();
  const messages = language => {
    const byKey = new Map();
    for (const [key, value] of flatten(i18n.getResourceBundle(language, 'finance'))) {
      assert.match(key, /^[a-z]\w*\.[a-z]\w*(\.[a-z]\w*)*$/);
      assert.ok(value.trim(), key);
      const base = key.replace(/_(one|few|many|other)$/, '');
      const tokens = placeholders(value);
      assert.doesNotMatch(value.replace(/{{\s*[A-Za-z]\w*\s*}}/g, ''), /{{|}}|\{\d+\}/, key);
      if (language === 'en') assert.doesNotMatch(value, /\p{Script=Cyrillic}/u, key);
      const current = byKey.get(base) ?? { tokens, suffixes: [] };
      assert.deepEqual(tokens, current.tokens, key);
      current.suffixes.push(key === base ? '' : key.slice(base.length + 1));
      byKey.set(base, current);
    }
    for (const [key, { tokens, suffixes }] of byKey) {
      if (suffixes.some(Boolean)) {
        assert.ok(tokens.includes('count'), key);
        assert.deepEqual(suffixes.sort(), new Intl.PluralRules(language).resolvedOptions().pluralCategories.sort(), key);
      }
    }
    return [...byKey].map(([key, { tokens }]) => [key, tokens]).sort(([a], [b]) => a.localeCompare(b));
  };
  assert.deepEqual(messages('en'), messages('ru'));
});
