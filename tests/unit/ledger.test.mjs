import assert from "node:assert/strict";
import { testJournalRecovery } from "../scenarios/journal-recovery.mjs";
import { testBookWrites } from "../scenarios/book-writes.mjs";
import { testOnboarding } from "../scenarios/onboarding.mjs";
import { testSyncRestore } from "../scenarios/sync-recovery.mjs";
import { loadLedger } from "../../scripts/load-ledger.mjs";
import { testHomeReadModel } from "../scenarios/home-read-model.mjs";
import { testDirectory } from "../scenarios/directory.mjs";
import { readFile } from "node:fs/promises";

const json = async path => JSON.parse(await readFile(new URL(path, new URL("../", import.meta.url)), "utf8"));
const [manifest, pkg, lock, versions] = await Promise.all(["../manifest.json", "../package.json", "../package-lock.json", "../versions.json"].map(json));
assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
assert.deepEqual([pkg.version, lock.version, lock.packages[""].version], Array(3).fill(manifest.version));
assert.equal(versions[manifest.version], manifest.minAppVersion);
assert.equal(versions["0.2.1"], "1.8.7");

const engine = await loadLedger();
const { paths, inspect, candidate, diagnostics, standaloneDiagnostics, formatSource } = engine;
assert.deepEqual(engine.monthReportRange("2026-01-08", "2026-01"), { from: "2026-01-01", through: "2026-01-08" });
assert.deepEqual(engine.monthReportRange("2026-01-08", "2025-12"), { from: "2025-12-01", through: "2025-12-31" });
assert.deepEqual(engine.monthReportRange("2024-03-08", "2024-02"), { from: "2024-02-01", through: "2024-02-29" });
assert.equal(typeof engine.quickReportRange, "function", "Календарные быстрые периоды обзора");
for (const [today, preset, from, through] of [
  ["2024-03-01", "yesterday", "2024-02-29", "2024-02-29"],
  ["2027-01-01", "twoDays", "2026-12-31", "2027-01-01"],
  ["2025-03-10", "sevenDays", "2025-03-04", "2025-03-10"],
  ["2025-11-02", "today", "2025-11-02", "2025-11-02"],
]) assert.deepEqual(engine.quickReportRange(today, preset), { from, through });
// Independent fixture. The user's editable vault can have any balance.
const files = {
  [paths[4]]: "",
  [paths[0]]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
  [paths[1]]: [
    "2025-01-01 open Assets:Card TRY",
    "2025-01-01 open Assets:Cash USD, TRY",
    "2025-01-01 open Equity:Opening",
    "2025-01-01 open Income:Salary",
    "2025-01-01 open Expenses:Food"
  ].join("\n"),
  [paths[2]]: `2025-01-01 * "Начало"
  Assets:Card  1000 TRY
  Equity:Opening  -1000 TRY
  Assets:Cash  20 USD
  Equity:Opening  -20 USD

2025-01-02 * "Обмен наличных"
  Assets:Cash  -10 USD @@ 350 TRY
  Assets:Cash  350 TRY
`,
  [paths[3]]: "2025-01-01 price USD 35 TRY"
};
const initial = {
  kind: "Расход",
  date: "2026-01-01",
  account: "Assets:Wallet",
  source: "Assets:Card",
  target: "Expenses:Food",
  amount: "0,11",
  currency: "TRY",
  received: "2",
  receivedCurrency: "USD",
  narration: 'Проверка "кавычек" и \\ пути',
};
const monthBook = new engine.BookSnapshot({
  ...files,
  [paths[2]]: files[paths[2]] + `
2025-02-01 balance Assets:Card 1000 TRY
2025-03-01 * "Перевод"
  Assets:Card  -25 TRY
  Assets:Cash  25 TRY

2025-04-20 * "Будущая покупка"
  Assets:Card  -5 TRY
  Expenses:Food  5 TRY
`,
});
try {
  assert.deepEqual(monthBook.errors, []);
  assert.deepEqual(monthBook.accountOperationMonths("2024-12-31"), []);
  assert.deepEqual(monthBook.accountOperationMonths("2025-04-10"), ["2025-03", "2025-01"]);
  assert.deepEqual(monthBook.accountOperationMonths("2025-04-20"), ["2025-04", "2025-03", "2025-01"]);
} finally {
  monthBook.free();
}
const draft = (override) => candidate(files, { ...initial, ...override });
function save(override) {
  const { path, after } = draft(override);
  files[path] = after;
}
function balance(name, unit) {
  return inspect(files)
    .balances.rows.find(([a]) => a === name)?.[1]
    .positions.find((p) => p.units.currency === unit)?.units.number;
}
assert.equal(balance("Assets:Card", "TRY"), "1000");
const exchangeBook = new engine.BookSnapshot(files);
try {
  const first = exchangeBook.history().entries[0];
  assert.equal(first.narration, "Обмен наличных");
  assert.match(exchangeBook.sourceText(first.path, first.line), /@@ 350 TRY/);
} finally { exchangeBook.free(); }
save({ kind: "Новый счёт" });
save({});
assert.equal(balance("Assets:Card", "TRY"), "999.89");
save({
  kind: "Доход",
  source: "Income:Salary",
  target: "Assets:Card",
  amount: "50",
});
assert.equal(balance("Assets:Card", "TRY"), "1049.89");
save({ kind: "Перевод", target: "Assets:Wallet", amount: "5" });
assert.equal(balance("Assets:Wallet", "TRY"), "5");
save({ kind: "Обмен", target: "Assets:Cash", amount: "70" });
assert.equal(balance("Assets:Card", "TRY"), "974.89");
assert.equal(balance("Assets:Cash", "USD"), "12");
for (const invalid of [
  { amount: "-1" },
  { amount: "1e5" },
  { date: "2026-02-30" },
  { source: "Assets:Missing" },
  { currency: "USD" },
  { narration: "a\nb" },
  { kind: "Новый счёт" },
  { kind: "Обмен", receivedCurrency: "TRY" },
])
  assert.throws(() => draft(invalid));
