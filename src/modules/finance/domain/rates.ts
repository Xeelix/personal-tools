import { decimalSeparator, numberFormat, tf } from "../locale";
import { isRecord, isList } from "../../../core/values";
import { ParsedLedger } from "@rustledger/wasm";
import { withSource } from "./ledger-source";

export const fxUnits = ["TRY", "RUB", "USDT"] as const;
export type FxUnit = typeof fxUnits[number];
export type Rate = { value: number; date: string };
export type Rates = Partial<Record<FxUnit, Rate>>;
type HistoryRates = Partial<Record<FxUnit, Rate & { decimal: string }>>;
export type RequestBytes = (url: string) => Promise<ArrayBuffer>;
export const cacheAge = 24 * 60 * 60 * 1000;
const cbr = "https://www.cbr.ru/scripts/";
const kraken = "https://api.kraken.com/0/public/OHLC?pair=USDTUSD&interval=1440";
const dayMs = 86_400_000;
const xml = new TextDecoder("windows-1251");
export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);
const shift = (day: string, offset: number) => utcDay(new Date(Date.parse(day) + offset * dayMs));
const positive = (value: number) => Number.isFinite(value) && value > 0;
const validDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day)
  && Number.isFinite(Date.parse(day)) && shift(day, 0) === day;

export function isRate(rate: unknown): rate is Rate {
  return isRecord(rate) && typeof rate.value === "number" && positive(rate.value)
    && typeof rate.date === "string" && validDay(rate.date);
}

function dateFromCbr(date: string) {
  return date.split(".").reverse().join("-");
}

function dateToCbr(date: string) {
  return date.split("-").reverse().join("/");
}

function unitPrice(row: string) {
  const value = Number(row.match(/<Value>([^<]+)<\/Value>/)?.[1].replace(",", "."));
  const nominal = Number(row.match(/<Nominal>([^<]+)<\/Nominal>/)?.[1]);
  if (!positive(value) || !positive(nominal)) throw Error(tf($ => $.rates.invalidBankOfRussiaQuote));
  return value / nominal;
}

export function parseDailyCbr(source: string, asOf: string): Rates {
  const date = dateFromCbr(source.match(/<ValCurs\s[^>]*\bDate="([^"]+)"/)?.[1] ?? "");
  if (!validDay(date) || date > asOf) throw Error(tf($ => $.rates.invalidBankOfRussiaDate));
  const rows = [...source.matchAll(/<Valute\s[^>]*>([\s\S]*?)<\/Valute>/g)];
  const usd = unitPrice(rows.find(([, row]) => row.includes("<CharCode>USD</CharCode>"))?.[1] ?? "");
  const tryRub = unitPrice(rows.find(([, row]) => row.includes("<CharCode>TRY</CharCode>"))?.[1] ?? "");
  return { RUB: { value: usd, date }, TRY: { value: usd / tryRub, date } };
}

export function parseCbrRange(source: string, from: string, through: string) {
  const root = source.match(/<ValCurs\s[^>]*>/)?.[0] ?? "";
  if (dateFromCbr(root.match(/DateRange1="([^"]+)"/)?.[1] ?? "") !== from
      || dateFromCbr(root.match(/DateRange2="([^"]+)"/)?.[1] ?? "") !== through
      || !source.includes("</ValCurs>")) throw Error(tf($ => $.rates.incompleteBankOfRussiaRange));
  const points = new Map<string, number>();
  for (const [, dateText, row] of source.matchAll(/<Record\s[^>]*\bDate="([^"]+)"[^>]*>([\s\S]*?)<\/Record>/g)) {
    const date = dateFromCbr(dateText);
    if (!validDay(date) || date < from || date > through || points.has(date))
      throw Error(tf($ => $.rates.invalidBankOfRussiaHistoryDate));
    points.set(date, unitPrice(row));
  }
  return points;
}

