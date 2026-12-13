import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { verifyEditorRouting, verifyEditorWrites, verifyMarkdown } from "./markdown.mjs";
import { verifyOverviewRange } from "./overview-range.mjs";
import { verifyManualBook } from "./manual-book.mjs";
import { verifyEditorSearch, verifyForms, verifyOperations } from "./operation-ui.mjs";
import { verifyModules } from "./modules.mjs";

const editorRoutingOnly = process.argv.includes("--editor-routing");
const modulesOnly = process.argv.includes("--modules");
const markdownOnly = editorRoutingOnly || process.argv.includes("--markdown");
const measure = process.argv.includes("--benchmark");
const setup = process.argv.includes("--setup");
const investmentOnly = process.argv.includes("--investment");
const editorSearchOnly = process.argv.includes("--editor-search");
const overviewMonthsOnly = process.argv.includes("--overview-months");
const historyOnly = process.argv.includes("--history");
const screenshotsArg = process.argv.find(arg => arg.startsWith("--screenshots="));
const screenshots = screenshotsArg ? resolve(screenshotsArg.slice("--screenshots=".length)) : undefined;
const locale = process.argv.includes("--locale=en") ? "en" : "ru";
const root = await mkdtemp(join(tmpdir(), "finance-obsidian-"));
const vault = join(root, "book");
const profile = join(root, "profile");
const config = join(vault, ".obsidian");
const binary = process.env.OBSIDIAN_BINARY || "/Applications/Obsidian.app/Contents/MacOS/Obsidian";
const installedPlugin = join(config, "plugins", "personal-tools");
const installer = fileURLToPath(new URL("../../scripts/build.mjs", import.meta.url));
const installPlugin = () => execFileSync(process.execPath, [installer, "--install", vault]);
let child;
const now = new Date();
const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
const dayOffset = offset => new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
const lastMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));

async function seed() {
  await mkdir(profile);
  if (!setup) await mkdir(join(vault, "personal-tools/finance"), { recursive: true });
  await mkdir(config, { recursive: true });
  installPlugin();
  const data = {
    "personal-tools/finance/categories.beancount.md": "",
    "personal-tools/finance/main.beancount.md": ["accounts", "journal", "prices", "categories"].map(name => 'include "' + name + '.beancount.md"').join("\n"),
    "personal-tools/finance/accounts.beancount.md": [
      "open Assets:Cash TRY", "open Equity:Initial", "open Expenses:Food",
      ...(measure ? [] : [
        'open Assets:Bank TRY\n  name: "Расчётный счёт"',
        'open Assets:Bank:Card TRY\n  name: "Карта на каждый день"',
        'open Assets:Savings:Travel USD\n  name: "На путешествия"',
        'open Assets:Savings:Emergency USD\n  name: "Резерв"',
        'open Liabilities:Credit:Card TRY\n  name: "Кредитная карта"',
        'open Expenses:Home\n  name: "Дом"',
        'open Expenses:Home:Groceries\n  name: "Продукты"',
        'open Expenses:Home:Services\n  name: "Коммунальные услуги"',
        'open Expenses:Transport:Taxi\n  name: "Такси и каршеринг"',
        'open Income:Work:Salary\n  name: "Зарплата"',
      ]),
    ].map(text => "2020-01-01 " + text).join("\n"),
    "personal-tools/finance/prices.beancount.md": ["2020-01-01 price USD 35 TRY", "; Средние за закрытые месяцы · за 1 USD",
      ...["50.24412 TRY", "82.076973 RUB", "1 USDT"].map(rate => lastMonth.toISOString().slice(0, 10) + " price USD " + rate), ""].join("\n"),
    ".obsidian/community-plugins.json": '["personal-tools"]',
  };
  const purchase = ' C "Кафе" "Обед\nи чай"\n  Assets:Cash  -35 TRY\n  Expenses:Food\n';
  const opening = '2024-01-02 * "Начало"\n  Assets:Cash  350 TRY\n  Equity:Initial\n';
  data["personal-tools/finance/journal.beancount.md"] = measure
    ? Array.from({ length: 36500 }, (_, i) => dayOffset(Math.floor(i / 20) - 1824) + purchase).join("\n")
    : [opening, "2024-02-01" + purchase, "2024-02-01" + purchase].join("\n");
  if (modulesOnly) data["personal-tools/finance/journal.beancount.md"] += "\n" + dayOffset(0) + purchase + "\n" + dayOffset(0) + purchase;
  data["ordinary.md"] = "# Ordinary note\n";
  data["other.beancount.md"] = "# Another note\n";
  await Promise.all(Object.entries(data).filter(([path]) => !setup || path.startsWith(".obsidian/"))
    .map(([path, value]) => writeFile(join(vault, path), value)));
  await writeFile(join(profile, "obsidian.json"), JSON.stringify({ vaults: { "f1a22c334d555677": { path: vault, ts: Date.now(), open: true } } }));
}

function connection() {
  const pending = new Map();
  let tail = "", id = 0;
  const decoder = new StringDecoder("utf8");
  child.stdio[4].on("data", chunk => {
    const messages = (tail + decoder.write(chunk)).split("\0");
    tail = messages.pop();
    for (const message of messages) {
      const response = JSON.parse(message);
      pending.get(response.id)?.(response);
    }
  });
  return (method, params = {}, sessionId) => new Promise((ok, fail) => {
    const key = ++id;
    const timeout = setTimeout(() => { pending.delete(key); fail(Error("Timeout: " + method)); }, 15000);
    pending.set(key, response => {
      clearTimeout(timeout);
      pending.delete(key);
      if (response.error) fail(Error(response.error.message));
      else ok(response.result);
    });
    child.stdio[3].write(JSON.stringify({ id: key, method, params, sessionId }) + "\0");
  });
}

async function until(check, description) {
  const end = Date.now() + 25000;
  do {
    const result = await check();
    if (result) return result;
    await delay(100);
  } while (Date.now() < end);
  throw Error("Timeout: " + description);
}

const dom = selector => "document.querySelector(" + JSON.stringify(selector) + ")";
const byText = (selector, text) => "Array.from(document.querySelectorAll(" + JSON.stringify(selector) +
  ")).find(button => button.textContent.trim() === " + JSON.stringify(text) + ")";
const tab = name => dom('.finance-tab[data-tab="' + name + '"]');
const directoryRow = (path, archived = false) => dom(
  (archived ? ".finance-directory-inactive " : "") + '.finance-directory-item[data-path="' + path + '"]');
const directoryControl = (row, cls) => row + '?.querySelector(":scope > .finance-directory-row ' + cls + '")';
async function showTab(ev, wait, name) {
  await ev(tab(name) + ".click()");
  await wait(tab(name) + "?.getAttribute('aria-selected') === 'true' && " + dom('.finance-tab-panel[data-tab="' + name + '"]'));
}
async function chooseCurrency(ev, wait, unit) {
  const active = selector => `Array.from(app.workspace.activeLeaf.view.containerEl.querySelectorAll(${JSON.stringify(selector)})).find(el => el.getClientRects().length)`;
  const picker = active(".finance-display-currency summary");
  await wait(picker + "?.getClientRects().length");
  await ev(picker + ".focus();" + picker + ".click()");
  const option = active('.finance-currency-option[data-currency="' + unit + '"]');
  await wait(option + "?.getClientRects().length");
  await ev(option + ".focus();" + option + ".click()");
  await wait("document.activeElement === " + picker);
}
async function filterPanel(ev, wait, text) {
  const key = { "Период": "period", "Счёт": "account", "Категория": "category", "Вид": "kind" }[text];
  const group = dom('.finance-history-toolbar [data-history-filter="filters"]');
  await wait(group + "?.getClientRects().length");
  await ev(`if (${group}.getAttribute('aria-expanded') !== 'true') ${group}.click()`);
  await wait(group + "?.getAttribute('aria-expanded') === 'true'");
  const control = dom('.finance-history-panel [data-history-filter="' + key + '"]');
  await wait(control + "?.getClientRects().length");
  if (await ev(control + ".getAttribute('aria-expanded') !== 'true'")) await ev(control + ".click()");
}

