import { tf } from "./locale";
import { initSync, parse, format, type DirectiveJson, type BeancountError, type CellValue, type FormatResult, type Ledger, type PositionValue } from "@rustledger/wasm";

import { type Rates } from "./rates";
import { bookPaths, canonicalOpening, categoriesPath, directoryRoots, openingAccounts, paths, shiftDay, reconciliationReasons, type Book, type DirectoryEdit, type ReconciliationReason } from "./book";
import { accountOpenMetadata, assertValid, BookSnapshot, includesCategories, openBook, validDate, type HistoryCursor, type HistoryEntry } from "./book-snapshot";
export { BookSnapshot } from "./book-snapshot";
export { includesCategories } from "./book-snapshot";
export type { AccountCatalog, AccountInfo, CapitalEstimate, HistoryCursor, HistoryEntry, HistoryFilter, HistoryPage } from "./book-snapshot";
export { categoriesPath, paths, reconciliationReasons, type ReconciliationReason } from "./book";
export function initializeEngine(bytes: BufferSource) {
  initSync({ module: bytes });
}

// Replaced only by the plugin build. Node tools pass bytes to initializeEngine instead.
declare const RUSTLEDGER_WASM_BASE64: string;
let embeddedInitialized = false;

export function initializeEmbeddedEngine() {
  if (embeddedInitialized) return;
  const decoded = atob(RUSTLEDGER_WASM_BASE64);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  initializeEngine(bytes);
  embeddedInitialized = true;
}

export function validateBook(files: Book) {
  const ledger = openBook(files);
  try {
    assertValid(ledger);
  } finally {
    ledger.free();
  }
}

export function diagnostics(files: Book, path: string) {
  if (!(path in files)) throw Error(tf($ => $.validation.fileOutOfBook));
  const ledger = openBook(files);
  try {
    return ledger.getErrors();
  } finally {
    ledger.free();
  }
}

export function standaloneDiagnostics(source: string): BeancountError[] {
  return parse(source).errors;
}

export function accountDescriptions(source: string) {
  const descriptions = new Map<string, string>();
  const directives: DirectiveJson[] = parse(source).ledger?.directives ?? [];
  for (const directive of directives) {
    if (directive.type === "open") {
      const units = directive.currencies.join(", ");
      descriptions.set(directive.account, [directive.account, tf($ => $.directory.opened, { date: directive.date }), units].filter(Boolean).join(" · "));
    } else if (directive.type === "close") {
      descriptions.set(directive.account, [directive.account, tf($ => $.directory.closed, { date: directive.date })].join(" · "));
    }
  }
  return descriptions;
}

export function formatSource(source: string): FormatResult {
  return format(source);
}

export function inspect(files: Book, asOf?: string) {
  const ledger = openBook(files);
  try {
    assertValid(ledger);
    if (asOf !== undefined && !validDate(asOf)) throw Error(tf($ => $.validation.invalidDate));
    const directives = ledger.getDirectives();
    const balances = asOf ? ledger.query("SELECT account, SUM(position) WHERE date <= " + asOf + " GROUP BY account")
      : ledger.balances();
    if (balances.errors.length)
      throw Error(balances.errors.map((e) => e.message).join("\n"));
    return { directives, balances };
  } finally {
    ledger.free();
  }
}

export function estimateCapitalUsd(files: Book, rates: Rates, date: string) {
  const snapshot = new BookSnapshot(files);
  try {
    return snapshot.capitalUsd(date, rates).value;
  } finally {
    snapshot.free();
  }
}

export const operationKinds = ["Расход", "Доход", "Возврат", "Перевод", "Обмен", "Сверка"] as const;
export type OperationKind = (typeof operationKinds)[number];
export type Kind = OperationKind | "Новый счёт";
export type ReconciliationPreview = { bookBalance: string; actual: string; difference: string; currency: string };

