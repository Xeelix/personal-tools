import assert from "node:assert/strict";
import { build } from "esbuild";

export async function testBookWrites({ paths, diagnostics, validateBook, BookSnapshot, batchCandidate, BatchError }) {
  const compiled = await build({
    entryPoints: ["src/modules/finance/storage/book-writes.ts"], bundle: true, write: false, format: "esm",
  });
  const { BookWriteConflict, BookWrites } = await import(
    "data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64")
  );
  const [, accounts, journal, prices] = paths;
  const initial = {
    [paths[4]]: "",
    [paths[0]]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
    [accounts]: "2025-01-01 open Assets:Card TRY\n2025-01-01 open Expenses:Food\n",
    [journal]: "",
    [prices]: "",
  };
  const closed = initial[accounts] + "2025-02-01 close Assets:Card\n";
  const purchase = '2025-03-01 * "Покупка"\n  Assets:Card -1 TRY\n  Expenses:Food 1 TRY\n';
  const validate = (files, path) => {
    const errors = diagnostics(files, path);
    if (errors.length) throw Error(errors.map(error => error.code + " " + error.message).join("\n"));
  };

  validate({ ...initial, [accounts]: closed }, accounts);
  validate({ ...initial, [journal]: purchase }, journal);
  assert.throws(() => validate({ ...initial, [accounts]: closed, [journal]: purchase }, journal), /E1003/);

  let files = { ...initial };
  let beforeProcess;
  let afterProcess;
  let failRead = false;
  const read = async () => {
    if (failRead) throw Error("сбой повторного чтения");
    return { ...files };
  };
  const writes = new BookWrites({
    read,
    async process(path, update) {
      await beforeProcess?.(path);
      files[path] = update(files[path]);
      const written = files[path];
      writes.changed();
      await afterProcess?.(path);
      return written;
    },
  });
  const write = (path, source, prepare) => writes.run(async () => {
    const snapshot = await read();
    const candidate = current => validate({ ...current, [path]: source }, path);
    candidate(snapshot);
    await prepare?.();
    return writes.process(snapshot, path, (current) => {
      if (current !== snapshot[path]) throw Error("Изменился целевой файл");
      return source;
    }, candidate);
  });

  let releaseClose;
  let closeEntered;
  const closeWaiting = new Promise(resolve => { closeEntered = resolve; });
  beforeProcess = path => {
    if (path === accounts) return new Promise(resolve => {
      releaseClose = resolve;
      closeEntered();
    });
  };
  const closing = write(accounts, closed);
  await closeWaiting;
  const buying = write(journal, purchase);
  const rejectedPurchase = assert.rejects(buying, /E1003/);
  releaseClose();
  assert.equal(await closing, closed);
  await rejectedPurchase;
  assert.equal(files[journal], "");

  files = { ...initial };
  beforeProcess = path => {
    assert.equal(path, journal);
    files[accounts] = closed;
    writes.changed();
  };
  await assert.rejects(write(journal, purchase), error =>
    error instanceof BookWriteConflict && !error.committed && /E1003/.test(error.message));
  assert.equal(files[journal], "");
  assert.equal(files[accounts], closed);

  files = { ...initial };
  beforeProcess = undefined;
  afterProcess = () => {
    files[accounts] = closed;
    writes.changed();
  };
  await assert.rejects(write(journal, purchase), error =>
    error instanceof BookWriteConflict && error.committed && error.target === "confirmed" && /E1003/.test(error.message));
  assert.equal(files[journal], purchase);
  assert.equal(files[accounts], closed);

  files = { ...initial };
  afterProcess = () => { throw Error("сбой Vault после записи"); };
  await assert.rejects(write(journal, purchase), error =>
    error instanceof BookWriteConflict && error.committed && /сбой Vault после записи/.test(error.message));
  assert.equal(files[journal], purchase);

  files = { ...initial };
  const external = "; внешняя версия после записи\n";
  afterProcess = () => {
    assert.equal(files[journal], purchase);
    files[journal] = external;
  };
  await assert.rejects(write(journal, purchase), error =>
    error instanceof BookWriteConflict && error.committed && error.target === "changed");
  assert.equal(files[journal], external);

  files = { ...initial };
  afterProcess = () => { failRead = true; };
  await assert.rejects(write(journal, purchase), error =>
    error instanceof BookWriteConflict && error.committed && error.target === "unknown");
  assert.equal(files[journal], purchase);
  failRead = false;

  files = { ...initial };
  afterProcess = undefined;
  await assert.rejects(write(journal, purchase, () => {
    files[journal] = "; Sync\n";
  }), /целевой файл/);
  assert.equal(files[journal], "; Sync\n");
  assert.equal(await write(journal, files[journal] + purchase, () => {
    files[prices] = "2025-01-01 price USD 35 TRY\n";
  }), "; Sync\n" + purchase);
  assert.equal(files[prices], "2025-01-01 price USD 35 TRY\n");
  const draft = {
    kind: "Расход", id: "archive-race", date: "2025-03-01", source: "Assets:Card", target: "Expenses:Food",
    currency: "TRY", amount: "1", received: "", receivedCurrency: "", account: "", narration: "",
  };
  for (const field of ["source", "target"]) {
    const account = draft[field];
    const archived = initial[accounts].replace(
      new RegExp("(^[^\\n]*open " + account + "[^\\n]*)", "m"), "$1\n  archived: TRUE",
    );
    files = { ...initial, [journal]: purchase };
    const snapshot = await read();
    const entries = [draft];
    const edit = batchCandidate(snapshot, entries);
    beforeProcess = () => {
      files[accounts] = archived;
      writes.changed();
    };
    await assert.rejects(writes.process(snapshot, journal, () => edit.after,
      latest => batchCandidate({ ...latest, [journal]: edit.before }, entries)),
    error => error instanceof BookWriteConflict && !error.committed && error.cause instanceof BatchError
      && error.cause.index === 0 && error.cause.field === field && error.cause.message.includes(account));
    assert.equal(files[journal], purchase);
    assert.equal(files[accounts], archived);
    assert.throws(() => batchCandidate(files, entries), error =>
      error instanceof BatchError && error.index === 0 && error.field === field);

    const edited = { ...files, [journal]: purchase.replace("Покупка", "Исправлена историческая покупка") };
    assert.doesNotThrow(() => validateBook(edited));
    const book = new BookSnapshot(edited);
    try {
      assert.equal(book.history().entries[0].narration, "Исправлена историческая покупка");
    } finally {
      book.free();
    }
  }
  files = { ...initial };
  beforeProcess = undefined;
  afterProcess = undefined;
  const oldSnapshot = await read();
  files = Object.fromEntries(Object.entries(initial).map(([path, source]) => [path + ".md", source]));
  let processed = false;
  const switching = new BookWrites({ read, async process() { processed = true; return ""; } });
  await assert.rejects(switching.process(oldSnapshot, journal, () => "wrong", () => {}), /путь|файл|книга/i);
  assert.equal(processed, false);
  files = { ...initial };
  const checkPaths = new BookWrites({ read, matchesPaths: snapshot => Object.keys(snapshot).every(path => path in files) && Object.keys(files).every(path => path in snapshot),
    async process(path, update) { delete files[paths[4]]; files[path] = update(files[path]); return files[path]; } });
  await assert.rejects(checkPaths.process(await read(), journal, () => "wrong", () => {}), error => error instanceof BookWriteConflict && !error.committed);
  assert.equal(files[journal], initial[journal]);
  console.log("Проверены очередь записи, E1003 и архив при Sync, сохранность исторических проводок и результат записи журнала.");
}