export function parseKraken(source: ArrayBuffer, today: string) {
  const json: unknown = JSON.parse(new TextDecoder().decode(source));
  const rows = isRecord(json) && isList(json.error) && !json.error.length && isRecord(json.result)
    ? Object.values(json.result).find(isList) : undefined;
  if (!rows) throw Error(tf($ => $.rates.emptyKrakenResponse));
  const points = new Map<string, number>();
  for (const row of rows) {
    if (!isList(row) || typeof row[0] !== "number" || !Number.isSafeInteger(row[0]) || Math.abs(row[0]) > 8.64e12
        || row[0] % 86400 !== 0 || typeof row[7] !== "number" || !Number.isSafeInteger(row[7])
        || (typeof row[4] !== "string" && typeof row[4] !== "number")) continue;
    const date = utcDay(new Date(row[0] * 1000));
    const close = Number(row[4]);
    if (date < today && positive(close) && row[7] > 0) points.set(date, 1 / close);
  }
  return points;
}

export async function latestRates(request: RequestBytes, today: string): Promise<Rates> {
  const results = await Promise.allSettled([
    request(cbr + "XML_daily.asp?date_req=" + encodeURIComponent(dateToCbr(today)))
      .then(bytes => parseDailyCbr(xml.decode(bytes), today)),
    request(kraken + "&since=" + Date.parse(shift(today, -5)) / 1000).then(bytes => {
      const [date, value] = [...parseKraken(bytes, today)].sort(([a], [b]) => b.localeCompare(a))[0] ?? [];
      return date && value ? { USDT: { date, value } } : {};
    }),
  ]);
  const rates: Rates = {};
  for (const result of results) if (result.status === "fulfilled") Object.assign(rates, result.value);
  return rates;
}

function monthBounds(month: string) {
  const first = month + "-01";
  if (!validDay(first)) throw Error(tf($ => $.rates.invalidMonth));
  return { first, last: shift(shift(first, 32).slice(0, 7) + "-01", -1) };
}

export function fiatAverage(month: string, usd: Map<string, number>, lira: Map<string, number>) {
  const { first, last } = monthBounds(month);
  let rub: number | undefined;
  let tryRub: number | undefined;
  let rubSum = 0;
  let trySum = 0;
  let count = 0;
  // A Bank of Russia rate applies until the next publication date, including weekends.
  for (let day = shift(first, -14); day <= last; day = shift(day, 1)) {
    rub = usd.get(day) ?? rub;
    tryRub = lira.get(day) ?? tryRub;
    if (day < first) continue;
    if (rub === undefined || tryRub === undefined) return undefined;
    rubSum += rub;
    trySum += rub / tryRub;
    count++;
  }
  return { RUB: rubSum / count, TRY: trySum / count };
}

export function usdtAverage(month: string, points: Map<string, number>) {
  const { first, last } = monthBounds(month);
  let total = 0;
  let count = 0;
  for (let day = first; day <= last; day = shift(day, 1)) {
    const close = points.get(day);
    if (close === undefined) return undefined;
    total += close;
    count++;
  }
  return total / count;
}

export function closeMonths(today: string, oldest?: string) {
  const last = shift(today.slice(0, 7) + "-01", -1).slice(0, 7);
  const months: string[] = [];
  for (let month = last; month >= (oldest ?? last); month = shift(month + "-01", -1).slice(0, 7)) {
    months.push(month);
  }
  return months.reverse();
}

export const historyHeader = "; Средние за закрытые месяцы · за 1 USD";

type HistoryRow = { index: number; date: string; unit: FxUnit; decimal: string };
type HistoryLayout = {
  header: number;
  offsets: number[];
  months: Map<string, HistoryRates>;
  rows: HistoryRow[];
  quotedPairs: Set<string>;
  conflict?: Error;
};

// The same price file may be used by the dashboard and the input modal.
let cachedLayout: { source: string; layout?: HistoryLayout; error?: Error } | undefined;

