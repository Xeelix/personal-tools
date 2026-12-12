import assert from "node:assert/strict";
import { loadLedger } from "../scripts/load-ledger.mjs";

const { paths, batchCandidate, directoryCandidate, reconciliationPreview, inspect, BookSnapshot,
  investmentValuationCandidate, investmentValuationPreview, validateBook } = await loadLedger();
const book = {
  [paths[0]]: paths.slice(1).map(path => 'include "' + path + '"').join("\n"),
  [paths[1]]: `2025-01-01 open Assets:Card TRY
2025-01-01 open Assets:Other TRY
2025-01-01 open Equity:Opening
2025-01-01 open Expenses:Food`,
  [paths[2]]: `2025-01-01 * "Остатки"
  Assets:Card  1000 TRY
  Equity:Opening -1000 TRY
`,
  [paths[3]]: "",
};
const entry = {
  id: "expense", kind: "Расход", date: "2025-02-01", source: "Assets:Card", target: "Expenses:Food",
  amount: "350", currency: "TRY", received: "", receivedCurrency: "", account: "", narration: "",
};
const refund = { ...entry, id: "refund", kind: "Возврат", amount: "50", source: entry.target, target: entry.source };
const reconcile = { ...entry, id: "reconcile", kind: "Сверка", target: "", amount: "0" };
const prefix = [entry, refund];
const preview = reconciliationPreview(book, prefix, reconcile);
assert.deepEqual(preview, { bookBalance: "700", actual: "0", difference: "-700", currency: "TRY" });
assert.equal(reconciliationPreview(book, prefix, { ...reconcile, date: "2025-01-02" }).bookBalance, "1000");
const expected = new Map([[reconcile.id, preview.bookBalance]]);
assert.throws(() => batchCandidate(book, [...prefix, reconcile], expected), /расходится/);
assert.throws(() => batchCandidate(book, [reconcile], expected), /Остаток изменился/);
for (const reason of ["unaccounted", "revaluation"])
  assert.throws(() => batchCandidate(book, [{ ...reconcile, reason }]), /старой корректировки/);

const current = { ...reconcile, amount: "700", narration: 'Выписка "февраль"' };
const matched = batchCandidate(book, [...prefix, current], expected);
assert.match(matched.after.split("\n")[matched.lines[2] - 1], /^2025-02-02 balance Assets:Card 700 TRY$/);
assert.ok(matched.after.includes('  description: ' + JSON.stringify(current.narration)));
const checked = { ...book, [paths[2]]: matched.after };
assert.equal(inspect(checked).directives.filter(item => item.type === "transaction").length, 3);
assert.equal(inspect(checked).balances.rows.find(row => row[0] === "Expenses:Food")[1].positions[0].units.number, "300");
assert.throws(() => batchCandidate(checked, [current]), /уже проверен/);
assert.throws(() => batchCandidate(checked, [entry]), /[Bb]alance/);
assert.throws(() => batchCandidate(book, [entry, refund, current, entry]), /[Bb]alance/);

