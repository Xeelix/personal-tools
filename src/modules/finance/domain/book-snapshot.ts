import type { Appearance } from "./appearance";
import { tf } from "../locale";
import { Ledger, ParsedLedger, validateWithHost, type ValidationResult, type AmountValue, type CellValue, type EditorRange, type QueryResult } from "@rustledger/wasm";
import { bookPaths, directoryRoots, bookPathsList, type ActiveBookPaths, type Book } from "./book";
import { projectHistoryPostings, readHistoryColors, summarizeHistory, type HistoryColors, type HistoryKind, type HistorySummary } from "./history";
import { findLastReconciliation, type LastReconciliation } from "./last-reconciliation";
import { decimalRatio, monthlyPrices, type Rates, type Ratio } from "./rates";
import { exchangeMarketPrice, exchangeMonthlyPrice, marketPrices, monthlyMarkets, selectPrice, withoutMonthlyPrices, type CurrentPrice, type Price } from "./market-prices";

function missingInclude(main: string, selected: ActiveBookPaths) {
  const { main: root } = selected;
  const required = bookPathsList(selected).slice(1);
  const seen = new Set<string>();
  // Empty children make these reads direct dependencies of main. The full
  // book below still handles validation, booking, prices and source locations.
  const result: ValidationResult = validateWithHost({
    readFile(path: string) {
      if (path === root) return main;
      if (!required.includes(path)) return null;
      seen.add(path);
      return "";
    },
  }, root);
  const missing = required.find(path =>
    !seen.has(path) || result.errors.some(error => error.code === "E0004" && error.file === path));
  return missing;
}

export function openBook(files: Book) {
  const selected = bookPaths(files);
  const missing = missingInclude(files[selected.main], selected);
  if (missing) throw Error(tf($ => $.book.requiredInclude, {
    path: missing.slice(selected.main.lastIndexOf("/") + 1),
  }));
  return Ledger.fromFiles(files, selected.main);
}

export function assertValid(ledger: Ledger) {
  if (!ledger.isValid()) throw Error(ledger.getErrors().map(error => error.message).join("\n"));
}

export function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0, 10) === date;
}

function dateLiteral(date: string) {
  if (!validDate(date)) throw Error(tf($ => $.validation.invalidDate));
  return date;
}

function checkPeriod(from: string, through: string) {
  dateLiteral(from);
  dateLiteral(through);
  if (from > through) throw Error(tf($ => $.book.query.invalidRange));
}

