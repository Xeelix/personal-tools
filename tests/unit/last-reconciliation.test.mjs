import assert from "node:assert/strict";
import { loadLedger } from "../../scripts/load-ledger.mjs";

const { BookSnapshot, paths, batchCandidate } = await loadLedger();
const [main, accounts, journal, prices] = paths;
const book = {
  [paths[4]]: "",
  [main]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
  [accounts]: `2025-01-01 open Assets:Card TRY, USD
2025-01-01 open Assets:Cash TRY
2025-01-01 open Liabilities:Loan TRY
2025-01-01 open Equity:Opening
2025-01-01 open Equity:Finance:Unaccounted
`,
  [journal]: `2025-01-01 * "Остатки"
  Assets:Card  1000 TRY
  Equity:Opening  -1000 TRY
`,
  [prices]: "",
};
const priorJournal = book[journal] + `
2025-02-05 * "Сверка · Неучтённое движение"
  finance_reconcile: "unaccounted"
  Liabilities:Loan -12.50 TRY
  Equity:Finance:Unaccounted 12.50 TRY
2025-02-06 note Assets:Card "Сверка · 0 USD"
`;
const current = {
  id: "check", kind: "Сверка", date: "2025-02-15", source: "Liabilities:Loan",
  currency: "TRY", amount: "-12.50", narration: "Февраль",
};
const generated = batchCandidate({ ...book, [journal]: priorJournal }, [current]);
const caseBook = {
  ...book,
  [journal]: generated.after + `
2025-02-06 note Assets:Card "Обычная заметка в день сверки"
2025-02-07 * "Сверка · Неучтённое движение"
  Assets:Card  10 TRY
  Equity:Finance:Unaccounted  -10 TRY
2025-02-08 * "Неизвестная метка"
  finance_reconcile: "unknown"
  Assets:Card  10 TRY
  Equity:Finance:Unaccounted  -10 TRY
2025-02-09 * "Метка на нескольких счетах"
  finance_reconcile: "unaccounted"
  Assets:Card  10 TRY
  Assets:Cash  10 TRY
  Equity:Finance:Unaccounted  -20 TRY
2025-02-10 note Assets:Card "Сверка · 10 TRY ещё предстоит"
2025-02-14 note Assets:Cash "Сверка · 0 TRY"
2025-02-22 balance Assets:Cash 10 TRY
`,
  [prices]: '2025-02-12 note Assets:Cash "Сверка · 10 TRY"\n',
};
const snapshot = new BookSnapshot(caseBook);
try {
  assert.deepEqual(snapshot.errors, []);
  assert.equal(snapshot.lastReconciliation("2025-02-04"), undefined);
  assert.deepEqual(snapshot.lastReconciliation("2025-02-05"), {
    date: "2025-02-05", account: "Liabilities:Loan", currency: "TRY", path: journal, line: 5,
  });
  assert.deepEqual(snapshot.lastReconciliation("2025-02-11"), {
    date: "2025-02-06", account: "Assets:Card", currency: "USD", path: journal, line: 9,
  });
  assert.deepEqual(snapshot.lastReconciliation("2025-02-12"), {
    date: "2025-02-12", account: "Assets:Cash", currency: "TRY", path: prices, line: 1,
  });
  for (const asOf of ["2025-02-15", "2025-02-16", "2025-03-01"]) {
    assert.deepEqual(snapshot.lastReconciliation(asOf), {
      date: current.date, account: current.source, currency: current.currency, path: journal, line: generated.lines[0],
    });
  }
} finally {
  snapshot.free();
}
console.log("Проверены дата, адрес и валюта последней сверки с корректировкой и без неё.");
