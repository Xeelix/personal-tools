import assert from "node:assert/strict";
import { loadLedger } from "../../scripts/load-ledger.mjs";

const engine = await loadLedger();
const { paths } = engine;
const { parseDailyCbr, fiatAverage, usdtAverage, closeMonths, fillHistory, historyRates } = engine;
const xmlRow = (code, nominal, value) =>
  `<Valute ID="test"><CharCode>${code}</CharCode><Nominal>${nominal}</Nominal><Value>${value}</Value></Valute>`;
assert.deepEqual(parseDailyCbr(
  '<ValCurs Date="29.02.2024">' + xmlRow("USD", 1, "80,00") + xmlRow("TRY", 10, "16,00") + "</ValCurs>",
  "2024-03-01",
), { RUB: { value: 80, date: "2024-02-29" }, TRY: { value: 50, date: "2024-02-29" } });
assert.deepEqual(closeMonths("2025-01-01", "2024-11"), ["2024-11", "2024-12"]);
assert.deepEqual(fiatAverage("2024-02", new Map([["2024-01-31", 80]]),
  new Map([["2024-01-31", 1.6]])), { RUB: 80, TRY: 50 });
assert.equal(usdtAverage("2024-02", new Map([["2024-02-01", 1]])), undefined);
const knownRates = engine.historyHeader + "\n2024-02-01 price USD 50 TRY\n"
  + "2024-02-01 price USD 80 RUB\n";
let requests = 0;
const testResponse = async (url) => {
  requests++;
  assert.match(url, /kraken/);
  const ohlc = Array.from({length: 30}, (_, i) => [
    Date.UTC(2024, 1, i + 1) / 1000, "0.5", "0.5", "0.5", "0.5", "0.5", "9", 1,
  ]);
  return new TextEncoder().encode(JSON.stringify({error: [], result: {USDTUSD: ohlc}})).buffer;
};
const completedRates = await fillHistory(knownRates, "2024-03-01", testResponse);
assert.deepEqual(completedRates.added, ["2024-02-01 price USD 2 USDT"]);
assert.equal(historyRates(completedRates.source).get("2024-02").USDT.value, 2);
assert.equal((await fillHistory(completedRates.source, "2024-03-01", testResponse)).source, completedRates.source);
assert.equal(requests, 1);
const failedRates = await fillHistory(knownRates, "2024-03-01", async () => { throw Error("offline"); });
assert.equal(failedRates.source, knownRates);
assert.match(failedRates.missing[0], /2024-02.*USDT/);
assert.equal(historyRates("2024-02-01 price USD 50 TRY").size, 0);
const cleanHeader = engine.historyHeader;
const firstDaySpot = "2024-02-01 price USD 51 TRY";
const cleanFebruary = cleanHeader + "\n2024-02-01 price USD 50.392222 TRY\n2024-02-01 price USD 80 RUB\n";
const mixed = firstDaySpot + "\n" + cleanFebruary + "2024-03-01 price USD 82 RUB\n";
assert.equal(historyRates(mixed).get("2024-02").TRY.value, 50.392222);
assert.throws(() => historyRates(mixed + "2024-02-01 price USD 51 TRY"), /разные средние/);
const inserted = await fillHistory(mixed.replaceAll("\n", "\r\n"), "2024-03-01", testResponse);
assert.ok(inserted.source.startsWith(firstDaySpot + "\r\n"));
assert.ok(inserted.source.includes("2024-02-01 price USD 2 USDT\r\n2024-03-01"));
assert.equal((await fillHistory(inserted.source, "2024-03-01", () => assert.fail())).source, inserted.source);
const spotAndHistory = "2024-02-01 price USD 1 USDT\n" + knownRates;
const collision = await fillHistory(spotAndHistory, "2024-03-01", testResponse);
assert.equal(collision.source, spotAndHistory);
assert.match(collision.missing.join(), /ручная/);

const typedHistory = [
  cleanHeader,
  "pushmeta origin: \"provider\"",
  "2024-02-01 price USD (1200 + 34.56) TRY",
  "  provider: \"quoted \\\"value\\\"; monthly\"",
  "popmeta origin:",
  "2024-02-01 price USD 1,234.56 RUB",
  "2024-02-01 price USD 2 XYZ",
  "  notes: \"multi-line",
  cleanHeader,
  "ends here\"",
  "2024-03-02 price USD 70 TRY",
  "",
].join("\r\n");
const typedRates = historyRates(typedHistory);
assert.equal(typedRates.get("2024-02").TRY.decimal, "1234.56");
assert.equal(typedRates.get("2024-02").RUB.decimal, "1234.56");
assert.equal(typedRates.has("2024-03"), false);
assert.equal(historyRates(typedHistory), typedRates);
assert.deepEqual(engine.monthlyPrices(typedHistory), [
  { date: "2024-02-01", currency: "USD", amount: { number: "1234.56", currency: "TRY" } },
  { date: "2024-02-01", currency: "USD", amount: { number: "1234.56", currency: "RUB" } },
]);
const typedInsertion = await fillHistory(typedHistory, "2024-03-01", testResponse);
assert.equal(typedInsertion.source, typedHistory + "2024-02-01 price USD 2 USDT\r\n");
assert.equal(historyRates(typedInsertion.source).get("2024-02").USDT.decimal, "2");
const conflictingTypedHistory = typedInsertion.source + "2024-02-01 price USD 1,235.56 RUB\r\n";
assert.throws(() => historyRates(conflictingTypedHistory), /разные средние/);
assert.deepEqual(engine.monthlyPrices(conflictingTypedHistory)
  .filter(price => price.amount.currency === "RUB").map(price => price.amount.number), ["1234.56", "1235.56"]);