export type Entry = {
  kind: Kind;
  date: string;
  source: string;
  target: string;
  currency: string;
  receivedCurrency: string;
  amount: string;
  received: string;
  narration: string;
  account: string;
  reason?: ReconciliationReason;
};

class OperationError extends Error {
  constructor(readonly field: keyof Entry, message: string) {
    super(message);
  }
}

function decimal(input: string, field: "amount" | "received") {
  const value = input.trim().replace(",", ".");
  if (!/^\d{1,16}(\.\d{1,10})?$/.test(value) || !/[1-9]/.test(value))
    throw new OperationError(field, tf($ => $.validation.positiveAmount));
  return value;
}
function unit(input: string, field: "currency" | "receivedCurrency" = "currency") {
  const value = input.trim().toUpperCase();
  if (!/^(?:[A-Z]|\/[A-Z0-9])[A-Z0-9._'-]*[A-Z0-9]$/.test(value) && !/^\/[A-Z]$/.test(value))
    throw new OperationError(field, tf($ => $.validation.invalidCurrency));
  return value;
}
export function groups(kind: Kind) {
  return {
    source: kind === "Доход" ? ["Income"] : kind === "Возврат" ? ["Expenses"] : ["Assets", "Liabilities"],
    target: kind === "Сверка" ? [] : kind === "Расход" ? ["Expenses"] : ["Assets", "Liabilities"],
  };
}
const accountPath = /^(Assets|Liabilities|Equity|Income|Expenses)(?::[\p{Lu}\p{Lt}\p{Lo}0-9][\p{L}0-9-]*)+$/u;

export function change(entry: Entry) {
  const { date, kind, source, target } = entry;
  if (!validDate(date)) throw new OperationError("date", tf($ => $.validation.invalidDate));
  if (kind === "Новый счёт") {
    const account = entry.account.trim();
    if (!accountPath.test(account))
      throw Error(tf($ => $.validation.invalidAccountPath));
    return {
      path: paths[1],
      text:
        date +
        " open " +
        account +
        (entry.currency.trim() ? " " + entry.currency.split(",").map(code => unit(code)).join(", ") : ""),
    };
  }
  if (kind === "Сверка") throw Error(tf($ => $.validation.missingBookBalance));
  const allowed = groups(kind);
  for (const field of ["source", "target"] as const) {
    const account = entry[field];
    if (!allowed[field].includes(account.split(":")[0]) ||
        !accountPath.test(account))
      throw new OperationError(field, tf($ => $.validation.missingAccountOrCategory));
  }
  if (source === target && kind !== "Обмен")
    throw new OperationError("target", tf($ => $.validation.differentAccount));
  const currency = unit(entry.currency);
  const amount = decimal(entry.amount, "amount");
  const exchange = kind === "Обмен";
  const receivedCurrency = exchange ? unit(entry.receivedCurrency, "receivedCurrency") : currency;
  const incoming = (exchange ? decimal(entry.received, "received") : amount) + " " + receivedCurrency;
  if (exchange && currency === receivedCurrency)
    throw new OperationError("receivedCurrency", tf($ => $.validation.differentCurrency));
  const narration = statementDescription(entry);
  return {
    path: paths[2],
    text:
      date +
      " * " +
      narration +
      "\n  " +
      source +
      "  -" +
      amount +
      " " +
      currency +
      (exchange ? " @@ " + incoming : "") +
      "\n  " +
      target +
      "  " +
      incoming,
  };
}
function statementDescription(entry: Entry, fallback: string = entry.kind) {
  const narration = entry.narration.trim() || fallback;
  if (/[\u0000-\u001f]/.test(narration))
    throw new OperationError("narration", tf($ => $.validation.multilineDescription));
  return JSON.stringify(narration);
}

function scaledAmount(text: string, scale: number) {
  const [whole, fraction = ""] = text.replace(/^-/, "").split(".");
  const magnitude = BigInt(whole + fraction.padEnd(scale, "0"));
  return text.startsWith("-") ? -magnitude : magnitude;
}

function subtractAmounts(actual: string, expected: string) {
  const scale = Math.max(actual.split(".")[1]?.length ?? 0, expected.split(".")[1]?.length ?? 0);
  const difference = scaledAmount(actual, scale) - scaledAmount(expected, scale);
  const sign = difference < 0n ? "-" : "";
  const digits = String(difference < 0n ? -difference : difference).padStart(scale + 1, "0");
  return !scale ? sign + digits : sign + (digits.slice(0, -scale) + "." + digits.slice(-scale)).replace(/\.?0+$/, "");
}

function nextStatementDate(ledger: Ledger, account: string, through: string, currency: string) {
  const next = shiftDay(through, 1);
  if (!next) throw new OperationError("date", tf($ => $.validation.reconciliationDateOverflow));
  const duplicate = ledger.query(
    `SELECT account FROM #balances WHERE date = ${next} AND account = "${account}" AND amount.currency = "${currency}"`,
  ).rows.length > 0;
  if (duplicate) throw new OperationError("date", tf($ => $.validation.duplicateReconciliation));
  return next;
}

function serviceOpenOn([from, until, units]: CellValue[], date: string, currency: string) {
  return typeof from === "string" && from <= date && (typeof until !== "string" || date <= until)
    && (!Array.isArray(units) || units.includes(currency));
}

function backdateServiceOpen(files: Book, path: string, account: string, date: string,
  [from, until, units, open]: CellValue[]) {
  const meta = accountOpenMetadata(open);
  if (typeof from !== "string" || from <= date || until !== null || units !== null ||
      meta?.filename !== path || typeof meta.lineno !== "number" || Object.keys(meta).length !== 2)
    return;
  const lines = files[path].split("\n");
  const index = meta.lineno - 1;
  const original = `${from} open ${account}`;
  const line = lines[index];
  // Change only the bare declaration emitted by the plugin in this file.
  if (line !== original && line !== original + "\r") return;
  lines[index] = date + line.slice(from.length);
  return lines.join("\n");
}

function openingCounterparty(ledger: Ledger, files: Book, date: string, currency: string) {
  const declarations = ledger.query(
    "SELECT account, open.date, close.date, open.currencies, open FROM #accounts WHERE account IN ("
    + openingAccounts.map(account => `"${account}"`).join(", ") + ")",
  ).rows;
  const counterparty = openingAccounts.find(account => declarations.some(([name, ...state]) =>
    name === account && serviceOpenOn(state, date, currency)));
  if (counterparty) return { counterparty };
  const canonical = declarations.find(([account]) => account === canonicalOpening);
  if (canonical) {
    const accountsAfter = backdateServiceOpen(files, bookPaths(files).accounts, canonicalOpening, date, canonical.slice(1));
    if (accountsAfter !== undefined) return { counterparty: canonicalOpening, accountsAfter };
    throw new OperationError("date", tf($ => $.validation.invalidOpeningEquity));
  }
  // A common accounting start also covers earlier entries for other accounts already in this book.
  const firstOpen = ledger.query(
    "SELECT MIN(open.date) FROM #accounts WHERE account ~ '^(Assets|Liabilities):' AND open.date > 0001-01-01",
  ).rows[0]?.[0];
  const start = typeof firstOpen === "string" && firstOpen < date ? firstOpen : date;
  const accountsAfter = appendDirectives(files[bookPaths(files).accounts], [`${start} open ${canonicalOpening}`]).after;
  return { counterparty: canonicalOpening, accountsAfter };
}

function reconciliation(files: Book, entry: DraftEntry) {
  const { source, date } = entry;
  if (!validDate(date)) throw new OperationError("date", tf($ => $.validation.invalidDate));
  if (!accountPath.test(source) || !groups(entry.kind).source.includes(source.split(":")[0]))
    throw new OperationError("source", tf($ => $.validation.missingReconciliationAccount));
  const currency = unit(entry.currency);
  const actual = entry.amount.trim().replace(",", ".");
  if (!/^-?\d{1,16}(\.\d{1,10})?$/.test(actual))
    throw new OperationError("amount", tf($ => $.validation.missingActualBalance));
  const ledger = openBook(files);
  try {
    const [opened, closed, currencies] = ledger.query(
      `SELECT open.date, close.date, open.currencies FROM #accounts WHERE account = "${source}"`,
    ).rows[0] ?? [];
    if (typeof opened !== "string" || date < opened || typeof closed === "string" && date > closed)
      throw new OperationError("source", tf($ => $.validation.accountNotOpen));
    if (Array.isArray(currencies) && !currencies.includes(currency))
      throw new OperationError("currency", tf($ => $.validation.undeclaredCurrency));
    const opening = entry.reason === "opening";
    const accountFilter = opening ? `account = "${source}"` : `account ~ "^${source}(:|$)"`;
    const { columns, rows, errors } = ledger.query(
      `SELECT SUM(number), COUNT(*) WHERE ${accountFilter} AND currency = "${currency}" AND date <= ${date}`,
    );
    if (!columns.length) throw Error(errors[0]?.message ?? tf($ => $.validation.balanceFailed));
    const bookBalance = rows[0]?.[0] ?? "0";
    if (typeof bookBalance !== "string" || !/^-?\d+(\.\d+)?$/.test(bookBalance))
      throw Error(tf($ => $.validation.invalidBookBalance));
    const preview = { bookBalance, actual, difference: subtractAmounts(actual, bookBalance), currency };
    if (!opening) return { preview, assertionDate: nextStatementDate(ledger, source, date, currency) };

    if (rows[0]?.[1]) throw new OperationError("date",
      tf($ => $.validation.postingsBeforeOpening));
    const laterOpening = ledger.query(
      `SELECT date WHERE ${accountFilter} AND currency = "${currency}" AND date > ${date} AND (` +
      openingAccounts.map(account => `"${account}" IN other_accounts`).join(" OR ") + ") LIMIT 1",
    ).rows[0];
    if (laterOpening) throw new OperationError("date",
      tf($ => $.validation.laterOpening, { date: String(laterOpening[0]) }));
    return { preview, ...openingCounterparty(ledger, files, date, currency) };
  } finally {
    ledger.free();
  }
}

function reconciliationChange(files: Book, entry: DraftEntry, expected: ReadonlyMap<string, string> | undefined) {
  const result = reconciliation(files, entry);
  const { preview } = result;
  const prior = expected?.get(entry.id);
  if (expected && (prior === undefined || subtractAmounts(preview.bookBalance, prior) !== "0"))
    throw new OperationError("amount", tf($ => $.validation.balanceChanged));
  if (entry.reason && entry.reason !== "opening")
    throw new OperationError("reason", tf($ => $.validation.legacyAdjustment));
  if ("counterparty" in result) {
    const { counterparty, accountsAfter } = result;
    if (preview.difference === "0")
      throw new OperationError("amount", tf($ => $.validation.zeroOpeningBalance));
    const opposite = preview.actual.startsWith("-") ? preview.actual.slice(1) : "-" + preview.actual;
    const text = entry.date + " * " + statementDescription(entry, "Начальный остаток") +
      "\n  " + entry.source + "  " + preview.actual + " " + preview.currency +
      "\n  " + counterparty + "  " + opposite + " " + preview.currency;
    return { text, accountsAfter };
  }
  if (preview.difference !== "0")
    throw new OperationError("amount", tf($ => $.validation.statementDiscrepancy, { amount: preview.difference, currency: preview.currency }));
  const description = entry.narration.trim() ? "\n  description: " + statementDescription(entry) : "";
  const text = `${result.assertionDate} balance ${entry.source} ${preview.actual} ${preview.currency}` +
    '\n  finance_reconcile: "statement"' + description;
  return { text };
}

export function reconciliationPreview(files: Book, prior: readonly DraftEntry[], entry: DraftEntry) {
  if (!prior.length) return reconciliation(files, entry).preview;
  const edit = batchCandidate(files, prior);
  const accounts = bookPaths(files).accounts;
  return reconciliation({ ...files, [edit.path]: edit.after, [accounts]: edit.accounts?.after ?? files[accounts] }, entry).preview;
}

export type InvestmentValuationInput = { account: string; date: string; currency: string; amount?: string };
export type InvestmentValuationPreview = {
  bookBalance: string; currency: string; actual?: string; difference?: string;
};

function valuation(ledger: Ledger, input: InvestmentValuationInput) {
  const { account, date } = input;
  if (!validDate(date)) throw new OperationError("date", tf($ => $.validation.invalidStatementDate));
  if (!account.startsWith("Assets:") || !accountPath.test(account))
    throw new OperationError("source", tf($ => $.validation.missingInvestmentAccount));

  const currency = unit(input.currency);
  const actual = input.amount?.trim().replace(",", ".") || undefined;
  if (actual !== undefined && !/^-?\d{1,16}(\.\d{1,10})?$/.test(actual))
    throw new OperationError("amount", tf($ => $.validation.missingStatementValue));

  const [opened, closed, units, open] = ledger.query(
    `SELECT open.date, close.date, open.currencies, open FROM #accounts WHERE account = "${account}"`,
  ).rows[0] ?? [];
  const meta = accountOpenMetadata(open ?? null);
  if (meta?.investment !== true || meta.archived === true)
    throw new OperationError("source", tf($ => $.validation.inactiveInvestment));
  if (typeof opened !== "string" || date < opened || typeof closed === "string" && date > closed)
    throw new OperationError("date", tf($ => $.validation.accountNotOpenOnStatementDate));
  if (Array.isArray(units) && !units.includes(currency))
    throw new OperationError("currency", tf($ => $.validation.undeclaredCurrency));
  if (ledger.query(`SELECT account FROM #accounts WHERE account ~ '^${account}:' LIMIT 1`).rows.length)
    throw new OperationError("source", tf($ => $.validation.investmentHasSubaccounts));

  const { columns, rows, errors } = ledger.query(
    `SELECT SUM(position) WHERE account = "${account}" AND date <= ${date}`,
  );
  if (!columns.length) throw Error(errors[0]?.message ?? tf($ => $.validation.valuationFailed));
  const inventory = rows[0]?.[0];
  let bookBalance = "0";
  if (inventory != null) {
    if (typeof inventory !== "object" || !("positions" in inventory) || !Array.isArray(inventory.positions))
      throw Error(tf($ => $.validation.invalidBookBalance));
    const [position] = inventory.positions as PositionValue[];
    if (inventory.positions.length && (inventory.positions.length !== 1 || position.cost || position.units.currency !== currency))
      throw new OperationError("currency", tf($ => $.validation.investmentHasMultipleCurrencies));
    bookBalance = position?.units.number ?? "0";
  }
  if (!/^-?\d+(\.\d+)?$/.test(bookBalance)) throw Error(tf($ => $.validation.invalidBookBalance));

  const preview: InvestmentValuationPreview = {
    bookBalance, currency, actual,
    difference: actual === undefined ? undefined : subtractAmounts(actual, bookBalance),
  };
  return { preview, assertionDate: nextStatementDate(ledger, account, date, currency) };
}

export function investmentValuationPreview(files: Book, input: InvestmentValuationInput): InvestmentValuationPreview {
  const ledger = openBook(files);
  try {
    return valuation(ledger, input).preview;
  } finally {
    ledger.free();
  }
}

export function investmentValuationCandidate(
  files: Book, input: InvestmentValuationInput & { amount: string }, expectedBookBalance: string,
) {
  const { account, date } = input;
  const ledger = openBook(files);
  const directives: string[] = [];
  const path = bookPaths(files).journal;
  const before = files[path];
  let journal = before;
  try {
    const { preview, assertionDate } = valuation(ledger, input);
    const { actual, difference, currency, bookBalance } = preview;
    if (actual === undefined || difference === undefined)
      throw new OperationError("amount", tf($ => $.validation.missingStatementValue));
    if (bookBalance !== expectedBookBalance)
      throw new OperationError("amount", tf($ => $.validation.bookValueChanged));
    if (difference !== "0") {
      const counterparty = reconciliationReasons.revaluation.account;
      const declaration = ledger.query(
        `SELECT open.date, close.date, open.currencies, open FROM #accounts WHERE account = "${counterparty}"`,
      ).rows[0];
      if (!declaration) {
        const earliest = ledger.query(
          "SELECT MIN(open.date) FROM #accounts WHERE account ~ '^Assets:' AND open.date > 0001-01-01",
        ).rows[0]?.[0];
        const start = typeof earliest === "string" && earliest < date ? earliest : date;
        directives.push(`${start} open ${counterparty}`);
      } else if (!serviceOpenOn(declaration, date, currency)) {
        const backdated = backdateServiceOpen(files, path, counterparty, date, declaration);
        if (backdated === undefined)
          throw new OperationError("date", tf($ => $.validation.invalidRevaluationEquity));
        journal = backdated;
      }
      const opposite = subtractAmounts("0", difference);
      directives.push(`${date} * "Переоценка инвестиций"
  ${account}  ${difference} ${currency}
  ${counterparty}  ${opposite} ${currency}`);
    }
    directives.push(`${assertionDate} balance ${account} ${actual} ${currency}` +
      '\n  finance_reconcile: "statement"');
  } finally {
    ledger.free();
  }
  const { after } = appendDirectives(journal, directives);
  validateBook({ ...files, [path]: after });
  return { path, before, after };
}

function appendDirectives(before: string, texts: Iterable<string>) {
  const firstBreak = before.indexOf("\n");
  const newline = firstBreak > 0 && before[firstBreak - 1] === "\r" ? "\r\n" : "\n";
  let after = before;
  const lines: number[] = [];
  let nextLine = before.split("\n").length;
  if (after && !after.endsWith("\n")) {
    after += newline;
    nextLine++;
  }
  for (const text of texts) {
    if (after && !/\n\r?\n$/.test(after)) {
      after += newline;
      nextLine++;
    }
    const block = text.split("\n");
    lines.push(nextLine);
    after += block.join(newline) + newline;
    nextLine += block.length;
  }
  return { after, lines };
}

export function candidate(files: Book, entry: Entry) {
  if (entry.kind === "Сверка") return batchCandidate(files, [{ ...entry, kind: "Сверка", id: "" }]);
  const { text } = change(entry);
  const selected = bookPaths(files);
  const path = entry.kind === "Новый счёт" ? selected.accounts : selected.journal;
  const before = files[path];
  const { after } = appendDirectives(before, [text]);
  validateBook({ ...files, [path]: after });
  return { path, before, after };
}

function directoryName(raw: string) {
  const name = raw.trim();
  if (!name || /[\u0000-\u001f\u007f]/.test(name)) throw Error(tf($ => $.validation.invalidName));
  return JSON.stringify(name);
}

function editOpenMetadata(source: string, line: number, account: string, key: "name" | "archived" | "investment", value?: string) {
  const lines = source.split("\n");
  const opening = lines[line - 1];
  const declaration = /^\d{4}-\d{2}-\d{2}[ \t]+open[ \t]+([^\s;]+)/.exec(opening ?? "");
  if (declaration?.[1] !== account) throw Error(tf($ => $.validation.openDirectiveMissing));
  const newline = opening.endsWith("\r") ? "\r" : "";
  const metadata = new RegExp("^([ \\t]+" + key + ":[ \\t]*)(.*?)(\\r?)$");
  let indent = "  ";
  for (let index = line; index < lines.length; ++index) {
    const text = lines[index];
    if (!text.trim() || text.trimStart().startsWith(";")) continue;
    const indentation = /^[ \t]+/.exec(text);
    if (!indentation) break;
    indent = indentation[0];
    const match = metadata.exec(text);
    if (!match) continue;
    // Keep spacing and any inline comment outside the metadata string.
    const commentOffset = /^(?:"(?:[^"\\]|\\.)*"|[^"]*?(?=[ \t]*;|$))/.exec(match[2])?.[0].length ?? 0;
    const trailing = match[2].slice(commentOffset);
    if (!/^[ \t]*(?:;.*)?$/.test(trailing)) throw Error(tf($ => $.validation.invalidAccountMetadata));
    if (value !== undefined) lines[index] = match[1] + value + trailing + match[3];
    else if (trailing.trim()) lines[index] = indent + trailing.trimStart() + match[3];
    else lines.splice(index, 1);
    return lines.join("\n");
  }
  if (value === undefined) return source;
  if (line === lines.length) lines[line - 1] += "\n" + indent + key + ": " + value;
  else lines.splice(line, 0, indent + key + ": " + value + newline);
  return lines.join("\n");
}

