import assert from "node:assert/strict";

export async function verifyModules(ev, wait, today, locale, movePointer) {
  const finance = `app.commands.commands['personal-tools:open']`;
  const habits = `app.commands.commands['personal-tools:habits-open']`;
  const state = (f, h) => `Boolean(${finance}) === ${f} && Boolean(${habits}) === ${h}`;
  const activeFile = `app.workspace.activeLeaf?.view?.file`;
  const journal = `app.vault.adapter.read("personal-tools/finance/journal.beancount.md")`;
  await wait(state(true, true));
  await wait(`document.querySelector('.workspace-ribbon [aria-label="Personal Tools"] svg path')`);
  assert.equal(await ev(`app.vault.adapter.exists('personal-tools/habits')`), false);
  assert.match(await ev(`${finance}.name`), locale === "ru" ? /финансы/i : /finance/i);
  assert.match(await ev(`${habits}.name`), locale === "ru" ? /привыч/i : /habit/i);
  const home = "personal-tools/Home.md";
  const ribbon = `document.querySelector('.workspace-ribbon [aria-label="Personal Tools"]')`;
  assert.equal(await ev(`${ribbon}.querySelectorAll('svg .pt-monogram').length`), 2);
  assert.equal(await ev(`${ribbon}.querySelector('svg').getAttribute('viewBox')`), '0 0 100 100');
  const fills = `[...${ribbon}.querySelectorAll('.pt-monogram')].map(path => getComputedStyle(path).fill)`;
  const [x, y] = await ev(`(() => {
    const r = ${ribbon}.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  })()`);
  await movePointer(1, 1);
  const rest = await ev(fills);
  assert.equal(rest[0], rest[1]);
  await movePointer(x, y);
  await wait(`${ribbon}.matches(':hover')`);
  const hover = await ev(fills);
  assert.notEqual(hover[0], hover[1]);
  await movePointer(1, 1);
  await wait(`!${ribbon}.matches(':hover')`);
  assert.deepEqual(await ev(fills), rest);
  const openHome = async () => {
    await ev(`${ribbon}.click()`);
    await wait(`${activeFile}?.path === '${home}'`);
  };
  const buttons = `[...document.querySelectorAll('.workspace-leaf.mod-active .pt-navigation button')].filter(b => b.getClientRects().length)`;
  assert.equal(await ev(`app.vault.adapter.exists('${home}')`), false);
  assert.equal(await ev(`Boolean(app.commands.commands['personal-tools:home'])`), true, 'home command');
  await openHome();
  await wait(`${buttons}.length === 2 && ${buttons}.every(b => b.offsetHeight >= 44)`);
  await wait(`document.querySelector('.workspace-leaf.mod-active .finance-widget-body')`);
  const savedHome = await ev(`app.vault.adapter.read('${home}')`);
  assert.doesNotMatch(savedHome, /^# /m);
  assert.match(savedHome, /view: today/);
  assert.match(savedHome, /view: cash-flow/);
  await ev(`${buttons}[0].click()`);
  const overview = `document.querySelector('.finance-tab[data-tab="home"]')`;
  await wait(overview);
  assert.match(await ev(`${overview}.textContent`), locale === "ru" ? /Обзор/ : /Overview/);
  assert.equal(await ev(`${activeFile}?.path`), "personal-tools/Finance.md");
  await ev(`${finance}.callback()`);
  assert.equal(await ev(`app.workspace.getLeavesOfType('markdown').filter(l => l.view.file?.path === 'personal-tools/Finance.md').length`), 1);
  const dashboard = `[...document.querySelectorAll('.workspace-leaf.mod-active .finance-dashboard-embedded')].find(el => el.getClientRects().length)`;
  const inside = selector => `(${dashboard})?.querySelector('${selector}')`;
  const row = inside('.finance-home-expense');
  await wait(row);
  const spacing = await ev(`(() => {
    const root = ${dashboard};
    const box = selector => root.querySelector(selector).getBoundingClientRect();
    const title = box('.finance-home-recent h2');
    return { offset: box('.finance-home-expense-title').left - title.left,
      gap: box('.finance-home-expense').top - box('.finance-home-recent .finance-home-section-header').bottom };
  })()`);
  await ev(`${inside('.finance-tab[data-tab="rates"]')}.click()`);
  await wait(inside('[data-rates-focus="daily"]'));
  await ev(`${inside('[data-rates-focus="daily"]')}.click()`);
  await wait(inside('.finance-rates-daily td'));
  const rates = await ev(`(() => {
    const table = ${inside('.finance-rates-daily')};
    return { gap: table.closest('.finance-rates').clientWidth - table.offsetWidth,
      borders: [...table.querySelectorAll('td, th')].some(cell => parseFloat(getComputedStyle(cell).borderInlineEndWidth) > 0) };
  })()`);
  assert.ok(Math.abs(spacing.offset) <= 1 && spacing.gap >= 0 && spacing.gap <= 8);
  assert.ok(Math.abs(rates.gap) <= 1 && !rates.borders);
  await ev(`${inside('.finance-tab[data-tab="home"]')}.click()`);
  await wait(row);
  await ev(`(${dashboard}).querySelectorAll('.finance-home-expense')[1].click()`);
  const target = inside('.finance-history-entry-toggle.is-targeted');
  await wait(target);
  assert.equal(await ev(`${target}.getAttribute('aria-expanded')`), 'false');
  assert.equal(await ev(`${target} === (${dashboard}).querySelectorAll('.finance-history-entry-toggle')[1]`), true);
  assert.equal(await ev(`${target}.getAttribute('aria-current')`), 'true');
  await ev(`${target}.click()`);
  await wait(inside('.finance-history-detail:not([hidden]) button'));
  assert.equal(await ev(`${activeFile}.path`), 'personal-tools/Finance.md');
  const before = await ev(journal);
  const widgets = ["overview", "net-worth", "expenses", "history", "accounts", "cash-flow"]
    .map(view => ["```finance", `view: ${view}`, "period: week", "```"].join("\n")).join("\n\n");
  await ev(`(async () => {
    const note = await app.vault.create('finance-check.md', ${JSON.stringify(widgets)});
    await app.workspace.getLeaf('tab').openFile(note, {state:{mode:'preview'}});
  })()`);
  const visibleWidgets = `[...document.querySelectorAll('.finance-widget-body')].filter(el => el.getClientRects().length)`;
  await wait(`${visibleWidgets}.length === 6 && ${visibleWidgets}.every(el => el.querySelector(':scope > :not([role=status])'))`);
  assert.equal(await ev(`${visibleWidgets}.some(el => el.querySelector('[role=alert]'))`), false);
  await ev(`app.vault.append(app.vault.getAbstractFileByPath('${home}'), 'custom')`);
  await openHome();
  await wait(`${buttons}.length === 2`);
  assert.equal(await ev(`app.vault.adapter.read('${home}')`), savedHome + 'custom');
  assert.equal(await ev(`app.workspace.getLeavesOfType('markdown').filter(l => l.view.file?.path === '${home}').length`), 1);
  await ev(`${buttons}[1].click()`);
  await wait(`${activeFile}?.path === 'personal-tools/Habits.md'`);
  assert.equal(await ev(`app.vault.adapter.exists('personal-tools/habits/sync')`), false);
  const demo = "personal-tools/habits/list/Читать.md";
  const note = "calendar-check.md";
  const older = Number(today.slice(0, 4)) - 1;
  await ev(`(async () => {
    if (!app.vault.getAbstractFileByPath('personal-tools/habits/list')) await app.vault.createFolder('personal-tools/habits/list');
    await app.vault.create(${JSON.stringify(demo)}, '# Читать\\n\\nНе менять этот текст.\\n\\n- [x] ${older}-01-01\\n');
    const note = await app.vault.create(${JSON.stringify(note)}, '\u0060\u0060\u0060habit\\nview: today\\n\u0060\u0060\u0060\\n');
    await app.workspace.getLeaf('tab').openFile(note, {state:{mode:'preview'}});
  })()`);
  const item = `[...document.querySelectorAll('.hg-todaypage:last-child .hg-tbtn')].find(node => node.textContent.includes('Читать'))`;
  await wait(item);
  const readDemo = `app.vault.adapter.read(${JSON.stringify(demo)})`;
  await ev(`(${item}).click()`);
  await wait(`(${item})?.classList.contains('is-on')`);
  const savedHabit = await ev(readDemo);
  assert.ok(savedHabit.includes(`- [x] ${today}`));
  assert.match(savedHabit, /Не менять этот текст\./);
  assert.equal(await ev(journal), before);

  await ev(`${habits}.callback()`);
  const main = `[...document.querySelectorAll('.workspace-leaf.mod-active .hg-maintop')].find(el => el.getClientRects().length)?.parentElement`;
  const picker = `(${main})?.querySelector('.hg-pick-date')`;
  await wait(picker);
  assert.match(await ev(`${picker}.textContent`), /\d{2}\.\d{2}/);
  assert.equal(await ev(`document.querySelectorAll('.hg-todaypager').length`), 0);
  await ev(`${picker}.click()`);
  await wait(`document.querySelector('.hg-date-calendar')`);
  await ev(`document.querySelector('.hg-date-period').click()`);
  await ev(`(() => { const year = document.querySelector('.hg-date-year'); year.value = '${older}'; year.dispatchEvent(new Event('change')); })()`);
  const chosen = `document.querySelector('.hg-date-calendar [data-date^="${older}-"]:not([disabled])')`;
  await wait(chosen);
  const date = await ev(`${chosen}.dataset.date`);
  await ev(`${chosen}.click()`);
  await wait(`!document.querySelector('.hg-date-calendar') && document.querySelector('.hg-day-content[data-date="${date}"]')`);
  await wait(`(${main})?.querySelector('.hg-cg [data-focus-day="${date}"]')`);
  assert.equal(await ev(`(() => {
    const style = getComputedStyle((${main}).querySelector('.hg-cg [data-focus-day="${date}"]'));
    return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2;
  })()`), true);
  assert.equal(await ev(readDemo), savedHabit);
  await ev(`(${main}).querySelector('.hg-date-now').click()`);
  await wait(`(${main})?.querySelector('.hg-day-content[data-date="${today}"]') && (${main})?.querySelector('.hg-cg [data-focus-day="${today}"].is-today')`);
  await ev(`(${main}).querySelector('.hg-todayright .hg-tab:last-child').click()`);
  await wait(`(${main})?.querySelector('.hg-wkgrid')`);
  assert.match(await ev(`${picker}.textContent`), /\d{2}\.\d{2}.*\d{2}\.\d{2}/);
  assert.equal(await ev(`(() => {
    const grid = (${main}).querySelector('.hg-wkgrid');
    const band = grid.querySelector('.hg-wkselection').getBoundingClientRect();
    const day = grid.querySelector('[aria-pressed="true"]').getBoundingClientRect();
    const others = grid.querySelectorAll('.hg-wkday[aria-pressed="false"], .hg-wkgoal');
    return band.height > day.height && band.left <= day.left && band.right >= day.right &&
      [...others].every(el => {
        const box = el.getBoundingClientRect();
        return box.right <= band.left || box.left >= band.right;
      }) && !grid.querySelector('.is-date-focus');
  })()`), true);
  assert.equal(await ev(readDemo), savedHabit);
  const tab = `app.setting.openTabById('personal-tools')`;
  const panel = `app.setting.pluginTabs.find(tab => tab.id === 'personal-tools')?.containerEl`;
  const status = `${panel}?.querySelector('.personal-tools-module-status')`;
  const toggle = id => `${panel}.querySelector('[data-module-id="${id}"] .checkbox-container')`;
  const data = `.obsidian/plugins/personal-tools/data.json`;
  const stored = async (id, value) => {
    for (let i = 0; i < 60; i++) {
      const applied = await ev(`(async () => { try { return JSON.parse(await app.vault.adapter.read(${JSON.stringify(data)})).modules?.[${JSON.stringify(id)}]?.enabled === ${value}; } catch { return false; } })()`);
      if (applied) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(`Не сохранён переключатель ${id}`);
  };
  const options = async () => {
    await ev(`(async () => { await app.setting.open(); await ${tab}; })()`);
    await wait(`${status}?.isConnected`);
  };
  const reload = () => ev(`(async () => { app.setting.close(); await app.plugins.disablePlugin('personal-tools'); await app.plugins.enablePlugin('personal-tools'); })()`);
  await options();
  assert.match(await ev(`${status}.textContent`), locale === "ru" ? /Оба модуля активны/ : /Both modules are active/);
  const homeSetting = `${panel}.querySelector('[data-dashboard="home"]')`;
  await ev(`(async () => {
    await app.vault.create('custom-home.md', '# Custom');
    const field = ${homeSetting}.querySelector('input');
    field.value = 'custom-home.md';
    field.dispatchEvent(new Event('input'));
    ${homeSetting}.querySelector('button').click();
  })()`);
  await wait(`!${homeSetting}.querySelector('button').disabled`);
  await ev(`${toggle("habits")}.click()`);
  await stored("habits", false);
  await wait(`${status}.textContent.includes(${JSON.stringify(locale === "ru" ? "перезапустить" : "restart")})`);
  await wait(state(true, true));
  await reload();
  await wait(state(true, false));
  await ev(`app.commands.commands['personal-tools:home'].callback()`);
  assert.equal(await ev(`${activeFile}?.path`), 'custom-home.md');
  assert.equal(await ev(`app.vault.adapter.read('custom-home.md')`), '# Custom');
  await options();
  await ev(`${toggle("finance")}.click()`);
  await stored("finance", false);
  await reload();
  await wait(state(false, false));
  await options();
  await ev(`${toggle("habits")}.click()`);
  await stored("habits", true);
  await reload();
  await wait(state(false, true));
  assert.match(await ev(readDemo), /- \[x\]/);
  assert.equal(await ev(journal), before);
  console.log("В Obsidian проверены главная, смена пути, виджеты, границы выбранного дня, запись привычки, четыре состояния модулей и сохранность тестовой книги.");
}