function priceComments(lines: string[]) {
  const comments = new Map<number, { start: number; text: string }>();
  let inString = false;
  for (const [index, line] of lines.entries()) {
    for (let start = 0; start < line.length; start++) {
      const char = line[start];
      if (inString && char === "\\") start++;
      else if (char === '"') inString = !inString;
      else if (!inString && char === ";") {
        comments.set(index, { start, text: line.slice(start + 1).trim() });
        break;
      }
    }
  }
  return comments;
}

function readHistoryLayout(source: string): HistoryLayout {
  const lines = source.split("\n");
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  const comments = priceComments(lines);
  const header = lines.findIndex((line, index) => {
    const comment = comments.get(index);
    return comment && !line.slice(0, comment.start).trim() && line.trim() === historyHeader;
  });
  const months = new Map<string, HistoryRates>();
  const rows: HistoryRow[] = [];
  const quotedPairs = new Set<string>();
  let conflict: Error | undefined;
  const ledger = new ParsedLedger(source);
  try {
    const [error] = ledger.getParseErrors();
    if (error) throw Error(tf($ => $.rates.invalidRatesFile, { detail: error.message }));
    for (const { kind, range } of ledger.getDocumentSymbols()) {
      if (kind !== "price") continue;
      const index = range.start_line;
      const start = offsets[index] + range.start_character;
      const end = range.end_line < offsets.length
        ? offsets[range.end_line] + range.end_character : source.length;
      // Symbol coordinates select the text; rustledger supplies its price
      // amount and currencies, including expressions and thousands separators.
      const price = withSource(source.slice(start, end), parsed => parsed.getParseErrors().length ? undefined
        : parsed.getDirectives().find(directive => directive.type === "price"));
      if (!price) throw Error(tf($ => $.rates.invalidPriceLine, { line: (index + 1) }));
      const { date, currency, amount } = price;
      const unit = fxUnits.find(key => key === (currency === "USD" ? amount.currency : currency));
      if (!unit || !date.endsWith("-01") || (currency !== "USD" && amount.currency !== "USD")) continue;
      quotedPairs.add(date + "/" + unit);
      if (currency !== "USD") continue;

      if (header < 0 || index <= header) continue;
      const rate = { date, value: Number(amount.number), decimal: amount.number };
      if (!isRate(rate)) continue;
      const month = date.slice(0, 7);
      const rates = months.get(month) ?? {};
      const prior = rates[unit];
      if (prior && normalizeDecimal(prior.decimal) !== normalizeDecimal(rate.decimal))
        conflict ??= Error(tf($ => $.rates.averageConflict, { month, currency: unit }));
      rates[unit] = rate;
      months.set(month, rates);
      rows.push({ index, date, unit, decimal: rate.decimal });
    }
    return { header, offsets, rows, months, quotedPairs, conflict };
  } finally {
    ledger.free();
  }
}

function historyLayout(source: string) {
  if (cachedLayout?.source === source) {
    if (cachedLayout.error) throw cachedLayout.error;
    if (cachedLayout.layout) return cachedLayout.layout;
  }
  try {
    const layout = readHistoryLayout(source);
    cachedLayout = { source, layout };
    return layout;
  } catch (error) {
    if (error instanceof Error) cachedLayout = { source, error };
    throw error;
  }
}

export function historyRates(source: string) {
  const layout = historyLayout(source);
  if (layout.conflict) throw layout.conflict;
  return layout.months;
}

export function monthlyPrices(source: string) {
  return historyLayout(source).rows.map(({ date, unit, decimal }) => ({
    date, currency: "USD", amount: { number: decimal, currency: unit },
  }));
}

export type Ratio = { numerator: bigint; denominator: bigint };
const differenceFormat = numberFormat();
type ExchangeQuote = {
  rate: number;
  comparison?: { rate: number; difference: Ratio; dates: string[]; monthly: boolean };
  conflicts?: string[];
};

type ExchangeAmounts = { amount: string; received: string; currency: string; receivedCurrency: string };

function normalizeDecimal(text: string) {
  const [whole, fraction = ""] = text.split(".");
  return whole.replace(/^0+(?=\d)/, "") + "." + fraction.replace(/0+$/, "");
}