const hierarchy = {
  ...book,
  [paths[1]]: book[paths[1]].replace("Assets:Card TRY", "Assets:Card TRY, USD") +
    "\n2025-01-01 open Assets:Card:Child\n2025-01-01 open Assets:Cardinal",
  [paths[2]]: book[paths[2]] + '\n2025-02-28 * "Остатки"\n  Assets:Card:Child  5 TRY\n' +
    "  Assets:Card:Child  12 USD\n  Assets:Cardinal  20 TRY\n  Equity:Opening\n",
};
const parent = { ...reconcile, amount: "1005", date: "2025-02-28" };
assert.equal(reconciliationPreview(hierarchy, [], parent).bookBalance, "1005");
assert.match(batchCandidate(hierarchy, [parent]).after, /2025-03-01 balance Assets:Card 1005 TRY/);
const opening = { ...reconcile, reason: "opening", source: "Assets:Other", amount: "-12,75" };
const adjusted = batchCandidate(book, [opening]);
assert.match(adjusted.after, /Assets:Other  -12\.75 TRY\n  Equity:Opening  12\.75 TRY/);
assert.equal(adjusted.accounts, undefined);
assert.throws(() => batchCandidate(book, [opening, opening]), /уже есть проводки/);
assert.throws(() => batchCandidate(book, [opening, { ...opening, date: "2025-01-15" }]), /уже есть начальный остаток/);
assert.throws(() => batchCandidate(book, [{ ...opening, amount: "0" }]), /Проводка не требуется/);
assert.equal(reconciliationPreview(hierarchy, [], { ...opening, source: "Assets:Card", currency: "USD" }).bookBalance, "0");
const laterPurchase = { ...entry, source: opening.source, date: "2025-02-02" };
assert.match(batchCandidate(book, [laterPurchase, opening]).after, /Assets:Other  -12\.75 TRY/);
const fresh = { ...book, [paths[1]]: book[paths[1]].replace("2025-01-01 open Equity:Opening\n", ""), [paths[2]]: "" };
const first = batchCandidate(fresh, [opening]);
assert.equal(first.accounts.path, paths[1]);
assert.match(first.accounts.after, /2025-01-01 open Equity:Opening-Balances$/m);
assert.match(first.after, /Equity:Opening-Balances  12\.75 TRY/);
assert.doesNotMatch(first.after, / open /);
const legacy = { ...fresh, [paths[1]]: fresh[paths[1]] + "\n2010-01-01 open Equity:Finance:Opening" };
assert.equal(batchCandidate(legacy, [opening]).accounts, undefined);
assert.match(batchCandidate(legacy, [opening]).after, /Equity:Finance:Opening  12\.75 TRY/);
const restricted = { ...legacy, [paths[1]]: legacy[paths[1]] + "\n2010-01-01 open Equity:Opening-Balances USD" };
assert.match(batchCandidate(restricted, [opening]).after, /Equity:Finance:Opening  12\.75 TRY/);
assert.throws(() => reconciliationPreview(book, [], { ...current, currency: "USD" }), /Валюта/);
const declared = { ...fresh, [paths[1]]: first.accounts.after };
assert.equal(batchCandidate(declared, [opening]).after, first.after);
assert.equal(batchCandidate(declared, [opening]).accounts, undefined);
assert.equal(reconciliationPreview(fresh, [opening], { ...opening, reason: undefined }).bookBalance, "-12.75");

const afterFirstOpening = { ...declared, [paths[2]]: first.after };
const earlierAccount = directoryCandidate(afterFirstOpening, {
  kind: "add", directory: "accounts", account: "Assets:Cash", name: "Cash", date: "2024-12-01", currencies: "USD",
});
const withEarlierAccount = { ...afterFirstOpening, [earlierAccount.path]: earlierAccount.after };
const earlierOpening = { ...opening, source: "Assets:Cash", date: "2024-12-01", amount: "75.25", currency: "USD" };
const earlierPreview = reconciliationPreview(withEarlierAccount, [], earlierOpening);
assert.equal(earlierPreview.bookBalance, "0");
const earlierEdit = batchCandidate(withEarlierAccount, [earlierOpening], new Map([[earlierOpening.id, "0"]]));
assert.equal(earlierEdit.accounts.after,
  earlierAccount.after.replace("2025-01-01 open Equity:Opening-Balances", "2024-12-01 open Equity:Opening-Balances"));
assert.match(earlierEdit.after.slice(first.after.length), /Assets:Cash  75\.25 USD\n  Equity:Opening-Balances  -75\.25 USD/);
const backdated = { ...withEarlierAccount, [paths[1]]: earlierEdit.accounts.after };
assert.equal(batchCandidate(backdated, [earlierOpening]).accounts, undefined);
assert.equal(batchCandidate(backdated, [earlierOpening]).after, earlierEdit.after);
const bothOpenings = { ...backdated, [paths[2]]: earlierEdit.after };
const startedBalances = inspect(bothOpenings).balances.rows;
assert.equal(startedBalances.find(([account]) => account === "Assets:Cash")[1].positions[0].units.number, "75.25");
assert.equal(startedBalances.find(([account]) => account === "Assets:Other")[1].positions[0].units.number, "-12.75");
assert.throws(() => batchCandidate(bothOpenings, [earlierOpening]), /уже есть проводки/);
for (const suffix of [" USD", ' "FIFO"', " ; Owner annotation", '\n  name: "Manual opening"']) {
  const custom = { ...withEarlierAccount, [paths[1]]: earlierAccount.after.replace(
    "open Equity:Opening-Balances", "open Equity:Opening-Balances" + suffix,
  ) };
  assert.throws(() => batchCandidate(custom, [earlierOpening]), /дату открытия и валюты/);
}