function literal(text: string) {
  if (/["\r\n]/.test(text)) throw Error(tf($ => $.book.query.invalidFilterValue));
  return '"' + text + '"';
}

// BQL preserves backslashes in string literals. Hex escapes keep text
// literal in the regex as well as inside the surrounding BQL string.
function searchLiteral(text: string) {
  return literal(text.toLowerCase().replace(/[\\.^$|?*+()[\]{}"\x00-\x1f]/g,
    char => "\\x" + char.charCodeAt(0).toString(16).padStart(2, "0")));
}

function query(ledger: Ledger, sql: string): QueryResult {
  const result = ledger.query(sql);
  if (!result.columns.length) throw Error(result.errors.map(error => error.message).join("\n") || tf($ => $.book.query.emptyResult));
  return result;
}

function stringValue(value: CellValue): string | null {
  return typeof value === "string" ? value : null;
}

function record(value: CellValue) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, CellValue> : null;
}

export function accountOpenMetadata(value: CellValue) {
  return record(record(value)?.meta ?? null);
}

function amountValue(value: CellValue): AmountValue | null {
  const item = record(value);
  if (typeof item?.number !== "string" || typeof item.currency !== "string") return null;
  return { number: item.number, currency: item.currency };
}

export type AccountInfo = Appearance & {
  account: string;
  opened: string | null;
  closed: string | null;
  currencies: string[];
  label: string;
  archived: boolean;
  investment: boolean;
  declaration?: { path: string; line: number };
};
export type AccountCatalog = { accounts: AccountInfo[]; currencies: string[] };
export type HistoryFilter = {
  from?: string;
  through?: string;
  account?: string;
  category?: string;
  search?: string;
  kind?: HistoryKind;
  order?: "newest" | "oldest";
};
export type HistoryCursor = Readonly<{ date: string; path: string; line: number; id: number }>;
export type HistoryEntry = HistoryCursor & {
  flag: string;
  payee: string;
  narration: string;
  postings: { account: string; number: string | null; currency: string | null }[];
};
export type HistoryFeedEntry = HistoryEntry & { summary: HistorySummary };
export type HistoryPage = { entries: HistoryFeedEntry[]; next?: HistoryCursor };
export type CapitalEstimate = {
  value?: string;
  missing: string[];
  conflicts: string[];
  monthlyRates?: readonly { currency: string; month: string }[];
  usedDailyRates?: boolean;
};
export type AccountBalance = { account: string; amounts: AmountValue[] };
export type CashFlowEstimate = CapitalEstimate & { missingDates: ReadonlyMap<string, readonly string[]> };
export type PeriodCashFlow = { income: CashFlowEstimate; expenses: CashFlowEstimate };
// Cash-flow widget; both totals already use the report's valuation and sign convention.
export function netCashFlow({ income, expenses }: PeriodCashFlow): string | undefined {
  if ([income, expenses].some(total => total.missing.length || total.conflicts.length)
      || income.value === undefined || expenses.value === undefined) return;
  const a = decimalRatio(income.value);
  const b = decimalRatio(expenses.value);
  const denominator = a.denominator > b.denominator ? a.denominator : b.denominator;
  return decimalText({ denominator, numerator: a.numerator * (denominator / a.denominator) - b.numerator * (denominator / b.denominator) });
}

type AmountsByDay = Map<string, AmountValue[]>;
type DatedCashFlow = { income: AmountsByDay; expenses: AmountsByDay };

function historySelection(filter: HistoryFilter) {
  const { from, through, account, category, kind } = filter;
  const search = filter.search?.trim().toLowerCase() || undefined;
  return { from, through, account, category, kind, search };
}

function decimalText({ numerator, denominator }: Ratio) {
  const sign = numerator < 0n ? "-" : "";
  const absolute = numerator < 0n ? -numerator : numerator;
  const fraction = String(absolute % denominator).padStart(String(denominator).length - 1, "0").replace(/0+$/, "");
  return sign + absolute / denominator + (fraction ? "." + fraction : "");
}

export function groupAmounts(amounts: readonly AmountValue[]) {
  const totals = new Map<string, Ratio>();
  for (const { number, currency } of amounts) {
    const next = decimalRatio(number);
    const previous = totals.get(currency);
    if (!previous) totals.set(currency, next);
    else {
      const denominator = previous.denominator > next.denominator ? previous.denominator : next.denominator;
      totals.set(currency, { denominator, numerator: previous.numerator * (denominator / previous.denominator)
        + next.numerator * (denominator / next.denominator) });
    }
  }
  return [...totals].map(([currency, total]) => ({ currency, number: decimalText(total) }));
}

function nonzero(number: string) {
  return /[1-9]/.test(number);
}

function opposite(number: string) {
  return number.startsWith("-") ? number.slice(1) : "-" + number;
}

function balanceAmounts(inventory: CellValue) {
  const positions = record(inventory)?.positions;
  return (Array.isArray(positions)
    ? positions.map(position => amountValue(record(position)?.units ?? null))
    : [amountValue(inventory)]).filter((amount): amount is AmountValue => amount !== null);
}

// The valuation ledger contains only the quotes eligible on the valuation day.
// This keeps future prices, expired cached quotes and conflicting pairs out of BQL.
function estimateAmounts(amounts: AmountValue[], currency: string, date: string,
  market: ReadonlyMap<string, CurrentPrice>, blocked = new Set<string>()): CapitalEstimate {
  if (!amounts.length) return { value: "0", missing: [], conflicts: [] };
  if (amounts.length === 1 && amounts[0].currency === currency)
    return { value: amounts[0].number, missing: [], conflicts: [] };

  const quotes = [...market.values()].flatMap(selection => "price" in selection ? [selection.price] : []);
  const conflicts = new Set<string>();
  const postings: string[] = [];
  const units = new Set<string>();
  for (const { number, currency: unit } of amounts) {
    const selected = selectPrice(market, unit, currency);
    if (selected && "conflict" in selected) {
      conflicts.add(selected.conflict);
      blocked.add(unit);
      continue;
    }
    units.add(unit);
    postings.push(`  Assets:Valuation  ${number} ${unit}\n  Equity:Valuation  ${opposite(number)} ${unit}`);
  }
  if (!postings.length) return { missing: [], conflicts: [...conflicts].sort() };

  const source = [
    "0001-01-01 open Assets:Valuation", "0001-01-01 open Equity:Valuation",
    ...quotes.map(({ date, currency, amount }) => `${date} price ${currency} ${amount.number} ${amount.currency}`),
    date + ' * "Оценка"', ...postings,
  ].join("\n");
  const valuation = Ledger.fromFiles({ "valuation.beancount": source }, "valuation.beancount");
  try {
    const inventory = query(valuation, `SELECT CONVERT(SUM(position), ${literal(currency)}, ${date})
      WHERE account = 'Assets:Valuation'`).rows[0]?.[0] ?? null;
    const missing = new Set<string>();
    let value: string | undefined;
    for (const amount of balanceAmounts(inventory)) {
      if (amount.currency === currency) value = amount.number;
      else if (nonzero(amount.number)) missing.add(amount.currency);
    }

    if (value === undefined && [...units].some(unit => !missing.has(unit))) value = "0";

    // A conflicting cross quote can prevent conversion of an otherwise priced holding.
    for (const unit of missing) {
      const related = new Set([unit]);
      let count = 0;
      while (related.size !== count) {
        count = related.size;
        for (const quote of quotes) {
          const from = quote.currency;
          const to = quote.amount.currency;
          if (from === currency || to === currency) continue;
          if (related.has(from) || related.has(to)) {
            related.add(from);
            related.add(to);
          }
        }
      }
      for (const selection of market.values()) {
        if (!("conflict" in selection)) continue;
        const [from, to] = selection.pair;
        const leadsToTarget = (unit: string) => unit === currency || Boolean(selectPrice(market, unit, currency));
        if (related.has(from) && leadsToTarget(to) || related.has(to) && leadsToTarget(from)) {
          conflicts.add(selection.conflict);
          blocked.add(unit);
        }
      }
    }
    const usedDailyRates = [...units].some(unit => unit !== currency && !missing.has(unit));
    return { value, missing: [...missing].sort(), conflicts: [...conflicts].sort(), ...(usedDailyRates && { usedDailyRates }) };
  } finally {
    valuation.free();
  }
}

class MonthlyValuation {
  private readonly groups = new Map<string, { amounts: AmountValue[]; market: ReadonlyMap<string, CurrentPrice> }>();
  private readonly conflicts = new Set<string>();

  constructor(private readonly markets: ReturnType<typeof monthlyMarkets>, private readonly target: string) {}

  convert(amount: AmountValue, day: string): boolean {
    if (amount.currency === this.target) return false;
    const quote = exchangeMonthlyPrice(this.markets, amount.currency, this.target, day);
    if (!quote) return false;
    if ("conflicts" in quote) {
      for (const conflict of quote.conflicts) this.conflicts.add(conflict);
    } else {
      const { month, market } = quote;
      const group = this.groups.get(month) ?? { amounts: [], market };
      group.amounts.push(amount);
      this.groups.set(month, group);
    }
    return true;
  }

  combine(daily: CapitalEstimate, day: string): CapitalEstimate {
    if (!this.groups.size && !this.conflicts.size) return daily;
    const conflicts = new Set([...daily.conflicts, ...this.conflicts]);
    const missing = new Set(daily.missing);
    const converted: AmountValue[] = [];
    const monthlyRates: { currency: string; month: string }[] = [];
    if (daily.value !== undefined) converted.push({ currency: this.target, number: daily.value });
    for (const [month, { amounts, market }] of [...this.groups].sort(([a], [b]) => a.localeCompare(b))) {
      const estimate = estimateAmounts(amounts, this.target, month + "-01", market);
      if (estimate.value !== undefined) converted.push({ currency: this.target, number: estimate.value });
      for (const conflict of estimate.conflicts) conflicts.add(conflict);
      for (const unit of estimate.missing) missing.add(unit);
      for (const currency of [...new Set(amounts.map(amount => amount.currency))].sort()) {
        if (!estimate.missing.includes(currency)) monthlyRates.push({ currency, month });
      }
    }
    const total = converted.length ? estimateAmounts(converted, this.target, day, new Map()).value : undefined;
    const value = monthlyRates.length && total?.includes(".") ? total.replace(/\.?0+$/, "") : total;
    return { ...daily, value, missing: [...missing].sort(), conflicts: [...conflicts].sort(),
      ...(monthlyRates.length > 0 && { monthlyRates }) };
  }
}

function setCached<K, V>(cache: Map<K, V>, key: K, value: V) {
  if (cache.size === 32) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

export class BookSnapshot {
  readonly errors;
  private readonly ledger;
  private readonly files;
  private readonly balanceCache = new Map<string, QueryResult>();
  private readonly accountBalanceCache = new Map<string, AccountBalance[]>();
  private readonly holdingsCache = new Map<string, AmountValue[]>();
  private readonly datedCashFlowCache = new Map<string, DatedCashFlow>();
  private readonly categoryCache = new Map<string, ReadonlyMap<string, CashFlowEstimate>>();
  private readonly cashFlowCache = new Map<string, PeriodCashFlow>();
  private readonly reconciliationCache = new Map<string, LastReconciliation | undefined>();
  private readonly expenseCache = new Map<string, HistoryEntry[]>();
  private readonly accountMonthsCache = new Map<string, readonly string[]>();
  private historyColorsCache?: HistoryColors;
  private historyKinds?: Map<number, HistoryKind>;
  private readonly historyCache = new Map<string, HistoryPage>();
  private readonly historyCashFlowCache = new Map<string, PeriodCashFlow>();
  private readonly estimateCache = new Map<string, CapitalEstimate>();
  private readonly cursors = new WeakMap<HistoryCursor, string>();
  private readonly sourceRanges = new Map<string, { lines: string[]; ranges: Map<number, EditorRange> }>();
  private accountCatalog?: AccountCatalog;
  private bookPrices?: Price[];
  private dailyPrices?: Price[];
  private monthlyQuotes?: Price[];
  private monthlyMarket?: ReturnType<typeof monthlyMarkets>;
  private readonly marketCache = new Map<string, Map<string, CurrentPrice>>();

  constructor(files: Book) {
    this.files = { ...files };
    this.ledger = openBook(this.files);
    this.errors = this.ledger.getErrors();
  }

  free() {
    this.ledger.free();
    this.balanceCache.clear();
    this.accountBalanceCache.clear();
    this.holdingsCache.clear();
    this.datedCashFlowCache.clear();
    this.cashFlowCache.clear();
    this.categoryCache.clear();
    this.expenseCache.clear();
    this.accountMonthsCache.clear();
    this.reconciliationCache.clear();
    this.historyCache.clear();
    this.historyCashFlowCache.clear();
    this.historyKinds = undefined;
    this.historyColorsCache = undefined;
    this.estimateCache.clear();
    this.marketCache.clear();
    this.dailyPrices = undefined;
    this.monthlyQuotes = undefined;
    this.monthlyMarket = undefined;
    this.sourceRanges.clear();
    this.accountCatalog = undefined;
    this.bookPrices = undefined;
  }

  balances(asOf: string) {
    const cached = this.balanceCache.get(asOf);
    if (cached) return cached;
    const result = query(this.ledger,
      "SELECT account, SUM(position) WHERE date <= " + dateLiteral(asOf) + " GROUP BY account");
    return setCached(this.balanceCache, asOf, result);
  }

  accountBalances(asOf: string): AccountBalance[] {
    const cached = this.accountBalanceCache.get(asOf);
    if (cached) return cached;
    const day = dateLiteral(asOf);
    const { rows } = query(this.ledger,
      `SELECT account, currency, SUM(number) WHERE date <= ${day} GROUP BY account, currency ORDER BY account, currency`);
    const balances = new Map<string, AccountBalance>();
    for (const [account, currency, number] of rows) {
      if (typeof account !== "string" || typeof currency !== "string" || typeof number !== "string")
        throw Error(tf($ => $.book.query.invalidBalance));
      const balance = balances.get(account) ?? { account, amounts: [] };
      balance.amounts.push({ currency, number });
      balances.set(account, balance);
    }
    return setCached(this.accountBalanceCache, day, [...balances.values()]);
  }

  prices() {
    return this.bookPrices ??= query(this.ledger, "SELECT date, currency, amount FROM #prices").rows
      .flatMap(([date, currency, value]) => {
        const amount = amountValue(value);
        return typeof date === "string" && typeof currency === "string" && amount
          ? [{ date, currency, amount }] : [];
      });
  }

  catalog(): AccountCatalog {
    if (this.accountCatalog) return this.accountCatalog;
    const currencies = new Set(this.ledger.getOptions().operating_currencies);
    const { rows } = query(this.ledger, "SELECT account, OPEN_DATE(account), CLOSE_DATE(account), currencies, open FROM #accounts");
    const accounts = rows.map(([account, opened, closed, units, open]) => {
      if (typeof account !== "string") throw Error(tf($ => $.book.query.invalidAccount));
      const permitted = Array.isArray(units) ? (units as CellValue[]).filter((unit): unit is string => typeof unit === "string") : [];
      for (const unit of permitted) currencies.add(unit);
      const meta = accountOpenMetadata(open);
      return {
        account,
        opened: stringValue(opened),
        closed: stringValue(closed),
        currencies: permitted,
        label: stringValue(meta?.name ?? null)?.trim() || account.split(":").at(-1) || account,
        ...(typeof meta?.icon === "string" && { icon: meta.icon }),
        ...(typeof meta?.color === "string" && { color: meta.color }),
        archived: meta?.archived === true,
        investment: account.startsWith("Assets:") && meta?.investment === true,
        declaration: typeof meta?.filename === "string" && typeof meta.lineno === "number" && meta.filename in this.files
          ? { path: meta.filename, line: meta.lineno } : undefined,
      };
    });
    for (const statement of ["SELECT name FROM #commodities", "SELECT DISTINCT currency"]) {
      for (const [unit] of query(this.ledger, statement).rows) if (typeof unit === "string") currencies.add(unit);
    }
    for (const price of this.prices()) {
      currencies.add(price.currency);
      currencies.add(price.amount.currency);
    }
    return this.accountCatalog = { accounts, currencies: [...currencies].sort() };
  }

  historyColors() {
    return this.historyColorsCache ??= readHistoryColors(this.files[bookPaths(this.files).main]);
  }

  history(filter: HistoryFilter = {}, cursor?: HistoryCursor, limit = 50): HistoryPage {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error(tf($ => $.book.query.invalidJournalPageSize));
    const selection = historySelection(filter);
    const { kind } = selection;
    const { order = "newest" } = filter;
    const queryKey = JSON.stringify([selection, order]);
    if (cursor && this.cursors.get(cursor) !== queryKey) throw Error(tf($ => $.book.query.staleJournalPage));
    const key = JSON.stringify([queryKey, cursor, limit]);
    const cached = this.historyCache.get(key);
    if (cached) return cached;
    const conditions = ["type = 'transaction'", ...this.historyConditions(selection)];
    const oldest = order === "oldest";
    const earlier = oldest ? " > " : " < ";
    const direction = oldest ? " ASC" : " DESC";
    if (cursor) {
      const date = dateLiteral(cursor.date);
      const path = literal(cursor.path);
      conditions.push("(date" + earlier + date + " OR (date = " + date
        + " AND (filename > " + path + " OR (filename = " + path
        + " AND (lineno" + earlier + cursor.line + " OR (lineno = " + cursor.line
        + " AND id" + earlier + cursor.id + "))))))");
    }
    const statement = "SELECT id, filename, lineno, date, flag, payee, narration FROM #entries WHERE "
      + conditions.join(" AND ") + " ORDER BY date" + direction + ", filename ASC, lineno" + direction + ", id" + direction;
    let rows: CellValue[][];
    if (kind) {
      rows = [];
      for (const row of query(this.ledger, statement).rows) {
        const id = row[0];
        if (this.matchesHistoryKind(id, kind)) rows.push(row);
        if (rows.length > limit) break;
      }
    } else {
      rows = query(this.ledger, statement + " LIMIT " + (limit + 1)).rows;
    }
    const entries = this.historyFeedEntries(rows.slice(0, limit));
    let next: HistoryCursor | undefined;
    if (rows.length > limit) {
      const { id, path, date, line } = entries[entries.length - 1];
      next = Object.freeze({ id, path, date, line });
      this.cursors.set(next, queryKey);
    }
    return setCached(this.historyCache, key, { entries, next });
  }

  private historyConditions({ from, through, account, category, search }: ReturnType<typeof historySelection>) {
    if (from && through) checkPeriod(from, through);
    const conditions: string[] = [];
    if (from) conditions.push("date >= " + dateLiteral(from));
    if (through) conditions.push("date <= " + dateLiteral(through));
    for (const name of [account, category]) if (name) conditions.push(literal(name) + " IN accounts");
    if (search) {
      const pattern = searchLiteral(search);
      const names = this.catalog().accounts.filter(item => item.label.toLowerCase().includes(search));
      const alternatives = ["LOWER(payee) ~ " + pattern, "LOWER(narration) ~ " + pattern,
        "LOWER(STR(accounts)) ~ " + pattern, ...names.map(item => literal(item.account) + " IN accounts")];
      conditions.push("(" + alternatives.join(" OR ") + ")");
    }
    return conditions;
  }

  private matchesHistoryKind(id: CellValue, kind: HistoryKind) {
    const kinds = this.historyKinds ??= this.indexHistoryKinds();
    return typeof id === "number" && (kinds.get(id) ?? "other") === kind;
  }

  private projectHistory(where = "") {
    return projectHistoryPostings(query(this.ledger,
      "SELECT id, account, number, currency, cost IS NOT NULL, price.currency" + where).rows);
  }

  private indexHistoryKinds() {
    const kinds = new Map<number, HistoryKind>();
    for (const [id, postings] of this.projectHistory()) kinds.set(id, summarizeHistory(postings).kind);
    return kinds;
  }

  private historyFeedEntries(rows: CellValue[][]): HistoryFeedEntry[] {
    const entries = this.historyAddresses(rows);
    if (!entries.length) return [];
    const postings = this.projectHistory(" WHERE id IN (" + entries.map(entry => entry.id).join(", ") + ")");
    return entries.map(entry => {
      const projected = postings.get(entry.id) ?? [];
      return {
        ...entry,
        postings: projected.map(({ account, number, currency }) => ({ account, number, currency })),
        summary: summarizeHistory(projected),
      };
    });
  }

  private historyAddresses(rows: CellValue[][]): HistoryEntry[] {
    return rows.map(([id, path, line, date, flag, payee, narration]): HistoryEntry => {
      if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof path !== "string"
        || typeof line !== "number" || !Number.isSafeInteger(line) || typeof date !== "string")
        throw Error(tf($ => $.book.query.invalidTransactionLocation));
      return {
        id, path, line, date, flag: stringValue(flag) ?? "", payee: stringValue(payee) ?? "",
        narration: stringValue(narration) || stringValue(payee) || "Операция", postings: [],
      };
    });
  }

  private historyEntries(rows: CellValue[][]): HistoryEntry[] {
    const entries = this.historyAddresses(rows);
    if (entries.length) {
      const byId = new Map(entries.map(entry => [entry.id, entry]));
      const { rows: postings } = query(this.ledger, "SELECT id, account, number, currency WHERE id IN (" + [...byId.keys()].join(", ") + ")");
      for (const [id, account, number, currency] of postings) {
        if (typeof id === "number" && typeof account === "string")
          byId.get(id)?.postings.push({ account, number: stringValue(number), currency: stringValue(currency) });
      }
    }
    return entries;
  }

  lastReconciliation(asOf: string): LastReconciliation | undefined {
    const day = dateLiteral(asOf);
    if (this.reconciliationCache.has(day)) return this.reconciliationCache.get(day);
    return setCached(this.reconciliationCache, day, findLastReconciliation(this.ledger, this.files, day));
  }

  latestExpenses(from: string, through: string): HistoryEntry[] {
    checkPeriod(from, through);
    const key = JSON.stringify([from, through]);
    const cached = this.expenseCache.get(key);
    if (cached) return cached;
    // Group posting matches before limiting, so later transfers cannot hide an expense.
    const { rows } = query(this.ledger, `SELECT id, date, filename, MIN(lineno)
      WHERE date >= ${from} AND date <= ${through} AND account ~ '^Expenses:' AND number > 0
      GROUP BY id, date, filename ORDER BY date DESC, filename ASC, MIN(lineno) DESC, id DESC LIMIT 5`);
    const ids = rows.map(([id]) => id);
    if (!ids.length) return setCached(this.expenseCache, key, []);
    if (ids.some(id => typeof id !== "number" || !Number.isSafeInteger(id)))
      throw Error(tf($ => $.book.query.invalidTransactionLocation));
    const entries = query(this.ledger, `SELECT id, filename, lineno, date, flag, payee, narration FROM #entries
      WHERE id IN (${ids.join(", ")}) ORDER BY date DESC, filename ASC, lineno DESC, id DESC`).rows;
    return setCached(this.expenseCache, key, this.historyEntries(entries));
  }

  accountOperationMonths(through: string): readonly string[] {
    const cached = this.accountMonthsCache.get(through);
    if (cached) return cached;
    const roots = directoryRoots.accounts.join("|");
    const { rows } = query(this.ledger, `SELECT YEAR(date), MONTH(date)
      WHERE date <= ${dateLiteral(through)} AND account ~ '^(${roots}):'
      GROUP BY YEAR(date), MONTH(date) ORDER BY YEAR(date) DESC, MONTH(date) DESC`);
    const months = rows.map(([year, month]) =>
      String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0"));
    return setCached(this.accountMonthsCache, through, months);
  }

  sourceText(path: string, line: number): string {
    const source = this.files[path];
    if (typeof source !== "string") return "";
    let document = this.sourceRanges.get(path);
    if (!document) {
      const parsed = new ParsedLedger(source);
      try {
        document = {
          lines: source.split("\n"),
          ranges: new Map(parsed.getDocumentSymbols().map(({ range }) => [range.start_line + 1, range])),
        };
        this.sourceRanges.set(path, document);
      } finally {
        parsed.free();
      }
    }
    const range = document.ranges.get(line);
    if (!range) return "";
    return document.lines.slice(range.start_line, range.end_line + 1)
      .map((line, index) => index === range.end_line - range.start_line ? line.slice(0, range.end_character) : line)
      .join("\n").replace(/(?:\r?\n[\t ]*)+$/, "");
  }

  private market(date: string, rates: Rates) {
    const day = dateLiteral(date);
    const key = JSON.stringify([day, rates]);
    const cached = this.marketCache.get(key);
    if (cached) return cached;
    this.dailyPrices ??= withoutMonthlyPrices(this.prices(), this.monthlyPrices());
    return setCached(this.marketCache, key, marketPrices(this.dailyPrices, day, rates));
  }

  private monthlyPrices() {
    return this.monthlyQuotes ??= monthlyPrices(this.files[bookPaths(this.files).prices]);
  }

  private monthlyValuation(currency: string) {
    this.monthlyMarket ??= monthlyMarkets(this.monthlyPrices());
    return new MonthlyValuation(this.monthlyMarket, currency);
  }

  currentPrice(unit: string, date: string, rates: Rates) {
    return selectPrice(this.market(date, rates), "USD", unit);
  }

  exchangePrice(from: string, to: string, date: string, rates: Rates) {
    return exchangeMarketPrice(this.market(date, rates), from, to);
  }

  capitalUsd(date: string, rates: Rates = {}): CapitalEstimate {
    return this.capital(date, "USD", rates);
  }

  capital(date: string, currency: string, rates: Rates = {}): CapitalEstimate {
    const day = dateLiteral(date);
    const key = JSON.stringify([day, currency, rates]);
    const cached = this.estimateCache.get(key);
    if (cached) return cached;
    const amounts = this.capitalHoldings(day);
    const blocked = new Set<string>();
    const daily = estimateAmounts(amounts, currency, day, this.market(day, rates), blocked);
    if (!daily.missing.length) return setCached(this.estimateCache, key, daily);
    const monthly = this.monthlyValuation(currency);
    const unpriced = new Set(daily.missing);
    for (const amount of amounts) {
      if (unpriced.has(amount.currency) && !blocked.has(amount.currency) && monthly.convert(amount, day))
        unpriced.delete(amount.currency);
    }
    return setCached(this.estimateCache, key, monthly.combine({ ...daily, missing: [...unpriced] }, day));
  }

  private capitalHoldings(day: string): AmountValue[] {
    const cached = this.holdingsCache.get(day);
    if (cached) return cached;
    const holdings = query(this.ledger,
      `SELECT currency, SUM(number) WHERE date <= ${day} AND account ~ '^(Assets|Liabilities):' GROUP BY currency`).rows;
    const amounts = holdings.flatMap(([unit, number]) => {
      if (typeof unit !== "string" || typeof number !== "string") throw Error(tf($ => $.book.query.invalidAmount));
      return nonzero(number) ? [{ currency: unit, number }] : [];
    });
    return setCached(this.holdingsCache, day, amounts);
  }

  private dailyCashFlow(amounts: AmountValue[], date: string, currency: string, rates: Rates, monthly: MonthlyValuation) {
    const remaining = amounts.filter(amount => !monthly.convert(amount, date));
    if (!remaining.length) return;
    const market = remaining.some(amount => amount.currency !== currency) ? this.market(date, rates) : new Map();
    return estimateAmounts(remaining, currency, date, market);
  }

  estimateCashFlowAmount(amount: AmountValue, date: string, currency: string, rates: Rates) {
    const monthly = this.monthlyValuation(currency);
    const daily = this.dailyCashFlow([amount], date, currency, rates, monthly) ?? { missing: [], conflicts: [] };
    return monthly.combine(daily, date).value;
  }

  historyExchangeAmounts(exchange: Extract<HistorySummary, { kind: "exchange" }>, date: string, rates: Rates) {
    const { from, receipts, fees } = exchange;
    const { currency } = receipts[0];
    const received = estimateAmounts(receipts, currency, date, new Map()).value;
    const reference = fees.length ? undefined : this.estimateCashFlowAmount(from, date, currency, rates);
    const difference = received === undefined || reference === undefined ? undefined : estimateAmounts(
      [{ number: received, currency }, { number: reference, currency }], currency, date, new Map(),
    ).value;
    return { currency, received, difference };
  }

  periodCashFlow(from: string, through: string, currency: string, rates: Rates = {}): PeriodCashFlow {
    checkPeriod(from, through);
    const key = JSON.stringify([from, through, currency, rates]);
    const cached = this.cashFlowCache.get(key);
    if (cached) return cached;
    return setCached(this.cashFlowCache, key, this.valueCashFlow(this.periodFlowAmounts(from, through), through, currency, rates));
  }

  // Query postings, not transaction kinds: refunds and embedded fees affect the totals too.
  categoryFlow(from: string, through: string, currency: string, side: keyof PeriodCashFlow, rates: Rates = {}) {
    checkPeriod(from, through);
    const key = JSON.stringify([from, through, currency, side, rates]);
    const cached = this.categoryCache.get(key);
    if (cached) return cached;
    const root = side === "income" ? "Income" : "Expenses";
    const { rows } = query(this.ledger, `SELECT account, date, currency, SUM(number)
      WHERE date >= ${from} AND date <= ${through} AND account ~ '^${root}:'
      GROUP BY account, date, currency ORDER BY account, date`);
    const grouped = new Map<string, Map<string, AmountValue[]>>();
    for (const [name, date, unit, number] of rows) {
      if (typeof name !== "string" || typeof date !== "string" || typeof unit !== "string" || typeof number !== "string")
        throw Error(tf($ => $.book.query.invalidAmount));
      if (!nonzero(number)) continue;
      const days = grouped.get(name) ?? new Map<string, AmountValue[]>();
      const values = days.get(date) ?? [];
      values.push({ currency: unit, number: side === "income" ? opposite(number) : number });
      days.set(date, values);
      grouped.set(name, days);
    }
    const result = new Map<string, CashFlowEstimate>();
    for (const [name, days] of grouped) {
      const amounts: DatedCashFlow = { income: new Map(), expenses: new Map(), [side]: days };
      result.set(name, this.valueCashFlow(amounts, through, currency, rates)[side]);
    }
    return setCached(this.categoryCache, key, result);
  }

  historyCashFlow(filter: HistoryFilter, currency: string, rates: Rates = {}): PeriodCashFlow {
    const selection = historySelection(filter);
    const key = JSON.stringify([selection, currency, rates]);
    const cached = this.historyCashFlowCache.get(key);
    if (cached) return cached;
    const conditions = this.historyConditions(selection);
    const { from, through, kind } = selection;
    const scope = conditions.length ? " FROM " + conditions.join(" AND ") : "";
    const amounts = this.flowAmounts(scope + " WHERE account ~ '^(Income|Expenses):'", kind);
    const total = this.valueCashFlow(amounts, through ?? from ?? "0001-01-01", currency, rates);
    return setCached(this.historyCashFlowCache, key, total);
  }

  private valueCashFlow({ income, expenses }: DatedCashFlow, through: string, currency: string, rates: Rates): PeriodCashFlow {
    const total = (byDay: AmountsByDay): CashFlowEstimate => {
      const monthly = this.monthlyValuation(currency);
      const converted: AmountValue[] = [];
      const missingDates = new Map<string, string[]>();
      const conflicts = new Set<string>();
      let usedDailyRates = false;
      for (const [date, amounts] of byDay) {
        const estimate = this.dailyCashFlow(amounts, date, currency, rates, monthly);
        if (!estimate) continue;
        if (estimate.value !== undefined) converted.push({ currency, number: estimate.value });
        usedDailyRates ||= Boolean(estimate.usedDailyRates);
        for (const unit of estimate.missing) {
          const dates = missingDates.get(unit) ?? [];
          dates.push(date);
          missingDates.set(unit, dates);
        }
        for (const conflict of estimate.conflicts) conflicts.add(conflict);
      }
      const value = converted.length || !byDay.size ? estimateAmounts(converted, currency, through, new Map()).value : undefined;
      for (const dates of missingDates.values()) dates.sort();
      return {
        ...monthly.combine({ value, missing: [...missingDates.keys()].sort(), conflicts: [...conflicts],
          ...(usedDailyRates && { usedDailyRates }) }, through),
        missingDates,
      };
    };
    return { income: total(income), expenses: total(expenses) };
  }

  private periodFlowAmounts(from: string, through: string): DatedCashFlow {
    const key = JSON.stringify([from, through]);
    const cached = this.datedCashFlowCache.get(key);
    if (cached) return cached;
    return setCached(this.datedCashFlowCache, key,
      this.flowAmounts(` WHERE date >= ${from} AND date <= ${through} AND account ~ '^(Income|Expenses):'`));
  }

  private flowAmounts(scope: string, kind?: HistoryKind): DatedCashFlow {
    const rows = kind ? this.kindFlowRows(scope, kind) : query(this.ledger,
      `SELECT date, ROOT(account, 1), currency, SUM(number)${scope}
       GROUP BY date, ROOT(account, 1), currency`).rows;
    const income = new Map<string, AmountValue[]>();
    const expenses = new Map<string, AmountValue[]>();
    for (const [date, root, unit, number] of rows) {
      if (typeof date !== "string" || typeof unit !== "string" || typeof number !== "string"
        || (root !== "Income" && root !== "Expenses")) throw Error(tf($ => $.book.query.invalidAmount));
      if (!nonzero(number)) continue;
      const totals = root === "Income" ? income : expenses;
      const amounts = totals.get(date) ?? [];
      amounts.push({ currency: unit, number: root === "Income" ? opposite(number) : number });
      totals.set(date, amounts);
    }
    return { income, expenses };
  }

  private kindFlowRows(scope: string, kind: HistoryKind) {
    // Classify by transaction id. Avoid a BQL IN list (linear scan per posting).
    const { rows } = query(this.ledger, `SELECT date, ROOT(account, 1), currency, number, id${scope}`);
    const groups = new Map<string, { date: string; root: string; unit: string; sum: Ratio }>();
    for (const [date, root, unit, number, id] of rows) {
      if (!this.matchesHistoryKind(id, kind)) continue;
      if (typeof date !== "string" || typeof root !== "string" || typeof unit !== "string" || typeof number !== "string")
        throw Error(tf($ => $.book.query.invalidAmount));
      const key = JSON.stringify([date, root, unit]);
      const amount = decimalRatio(number);
      const group = groups.get(key);
      if (!group) groups.set(key, { date, root, unit, sum: amount });
      else {
        const previous = group.sum;
        const denominator = amount.denominator > previous.denominator ? amount.denominator : previous.denominator;
        group.sum = { denominator, numerator: previous.numerator * (denominator / previous.denominator)
          + amount.numerator * (denominator / amount.denominator) };
      }
    }
    return [...groups.values()].map(({ date, root, unit, sum }) => [date, root, unit, decimalText(sum)]);
  }
}