export function directoryCandidate(files: Book, edit: DirectoryEdit) {
  let path: string;
  let after: string;
  if (edit.kind === "add") {
    const account = edit.account.trim();
    if (!directoryRoots[edit.directory].includes(account.split(":")[0]))
      throw Error(tf($ => $.validation.invalidDirectoryPath));
    if (edit.investment && !account.startsWith("Assets:"))
      throw Error(tf($ => $.validation.investmentRequiresAssets));
    const opening = change({
      kind: "Новый счёт", account, date: edit.date, currency: edit.currencies,
      source: "", target: "", amount: "", received: "", narration: "", receivedCurrency: "",
    });
    const selected = bookPaths(files);
    path = edit.directory === "categories" && includesCategories(files[selected.main], selected) ? selected.categories : selected.accounts;
    if (!(path in files)) throw Error(tf($ => $.book.fileMissing, { path: path }));
    const name = directoryName(edit.name);
    const label = edit.name.trim() === account.split(":").at(-1) ? "" : "\n  name: " + name;
    const investment = edit.investment ? "\n  investment: TRUE" : "";
    after = appendDirectives(files[path], [opening.text + label + investment]).after;
  } else {
    const snapshot = new BookSnapshot(files);
    try {
      const current = snapshot.catalog().accounts.find(item => item.account === edit.account);
      const { expected } = edit;
      if (!current?.declaration || current.declaration.path !== expected.declaration?.path ||
          current.opened !== expected.opened || current.label !== expected.label || current.archived !== expected.archived ||
          (expected.investment !== undefined && current.investment !== expected.investment))
        throw Error(tf($ => $.validation.staleDirectoryEntry));
      path = current.declaration.path;
      const line = current.declaration.line;
      after = files[path];
      if (edit.kind === "archive") {
        after = editOpenMetadata(after, line, edit.account, "archived", edit.archived ? "TRUE" : "FALSE");
      } else {
        const name = directoryName(edit.name);
        if (edit.name.trim() !== current.label) {
          const label = edit.name.trim() === edit.account.split(":").at(-1) ? undefined : name;
          after = editOpenMetadata(after, line, edit.account, "name", label);
        }
        if (edit.investment !== undefined && edit.investment !== current.investment) {
          if (edit.investment && !edit.account.startsWith("Assets:"))
            throw Error(tf($ => $.validation.investmentRequiresAssets));
          after = editOpenMetadata(after, line, edit.account, "investment", edit.investment ? "TRUE" : undefined);
        }
      }
    } finally {
      snapshot.free();
    }
  }
  validateBook({ ...files, [path]: after });
  return { path, before: files[path], after };
}

