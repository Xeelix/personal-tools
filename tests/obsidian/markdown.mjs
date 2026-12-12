import assert from "node:assert/strict";

export async function verifyEditorRouting(ev, wait, clickAt) {
  const root = "personal-tools/finance/main.beancount.md";
  const source = `app.vault.adapter.read(${JSON.stringify(root)})`;
  const original = await ev(source);
  await ev("void (window.financeQaSourceLeaf = app.workspace.getLeaf(false))");
  const title = "document.querySelector('.nav-file-title[data-path=\"personal-tools/finance/main.beancount.md\"]')";
  await wait(title);
  const point = await ev(`(() => {
    const rect = ${title}.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  await clickAt(point.x, point.y);
  const leaf = "window.financeQaSourceLeaf";
  const ledger = `${leaf}.view.getViewType() === 'personal-tools-beancount' && ${leaf}.view.file?.path === ${JSON.stringify(root)}`;
  await wait(`${ledger} && ${leaf}.view.contentEl.querySelector('.finance-token-keyword')`);
  await clickAt(point.x, point.y);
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
  await wait("document.querySelector('.finance-home-total')?.textContent");
  await ev(`(async () => { const finance=app.workspace.getLeavesOfType('personal-tools-dashboard')[0].view.plugin;
    const engine=await finance.engine(); window.financeQaBaseline=engine.inspect(await finance.read()); })()`);
  const dialog = "app.workspace.getLeavesOfType('personal-tools-dashboard')[0]?.view?.plugin?.input?.modalEl?.querySelector('.modal-content')";
  const field = name => `${dialog}?.querySelector('[data-focus="${name}"]')`;
  const click = async expr => { await wait(expr); await ev(expr + ".click()"); };
  const expenseButton = "document.querySelector('.finance-quick-expense:not([hidden])')";
  await wait(expenseButton);
  const expensePoint = await ev(`(() => {const r=${expenseButton}.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await clickAt(expensePoint.x, expensePoint.y);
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
  await ev(receipt + ".click()");
  await wait("app.workspace.activeLeaf?.view?.session?.editor");
  assert.equal(await ev("app.workspace.activeLeaf.view.file.path"), journal);
  assert.equal(await ev("app.workspace.activeLeaf.view.getViewType()"), "personal-tools-beancount");
  await wait("(() => {const e=app.workspace.activeLeaf?.view?.session?.editor;return e && e.state.doc.lineAt(e.state.selection.main.head).number > 1;})()");
  const selectedLine = await ev("app.workspace.activeLeaf.view.session.editor.state.doc.lineAt(app.workspace.activeLeaf.view.session.editor.state.selection.main.head).number");
  assert.ok(selectedLine > 1);
  await ev("app.workspace.activeLeaf.view.session.format()");
  await ev("app.workspace.activeLeaf.view.session.save()");
  await wait("app.workspace.activeLeaf.view.session.status.textContent.includes('Сохранено')");
  const formatted = await ev(source);
  const invalid = formatted + '\n2025-01-01 * "unterminated\n';
  await ev(`(async () => { const session=app.workspace.activeLeaf.view.session;
    session.editor.dispatch({changes:{from:0,to:session.editor.state.doc.length,insert:${JSON.stringify(invalid)}}});
    await session.save(); })()`);
  assert.equal(await ev(source), formatted, "Ошибочный черновик не должен попасть в файл");
  assert.equal(await ev("app.workspace.activeLeaf.view.session.issues.childElementCount > 0"), true);
  assert.equal(await ev(`(app.loadLocalStorage(${JSON.stringify("personal-tools:source-drafts:" + journal)}) || []).some(d => d.text === ${JSON.stringify(invalid)})`), true);
  await ev("app.workspace.activeLeaf.detach()");
  await ev(`app.workspace.getLeaf('tab').setViewState({type:'personal-tools-beancount',state:{file:${JSON.stringify(journal)}},active:true})`);
  await wait(`app.workspace.activeLeaf?.view?.session?.editor?.state.sliceDoc() === ${JSON.stringify(invalid)}`);
  await ev(`app.workspace.activeLeaf.view.session.loadSource(${JSON.stringify(formatted)})`);
  await ev("app.workspace.activeLeaf.detach()");
  await ev(`app.internalPlugins.plugins['file-recovery'].instance.openModal(${JSON.stringify(journal)})`);
  let found = false;
  const items = "document.querySelectorAll('.modal.mod-sync-history .file-recovery-list-item-header')";
  await wait(items + ".length >= 2");
  const count = await ev(items + ".length");
  for (let i = 0; i < count; i++) {
    const point = await ev(`(() => {
      const item = ${items}[${i}];
      item.scrollIntoView({ block: 'nearest' });
      const r = item.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await clickAt(point.x, point.y);
    for (let retry = 0; retry < 10 && !found; retry++) {
      const displayed = await ev("document.querySelector('.modal.mod-sync-history textarea.file-recovery-text')?.value");
      found = displayed === baseline;
      if (!found) await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (found) break;
  }
  assert.equal(found, true, `Штатный Recovery должен содержать прежний снимок (вариантов в списке: ${count})`);
  await ev("[...document.querySelectorAll('.modal.mod-sync-history button')].find(b => b.textContent === 'Restore').click()");
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(await ev(source), baseline, "Recovery восстановил точные байты текста");
  assert.equal(await ev(`(async () => {const finance=app.workspace.getLeavesOfType('personal-tools-dashboard')[0].view.plugin;
    const engine=await finance.engine(); const files=await finance.read(); engine.validateBook(files);
    return JSON.stringify(engine.inspect(files)) === JSON.stringify(window.financeQaBaseline);})()`), true,
    "После Recovery совпадают результаты проверки, проводки и остатки всей книги");
  await ev("document.querySelector('.modal.mod-sync-history .modal-header-button').click()");
  for (const path of ["ordinary.md", "other.beancount.md"]) {
    await ev(`app.workspace.activeLeaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(path)}))`);
    await wait(`app.workspace.activeLeaf?.view?.file?.path === ${JSON.stringify(path)}`);
    assert.equal(await ev("app.workspace.activeLeaf.view.getViewType()"), "markdown");
  }
  console.log("Проверены .md-книга, обычные заметки, расход, редактор и восстановление прежнего снимка File Recovery с валидацией книги.");
}
