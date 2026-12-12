import assert from "node:assert/strict";
import { build } from "esbuild";

export async function testOnboarding({ validateBook, BookSnapshot }) {
  const compiled = await build({ entryPoints: ["src/modules/finance/storage/onboarding.ts"], bundle: true, write: false, format: "esm" });
  const { canCreateBook, createBook } = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
  const [main, accounts, journal, prices, categories] = ["main", "accounts", "journal", "prices", "categories"].map(name => `personal-tools/finance/${name}.beancount.md`);
  const staged = new Map(), folders = new Set(), writes = [];
  let override;
  const host = {
    kind: path => staged.has(path) ? "file" : folders.has(path) ? "folder" : undefined,
    read: async path => staged.get(path),
    createFolder: async path => { assert.ok(!host.kind(path)); folders.add(path); },
    createFile: async (path, source) => {
      await override?.(path);
      if (host.kind(path)) throw Error("already exists");
      writes.push(path); staged.set(path, source);
    },
  };
  const install = () => createBook(host, validateBook);
  const reset = () => { staged.clear(); folders.clear(); writes.length = 0; override = undefined; };
  assert.equal(canCreateBook(host), true);
  await install();
  assert.deepEqual(writes, [accounts, journal, prices, categories, main]);
  assert.equal(canCreateBook(host), false);
  const snapshot = new BookSnapshot(Object.fromEntries(staged));
  try { assert.deepEqual(snapshot.catalog().accounts, []); } finally { snapshot.free(); }
  for (const path of [accounts, journal, prices, categories]) assert.equal(staged.get(path), "");
  assert.equal(staged.get(main), ['option "operating_currency" "USD"', ...[accounts, journal, prices, categories].map(path => `include "${path.split("/").pop()}"`), ""].join("\n"));
  await install();
  assert.equal(writes.length, 5);
  for (const path of [main, accounts, journal, prices, categories]) {
    reset(); staged.set(path, "; незавершённая книга\n");
    assert.equal(canCreateBook(host), false);
    await assert.rejects(install(), /неполный/i);
    assert.deepEqual(writes, []);
    assert.equal(staged.get(path), "; незавершённая книга\n");
  }
  reset();
  override = path => { if (path === journal) staged.set(categories, "; sync\n"); };
  await assert.rejects(install(), /файл/i);
  assert.equal(staged.has(main), false);
  assert.equal(staged.get(categories), "; sync\n");
  reset();
  override = path => { if (path === prices) throw Error("injected disk failure"); };
  await assert.rejects(install(), /injected disk failure/);
  assert.equal(staged.has(main), false);
  assert.equal(canCreateBook(host), false);
  await assert.rejects(install(), /неполный/i);
  console.log("Проверены создание .md-книги, отказ при частичных наборах и гонке Sync.");
}
