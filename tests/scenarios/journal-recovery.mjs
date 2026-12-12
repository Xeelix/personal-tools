import assert from "node:assert/strict";
import { build } from "esbuild";

export async function testJournalRecovery(batch, batches) {
  const journal = await import("data:text/javascript;base64," + Buffer.from((await build({
    entryPoints: ["src/modules/finance/storage/journal-save.ts"], bundle: true, write: false, format: "esm",
  })).outputFiles[0].text).toString("base64"));
  const { JournalSave, JournalOutcomeError } = journal;
  const records = new Map();
  let failedStorage = false;
  let failAfterWrite = false;
  let ignoreStorage = false;
  let unavailableJournal = false;
  let source = batch.before;
  const storage = {
    loadLocalStorage: key => structuredClone(records.get(key) ?? null),
    saveLocalStorage: (key, value) => {
      if (failedStorage || failAfterWrite && value?.kind === "saved") throw Error("storage");
      if (ignoreStorage) return;
      if (value == null) records.delete(key);
      else records.set(key, structuredClone(value));
    },
  };
  const read = async () => {
    if (unavailableJournal) throw Error("offline");
    return source;
  };
  const journalSave = new JournalSave(storage, read);
  const rows = batches.map(entry => ({ entry, touched: true }));
  {
    const slots = new Map();
    const local = { loadLocalStorage: key => structuredClone(slots.get(key) ?? null), saveLocalStorage: (key, value) => slots.set(key, structuredClone(value)) };
    let active = "personal-tools/finance/journal.beancount.md", text = batch.before;
    const recovery = new JournalSave(local, async () => text, () => active);
    assert.equal((await recovery.append(rows, batch, async update => { text = update(text); })).kind, "saved");
    active += ".md";
    assert.equal((await recovery.recover()).kind, "review", "Смена пути требует проверки, даже если байты совпадают");
  }

  failedStorage = true;
  let touchedVault = false;
  assert.throws(() => journalSave.storeDraft(rows), /устройстве/);
  assert.deepEqual(await journalSave.recover(), { kind: "draft", rows });
  await assert.rejects(journalSave.append(rows, batch, async () => { touchedVault = true; }), /устройстве/);
  assert.equal(touchedVault, false);
  assert.equal(source, batch.before);
  failedStorage = false;
  ignoreStorage = true;
  await assert.rejects(journalSave.append(rows, batch, async () => { touchedVault = true; }), /устройстве/);
  assert.equal(touchedVault, false);
  ignoreStorage = false;
  journalSave.storeDraft(rows);
  assert.deepEqual(await journalSave.append(rows, batch, async () => { throw Error("disk"); }),
    { kind: "draft", rows, restored: true });
  assert.equal(source, batch.before);
  unavailableJournal = true;
  await assert.rejects(journalSave.append(rows, batch, async () => { throw Error("interrupted"); }),
    JournalOutcomeError);
  unavailableJournal = false;
  assert.deepEqual(await new JournalSave(storage, read).recover(), { kind: "draft", rows, restored: true });

  failAfterWrite = true;
  await assert.rejects(journalSave.append(rows, batch, async update => {
    const pending = records.values().next().value;
    assert.equal(pending.kind, "pending");
    assert.match(pending.before, /^[a-f0-9]{64}$/);
    assert.match(pending.after, /^[a-f0-9]{64}$/);
    assert.notEqual(pending.before, pending.after);
    assert.deepEqual(pending.rows, rows);
    source = update(source);
    throw Error("app interrupted after write");
  }), JournalOutcomeError);
  assert.equal(source, batch.after);
  failAfterWrite = false;
  const reopened = new JournalSave(storage, read);
  assert.deepEqual(await reopened.recover(), { kind: "saved", rows, receipt: { lines: batch.lines } });
  assert.equal((await reopened.recover()).kind, "saved");
  await assert.rejects(reopened.append(rows, batch, async () => { touchedVault = true; }), /проверить, сохранилась ли предыдущая/);
  assert.equal(touchedVault, false);
  assert.equal(await reopened.acknowledge((await reopened.recover()).receipt), true);
  assert.equal(records.size, 0);
  assert.deepEqual(await reopened.recover(), { kind: "draft", rows: [] });

  source = batch.before;
  assert.deepEqual(await reopened.append(rows, batch, async update => {
    source = update(source) + "\n; добавление по Sync\n";
    throw Error("повторная внешняя запись");
  }), { kind: "saved", rows, receipt: { lines: batch.lines } });
  assert.deepEqual(await new JournalSave(storage, read).recover(),
    { kind: "saved", rows, receipt: { lines: batch.lines } });
  const openReceipt = (await reopened.recover()).receipt;
  source = "; сдвиг строк\n" + source;
  assert.equal(await reopened.sourceForReceipt(openReceipt, openReceipt.lines[0]), undefined);
  const shifted = await new JournalSave(storage, read).recover();
  assert.deepEqual(shifted, { kind: "review", rows, source, proposed: batch.after.slice(batch.before.length) });
  assert.equal(await reopened.acknowledge(openReceipt), false);
  assert.deepEqual(await reopened.resolve(shifted, false), { kind: "draft", rows: [] });

  source = batch.before;
  assert.deepEqual(await reopened.append(rows, batch, async update => {
    source = update(source);
  }), { kind: "saved", rows, receipt: { lines: batch.lines } });
  const [savedKey, savedRecord] = [...records.entries()][0];
  delete savedRecord.afterLength;
  delete savedRecord.proposed;
  records.set(savedKey, savedRecord);
  const oldReceipt = (await reopened.recover()).receipt;
  assert.deepEqual(oldReceipt, { lines: batch.lines });
  source = batch.before + "\n; старая квитанция после Sync";
  assert.deepEqual(await new JournalSave(storage, read).recover(), { kind: "review", rows, source, proposed: undefined });
  assert.equal(await reopened.acknowledge(oldReceipt), false);
  assert.deepEqual(await reopened.resolve(await reopened.recover(), true), { kind: "draft", rows });

  source = batch.before;
  const outside = batch.before + "\n; внешняя правка";
  const review = await reopened.append(rows, batch, async update => {
    source = outside;
    source = update(source);
    return source;
  });
  assert.equal(review.kind, "review");
  assert.equal(review.source, outside);
  assert.deepEqual(review.rows, rows);
  assert.equal(source, outside);
  assert.deepEqual(await (new JournalSave(storage, read)).recover(), review);
  source += "\n; другая правка";
  const latest = await reopened.resolve(review, false);
  assert.equal(latest.kind, "review");
  assert.deepEqual(await reopened.resolve(latest, true), { kind: "draft", rows });

  records.clear();
  source = batch.before;
  let holdConfirmation;
  let enteredConfirmation;
  let pauseReads = false;
  let confirmationReads = 0;
  const confirmationStarted = new Promise(resolve => { enteredConfirmation = resolve; });
  const raceSession = new JournalSave(storage, async () => {
    if (pauseReads && ++confirmationReads === 2) {
      await new Promise(resolve => { holdConfirmation = resolve; enteredConfirmation(); });
    }
    return source;
  });
  const visible = await raceSession.append(rows, batch, async update => { source = update(source); });
  pauseReads = true;
  const closing = raceSession.acknowledge(visible.receipt);
  await confirmationStarted;
  const nextForm = raceSession.recover();
  source = batch.before + "\n; замена журнала во время проверки квитанции";
  holdConfirmation();
  assert.equal(await closing, false);
  assert.deepEqual(await nextForm, { kind: "review", rows, source, proposed: batch.after.slice(batch.before.length) });

  records.clear();
  assert.equal(records.size, 0);
  assert.deepEqual(await reopened.recover(), { kind: "draft", rows: [] });
  console.log("Проверены сбой локального хранения, прерывание после записи, восстановление, конфликт.");
  return JournalSave;
}
