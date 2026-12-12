import assert from "node:assert/strict";

export async function verifyOverviewRange({ ev, wait, dom, byText, showTab, chooseCurrency, dayOffset, pressKey, setZone, write, journal }) {
  const trigger = dom(".finance-home-range");
  const panel = dom(".finance-range-panel");
  const field = name => dom(`.finance-range-panel input[name="${name}"]`);
  const edit = (name, date) => ev(`{const input=${field(name)};input.value=${JSON.stringify(date)};input.dispatchEvent(new Event('input',{bubbles:true}))}`);
  const draft = () => ev(`[${field("from")}.value,${field("through")}.value]`);
  const click = el => ev(el + ".click()");
  const open = async () => {
    await click(trigger);
    await click(dom(".finance-overview-period summary"));
  };
  const apply = () => ev(panel + ".requestSubmit()");
  const focusIs = el => ev(`document.activeElement === ${el}`);
  const total = kind => ev(dom(`.finance-home-${kind} .finance-home-total`) + ".textContent").then(text => text.replace(/\s/g, ""));
  const recent = () => ev("Array.from(document.querySelectorAll('.finance-home-expense-title'), e=>e.textContent)");
  const status = () => ev(dom(".finance-range-panel [role=status]") + ".textContent");

  // Start with tomorrow's single-day selection, not the global preset.
  const initial = await ev(trigger + ".textContent");
  await open();
  await edit("through", "");
  await apply();
  assert.ok(await status());
  assert.equal(await ev(trigger + ".textContent"), initial);
  await edit("through", "2024-02-01");
  await edit("from", "2024-02-03");
  await apply();
  assert.match(await status(), /раньше/);
  assert.deepEqual(await draft(), ["2024-02-03", "2024-02-01"]);
  await ev(field("through") + ".focus()");
  assert.ok(await focusIs(field("through")), "Поле конечной даты доступно с клавиатуры");
  await pressKey("Escape", "Escape", 27);
  assert.ok(await focusIs(trigger), await ev(`JSON.stringify({ focus:document.activeElement?.outerHTML.slice(0,180), expanded:${trigger}.getAttribute('aria-expanded') })`));
  assert.equal(await ev(trigger + ".textContent"), initial);
  await open();
  assert.deepEqual(await draft(), [dayOffset(1), dayOffset(1)]);
  await edit("through", "2099-01-31");
  await ev(field("from") + ".focus()");
  await pressKey("Tab", "Tab", 9, 8);
  assert.ok(await focusIs(dom(".finance-overview-period summary")));
  await ev(trigger + ".focus()");
  await pressKey("Escape", "Escape", 27);
  assert.equal(await ev(dom(".finance-overview-period") + ".hidden"), true, "Escape on the trigger must discard the draft");
  assert.ok(await focusIs(trigger));
  assert.ok(await ev(`${trigger}.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`));
  await open();
  assert.deepEqual(await draft(), [dayOffset(1), dayOffset(1)]);
  await click(dom('[data-range-control="cancel"]'));
  assert.ok(await focusIs(trigger));
  assert.equal(await total("spent"), "−70TRY");
  const popup = dom(".finance-overview-period");
  const cancel = dom('[data-range-control="cancel"]');
  await open();
  await edit("through", "2099-01-31");
  await ev(cancel + ".focus()");
  await pressKey("Tab", "Tab", 9);
  assert.ok(await focusIs(dom(".finance-home-history-link")), "Tab должен уйти за пределы выбора без возврата фокуса");
  assert.equal(await ev(popup + ".hidden"), true, "Tab закрывает попап после выхода из anchor");
  await open();
  assert.deepEqual(await draft(), [dayOffset(1), dayOffset(1)], "Tab отменяет незавершённые даты");
  await ev(trigger + ".focus()");
  await pressKey("Tab", "Tab", 9, 8);
  assert.ok(await focusIs(dom(".finance-display-currency summary")));
  assert.equal(await ev(popup + ".hidden"), true, "Shift+Tab закрывает попап при выходе назад");
  await open();
  await edit("through", "2099-01-31");
  await ev(`${dom('.finance-home-history-link')}.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  assert.equal(await ev(popup + ".hidden"), true, "Нажатие снаружи отменяет редактирование периода");
  await open();
  assert.deepEqual(await draft(), [dayOffset(1), dayOffset(1)]);
  await click(cancel);

  // Empty historical month, with no corresponding month navigation option.
  await open();
  await edit("from", "2024-03-01");
  await edit("through", "2024-03-31");
  await apply();
  assert.equal(await total("spent"), "0TRY");
  assert.deepEqual(await recent(), []);
  for (const [label, first, last] of [["Сегодня", 0, 0], ["Вчера", -1, -1],
    ["Последние 2 дня", -1, 0], ["Последние 7 дней", -6, 0]]) {
    await click(trigger);
    await click(byText(".finance-overview-period button", label));
    assert.ok(await focusIs(trigger));
    assert.equal(await ev(trigger + ".getAttribute('aria-expanded')"), "false");
    await open();
    assert.deepEqual(await draft(), [dayOffset(first), dayOffset(last)]);
    await click(dom('[data-range-control="cancel"]'));
  }

  const fixture = journal + `
2024-02-02 * "Возврат в кассу"
  Assets:Cash  10 TRY
  Expenses:Food  -10 TRY

2024-02-02 * "Перевод с комиссией"
  Assets:Cash  -105 TRY
  Assets:Bank  100 TRY
  Expenses:Food  5 TRY

2024-02-02 * "Оплата труда"
  Assets:Cash  350 TRY
  Income:Work:Salary  -350 TRY

2024-02-02 * "Перевод без комиссии"
  Assets:Bank  -1 TRY
  Assets:Cash  1 TRY

2024-02-03 * "За пределами периода"
  Assets:Cash  -20 TRY
  Expenses:Food  20 TRY

2024-03-15 * "Возврат больше расходов"
  Assets:Cash  10.10 TRY
  Expenses:Food  -10.10 TRY

2024-03-15 * "Сторно дохода"
  Assets:Cash  -7.25 TRY
  Income:Work:Salary  7.25 TRY
`;
  await open();
  await edit("from", "2024-02-01");
  await edit("through", "");
  await ev(`${field("through")}.focus();window.financeQaFields=[${field("from")},${field("through")}];window.financeQaCapital=${dom(".finance-home-capital")}.textContent`);
  await pressKey("1", "Digit1", 49, 0, { text: "1" });
  assert.ok(await ev(`${field("through")}.value === '' && ${field("through")}.validity.badInput`));
  await write(fixture);
  await wait(`${dom(".finance-home-capital")}.textContent !== window.financeQaCapital`);
  assert.ok(await ev(`${field("from")} === financeQaFields[0] && ${field("through")} === financeQaFields[1]`), "refresh replaced native date inputs");
  assert.ok(await ev(`${field("through")}.validity.badInput`));
  assert.ok(await focusIs(field("through")));
  const view = "app.workspace.getLeavesOfType('personal-tools-dashboard')[0].view";
  for (const [fault, focusSource] of [["snapshot", false], ["snapshot", true], ["catalog", false], ["noAccounts", false]]) {
    await ev(`(async()=>{const v=${view}, target=${fault === "snapshot" ? "v.plugin" : "v.loaded.book"};
      const key=${JSON.stringify(fault === "snapshot" ? "snapshot" : "catalog")}, original=target[key];
      target[key]=${fault === "noAccounts" ? "()=>({...original.call(target),accounts:[]})" : "()=>{throw Error('QA temporary failure')}"};
      try {await v.refresh()} finally {target[key]=original}
    })()`);
    assert.ok(await ev(`${view}.contentEl.textContent.includes('${fault === "noAccounts" ? "В книге пока нет счетов" : "QA temporary failure"}')`));
    assert.equal(await ev(dom(".finance-home-summary") + "===null"), true);
    // A different focused control must not be overridden by recovery.
    if (fault === "catalog") await ev(dom('[data-tab="home"][role="tab"]') + ".focus()");
    if (focusSource) await ev(dom('.finance-source-links button') + ".focus()");
    if (fault === "snapshot") {
      const retry = byText('.finance-dashboard button', 'Повторить');
      assert.ok(await ev('Boolean(' + retry + ')'), 'read error must offer retry');
      await click(retry);
      await wait(`${field("through")} !== null`);
    } else await ev(view + ".refresh()");
    assert.ok(await ev(`${field("through")}===financeQaFields[1] && ${field("through")}.validity.badInput`), `${fault} recovery replaced partial input`);
    if (focusSource) assert.ok(!await focusIs(field("through")), "recovery stole focus after source selection");
    else assert.ok(await focusIs(fault === "catalog" ? dom('[data-tab="home"][role="tab"]') : field("through")));
    await ev(field("through") + ".focus()");
  }
  await showTab(ev, wait, "history");
  await showTab(ev, wait, "home");
  assert.ok(await ev(`${field("through")}.validity.badInput`), "tab switch lost the partial date");
  await ev(field("through") + ".focus()");
  await edit("through", "2024-02-02");
  assert.ok(await focusIs(field("through")));
  assert.deepEqual(await draft(), ["2024-02-01", "2024-02-02"]);
  await chooseCurrency(ev, wait, "USD");
  assert.deepEqual(await draft(), ["2024-02-01", "2024-02-02"]);
  await showTab(ev, wait, "history");
  await showTab(ev, wait, "home");
  assert.deepEqual(await draft(), ["2024-02-01", "2024-02-02"]);
  await apply();
  assert.equal(await total("income"), "≈+10USD");
  await chooseCurrency(ev, wait, "TRY");
  assert.equal(await total("spent"), "−65TRY");
  assert.equal(await total("income"), "+350TRY");
  assert.equal(await total("net"), "+285TRY", "Возврат и комиссия входят в разницу по чистым итогам");
  const names = await recent();
  assert.equal(names.length, 5);
  for (const title of ["Возврат в кассу", "Перевод с комиссией", "Оплата труда", "Перевод без комиссии"]) assert.ok(names.includes(title));
  await click(dom(".finance-home-history-link"));
  const history = await ev("Array.from(document.querySelectorAll('.finance-history-title'),e=>e.textContent)");
  assert.deepEqual(history.slice(0,5), names);
  assert.equal(history.length, 6);
  assert.deepEqual(await ev("[...document.querySelectorAll('.finance-history-summary strong')].map(s=>s.textContent.replace(/\\s/g,''))"),
    ["−65TRY", "+350TRY"], "История показывает те же чистые суммы за перенесённый диапазон");
  assert.equal(await ev("document.querySelectorAll('.finance-history-chip').length"), 1);
  assert.match(await ev(dom(".finance-history-chip") + ".textContent"), /2024-02-01.*2024-02-02/);
  await showTab(ev, wait, "home");
  // A click while a snapshot is being refreshed must not disappear silently.
  await ev(view + ".plugin.invalidate()");
  await click(dom(".finance-home-history-link"));
  await wait("document.querySelector('.finance-journal') !== null");
  assert.match(await ev(dom(".finance-history-chip") + ".textContent"), /2024-02-01.*2024-02-02/);
  await showTab(ev, wait, "home");

  // Changing a shared preset in a second leaf must not replace this leaf's custom dates.
  const label = await ev(trigger + ".textContent");
  await ev(`(async()=>{window.financeQaPeer=app.workspace.getLeaf('split');await financeQaPeer.setViewState({type:'personal-tools-dashboard'})})()`);
  const peer = "financeQaPeer.view.contentEl";
  const peerPeriod = name => `${peer}.querySelector('[data-period="${name}"]')`;
  await wait(peerPeriod("month") + "?.getAttribute('aria-pressed') === 'true'");
  const peerRange = `${peer}.querySelector('.finance-home-range')`;
  const peerSelect = `${peer}.querySelector('.finance-home-month select')`;
  const peerPrevious = `${peer}.querySelector('button[aria-label="Предыдущий месяц"]')`;
  await click(peerRange);
  await click(peerPeriod("week"));
  assert.equal(await ev(peerPeriod("week") + ".getAttribute('aria-pressed')"), "true");
  await open();
  await edit("through", "2099-01-31");
  const peerLabel = await ev(peerRange + ".textContent");
  await click(peerRange);
  const initialMonth = await ev(peerSelect + ".value");
  await click(peerPrevious);
  const pendingMonth = await ev(peerSelect + ".value");
  assert.notEqual(pendingMonth, initialMonth);
  assert.equal(await ev(`${view}.plugin.displayPeriod`), "week", "Стрелка месяца не меняет общий пресет до подтверждения");
  assert.equal(await ev(peerRange + ".textContent"), peerLabel, "Стрелка не меняет диапазон обзора");
  await ev(peerSelect + ".focus()");
  await pressKey("Escape", "Escape", 27);
  assert.ok(await focusIs(peerRange));
  assert.deepEqual(await draft(), ["2024-02-01", "2099-01-31"], "Escape в соседней панели не сбрасывает наш черновик");
  await click(peerRange);
  assert.equal(await ev(peerSelect + ".value"), initialMonth, "Escape отменяет черновик месяца");
  await click(peerPrevious);
  await click(`${peer}.querySelector('[data-range-control=cancel]')`);
  assert.equal(await ev(peerRange + ".textContent"), peerLabel);
  assert.equal(await ev(peerRange + ".getAttribute('aria-expanded')"), "false");
  await click(peerRange);
  await click(peerPrevious);
  const applyMonth = `${peer}.querySelector('[data-range-control=apply-month]')`;
  await ev(`(async()=>{const v=financeQaPeer.view, original=v.plugin.snapshot;
    v.plugin.snapshot=async()=>{throw Error('QA month draft')};
    try {await v.refresh()} finally {v.plugin.snapshot=original}
    await v.refresh();
  })()`);
  assert.equal(await ev(peerSelect + ".value"), pendingMonth, "Черновик месяца восстановлен после ошибки чтения");
  await ev(`{const p=${view}.plugin, original=p.setDisplayPeriod;
    p.setDisplayPeriod=()=>{throw Error('QA period preference')};
    try {${applyMonth}.click()} finally {p.setDisplayPeriod=original}
  }`);
  assert.equal(await ev(peerSelect + ".value"), pendingMonth, "Ошибка применения не сбрасывает черновик месяца");
  assert.equal(await ev(peerRange + ".textContent"), peerLabel);
  await click(applyMonth);
  assert.equal(await ev(`${view}.plugin.displayPeriod`), "month");
  assert.equal(await ev(peerRange + ".getAttribute('aria-expanded')"), "false");
  assert.notEqual(await ev(peerRange + ".textContent"), peerLabel);
  assert.equal(await ev(trigger + ".textContent"), label, "Подтверждение месяца не заменяет произвольный период другой панели");
  assert.deepEqual(await draft(), ["2024-02-01", "2099-01-31"]);
  assert.equal(await ev(popup + ".hidden"), false);
  await click(cancel);
  await click(peerRange);
  await click(peerPeriod("week"));
  // Same instant: the fixture's future purchase is tomorrow in Honolulu, today in UTC.
  await ev(`window.financeQaSetTimeout=setTimeout;window.financeQaDelays=[];
    window.financeQaTimers=new Map();window.financeQaClearTimeout=clearTimeout;
    window.setTimeout=(fn,ms,...args)=>{const id=financeQaSetTimeout(fn,ms,...args);financeQaDelays.push(ms);if(ms>=3600000)financeQaTimers.set(id,ms);return id};
    window.clearTimeout=id=>{financeQaTimers.delete(id);financeQaClearTimeout(id)};
    window.financeQaClockOffset=0;
    window.financeQaDate=Date;window.Date=class extends Date {
    static now(){return financeQaDate.parse('${dayOffset(1)}T03:00:00Z')+financeQaClockOffset}
    constructor(...args){super(...(args.length?args:[Date.now()]))}
  }`);
  try {
    await setZone("Pacific/Honolulu");
    await ev("window.dispatchEvent(new Event('focus'))");
    const picker = `${peer}.querySelector('.finance-home-range')`;
    await click(picker);
    const headings = "Array.from(document.querySelectorAll('.finance-home-summary > .finance-muted'), el=>el.textContent)";
    const old = await ev(headings);
    assert.equal(old.length, 2);
    await ev(`window.financeQaFinance=financeQaPeer.view.plugin;window.financeQaRateChecks=0;
      window.financeQaRefreshRates=financeQaFinance.rates.refreshRates;
      financeQaFinance.rates.refreshRates=async()=>{financeQaRateChecks++;return false}`);
    await setZone("UTC");
    await click(`${peer}.querySelector('[data-range-control=today]')`);
    const tomorrow = await ev(`'Оценка на '+new Intl.DateTimeFormat('ru',{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date('${dayOffset(1)}'))`);
    assert.deepEqual(await ev(headings), [tomorrow, tomorrow], "both capital dates must follow the quick preset across time zones");
    assert.notEqual(old[0], tomorrow);
    await click(picker);
    await click(picker);
    assert.equal(await ev("financeQaRateChecks"), 1, "one rate freshness check for a new day across both leaves");
    assert.ok(await ev("financeQaDelays.includes(21*3600000)"), "UTC midnight timer must be rescheduled");
    for (const hours of [3, -1, 0]) {
      await ev(`financeQaClockOffset=${hours}*3600000;window.dispatchEvent(new Event('focus'))`);
      assert.deepEqual(await ev("[...financeQaTimers.values()]"), [(21-hours)*3600000], "one midnight timer follows clock corrections");
    }
    assert.equal(await ev("financeQaRateChecks"), 1);
    assert.equal(await ev(`${peer}.querySelector('.finance-home-spent .finance-home-total').textContent.replace(/\\s/g,'')`), "−70TRY");
    await setZone("Pacific/Kiritimati");
    await ev("window.dispatchEvent(new Event('focus'))");
    await setZone("Pacific/Honolulu"); // same instant of next midnight, different calendar day
    await ev("window.dispatchEvent(new Event('focus'))");
    assert.deepEqual(await ev(headings), old);
    await click(picker);
    await click(peerPeriod("week"));
    await setZone("UTC");
    // No intervening focus, picker or parent click: History itself observes rollover.
    await click(`${peer}.querySelector('.finance-home-history-link')`);
    assert.ok((await ev(`${peer}.querySelector('.finance-history-chip').textContent`)).includes(dayOffset(1)), "history used yesterday's preset end");
    assert.ok((await ev(`${peer}.textContent`)).includes("Будущая покупка"));
    // Move the second leaf into a real Obsidian window, not just a split in the same document.
    await ev("app.workspace.moveLeafToPopout(financeQaPeer);void 0");
    await wait(`${peer}.ownerDocument !== document && ${peer}.isConnected`);
    await click(`${peer}.querySelector('[role=tab][data-tab=home]')`);
    await setZone("Pacific/Honolulu");
    await click(`${peer}.querySelector('.finance-home-history-link')`);
    assert.ok((await ev(`${peer}.querySelector('.finance-history-chip').textContent`)).includes(dayOffset(0)));
    assert.ok(!(await ev(`${peer}.textContent`)).includes("Будущая покупка"));
    await click(`${peer}.querySelector('[role=tab][data-tab=home]')`);
    await click(picker);
    await ev(`(async()=>{const v=financeQaPeer.view, original=v.plugin.snapshot;
      v.plugin.snapshot=async()=>{throw Error('QA closing window')};
      try {await v.refresh()} finally {v.plugin.snapshot=original}
    })()`);
    assert.ok(await ev(`${peer}.textContent.includes('QA closing window')`));
    await ev("window.financeQaClosingView=financeQaPeer.view;financeQaPeer.detach()");
    await wait("!financeQaClosingView.rangeEditor && !financeQaClosingView.overviewSelection.draft");
    await ev("delete window.financeQaClosingView;delete window.financeQaPeer");
  } finally {
    await ev("if(window.financeQaFinance) financeQaFinance.rates.refreshRates=financeQaRefreshRates");
    await ev("window.Date=financeQaDate;window.setTimeout=financeQaSetTimeout;window.clearTimeout=financeQaClearTimeout");
    await setZone("");
    await ev("window.dispatchEvent(new Event('focus'))");
  }

  assert.equal(await ev(trigger + ".textContent"), label);
  assert.equal(await total("spent"), "−65TRY");
  await open();
  await edit("from", "2024-03-15");
  await edit("through", "2024-03-15");
  await apply();
  assert.equal(await total("spent"), "+10,1TRY");
  assert.equal(await total("income"), "−7,25TRY");
  assert.equal(await total("net"), "+2,85TRY");
  await chooseCurrency(ev, wait, "RUB");
  assert.equal(await total("net"), "—RUB");
  assert.match(await ev(dom(".finance-home-spent") + ".textContent"), /Нет курса TRY → RUB/);
  await chooseCurrency(ev, wait, "TRY");
  const currencyPicker = dom(".finance-display-currency summary");
  await click(currencyPicker);
  const currencyOption = unit => dom(`.finance-currency-option[data-currency="${unit}"]`);
  assert.deepEqual(await ev(`[...document.querySelectorAll('.finance-currency-option[aria-pressed=true]')].map(b=>b.dataset.currency)`), ["TRY"]);
  const markVisible = unit => ev(`(() => { const mark=${currencyOption(unit)}.querySelector('.finance-currency-mark');
    return !!mark && getComputedStyle(mark).visibility === 'visible' && mark.getBoundingClientRect().width > 0; })()`);
  assert.equal(await markVisible("TRY"), true, "Текущая валюта отмечена видимой галочкой");
  assert.equal(await markVisible("USD"), false);
  assert.equal(await ev(`getComputedStyle(${currencyOption("TRY")}).backgroundColor`), "rgba(0, 0, 0, 0)", "Постоянная заливка не возвращается");
  await click(currencyPicker);
  await click(trigger);
  await click(dom('[data-period="week"]'));
  assert.equal(await ev(dom('[data-period="week"]') + ".getAttribute('aria-pressed')"), "true");
  await write(journal);
  console.log("Произвольный период: границы, валюты, возврат и комиссия, пять последних и полная история, черновик, фокус и две панели.");
}
