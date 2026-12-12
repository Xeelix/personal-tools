import assert from "node:assert/strict";
import { build } from "esbuild";
import { loadLedger } from "../../scripts/load-ledger.mjs";

const compiled = await build({ entryPoints: ["src/modules/finance/domain/book.ts"], bundle: true, write: false, format: "esm" });
const { resolveBookPaths } = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
assert.equal(typeof resolveBookPaths, "function", "Должно быть доступно определение активного формата книги");
const markdown = ["main", "accounts", "journal", "prices", "categories"].map(name => `personal-tools/finance/${name}.beancount.md`);
const resolve = entries => resolveBookPaths(path => entries.has(path) ? "file" : undefined);
assert.equal(resolve(new Set()).kind, "empty");
const result = resolve(new Set(markdown));
assert.equal(result.kind, "book");
assert.deepEqual([result.main, result.accounts, result.journal, result.prices, result.categories], markdown);
assert.equal(result.categories, markdown[4]);
assert.equal(resolve(new Set([markdown[4]])).kind, "conflict");
assert.equal(resolve(new Set([markdown[1]])).kind, "conflict");
assert.equal(resolveBookPaths(path => path === markdown[0] ? "folder" : undefined).kind, "conflict");
const engine = await loadLedger();
const fixture = names => ({
  [names[0]]: names.slice(1).map(path => `include "${path.split("/").pop()}"`).join("\n"),
  [names[1]]: "2020-01-01 open Assets:Cash USD\n2020-01-01 open Expenses:Food\n2020-01-01 open Equity:Opening\n",
  [names[2]]: '2020-01-02 * "Open"\n  Assets:Cash 10 USD\n  Equity:Opening -10 USD\n',
  [names[3]]: "", [names[4]]: "",
});
const newBook = fixture(markdown);
const entry = { kind: "Расход", date: "2020-01-03", source: "Assets:Cash", target: "Expenses:Food", amount: "1", currency: "USD", received: "", receivedCurrency: "", narration: "Synthetic", account: "" };
assert.equal(engine.candidate(newBook, entry).path, markdown[2]);
const files = fixture(markdown);
const categories = markdown[4];
files[categories] = "2020-01-01 open Expenses:Other\n";
const edit = engine.directoryCandidate(files, { kind: "add", directory: "categories", account: "Expenses:New", name: "New", date: "2020-01-01", currencies: "" });
assert.equal(edit.path, categories);
engine.validateBook({ ...files, [edit.path]: edit.after });
const brokenInclude = { ...files, [markdown[0]]: files[markdown[0]].replace("journal.beancount.md", "missing.md") };
assert.throws(() => engine.validateBook(brokenInclude));
const onboardingCompiled = await build({ entryPoints: ["src/modules/finance/storage/onboarding.ts"], bundle: true, write: false, format: "esm" });
const onboarding = await import("data:text/javascript;base64," + Buffer.from(onboardingCompiled.outputFiles[0].text).toString("base64"));
const staged = new Map(), folders = new Set();
const host = { kind: path => staged.has(path) ? "file" : folders.has(path) ? "folder" : undefined,
  read: async path => staged.get(path), createFile: async (path, text) => { staged.set(path, text); },
  createFolder: async path => { folders.add(path); } };
await onboarding.createBook(host, engine.validateBook);
assert.deepEqual([...staged.keys()].sort(), ["accounts", "categories", "journal", "main", "prices"].map(name => `personal-tools/finance/${name}.beancount.md`));
console.log("Проверено определение формата книги и конфликтов путей.");
