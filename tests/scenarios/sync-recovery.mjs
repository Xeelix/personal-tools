import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

export async function testSyncRestore(engine, JournalSave) {
  const { paths, BookSnapshot, batchCandidate, validateBook } = engine;
  const [, accounts, journal, prices] = paths;
  const root = await mkdtemp(join(tmpdir(), "finance-delivery-"));
  const bundled = await build({ entryPoints: ["src/modules/finance/storage/book-writes.ts"], bundle: true, format: "esm", write: false });
  const { BookWrites } = await import("data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64"));
  const book = {
    [paths[4]]: "",
    [paths[0]]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
    [accounts]: ["2025-01-01 open Assets:Card TRY", "2025-01-01 open Equity:Opening", "2025-01-01 open Expenses:Food"].join("\n"),
    [journal]: '2025-01-01 * "Начальный остаток"\n  Assets:Card 1000 TRY\n  Equity:Opening\n',
    [prices]: "2025-01-01 price USD 35 TRY\n",
  };
  const makeDevice = dir => {
    const location = join(root, dir);
    const read = async () => Object.fromEntries(await Promise.all(paths.map(async p => [p, await readFile(join(location, p), "utf8")])));
    const files = new Map();
    const local = {
      loadLocalStorage: key => structuredClone(files.get(key)),
      saveLocalStorage: (key, value) => files.set(key, structuredClone(value)),
    };
    const writes = new BookWrites({
      read,
      async process(path, update) {
        const target = join(location, path);
        const next = update(await readFile(target, "utf8"));
        await writeFile(target, next);
        writes.changed();
        return next;
      },
    });
    const recovery = () => new JournalSave(local, () => readFile(join(location, journal), "utf8"));
    const purchase = async (id, amount) => writes.run(async () => {
      const files = await read();
      const entry = { id: id.repeat(32), kind: "Расход", date: "2025-01-02", account: "", source: "Assets:Card",
        target: "Expenses:Food", amount, currency: "TRY", received: "", receivedCurrency: "", narration: "Продукты" };
      const edit = batchCandidate(files, [entry]);
      const result = await recovery().append([{ entry, touched: true }], edit, update =>
        writes.process(files, journal, update, current => validateBook({ ...current, [journal]: edit.after })));
      assert.equal(result.kind, "saved");
      return result.receipt;
    });
    return { location, read, writes, purchase, recovery };
  };
  const deliver = async (from, to, names = paths) => {
    // A sync provider delivers file bytes. It never copies the private receipt or draft.
    for (const path of names) {
      await cp(join(from.location, path), join(to.location, path));
      to.writes.changed();
    }
  };
  const verify = async (device, wanted, count) => {
    const files = await device.read();
    validateBook(files);
    const snapshot = new BookSnapshot(files);
    try {
      const balance = snapshot.balances("2025-01-31").rows.find(([name]) => name === "Assets:Card")[1];
      assert.deepEqual(balance.positions.map(p => p.units), [{ currency: "TRY", number: wanted }]);
      assert.equal(snapshot.history().entries.length, count);
    } finally { snapshot.free(); }
  };
  try {
    const [a, b, restored] = ["device-a", "device-b", "restored"].map(makeDevice);
    for (const device of [a, b, restored]) await mkdir(join(device.location, "personal-tools/finance"), { recursive: true });
    for (const path of paths) await writeFile(join(a.location, path), book[path]);
    await deliver(a, b);
    const receipt = await a.purchase("a", "350");
    await deliver(a, b, [journal]);
    await verify(b, "650", 2);
    await b.purchase("b", "35");
    await deliver(b, a, [journal]);
    await deliver(b, a, [journal]);
    await verify(a, "615", 3);
    assert.deepEqual((await a.recovery().recover()).receipt, receipt);
    await deliver(a, restored);
    assert.deepEqual(await restored.read(), await a.read());
    await verify(restored, "615", 3);
    assert.deepEqual(await restored.recovery().recover(), { kind: "draft", rows: [] });
    for (const device of [a, b]) {
      const session = device.recovery();
      const state = await session.recover();
      assert.equal(state.kind, "saved");
      assert.equal(await session.acknowledge(state.receipt), true);
    }
    // Both devices start from the same journal. The replacement arriving on A
    // contains B's independent purchase but lacks the operation A confirmed.
    await a.purchase("c", "10");
    const openReceipt = a.recovery();
    const saved = await openReceipt.recover();
    assert.equal(saved.kind, "saved");
    await b.purchase("d", "20");
    const external = (await b.read())[journal];
    await deliver(b, a, [journal]);
    assert.equal(await openReceipt.acknowledge(saved.receipt), false);
    const restart = a.recovery();
    const review = await restart.recover();
    assert.equal(review.kind, "review");
    assert.equal(review.source, external);
    assert.equal(review.rows[0].entry.id, "c".repeat(32));
    assert.match(review.proposed, /Assets:Card {2}-10 TRY/);
    assert.deepEqual(await restart.resolve(review, true), { kind: "draft", rows: review.rows });
    assert.equal((await a.read())[journal], external);
    await verify(a, "595", 4);
    console.log("Проверены передача A → B → A, повторная доставка и восстановление. Сверка сохранила обе версии после замены журнала по Sync.");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
