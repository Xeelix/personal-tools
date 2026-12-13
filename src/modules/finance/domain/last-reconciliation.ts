import { ParsedLedger, type Ledger } from "@rustledger/wasm";
import { withSource } from "./ledger-source";
import { reconciliationReasons, shiftDay, type Book } from "./book";

export type LastReconciliation = { date: string; account: string; currency: string; path: string; line: number };

const counterparties = new Map(Object.entries(reconciliationReasons).map(([reason, { account }]) => [reason, account]));
const noteCurrency = /^Сверка · -?\d+(?:\.\d+)? ((?:[A-Z]|\/[A-Z0-9])[A-Z0-9._'-]*[A-Z0-9]|\/[A-Z])(?: · |$)/;

export function findLastReconciliation(ledger: Ledger, files: Book, through: string): LastReconciliation | undefined {
  const next = shiftDay(through, 1) ?? through;
  const candidates = ledger.query(
    "SELECT id, date, filename, lineno, type, accounts, META('finance_reconcile') FROM #entries"
    + " WHERE (type = 'balance' AND META('finance_reconcile') = 'statement' AND date <= " + next + ")"
    + " OR (date <= " + through + " AND (type = 'note' OR (type = 'transaction' AND META('finance_reconcile') IS NOT NULL)))"
    + " ORDER BY date DESC, (type = 'balance') ASC, filename ASC, lineno DESC, id DESC",
  );
  const notes = new Map<string, Map<number, string>>();

  for (const [id, date, path, line, type, accounts, reason] of candidates.rows) {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof date !== "string"
      || typeof path !== "string" || !Object.hasOwn(files, path)
      || typeof line !== "number" || !Number.isSafeInteger(line) || line < 1 || !Array.isArray(accounts)) continue;

    const sources = accounts.filter(account =>
      typeof account === "string" && /^(Assets|Liabilities):/.test(account));
    const [account] = sources;
    if (sources.length !== 1 || typeof account !== "string") continue;

    if (type === "balance") {
      const statementDay = shiftDay(date, -1);
      const sourceLine = files[path].split("\n")[line - 1];
      const directive = sourceLine && withSource(sourceLine, parsed => parsed.getDirectives()[0]);
      if (statementDay && directive && directive.type === "balance" && directive.account === account)
        return { date: statementDay, account, currency: directive.amount.currency, path, line };
      continue;
    }

    if (type === "note") {
      // BQL exposes the address in #entries and the comment only in #notes.
      // The document outline ties each comment to its exact line.
      let comments = notes.get(path);
      if (!comments) {
        const parsed = new ParsedLedger(files[path]);
        try {
          comments = new Map();
          for (const { kind, range, detail } of parsed.getDocumentSymbols()) {
            if (kind === "note" && typeof detail === "string") comments.set(range.start_line + 1, detail);
          }
          notes.set(path, comments);
        } finally {
          parsed.free();
        }
      }
      const currency = comments.get(line)?.match(noteCurrency)?.[1];
      if (currency) return { date, account, currency, path, line };
      continue;
    }

    const counterparty = typeof reason === "string" ? counterparties.get(reason) : undefined;
    if (!counterparty || accounts.length !== 2 || !accounts.includes(counterparty)) continue;
    const { rows: postings } = ledger.query("SELECT account, currency, number WHERE id = " + id);
    if (postings.length !== 2) continue;
    const source = postings.find(([name]) => name === account);
    const counter = postings.find(([name]) => name === counterparty);
    const currency = source?.[1];
    if (typeof currency === "string" && counter?.[1] === currency
      && typeof source?.[2] === "string" && !/^-?0(?:\.0+)?$/.test(source[2]))
      return { date, account, currency, path, line };
  }
  return undefined;
}