async function verifyInvestment(ev, wait, capture, pressKey) {
  await showTab(ev, wait, "accounts");
  const account = "Assets:Savings:Travel";
  const row = directoryRow(account);
  const edit = directoryControl(row, ".finance-directory-edit");
  const valuation = directoryControl(row, ".finance-directory-valuation");
  const form = dom(".finance-form-modal .finance-data-form");
  const details = dom(".finance-account-parameters");
  const type = dom("[data-account-type]");
  const set = (control, value, event) => ev(`(() => {
    const field = ${control};
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
  })()`);
  await wait(edit);
  assert.equal(await ev(valuation + " === null"), true);
  await ev(edit + ".click()");
  await wait(details);
  assert.equal(await ev(details + ".open"), false);
  await ev(details + ".querySelector('summary').click()");
  await set(type, "investment", "change");
  await capture("investment-settings");
  await ev(form + ".querySelector('button[type=submit]').click()");
  await wait(form + " === null && " + valuation);
  const chart = await ev("app.vault.adapter.read('personal-tools/finance/accounts.beancount.md')");
  const declaration = chart.match(/open Assets:Savings:Travel USD\n(?:[ \t]+[^\n]*\n)*/)?.[0] ?? "";
  assert.match(declaration, /name: "На путешествия"/);
  assert.match(declaration, /investment: TRUE/);

  await ev(dom(".finance-quick-expense") + ".click()");
  const source = dom(".finance-operation-modal [data-focus=source]");
  await wait(source);
  await ev(source + ".click()");
  const group = kind => dom('.finance-picker-group[data-account-group="' + kind + '"]');
  await wait(group("investment"));
  assert.equal(await ev("Boolean(" + group("ordinary") + ".compareDocumentPosition(" + group("investment") + ") & Node.DOCUMENT_POSITION_FOLLOWING)"), true);
  await capture("investment-picker");
  const search = dom(".finance-picker-bar input");
  await set(search, "На путешествия", "input");
  const option = dom('.finance-picker-option[data-account="' + account + '"]');
  await wait(option);
  await ev(search + ".dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  await wait(source + "?.textContent.includes('На путешествия')");
  await pressKey("Escape", "Escape", 27);
  await wait(dom(".finance-operation-modal") + " === null");

  await wait(valuation);
  await ev(directoryControl(row, ".finance-directory-menu-toggle") + ".click()");
  await ev(valuation + ".click()");
  const date = dom("[data-valuation-date]");
  const amount = dom("[data-valuation-amount]");
  const preview = dom("[data-valuation-result]");
  await wait(date);
  await set(date, dayOffset(-1), "input");
  await set(amount, "1234,56", "input");
  await wait(preview + "?.textContent.replace(/\\s/g,'').includes('1234,56')");
  await capture("investment-valuation");
  await ev(form + ".querySelector('button[type=submit]').click()");
  await wait(form + " === null");
  const journal = await ev("app.vault.adapter.read('personal-tools/finance/journal.beancount.md')");
  assert.match(journal, new RegExp(dayOffset(-1) + ' \\* .*\\n\\s+Assets:Savings:Travel\\s+1234\\.56 USD\\n\\s+Equity:Finance:Revaluation\\s+-1234\\.56 USD'));
  assert.match(journal, new RegExp(dayOffset(0) + ' balance Assets:Savings:Travel\\s+1234\\.56 USD'));
  console.log("Инвестиции в Obsidian: скрытая настройка, отдельная группа в выборе счёта и переоценка 1 234,56 USD с проверкой остатка.");
}

async function verifyDirectory(ev, wait, escape) {
  const form = dom(".finance-form-modal .finance-data-form");
  const accountsFile = "app.vault.adapter.read('personal-tools/finance/accounts.beancount.md')";
  const journal = "app.vault.adapter.read('personal-tools/finance/journal.beancount.md')";
  const before = await ev(journal);
  const fill = (field, value) => ev(`(() => {
    const label = Array.from(${form}.querySelectorAll("label")).find(node => node.textContent.trim() === ${JSON.stringify(field)});
    const input = label.querySelector("input");
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("input",{bubbles:true}));
  })()`);
  const edit = async (row, archive = false) => {
    await ev(directoryControl(row, ".finance-directory-edit") + ".click()");
    await wait(form);
    if (archive) await ev(dom(".finance-directory-archive") + ".click()");
  };
  for (const [screen, name, newName] of [["accounts", "Кошелёк", "Дорожный кошелёк"], ["categories", "Такси", "Поездки"]]) {
    await showTab(ev, wait, screen);
    const add = dom(".finance-directory-heading button");
    await wait(add);
    const directoryFile = `app.vault.adapter.read('personal-tools/finance/${screen}.beancount.md')`;
    const prior = await ev(directoryFile);
    await ev(add + ".focus();" + add + ".click()");
    await wait(form);
    assert.equal(await ev("!!" + form + ".closest('.finance-tab-panel')"), false);
    await wait("document.activeElement === " + form + ".querySelector('[data-initial-focus]')");
    await fill("Название", name);
    await escape();
    await wait(form + "===null && document.activeElement === " + add);
    assert.equal(await ev(directoryFile), prior);
    await ev(add + ".click()");
    await wait(form);
    await fill("Название", name);
    await ev(form + ".querySelector('button[type=submit]').click()");
    const row = "Array.from(document.querySelectorAll('.finance-directory-item')).find(r => r.querySelector('.finance-directory-edit')?.textContent === ";
    await wait(row + JSON.stringify(name) + ")");
    const selected = row + JSON.stringify(name) + ")";
    const path = await ev(selected + ".dataset.path");
    await edit(selected);
    assert.equal(await ev("!!" + form + ".closest('.finance-directory-item')"), false);
    assert.equal(await ev(dom(".finance-form-identity code") + ".textContent"), path);
    await fill("Название", newName);
    await ev(form + ".querySelector('button[type=submit]').click()");
    await wait(row + JSON.stringify(newName) + ")");
    assert.ok((await ev(directoryFile)).includes(newName));
    if (screen === "accounts") {
      await edit(row + JSON.stringify(newName) + ")");
      await fill("Название", "Локальная несохранённая правка");
      const external = (await ev(accountsFile)).replace(newName, "Имя после Sync");
      await ev("app.vault.modify(app.vault.getAbstractFileByPath('personal-tools/finance/accounts.beancount.md'), " + JSON.stringify(external) + ")");
      await ev(form + ".querySelector('button[type=submit]').click()");
      await wait(dom(".finance-form-error") + "?.textContent.includes('Запись справочника изменилась')");
      assert.equal(await ev(form + ".querySelector('[data-initial-focus]').value"), "Локальная несохранённая правка");
      assert.equal(await ev(accountsFile), external);
      await ev(byText(".finance-data-form button", "Отмена") + ".click()");
      await wait(form + "===null");
    }
  }

  await showTab(ev, wait, "accounts");
  const savings = directoryRow("Assets:Savings");
  const travel = directoryRow("Assets:Savings:Travel");
  const bank = directoryRow("Assets:Bank");
  const card = directoryRow("Assets:Bank:Card");
  const branch = directoryControl(savings, ".finance-directory-chevron");
  assert.equal(await ev(savings + ".hasAttribute('data-account')"), false);
  assert.equal(await ev(directoryControl(savings, ".finance-directory-history") + " === null"), true);
  assert.equal(await ev(directoryControl(savings, ".finance-directory-amounts") + " === null"), true);
  assert.equal(await ev(bank + ".dataset.account"), "Assets:Bank");
  assert.equal(await ev(card + ".parentElement.parentElement.dataset.account"), "Assets:Bank");
  assert.equal(await ev(travel + ".dataset.depth"), "1");
  assert.equal(await ev(directoryControl(card, ".finance-directory-amounts") + ".textContent"), "0 TRY");
  await ev(branch + ".click()");
  await wait(branch + ".getAttribute('aria-expanded') === 'false' && " + travel + "===null");
  assert.equal(await ev("document.activeElement===" + branch), true);
  await ev(branch + ".click()");
  await wait(travel);
  assert.match(await ev(branch + ".textContent"), /Группа счетов/);
  assert.equal(await ev(directoryControl(savings, ".finance-directory-edit") + "===null"), true);
  await edit(bank);
  assert.equal(await ev(dom(".finance-form-identity code") + ".textContent"), "Assets:Bank");
  await ev(byText(".finance-data-form button", "Отмена") + ".click()");
  const nested = directoryControl(savings, ".finance-directory-add-child");
  await ev(directoryControl(savings, ".finance-directory-menu-toggle") + ".click()");
  await ev(nested + ".click()");
  await wait(form);
  assert.match(await ev(dom(".finance-form-context") + ".textContent"), /В группе.*Savings/);
  await fill("Название", "На книги");
  await ev(form + ".querySelector('summary').click()");
  await fill("Путь внутри группы или записи", "Books");
  await fill("Валюты через запятую", "TRY");
  await ev(form + ".querySelector('button[type=submit]').click()");
  const books = directoryRow("Assets:Savings:Books");
  await wait(books);
  assert.equal(await ev(books + ".parentElement.parentElement.dataset.path"), "Assets:Savings");
  assert.match(await ev(accountsFile), /open Assets:Savings:Books TRY/);
  await ev(directoryControl(card, ".finance-directory-history") + ".click()");
  await wait(tab("history") + "?.getAttribute('aria-selected') === 'true' && " +
    dom('.finance-history-chip[data-value="Assets:Bank:Card"]'));
  await wait(dom(".finance-history-empty") + "?.textContent.includes('Подходящих операций нет')");

  await showTab(ev, wait, "categories");
  const home = directoryRow("Expenses:Home");
  const groceries = directoryRow("Expenses:Home:Groceries");
  assert.equal(await ev(dom('.finance-directory-amounts') + "===null"), true);
  assert.equal(await ev(dom('.finance-directory-reconcile') + "===null"), true);
  assert.equal(await ev(dom('.finance-data-form') + "===null"), true);
  await ev(directoryControl(groceries, ".finance-directory-history") + ".click()");
  await wait(tab("history") + "?.getAttribute('aria-selected') === 'true' && " +
    dom('.finance-history-chip[data-value="Expenses:Home:Groceries"]'));
  assert.equal(await ev("document.querySelectorAll('.finance-history-chip').length"), 1);
  await showTab(ev, wait, "categories");
  await edit(home, true);
  assert.match(await ev(dom(".finance-form-context") + ".textContent"), /Дом.*в архив/);
  await ev(form + ".querySelector('button[type=submit]').focus()");
  await ev(form + ".querySelector('button[type=submit]').click()");
  const archivedHome = directoryRow("Expenses:Home", true);
  await wait(archivedHome + "?.closest('details').open && " + groceries + " && "
    + directoryControl(archivedHome, ".finance-directory-edit") + "?.disabled === false");
  const archiveFocus = await ev("document.activeElement === " + directoryControl(archivedHome, ".finance-directory-edit")
    + " ? null : document.activeElement.outerHTML.slice(0,250)");
  assert.equal(await ev(home + ".hasAttribute('data-account')"), false);
  assert.match(await ev(accountsFile), /archived:\s+TRUE/);
  await edit(archivedHome, true);
  await ev(form + ".querySelector('button[type=submit]').click()");
  await wait(home + "?.dataset.account === 'Expenses:Home' && " + archivedHome + "===null");
  assert.equal(await ev(journal), before);
  console.log("Дерево в Obsidian: раскрытие группы, окно создания, редактирование, конфликт Sync, архив/возврат и отдельная история.");
  return archiveFocus;
}

async function verifyCurrentPeriods(ev, wait, before, open, pressKey, setZone) {
  const end = dayOffset(0);
  const month = end.slice(0, 7) + "-01";
  const week = dayOffset(-((today.getUTCDay() + 6) % 7));
  const select = dom('select[aria-label="Месяц обзора"]');
  const previous = dom('button[aria-label="Предыдущий месяц"]');
  const next = dom('button[aria-label="Следующий месяц"]');
  const monthApply = dom('[data-range-control="apply-month"]');
  const expenseTotal = dom(".finance-home-spent .finance-home-total");
  const rangeButton = dom("button.finance-home-range");
  const openPeriod = () => ev(`if (${rangeButton}.getAttribute('aria-expanded') === 'false') ${rangeButton}.click()`);
  const closePeriod = () => ev(`if (${rangeButton}.getAttribute('aria-expanded') === 'true') ${rangeButton}.click()`);
  const choose = async period => {
    await closePeriod();
    await ev(dom(`.finance-display-period [data-period="${period}"]`) + ".click()");
  };
  const dates = () => ev("Array.from(document.querySelectorAll('.finance-history-fields [type=date]'), field => field.value)");
  const monthKeys = () => ev("Array.from(" + select + ".options, option => option.value)");
  const rows = [
    [month, "Начало месяца", 14],
    [week, "Начало недели", 7],
    [end, "Покупка сегодня", 35],
    [dayOffset(1), "Будущая покупка", 70],
  ];
  const additions = rows.map(([date, title, amount]) =>
    date + ' * "' + title + '"\n  Assets:Cash  -' + amount + ' TRY\n  Expenses:Food  ' + amount + ' TRY');
  const transfer = '2024-04-02 * "Месяц только с переводом"\n  Assets:Cash  -28 TRY\n  Assets:Bank:Card  28 TRY';
  const futureDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 2)).toISOString().slice(0, 10);
  const future = futureDate + ' * "Покупка в будущем месяце"\n  Assets:Cash  -70 TRY\n  Expenses:Food  70 TRY';
  const journal = before + "\n" + [...additions, transfer, future].join("\n\n") + "\n";
  const write = text => ev("app.vault.modify(app.vault.getAbstractFileByPath('personal-tools/finance/journal.beancount.md'), " + JSON.stringify(text) + ")");
  const recent = "document.querySelectorAll('.finance-home-expense')";
  await choose("month");
  await openPeriod();
  assert.equal(await ev(select + ".value"), month.slice(0, 7), "Пустой текущий месяц выбран вместо последнего с операциями");
  assert.equal(await ev(expenseTotal + ".textContent.replace(/\\s/g,'')"), "0TRY");
  assert.equal(await ev(recent + ".length"), 0);
  assert.equal(await ev(previous + ".disabled"), false);
  await closePeriod();
  await ev(dom(".finance-home-history-link") + ".click()");
  assert.equal(await ev(dom(".finance-history-summary") + ".hidden"), false);
  await filterPanel(ev, wait, "Период");
  assert.deepEqual(await dates(), [month, end]);
  await showTab(ev, wait, "home");
  await openPeriod();
  await write("");
  await wait(select + "?.options.length === 0 && " + select + ".getBoundingClientRect().height === 0 && " + recent + ".length === 0");
  await write(journal);
  await wait(recent + "[0]?.textContent.includes('Покупка сегодня')");
  await closePeriod();
  const rangePanel = dom(".finance-range-panel");
  await openPeriod();
  assert.equal(await ev(rangeButton + ".getAttribute('aria-expanded')"), "true");
  assert.ok(await ev(`!!${rangePanel}?.closest('.modal') && ${rangePanel}.getBoundingClientRect().height > 0`), "Обе даты сразу доступны в модальном окне");
  const fields = key => dom(`.finance-range-panel input[name="${key}"]`);
  const setDate = (key, value) => ev(`{const field=${fields(key)};field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('input',{bubbles:true}))}`);
  const apply = () => ev(rangePanel + ".requestSubmit()");
  await setDate("from", dayOffset(1));
  assert.equal(await ev(fields("through") + ".value"), dayOffset(1));
  await apply();
  assert.equal(await ev(expenseTotal + ".textContent.replace(/\\s/g,'')"), "70TRY");
  assert.equal(await ev(recent + ".length"), 1);
  assert.match(await ev(recent + "[0].textContent"), /Будущая покупка/);
  await ev(dom(".finance-home-history-link") + ".click()");
  await filterPanel(ev, wait, "Период");
  assert.deepEqual(await dates(), [dayOffset(1), dayOffset(1)]);
  assert.equal(await ev("document.querySelectorAll('.finance-history-entry').length"), 1);
  await showTab(ev, wait, "home");
  await verifyOverviewRange({ ev, wait, dom, byText, showTab, chooseCurrency, dayOffset, pressKey, setZone, write, journal });
  for (const [period, start] of [["month", month], ["week", week]]) {
    const choice = "document.querySelector(\".finance-display-period [data-period='" + period + "']\")";
    await choose(period);
    await wait(choice + ".getAttribute('aria-pressed') === 'true'");
    const expected = rows.filter(([date]) => date >= start && date <= end);
    const names = await ev("Array.from(" + recent + ", row => row.querySelector('.finance-home-expense-title').textContent)");
    assert.deepEqual(names.sort(), expected.map(([, title]) => title).sort());
    const expense = expected.reduce((sum, [, , amount]) => sum + amount, 0);
    const total = await ev("document.querySelector('.finance-home-spent .finance-home-total').textContent");
    assert.equal(total.replaceAll(/\s/g, ""), expense + "TRY");
    await ev("document.querySelector('.finance-home-history-link').click()");
    await filterPanel(ev, wait, "Период");
    assert.deepEqual(await dates(), [start, end]);
    await showTab(ev, wait, "home");
  }
  await choose("month");
  await openPeriod();
  await wait(select + "?.value === " + JSON.stringify(month.slice(0, 7)));
  const expectedMonths = new Set(["2024-01", "2024-02", "2024-04", month.slice(0, 7), week.slice(0, 7)]);
  assert.deepEqual((await monthKeys()).sort(), [...expectedMonths].sort());
  assert.equal(await ev(next + ".disabled"), true);
  await ev(`(() => {
    const field = ${select};
    field.value = "2024-04";
    field.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await wait(select + "?.value === '2024-04'");
  await ev(monthApply + ".click()");
  await wait(recent + "[0]?.textContent.includes('Месяц только с переводом')");
  await openPeriod();
  await ev(previous + ".focus()");
  await pressKey("Enter", "Enter", 13, 0, { text: "\r", nativeVirtualKeyCode: 36 });
  await wait(select + "?.value === '2024-02'");
  await ev(monthApply + ".click()");
  await wait(recent + ".length === 2");
  assert.equal((await ev(expenseTotal + ".textContent")).replaceAll(/\s/g, ""), "70TRY");
  await ev(dom(".finance-home-history-link") + ".click()");
  await filterPanel(ev, wait, "Период");
  assert.deepEqual(await dates(), ["2024-02-01", "2024-02-29"]);
  await showTab(ev, wait, "home");
  await openPeriod();
  await wait(select + "?.value === '2024-02'");
  await choose("week");
  await wait(recent + "[0]?.textContent.includes('Покупка сегодня')");
  await choose("month");
  await openPeriod();
  await wait(select + "?.value === " + JSON.stringify(month.slice(0, 7)));
  await ev(previous + ".click()");
  await choose("week");
  await wait(recent + "[0]?.textContent.includes('Покупка сегодня')");
  const line = journal.split("\n").findIndex(text => text.includes('"Покупка сегодня"')) + 1;
  await ev(recent + "[0].click()");
  const detail = dom(".finance-recent-detail:not([hidden])");
  assert.match(await ev(detail + ".innerText"), /Assets:Cash/);
  await ev(detail + ".querySelector('button').click()");
  await wait("document.querySelector('.finance-history-entry-toggle.is-targeted')");
  await ev(dom(".finance-history-entry-toggle.is-targeted") + ".click()");
  await ev(byText(".finance-history-detail button", "Исходная запись") + ".click()");
  await wait("(()=>{const state=app.workspace.activeLeaf?.view?.session?.editor?.state;return state && state.doc.lineAt(state.selection.main.head).number===" + line + "})()");
  await ev(open);
  await showTab(ev, wait, "home");
  await ev(rangeButton + ".click()");
  await ev(byText(".finance-overview-period button", "Вчера") + ".click()");
  assert.equal(await ev(dom('[data-period="week"]') + ".getAttribute('aria-pressed')"), "false");
  await ev("app.workspace.activeLeaf.detach()");
  await ev(open);
  await wait("document.querySelector('.finance-display-currency summary')?.textContent.includes('TRY') && document.querySelector(\"[data-period='week']\")?.getAttribute('aria-pressed')==='true'");
  await write(before);
  await wait(recent + ".length===0 && document.querySelector('.finance-home-total')?.textContent.includes('280')");
  console.log("Периоды в Obsidian: текущая неделя и месяц, исторические месяцы без пустого марта, перевод в апреле, февраль до 29 числа. Будущие покупки исключены.");
}

async function verifyOverviewMonthLayout(ev, wait, capture, resize, pressKey, movePointer) {
  const monthMode = dom('.finance-display-period [data-period="month"]');
  const monthPicker = dom('select[aria-label="Месяц обзора"]');
  const range = dom(".finance-home-range");
  const popup = dom(".finance-overview-period");
  const dashboard = dom(".finance-dashboard");
  const tabs = dom(".finance-tabs");
  const toggle = dom(".finance-section-toggle");
  const expense = dom(".finance-quick-expense");
  const sectionMenu = dom(".finance-section-menu");
  const fits = dashboard + ".scrollWidth <= " + dashboard + ".clientWidth + 1";
  await wait("![...document.querySelectorAll('.notice')].some(el=>el.textContent.includes('QA period preference'))");
  await ev("app.workspace.getLeavesOfType('personal-tools-beancount').forEach(leaf => leaf.detach())");
  await ev(range + ".click();" + monthMode + ".click();" + range + ".click()");
  await wait(monthPicker + "?.getBoundingClientRect().height > 0");
  await ev(`${monthPicker}.value = '2024-02'; ${monthPicker}.dispatchEvent(new Event('change',{bubbles:true})); ${dom('[data-range-control="apply-month"]')}.click()`);
  await ev("app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse()");
  for (const theme of ["light", "dark"]) {
    const active = "document.body.classList.contains('theme-" + theme + "')";
    if (!(await ev(active))) await ev("app.commands.executeCommandById('theme:toggle-light-dark')");
    await wait(active);
    for (const width of [860, 375]) {
      const narrow = width === 375;
      await resize(width, 790, narrow);
      await wait(`innerWidth === ${width} && ${dashboard}.clientWidth >= ${narrow ? 280 : 520}`);
      await wait(`${toggle}.getClientRects().length === ${narrow ? 1 : 0}`);
      assert.equal(await ev(`${tabs}.getClientRects().length`), narrow ? 0 : 1);
      for (const [section, label] of Object.entries({home:'Обзор', history:'История', accounts:'Счета', categories:'Категории', rates:'Курсы'})) {
        await ev(narrow ? `${toggle}.click();${sectionMenu}.querySelector('[data-section="${section}"]').click()` : `${tabs}.querySelector('[data-tab="${section}"]').click()`);
        const name = await ev(`(() => {const panel=document.querySelector('.finance-tab-panel'); const id=panel.getAttribute('aria-labelledby'); return {direct:panel.getAttribute('aria-label'), text:document.getElementById(id)?.textContent, selected:document.getElementById(id)?.getAttribute('aria-selected')};})()`);
        assert.deepEqual(name, {direct:null, text:label, selected:'true'}, `Доступное имя панели: ${section}, ${width}`);
      }
      await ev(narrow ? `${toggle}.click();${sectionMenu}.querySelector('[data-section="home"]').click()` : `${tabs}.querySelector('[data-tab="home"]').click()`);
      assert.equal(await ev(`${monthPicker}?.getClientRects().length ?? 0`), 0, "Один видимый диапазон; месяц только внутри");
      const row = dom(".finance-home-expense");
      assert.deepEqual(await ev(`['paddingInlineStart','paddingInlineEnd'].map(k=>getComputedStyle(${row})[k])`), ["8px", "8px"]);
      const geometry = () => ev(`(() => {const b=${expense}, css=getComputedStyle(b), ink=getComputedStyle(b,'::before');
        return { hit:b.getBoundingClientRect().height, ink:ink.height, color:ink.backgroundColor, fill:css.backgroundColor };})()`);
      await movePointer(1, 1);
      const idle = await geometry();
      assert.equal(idle.fill, "rgba(0, 0, 0, 0)");
      assert.notEqual(idle.color, "rgba(0, 0, 0, 0)");
      assert.equal(idle.ink, "36px");
      if (narrow) {
        assert.ok(await ev("matchMedia('(pointer:coarse)').matches"));
        assert.ok(idle.hit >= 48);
        await ev(toggle + ".focus()");
        await pressKey("Enter", "Enter", 13, 0, { text: "\r", nativeVirtualKeyCode: 36 });
        await wait(`!${sectionMenu}.hidden`);
        assert.deepEqual(await ev(`[...${sectionMenu}.children].map(b=>b.textContent)`), ["Обзор", "История", "Счета", "Категории", "Курсы"]);
        assert.equal(await ev(`document.activeElement === ${sectionMenu}.querySelector('[aria-current=page]')`), true);
        await pressKey("Escape", "Escape", 27);
        assert.equal(await ev(`${sectionMenu}.hidden && document.activeElement === ${toggle}`), true);
        await ev(toggle + ".click();" + dom('.finance-section-menu [data-section="history"]') + ".click()");
        assert.match(await ev(toggle + ".textContent"), /История/);
        assert.equal(await ev(`document.activeElement === ${toggle}`), true);
        await ev(toggle + ".click();" + dom('.finance-section-menu [data-section="home"]') + ".click()");
      } else {
        const point = await ev(`(() => { const r=${expense}.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]; })()`);
        await movePointer(...point);
        const hover = await geometry();
        assert.notEqual(hover.color, idle.color);
        assert.equal(hover.ink, idle.ink);
        assert.equal(hover.fill, idle.fill);
        await movePointer(1, 1);
        // Keep the viewport wide while narrowing only the finance container.
        for (const size of [316, 346, 560, 640, 780]) {
          await ev(`${dashboard}.style.maxWidth = '${size}px'`);
          await wait((size <= 560 ? toggle : tabs) + ".getClientRects().length");
          assert.ok(await ev(`(${fits}) && [...${dashboard}.querySelectorAll('.finance-home-expense, .finance-flow-toggle, .finance-home-summary, .finance-home-total, .finance-home-section-header')].every(el => el.scrollWidth <= el.clientWidth + 1)`), `Переполнение обзора: ${size}`);
        }
        await ev(dashboard + ".style.removeProperty('max-width')");
        await wait(tabs + ".getClientRects().length");
      }
      assert.ok(await ev(fits), `Обзор выходит за границу панели: ${theme}, ${width} px`);
      await capture(`overview-${theme}-${width}`);
      if (screenshots) {
        const currency = dom('.finance-display-currency summary');
        await ev(`${currency}.click();${dom('.finance-currency-option[aria-pressed=true]')}.scrollIntoView({block:'nearest'})`);
        await capture(`overview-currency-${theme}-${width}`);
        await ev(currency + ".click()");
      }
      await ev(range + ".click()");
      await capture(`overview-month-${theme}-${width}`);
      assert.ok(await ev(`(() => {const modal=${popup}.closest('.modal');return modal.scrollWidth <= modal.clientWidth + 1 && ${popup}.scrollWidth <= ${popup}.clientWidth + 1})()`));
      if (narrow) {
        const controls = ".finance-home-range, .finance-overview-period button, .finance-range-panel input";
        assert.ok(await ev(`Array.from(document.querySelectorAll('${controls}'), el => el.getBoundingClientRect()).every(r => r.height >= 48 && r.width >= 48)`));
      }
      assert.ok(await ev(fits), `Период выходит за границу панели: ${theme}, ${width} px`);
      await ev(range + ".click()");
    }
    await ev(dashboard + ".style.zoom = '2'");
    await ev(range + ".click()");
    assert.ok(await ev(fits), "Выбор месяца выходит за границу панели при масштабе 200%: " + theme);
    await ev(range + ".click();" + dashboard + ".style.removeProperty('zoom')");
  }
  console.log("Обзор: пять вкладок или меню по ширине панели, локальный Escape, hover 36 px / touch 48 px, отступы строк, 860/375 px и 200% в обеих темах.");
}

async function verifyRates(ev, wait, capture, pressKey, priceFile, priorPrices) {
  const cacheKey = "personal-tools-live-rates";
  const originalCache = await ev("app.loadLocalStorage(" + JSON.stringify(cacheKey) + ")");
  const sampleCache = { checked: Date.now(), rates: {
    TRY: { value: 36.125, date: dayOffset(0) }, RUB: { value: 80, date: dayOffset(-10) },
  } };
  const cache = data => ev("app.saveLocalStorage(" + JSON.stringify(cacheKey) + "," + JSON.stringify(data ?? null) + ")");
  await cache(sampleCache);
  await ev(dom(".finance-home-rates-link") + ".click()");
  await wait(tab("rates") + "?.getAttribute('aria-selected') === 'true'");
  assert.equal(await ev(dom('.finance-quote[data-currency="TRY"] .finance-rate-value') + ".textContent"), "36,125");
  const quoteToggle = dom('[data-rates-focus="quote-TRY"]');
  const quoteDetails = `document.getElementById(${quoteToggle}.getAttribute('aria-controls'))`;
  assert.equal(await ev(quoteDetails + ".hidden"), true);
  await ev(`${quoteToggle}.focus(); ${quoteToggle}.click()`);
  assert.match(await ev(quoteDetails + ".textContent"), /2020.*Используется для оценки/);
  await ev(`document.querySelector('.finance-tab-panel').dispatchEvent(new Event('finance-rates-repaint'))`);
  assert.equal(await ev(`${quoteDetails}.hidden === false && document.activeElement === ${quoteToggle}`), true);
  await ev(quoteToggle + ".click()");
  assert.equal(await ev(quoteDetails + ".hidden"), true);
  await capture("rates-book-and-device");
  assert.match(await ev(quoteToggle + ".textContent"), /Кэш устройства/);
  const settings = dom("button.finance-rates-settings");
  const auto = dom(".finance-rates-setting input");
  const submit = dom(".finance-form-actions button[type=submit]");
  const dialog = dom(".finance-rates-modal");
  const check = dom('[data-rates-focus="check"]');
  await ev(`window.qaRates = app.workspace.getLeavesOfType('personal-tools-dashboard')[0].view.plugin.rates;
    window.qaRequest = qaRates.request; window.qaCalls = 0;
    qaRates.request = async () => { qaCalls++; throw Error('offline'); }`);
  await ev(check + ".click()");
  assert.match(await ev(dialog + ".textContent"), /Банк.*Kraken/);
  await pressKey("Escape", "Escape", 27);
  await wait("document.activeElement === " + check);
  assert.equal(await ev("qaCalls"), 0);
  await ev(check + ".click();" + submit + ".click()");
  await wait("qaCalls > 0 && !" + dialog);
  await ev(settings + ".click()");
  assert.equal(await ev(auto + ".checked"), false);
  await ev(auto + ".click()");
  assert.notEqual(await ev("app.loadLocalStorage('personal-tools:auto-rates')"), "on");
  await pressKey("Escape", "Escape", 27);
  await wait("document.activeElement === " + settings);
  await ev(settings + ".click()");
  assert.equal(await ev(auto + ".checked"), false);
  await ev(auto + ".click()");
  await ev(submit + ".click()");
  await wait("!" + dialog);
  assert.equal(await ev("app.loadLocalStorage('personal-tools:auto-rates')"), "on");
  await ev(settings + ".click()");
  await ev(auto + ".click()");
  await ev(submit + ".click()");
  await wait("!" + dialog);
  assert.equal(await ev("app.loadLocalStorage('personal-tools:auto-rates')"), "off");
  await ev("qaRates.request = qaRequest");
  await ev(dom(".finance-monthly summary") + ".click()");
  assert.equal(await ev(dom(".finance-complete-rates") + "===null"), true, "Нет пропусков — нет записи");
  assert.equal(await ev("app.vault.read(" + priceFile + ")"), priorPrices);
  const gap = priorPrices.replace(/^.* price USD 1 USDT\n/m, "");
  await ev("app.vault.modify(" + priceFile + "," + JSON.stringify(gap) + ")");
  const fill = dom(".finance-complete-rates");
  await wait(fill + "?.getClientRects().length");
  await ev(fill + ".click()");
  assert.match(await ev(dialog + ".textContent"), /USDT.*Kraken/s);
  await pressKey("Escape", "Escape", 27);
  await wait("document.activeElement === " + fill);
  assert.equal(await ev("app.vault.read(" + priceFile + ")"), gap);
  await ev("app.vault.modify(" + priceFile + "," + JSON.stringify(priorPrices) + ")");
  await wait("!" + fill);
  await cache(originalCache);
  await showTab(ev, wait, "home");
}

async function verifyHistoryLayout(ev, wait, capture, resize) {
  const journal = dom(".finance-journal");
  const light = "document.body.classList.contains('theme-light')";
  const initialLight = await ev(light);
  const toggleTheme = "app.commands.executeCommandById('theme:toggle-light-dark')";
  const verifyFit = async label => {
    const layout = await ev(`(() => {
      const panel = ${journal};
      const controls = [...panel.querySelectorAll(".finance-history-toolbar button, .finance-history-entry-toggle, .finance-history-summary-metric")];
      const clipped = controls.filter(control => control.scrollWidth > control.clientWidth + 1)
        .map(control => control.textContent);
      return { width: panel.clientWidth, overflow: panel.scrollWidth - panel.clientWidth, clipped };
    })()`);
    assert.ok(layout.overflow <= 1, `Лента выходит за границу панели ${label}: ${JSON.stringify(layout)}`);
    assert.deepEqual(layout.clipped, [], `Обрезанные кнопки в ленте ${label}`);
    return layout.width;
  };
  await ev("app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse()");
  for (const theme of ["light", "dark"]) {
    const active = theme === "light" ? light : "!" + light;
    if (!(await ev(active))) await ev(toggleTheme);
    await wait(active);
    const expense = dom('.finance-history-entry[data-kind="expense"] .finance-history-entry-toggle');
    assert.deepEqual(await ev(`['paddingInlineStart','paddingInlineEnd'].map(k=>getComputedStyle(${expense})[k])`), ["8px", "8px"]);
    const expenseColor = theme === "light" ? "rgb(157, 76, 70)" : "rgb(232, 168, 158)";
    assert.equal(await ev(`getComputedStyle(${expense}.querySelector('.finance-history-icon')).color`), expenseColor,
      "Цвет типа операции из книги применяется в текущей теме");
    for (const width of screenshots ? [1920, 1280, 860, 768, 375] : [860, 375]) {
      await resize(width, 850, width === 375);
      await wait("innerWidth === " + width);
      if (width === 375) await wait(`${journal}?.clientWidth >= 280 && ${journal}.clientWidth <= 375`);
      await verifyFit(`${theme}, окно ${width} px`);
      if (width === 375) assert.equal(await ev(`(() => {
        const [context, expenses, income] = document.querySelector('.finance-history-summary').children;
        return context.getBoundingClientRect().top < expenses.getBoundingClientRect().top &&
          expenses.getBoundingClientRect().top === income.getBoundingClientRect().top;
      })()`), true, "На узкой панели суммы рядом под периодом");
      await capture(`history-feed-${theme}-${width}`);
    }
    await ev(journal + ".style.zoom = '2'");
    await verifyFit(theme + ", масштаб 200%");
    await capture(`history-feed-${theme}-375-zoom`);
    await ev(journal + ".style.removeProperty('zoom')");
  }
  if (await ev(light) !== initialLight) await ev(toggleTheme);
}

async function verifyMixedHistory({ ev, wait, capture, resize, pressKey, readJournal, journalFile, before }) {
  const accountsFile = "app.vault.getAbstractFileByPath('personal-tools/finance/accounts.beancount.md')";
  const mainFile = "app.vault.getAbstractFileByPath('personal-tools/finance/main.beancount.md')";
  const accounts = await ev("app.vault.read(" + accountsFile + ")");
  const main = await ev("app.vault.read(" + mainFile + ")");
  const expenseColor = '2020-01-01 custom "finance-color" "operation" "expense" "#9D4C46" "#E8A89E"';
  const card = "Assets:Карты:Север";
  const cash = "Assets:Наличные:Конверт";
  const reserve = "Assets:Наличные:Доллары";
  const groceries = "Expenses:Еда:Продукты";
  const fees = "Expenses:Прочее:Комиссии";
  const chart = [
    `2020-01-01 open ${card} TRY`, `2020-01-01 open ${cash} TRY`, `2020-01-01 open ${reserve} USD`,
    `2020-01-01 open ${groceries}`, `2020-01-01 open ${fees}`,
  ];
  const movement = [
    ['2024-02-01 * "Ранний возврат продуктов"', `${card}  80 TRY`, groceries],
    ...Array.from({ length: 50 }, (_, index) => [
      `2024-02-02 * "Покупка ${index + 1}"`, `${card}  -12 TRY`, groceries,
    ]),
    ['2024-02-03 * "Обмен на доллары"', `${card}  -3500 TRY @@ 100 USD`, `${reserve}  99 USD`, `${fees}  1 USD`],
    ['2024-02-03 * "Обмен на два счёта"', `${card}  -3500 TRY @@ 98 USD`, `${reserve}  60 USD`, "Assets:Savings:Emergency  38 USD"],
    ['2024-02-03 * "Снятие наличных"', `${card}  -3000 TRY`, `${cash}  3000 TRY`],
    ['2024-02-03 * "Возврат за продукты"', `${card}  349 TRY`, groceries],
    ['2024-02-03 * "Оплата по проекту"', `${card}  2600 TRY`, "Income:Work:Salary"],
    ['2024-02-03 * "Супермаркет"', `${card}  -1240.50 TRY`, `${groceries}  1200.50 TRY`, `${fees}  40 TRY`],
  ].map(([transaction, ...postings]) => transaction + "\n  " + postings.join("\n  "));
  const journal = before + "\n" + movement.join("\n\n") + "\n";
  const replace = (file, contents) => ev("app.vault.modify(" + file + ", " + JSON.stringify(contents) + ")");
  await replace(mainFile, main + "\n" + expenseColor + "\n");
  await replace(accountsFile, accounts + "\n" + chart.join("\n\n") + "\n");
  await replace(journalFile, journal);
  await wait(dom(".finance-journal") + "?.textContent.includes('Супермаркет')");
  const entries = "Array.from(document.querySelectorAll('.finance-history-entry'))";
  const historyDays = "Array.from(document.querySelectorAll('.finance-history-day time[datetime]'), day => day.dateTime)";
  const row = title => entries + ".find(row => row.querySelector('.finance-history-title').textContent === " + JSON.stringify(title) + ")";
  const contents = title => row(title) + "?.textContent";
  const normalize = value => value.replace(/\s/g, "").replaceAll("−", "-");
  const summary = dom(".finance-history-summary");
  const expenses = dom('.finance-history-summary [data-total="expenses"]');
  const totals = async () => (await ev("Array.from(" + summary + ".querySelectorAll('strong'), el => el.textContent)")).map(normalize);
  const search = async text => {
    const field = dom(".finance-history-search");
    await ev(`${field}.value = ${JSON.stringify(text)};${field}.dispatchEvent(new Event('input', {bubbles: true}));`);
  };
  if (await ev(summary + ".hidden")) {
    await ev(dom('.finance-history-summary-toggle[aria-label="Показать итоги за период"]') + ".click()");
    await ev(byText(".finance-history-panel button", "Всё время") + ".click()");
  }
  await showTab(ev, wait, "home");
  await showTab(ev, wait, "history");
  assert.equal(await ev(summary + ".hidden"), false, "Явный итог сохраняется при смене вкладки");
  await ev(dom('.finance-history-summary-toggle[aria-label="Скрыть итоги"]') + ".click()");
  assert.equal(await ev(summary + ".hidden"), true);
  assert.equal(await ev(entries + ".length"), 50);
  await ev(dom('.finance-history-summary-toggle[aria-label="Показать итоги за период"]') + ".click()");
  await ev(byText(".finance-history-panel button", "Всё время") + ".click()");
  assert.equal(await ev(entries + ".length"), 50);
  assert.deepEqual(await totals(), ["≈-1516,5TRY", "+2600TRY"]);
  assert.match(await ev(summary + ".textContent"), /Всё время.*По всем проводкам выбранных операций/);
  assert.deepEqual(await ev(historyDays), ["2024-02-03", "2024-02-02"]);
  const sort = dom(".finance-history-sort");
  await ev(sort + ".click()");
  await wait(historyDays + "[0] === '2024-01-02'");
  assert.deepEqual(await totals(), ["≈-1516,5TRY", "+2600TRY"]);
  await ev(sort + ".click()");
  await wait(historyDays + "[0] === '2024-02-03'");
  assert.equal(await ev(contents("Ранний возврат продуктов")), undefined);
  assert.match(await ev(contents("Супермаркет")), /Еда\s*›\s*Продукты/);
  assert.match(await ev(contents("Супермаркет")), /(?:Карт[аы].*Север|Север.*Карт[аы])/i);
  const supermarket = row("Супермаркет");
  const expenseAmounts = "Array.from(" + supermarket + ".querySelectorAll('.finance-history-amount-line'), amount => amount.textContent)";
  assert.deepEqual((await ev(expenseAmounts)).map(normalize), ["-1240,50TRY"]);
  const transfer = await ev(contents("Снятие наличных"));
  assert.match(transfer, /Север.*→.*Конверт/);
  assert.match(normalize(transfer), /3000TRY/);
  const exchange = await ev(`(() => {
    const row = ${row("Обмен на доллары")};
    const paid = row.querySelector('.finance-history-amount-line.is-paid');
    const received = row.querySelector('.finance-history-amount-line.is-received');
    return { paid: paid.textContent, received: received.textContent, context: row.querySelector('.finance-history-context').textContent,
      stacked: paid.getBoundingClientRect().top < received.getBoundingClientRect().top };
  })()`);
  assert.equal(normalize(exchange.paid), "-3500TRY");
  assert.equal(normalize(exchange.received), "+99USD");
  assert.match(normalize(exchange.context), /Комиссия1USD/);
  assert.equal(exchange.stacked, true);
  const splitExchange = row("Обмен на два счёта");
  assert.equal(await ev(splitExchange + ".dataset.kind"), "exchange");
  assert.equal(normalize(await ev(splitExchange + ".querySelector('.is-received').textContent")), "+98USD");
  assert.match(normalize(await ev(splitExchange + ".querySelector('.finance-history-context').textContent")), /Комиссия≈2USD/);
  for (const [kind, expected] of [["income", "+2600TRY"], ["refund", "+349TRY"]]) {
    const received = dom(`.finance-history-entry[data-kind="${kind}"] .finance-history-amount-line.is-received`);
    assert.equal(normalize(await ev(received + ".textContent")), expected);
  }
  for (const kind of ["income", "refund", "exchange"]) {
    const received = dom(`.finance-history-entry[data-kind="${kind}"] .finance-history-amount-line.is-received`);
    const [red, green, blue] = (await ev(`getComputedStyle(${received}).color`)).match(/\d+/g).map(Number);
    assert.ok(green > red && green > blue, `Поступление ${kind} выделено зелёным`);
  }
  assert.equal(await ev(dom('.finance-history-entry[data-kind="transfer"] .is-received') + " === null"), true);
  await filterPanel(ev, wait, "Вид");
  await pressKey("Escape", "Escape", 27);
  assert.equal(await ev(`document.activeElement === ${dom('.finance-history-panel [data-history-filter="kind"]')}`), true);
  await pressKey("Escape", "Escape", 27);
  assert.equal(await ev(`document.activeElement === ${dom('.finance-history-toolbar [data-history-filter="filters"]')}`), true);
  await filterPanel(ev, wait, "Вид");
  await wait(dom('[data-history-kind="refund"]'));
  await ev(dom('[data-history-kind="refund"]') + ".click()");
  await wait(entries + ".length === 2");
  assert.deepEqual(await totals(), ["+429TRY", "0TRY"]);
  assert.match(await ev(contents("Ранний возврат продуктов")), /Ранний возврат продуктов/);
  assert.match(await ev(contents("Возврат за продукты")), /Возврат за продукты/);
  await ev(dom('.finance-history-chip[data-value="refund"]') + ".click()");
  await wait(entries + ".length === 50");
  await filterPanel(ev, wait, "Вид");
  await ev(dom('[data-history-kind="expense"]') + ".click()");
  assert.deepEqual(await totals(), ["-1910,5TRY", "0TRY"]);
  await ev(dom('.finance-history-chip[data-value="expense"]') + ".click()");

  for (const [label, path] of [["Счёт", card], ["Категория", groceries]]) {
    await filterPanel(ev, wait, label);
    await ev(dom(`.finance-picker-option[data-account="${path}"]`) + ".click()");
  }
  await search("Супермаркет");
  await wait(entries + ".length === 1 && " + contents("Супермаркет"));
  assert.deepEqual(await totals(), ["-1240,5TRY", "0TRY"], "Сумма включает обе категории подобранной записи");
  await search("Оплата по проекту");
  await wait(dom(".finance-history-empty"));
  assert.deepEqual(await totals(), ["0TRY", "0TRY"], "Категория и поиск применяются вместе");
  await search("");
  for (const path of [card, groceries]) await ev(dom(`.finance-history-chip[data-value="${path}"]`) + ".click()");

  await resize(860, 850);
  await wait("innerWidth === 860");
  const toggles = "document.querySelectorAll('.finance-history-entry-toggle')";
  const open = "document.querySelectorAll('.finance-history-detail:not([hidden])')";
  await ev(toggles + "[0].focus()");
  assert.equal(await ev("document.activeElement === " + toggles + "[0]"), true);
  await pressKey("Enter", "Enter", 13, 0, { text: "\r", nativeVirtualKeyCode: 36 });
  await wait(toggles + "[0].getAttribute('aria-expanded') === 'true'");
  const detail = await ev(open + "[0].innerText");
  assert.match(detail, /Север/);
  assert.ok(!detail.includes(card));
  await ev(dom(".finance-history-detail:not([hidden]) .finance-history-posting-disclosure summary") + ".click()");
  assert.ok((await ev(open + "[0].innerText")).includes(card));
  await ev(toggles + "[1].focus()");
  assert.equal(await ev("document.activeElement === " + toggles + "[1]"), true);
  await pressKey(" ", "Space", 32, 0, { text: " ", nativeVirtualKeyCode: 49 });
  await wait(toggles + "[1].getAttribute('aria-expanded') === 'true'");
  assert.equal(await ev(open + ".length"), 1);
  assert.equal(await ev(toggles + "[0].getAttribute('aria-expanded')"), "false");
  await ev(toggles + "[1].click()");
  assert.equal(await ev(open + ".length"), 0);
  await ev(toggles + "[1].blur()");
  for (const [unit, expected] of [["RUB", ["-1240,50TRY"]], ["USD", ["-1240,50TRY", "≈-35,44USD"]]]) {
    await showTab(ev, wait, "home");
    await chooseCurrency(ev, wait, unit);
    await showTab(ev, wait, "history");
    await wait(supermarket);
    assert.deepEqual((await ev(expenseAmounts)).map(normalize), expected);
    if (unit === "RUB") {
      assert.deepEqual(await totals(), ["—RUB", "—RUB"]);
      assert.match(await ev(expenses + ".textContent"), /Нет курса TRY → RUB/);
    } else assert.deepEqual(await totals(), ["≈-43,33USD", "≈+74,29USD"]);
  }
  assert.equal(normalize(await ev(supermarket + ".querySelector('.is-estimate').textContent")), "≈-35,44USD");
  await verifyHistoryLayout(ev, wait, capture, resize);

  await ev(byText(".finance-history-pages button", "Следующие 50") + ".click()");
  await wait(contents("Ранний возврат продуктов"));
  assert.ok(await ev(entries + ".length") < 50);
  assert.deepEqual(await totals(), ["≈-43,33USD", "≈+74,29USD"]);
  const priceFile = "app.vault.getAbstractFileByPath('personal-tools/finance/prices.beancount.md')";
  const prices = await ev("app.vault.read(" + priceFile + ")");
  await replace(priceFile, prices + "\n2020-01-01 price TRY 0.02 USD\n");
  await wait(expenses + "?.textContent.includes('Разные цены в книге')");
  assert.deepEqual(await totals(), ["≈-1USD", "—USD"]);
  assert.match(await ev(expenses + ".textContent"), /Частично/);
  await replace(priceFile, prices);
  await replace(journalFile, before);
  await replace(accountsFile, accounts);
  await replace(mainFile, main);
  assert.equal(await ev(readJournal), before);
  await showTab(ev, wait, "home");
  await chooseCurrency(ev, wait, "TRY");
  const recent = [[-7, 100], [-6, 10], [-1, 2], [0, 1], [1, 1000]].map(([offset, amount]) =>
    `${dayOffset(offset)} * "Граница ${offset}"\n  Assets:Cash  -${amount} TRY\n  Expenses:Food\n`).join("\n");
  await replace(journalFile, recent);
  await showTab(ev, wait, "history");
  await wait(contents("Граница 0"));
  for (const [preset, days, sum] of [["Последние 7 дней", [-6, -1, 0], "13"], ["Последние 2 дня", [-1, 0], "3"],
    ["Вчера", [-1], "2"], ["Сегодня", [0], "1"]]) {
    await filterPanel(ev, wait, "Период");
    await ev(byText(".finance-history-panel button", preset) + ".click()");
    assert.deepEqual(await ev(historyDays), days.toReversed().map(dayOffset));
    assert.deepEqual(await totals(), [(sum ? "-" : "") + sum + "TRY", "0TRY"]);
  }
  await filterPanel(ev, wait, "Период");
  await ev(`(() => {const form = document.querySelector('.finance-history-fields');
    const start = form.querySelector('[type=date]'); start.value = '';
    start.dispatchEvent(new Event('input', {bubbles:true})); form.requestSubmit();})()`);
  assert.match(await ev(summary + ".textContent"), /Итоги выборкипо /);
  assert.deepEqual(await totals(), ["-113TRY", "0TRY"]);
  await ev(dom('.finance-history-summary-toggle[aria-label="Скрыть итоги"]') + ".click()");
  assert.ok(await ev(summary + ".hidden"));
  await ev(dom('.finance-history-summary-toggle[aria-label="Показать итоги"]') + ".click()");
  assert.equal(await ev(dom(".finance-history-panel") + ".hidden"), true, "Выбранный период не нужно задавать заново");
  assert.deepEqual(await totals(), ["-113TRY", "0TRY"]);
  await filterPanel(ev, wait, "Период");
  await ev(byText(".finance-history-panel button", "Всё время") + ".click()");
  assert.equal(await ev(summary + ".hidden"), false);
  await filterPanel(ev, wait, "Период");
  await ev(`(() => {const form = document.querySelector('.finance-history-fields');
    for (const field of form.querySelectorAll('[type=date]')) field.value = '';
    form.dispatchEvent(new Event('input', {bubbles:true})); form.requestSubmit();})()`);
  assert.equal(await ev(summary + ".hidden"), true, "Очистка обеих дат скрывает итоги");
  await filterPanel(ev, wait, "Период");
  await ev(byText(".finance-history-panel button", "Сегодня") + ".click()");
  await ev(dom('.finance-history-chip') + ".click()");
  assert.equal(await ev(summary + ".hidden"), true, "Снятие периода скрывает итоги");
  assert.equal(await ev(entries + ".length"), 5, "Снятие периода возвращает все операции");
  await replace(journalFile, before);
  console.log("История: суммы по двум страницам, поиск и фильтры, быстрые и открытые периоды, пропуски и конфликты курсов, раскрытие, светлая и тёмная темы (375 px, 200%).");
}

async function verifyThemes(ev, wait, capture, resize, open) {
  const details = dom(".finance-directory-inactive");
  const folders = dom(".finance-directory-chevron");
  await ev(open);
  await ev("app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse()");
  let journalBeforeScreenshots;
  if (screenshots && !editorSearchOnly) {
    journalBeforeScreenshots = await ev("app.vault.adapter.read('personal-tools/finance/journal.beancount.md')");
    const seedDate = dayOffset(-1);
    const demo = [
      [seedDate, '* "Пополнение счёта"', "  Assets:Bank  45000 TRY", "  Income:Work:Salary"],
      [seedDate, '* "На повседневные покупки"', "  Assets:Bank  -7250 TRY", "  Assets:Bank:Card"],
      [seedDate, '* "Супермаркет"', "  Assets:Bank:Card  -850.50 TRY", "  Expenses:Home:Groceries"],
      [seedDate, '* "Платёж за электричество"', "  Liabilities:Credit:Card  -1330 TRY", "  Expenses:Home:Services"],
      [seedDate, '* "Резерв в долларах"', "  Assets:Savings:Emergency  2400 USD", "  Equity:Initial"],
      [seedDate, '* "Отложено на поездку"', "  Assets:Savings:Travel  850 USD", "  Equity:Initial"],
    ].map(([date, ...lines]) => date + " " + lines.join("\n")).join("\n\n");
    await ev("app.vault.append(app.vault.getAbstractFileByPath('personal-tools/finance/journal.beancount.md'), " + JSON.stringify("\n" + demo + "\n") + ")");
  }
  for (const theme of ["light", "dark"]) {
    const active = "document.body.classList.contains('theme-" + theme + "')";
    if (!(await ev(active))) await ev("app.commands.executeCommandById('theme:toggle-light-dark')");
    await wait(active);
    await ev("app.workspace.getLeaf('tab').openFile(app.vault.getAbstractFileByPath('personal-tools/finance/journal.beancount.md'))");
    const editor = "app.workspace.activeLeaf?.view?.session";
    await wait(editor);
    await ev(editor + ".toggleSearch()");
    const search = dom(".finance-ledger-code .finance-editor-search");
    await wait(search + "?.contains(document.activeElement)");
    await ev(`(() => {
      const input = document.activeElement;
      input.value = "Expenses:Food";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await ev(search + ".querySelector('[name=next]').click()");
    await wait(dom(".finance-ledger-code .cm-searchMatch-selected"));
    assert.equal(await ev(`getComputedStyle(${search}.querySelector('[name=next]')).backgroundImage`), "none");
    for (const width of [860, 375]) {
      await resize(width, 790);
      await wait(`innerWidth === ${width}`);
      assert.equal(await ev(`${search}.scrollWidth <= ${search}.clientWidth`), true);
      await capture(`ledger-search-${theme}-${width}`);
    }
    await resize(860, 790);
    await ev("app.workspace.activeLeaf.detach()");
    if (editorSearchOnly) continue;
    await ev(open);
    for (const [screen, name] of [["accounts", "accounts-tree"], ["categories", "categories-tree"]]) {
      await showTab(ev, wait, screen);
      await wait(folders);
      if (screenshots && screen === "accounts")
        await wait(directoryControl(directoryRow("Assets:Savings:Emergency"), ".finance-directory-amounts") +
          "?.textContent.replaceAll(/\\s/g,'') === '2400USD'");
      assert.equal(await ev("!!" + folders + ".querySelector('svg')"), true);
      assert.equal(await ev(details + "===null || " + details + ".querySelector('summary').textContent.includes('архивные')"), true);
      await capture(name + "-" + theme);
      if (screen === "accounts" && screenshots) {
        const form = dom(".finance-form-modal .finance-data-form");
        await ev(dom(".finance-directory-create") + ".click()");
        await wait(form);
        await capture("new-account-" + theme);
        await ev(byText(".finance-data-form button", "Отмена") + ".click()");
        await wait(form + "===null");
      }
    }
  }
  console.log(editorSearchOnly
    ? "Поиск проверен в светлой и тёмной темах Obsidian при ширине 860 и 375 px."
    : "Счета и категории проверены в светлой и тёмной темах установленного Obsidian.");
  return journalBeforeScreenshots;
}