const closed = { ...book, [paths[1]]: book[paths[1]] + "\n2025-01-31 close Assets:Other" };
assert.match(batchCandidate(closed, [{ ...current, source: "Assets:Other", date: "2025-01-31", amount: "0" }]).after,
  /2025-02-01 balance Assets:Other 0 TRY/);
assert.throws(() => batchCandidate(closed, [{ ...current, source: "Assets:Other", date: "2025-02-01", amount: "0" }]), /открыт/);
assert.throws(() => batchCandidate(book, [{ ...current, source: "Assets:Missing" }]), /открыт/);
const highBalance = { ...book, [paths[2]]: book[paths[2]].replaceAll("1000", "9007199254740993.01") };
assert.equal(reconciliationPreview(highBalance, [], { ...reconcile, amount: "9007199254740993,02" }).difference, "0.01");
console.log("Проверены начальный остаток, сверка по выписке и проверка истории через WASM.");

const portfolio = {
  ...book,
  [paths[1]]: book[paths[1]] + "\n2025-01-01 open Assets:Broker TRY\n  investment: TRUE\n",
  [paths[2]]: book[paths[2]] + `
2025-01-02 * "Начало учёта"
  Assets:Broker  1000.00 TRY
  Equity:Opening

2025-02-01 * "Пополнение"
  Assets:Card    -200.00 TRY
  Assets:Broker   200.00 TRY

2025-02-24 * "Вывод"
  Assets:Broker   -50.00 TRY
  Assets:Card      50.00 TRY
`,
};
const quote = { account: "Assets:Broker", date: "2025-02-28", amount: "1210,45", currency: "TRY" };
const valuation = investmentValuationPreview(portfolio, quote);
assert.deepEqual(valuation, { bookBalance: "1150.00", currency: "TRY", actual: "1210.45", difference: "60.45" });
assert.equal(investmentValuationPreview(portfolio, { ...quote, amount: undefined }).difference, undefined);
const valued = investmentValuationCandidate(portfolio, quote, valuation.bookBalance);
assert.equal(valued.path, paths[2]);
assert.equal(valued.before, portfolio[paths[2]]);
assert.match(valued.after, /open Equity:Finance:Revaluation\n\n2025-02-28 \* "Переоценка инвестиций"\n  Assets:Broker  60\.45 TRY\n  Equity:Finance:Revaluation  -60\.45 TRY\n\n2025-03-01 balance Assets:Broker 1210\.45 TRY/);
const recorded = { ...portfolio, [paths[2]]: valued.after };
const snapshot = new BookSnapshot(recorded);
try {
  const amounts = day => snapshot.accountBalances(day).find(({ account }) => account === quote.account).amounts;
  assert.equal(amounts("2025-02-27")[0].number, "1150.00");
  assert.equal(amounts("2025-02-28")[0].number, "1210.45");
  assert.equal(snapshot.lastReconciliation("2025-02-28").date, "2025-02-28");
} finally {
  snapshot.free();
}
assert.throws(() => investmentValuationCandidate(recorded, quote, "1150.00"), /уже проверен/);
assert.throws(() => investmentValuationCandidate(portfolio, quote, "999"), /стоимость по книге изменилась/i);
assert.throws(() => validateBook({ ...recorded, [paths[2]]: recorded[paths[2]].replace("200.00 TRY", "210.00 TRY").replace("-200.00 TRY", "-210.00 TRY") }));
assert.throws(() => investmentValuationPreview(portfolio, { ...quote, account: "Assets:Card" }), /инвестиционного/);
assert.throws(() => investmentValuationPreview(portfolio, { ...quote, currency: "USD" }), /валюта/i);
assert.throws(() => investmentValuationPreview({
  ...portfolio, [paths[1]]: portfolio[paths[1]] + "2025-01-01 open Assets:Broker:Cash TRY\n",
}, quote), /вложенных/);
const withOtherCurrency = {
  ...portfolio,
  [paths[1]]: portfolio[paths[1]].replace("open Assets:Broker TRY", "open Assets:Broker TRY, USD"),
  [paths[2]]: portfolio[paths[2]] + '\n2025-02-21 * "Вторая валюта"\n  Assets:Broker  20 USD\n  Equity:Opening\n',
};
assert.throws(() => investmentValuationPreview(withOtherCurrency, quote), /одной валюте/);
const withCost = {
  ...portfolio,
  [paths[2]]: portfolio[paths[2]] + '\n2025-02-21 * "Лот"\n  Assets:Broker  1 TRY {1 USD}\n  Equity:Opening\n',
};
assert.throws(() => investmentValuationPreview(withCost, quote), /отдельных бумаг/);
const unchanged = investmentValuationCandidate(portfolio, { ...quote, amount: "1150" }, valuation.bookBalance);
assert.match(unchanged.after.slice(unchanged.before.length), /2025-03-01 balance Assets:Broker 1150 TRY/);
assert.doesNotMatch(unchanged.after.slice(unchanged.before.length), /Переоценка|open /);
const later = { ...quote, date: "2025-03-31", amount: "1200" };
const laterValuation = investmentValuationPreview(recorded, later);
const laterEdit = investmentValuationCandidate(recorded, later, laterValuation.bookBalance);
assert.equal(laterValuation.difference, "-10.45");
assert.equal(laterEdit.after.match(/open Equity:Finance:Revaluation/g).length, 1);
assert.match(laterEdit.after, /Assets:Broker  -10\.45 TRY\n  Equity:Finance:Revaluation  10\.45 TRY/);