assert.equal(
  inspect(files).directives.filter((d) => d.type === "transaction").length,
  6,
);
console.log(
  "Проверены начальная книга, пять действий и восемь неверных записей.",
);

const pending = '\n2026-01-02 * "Редактор" ; комментарий\n  Assets:Card -350 TRY\n  Expenses:Food ';
const incomplete = { ...files, [paths[2]]: files[paths[2]] + pending + '349 TRY\n' };
assert.ok(diagnostics(incomplete, paths[2]).some(
  (error) => error.code === "E3001" && error.file === paths[2] && error.line > 0,
));
const corrected = incomplete[paths[2]].replace("349 TRY", "350 TRY");
const { formatted, errors } = formatSource(corrected);
assert.deepEqual(errors, []);
assert.match(formatted, /; комментарий/);
assert.deepEqual(diagnostics({ ...files, [paths[2]]: formatted }, paths[2]), []);
assert.ok(standaloneDiagnostics('2026-01-02 * "незакрытая строка').length);
console.log("Проверены диагностика книги, форматирование, сохранение комментария и синтаксис отдельного файла.");

const describeAccounts = engine.accountDescriptions;
assert.match(describeAccounts(files[paths[1]]).get("Assets:Card"), /Assets:Card.*2025-01-01.*TRY/);
assert.equal(describeAccounts('2026-01-02 * "').size, 0);

const { batchCandidate, BatchError } = engine;
const batches = [
  { ...initial, id: "1".repeat(32), narration: "Первая", amount: "5,01" },
  { ...initial, id: "2".repeat(32), narration: "Вторая", amount: "6" },
  { ...initial, id: "3".repeat(32), kind: "Обмен", narration: "Третья", target: "Assets:Cash", amount: "70" },
  { ...initial, id: "4".repeat(32), kind: "Доход", narration: "Четвёртая", source: "Income:Salary", target: "Assets:Card", amount: "30" },
  { ...initial, id: "5".repeat(32), kind: "Перевод", narration: "Пятая", target: "Assets:Wallet", amount: "12" },
];
const journalBefore = files[paths[2]];
assert.throws(() => batchCandidate(files, [
  batches[0], { ...batches[1], amount: "0" }, ...batches.slice(2),
]), (error) => error instanceof BatchError && error.index === 1 && error.field === "amount");
assert.throws(() => batchCandidate(files, [
  batches[0], { ...batches[1], currency: "USD" }, ...batches.slice(2),
]), (error) => error instanceof BatchError && error.index === 1);
assert.equal(files[paths[2]], journalBefore);
const batch = batchCandidate(files, batches);
for (const [index, line] of batch.lines.entries())
  assert.ok(batch.after.split("\n")[line - 1].includes(batches[index].narration));
