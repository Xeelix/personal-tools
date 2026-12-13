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
  await ev(`${inside('.finance-tab[data-tab="rates"]')}.click()`);
  await wait(inside('.finance-quote'));
  assert.equal(await ev(`${inside('.finance-monthly')}.open`), false);
  await ev(`${inside('.finance-tab[data-tab="home"]')}.click()`);
  await wait(row);
  await ev(`(${dashboard}).querySelectorAll('.finance-home-expense')[1].click()`);
  const viewHistory = inside('.finance-home-expense[aria-expanded="true"] + .finance-recent-detail:not([hidden]) button');
  await wait(`${viewHistory}?.getClientRects().length`);
  await ev(`${viewHistory}.click()`);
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
  assert.equal(await ev(`(() => {
    const widgets = ${visibleWidgets}.map(el => el.closest('.finance-widget'));
    return widgets.every(w => w.querySelector('button.finance-widget-open svg') && w.querySelector('time')) &&
      widgets.map(w => w.querySelectorAll('details:not([open])').length).join() === '2,0,0,0,0,1';
  })()`), true, 'Six dated widget links, collapsed totals and recent history');
  await ev(`${visibleWidgets}[0].querySelector('summary').click()`);
  await wait(`${visibleWidgets}[0].querySelector('details[open] .finance-widget-value')?.offsetWidth > 0`);
  await ev(`${visibleWidgets}[5].closest('.finance-widget').querySelector('.finance-widget-open').click()`);
  await wait(`${activeFile}?.path === 'personal-tools/Finance.md'`);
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
  const item = `[...document.querySelectorAll('.workspace-leaf.mod-active .hg-wkcell[data-date="${today}"]')].find(el => el.offsetWidth > 0)`;
  await wait(item);
  assert.equal(await ev(`!!(${item}) && !document.querySelector('.hg-todaybar .hg-tabs')`), true, 'Weekly tracker without mode switch');
  const readDemo = `app.vault.adapter.read(${JSON.stringify(demo)})`;
  const feedback = await ev(`(() => {
    const cell = ${item}, mark = cell.querySelector('.hg-wkmark');
    const square = () => Math.abs(mark.offsetWidth - mark.offsetHeight) <= 1 && mark.offsetWidth >= 22;
    const before = square();
    cell.click();
    return [before, !!mark.querySelector('svg'), square(), cell.getAttribute('aria-pressed')];
  })()`);
  assert.deepEqual(feedback, [true, true, true, 'true'], 'Square marker and immediate feedback');
  await wait(`(${item})?.matches('.is-on:not([aria-busy])')`);
  await wait(`(async () => (await ${readDemo}).includes('- [x] ${today}'))()`);
  const savedHabit = await ev(readDemo);
  assert.ok(savedHabit.includes(`- [x] ${today}`));
  assert.match(savedHabit, /Не менять этот текст\./);
  // Two rapid taps during a rejected write must not race or leave a phantom check.
  const rollback = await ev(`(async () => {
    const cell = ${item}, original = app.vault.process;
    const totals = () => cell.closest('.hg-todaybar').querySelector('.hg-todaycount').textContent;
    const previous = totals();
    let writes = 0;
    try {
      app.vault.process = async () => { writes++; throw new Error('test: refused habit write'); };
      cell.click();
      cell.click();
      const unchecked = cell.getAttribute('aria-pressed') === 'false' && totals() !== previous;
      const end = performance.now() + 1500;
      while (cell.hasAttribute('aria-busy') && performance.now() < end) await new Promise(resolve => setTimeout(resolve, 5));
      return [writes, unchecked, cell.getAttribute('aria-pressed'), totals() === previous];
    } finally { app.vault.process = original; }
  })()`);
  assert.deepEqual(rollback, [1, true, 'true', true]);
  await wait(`(${item})?.matches('.is-on:not([aria-busy])')`);
  assert.equal(await ev(readDemo), savedHabit);
  assert.equal(await ev(journal), before);

  await ev(`${habits}.callback()`);
  const main = `[...document.querySelectorAll('.workspace-leaf.mod-active .hg-maintop')].find(el => el.getClientRects().length)?.parentElement`;
  const picker = `(${main})?.querySelector('.hg-pick-date')`;
  await wait(`(${main})?.querySelector('.hg-wkcell[data-date="${today}"].is-on')`);
  await wait(picker);
  assert.match(await ev(`${picker}.textContent`), /[0-9].*–.*[0-9]/);
  assert.equal(await ev(`document.querySelectorAll('.hg-todaypager').length`), 0);
  const height = `(${main}).querySelector('.hg-todaybar').offsetHeight`;
  const initialHeight = await ev(height);
  await ev(`${picker}.click()`);
  await wait(`document.querySelector('.hg-date-calendar')`);
  assert.equal(await ev(height), initialHeight);
  await ev(`document.querySelector('.hg-date-period').click()`);
  await ev(`(() => { const year = document.querySelector('.hg-date-year'); year.value = '${older}'; year.dispatchEvent(new Event('change')); })()`);
  const chosen = `document.querySelector('.hg-date-calendar [data-date^="${older}-"]:not([disabled])')`;
  await wait(chosen);
  const date = await ev(`${chosen}.dataset.date`);
  await ev(`${chosen}.click()`);
  await wait(`!document.querySelector('.hg-date-calendar') && document.querySelector('.hg-weekbody[data-date="${date}"]')`);
  await wait(`(${main})?.querySelector('.hg-cg [data-focus-day="${date}"]')`);
  assert.equal(await ev(`(() => {
    const style = getComputedStyle((${main}).querySelector('.hg-cg [data-focus-day="${date}"]'));
    return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2;
  })()`), true);
  assert.equal(await ev(readDemo), savedHabit);
  assert.equal(await ev(`!!(${main}).querySelector('.hg-wkday.is-today, .hg-wkcell.is-todaycell, button.hg-wkday')`), false);
  await ev(`(${main}).querySelector('.hg-date-now').click()`);
  await wait(`(${main})?.querySelector('.hg-weekbody[data-date="${today}"]') && (${main})?.querySelector('.hg-cg [data-focus-day="${today}"].is-today')`);
  await wait(`(${main})?.querySelector('.hg-wkgrid')`);
  assert.match(await ev(`${picker}.textContent`), /[0-9].*–.*[0-9]/);
  assert.equal(await ev(`(() => {
    const grid = (${main}).querySelector('.hg-wkgrid');
    const wrap = grid.closest('.hg-wrap');
    const old = wrap.style.width;
    try {
      return [320, 565, 760].every(width => {
        wrap.style.width = width + 'px';
        const day = grid.querySelector('.hg-wkday.is-today').getBoundingClientRect();
        const cell = grid.querySelector('.hg-wkcell.is-todaycell').getBoundingClientRect();
        const bar = grid.closest('.hg-todaybar');
        return Math.abs(day.left - cell.left) < 1 && cell.height >= 40 &&
          grid.scrollWidth <= grid.clientWidth && bar.scrollWidth <= bar.clientWidth;
      });
    } finally { wrap.style.width = old; }
  })()`), true);
  assert.equal(await ev(readDemo), savedHabit);
  assert.equal(await ev(`!!(${main}).querySelector('.hg-maintop .hg-create') && !(${main}).querySelector('.hg-foot') && !!(${main}).querySelector('.hg-quick')`), true, 'Creation in header and quick check on card');
  await ev(`(${main}).querySelector('.hg-create').click()`);
  await wait(`document.querySelector('.hg-create-modal')`);
  await ev(`document.querySelector('.hg-create-modal .hg-modal-btns button:not(.mod-cta)').click()`);
  await wait(`!document.querySelector('.hg-create-modal')`);
  await ev(`(${main}).querySelector('.hg-actions-more').click()`);
  await wait(`document.querySelector('.menu .menu-item')`);
  assert.equal(await ev(`!!document.querySelector('.menu') && !/Log past days|Отметить прошлые дни/.test(document.querySelector('.menu').textContent)`), true);
  await ev(`document.querySelector('.menu .menu-item').click()`);
  await wait(`document.querySelector('.workspace-leaf.mod-active .hg-backbtn')`);
  await ev(`document.querySelector('.workspace-leaf.mod-active .hg-backbtn').click()`);
  await wait(main);
  const quick = `(${main}).querySelector('.hg-summary .hg-quick')`;
  for (const pressed of [false, true]) {
    assert.equal(await ev(`(() => {const b=${quick}; b.click();return b.getAttribute('aria-pressed')})()`), String(pressed));
    await wait(`(${quick})?.matches(':not([aria-busy])') && (${quick}).getAttribute('aria-pressed') === '${pressed}'`);
    assert.equal((await ev(readDemo)).includes(`- [x] ${today}`), pressed);
  }
  const opener = `(${main})?.querySelector('.hg-compact .hg-head-open')`;
  const top = await ev(`(${opener}).getBoundingClientRect().top`);
  for (const detail of [false, true]) {
    const scope = detail ? '.hg-detail-modal' : '.workspace-leaf.mod-active';
    const annual = `[...document.querySelectorAll('${scope} .hg-scroll.is-year .hg-cell.is-today.is-clickable')].find(el => el.offsetWidth)`;
    if (detail) {
      await ev(`(${opener}).click()`);
      await wait(`document.querySelector('.hg-detail-modal .hg-cal')`);
      assert.equal(await ev(`(${opener}).getBoundingClientRect().top`), top);
    }
    await wait(annual);
    const tracker = `(${annual}).closest('.hg-scroll')`;
    assert.equal(await ev(`(() => {
      const grid = ${tracker}, wrap = grid.closest('.hg-wrap'), old = wrap.style.width;
      try {
        return [320, 355, 405, 465, 619, 620, 621, 760].every(width => {
          wrap.style.width = width + 'px';
          if (width >= 619) wrap.style.width = (width + width - grid.clientWidth) + 'px';
          const labels = [...grid.querySelectorAll('.hg-axis')].filter(el => el.offsetWidth);
          const dates = grid.querySelectorAll('[data-annual-date]');
          return labels.length === (${detail} ? 1 : 0) && labels.every(axis => axis.children.length === 7 && [...axis.children].every(d => d.textContent)) &&
            [...dates].every(cell => {
              const box = cell.getBoundingClientRect();
              const row = Number(cell.style.getPropertyValue('--row')) - 2;
              return box.width >= 3 && (!${detail} || labels.some(axis => {
                const label = axis.children[row].getBoundingClientRect();
                return box.left - label.right >= 5 && Math.abs(label.top + label.height / 2 - box.top - box.height / 2) < 1;
              }));
            }) && new Set([...dates].map(d => getComputedStyle(d).gridRowStart)).size === 7 && grid.scrollWidth <= grid.clientWidth + 1 && dates.length === (new Date(${today.slice(0,4)}, 1, 29).getMonth() === 1 ? 366 : 365) &&
            new Set([...dates].map(d => d.dataset.annualDate)).size === dates.length;
        });
      } finally { wrap.style.width = old; }
    })()`), true, 'Annual grid: all days labelled, no clipping or duplicates');
    assert.equal(await ev(`(() => {
      const grid = ${tracker}, cell = ${annual}, before = cell.className;
      for (const [type, clientX] of [['pointerdown',10],['pointermove',40],['pointerup',40]]) {
        cell.dispatchEvent(new PointerEvent(type,{ bubbles:true, clientX }));
      }
      cell.dispatchEvent(new MouseEvent('click',{ bubbles:true, detail:1, cancelable:true }));
      const wheel = new WheelEvent('wheel',{ bubbles:true, cancelable:true, deltaY:50 });
      grid.dispatchEvent(wheel);
      return !wheel.defaultPrevented && !grid.scrollLeft && before === cell.className &&
        getComputedStyle(cell).cursor === 'default' && grid.querySelectorAll('[data-month]').length === (${detail} ? 12 : 0);
    })()`), true, 'No drag, stray check or wheel interception');
    if (detail) {
      await ev(`(${tracker}).querySelector('[data-month="${today.slice(0,4)}-01"]').click()`);
      await wait(`(${tracker}).closest('.hg-card').querySelector('.hg-cal [data-calendar-day="${today.slice(0,4)}-01-01"]:not(.is-outside)')`);
      await ev(`(${tracker}).querySelector('[data-month="${today.slice(0,7)}"]').click()`);
      await wait(`(${tracker}).closest('.hg-card').querySelector('.hg-cal .is-today')?.offsetWidth > 24`);
    }
    const immediate = await ev(`(() => {
      const cell = ${annual};
      const color = getComputedStyle(cell).backgroundColor;
      cell.focus({preventScroll:true});
      cell.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      return [cell.classList.contains('is-on'), getComputedStyle(cell).backgroundColor !== color];
    })()`);
    assert.deepEqual(immediate, [detail, true], 'Year grid changes immediately');
    await wait(`(${annual})?.matches(':not([aria-busy])') && (${annual}).classList.contains('is-on') === ${detail}`);
    assert.equal((await ev(readDemo)).includes(`- [x] ${today}`), detail);
    assert.equal(await ev(`document.activeElement === ${annual}`), true, 'Keep keyboard focus on the checked day');
  }
  await ev(`document.querySelector('.hg-detail-modal .modal-header-button, .hg-detail-modal .modal-close-button').click()`);
  await wait(`!document.querySelector('.hg-detail-modal') && document.activeElement === ${opener}`);
  assert.equal(await ev(`(${opener}).getBoundingClientRect().top`), top);
  assert.equal(await ev(`(() => {
    const card = (${opener}).closest('.hg-summary');
    return card.querySelector('.hg-metrics').getBoundingClientRect().top - card.querySelector('.hg-annual').getBoundingClientRect().bottom >= 12;
  })()`), true, 'Keep space above progress badges');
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
    assert.equal(await ev(`${panel}.querySelectorAll('.personal-tools-module-status').length`), 1);
    assert.equal(await ev(`${status}.matches('[data-module-id="habits"] .setting-item-info [role="status"]')`), true);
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
  const pending = await ev(`${status}.textContent`);
  await ev('app.setting.close()');
  await options();
  assert.equal(await ev(`${status}.textContent`), pending);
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
