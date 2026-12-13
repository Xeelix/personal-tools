import type { AmountValue, CellValue } from "@rustledger/wasm";
import { withSource } from "./ledger-source";
import { formatUnits } from "./market-prices";
import { fxUnits } from "./rates";
import { openingAccounts, reconciliationReasons } from "./book";

export const historyKinds = {
  expense: "Расход",
  income: "Доход",
  refund: "Возврат",
  transfer: "Перевод",
  exchange: "Обмен",
  reconciliation: "Сверка",
  other: "Прочее",
} as const;
export type HistoryKind = keyof typeof historyKinds;

type Posting = { account: string; number: string | null; currency: string | null };
type ProjectedPosting = Posting & { hasCost: boolean; priceCurrency: string | null };
type Movement = ProjectedPosting & AmountValue;
export type HistorySummary =
  | { kind: "expense" | "income" | "refund"; account: Movement; categories: Movement[] }
  | { kind: "transfer"; from: Movement; to: Movement }
  | { kind: "exchange"; from: Movement; receipts: Movement[]; fees: Movement[] }
  | { kind: "reconciliation"; account: Movement; reason: ReconciliationLabel }
  | { kind: "other"; sides: Posting[] };

type ReconciliationLabel = (typeof reconciliationReasons)[keyof typeof reconciliationReasons]["label"];

const reconciliations = new Map<string, ReconciliationLabel>([
  ...openingAccounts.map(account => [account, reconciliationReasons.opening.label] as const),
  ...Object.values(reconciliationReasons).map(({ account, label }) => [account, label] as const),
]);

const funding = ({ account }: Posting) => /^(Assets|Liabilities):/.test(account);
const negative = ({ number }: Movement) => number.startsWith("-");
const expense = ({ account }: Posting) => account.startsWith("Expenses:");
const fee = ({ account }: Posting) => /^(?:fees?|commissions?|комиссия|комиссии)$/iu.test(account.split(":").at(-1) ?? "");
const supportedCurrencies = new Set<string>(Intl.supportedValuesOf?.("currency") ?? []);
const monetaryUnit = (currency: string) =>
  fxUnits.some(unit => unit === currency) || (supportedCurrencies.size ? supportedCurrencies.has(currency) : /^[A-Z]{3}$/.test(currency));
const income = ({ account }: Posting) => account.startsWith("Income:");
const movement = (posting: ProjectedPosting): posting is Movement =>
  posting.number !== null && /[1-9]/.test(posting.number) && posting.currency !== null;

function absolute(number: string) {
  return number.replace(/^-/, "").replace(/\.0*$/, "").replace(/(\.\d*?[1-9])0+$/, "$1");
}

export function projectHistoryPostings(rows: CellValue[][]) {
  const entries = new Map<number, ProjectedPosting[]>();
  for (const [id, account, number, currency, hasCost, priceCurrency] of rows) {
    if (typeof id !== "number" || typeof account !== "string") continue;
    const postings = entries.get(id) ?? [];
    postings.push({ account, number: typeof number === "string" ? number : null,
      currency: typeof currency === "string" ? currency : null, hasCost: hasCost === true,
      priceCurrency: typeof priceCurrency === "string" ? priceCurrency : null });
    entries.set(id, postings);
  }
  return entries;
}

export function summarizeHistory(postings: ProjectedPosting[]): HistorySummary {
  const accounts = postings.filter(funding);
  const other = (): HistorySummary => ({ kind: "other", sides: accounts.length ? accounts : postings });
  if (!postings.length || postings.some(posting => posting.hasCost || !movement(posting))) return other();
  const monetary = postings.filter(movement);
  const sides = monetary.filter(funding);
  const categories = monetary.filter(posting => !funding(posting));
  const [first] = sides;

  if (sides.length > 1) {
    const debits = sides.filter(negative);
    if (debits.length !== 1) return other();
    const [from] = debits;
    const receipts = sides.filter(posting => posting !== from);
    const [to] = receipts;
    if (receipts.length === 1 && !categories.length && from.account !== to.account && from.currency === to.currency &&
        !from.priceCurrency && !to.priceCurrency && absolute(from.number) === absolute(to.number))
      return { kind: "transfer", from, to };

    const quoted = (from.priceCurrency === to.currency && receipts.every(posting => !posting.priceCurrency))
      || (!from.priceCurrency && receipts.every(posting => posting.priceCurrency === from.currency));
    const fees = categories.every(posting => expense(posting) && fee(posting) && !negative(posting)
      && !posting.priceCurrency && (posting.currency === to.currency || posting.currency === from.currency));
    if (from.currency !== to.currency && receipts.every(posting => posting.currency === to.currency)
      && quoted && fees && monetaryUnit(from.currency) && monetaryUnit(to.currency))
      return { kind: "exchange", from, receipts, fees: categories };
    return other();
  }

  if (sides.length !== 1 || !categories.length ||
      monetary.some(posting => posting.priceCurrency || posting.currency !== first.currency)) return other();

  const reason = categories.length === 1 && reconciliations.get(categories[0].account);
  if (reason) return { kind: "reconciliation", account: first, reason };
  if (!negative(first) && categories.every(posting => income(posting) && negative(posting)))
    return { kind: "income", account: first, categories };
  if (categories.every(posting => expense(posting) && negative(posting) !== negative(first)))
    return { kind: negative(first) ? "expense" : "refund", account: first, categories };
  return other();
}

const accentKinds = ["expense", "income", "exchange"] as const;
type AccentKind = typeof accentKinds[number];
type Accent = { light: string; dark: string };
export type HistoryColors = Partial<Record<AccentKind, Accent>>;

export function readHistoryColors(source: string): HistoryColors {
  const colors: HistoryColors = {};
  if (!source.includes('"finance-color"')) return colors;
  const directives = withSource(source, parsed => parsed.getDirectives());
  for (const directive of directives) {
    if (directive.type !== "custom" || directive.custom_type !== "finance-color" || directive.values?.length !== 4) continue;
    const [scope, operation, light, dark] = directive.values.map(value => value.type === "string" ? value.value : "");
    const kind = accentKinds.find(name => name === operation);
    if (scope === "operation" && kind && /^#[\da-f]{6}$/i.test(light) && /^#[\da-f]{6}$/i.test(dark))
      colors[kind] = { light, dark };
  }
  return colors;
}

export function historyAmount(number: string, currency: string, sign?: "positive" | "unsigned") {
  const value = sign === "unsigned" ? number.replace(/^-/, "") : number;
  const prefix = sign === "positive" ? "+" : "";
  return prefix + formatUnits(value).replace(/\u00a0/g, "\u202f") + "\u00a0" + currency;
}
