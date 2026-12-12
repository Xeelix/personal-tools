import assert from "node:assert/strict";
import { loadLedger } from "../../scripts/load-ledger.mjs";

const { paths, BookSnapshot, formatEstimate, exchangeQuote, historyRates, displayExchangeDifference } = await loadLedger();
const base = {
  [paths[4]]: "",
  [paths[0]]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
  [paths[1]]: "2025-01-01 open Assets:Cash\n2025-01-01 open Equity:Opening",
  [paths[2]]: `2025-03-01 * "Начало"
  Assets:Cash  50 TRY
  Assets:Cash  9007199254740993.01 USD
  Equity:Opening  -50 TRY
  Equity:Opening  -9007199254740993.01 USD
`,
  [paths[3]]: "",
};
const day = "2025-03-10";
const exchange = { date: day, currency: "USD", receivedCurrency: "TRY", amount: "100", received: "4900" };
const withPrices = (prices, test) => {
  const snapshot = new BookSnapshot({ ...base, [paths[3]]: prices });
  try { test(snapshot); }
  finally { snapshot.free(); }
};

assert.equal(formatEstimate("9007199254740993.01", "USD").replaceAll(/\s/g, ""), "9007199254740993,01");
assert.equal(formatEstimate("-0.005", "USD"), "−0,01");
assert.equal(formatEstimate("0.000012", "BTC"), "0,000012");

withPrices("2025-03-08 price TRY 0.02 USD", book => {
  const current = book.currentPrice("TRY", day, {});
  assert.equal(current.source, "book");
  assert.equal(current.date, "2025-03-08");
  assert.deepEqual(book.exchangePrice("USD", "TRY", day, {}), {
    factor: { numerator: 100n, denominator: 2n }, dates: ["2025-03-08"],
  });
  assert.equal(book.capitalUsd(day).value, "9007199254740994.01");
  const quote = exchangeQuote(exchange, day, {}, new Map(), (from, to, on) => book.exchangePrice(from, to, on, {}));
  assert.deepEqual(displayExchangeDifference(quote.comparison.difference, 2), { sign: -1, text: "≈ 100" });
});

withPrices([
  "2025-03-04 price USD 25 TRY", "2025-03-04 price TRY 0.03 USD",
  "2025-03-08 price USD 50 TRY", "2025-03-08 price TRY 0.02 USD",
  "2025-03-08 price USD 50 RUB", "2025-03-08 price RUB 0.03 USD",
].join("\n"), book => {
  assert.deepEqual(book.capitalUsd(day).conflicts, []);
  assert.equal(book.capitalUsd(day).value, "9007199254740994.01");
  assert.deepEqual(book.currentPrice("RUB", day, {}), { conflict: "2025-03-08 RUB/USD" });
  assert.deepEqual(book.exchangePrice("TRY", "USD", "2025-03-05", {}), { conflicts: ["2025-03-04 TRY/USD"] });
});

withPrices("2025-03-08 price USD 50 TRY\n2025-03-08 price TRY 0.03 USD", book => {
  const live = { TRY: { date: "2025-03-08", value: 55 } };
  assert.deepEqual(book.currentPrice("TRY", day, live), { conflict: "2025-03-08 TRY/USD" });
  assert.deepEqual(book.exchangePrice("TRY", "USD", day, live), { conflicts: ["2025-03-08 TRY/USD"] });
  assert.deepEqual(exchangeQuote(exchange, day, live, new Map(), (from, to, on) => book.exchangePrice(from, to, on, live)),
    { rate: 49, conflicts: ["2025-03-08 TRY/USD"] });
  assert.deepEqual(book.capitalUsd(day, live), {
    value: "9007199254740993.01", missing: [], conflicts: ["2025-03-08 TRY/USD"],
  });
  assert.equal(book.currentPrice("TRY", day, { TRY: { date: "2025-03-09", value: 50 } }).source, "cache");
});

withPrices("; Средние за закрытые месяцы · за 1 USD\n2025-02-01 price USD 50 TRY", book => {
  assert.equal(book.currentPrice("TRY", day, { TRY: { date: "2025-03-06", value: 50 } }), undefined);
  assert.deepEqual(book.capitalUsd(day), { value: "9007199254740994.01", missing: [], conflicts: [],
    monthlyRates: [{ currency: "TRY", month: "2025-02" }] });
});
withPrices([
  "2025-03-08 price USD 50 TRY", "2025-03-08 price TRY 0.03 USD",
  "; Средние за закрытые месяцы · за 1 USD", "2025-02-01 price USD 50 TRY",
].join("\n"), book => {
  assert.deepEqual(book.capitalUsd(day), {
    value: "9007199254740993.01", missing: [], conflicts: ["2025-03-08 TRY/USD"],
  });
});
withPrices([
  "2025-03-08 price USD 75 RUB",
  "; Средние за закрытые месяцы · за 1 USD",
  "2025-02-01 price USD 50 TRY", "2025-02-01 price USD 80 RUB",
].join("\n"), book => {
  const capital = book.capital(day, "RUB");
  assert.equal(capital.value, "675539944105574555.75");
  assert.deepEqual(capital.monthlyRates, [{ currency: "TRY", month: "2025-02" }]);
  assert.equal(capital.usedDailyRates, true);
});
withPrices("2025-02-01 price USD 50 TRY\n; Средние за закрытые месяцы · за 1 USD\n2025-02-01 price USD 50.00 TRY", book => {
  assert.equal(book.currentPrice("TRY", day, {}).source, "book");
});

const history = historyRates("2025-02-03 price USD 40 TRY\n; Средние за закрытые месяцы · за 1 USD\n2025-02-01 price USD 50 TRY");
const closed = exchangeQuote({ ...exchange, date: "2025-02-20" }, day, {}, history, () => assert.fail("дневная цена для закрытого месяца"));
assert.equal(closed.comparison.rate, 50);
assert.equal(closed.comparison.monthly, true);

console.log("Проверены единые дневные курсы, обратная цена офлайн, разногласия, приоритет актуальной цены и точные центы капитала.");
