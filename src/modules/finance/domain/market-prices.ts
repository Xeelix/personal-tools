import type { CapitalEstimate } from "./ledger";
import { decimalSeparator, numberFormat } from "../locale";
import { decimalRatio, fxUnits, isRate, type DatedExchangeRate, type Ratio, type Rates } from "./rates";

export type Price = { date: string; currency: string; amount: { number: string; currency: string } };
export type CurrentPrice = { date: string; price: Price; source: "book" | "cache" } |
  { date: string; conflict: string; pair: [string, string] };
type SelectedPrice = { date: string; source: "book" | "cache"; factor: Ratio } |
  { conflict: string };

function pairOf(from: string, to: string): [string, string] {
  return from < to ? [from, to] : [to, from];
}

function numericKey(price: Price) {
  const [whole, fraction = ""] = price.amount.number.split(".");
  return JSON.stringify([price.date, price.currency, price.amount.currency, whole.replace(/^0+(?=\d)/, ""), fraction.replace(/0+$/, "")]);
}

export function withoutMonthlyPrices(prices: Price[], monthly: readonly Price[]) {
  const counts = new Map<string, number>();
  for (const price of monthly) {
    const key = numericKey(price);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return prices.filter(price => {
    const key = numericKey(price);
    const count = counts.get(key);
    if (!count) return true;
    counts.set(key, count - 1);
    return false;
  });
}

function factorOf(price: Price, from: string): Ratio {
  const { numerator, denominator } = decimalRatio(price.amount.number);
  return price.currency === from ? { numerator, denominator } : { numerator: denominator, denominator: numerator };
}

function sameFactor(a: Ratio, b: Ratio) {
  return a.numerator * b.denominator === b.numerator * a.denominator;
}

export function cacheRateAge(date: string, asOf: string) {
  if (date > asOf) return "future";
  return Date.parse(asOf) - Date.parse(date) > 3 * 86_400_000 ? "old" : "recent";
}

// Cache is dated and short-lived. A stored quote takes priority on the same day.
export function marketPrices(prices: readonly Price[], asOf: string, live: Rates) {
  const latest = new Map<string, CurrentPrice>();
  for (const price of prices) {
    if (price.date > asOf || price.currency === price.amount.currency || !/^[0-9]+(?:\.[0-9]+)?$/.test(price.amount.number)
        || !/[1-9]/.test(price.amount.number)) continue;
    const pair = pairOf(price.currency, price.amount.currency);
    const key = pair.join("/");
    const prior = latest.get(key);
    if (!prior || price.date > prior.date) {
      latest.set(key, { date: price.date, price, source: "book" });
    } else if (price.date === prior.date && "price" in prior &&
      !sameFactor(factorOf(price, pair[0]), factorOf(prior.price, pair[0]))) {
      latest.set(key, { date: price.date, conflict: price.date + " " + key, pair });
    }
  }
  for (const unit of fxUnits) {
    const rate = live[unit];
    if (!isRate(rate) || cacheRateAge(rate.date, asOf) !== "recent") continue;
    const key = pairOf("USD", unit).join("/");
    const prior = latest.get(key);
    if (prior && prior.date >= rate.date) continue;
    // Keep all digits supplied by the cache and expand scientific notation for Beancount.
    const { numerator, denominator } = decimalRatio(String(rate.value));
    const places = String(denominator).length - 1;
    const digits = String(numerator).padStart(places + 1, "0");
    const decimal = places ? digits.slice(0, -places) + "." + digits.slice(-places) : digits;
    if (places > 28 || digits.replace(/^0+/, "").length > 28) continue;
    latest.set(key, { date: rate.date, source: "cache",
      price: { date: rate.date, currency: "USD", amount: { number: decimal, currency: unit } },
    });
  }
  return latest;
}

export function selectPrice(prices: ReadonlyMap<string, CurrentPrice>, from: string, to: string): SelectedPrice | undefined {
  const selected = prices.get(pairOf(from, to).join("/"));
  if (!selected) return;
  return "conflict" in selected ? { conflict: selected.conflict } : {
    date: selected.date, source: selected.source, factor: factorOf(selected.price, from),
  };
}

export function exchangeMarketPrice(prices: ReadonlyMap<string, CurrentPrice>, from: string, to: string): DatedExchangeRate | undefined {
  const pair = selectPrice(prices, from, to);
  if (pair) return "conflict" in pair ? { conflicts: [pair.conflict] } : { factor: pair.factor, dates: [pair.date] };
  if (from === "USD" || to === "USD") return;
  const first = selectPrice(prices, from, "USD");
  const second = selectPrice(prices, "USD", to);
  const conflicts = [first, second].flatMap(price => price && "conflict" in price ? [price.conflict] : []);
  if (conflicts.length) return { conflicts };
  if (!first || !second || "conflict" in first || "conflict" in second) return;
  return {
    factor: { numerator: first.factor.numerator * second.factor.numerator, denominator: first.factor.denominator * second.factor.denominator },
    dates: [...new Set([first.date, second.date])].sort(),
  };
}

export function monthlyMarkets(prices: readonly Price[]) {
  const byMonth = new Map<string, Price[]>();
  for (const price of prices) {
    const month = price.date.slice(0, 7);
    const group = byMonth.get(month) ?? [];
    group.push(price);
    byMonth.set(month, group);
  }
  return [...byMonth].sort(([a], [b]) => b.localeCompare(a)).map(([month, group]) =>
    ({ month, market: marketPrices(group, month + "-01", {}) }));
}

export function exchangeMonthlyPrice(months: ReturnType<typeof monthlyMarkets>, from: string, to: string, day: string) {
  const monthOfOperation = day.slice(0, 7);
  for (const { month, market } of months) {
    if (month > monthOfOperation) continue;
    // Cross rates require both legs from one month.
    if (!selectPrice(market, from, to) && from !== "USD" && to !== "USD" &&
      (!selectPrice(market, from, "USD") || !selectPrice(market, "USD", to))) continue;
    const quote = exchangeMarketPrice(market, from, to);
    if (quote) return "conflicts" in quote ? quote : { month, market };
  }
  return undefined;
}

const wholeNumber = numberFormat();

export function formatUnits(number: string) {
  const parts = /^(-?)(\d+)(?:\.(\d+))?$/.exec(number);
  if (!parts) return number;
  const [, sign, integer, fraction] = parts;
  return (sign ? "−" : "") + wholeNumber.format(BigInt(integer)) + (fraction ? decimalSeparator() + fraction : "");
}

export function formatEstimate(value: string, currency: string) {
  const negative = value.startsWith("-");
  const digits = currency === "USDT" ? 4 : 2;
  const scale = 10n ** BigInt(digits);
  const { numerator, denominator } = decimalRatio(negative ? value.slice(1) : value);
  const units = (numerator * 2n * scale + denominator) / (2n * denominator);
  if (!units && numerator) return formatUnits(value);
  const fraction = String(units % scale).padStart(digits, "0").replace(/0+$/, "");
  return formatUnits((negative && units ? "-" : "") + (units / scale) + (fraction ? "." + fraction : ""));
}

/** Cash-flow expenses are stored as costs. Display their actual effect on money. */
export function formatCashFlowValue(value: string | undefined, currency: string, direction: "in" | "out", approximate: boolean) {
  if (value === undefined) return { text: "—" };
  const nonzero = /[1-9]/.test(value);
  const negative = direction === "out" ? !value.startsWith("-") : value.startsWith("-");
  const tone = nonzero ? "finance-amount-" + (negative ? "negative" : "positive") : undefined;
  const magnitude = formatEstimate(value.replace(/^-/, ""), currency);
  const sign = nonzero ? (negative ? "−" : "+") : "";
  return { tone, text: (approximate ? "≈ " : "") + sign + magnitude };
}

export function usesRates(total: CapitalEstimate) {
  return Boolean(total.monthlyRates?.length || total.usedDailyRates);
}

export function flowText(total: CapitalEstimate, currency: string) {
  if (total.value === undefined) return "—";
  const partial = total.missing.length || total.conflicts.length;
  return (partial || usesRates(total) ? "≈ " : "") + formatEstimate(total.value, currency);
}