export function decimalRatio(text: string): Ratio {
  // Live rate providers may return scientific notation when converted to a decimal string.
  const [mantissa, exponent = "0"] = text.replace(",", ".").split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const scale = fraction.length - Number(exponent);
  return {
    numerator: BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -scale)),
    denominator: 10n ** BigInt(Math.max(0, scale)),
  };
}

export function actualExchange(exchange: ExchangeAmounts) {
  const { currency, receivedCurrency } = exchange;
  const decimal = (text: string) => /^\d{1,16}(?:[.,]\d{1,10})?$/.test(text.trim())
    ? Number(text.trim().replace(",", ".")) : NaN;
  const sent = decimal(exchange.amount);
  const received = decimal(exchange.received);
  if (!positive(sent) || !positive(received) || !currency || !receivedCurrency || currency === receivedCurrency)
    return undefined;
  return { rate: received / sent };
}

export function exchangeQuote(
  exchange: ExchangeAmounts & { date: string },
  today: string,
  live: Rates,
  history: ReadonlyMap<string, HistoryRates>,
  dailyQuote?: (from: string, to: string, date: string) => DatedExchangeRate | undefined,
): ExchangeQuote | undefined {
  const actual = actualExchange(exchange);
  if (!actual) return undefined;
  const { currency, receivedCurrency, date } = exchange;
  if (!validDay(date) || date > today) return actual;
  const month = date.slice(0, 7);
  const monthly = month < today.slice(0, 7);
  if (!monthly && dailyQuote) {
    const daily = dailyQuote(currency, receivedCurrency, date);
    if (!daily) return actual;
    if ("conflicts" in daily) return { ...actual, conflicts: daily.conflicts };
    return compareExchange(exchange, actual.rate, daily.factor, daily.dates, false);
  }
  const rates = monthly ? history.get(month) : live;
  const dates = new Set<string>();
  const perDollar = (currency: string): (Rate & { decimal?: string }) | undefined => {
    if (currency === "USD") return { value: 1, date };
    const unit = fxUnits.find(unit => unit === currency);
    const rate = unit && rates?.[unit];
    if (!rate || !isRate(rate) || rate.date > date || (!monthly && rate.date < shift(date, -3))) return undefined;
    dates.add(rate.date);
    return rate;
  };
  const outgoing = perDollar(currency);
  const incoming = perDollar(receivedCurrency);
  if (!outgoing || !incoming) return actual;

  const from = decimalRatio((monthly && outgoing.decimal) || String(outgoing.value));
  const to = decimalRatio((monthly && incoming.decimal) || String(incoming.value));
  return compareExchange(exchange, actual.rate, {
    numerator: to.numerator * from.denominator,
    denominator: to.denominator * from.numerator,
  }, [...dates].sort(), monthly);
}

export type DatedExchangeRate = { factor: Ratio; dates: string[] } | { conflicts: string[] };

function compareExchange(exchange: ExchangeAmounts, actualRate: number, factor: Ratio, dates: string[], monthly: boolean): ExchangeQuote {
  const rate = Number(factor.numerator) / Number(factor.denominator);
  if (!positive(rate)) return { rate: actualRate };
  const sent = decimalRatio(exchange.amount.trim());
  const received = decimalRatio(exchange.received.trim());
  const expectedTop = sent.numerator * factor.numerator;
  const expectedBottom = sent.denominator * factor.denominator;
  return {
    rate: actualRate,
    comparison: {
      rate,
      difference: {
        numerator: received.numerator * expectedBottom - expectedTop * received.denominator,
        denominator: received.denominator * expectedBottom,
      },
      dates,
      monthly,
    },
  };
}

