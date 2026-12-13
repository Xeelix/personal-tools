import assert from "node:assert/strict";

export async function verifyEditorSearch(ev, wait, pressKey) {
  const readJournal = "app.vault.adapter.read('personal-tools/finance/journal.beancount.md')";
  const journal = await ev(readJournal);
  const matches = journal.split("Expenses:Food").length - 1;
  const ledgerEditor = "app.workspace.activeLeaf.view.contentEl";
  const find = ledgerEditor + ".querySelector('.finance-editor-search input[name=search]')";
  const count = ledgerEditor + ".querySelector('.finance-search-count')";
  // Start at the final match so the next/previous assertions are independent
  // of whether the editor was opened directly or through a receipt.
  await ev(`(() => {const editor=app.workspace.activeLeaf.view.session.editor;
    const position=editor.state.doc.toString().lastIndexOf('Expenses:Food');
    editor.dispatch({selection:{anchor:position}});})()`);
  await ev(ledgerEditor + ".querySelector('.cm-content').focus()");
  await pressKey("f", "KeyF", 70, 4);
  await wait(find + " === document.activeElement");
  await ev(`(() => {
    const input = ${find};
    input.value = "expenses:foo";
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(`${count}?.textContent === ${JSON.stringify(`${matches} из ${matches}`)}`);
  assert.equal(await ev(find + ".selectionStart"), "expenses:foo".length);
  await ev(`(() => {
    const input = ${find};
    input.value += "d";
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(`${count}?.textContent === ${JSON.stringify(`${matches} из ${matches}`)}`);
  assert.equal(await ev(find + ".selectionStart"), "expenses:food".length);
  await pressKey("Enter", "Enter", 13);
  await wait(`${count}?.textContent === ${JSON.stringify(`1 из ${matches}`)}`);
  assert.equal(await ev(`(() => {
    const { state } = app.workspace.activeLeaf.view.session.editor;
    const { from, to } = state.selection.main;
    return state.sliceDoc(from, to);
  })()`), "Expenses:Food");
  await wait(ledgerEditor + ".querySelector('.cm-searchMatch-selected')");
  const previous = ledgerEditor + ".querySelector('.finance-editor-search button[name=prev]')";
  assert.equal(await ev(previous + ".getAttribute('aria-label')"), "Предыдущее совпадение");
  await pressKey("Enter", "Enter", 13, 8);
  await wait(`${count}?.textContent === ${JSON.stringify(`${matches} из ${matches}`)}`);
  await ev(`(() => {
    const input = ${find};
    input.value = "no-such-ledger-text";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(count + "?.textContent === 'Нет совпадений'");
  await pressKey("Escape", "Escape", 27);
  await wait("!" + find);
  await ev(ledgerEditor + ".querySelector('.finance-format-button').focus()");
  await pressKey("f", "KeyF", 70, 4);
  await wait(find + " === document.activeElement");
  const replace = ledgerEditor + ".querySelector('.finance-search-replace')";
  const replaceInput = replace + ".querySelector('input')";
  assert.equal(await ev(replace + ".open"), false);
  assert.equal(await ev(replaceInput + ".checkVisibility()"), false);
  await ev(replace + ".querySelector('summary').focus()");
  await pressKey("Enter", "Enter", 13);
  await wait(replace + ".open && " + replaceInput + ".checkVisibility()");
  await ev(replaceInput + ".focus()");
  await wait(replaceInput + " === document.activeElement");
  await pressKey("f", "KeyF", 70, 4);
  await wait("!" + find);
  await wait(ledgerEditor + ".querySelector('.cm-content') === document.activeElement");
  assert.equal(await ev(readJournal), journal);
  console.log("Поиск в Beancount обновил счётчик при вводе и переходах, показал отсутствие совпадений и закрылся с клавиатуры.");
}

export async function verifyOperations(ev, wait, pressKey) {
  const dialog = "document.querySelector('.finance-operation-modal .modal-content')";
  const field = name => `[data-focus="${name}"]`;
  const query = selector => dialog + "?.querySelector(" + JSON.stringify(selector) + ")";
  const readJournal = "app.vault.adapter.read('personal-tools/finance/journal.beancount.md')";
  const click = async selector => {
    await wait(query(selector));
    await ev(query(selector) + ".click()");
  };
  const set = async (name, value, event = "input") => ev(`(() => {
    const input = ${query(field(name))};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
  })()`);
  const open = async () => {
    const button = "document.querySelector('.finance-dashboard .finance-quick-expense:not([hidden])')";
    await wait(button);
    await ev(button + ".click()");
    await wait(dialog + "?.isConnected");
  };
  const choose = async (name, label) => {
    await click(field(name));
    const search = query(".finance-picker-bar input");
    await wait(search);
    await ev(`(() => {const field = ${search};field.value=${JSON.stringify(label)};
      field.dispatchEvent(new Event("input",{bubbles:true}));})()`);
    const option = query(".finance-picker-option");
    await wait(option + "?.textContent.includes(" + JSON.stringify(label) + ")");
    await ev(option + ".click()");
    await wait(query(field(name)) + `.innerText.includes(${JSON.stringify(label)})`);
  };
  const save = async () => {
    await click(field("save"));
    await wait(query(".finance-input-row-button"));
    return ev(readJournal);
  };
  const openReceipt = async line => {
    await click(".finance-input-row-button");
    await wait("!" + dialog + "?.isConnected");
    await wait(`(() => {
      const editor = app.workspace.activeLeaf?.view?.session?.editor?.state;
      return editor?.doc.lineAt(editor.selection.main.head).number === ${line};
    })()`);
  };

  await open();
  await choose("source", "Cash");
  await choose("target", "Food");
  await set("amount", "35");
  await click(field("comment"));
  await set("narration", "Покупка из тестовой формы");
  const journal = await save();
  const purchase = String(journal).split("\n").findIndex(line => line.includes('"Покупка из тестовой формы"'));
  assert.ok(purchase >= 0);
  assert.match(journal, /Assets:Cash  -35 TRY\n  Expenses:Food  35 TRY/);
  await openReceipt(purchase + 1);
  await verifyEditorSearch(ev, wait, pressKey);
  await ev("app.commands.commands['personal-tools:open'].callback()");
  await wait("document.querySelector('.finance-home-expense')?.textContent.includes('Покупка из тестовой формы')");
  assert.match(await ev("document.querySelector('.finance-home-capital .finance-home-total').textContent"), /245/);
  assert.match(await ev("document.querySelector('.finance-home-spent .finance-home-total').textContent"), /^35TRY$/);
  assert.match(await ev("document.querySelector('.finance-display-currency summary').textContent"), /TRY/);
  await open();
  await set("kind", "Сверка", "change");
  await choose("source", "Cash");
  await set("date", "2024-02-01");
  await set("amount", "-5");
  const preview = query(".finance-reconciliation-preview");
  await wait(preview + "?.innerText.includes('280')");
  assert.match(await ev(preview + ".innerText"), /−285/);
  await click(field("save"));
  assert.equal(await ev(readJournal), journal);
  await set("amount", "280");
  await wait(preview + "?.innerText.includes('Остатки совпадают')");
  const reconciled = await save();
  const receiptLine = reconciled.split("\n").findIndex(line => /^2024-02-02 balance Assets:Cash\s+280 TRY/.test(line));
  assert.ok(receiptLine >= 0);
  assert.doesNotMatch(reconciled, /Equity:Finance:Unaccounted/);
  await openReceipt(receiptLine + 1);
  await ev("app.commands.commands['personal-tools:open'].callback()");
  await wait("document.querySelector('.finance-home-reconciliation button')?.textContent.includes('Cash')");
  assert.match(await ev("document.querySelector('.finance-home-reconciliation button').textContent"), /\b1\s+февр/);
  await ev("document.querySelector('.finance-home-reconciliation button').click()");
  await wait(`(() => {
    const state = app.workspace.activeLeaf?.view?.session?.editor?.state;
    return state && state.doc.lineAt(state.selection.main.head).number === ${receiptLine + 1};
  })()`);
  await ev("app.commands.commands['personal-tools:open'].callback()");
  await ev("app.workspace.getLeavesOfType('personal-tools-beancount').forEach(leaf => leaf.detach())");
  await wait("app.workspace.getLeavesOfType('personal-tools-beancount').length === 0");
  await open();
  await choose("source", "Cash");
  await choose("target", "Food");
  await set("amount", "10");
  await click(field("comment"));
  await set("narration", "Покупка до замены по Sync");
  assert.match(await save(), /Покупка до замены по Sync/);
  const replacement = reconciled + '\n2025-01-02 * "Покупка с другого устройства"\n' +
    '  Assets:Cash  -20 TRY\n  Expenses:Food  20 TRY\n';
  await ev(`app.vault.modify(app.vault.getAbstractFileByPath("personal-tools/finance/journal.beancount.md"), ${JSON.stringify(replacement)})`);
  await click(".finance-input-footer .mod-cta");
  await wait("!" + dialog + "?.isConnected");
  await open();
  const proposed = query(".finance-review-source");
  await wait(proposed);
  assert.match(await ev(proposed + ".innerText"), /Покупка до замены по Sync/);
  assert.match(await ev(dialog + ".innerText"), /Покупка с другого устройства/);
  await click(".finance-input-footer .mod-cta");
  await wait(query(field("amount")) + "?.value === '10'");
  assert.equal(await ev(readJournal), replacement);
  await pressKey("Escape", "Escape", 27);
  await wait("!" + dialog + "?.isConnected");
  console.log("Форма провела покупку, показала расхождение и записала подтверждённый остаток 280 TRY на начало следующего дня. Квитанции открыли исходники, замена журнала сохранила черновик.");
}

export async function verifyEditorRecovery(ev, wait) {
  const path = "personal-tools/finance/journal.beancount.md";
  const read = "app.vault.adapter.read(" + JSON.stringify(path) + ")";
  const open = `(async () => {
    const path = ${JSON.stringify(path)};
    const existing = app.workspace.getLeavesOfType("personal-tools-beancount")
      .find(leaf => leaf.getViewState().state?.file === path);
    if (!existing) await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath(path));
    else await app.workspace.revealLeaf(existing);
  })()`;
  const session = "app.workspace.activeLeaf?.view?.session";
  const storage = "app.loadLocalStorage(" + JSON.stringify("personal-tools:source-drafts:" + path) + ")";
  await ev("app.workspace.getLeavesOfType('personal-tools-beancount').forEach(leaf => leaf.detach())");

  for (const missingRead of [false, true]) {
    const base = await ev(read);
    const draft = base + "; черновик из редактора\n";
    const external = base + "; правка после записи\n";
    await ev(open);
    await wait(`${session}?.editor?.state.sliceDoc() === ${JSON.stringify(base)}`);
    await ev(`(() => {
      const transactions = ${session}.host.writes.host;
      const process = transactions.process;
      transactions.process = async (path, update) => {
        try {
          const written = await process(path, update);
          if (written !== ${JSON.stringify(draft)}) throw Error("Черновик не записан");
          await app.vault.modify(app.vault.getAbstractFileByPath(path), ${JSON.stringify(external)});
          if (${missingRead}) {
            const read = transactions.read;
            transactions.read = () => {
              transactions.read = read;
              throw Error("Сбой повторного чтения");
            };
          }
          return written;
        } finally {
          transactions.process = process;
        }
      };
      const editor = ${session}.editor;
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: ${JSON.stringify(draft)} } });
      return ${session}.save();
    })()`);
    assert.match(await ev(session + ".status.textContent"), missingRead ? /Сбой повторного чтения/ : /Файл, в который шла запись, снова изменился/);
    assert.deepEqual(await ev(`(${storage} ?? []).map(({base, text}) => ({base, text}))`), [{ base, text: draft }]);
    await ev("app.workspace.activeLeaf.detach()");
    await wait("app.workspace.getLeavesOfType('personal-tools-beancount').length === 0");
    await ev(open);
    await wait(`${session}?.editor?.state.sliceDoc() === ${JSON.stringify(draft)}`);
    assert.equal(await ev(read), external);
    assert.equal(await ev(session + ".conflict"), true);
    // Clear this synthetic draft before testing the second scenario.
    await ev(`${session}.loadSource(${JSON.stringify(external)})`);
  }
  console.log("Черновик редактора восстановился после закрытия при смене файла и при сбое повторного чтения.");
}