export type DraftEntry = Entry & { kind: OperationKind; id: string };

export class BatchError extends Error {
  constructor(readonly index: number, message: string, readonly field?: keyof Entry) {
    super(message);
  }
}

function checkActiveAccounts(ledger: Ledger, entries: readonly DraftEntry[]) {
  const { columns, rows, errors } = ledger.query("SELECT account, open FROM #accounts");
  if (!columns.length) throw Error(errors[0]?.message ?? tf($ => $.validation.archiveCheckFailed));
  const archived = new Set(rows.flatMap(([account, open]) =>
    typeof account === "string" && accountOpenMetadata(open)?.archived === true ? [account] : [],
  ));

  // This restriction applies only to the submitted rows. Existing transactions
  // and edits to the source still use Beancount validation by itself.
  for (const [index, entry] of entries.entries()) {
    const fields = entry.kind === "Сверка" ? ["source"] as const : ["source", "target"] as const;
    for (const field of fields) {
      if (archived.has(entry[field]))
        throw new BatchError(index, tf($ => $.validation.archivedAccount, { account: entry[field] }), field);
    }
  }
}

export function batchCandidate(files: Book, entries: readonly DraftEntry[], expected?: ReadonlyMap<string, string>) {
  const path = bookPaths(files).journal;
  const before = files[path];
  if (!entries.length) throw Error(tf($ => $.validation.emptyDraft));
  const texts: string[] = [];
  const accountPath = bookPaths(files).accounts;
  let accounts: { path: string; before: string; after: string } | undefined;
  for (const [index, entry] of entries.entries()) {
    try {
      if (entry.kind === "Сверка") {
        const { after } = appendDirectives(before, texts);
        const state = { ...files, [path]: after, [accountPath]: accounts?.after ?? files[accountPath] };
        const { text, accountsAfter } = reconciliationChange(state, entry, expected);
        if (accountsAfter !== undefined)
          accounts = { path: accountPath, before: files[accountPath], after: accountsAfter };
        texts.push(text);
      } else {
        texts.push(change(entry).text);
      }
    } catch (error) {
      if (error instanceof OperationError) throw new BatchError(index, error.message, error.field);
      throw error;
    }
  }
  const { after, lines } = appendDirectives(before, texts);
  const ledger = openBook({ ...files, [path]: after, [accountPath]: accounts?.after ?? files[accountPath] });
  try {
    const errors = ledger.getErrors();
    if (errors.length) {
      const error = errors.find((item) => item.file === path && item.line != null && item.line >= lines[0]);
      if (error) {
        const line = error.line!;
        const index = lines.filter(start => start <= line).length - 1;
        const offset = line - lines[index];
        const field = entries[index].kind === "Сверка"
          ? offset === (entries[index].reason === "opening" ? 1 : 0) ? "source" : undefined
          : offset === 1 ? "source" : offset === 2 ? "target" : undefined;
        throw new BatchError(index, error.message, field);
      }
      throw Error(errors[0].message);
    }
    checkActiveAccounts(ledger, entries);
  } finally {
    ledger.free();
  }
  return { path, before, after, lines, accounts };
}

// Compatibility for callers that request the original text alongside parsed history.
export function transactionSources(files: Book, limit = Infinity) {
  const snapshot = new BookSnapshot(files);
  try {
    const records: (Omit<HistoryEntry, "postings"> & { text: string; postings: string[] })[] = [];
    let cursor: HistoryCursor | undefined;
    while (records.length < limit) {
      const page = snapshot.history({}, cursor, Math.min(50, limit - records.length));
      for (const { summary: _summary, postings, ...address } of page.entries) {
        const text = snapshot.sourceText(address.path, address.line);
        records.push({
          ...address, text, postings: postings.map(posting =>
            posting.account + " · " + (posting.number !== null ? posting.number + " " + posting.currency : "")),
        });
      }
      cursor = page.next;
      if (!cursor) break;
    }
    return records;
  } finally {
    snapshot.free();
  }
}