async function verify(call) {
  const session = await until(async () => {
    const { targetInfos } = await call("Target.getTargets");
    for (const page of targetInfos.filter(t => t.type === "page" && t.url.startsWith("app://"))) {
      const { sessionId } = await call("Target.attachToTarget", { targetId: page.targetId, flatten: true });
      const { result } = await call("Runtime.evaluate", { expression: "window.app?.vault?.adapter?.getBasePath?.()" }, sessionId);
      if (result.value === vault) return sessionId;
      await call("Target.detachFromTarget", { sessionId });
    }
  }, "isolated vault");
  const ev = async expression => {
    const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true }, session)
      .catch(error => { throw Error(`${error.message} / ${expression}`, { cause: error }); });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const wait = async expr => {
    try { return await until(() => ev("Boolean(" + expr + ")"), expr); }
    catch (error) { throw Error(error.message + " / " + await ev("document.body.innerText.slice(-550)")); }
  };
  const plugin = "window.app?.plugins?.plugins?.['personal-tools']";
  // The module scenario exercises Markdown. Other scenarios also inspect the restored ItemView's internal state.
  const open = `(async () => {
    const type = 'personal-tools-dashboard';
    let leaf = app.workspace.getLeavesOfType(type)[0];
    if (!leaf) { leaf = app.workspace.getLeaf('tab'); await leaf.setViewState({type, active:true}); }
    await app.workspace.revealLeaf(leaf);
  })()`;
  const frame = "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))";
  const resize = async (width, height, mobile = false) => {
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile }, session);
    await call("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: 1 }, session);
  };
  const movePointer = (x, y) => call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, session);
  const setZone = timezoneId => call("Emulation.setTimezoneOverride", { timezoneId }, session);
  const pressKey = async (key, code, windowsVirtualKeyCode, modifiers = 0, { text, nativeVirtualKeyCode } = {}) => {
    const event = { key, code, windowsVirtualKeyCode, modifiers, nativeVirtualKeyCode };
    await call("Input.dispatchKeyEvent", { type: "keyDown", ...event, text, unmodifiedText: text }, session);
    await call("Input.dispatchKeyEvent", { type: "keyUp", ...event }, session);
  };
  const capture = async name => {
    if (!screenshots) return;
    await ev("document.querySelector('.finance-dashboard')?.scrollTo(0, 0)");
    await ev(frame);
    const { data } = await call("Page.captureScreenshot", { format: "png", fromSurface: true }, session);
    const file = join(screenshots, name + ".png");
    await mkdir(screenshots, { recursive: true });
    await writeFile(file, Buffer.from(data, "base64"));
    console.log(file);
  };
  await call("Emulation.setFocusEmulationEnabled", { enabled: true }, session);
  const vaultReady = plugin + " && app.workspace.layoutReady" + (setup ? "" : " && app.vault.getAbstractFileByPath('personal-tools/finance/journal.beancount.md')");
  await wait("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Trust author and enable plugins') || " + plugin);
  await ev("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Trust author and enable plugins')?.click()");
  await wait(vaultReady);
  const htmlLanguage = `document.documentElement.lang.toLowerCase().split('-')[0]`;
  if (await ev(htmlLanguage) !== locale) {
    // Test profile only. Set the app preference as if selected in General, then reload.
    await ev(`localStorage.setItem('language', ${JSON.stringify(locale)})`);
    await call("Page.reload", {}, session);
    await wait(`(${htmlLanguage}) === ${JSON.stringify(locale)} && (${vaultReady})`);
  }
  await ev("window.dispatchEvent(new Event('focus')); window.financeQaStart = performance.now()");
  const clickAt = async (x, y) => {
    await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, session);
    await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, session);
    await call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, session);
  };
  if (modulesOnly) {
    await verifyModules(ev, wait, dayOffset(0), locale, movePointer);
    return;
  }
  if (markdownOnly) {
    await call("Page.bringToFront", {}, session);
    await (editorRoutingOnly ? verifyEditorRouting : verifyMarkdown)(ev, wait, clickAt);
    return;
  }
  if (editorSearchOnly) {
    const path = "personal-tools/finance/journal.beancount.md";
    await ev(`app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath(${JSON.stringify(path)}))`);
    await wait("app.workspace.activeLeaf?.view?.session?.editor?.state.doc.lines > 1");
    await verifyEditorSearch(ev, wait, pressKey);
    await verifyThemes(ev, wait, capture, resize, open);
    return;
  }
  if (setup) {
    const wasmCompiles = await ev(`(async () => {
      const id = "personal-tools";
      const module = WebAssembly.Module;
      const { instantiate, instantiateStreaming } = WebAssembly;
      let compiles = 0;
      WebAssembly.instantiate = (...args) => { compiles++; return instantiate(...args); };
      if (instantiateStreaming) WebAssembly.instantiateStreaming = (...args) => { compiles++; return instantiateStreaming(...args); };
      WebAssembly.Module = new Proxy(module, {
        construct(target, args, newTarget) {
          compiles++;
          return Reflect.construct(target, args, newTarget);
        },
      });
      try {
        await app.plugins.disablePlugin(id);
        await app.plugins.enablePlugin(id);
        await new Promise(resolve => requestAnimationFrame(resolve));
        return compiles;
      } finally {
        WebAssembly.Module = module;
        WebAssembly.instantiate = instantiate;
        if (instantiateStreaming) WebAssembly.instantiateStreaming = instantiateStreaming;
      }
    })()`);
    assert.equal(wasmCompiles, 0);
    assert.equal(await ev("Boolean(app.commands.commands['personal-tools:add-operation'])"), true);
    await ev(open);
    const activeView = "app.workspace.activeLeaf?.view";
    const button = activeView + "?.contentEl.querySelector('.mod-cta')";
    const form = dom(".finance-form-modal .finance-data-form");
    const noBook = "app.vault.getAbstractFileByPath('personal-tools/finance/main.beancount.md') === null";
    const openSetup = async () => {
      await call("Page.bringToFront", {}, session);
      const point = await ev(`(() => {
        const rect = ${button}.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`);
      await clickAt(point.x, point.y);
      await wait(form);
    };
    await wait(activeView + "?.getViewType() === 'personal-tools-dashboard' && " + button + "?.textContent === 'Создать книгу'");
    await ev(frame);
    assert.equal(await ev(noBook), true);
    await openSetup();
    await ev(byText(".finance-data-form button", "Отмена") + ".click()");
    await wait(form + "===null && document.activeElement === " + button);
    assert.equal(await ev(noBook), true);
    await openSetup();
    await ev(form + ".querySelector('button[type=submit]').click()");
    const firstAccount = byText(".finance-dashboard button", "Добавить первый счёт");
    await wait(firstAccount);
    assert.equal(await ev(noBook), false);
    const accountsFile = "app.vault.adapter.read('personal-tools/finance/accounts.beancount.md')";
    const accounts = await ev(accountsFile);
    assert.equal(accounts, "");
    const journal = "app.vault.adapter.read('personal-tools/finance/journal.beancount.md')";
    assert.equal(await ev(journal), "");
    assert.equal(await ev("app.vault.adapter.read('personal-tools/finance/prices.beancount.md')"), "");
    await ev(firstAccount + ".click()");
    await wait(form);
    await ev(`(() => {
      ${form}.querySelector("summary").click();
      for (const [label, value] of [["Название", "Wallet"], ["Валюты через запятую", "USD"], ["Дата открытия", ${JSON.stringify(dayOffset(-10))}]]) {
        const field = Array.from(${form}.querySelectorAll("label"))
          .find(node => node.textContent.trim() === label).querySelector("input");
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    })()`);
    await ev(form + ".querySelector('button[type=submit]').click()");
    const openingBalance = byText(".finance-dashboard button", "Внести начальный остаток");
    await wait(openingBalance);
    assert.equal(await ev(journal), "");
    const withAccount = await ev(accountsFile);
    assert.match(withAccount, /open Assets:Wallet USD/);
    await ev(openingBalance + ".click()");
    const input = name => dom('.finance-operation-modal [data-focus="' + name + '"]');
    const set = (name, value, event) => ev(`(() => {
      const control = ${input(name)};
      control.value = ${JSON.stringify(value)};
      control.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
    })()`);
    await wait(input("amount"));
    await set("date", dayOffset(-10), "input");
    await set("amount", "120", "input");
    await wait(dom(".finance-reconciliation-preview") + "?.textContent.includes('120')");
    await ev(input("save") + ".click()");
    const receipt = dom(".finance-operation-modal .finance-input-row-button");
    await wait(receipt);
    const source = await ev(journal);
    assert.match(source, /Assets:Wallet\s+120 USD\n\s+Equity:Opening-Balances\s+-120 USD/);
    assert.doesNotMatch(source, /\bopen\s+Equity:/);
    const finalAccounts = await ev(accountsFile);
    assert.ok(finalAccounts.startsWith(withAccount));
    assert.match(finalAccounts, /open Equity:Opening-Balances/);
    assert.doesNotMatch(finalAccounts, /^0001-01-01 open/m);
    console.log("Чистая книга: пустые файлы данных, новый счёт из обзора и начальный остаток 120 USD отдельным действием.");
    await ev(byText(".finance-input-footer button", "Готово") + ".click()");
    await wait(dom(".finance-operation-modal") + " === null");
    await verifyManualBook({ ev, wait, dayOffset, showTab, dom, byText, directoryRow, directoryControl, chooseCurrency });
    return;
  }
  await ev(open);
  await wait("document.querySelector('.finance-home-total')?.textContent && document.querySelector('.finance-home-range')");
  if (process.argv.includes("--forms")) return verifyForms(ev, wait, pressKey, resize);
  if (process.argv.includes("--flow")) {
    const click = selector => ev(dom(selector) + ".click()");
    const capital = () => ev(dom(".finance-home-capital") + ".textContent");
    const before = await capital();
    assert.equal(await ev("document.querySelectorAll('.finance-home [data-total=net]').length"), 0);
    for (const mode of ["week", "month"]) {
      await click(`.finance-display-period [data-period=${mode}]`);
      assert.equal(await capital(), before);
    }
    await click(".finance-home-spent button");
    await wait(dom(".finance-home-spent button") + ".getAttribute('aria-expanded')==='true'");
    await click(".finance-recent-toggle");
    await showTab(ev, wait, "accounts");
    await click(".finance-style-edit");
    await wait(dom(".finance-icon-library"));
    await ev(frame);
    const pickerLayout = await ev(`(() => {
      const modal = document.querySelector('.finance-form-modal');
      const content = modal.querySelector('.modal-content');
      const fields = content.querySelector('.finance-form-fields');
      const grid = fields.querySelector('.finance-icon-library .finance-style-grid');
      const actions = content.querySelector('.finance-form-actions').getBoundingClientRect();
      return { overflow: Math.max(content.scrollHeight - content.clientHeight, fields.scrollHeight - fields.clientHeight),
        grid: grid.clientHeight,
        scrollable: grid.scrollHeight > grid.clientHeight, visible: actions.bottom <= modal.getBoundingClientRect().bottom,
        nameHidden: !content.querySelector('input[type=text]').getClientRects().length };
    })()`);
    assert.ok(pickerLayout.overflow <= 1 && pickerLayout.grid >= 44 && pickerLayout.scrollable &&
      pickerLayout.visible && pickerLayout.nameHidden, JSON.stringify(pickerLayout));
    const accountsFile = "app.vault.adapter.read('personal-tools/finance/accounts.beancount.md')";
    const beforeStyle = await ev(accountsFile);
    await ev(`{const search = document.querySelector('.finance-icon-library input');
      search.value = 'кофе'; search.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await click(".finance-icon-library [data-finance-icon=coffee]");
    await click("[data-finance-color=mint]");
    await wait(dom('.finance-preview .finance-badge[data-icon=coffee][data-color=mint]'));
    await pressKey("Escape", "Escape", 27);
    await wait("document.activeElement === " + dom(".finance-style-edit"));
    assert.equal(await ev(accountsFile), beforeStyle);
    await click(".finance-style-edit");
    await wait(dom(".finance-icon-library"));
    await click(".finance-icon-library [data-finance-icon=coffee]");
    await click("[data-finance-color=violet]");
    await click(".finance-data-form button[type=submit]");
    await wait(dom('.finance-style-edit .finance-badge[data-icon=coffee][data-color=violet]'));
    await showTab(ev, wait, "categories");
    await wait(dom(".finance-directory .finance-badge"));
    const groupButton = dom(".finance-directory-branch");
    await ev(`${groupButton}.focus()`);
    await ev(frame);
    const check = await ev(`(()=>{const h=document.querySelector('.finance-directory-history');return [getComputedStyle(${groupButton}).textDecorationLine,h.innerText.trim(),h.scrollHeight<=h.clientHeight+1,!!h.getAttribute('aria-label')]})()`);
    assert.deepEqual(check, ['none','',true,true]);

    const categoryFile = "app.vault.adapter.read('personal-tools/finance/categories.beancount.md')";
    const original = await ev(categoryFile);
    await click(".finance-directory-add-child");
    await wait(dom(".finance-data-form"));
    await ev(`{const form=document.querySelector('.finance-data-form'), input=form.querySelector('input[type=text]');
      input.value='Test'; input.dispatchEvent(new Event('input',{bubbles:true}));
      window.pickerSubmits=0;form.addEventListener('submit',()=>window.pickerSubmits++,true);}`);
    for (const selector of [".finance-preview button", ".finance-icon-library [data-finance-icon=coffee]",
      "[data-finance-color=mint]", ".finance-style-reset"]) await click(selector);
    await ev(dom(".finance-icon-library input") + ".focus()");
    await pressKey("Enter", "Enter", 13, 0, { text: "\r", nativeVirtualKeyCode: 36 });
    assert.equal(await ev("window.pickerSubmits"), 0);
    assert.equal(await ev("document.querySelectorAll('.finance-style-grid [aria-pressed=true]').length"), 0);
    await click(".finance-form-actions button[type=button]");
    assert.equal(await ev(categoryFile), original);

    await showTab(ev, wait, "rates");
    assert.equal(await ev("document.querySelectorAll('.finance-quote .finance-badge').length"), 3);
    await click(".finance-monthly summary");
    await showTab(ev, wait, "home");
    assert.equal(await ev(dom(".finance-recent-toggle") + ".getAttribute('aria-expanded')"), "false");
    await click(".finance-recent-toggle");
    await click(".finance-home-history-link");
    await wait(dom(".finance-history-chip"));
    for (const width of [860, 375]) {
      await ev("app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse()");
      await resize(width, 800, width === 375);
      await ev(frame);
      assert.equal(await ev("Array.from(document.querySelectorAll('.finance-dashboard')).every(e=>e.scrollWidth<=e.clientWidth+1)"), true);
    }
    return;
  }
  if (process.argv.includes("--rates")) {
    const prices = "app.vault.getAbstractFileByPath('personal-tools/finance/prices.beancount.md')";
    await verifyRates(ev, wait, capture, pressKey, prices, await ev("app.vault.read(" + prices + ")"));
    return;
  }
  if (historyOnly) {
    await chooseCurrency(ev, wait, "TRY");
    await ev(`window.financeQaBook=app.workspace.getLeavesOfType('personal-tools-dashboard')[0].view.loaded.book;
      window.financeQaFlow=financeQaBook.historyCashFlow;window.financeQaFlowCalls=0;
      financeQaBook.historyCashFlow=function(...args){financeQaFlowCalls++;return financeQaFlow.apply(this,args)}`);
    await showTab(ev, wait, "history");
    assert.deepEqual(await ev("[...document.querySelectorAll('.finance-history-toolbar [data-history-filter]')].map(b=>b.dataset.historyFilter)"),
      ["filters"], "Все фильтры в одной строке под поиском");
    await ev(dom('.finance-history-toolbar [data-history-filter="filters"]') + ".click()");
    assert.equal(await ev(`document.querySelector('.finance-history-panel').clientWidth >= document.querySelector('.finance-history-toolbar').clientWidth - 1`), true);
    await pressKey("Escape", "Escape", 27);
    assert.equal(await ev("financeQaFlowCalls"), 0, "Прямое открытие не рассчитывает итоги за всё время");
    assert.equal(await ev("document.querySelector('.finance-history-summary')?.hidden"), true);
    await ev("financeQaBook.historyCashFlow=financeQaFlow");
    const readJournal = "app.vault.adapter.read('personal-tools/finance/journal.beancount.md')";
    const journalFile = "app.vault.getAbstractFileByPath('personal-tools/finance/journal.beancount.md')";
    await verifyMixedHistory({ ev, wait, capture, resize, pressKey, readJournal, journalFile, before: await ev(readJournal) });
    return;
  }
  if (overviewMonthsOnly) {
    assert.equal(await ev("document.querySelector('.finance-tab-panel').getAttribute('aria-label')"), null,
      "Имя панели не создаёт лишних всплывающих подсказок");
    assert.equal(await ev("document.getElementById(document.querySelector('.finance-tab-panel').getAttribute('aria-labelledby'))?.textContent"), "Обзор");

    await chooseCurrency(ev, wait, "TRY");
    const before = await ev("app.vault.adapter.read('personal-tools/finance/journal.beancount.md')");
    assert.equal(await ev("document.querySelector('.finance-home-range')?.tagName"), "BUTTON",
      "Диапазон обзора открывается доступной кнопкой");
    await verifyCurrentPeriods(ev, wait, before, open, pressKey, setZone);
    await verifyOverviewMonthLayout(ev, wait, capture, resize, pressKey, movePointer);
    return;
  }
  assert.equal(await ev("document.querySelector('.finance-journal') === null"), true);
  assert.equal(await ev("document.querySelectorAll('.finance-history-entry').length"), 0);
  await ev(frame);
  const first = await ev("performance.now() - window.financeQaStart");
  if (measure) {
    const refresh = [], repeat = [];
    const finance = "app.workspace.activeLeaf.view.plugin";
    await ev("(()=>{const prototype=Object.getPrototypeOf(" + finance + ".loaded.book),free=prototype.free;window.financeQaFreed=0;prototype.free=function(){window.financeQaFreed++;return free.call(this)}})()");
    let peakJsHeapBytes = 0;
    for (let i = 0; i < 30; i++) {
      for (const [rebuild, values] of [[true, refresh], [false, repeat]]) {
        values.push(await ev("(async()=>{const start=performance.now();" + (rebuild ? finance + ".invalidate();" : "")
          + "await app.workspace.activeLeaf.view.refresh();await " + frame + ";return performance.now()-start})()"));
      }
      const heap = await call("Runtime.getHeapUsage", {}, session);
      peakJsHeapBytes = Math.max(peakJsHeapBytes, heap.usedSize);
    }
    assert.equal(await ev("window.financeQaFreed"), 30);
    const stats = values => {
      values.sort((a, b) => a - b);
      return { p50: Math.round(values[14]), p95: Math.round(values[28]) };
    };
    const historyOpen = [], sorted = [], nextPage = [];
    const timeAction = action => ev("(async()=>{const start=performance.now();" + action + ";await " + frame + ";return performance.now()-start})()");
    for (let i = 0; i < 30; i++) {
      await showTab(ev, wait, "home");
      await ev(finance + ".invalidate();app.workspace.activeLeaf.view.refresh()");
      historyOpen.push(await timeAction(tab("history") + ".click()"));
      sorted.push(await timeAction(dom(".finance-history-sort") + ".click()"));
      nextPage.push(await timeAction(byText(".finance-history-pages button", "Следующие 50") + ".click()"));
      assert.equal(await ev("document.querySelectorAll('.finance-history-entry').length"), 50);
    }
    console.log({ postings: 73000, samples: 30, firstOpenMs: Math.round(first), rebuiltMs: stats(refresh), cachedMs: stats(repeat),
      historyOpenMs: stats(historyOpen), historySortMs: stats(sorted), historyNextMs: stats(nextPage),
      freedSnapshots: await ev("window.financeQaFreed"), sampledOverviewPeakJsHeapMiB: Math.round(peakJsHeapBytes / 1048576) });
    return;
  }
  if (investmentOnly) {
    await resize(375, 780, true);
    await verifyInvestment(ev, wait, capture, pressKey);
    return;
  }
  const summary = await ev("document.querySelector('.finance-dashboard').innerText");
  assert.match(summary, /Расход/);
  const hover = async (expression, expectTooltip = false) => {
    const [x, y] = await ev(`(() => {
      const el = ${expression};
      el.scrollIntoView({ block: "nearest" });
      const rect = el.getBoundingClientRect();
      return [Math.floor(rect.x + rect.width / 2), Math.floor(rect.y + rect.height / 2)];
    })()`);
    await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 }, session);
    await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, session);
    const tooltipText = () => ev("Array.from(document.querySelectorAll('.tooltip'), tip => tip.textContent).join(' ')");
    if (expectTooltip) return until(tooltipText, "tooltip for the focused icon");
    await delay(1200);
    return tooltipText();
  };
  for (const selector of [".finance-home-capital", ".finance-home-spent", ".finance-home-income"])
    assert.doesNotMatch(await hover(dom(selector)), /Обзор|Капитал|Доходы и расходы/);
  await showTab(ev, wait, "categories");
  assert.doesNotMatch(await hover(directoryControl(directoryRow("Expenses:Home:Groceries"), ".finance-directory-summary")),
    /Категории/, "Подсказка всей вкладки не появляется над содержимым строки");
  await showTab(ev, wait, "accounts");
  assert.match(await hover(directoryControl(directoryRow("Assets:Bank:Card"), ".finance-directory-history"), true), /История.*Карта/);
  await showTab(ev, wait, "home");
  const currency = dom(".finance-display-currency summary");
  const total = "document.querySelector('.finance-home-total')";
  const recent = "document.querySelectorAll('.finance-home-expense')";
  const readJournal = "app.vault.adapter.read('personal-tools/finance/journal.beancount.md')";
  const before = await ev(readJournal);
  assert.match(await ev(currency + ".textContent"), /USD/);
  assert.match(await ev(total + ".textContent"), /8(?:[,.]00)?\s*(?:USD|\$)/);
  const chooseMonth = month => ev(`(() => {
    const period = document.querySelector('.finance-home-range');
    period.click();
    const picker = document.querySelector('.finance-home-month select');
    picker.value = ${JSON.stringify(month)};
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('[data-range-control="apply-month"]').click();
  })()`);
  const currentMonth = dayOffset(0).slice(0, 7);
  assert.equal(await ev(recent + ".length"), 0, "Текущий месяц не показывает исторические операции");
  await chooseMonth("2024-02");
  assert.equal(await ev(recent + ".length"), 2);
  await chooseMonth(currentMonth);
  await chooseCurrency(ev, wait, "RUB");
  await wait(total + ".textContent.includes('457,4')");
  const priceFile = "app.vault.getAbstractFileByPath('personal-tools/finance/prices.beancount.md')";
  const priorPrices = await ev("app.vault.read(" + priceFile + ")");
  const journalFile = "app.vault.getAbstractFileByPath('personal-tools/finance/journal.beancount.md')";
  const purchase = dayOffset(0) + ' * "Покупка за 300 USD"\n  Assets:Cash  -10500 TRY @@ 300 USD\n  Expenses:Food  300 USD\n';
  await ev("app.vault.modify(" + journalFile + ", " + JSON.stringify(before + "\n" + purchase) + ")");
  const expensesMetric = "document.querySelector('.finance-home-spent')";
  await wait(expensesMetric + "?.textContent.replaceAll(/\\s/g,'').includes('24623,09RUB')");
  const sourceMonth = lastMonth.toLocaleString("ru", { month: "long", timeZone: "UTC" }) + " " + lastMonth.getUTCFullYear();
  assert.equal(await ev(expensesMetric + ".querySelector('.finance-home-rate-note').textContent"), "По среднему курсу за " + sourceMonth);
  assert.doesNotMatch(await ev(expensesMetric + ".textContent"), /Частично|Нет курса/);
  await ev("app.vault.modify(" + journalFile + ", " + JSON.stringify(before) + ")");
  await wait(recent + ".length===0");
  await chooseMonth("2024-02");
  await wait(recent + ".length===2");
  await verifyRates(ev, wait, capture, pressKey, priceFile, priorPrices);
  const dailyOnly = "2020-01-01 price USD 35 TRY\n";
  await ev("app.vault.modify(" + priceFile + ", " + JSON.stringify(dailyOnly) + ")");
  await wait(total + "?.textContent.includes('—') && document.querySelector('.finance-home-summary').innerText.includes('Нет курса TRY → RUB')");
  await ev(dom(".finance-home-rates-link") + ".click()");
  await wait(dom(".finance-rates"));
  await ev(dom("button.finance-rates-settings") + ".click()");
  await ev(byText(".finance-rates-modal button", "Открыть файл курсов") + ".click()");
  await wait("app.workspace.activeLeaf?.view?.file?.path === 'personal-tools/finance/prices.beancount.md' || app.workspace.activeLeaf?.view?.session?.editor?.state.doc.toString().includes('price USD 35 TRY')");
  await ev("app.workspace.activeLeaf.detach()");
  await ev(open);
  await showTab(ev, wait, "home");
  await ev("app.vault.modify(" + priceFile + ", " + JSON.stringify(dayOffset(0) + " price TRY 2 RUB\n" + priorPrices) + ")");
  await wait(total + "?.textContent.includes('560')");
  await ev("app.vault.modify(" + priceFile + ", " + JSON.stringify(priorPrices) + ")");
  await wait(total + "?.textContent.includes('457,4')");
  await chooseCurrency(ev, wait, "TRY");
  await wait(total + ".textContent.includes('280')");
  assert.equal(await ev(readJournal), before);
  await chooseMonth(currentMonth);
  await verifyCurrentPeriods(ev, wait, before, open, pressKey, setZone);
  assert.equal(await ev("document.querySelector('.finance-monthly-report, .finance-monthly-metrics') === null"), true);
  assert.doesNotMatch(summary, /План на месяц|Месячный отчёт/);
  assert.equal(await ev("'personal-tools:plan-month' in app.commands.commands"), false);

  const archiveFocus = await verifyDirectory(ev, wait, async () => {
    await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, session);
    await call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, session);
  });
  const accountRow = directoryRow("Assets:Cash");
  await showTab(ev, wait, "accounts");
  await wait(accountRow);
  await ev(accountRow + ".querySelector('.finance-directory-history').click()");
  const chips = dom(".finance-history-selection");
  await wait(chips + "?.textContent.includes('Cash')");
  const search = dom(".finance-history-search");
  await ev(search + ".value='Кафе';" + search + ".dispatchEvent(new Event('input',{bubbles:true}))");
  await filterPanel(ev, wait, "Категория");
  await ev(dom('.finance-picker-option[data-account="Expenses:Food"]') + ".click()");
  const applyDates = async (from, through) => {
    await filterPanel(ev, wait, "Период");
    await ev(`(() => {const form = document.querySelector('.finance-history-fields');
      const [start,end] = form.querySelectorAll('[type=date]');
      start.value=${JSON.stringify(from)};end.value=${JSON.stringify(through)};
      start.dispatchEvent(new Event('input', {bubbles:true})); form.requestSubmit();})()`);
  };
  await applyDates("2024-03-01", "2024-03-31");
  await wait(dom(".finance-journal") + "?.innerText.includes('Подходящих операций нет.')");
  await applyDates("2024-02-01", "2024-02-29");
  const entries = "document.querySelectorAll('.finance-history-entry')";
  await wait(entries + ".length === 2");
  const expectedFilters = await ev(chips + ".textContent");
  assert.match(expectedFilters, /2024-02-29/);
  const dayHeading = dom(".finance-history-day time[datetime]");
  assert.equal(await ev(dayHeading + ".dateTime"), "2024-02-01");
  assert.equal(await ev("document.querySelectorAll('.finance-history-day').length"), 1);
  await ev(dom(".finance-history-entry-toggle") + ".click()");
  await ev(byText(".finance-history-detail button", "Исходная запись") + ".click()");
  await wait("(()=>{const e=app.workspace.activeLeaf?.view?.session?.editor?.state;return e && e.doc.lineAt(e.selection.main.head).number===10})()");
  await ev(open);
  await wait(search + "?.value === 'Кафе'");
  assert.equal(await ev(entries + ".length"), 2);
  assert.equal(await ev(chips + ".textContent"), expectedFilters);
  await ev("(()=>{const field=document.querySelector('.finance-history-search');field.value='Ещё не применено';field.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await ev("app.vault.append(app.vault.getAbstractFileByPath('personal-tools/finance/prices.beancount.md'),'; внешнее изменение\\n')");
  await wait(`app.workspace.getLeavesOfType('personal-tools-dashboard').some(({view}) =>
    view.containerEl.querySelector('.finance-history-search')?.value === 'Ещё не применено' &&
    view.loaded?.files['personal-tools/finance/prices.beancount.md'].includes('внешнее изменение'))`);
  await ev(search + ".value='';" + search + ".dispatchEvent(new Event('input',{bubbles:true}))");
  const chip = dom(".finance-history-chip");
  const chipCount = await ev("document.querySelectorAll('.finance-history-chip').length");
  for (let index = 0; index < chipCount; index++) await ev(chip + ".click()");
  await wait(chip + " === null");
  await verifyMixedHistory({ ev, wait, capture, resize, pressKey, readJournal, journalFile, before });
  await call("Emulation.clearDeviceMetricsOverride", {}, session);
  await call("Emulation.setTouchEmulationEnabled", { enabled: false }, session);
  await ev(frame);
  await showTab(ev, wait, "home");
  await verifyOperations(ev, wait, pressKey);
  await verifyEditorWrites(ev, wait, clickAt);
  if (screenshots) await resize(860, 790);
  const journalBeforeScreenshots = await verifyThemes(ev, wait, capture, resize, open);
  await resize(375, 780, true);
  const sectionToggle = dom(".finance-section-toggle");
  const chooseNarrowSection = async screen => {
    await wait(sectionToggle + "?.getClientRects().length");
    const item = dom(`.finance-section-menu [data-section="${screen}"]`);
    await ev(sectionToggle + ".click()");
    await wait(item + "?.getClientRects().length");
    await ev(item + ".click()");
    await wait(dom(`.finance-tab-panel[data-tab="${screen}"]`));
  };
  for (const screen of ["accounts", "categories"]) {
    await chooseNarrowSection(screen);
    await wait("document.querySelector('.finance-dashboard').clientWidth >= 300 && document.querySelector('.finance-dashboard').clientWidth <= 375");
    const [width, scroll] = await ev("(()=>{const el=document.querySelector('.finance-dashboard');return [el.clientWidth,el.scrollWidth]})()");
    assert.ok(scroll <= width + 1, "Горизонтальная прокрутка вкладки " + screen);
    const lines = await ev(`(() => {
      const text = ${sectionToggle}.firstElementChild;
      const range = document.createRange();
      range.selectNodeContents(text);
      return new Set(Array.from(range.getClientRects(), rect => rect.top)).size;
    })()`);
    assert.equal(lines, 1, "Название активного раздела умещается в одну строку");
    const toggle = dom(".finance-directory-menu-toggle:not([hidden])");
    const openMenu = dom(".finance-directory-menu:not([hidden])");
    assert.equal(await ev(`getComputedStyle(${dom('.finance-directory-history')}).display`), "none");
    assert.ok(await ev(`${toggle}.getBoundingClientRect().height >= 44`));
    await ev(toggle + ".click()");
    await wait(openMenu + "?.contains(document.activeElement)");
    await pressKey("Escape", "Escape", 27);
    await wait(openMenu + " === null && document.activeElement === " + toggle);
    await ev(toggle + ".click()");
    await ev(`document.querySelector('.finance-directory-group h3').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))`);
    await wait(openMenu + " === null");
    await capture(screen + "-tree-narrow");
  }
  await ev(dom(".finance-directory-create") + ".click()");
  const narrowForm = dom(".finance-form-modal");
  await wait(narrowForm);
  assert.equal(await ev(narrowForm + ".scrollWidth <= " + narrowForm + ".clientWidth + 1"), true);
  await capture("new-category-narrow");
  await ev(byText(".finance-data-form button", "Отмена") + ".click()");
  await chooseNarrowSection("rates");
  await ev(dom(".finance-monthly") + ".open=true");
  const quoteToggle = dom('[data-rates-focus="quote-TRY"]');
  const rateTable = dom(".finance-rates-table");
  for (const width of [375, 320]) {
    await resize(width, 780, true);
    await wait(`innerWidth === ${width}`);
    assert.equal(await ev(rateTable + ".scrollWidth <= " + rateTable + ".clientWidth + 1"), true);
    assert.equal(await ev(`Array.from(document.querySelectorAll('.finance-rate-value')).every(x => x.scrollWidth <= x.clientWidth+1)`), true);
    assert.ok(await ev(`${quoteToggle}.getBoundingClientRect().width >= 44 && ${quoteToggle}.getBoundingClientRect().height >= 44`));
  }
  await resize(375, 780, true);
  await capture("rates-narrow");
  await ev(dom("button.finance-rates-settings") + ".click()");
  assert.equal(await ev(`(() => {
    const modal = document.querySelector('.finance-rates-modal');
    const box = modal.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && modal.scrollWidth <= modal.clientWidth + 1;
  })()`), true);
  await pressKey("Escape", "Escape", 27);
  console.log("Справочники: мобильное меню, Escape и клик снаружи. Курсы: месячный режим, раскрытие и компактные колонки при 375/320 px.");
  assert.equal(archiveFocus, null, "Фокус после архивации родительской категории");
  if (journalBeforeScreenshots !== undefined) {
    // Screenshot-only balances must not change the investment scenario's starting book.
    const journalText = JSON.stringify(journalBeforeScreenshots);
    await ev(`app.vault.modify(${journalFile}, ${journalText})`);
    await wait(`app.workspace.activeLeaf?.view?.loaded?.files['personal-tools/finance/journal.beancount.md'] === ${journalText}`);
  }
  await verifyInvestment(ev, wait, capture, pressKey);
  console.log("280 TRY, 8,00 USD, 2 совпадения в феврале по счёту, категории и поиску, исходник на строке 10, фильтры сохранились.");
}

try {
  await seed();
  child = spawn(binary, ["--user-data-dir=" + profile, "--remote-debugging-pipe", "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding", "--disable-background-networking", "--disable-component-update", "--host-resolver-rules=MAP * ~NOTFOUND"],
  { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  await new Promise((yes, no) => { child.once("spawn", yes); child.once("error", no); });
  await verify(connection());
} finally {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const done = new Promise(resolve => child.once("exit", resolve));
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    await done;
    clearTimeout(timer);
  }
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