const inverseManual = "2024-02-01 price USDT (1 / 2) USD\n  venue: \"manual\"\n" + knownRates;
const inverseCollision = await fillHistory(inverseManual, "2024-03-01", () => assert.fail("manual price needs no request"));
assert.deepEqual(inverseCollision.added, []);
assert.equal(inverseCollision.source, inverseManual);
assert.match(inverseCollision.missing.join(), /2024-02 · USDT .*ручная котировка/);

const exchange = {
  amount: "100", received: "4500", currency: "USD", receivedCurrency: "TRY", date: "2024-03-10",
};
const live = { TRY: { value: 50, date: "2024-03-08" }, RUB: { value: 80, date: "2024-03-09" } };
const past = historyRates(cleanFebruary);
const { exchangeQuote: quote, displayExchangeDifference: showDifference } = engine;
const loss = quote(exchange, "2024-03-10", live, past);
assert.equal(loss.rate, 45);
assert.equal(loss.comparison.rate, 50);
assert.deepEqual(loss.comparison.dates, ["2024-03-08"]);
assert.equal(loss.comparison.monthly, false);
assert.deepEqual(showDifference(loss.comparison.difference, 2), { sign: -1, text: "≈ 500" });
assert.deepEqual(showDifference(quote({ ...exchange, received: "5200" }, "2024-03-10", live, past).comparison.difference, 2),
  { sign: 1, text: "≈ 200" });
assert.deepEqual(showDifference(quote({ ...exchange, received: "5000" }, "2024-03-10", live, past).comparison.difference, 2),
  { sign: 0, text: "0" });
assert.deepEqual(quote(exchange, "2024-03-10", {}, past), { rate: 45 });
assert.deepEqual(quote({ ...exchange, date: "2024-03-07" }, "2024-03-10", live, past), { rate: 45 });
assert.deepEqual(quote({ ...exchange, date: "2024-02-29" }, "2024-03-10", live, past).comparison.dates, ["2024-02-01"]);
const cross = quote({ ...exchange, currency: "RUB", amount: "80", received: "45,5" }, "2024-03-10", live, past);
assert.deepEqual(showDifference(cross.comparison.difference, 2), { sign: -1, text: "≈ 4,5" });
assert.deepEqual(cross.comparison.dates, ["2024-03-08", "2024-03-09"]);
const reverse = quote({ ...exchange, currency: "TRY", receivedCurrency: "USD", amount: "4500", received: "100" }, "2024-03-10", live, past);
assert.deepEqual(showDifference(reverse.comparison.difference, 2), { sign: 1, text: "≈ 10" });
assert.equal(quote({ ...exchange, amount: "0" }, "2024-03-10", live, past), undefined);
const exact = quote({ ...exchange, amount: "9007199254740993", received: "9007199254740993,01" },
  "2024-03-10", { TRY: { value: 1, date: exchange.date } }, past);
assert.deepEqual(showDifference(exact.comparison.difference, 2), { sign: 1, text: "≈ 0,01" });
const preciseMonthly = historyRates(cleanHeader + "\n2024-02-01 price USD 1.000000000000000001 TRY");
const precise = quote({ ...exchange, date: "2024-02-29", amount: "9999999999999999", received: "9999999999999999" },
  "2024-03-10", live, preciseMonthly);
assert.equal(precise.comparison.monthly, true);
assert.deepEqual(showDifference(precise.comparison.difference, 2), { sign: -1, text: "≈ 0,01" });
assert.throws(() => historyRates(cleanHeader +
  "\n2024-02-01 price USD 1.000000000000000001 TRY\n2024-02-01 price USD 1 TRY"), /разные средние/);
const estimate = engine.estimateCapitalUsd({
  [paths[4]]: "",
  [paths[0]]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
  [paths[1]]: "2025-01-01 open Assets:Cash\n2025-01-01 open Equity:Opening",
  [paths[2]]: '2025-01-01 * "Начало"\n  Assets:Cash  510 TRY\n  Assets:Cash  20 RUB\n  Equity:Opening -510 TRY\n  Equity:Opening -20 RUB',
  [paths[3]]: "2025-01-01 price USD 80 RUB",
}, { TRY: { value: 51, date: "2025-01-01" } }, "2025-01-02");
assert.equal(Number(estimate), 10.25);
console.log("Проверены курсы ЦБ с номиналом, високосный месяц, пробелы, обновление без дублей и оценка WASM.");
