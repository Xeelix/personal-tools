import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { i18n, setLanguage } from './src/i18n';
      export { DEFAULT_SETTINGS, DASHBOARD_TEMPLATE } from './src/modules/habits/constants';
      export { fmtDurShort, fmtQty } from './src/modules/habits/format';
      export { dashboardTitle, dateLabel, dateParts, weekRangeLabel, monthName, monthlyAmountGoal, th } from './src/modules/habits/locale';
      export { readDays, rewriteDay } from './src/modules/habits/records';
      export { fmGet, fmSet, normalizeUnit } from './src/modules/habits/frontmatter';
      export { parseBlock } from './src/modules/habits/parse';
    `,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, write: false, format: 'esm',
});
const {
  i18n, setLanguage, dashboardTitle, dateLabel, dateParts, weekRangeLabel, monthName, monthlyAmountGoal, th,
  DEFAULT_SETTINGS, DASHBOARD_TEMPLATE, fmtDurShort, fmtQty,
  fmGet, fmSet, normalizeUnit, parseBlock, readDays, rewriteDay,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

test('Habits registers both namespaces synchronously', () => {
  assert.ok(i18n.hasResourceBundle('en', 'habits'));
  assert.ok(i18n.hasResourceBundle('ru', 'habits'));
});

const namedSlots = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g;
const pluralSuffix = /_(zero|one|two|few|many|other)$/;

function messages(catalog, prefix = '') {
  const result = new Map();
  for (const [part, value] of Object.entries(catalog)) {
    assert.match(part, /^[a-z][a-zA-Z0-9]*(?:_(?:zero|one|two|few|many|other))?$/);
    const key = prefix + part;
    if (typeof value === 'string') {
      const variant = key.match(pluralSuffix)?.[1] ?? '';
      const base = key.replace(pluralSuffix, '');
      if (!result.has(base)) result.set(base, {});
      result.get(base)[variant] = value;
    } else {
      assert.ok(value && typeof value === 'object' && !Array.isArray(value), key);
      for (const [nestedKey, forms] of messages(value, `${key}.`)) result.set(nestedKey, forms);
    }
  }
  return result;
}

test('catalogs contain the same messages, locale-specific plural forms and named variables', () => {
  const en = messages(i18n.getResourceBundle('en', 'habits'));
  const ru = messages(i18n.getResourceBundle('ru', 'habits'));
  assert.deepEqual([...en.keys()].sort(), [...ru.keys()].sort());
  const noUnresolved = /\p{Script=Hangul}|\{\{[^}]*\}\}|\{\d+\}|undefined/u;
  for (const [key, forms] of en) {
    const isPlural = !Object.hasOwn(forms, '');
    const variables = [...new Set([...Object.values(forms)[0].matchAll(namedSlots)].map(([, name]) => name))].sort();
    for (const [locale, localized] of [['en', forms], ['ru', ru.get(key)]]) {
      const pluralRules = new Intl.PluralRules(locale);
      const categories = isPlural ? pluralRules.resolvedOptions().pluralCategories : [''];
      assert.deepEqual(Object.keys(localized).sort(), [...categories].sort(), `${locale}:${key}`);
      const t = i18n.getFixedT(locale, 'habits');
      for (const [category, template] of Object.entries(localized)) {
        const label = `${locale}:${key}/${category}`;
        const actual = [...new Set([...template.matchAll(namedSlots)].map(([, name]) => name))].sort();
        assert.deepEqual(actual, variables, label);
        const options = Object.fromEntries(variables.map(name => [name, `sample-${name}`]));
        if (isPlural) {
          options.count = [0, 1, 2, 5, 11, 21, 1.5].find(value => pluralRules.select(value) === category);
          assert.notEqual(options.count, undefined, label);
        }
        const { res, usedLng } = t(key, { ...options, returnDetails: true });
        assert.equal(usedLng, locale, label);
        assert.equal(res, template.replace(namedSlots, (_, name) => String(options[name])), label);
        assert.ok(res.trim(), label);
        assert.doesNotMatch(res, noUnresolved, label);
      }
    }
  }
});

test('typed count selectors exercise English and Russian cardinal rules', async () => {
  const counts = [0, 1, 2, 5, 11, 21, 1.5];
  const label = count => th($ => $.routine.habitCount, { count });
  await setLanguage('en');
  assert.deepEqual(counts.map(label), ['0 habits', '1 habit', '2 habits', '5 habits', '11 habits', '21 habits', '1.5 habits']);
  await setLanguage('ru');
  assert.deepEqual(counts.map(label), ['0 привычек', '1 привычка', '2 привычки', '5 привычек', '11 привычек', '21 привычка', '1.5 привычки']);
  assert.equal(th($ => $.challenge.removeDetails, { name: '나의 기록 & задачи', count: 22 }),
    'Для привычки «나의 기록 & задачи» будут удалены настройки челленджа на 22 дня: длительность и дата начала.');
});

test('calendar labels and built-in quantities follow the shared locale', async () => {
  const from = new Date(2026, 0, 26);
  const to = new Date(2026, 1, 1);
  const name = DEFAULT_SETTINGS.dashboardName;
  await setLanguage('en');
  assert.equal(dashboardTitle(name), 'Habits Dashboard');
  assert.equal(weekRangeLabel(from, to), '26.01 – 01.02');
  assert.equal(weekRangeLabel(new Date(2025, 11, 29), new Date(2026, 0, 4)), '29.12.2025 – 04.01.2026');
  assert.equal(th($ => $.record.saved, dateParts(to)), 'Saved 01.02');
  assert.equal(dateLabel(to, 'weekday'), '01.02 (Sun)');
  assert.equal(dateLabel(to, 'full'), '01.02.2026 (Sun)');
  assert.equal(monthName(2), 'Feb');
  assert.equal(fmtQty(1, 'pages'), '1 page');
  assert.equal(fmtQty(2, 'pages'), '2 pages');
  assert.equal(fmtDurShort(1.5), '1h30m');
  assert.equal(monthlyAmountGoal(monthName(2), '2 pages', 0), 'Feb · 2 pages/day');
  await setLanguage('ru');
  assert.equal(dashboardTitle(name), 'Календарь привычек');
  assert.equal(weekRangeLabel(from, to), '26.01 – 01.02');
  assert.equal(weekRangeLabel(new Date(2025, 11, 29), new Date(2026, 0, 4)), '29.12.2025 – 04.01.2026');
  assert.equal(th($ => $.record.saved, dateParts(to)), 'Запись за 01.02 сохранена');
  assert.equal(dateLabel(to, 'weekday'), '01.02 (Вс)');
  assert.equal(monthName(2), 'февр.');
  assert.equal(fmtQty(1, 'pages'), '1 стр.');
  assert.equal(fmtQty(2, 'km'), '2 км');
  assert.equal(fmtDurShort(1.5), '1ч30мин');
  assert.equal(monthlyAmountGoal(monthName(2), '2 стр.', 3), 'февр. · 2 стр./день · 3 раза в неделю');
});

test('Markdown uses canonical English tokens without rewriting custom Unicode values', () => {
  assert.equal(DASHBOARD_TEMPLATE, '---\nhabit-dashboard: true\n---\n\n```habit\n```\n');
  assert.equal(`${DEFAULT_SETTINGS.folder}/${DEFAULT_SETTINGS.dashboardName}.md`, 'habits/Habits Dashboard.md');
  assert.deepEqual([DEFAULT_SETTINGS.habitsDir, DEFAULT_SETTINGS.routineDir, DEFAULT_SETTINGS.archiveDir], ['list', 'routine', 'archive']);
  const name = '나의 기록';
  assert.equal(dashboardTitle(name), name);
  assert.deepEqual(parseBlock(`habit: ${name}\nview: day`), { habits: [name], view: 'day' });
  assert.deepEqual(parseBlock(`습관: ${name}\n보기: day`), {});
  const fm = { '단위': '쪽', '기간': 30 };
  assert.equal(fmGet(fm, 'duration'), undefined);
  assert.equal(normalizeUnit('쪽'), '쪽');
  fmSet(fm, 'unit', normalizeUnit('hrs'));
  assert.deepEqual(fm, { '단위': '쪽', '기간': 30, unit: 'hours' });
});

test('English time amounts and Unicode item names round trip independently of locale', () => {
  const date = '2026-02-01';
  const minutes = { kind: 'measure', unit: 'minutes' };
  const hours = { kind: 'measure', unit: 'hours' };
  assert.equal(readDays(`- [x] ${date} 45 minutes\n`, minutes).get(date).value, 45);
  assert.equal(readDays(`- [x] ${date} 1h30m\n`, hours).get(date).value, 1.5);
  assert.equal(rewriteDay('', date, null, 1.5, hours), `- [x] ${date} 1.5\n`);
  assert.equal(readDays(`- [x] ${date} 45분\n`, minutes).get(date).conflict, true);
  const items = { kind: 'items' };
  const names = ['스쿼트 10', 'Планка'];
  assert.deepEqual(readDays(rewriteDay('', date, null, names, items), items).get(date).value, names);
});
