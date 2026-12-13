import assert from "node:assert/strict";
import { loadLedger } from "../../scripts/load-ledger.mjs";

async function clickVisible(ev, wait, clickAt, expr) {
  await wait(`(${expr})?.getClientRects().length`);
  await ev(`(${expr}).scrollIntoView({ block: 'nearest' })`);
  const point = `(() => {
    const el = ${expr};
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    return el.contains(document.elementFromPoint(x, y)) && [x, y];
  })()`;
  await wait(point);
  await clickAt(...await ev(point));
}

export async function verifyEditorRouting(ev, wait, clickAt) {
  const root = "personal-tools/finance/main.beancount.md";
  const source = `app.vault.adapter.read(${JSON.stringify(root)})`;
  const original = await ev(source);
  await ev("void (window.financeQaSourceLeaf = app.workspace.getLeaf(false))");
  for (const path of ['personal-tools', 'personal-tools/finance']) {
    const folder = `document.querySelector('.nav-folder-title[data-path="${path}"]')`;
    await wait(`${folder}?.getClientRects().length`);
    if (await ev(`${folder}.parentElement.classList.contains('is-collapsed')`)) {
      await clickVisible(ev, wait, clickAt, folder);
    }
  }
  const title = `document.querySelector('.nav-file-title[data-path="${root}"]')`;
  await clickVisible(ev, wait, clickAt, title);
  const leaf = "window.financeQaSourceLeaf";
  const ledger = `${leaf}.view.getViewType() === 'personal-tools-beancount' && ${leaf}.view.file?.path === ${JSON.stringify(root)}`;
  await wait(`${ledger} && ${leaf}.view.contentEl.querySelector('.finance-token-keyword')`);
  await clickVisible(ev, wait, clickAt, title);
  await wait(`${ledger} && app.workspace.getLeavesOfType('personal-tools-beancount').length === 1`);
  assert.equal(await ev(source), original, "Открытие не должно менять текст книги");
  for (const path of ["ordinary.md", "other.beancount.md"]) {
    await ev(`${leaf}.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(path)}))`);
    await wait(`${leaf}.view.getViewType() === 'markdown' && ${leaf}.view.file?.path === ${JSON.stringify(path)}`);
  }
  await ev(`(async () => {
    await ${leaf}.openFile(app.vault.getAbstractFileByPath('personal-tools/finance/journal.beancount.md'));
    await ${leaf}.openFile(app.vault.getAbstractFileByPath('ordinary.md'));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  })()`);
  assert.equal(await ev(`${leaf}.view.getViewType() === 'markdown' && ${leaf}.view.file?.path === 'ordinary.md'`), true);
  console.log("Проверены один клик в проводнике, подсветка, повторное открытие и быстрый переход к заметке.");
}