export function displayExchangeDifference({ numerator, denominator }: Ratio, places: 2 | 4) {
  const sign = numerator < 0n ? -1 : numerator > 0n ? 1 : 0;
  const scale = 10n ** BigInt(places);
  const magnitude = (numerator * BigInt(sign)) * scale;
  const rounded = (magnitude * 2n + denominator) / (2n * denominator);
  const integral = differenceFormat.format(rounded / scale);
  const decimal = String(rounded % scale).padStart(places, "0").replace(/0+$/, "");
  const separator = decimalSeparator();
  const amount = decimal ? integral + separator + decimal : integral;
  return { sign, text: !sign ? "0" : rounded === 0n ? "< 0" + separator + "0".repeat(places - 1) + "1" : "≈ " + amount };
}

export function historyPlan(source: string, today: string) {
  const layout = historyLayout(source);
  if (layout.conflict) throw layout.conflict;
  const known = layout.months;
  const missing: string[] = [];
  const requested = new Map<string, FxUnit[]>();
  const months = closeMonths(today, [...known.keys()].sort()[0]);
  for (const month of months) {
    const units: FxUnit[] = [];
    for (const unit of fxUnits) {
      if (known.get(month)?.[unit]) continue;
      if (layout.quotedPairs.has(month + "-01/" + unit))
        missing.push(tf($ => $.rates.manualQuoteExists, { month, currency: unit }));
      else units.push(unit);
    }
    if (units.length) requested.set(month, units);
  }
  return { layout, requested, missing, months };
}

export async function fillHistory(source: string, today: string, request: RequestBytes) {
  const { layout, requested, missing } = historyPlan(source, today);
  const added: string[] = [];
  if (!requested.size) return { source, added, missing };
  const fiat = [...requested].filter(([, units]) => units.some(unit => unit !== "USDT")).map(([month]) => month);
  const range = async (id: string) => {
    const from = shift(monthBounds(fiat[0]).first, -14);
    const through = monthBounds(fiat[fiat.length - 1]).last;
    const query = new URLSearchParams({
      date_req1: dateToCbr(from), date_req2: dateToCbr(through), VAL_NM_RQ: id,
    });
    return parseCbrRange(xml.decode(await request(cbr + "XML_dynamic.asp?" + query.toString())), from, through);
  };
  const [usd, lira, tether] = await Promise.allSettled([
    fiat.length ? range("R01235") : Promise.resolve(new Map<string, number>()),
    fiat.length ? range("R01700J") : Promise.resolve(new Map<string, number>()),
    [...requested.values()].some(units => units.includes("USDT"))
      ? request(kraken).then(bytes => parseKraken(bytes, today))
      : Promise.resolve(new Map<string, number>()),
  ]);
  const additions = new Map<number, string[]>();
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  for (const [month, units] of requested) {
    const averages: Partial<Record<FxUnit, number>> = usd.status === "fulfilled" && lira.status === "fulfilled"
      ? fiatAverage(month, usd.value, lira.value) ?? {} : {};
    if (tether.status === "fulfilled") averages.USDT = usdtAverage(month, tether.value);
    const date = month + "-01";
    for (const unit of units) {
      const value = averages[unit];
      if (value === undefined) {
        const provider = unit === "USDT" ? "Kraken" : tf($ => $.rates.bankOfRussia);
        missing.push(tf($ => $.rates.incompleteProviderData, { month, currency: unit, provider }));
      } else {
        const next = layout.rows.find(row => row.index > layout.header && layout.header >= 0 &&
          (row.date > date || row.date === date && fxUnits.indexOf(row.unit) > fxUnits.indexOf(unit)));
        const at = next ? layout.offsets[next.index] : source.length;
        const group = additions.get(at) ?? [];
        group.push(date + " price USD " + value.toFixed(6).replace(/\.?0+$/, "") + " " + unit);
        additions.set(at, group);
        added.push(group[group.length - 1]);
      }
    }
  }
  if (!added.length) return { source, added, missing };
  let result = source;
  for (const [at, group] of [...additions].sort(([a], [b]) => b - a)) {
    if (at === source.length && layout.header < 0) group.unshift(historyHeader);
    const separator = at === source.length && source && !source.endsWith("\n") ? newline : "";
    result = result.slice(0, at) + separator + group.join(newline) + newline + result.slice(at);
  }
  return { source: result, added, missing };
}