assert.ok(batch.after.startsWith(journalBefore));
files[batch.path] = batch.after;
assert.equal(balance("Assets:Card", "TRY"), "911.88");
assert.equal(balance("Assets:Cash", "USD"), "14");
assert.equal(balance("Assets:Wallet", "TRY"), "17");
function entries(files) {
  const snapshot = new engine.BookSnapshot(files);
  try { return snapshot.history({}, undefined, 50).entries; }
  finally { snapshot.free(); }
}
assert.equal(entries(files).length, 11);
assert.doesNotMatch(batch.after, /finance-entry-id|\^/);
const duplicate = batchCandidate(files, [batches[0], { ...batches[0], id: "6".repeat(32) }]);
assert.ok(duplicate.after.startsWith(batch.after));
files[duplicate.path] = duplicate.after;
assert.equal(balance("Assets:Card", "TRY"), "901.86");
assert.equal(entries(files).filter(item => item.narration === "Первая").length, 3);
const crlf = '; комментарий и пробелы  \r\n\r\n; без перевода строки  ';
const crlfBatch = batchCandidate({ ...files, [paths[2]]: crlf }, [batches[0]]);
assert.ok(crlfBatch.after.startsWith(crlf + "\r\n\r\n"));
assert.equal(crlfBatch.lines[0], 5);
const spaced = batchCandidate({ ...files, [paths[2]]: "; comment\n\n" }, [batches[0]]);
assert.equal(spaced.lines[0], 3);
assert.ok(spaced.after.startsWith("; comment\n\n" + batches[0].date));
assert.doesNotMatch(crlfBatch.after, /(?<!\r)\n/);
assert.throws(() => batchCandidate({
  ...files, [paths[0]]: files[paths[0]].replace('include "' + paths[2].split('/').pop() + '"', ""),
}, batches), /include/);
// A relative include resolves to the same file. Missing and repeated direct
// dependencies are detected by the loader even if the secondary file is empty.
assert.doesNotThrow(() => batchCandidate({ ...files, [paths[0]]: files[paths[0]].replaceAll('include "', 'include "./') }, batches));
assert.throws(() => batchCandidate({ ...files, [paths[0]]: files[paths[0]] + '\ninclude "./prices.beancount.md"' }, batches), /include/);
const futureBatch = batchCandidate(files, [{ ...batches[0], amount: "510", date: "2029-01-01" }]);
const futureBook = { ...files, [futureBatch.path]: futureBatch.after };
const currentBalances = inspect(futureBook, "2026-12-31").balances;
assert.deepEqual(currentBalances, inspect(files, "2026-12-31").balances);
assert.notDeepEqual(currentBalances, inspect(futureBook, "2029-01-01").balances);
console.log("Проверены пакет из пяти операций, строки журнала, ошибки и две одинаковые покупки.");

