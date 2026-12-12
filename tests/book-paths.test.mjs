import assert from "node:assert/strict";
import { build } from "esbuild";
import { loadLedger } from "../scripts/load-ledger.mjs";

const compiled = await build({ entryPoints: ["src/modules/finance/book.ts"], bundle: true, write: false, format: "esm" });
const { resolveBookPaths } = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
assert.equal(typeof resolveBookPaths, "function", "Должно быть доступно определение активного формата книги");
const legacy = ["main.beancount", "Finance/accounts.beancount", "Finance/journal.beancount", "Finance/prices.beancount"];
const markdown = legacy.map(path => path + ".md");
const resolve = entries => resolveBookPaths(path => entries.has(path) ? "file" : undefined);
assert.equal(resolve(new Set()).kind, "empty");
assert.notEqual(resolve(new Set(legacy)).kind, "book", "Старое расширение больше не открывает книгу");
const result = resolve(new Set(markdown));
assert.equal(result.kind, "book");
assert.deepEqual([result.main, result.accounts, result.journal, result.prices], markdown);
assert.equal(result.categories, "Finance/categories.beancount.md");
assert.equal(resolve(new Set([...legacy, ...markdown])).kind, "book");
assert.equal(resolve(new Set([legacy[0], ...markdown.slice(1)])).kind, "conflict");
assert.equal(resolve(new Set(["Finance/categories.beancount.md"])).kind, "conflict");
assert.equal(resolve(new Set([markdown[1]])).kind, "conflict");
assert.equal(resolveBookPaths(path => path === markdown[0] ? "folder" : undefined).kind, "conflict");
const engine = await loadLedger();
const fixture = names => ({
  [names[0]]: names.slice(1).map(path => `include "${path}"`).join("\n"),
  [names[1]]: "2020-01-01 open Assets:Cash USD\n2020-01-01 open Expenses:Food\n2020-01-01 open Equity:Opening\n",
  [names[2]]: '2020-01-02 * "Open"\n  Assets:Cash 10 USD\n  Equity:Opening -10 USD\n',
  [names[3]]: "",
});
const newBook = fixture(markdown);
assert.throws(() => engine.validateBook(fixture(legacy)), /Книга не найдена/);
const entry = { kind: "Расход", date: "2020-01-03", source: "Assets:Cash", target: "Expenses:Food", amount: "1", currency: "USD", received: "", receivedCurrency: "", narration: "Synthetic", account: "" };
assert.equal(engine.candidate(newBook, entry).path, markdown[2]);
const files = fixture(markdown);
const categories = "Finance/categories.beancount.md";
files[markdown[0]] += `\ninclude "${categories}"`;
files[categories] = "2020-01-01 open Expenses:Other\n";
const edit = engine.directoryCandidate(files, { kind: "add", directory: "categories", account: "Expenses:New", name: "New", date: "2020-01-01", currencies: "" });
assert.equal(edit.path, categories);
engine.validateBook({ ...files, [edit.path]: edit.after });
const noCategories = fixture(markdown);
assert.equal(engine.directoryCandidate(noCategories, { kind: "add", directory: "categories", account: "Expenses:New", name: "New", date: "2020-01-01", currencies: "" }).path, markdown[1]);
const brokenInclude = { ...files, [markdown[0]]: files[markdown[0]].replace(markdown[2], markdown[2] + ".missing") };
assert.throws(() => engine.validateBook(brokenInclude));
const onboardingCompiled = await build({ entryPoints: ["src/modules/finance/onboarding.ts"], bundle: true, write: false, format: "esm" });
const onboarding = await import("data:text/javascript;base64," + Buffer.from(onboardingCompiled.outputFiles[0].text).toString("base64"));
const staged = new Map(), folders = new Set();
const host = { kind: path => staged.has(path) ? "file" : folders.has(path) ? "folder" : undefined,
  read: async path => staged.get(path), createFile: async (path, text) => { staged.set(path, text); },
  createFolder: async path => { folders.add(path); }, hasLegacyOperations: () => false };
await onboarding.createBook(host, engine.validateBook);
assert.deepEqual([...staged.keys()].sort(), [...markdown].sort());
console.log("Проверено определение формата книги и конфликтов путей.");