const earlierBroker = directoryCandidate(recorded, {
  kind: "add", directory: "accounts", account: "Assets:BrokerTwo", name: "BrokerTwo",
  date: "2024-12-01", currencies: "TRY", investment: true,
});
const withEarlierBroker = { ...recorded, [earlierBroker.path]: earlierBroker.after };
const earlierQuote = { account: "Assets:BrokerTwo", date: "2024-12-31", amount: "20", currency: "TRY" };
const earlierValuation = investmentValuationPreview(withEarlierBroker, earlierQuote);
const earlierJournal = investmentValuationCandidate(withEarlierBroker, earlierQuote, earlierValuation.bookBalance);
assert.equal(earlierJournal.before, recorded[paths[2]]);
assert.ok(earlierJournal.after.startsWith(earlierJournal.before.replace(
  "2025-01-01 open Equity:Finance:Revaluation", "2024-12-31 open Equity:Finance:Revaluation",
)));
assert.equal(earlierJournal.after.match(/open Equity:Finance:Revaluation/g).length, 1);
assert.match(earlierJournal.after, /2025-01-01 balance Assets:BrokerTwo 20 TRY/);
const portfolios = { ...withEarlierBroker, [earlierJournal.path]: earlierJournal.after };
const portfolioBalances = inspect(portfolios).balances.rows;
assert.equal(portfolioBalances.find(([account]) => account === "Assets:BrokerTwo")[1].positions[0].units.number, "20");
assert.equal(portfolioBalances.find(([account]) => account === "Assets:Broker")[1].positions[0].units.number, "1210.45");
const fixedValuation = { ...withEarlierBroker, [paths[2]]: recorded[paths[2]].replace(
  "open Equity:Finance:Revaluation", "open Equity:Finance:Revaluation ; Owner annotation",
) };
assert.throws(() => investmentValuationCandidate(fixedValuation, earlierQuote, earlierValuation.bookBalance),
  /дату открытия и валюты/);
console.log("Проверены переоценка инвестиций, снятие и пополнение, контрольный остаток и повтор записи.");