export async function verifyMarkdown(ev, wait, clickAt) {
  const locale = await ev("document.documentElement.lang.toLowerCase().split('-')[0]");
  const { saved, restore, unsaved } = {
    ru: { saved: "Сохранено", restore: "Восстановить эту версию", unsaved: "Изменения не сохранены." },
    en: { saved: "Saved", restore: "Restore", unsaved: "Changes were not saved." },
  }[locale];
  const journal = "personal-tools/finance/journal.beancount.md";
  const source = `app.vault.adapter.read(${JSON.stringify(journal)})`;
  await ev("app.internalPlugins.plugins['file-recovery'].instance.options.intervalMinutes=0");
  await ev(`app.vault.process(app.vault.getAbstractFileByPath(${JSON.stringify(journal)}), text => text + ${JSON.stringify("\n; recovery baseline\n")})`);
  const baseline = await ev(source);
  let baselineStored = false;
  for (let i = 0; i < 100 && !baselineStored; i++) {
    baselineStored = await ev(`(async () => (await app.internalPlugins.plugins['file-recovery'].instance.getLastVersionByPath(${JSON.stringify(journal)}))?.data === ${JSON.stringify(baseline)})()`);
    if (!baselineStored) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(baselineStored, true);
  await ev("app.commands.commands['personal-tools:open'].callback()");
  const dashboard = `[...document.querySelectorAll('.workspace-leaf.mod-active .finance-dashboard-embedded')].find(el => el.getClientRects().length)`;
  await wait(`${dashboard}?.querySelector('.finance-home-total')?.textContent`);
  const engine = await loadLedger();
  const readBook = () => ev(`(async () => Object.fromEntries(await Promise.all(${JSON.stringify(engine.paths)}.map(
    async path => [path, await app.vault.adapter.read(path)]))))()`);
  const original = await readBook();
  const inspected = engine.inspect(original);
  const dialog = "document.querySelector('.finance-operation-modal .modal-content')";
  const field = name => `${dialog}?.querySelector('[data-focus="${name}"]')`;
  const click = expr => clickVisible(ev, wait, clickAt, expr);
  await click(`${dashboard}?.querySelector('.finance-quick-expense:not([hidden])')`);
  await wait(field("source"));
  for (const [name, account] of [["source", "Assets:Cash"], ["target", "Expenses:Food"]]) {
    await click(field(name));
    await click(`${dialog}?.querySelector('.finance-input-picker .finance-picker-option[data-account="${account}"]')`);
  }
  await ev(`(() => {const el=${field("amount")}; el.value='1'; el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const before = await ev(source);
  await click(field("save"));
  const receipt = `${dialog}?.querySelector('.finance-input-row-button')`;
  await wait(receipt);
  const after = await ev(source);
  assert.notEqual(after, before);
  assert.ok(after.startsWith(before));
  await click(receipt);
  await wait("app.workspace.activeLeaf?.view?.session?.editor");
  assert.equal(await ev("app.workspace.activeLeaf.view.file.path"), journal);
  assert.equal(await ev("app.workspace.activeLeaf.view.getViewType()"), "personal-tools-beancount");
  await wait("(() => {const e=app.workspace.activeLeaf?.view?.session?.editor;return e && e.state.doc.lineAt(e.state.selection.main.head).number > 1;})()");
  const selectedLine = await ev("app.workspace.activeLeaf.view.session.editor.state.doc.lineAt(app.workspace.activeLeaf.view.session.editor.state.selection.main.head).number");
  assert.ok(selectedLine > 1);
  await ev("app.workspace.activeLeaf.view.session.format()");
  await ev("app.workspace.activeLeaf.view.session.save()");
  await wait(`app.workspace.activeLeaf.view.session.status.textContent === ${JSON.stringify(saved)}`);
  const formatted = await ev(source);
  const invalid = formatted + '\n2025-01-01 * "unterminated\n';
  await ev(`(async () => { const session=app.workspace.activeLeaf.view.session;
    session.editor.dispatch({changes:{from:0,to:session.editor.state.doc.length,insert:${JSON.stringify(invalid)}}});
    await session.save(); })()`);
  assert.equal(await ev(source), formatted, "Некорректный текст не должен попасть в файл");
  assert.equal(await ev("app.workspace.activeLeaf.view.session.issues.childElementCount > 0"), true);
  await ev(`(() => {
    const clipboard = navigator.clipboard;
    const write = clipboard.writeText;
    window.financeQaClipboardWrites = [];
    clipboard.writeText = async text => { window.financeQaClipboardWrites.push(text); };
    window.financeQaRestoreClipboard = () => { clipboard.writeText = write; };
  })()`);
  await ev("app.workspace.activeLeaf.detach()");
  const notice = `Array.from(document.querySelectorAll('.notice')).some(el => el.textContent === ${JSON.stringify(unsaved)})`;
  await ev(`app.workspace.getLeaf('tab').setViewState({type:'personal-tools-beancount',state:{file:${JSON.stringify(journal)}},active:true})`);
  await wait("app.workspace.activeLeaf?.view?.session?.editor");
  assert.equal(await ev("app.workspace.activeLeaf.view.session.editor.state.sliceDoc()"), formatted,
    "Закрытый редактор не восстанавливает несохранённый текст");
  await wait(notice);
  assert.deepEqual(await ev("financeQaClipboardWrites"), [], "Закрытие не записывает в буфер обмена");
  await ev("financeQaRestoreClipboard()");
  await ev("app.workspace.activeLeaf.detach()");
  await ev(`app.internalPlugins.plugins['file-recovery'].instance.openModal(${JSON.stringify(journal)})`);
  let found = false;
  const items = "document.querySelectorAll('.modal.mod-sync-history .file-recovery-list-item-header')";
  await wait(items + ".length >= 2");
  const count = await ev(items + ".length");
  for (let i = 0; i < count; i++) {
    await click(`${items}[${i}]`);
    for (let retry = 0; retry < 10 && !found; retry++) {
      const displayed = await ev("document.querySelector('.modal.mod-sync-history textarea.file-recovery-text')?.value");
      found = displayed === baseline;
      if (!found) await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (found) break;
  }
  assert.equal(found, true, `Штатный Recovery должен содержать прежний снимок (вариантов в списке: ${count})`);
  await click(`[...document.querySelectorAll('.modal.mod-sync-history button')].find(b => b.textContent.trim() === ${JSON.stringify(restore)})`);
  for (let i = 0; i < 50 && await ev(source) !== baseline; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(await ev(source), baseline, "Recovery восстановил точные байты текста");
  const restored = await readBook();
  assert.deepEqual(restored, original);
  engine.validateBook(restored);
  assert.deepEqual(engine.inspect(restored), inspected,
    "После Recovery совпадают результаты проверки, проводки и остатки всей книги");
  await click("document.querySelector('.modal.mod-sync-history .modal-header-button')");
  for (const path of ["ordinary.md", "other.beancount.md"]) {
    await ev(`app.workspace.activeLeaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(path)}))`);
    await wait(`app.workspace.activeLeaf?.view?.file?.path === ${JSON.stringify(path)}`);
    assert.equal(await ev("app.workspace.activeLeaf.view.getViewType()"), "markdown");
  }
  console.log("Проверены .md-книга, обычные заметки, расход, редактор и восстановление прежнего снимка File Recovery с валидацией книги.");
}

export async function verifyEditorWrites(ev, wait, clickAt) {
  const path = "personal-tools/finance/journal.beancount.md";
  const file = `app.vault.getAbstractFileByPath(${JSON.stringify(path)})`;
  const read = `app.vault.adapter.read(${JSON.stringify(path)})`;
  const session = "app.workspace.activeLeaf?.view?.session";
  const doc = `${session}?.editor.state.sliceDoc()`;
  const open = async text => {
    await ev(`app.workspace.getLeaf('tab').openFile(${file})`);
    await wait(`${doc} === ${JSON.stringify(text)}`);
  };
  const edit = text => `{
    const editor = ${session}.editor;
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: ${JSON.stringify(text)} } });
  }`;
  const closeButton = "app.workspace.activeLeaf.tabHeaderEl.querySelector('.workspace-tab-header-inner-close-button')";
  const original = await ev(read);
  const saved = original + "; autosaved\n";
  await open(original);
  await ev(edit(saved));
  await wait(`${session}?.status.textContent === 'Сохранено'`);
  assert.equal(await ev(read), saved);

  const pending = saved + "; in-flight\n";
  await ev(`(() => {
    const active = window.financeQaClosing = ${session};
    const storage = active.host.writes.host;
    const process = storage.process;
    storage.process = async (path, update) => {
      storage.process = process;
      const written = await process(path, update);
      await new Promise(resolve => { window.financeQaRelease = resolve; });
      return written;
    };
    ${edit(pending)}
  })()`);
  await wait("typeof window.financeQaRelease === 'function'");
  assert.equal(await ev(read), pending);
  await ev(`(() => {
    const editor = ${session}.editor;
    editor.focus();
    editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'z', code: 'KeyZ', metaKey: true, bubbles: true, cancelable: true,
    }));
  })()`);
  assert.equal(await ev(doc), saved);
  try {
    await clickVisible(ev, wait, clickAt, closeButton);
    await wait("window.financeQaClosing.closing && app.workspace.getLeavesOfType('personal-tools-beancount').length === 0");
    assert.equal(await ev("window.financeQaClosing.closed"), false, "Obsidian отсоединяет вкладку до окончания onClose");
  } finally {
    await ev("window.financeQaRelease()");
  }
  await wait("window.financeQaClosing.closed");
  assert.equal(await ev(read), saved, "Закрытие дождалось записи и сохранило последнюю отмену");
  await ev("delete window.financeQaClosing; delete window.financeQaRelease");

  const external = saved + "; external\n";
  const local = saved + "; local\n";
  await open(saved);
  await ev(`(async () => {
    await app.vault.modify(${file}, ${JSON.stringify(external)});
    ${edit(local)}
    await ${session}.save();
  })()`);
  assert.equal(await ev(read), external, "Редактор не перезаписывает внешние изменения");
  assert.equal(await ev(doc), local);
  assert.equal(await ev(`${session}.status.textContent`), "Файл изменился вне редактора");
  const copy = `Array.from(app.workspace.activeLeaf.view.contentEl.querySelectorAll('button')).find(b => b.textContent === 'Скопировать текст и перечитать')`;
  await ev(`(() => {
    const clipboard = navigator.clipboard;
    const write = clipboard.writeText;
    clipboard.writeText = async text => { window.financeQaCopied = text; clipboard.writeText = write; };
  })()`);
  await clickVisible(ev, wait, clickAt, copy);
  await wait(`${doc} === ${JSON.stringify(external)}`);
  assert.equal(await ev("window.financeQaCopied"), local);

  const unconfirmed = external + "; unconfirmed\n";
  const competing = external + "; superseded\n";
  await ev(`(async () => {
    const storage = ${session}.host.writes.host;
    const { process, read } = storage;
    storage.process = async (path, update) => {
      const written = await process(path, update);
      await app.vault.modify(${file}, ${JSON.stringify(competing)});
      storage.read = async () => { throw Error('QA: read after write failed'); };
      return written;
    };
    try {
      ${edit(unconfirmed)}
      await ${session}.save();
    } finally {
      Object.assign(storage, { process, read });
    }
  })()`);
  const warning = "Не удалось подтвердить сохранение изменений.";
  assert.equal(await ev(`${session}.status.textContent`), warning);
  assert.equal(await ev(doc), unconfirmed);
  await ev("delete window.financeQaCopied; app.workspace.activeLeaf.detach()");
  await wait(`Array.from(document.querySelectorAll('.notice')).some(el => el.textContent === ${JSON.stringify(warning)})`);
  assert.equal(await ev(read), competing, "Неподтверждённая запись не повторяется при закрытии");
  await open(competing);
  await ev("app.workspace.activeLeaf.detach()");
  console.log("Редактор: автосохранение, отмена при незавершённой записи, закрытие, ручное копирование при конфликте и ошибка проверки записи.");
}