const { BookSnapshot, validateBook } = engine;
const snapshotBook = {
  [paths[4]]: "",
  [paths[0]]: files[paths[0]] + '\noption "operating_currency" "USD"',
  [paths[1]]: [
    "2025-01-01 open Assets:Карта TRY", '  name: "Основная карта"',
    "2025-01-01 open Assets:Резерв ABC.DEF", "  archived: TRUE",
    "2025-02-01 close Assets:Резерв", "2025-01-01 open Assets:Other",
    "2025-01-01 open Expenses:Food", "2025-01-01 open Equity:Opening",
    "2025-01-01 open Assets:Investment LOT", "2025-01-01 commodity UNUSED",
  ].join("\n"),
  [paths[2]]: [
    '2025-01-01 * "Начало"', "  Assets:Карта  350 TRY", "  Assets:Other  2 XYZ",
    "  Equity:Opening  -350 TRY", "  Equity:Opening  -2 XYZ", "",
    '2025-01-02 C "КАФЕ" "Покупка (латте) \'кофе\'', 'вторая строка"',
    "  Assets:Карта  -35 TRY", "  Expenses:Food  35 TRY", "",
    '2025-01-02 C "КАФЕ" "Покупка (латте) \'кофе\'', 'вторая строка"',
    "  Assets:Карта  -35 TRY", "  Expenses:Food", "",
    '2025-01-03 * "Инвестиция \\"котировка\\" C:\\\\лот"', "  Assets:Investment  2 LOT {3 USD}", "  Equity:Opening  -6 USD", "",
  ].join("\n"),
  [paths[3]]: "2025-01-01 price USD 35 TRY\n2025-01-03 price LOT 4 USD\n2025-01-04 price TRY 0.02 USD\n",
};
const snapshot = new BookSnapshot(snapshotBook);
try {
  const catalog = snapshot.catalog();
  assert.equal(snapshot.catalog(), catalog);
  assert.deepEqual(catalog.currencies, ["ABC.DEF", "LOT", "TRY", "UNUSED", "USD", "XYZ"]);
  assert.deepEqual(catalog.accounts.find(account => account.account === "Assets:Резерв"), {
    account: "Assets:Резерв", opened: "2025-01-01", closed: "2025-02-01", currencies: ["ABC.DEF"],
    label: "Резерв", archived: true, investment: false, declaration: { path: paths[1], line: 3 },
  });
  assert.equal(catalog.accounts.find(account => account.account === "Assets:Карта").label, "Основная карта");
  const filter = {
    from: "2025-01-02", through: "2025-01-02", account: "Assets:Карта",
    category: "Expenses:Food", search: "ПОКУПКА (латте) 'кофе'",
  };
  const first = snapshot.history(filter, undefined, 1);
  assert.equal(snapshot.history(filter, undefined, 1), first);
  const next = snapshot.history(filter, first.next, 1);
  assert.equal(next.next, undefined);
  assert.notEqual(first.entries[0].id, next.entries[0].id);
  assert.deepEqual([first.entries[0].line, next.entries[0].line], [12, 7]);
  assert.deepEqual(first.entries[0].postings, next.entries[0].postings);
  assert.equal(first.entries[0].postings[1].number, "35");
  assert.equal(snapshot.historyCashFlow(filter, "TRY").expenses.value, "70",
    "history total includes both matching operations, not just the first page");
  assert.equal(first.entries[0].flag, "C");
  assert.equal(first.entries[0].path, paths[2]);
  assert.match(snapshot.sourceText(paths[2], 12), /C "КАФЕ" "Покупка/);
  assert.match(snapshot.sourceText(paths[2], 7), /Expenses:Food {2}35 TRY/);
  assert.doesNotMatch(snapshot.sourceText(paths[2], 12), /Expenses:Food {2}35 TRY/);
  for (const search of ['" OR 1=1 --', "\\путь", ".*", "[", "'])"])
    assert.equal(snapshot.history({ search }).entries.length, 0);
  assert.equal(snapshot.history({ search: "кафе" }).entries.length, 2);
  assert.equal(snapshot.history({ search: "Основная карта" }).entries.length, 3);
  assert.equal(snapshot.history({ search: "Покупка (латте)" }).entries.length, 2);
  assert.equal(snapshot.history({ search: '"котировка"' }).entries.length, 1);
  assert.equal(snapshot.history({ search: "C:\\лот" }).entries.length, 1);
  const balanceAt = snapshot.balances("2025-01-02");
  assert.equal(snapshot.balances("2025-01-02"), balanceAt);
  assert.equal(balanceAt.rows.find(([account]) => account === "Assets:Карта")[1].positions[0].units.number, "280");

  const partial = snapshot.capitalUsd("2025-01-02", { TRY: { value: 50, date: "2025-01-01" } });
  assert.equal(Number(partial.value).toFixed(2), "8.00");
  assert.deepEqual(partial.missing, ["XYZ"]);
  const investment = snapshot.capitalUsd("2025-01-03");
  assert.equal(Number(investment.value).toFixed(2), "16.00");
  assert.deepEqual(investment.missing, ["XYZ"]);
  assert.equal(investment, snapshot.capitalUsd("2025-01-03"));
  assert.equal(Number(snapshot.capitalUsd("2025-01-04", { TRY: { value: 50, date: "2025-01-05" } }).value).toFixed(2), "13.60");
} finally {
  snapshot.free();
}

const pagingTransactions = (prefix, count) => Array.from({ length: count }, (_, index) => [
  '2025-01-10 * "' + prefix + ' ' + index + '"',
  "  Assets:Карта  -1 TRY",
  "  Expenses:Food",
  "",
].join("\n")).join("\n");
const paginated = new BookSnapshot({
  ...snapshotBook,
  [paths[1]]: snapshotBook[paths[1]] + "\n2025-01-01 open Income:Salary\n2025-01-01 open Expenses:Fees\n\n" +
    pagingTransactions("Счета", 26),
  [paths[2]]: pagingTransactions("Журнал", 27) + [
    '2025-01-31 * "Обмен с комиссией"', "  Assets:Other  -20.00 USD @@ 700.00 TRY",
    "  Assets:Карта  686.00 TRY", "  Expenses:Fees  14.00 TRY", "",
    '2025-02-01 * "Позднее"', "  Assets:Карта  -1 TRY", "  Expenses:Food", "",
    '2025-02-02 * "Доход после расходов"', "  Income:Salary  -100 TRY", "  Assets:Карта", "",
  ].join("\n"),
});
try {
  for (const order of ["oldest", "newest"]) {
    const filter = { order, account: "Assets:Карта", category: "Expenses:Food" };
    const first = paginated.history(filter);
    assert.equal(first.entries.length, 50);
    assert.ok(first.next);
    assert.throws(() => paginated.history({ ...filter, order: order === "oldest" ? "newest" : "oldest" }, first.next), /устарела/);
    assert.throws(() => paginated.history({ ...filter, search: "Журнал" }, first.next), /устарела/);
    assert.throws(() => paginated.history(filter, { ...first.next }), /устарела/);
    const second = paginated.history(filter, first.next);
    assert.equal(second.entries.length, 4);
    assert.equal(second.next, undefined);
    const actual = [...first.entries, ...second.entries].map(entry => entry.narration);
    const indices = length => Array.from({ length }, (_, index) => order === "oldest" ? index : length - index - 1);
    const sameDay = [...indices(26).map(index => "Счета " + index), ...indices(27).map(index => "Журнал " + index)];
    assert.deepEqual(actual, order === "oldest" ? [...sameDay, "Позднее"] : ["Позднее", ...sameDay]);
    assert.equal(paginated.history({ ...filter, through: "2025-01-31", search: "Журнал" }).entries.length, 27);
  }
  const newest = paginated.history({}, undefined, 1);
  assert.equal(newest.entries[0].narration, "Доход после расходов");
  assert.throws(() => paginated.history({ kind: "expense" }, newest.next, 1), /устарела/);
  const expenses = paginated.history({ kind: "expense" }, undefined, 1);
  assert.equal(expenses.entries[0].narration, "Позднее");
  assert.equal(paginated.history({ kind: "expense" }, expenses.next, 1).entries[0].narration, "Счета 25");
  const exchange = paginated.history({ kind: "exchange" }).entries;
  assert.equal(exchange.length, 1);
  assert.deepEqual(exchange[0].postings.map(({ number, currency }) => [number, currency]),
    [["-20.00", "USD"], ["686.00", "TRY"], ["14.00", "TRY"]]);
} finally {
  paginated.free();
}

const mixedFlow = new BookSnapshot({
  ...snapshotBook,
  [paths[1]]: snapshotBook[paths[1]] + "\n2025-01-01 open Income:Salary\n2025-01-01 open Expenses:Fees\n",
  [paths[2]]: [
    '2025-01-05 * "До периода"', "  Assets:Карта  -1 TRY", "  Expenses:Food", "",
    '2025-01-06 * "Смешанная операция"', "  Assets:Other  12 USD", "  Income:Salary  -12 USD",
    "  Assets:Карта  -70 TRY", "  Expenses:Food  69.90 TRY", "  Expenses:Fees  0.10 TRY", "",
    '2025-01-07 * "Возврат"', "  Assets:Карта  14 TRY", "  Expenses:Food", "",
    '2025-01-08 * "После периода"', "  Assets:Карта  -1 TRY", "  Expenses:Food", "",
  ].join("\n"),
  [paths[3]]: "2025-01-01 price USD 35 TRY\n",
});
try {
  const filter = { from: "2025-01-06", through: "2025-01-07", category: "Expenses:Food", account: "Assets:Карта" };
  assert.deepEqual(mixedFlow.history(filter).entries.map(entry => entry.summary.kind), ["refund", "other"]);
  const total = mixedFlow.historyCashFlow(filter, "USD");
  assert.equal(total, mixedFlow.historyCashFlow({ ...filter, order: "oldest" }, "USD"));
  assert.equal(engine.formatEstimate(total.expenses.value, "USD"), "1,6");
  assert.equal(total.income.value, "12");
  assert.equal(total.expenses.usedDailyRates, true);
  const single = mixedFlow.historyCashFlow({ ...filter, search: "Смешанная", kind: "other" }, "USD");
  assert.equal(engine.formatEstimate(single.expenses.value, "USD"), "2");
  assert.equal(single.income.value, "12");
} finally {
  mixedFlow.free();
}

testHomeReadModel(engine);
testDirectory(engine);
console.log("Проверены остатки, капитал, котировки на даты расходов и последние расходы всей книги.");

const paddedBook = {
  ...snapshotBook,
  [paths[2]]: [
    "2025-01-01 pad Assets:Карта Equity:Opening",
    "2025-01-02 balance Assets:Карта 350 TRY",
    '2025-01-02 P "Ручная операция"',
    "  Assets:Карта  -35 TRY",
    "  Expenses:Food",
  ].join("\n"),
};
const padded = new BookSnapshot(paddedBook);
try {
  const { entries } = padded.history();
  assert.deepEqual(entries.map(entry => [entry.flag, entry.path, entry.line]), [
    ["P", paths[2], 3], ["P", paths[2], 1],
  ]);
  assert.match(padded.sourceText(entries[1].path, entries[1].line), /pad Assets:Карта/);
  assert.equal(entries[1].postings[0].number, "350");
} finally {
  padded.free();
}

const conflicts = new BookSnapshot({
  ...snapshotBook,
  [paths[3]]: snapshotBook[paths[3]] + "2025-01-01 price TRY 0.02 USD\n",
});
try {
  assert.deepEqual(conflicts.capitalUsd("2025-01-02").conflicts, ["2025-01-01 TRY/USD"]);
} finally {
  conflicts.free();
}

const badAssertion = {
  ...snapshotBook, [paths[2]]: snapshotBook[paths[2]] + "\n2025-01-04 balance Assets:Карта 1 TRY\n",
};
const diagnosticSnapshot = new BookSnapshot(badAssertion);
try {
  assert(diagnosticSnapshot.errors.some(error => error.code === "E2001"));
  assert(diagnosticSnapshot.balances("2025-01-04").rows.length);
  assert.throws(() => validateBook(badAssertion));
} finally {
  diagnosticSnapshot.free();
}

const crlfAccountBook = { ...snapshotBook, [paths[1]]: snapshotBook[paths[1]].replace(/\n/g, "\r\n") + "\r\n; заметка  " };
const unusualUnits = candidate(crlfAccountBook, {
  ...initial, kind: "Новый счёт", account: "Assets:Broker", currency: "ABC.DEF, A'B, /6E",
});
assert(unusualUnits.after.startsWith(crlfAccountBook[paths[1]] + "\r\n\r\n"));
assert.doesNotMatch(unusualUnits.after, /(?<!\r)\n/);
assert.throws(() => candidate(snapshotBook, {
  ...initial, kind: "Новый счёт", account: "Assets:Broker", currency: "USD\n2025-01-01 event",
}));
console.log("Проверены страницы WASM, адреса одинаковых операций, фильтры, справочник, лоты и частичная оценка.");

const russian = candidate(files, { ...initial, kind: "Новый счёт", account: "Assets:Банк:Карта", currency: "TRY, USD" });
const ruFiles = { ...files, [russian.path]: russian.after };
const purchase = candidate(ruFiles, { ...initial, source: "Assets:Банк:Карта" });
assert.match(purchase.after, /Assets:Банк:Карта {2}-0.11 TRY/);

const JournalSave = await testJournalRecovery(batch, batches);
await testBookWrites(engine);
await testOnboarding(engine);
await testSyncRestore(engine, JournalSave);
