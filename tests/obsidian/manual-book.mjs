import assert from "node:assert/strict";

export async function verifyManualBook({ ev, wait, dayOffset, showTab, dom, byText, directoryRow, directoryControl, chooseCurrency }) {
  const form = dom(".finance-form-modal .finance-data-form");
  const journal = "app.vault.adapter.read('personal-tools/finance/journal.beancount.md')";
  const dialog = dom(".finance-operation-modal .modal-content");
  const op = name => dialog + "?.querySelector(" + JSON.stringify('[data-focus="' + name + '"]') + ")";
  const set = (field, value, event = "input") => ev(`(() => {
    const input = ${field};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
  })()`);
  const click = async control => {
    await wait(control);
    await ev(control + ".click()");
  };
  const labeled = name => `Array.from(${form}.querySelectorAll("label")).find(label =>
    label.textContent.trim() === ${JSON.stringify(name)}).querySelector("input")`;
  const add = async ({ screen = "accounts", root = "Assets", name, path = name, currency, investment }) => {
    await showTab(ev, wait, screen);
    await click(dom(".finance-directory-heading button"));
    await click(form + `?.querySelector('input[value="${root}"]')`);
    await set(labeled("Название"), name);
    if (currency) await set(labeled("Валюты через запятую"), currency);
    await click(form + "?.querySelector('summary')");
    if (path !== name) await set(labeled("Путь внутри раздела"), path);
    await set(labeled("Дата открытия"), dayOffset(-11));
    if (investment) await set(dom("[data-account-type]"), "investment", "change");
    await click(form + "?.querySelector('button[type=submit]')");
    await wait(form + " === null && " + directoryRow(root + ":" + path));
  };
  const choose = async (field, path) => {
    await click(op(field));
    await click(dom('.finance-input-picker .finance-picker-option[data-account="' + path + '"]'));
    await wait(op(field) + "?.getAttribute('aria-expanded') === 'false'");
  };
  const fill = async ({ kind, date, source, target, amount, received, narration }) => {
    await wait(op("kind"));
    await set(op("kind"), kind, "change");
    await set(op("date"), dayOffset(date));
    if (source) await choose("source", source);
    if (target) await choose("target", target);
    await set(op("amount"), amount);
    if (received) await set(op("received"), received);
    if (narration) {
      await click(op("comment"));
      await set(op("narration"), narration);
    }
  };
  const save = async (receipts = 1) => {
    await click(op("save"));
    await wait(dialog + `?.querySelectorAll(".finance-input-row-button[data-action='Открыть журнал']").length === ${receipts}`);
    await click(byText(".finance-input-footer button", "Готово"));
    await wait(dialog + " === null");
  };
  const enter = async entry => {
    await click(dom(".finance-quick-expense"));
    await fill(entry);
    await save();
  };

  const wallet = "Assets:Wallet";
  const bank = "Assets:Bank:Main";
  const broker = "Assets:Broker";
  const cash = "Assets:LiraCash";
  const card = "Assets:LiraCard";
  const food = "Expenses:Food:Groceries";
  const fees = "Expenses:Fees";
  const salary = "Income:Salary";
  await add({ name: "Main", path: "Bank:Main", currency: "USD" });
  await add({ name: "Broker", currency: "USD", investment: true });
  await add({ name: "LiraCash", currency: "TRY" });
  await add({ name: "LiraCard", currency: "TRY" });
  await add({ screen: "categories", root: "Expenses", name: "Groceries", path: "Food:Groceries" });
  await add({ screen: "categories", root: "Expenses", name: "Fees" });
  await add({ screen: "categories", root: "Income", name: "Salary" });
  await showTab(ev, wait, "accounts");
  for (const [source, amount] of [[bank, "450"], [broker, "100"]]) {
    await click(directoryControl(directoryRow(source), ".finance-directory-menu-toggle"));
    await click(directoryControl(directoryRow(source), ".finance-directory-reconcile"));
    await fill({ kind: "Начальный остаток", date: -11, source, amount });
    await wait(dom(".finance-reconciliation-preview") + "?.textContent.includes(" + JSON.stringify(amount) + ")");
    await save();
  }
  await enter({ kind: "Доход", date: -9, source: salary, target: bank, amount: "200", narration: "Зарплата за месяц" });
  await enter({ kind: "Расход", date: -8, source: wallet, target: food, amount: "30", narration: "Покупка продуктов" });
  await enter({ kind: "Возврат", date: -8, source: food, target: wallet, amount: "5", narration: "Возврат за продукты" });
  await enter({ kind: "Перевод", date: -7, source: bank, target: broker, amount: "50", narration: "Пополнение брокера" });
  await enter({ kind: "Перевод", date: -7, source: broker, target: bank, amount: "20", narration: "Вывод от брокера" });

  await click(dom(".finance-quick-expense"));
  await fill({ kind: "Обмен", date: -6, source: wallet, target: cash, amount: "40", received: "1400", narration: "Обмен в лиры" });
  await click(op("add-row"));
  await fill({ kind: "Перевод", date: -6, source: cash, target: card, amount: "1150", narration: "Пополнение карты в лирах" });
  await click(op("add-row"));
  await fill({ kind: "Расход", date: -6, source: cash, target: fees, amount: "5", narration: "Комиссия за обмен" });
  await save(3);

  await click(directoryControl(directoryRow(broker), ".finance-directory-menu-toggle"));
  await click(directoryControl(directoryRow(broker), ".finance-directory-valuation"));
  await set(dom("[data-valuation-date]"), dayOffset(-2));
  await set(dom("[data-valuation-amount]"), "142,25");
  await wait(dom("[data-valuation-book]") + "?.textContent.includes('130')");
  await wait(dom("[data-valuation-result]") + "?.textContent.includes('12,25')");
  await click(form + "?.querySelector('button[type=submit]')");
  await wait(form + " === null");

  await click(directoryControl(directoryRow(bank), ".finance-directory-menu-toggle"));
  await click(directoryControl(directoryRow(bank), ".finance-directory-reconcile"));
  await fill({ kind: "Сверка", date: -1, source: bank, amount: "621" });
  const before = await ev(journal);
  const preview = dom(".finance-reconciliation-preview");
  await wait(preview + "?.textContent.includes('620')");
  await click(op("save"));
  await wait(dom(".finance-input-field-error") + "?.textContent.includes('расходятся')");
  assert.equal(await ev(journal), before);
  await set(op("amount"), "620");
  await wait(preview + "?.textContent.includes('Остатки совпадают')");
  await save();

  const postings = await ev(journal);
  assert.match(postings, /Assets:Wallet\s+-40 USD @@ 1400 TRY\n\s+Assets:LiraCash\s+1400 TRY/);
  assert.match(postings, /Assets:Broker\s+12\.25 USD\n\s+Equity:Finance:Revaluation\s+-12\.25 USD/);
  assert.ok(postings.includes(dayOffset(-1) + " balance " + broker + " 142.25 USD"));
  assert.ok(postings.includes(dayOffset(0) + " balance " + bank + " 620 USD"));

  await ev("app.workspace.activeLeaf.setViewState({type:'empty',active:true})");
  await ev("app.commands.commands['personal-tools:open'].callback()");
  await wait(dom(".finance-tab[data-tab=accounts]"));
  await showTab(ev, wait, "accounts");
  for (const [path, expected] of [[wallet, "55USD"], [bank, "620USD"], [broker, "142,25USD"], [cash, "245TRY"], [card, "1150TRY"]]) {
    const amounts = directoryControl(directoryRow(path), ".finance-directory-amounts");
    await wait(amounts);
    assert.equal(await ev(amounts + ".textContent.replace(/\\s/g,'')"), expected, path);
  }
  assert.equal(await ev(dom(".finance-book-issues") + " === null"), true);
  await showTab(ev, wait, "history");
  const allHistory = dom(".finance-journal");
  await wait(allHistory + "?.textContent.includes('Зарплата за месяц')");
  for (const narration of ["Покупка продуктов", "Возврат за продукты", "Пополнение брокера", "Вывод от брокера",
    "Обмен в лиры", "Пополнение карты в лирах", "Комиссия за обмен", "Переоценка инвестиций"]) {
    assert.ok((await ev(allHistory + ".textContent")).includes(narration), narration);
  }

  await showTab(ev, wait, "home");
  await chooseCurrency(ev, wait, "USD");
  const capital = dom(".finance-home-capital");
  await wait(capital + "?.textContent.includes('817,25') && " + capital + "?.textContent.includes('Нет курса TRY → USD')");

  await showTab(ev, wait, "rates");
  await click(byText(".finance-rates-actions button", "Открыть файл курсов"));
  const session = "app.workspace.activeLeaf?.view?.session";
  await wait(session + "?.editor?.state.sliceDoc() === ''");
  const quote = dayOffset(0) + " price USD 35 TRY\n";
  await ev(`${session}.editor.dispatch({ changes: { from: 0, insert: ${JSON.stringify(quote)} } })`);
  await wait(session + "?.status.textContent === 'Сохранено'");
  assert.equal(await ev("app.vault.adapter.read('personal-tools/finance/prices.beancount.md')"), quote);
  await ev("app.commands.commands['personal-tools:open'].callback()");
  await showTab(ev, wait, "home");
  await wait(capital + "?.textContent.includes('857,11')");
  assert.doesNotMatch(await ev(capital + ".textContent"), /Частично|Нет курса/);
  console.log("Ручной путь в Obsidian: пять счетов, вложенные категории, начальные остатки, доход, расход, возврат, пополнение и вывод, пакет обмена, сверка и оценка. Итог: 817,25 USD и 1 395 TRY, оценка капитала 857,11 USD.");
}
