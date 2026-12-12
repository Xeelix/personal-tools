import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { loadLedger } from "../../scripts/load-ledger.mjs";

const engine = await loadLedger();
const compiled = await build({
  stdin: { contents: `export * from './src/modules/finance/domain/book.ts';
    export * from './src/modules/finance/storage/book-writes.ts';
    export * from './src/modules/finance/storage/journal-save.ts';
    export * from './src/modules/finance/storage/onboarding.ts';`, resolveDir: process.cwd() },
  bundle: true, write: false, format: "esm",
});
const { resolveBookPaths, BookWrites, JournalSave, canCreateBook, createBook } = await import(
  "data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64")
);
const folder = "personal-tools/finance/";
const names = ["main", "accounts", "categories", "journal", "prices"].map(name => `${name}.beancount.md`);
const [main, accounts, categories, journal, prices] = names.map(name => folder + name);
const fixture = {
  [main]: names.slice(1).map(name => `include "${name}"`).join("\n") + "\n",
  [accounts]: "2020-01-01 open Assets:Cash USD\n2020-01-01 open Equity:Opening\n",
  [categories]: "2020-01-01 open Expenses:Food USD\n",
  [journal]: '2020-01-02 * "Open"\n  Assets:Cash 10 USD\n  Equity:Opening -10 USD\n',
  [prices]: "2020-01-01 price EUR 1.20 USD\n",
};
const entry = { kind: "Расход", id: "1".repeat(32), date: "2020-01-03", source: "Assets:Cash",
  target: "Expenses:Food", amount: "1", currency: "USD", narration: "Synthetic", account: "",
  received: "", receivedCurrency: "" };
const resolve = files => resolveBookPaths(path => Object.hasOwn(files, path) ? "file" : undefined);

test("nested relative includes preserve vault paths through a write and reconciliation", async () => {
  const files = { ...fixture };
  assert.deepEqual(resolve(files), { kind: "book", main, accounts, categories, journal, prices });
  engine.validateBook(files);
  const writes = new BookWrites({
    read: async () => ({ ...files }),
    process: async (path, update) => { assert.equal(path, journal); return files[path] = update(files[path]); },
  });
  const reconcile = { ...entry, kind: "Сверка", id: "2".repeat(32), amount: "9" };
  assert.equal(engine.reconciliationPreview(files, [entry], reconcile).bookBalance, "9");
  const edit = engine.batchCandidate(files, [entry, reconcile]);
  assert.equal(edit.path, journal);
  const storage = new Map();
  let currentPath = journal;
  const save = new JournalSave({ loadLocalStorage: key => storage.get(key), saveLocalStorage: (key, value) => storage.set(key, value) },
    async () => files[journal], () => currentPath);
  const rows = [entry, reconcile].map(entry => ({ touched: true, entry }));
  const receipt = await save.append(rows, edit, update => writes.run(() =>
    writes.process({ ...files }, edit.path, update, engine.validateBook)));
  assert.equal(receipt.kind, "saved");
  assert.equal((await save.recover()).kind, "saved");
  currentPath = `copy/${journal}`;
  // Even identical journal bytes in the other location cannot confirm this receipt.
  assert.equal((await save.recover()).kind, "review");
  engine.validateBook(files);
  assert.deepEqual(Object.keys(files), Object.keys(fixture));
  const book = new engine.BookSnapshot(files);
  try {
    assert.deepEqual(book.errors, []);
    assert.equal(book.catalog().accounts.find(account => account.account === entry.target).declaration.path, categories);
    assert.equal(book.prices()[0].currency, "EUR");
    const first = book.history().entries[0];
    assert.equal(first.path, journal);
    assert.match(book.sourceText(first.path, first.line), /Synthetic/);
    assert.equal(book.lastReconciliation(entry.date).path, journal);
    assert.equal(book.accountBalances(entry.date).find(row => row.account === entry.source).amounts[0].number, "9");
  } finally { book.free(); }
});

test("incomplete books block setup and writes", async () => {
  for (const path of Object.keys(fixture)) {
    const files = { ...fixture };
    delete files[path];
    const host = { kind: name => Object.hasOwn(files, name) ? "file" : undefined };
    assert.equal(resolve(files).kind, "conflict");
    assert.equal(canCreateBook(host), false);
    await assert.rejects(createBook(host, engine.validateBook), /неполный/i);
    assert.throws(() => engine.batchCandidate(files, [entry]), /неполный/i);
  }
  const missingInclude = { ...fixture, [main]: fixture[main].replace(`include "${names[2]}"\n`, "") };
  assert.throws(() => engine.batchCandidate(missingInclude, [entry]), /include "categories\.beancount\.md"/);
});

test("setup stops if a synced file appears", async () => {
  const files = {};
  const created = [];
  const host = {
    kind: path => ["personal-tools", "personal-tools/finance"].includes(path) ? "folder" : Object.hasOwn(files, path) ? "file" : undefined,
    read: async path => files[path],
    createFile: async (path, text) => {
      files[path] = text;
      created.push(path);
      if (path === accounts) files[journal] = fixture[accounts];
    },
  };
  await assert.rejects(createBook(host, engine.validateBook), /файл/i);
  assert.deepEqual(created, [accounts]);
  assert.equal(files[journal], fixture[accounts]);
});
