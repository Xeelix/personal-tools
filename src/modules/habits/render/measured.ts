import type { CardOpts, ItemMap } from "../types";
import { dateParts, dateLabel, dayName, monthName, monthlyAmountGoal, th, unitLabel } from "../locale";
import { addDays, fmt, monthKey, pad, toDate, weekMonthKey, weekStartOf } from "../dates";
import { daysLabel, fmtDur, fmtNum, fmtQty } from "../format";
import { freqOfWeek, goalForMonth, isSchedDay, scheduleAt } from "../stats";
import { addMoreButton, enableHorizontalScroll, makeColorDot, stopEditorGrab } from "../ui";
import { renderWeekTop } from "./weekTop";
import { modeTabs, renderPeriodView } from "./periodView";
import { UNIT_HOURS } from "../constants";

export function renderMeasured(parent: HTMLElement, name: string, entries: Map<string, number>, opts: CardOpts): HTMLElement {
  const today = opts.today || new Date();
  const weekStart = opts.weekStart ?? 1;
  const unit = opts.unit || UNIT_HOURS;
  const goals = opts.monthGoals || {};
  const year = opts.year || today.getFullYear();
  const todayStr = fmt(today);
  const curKey = monthKey(today);
  const curGoal = goalForMonth(goals, curKey);
  const hit = (ds: string, v: number) => v > 0 && v >= goalForMonth(goals, ds.slice(0, 7));
  const freqOf = (ws: Date) => freqOfWeek(opts.freqs, ws);
  const freq = freqOf(weekStartOf(today, weekStart));
  const weekHits = new Map<string, number>();
  for (const [ds, v] of entries) {
    if (!hit(ds, v)) continue;
    const k = fmt(weekStartOf(toDate(ds), weekStart));
    weekHits.set(k, (weekHits.get(k) || 0) + 1);
  }
  const thisWeekKey = fmt(weekStartOf(today, weekStart));
  const thisWeekCount = weekHits.get(thisWeekKey) || 0;

  let mDone = 0, mSum = 0;
  for (const [ds, v] of entries) {
    if (!ds.startsWith(curKey) || ds > todayStr) continue;
    if (v > 0) { mSum += v; }
    if (hit(ds, v)) mDone++;
  }

  const card = parent.createDiv({ cls: "hg-card is-measure" });
  if (opts.color) card.style.setProperty("--hg-on", opts.color);

  const head = card.createDiv({ cls: "hg-head" });
  const title = head.createDiv({ cls: "hg-title" });
  const tv = entries.get(todayStr) || 0;
  const dot = title.createSpan({ cls: "hg-dot" + (hit(todayStr, tv) ? " is-done" : "") });
  makeColorDot(dot, opts);
  title.createSpan({ cls: "hg-name", text: name });
  const chipText = curGoal
    ? monthlyAmountGoal(monthName(today.getMonth() + 1), fmtQty(curGoal, unit), freq) + (freq && thisWeekCount >= freq ? " ✓" : "")
    : th($ => $.goals.set);
  const chip = head.createSpan({ cls: "hg-goal is-clickable" + (freq && thisWeekCount >= freq ? " is-done" : ""), text: chipText });
  chip.setAttr("aria-label", th($ => $.goals.setMonthly));
  if (opts.onGoals) chip.addEventListener("click", () => { void opts.onGoals?.(today.getFullYear()); });
  stopEditorGrab(chip);
  addMoreButton(head, opts);

  const stats = card.createDiv({ cls: "hg-stats" });
  const stat = (value: number | string, u: string, label: string, accent?: boolean) => {
    const box = stats.createDiv({ cls: "hg-stat" + (accent ? " is-accent" : "") });
    const v = box.createDiv({ cls: "hg-stat-value" });
    v.createSpan({ text: String(value) });
    v.createSpan({ cls: "hg-stat-unit", text: u });
    box.createDiv({ cls: "hg-stat-label", text: label });
  };
  const sv = (v: number): [string, string] => {
    if (unit === UNIT_HOURS) return [fmtDur(v), ""];
    const rounded = Math.round(v * 10) / 10;
    return [fmtNum(rounded), unitLabel(unit, rounded)];
  };
  stat(...sv(tv), th($ => $.calendar.today), hit(todayStr, tv));
  const monthLen = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  if (freq) stat(thisWeekCount, th($ => $.stats.timesTarget, { target: freq }), th($ => $.stats.thisWeek), thisWeekCount >= freq);
  else stat(mDone, th($ => $.stats.daysTarget, { target: monthLen }), th($ => $.stats.thisMonth), mDone > 0);
  stat(...sv(mSum), th($ => $.stats.monthTotal));
  stats.addClass("hg-stats-3");

  renderWeekTop(card, {
    ...opts, kind: "measure", today, weekStart, freqOf, unit,
    value: (ds: string) => entries.get(ds) || 0,
    goalOf: (ds: string) => goalForMonth(goals, ds.slice(0, 7)),
    hit: (ds: string) => hit(ds, entries.get(ds) || 0),
    onTap: opts.onValue ? (ds: string) => opts.onValue?.(ds, entries.get(ds) || 0) : null,
  });

  if (opts.mode === "month") {
    renderPeriodView(card, {
      ...opts, kind: "measure", today, weekStart, freqOf, unit,
      value: (ds: string) => entries.get(ds) || 0,
      goalOf: (ds: string) => goalForMonth(goals, ds.slice(0, 7)),
      hit: (ds: string) => hit(ds, entries.get(ds) || 0),
      onCell: opts.onValue ? (ds: string) => opts.onValue?.(ds, entries.get(ds) || 0) : null,
    });
    return card;
  }

  const bar = card.createDiv({ cls: "hg-yearbar" });
  const nav = bar.createDiv({ cls: "hg-yearnav" });
  const btn = (label: string, aria: string, target: number, enabled = true) => {
    const b = nav.createEl("button", { cls: "hg-yearbtn", text: label });
    b.setAttr("aria-label", aria);
    stopEditorGrab(b);
    if (!enabled) b.addClass("is-disabled");
    else if (opts.onYear) b.addEventListener("click", () => { void opts.onYear?.(target); });
  };
  btn("‹", th($ => $.calendar.previousYear), year - 1);
  nav.createSpan({ cls: "hg-year", text: `${year}` });
  {
    const isNow = year >= today.getFullYear();
    btn("›", th($ => $.calendar.nextYear), year + 1, !isNow);
    const back = nav.createSpan({ cls: "hg-yearbtn hg-thisyear" + (isNow ? " is-ghost" : ""), text: th($ => $.calendar.thisYear) });
    if (!isNow) back.addEventListener("click", () => { void opts.onYear?.(today.getFullYear()); });
    stopEditorGrab(back);
  }
  let ySum = 0;
  for (const [ds, v] of entries) if (ds.startsWith(`${year}-`)) ySum += v;
  const right = bar.createDiv({ cls: "hg-barright" });
  right.createSpan({ cls: "hg-yearsum", text: th($ => $.stats.yearAmount, { year, amount: fmtQty(ySum, unit) }) });
  if (opts.onMode) modeTabs(right, "year", opts.onMode);

  const scroll = card.createDiv({ cls: "hg-scroll is-year" });
  const grid = scroll.createDiv({ cls: "hg-grid" });
  const labels = grid.createDiv({ cls: "hg-col hg-labels" });
  labels.createDiv({ cls: "hg-month" });
  for (let i = 0; i < 7; i++) labels.createDiv({ cls: "hg-daylabel", text: i % 2 === 0 ? dayName((weekStart + i) % 7) : "" });

  const start = weekStartOf(new Date(year, 0, 1), weekStart);
  const weeks = Math.round((weekStartOf(new Date(year, 11, 31), weekStart).getTime() - start.getTime()) / (7 * 86400000)) + 1;
  let prevMonth = -1;
  for (let w = 0; w < weeks; w++) {
    const top = addDays(start, w * 7);
    const col = grid.createDiv({ cls: "hg-col" });
    const month = col.createDiv({ cls: "hg-month" });
    const end = addDays(top, 6);
    if (end.getMonth() !== prevMonth) {
      if (end.getFullYear() === year) month.setText(monthName(end.getMonth() + 1));
      prevMonth = end.getMonth();
    }
    for (let i = 0; i < 7; i++) {
      const date = addDays(top, i);
      const ds = fmt(date);
      const cell = col.createDiv({ cls: "hg-cell" });
      if (isSchedDay(opts.freqsRaw, opts.days, date, today, weekStart)) cell.addClass("is-sched");
      if (date.getFullYear() !== year) { cell.addClass("is-outside"); continue; }
      const v = entries.get(ds) || 0;
      const g = goalForMonth(goals, ds.slice(0, 7));
      if (ds > todayStr) { cell.addClass("is-planned"); continue; }
      if (v > 0) {
        cell.addClass("is-level");
        cell.style.setProperty("--hg-level", `${g ? Math.round(34 + 66 * Math.min(1, v / g)) : 100}%`);
      }
      if (ds === todayStr) cell.addClass("is-today");
      const details = { ...dateParts(date), amount: v ? fmtQty(v, unit) : th($ => $.record.notLogged) };
      cell.setAttr("aria-label", g ? th($ => $.record.amountWithGoal, { ...details, goal: fmtQty(g, unit) }) : th($ => $.record.dateAmount, details));
      if (opts.onValue) {
        cell.addClass("is-clickable");
        cell.addEventListener("click", () => { void opts.onValue?.(ds, v); });
      }
    }
  }
  enableHorizontalScroll(scroll);
  stopEditorGrab(scroll);

  const table = card.createDiv({ cls: "hg-months" });
  const tbar = table.createDiv({ cls: "hg-mtitle" });
  if (opts.goalsFolded) table.addClass("is-folded");
  const fold = tbar.createSpan({ cls: "hg-fold-toggle", text: opts.goalsFolded ? "▸" : "▾" });
  fold.setAttr("aria-label", opts.goalsFolded ? th($ => $.ui.expand) : th($ => $.ui.collapse));
  stopEditorGrab(fold);
  tbar.createSpan({ text: th($ => $.goals.yearHeading, { year }), cls: "hg-mtitle-text" });
  if (opts.onFoldGoals) tbar.addEventListener("click", (e: MouseEvent) => { if ((e.target as HTMLElement).closest(".hg-mmanage")) return; void opts.onFoldGoals?.(!opts.goalsFolded); });
  if (opts.onGoals && !opts.goalsFolded) {
    const manage = tbar.createSpan({ cls: "hg-mmanage", text: th($ => $.goals.set) });
    manage.addEventListener("click", () => { void opts.onGoals?.(year); });
    stopEditorGrab(manage);
  }
  const freqs = opts.freqs || {};
  const monthFreq = (key: string) => { const f = goalForMonth(freqs, key); return f > 0 && f < 7 ? Math.round(f) : 0; };
  let hasFreq = false;
  for (let m = 0; m < 12; m++) if (monthFreq(`${year}-${pad(m + 1)}`)) hasFreq = true;
  if (hasFreq) table.addClass("has-weeks");
  const hdr = table.createDiv({ cls: "hg-mrow is-head" });
  (hasFreq ? [th($ => $.calendar.month), th($ => $.goals.dailyGoal), th($ => $.goals.weeklyGoal), th($ => $.goals.met), th($ => $.goals.weeksMet), th($ => $.stats.total), ""] : [th($ => $.calendar.month), th($ => $.goals.dailyGoal), th($ => $.goals.met), th($ => $.stats.total), ""]).forEach((t) => hdr.createDiv({ text: t }));
  let rows = 0;
  for (let m = 11; m >= 0; m--) {
    const key = `${year}-${pad(m + 1)}`;
    const future = key > curKey;
    if (future && goals[key] == null && freqs[key] == null) continue;
    const g = goalForMonth(goals, key);
    const daysInMonth = new Date(year, m + 1, 0).getDate();
    const days = daysInMonth;
    let done = 0, sum = 0;
    for (const [ds, v] of entries) {
      if (!ds.startsWith(key)) continue;
      sum += v;
      if (v > 0 && (!g || v >= g)) done++;
    }
    if (!sum && goals[key] == null && freqs[key] == null && key !== curKey) continue;
    rows++;
    const row = table.createDiv({ cls: "hg-mrow" + (key === curKey ? " is-current" : "") + (future ? " is-future" : "") });
    row.createDiv({ cls: "hg-mname", text: monthName(m + 1) });
    const gcell = row.createDiv({ cls: "hg-mgoal is-clickable" + (goals[key] == null ? " is-inherited" : ""), text: g ? fmtQty(g, unit) : "—" });
    gcell.setAttr("aria-label", goals[key] == null ? th($ => $.goals.inheritedTooltip) : th($ => $.goals.setTooltip));
    if (opts.onMonthGoal) gcell.addEventListener("click", () => { void opts.onMonthGoal?.(key, g); });
    stopEditorGrab(gcell);
    const mf = monthFreq(key);
    if (hasFreq) {
      const fcell = row.createDiv({ cls: "hg-mgoal is-clickable" + (freqs[key] == null ? " is-inherited" : ""), text: mf ? ((() => { const sc = scheduleAt(opts.freqsRaw, opts.days, key); return sc && sc.days ? daysLabel(sc.days) : th($ => $.goals.weeklyFrequency, { count: mf }); })()) : th($ => $.goals.daily) });
      if (opts.onGoals) fcell.addEventListener("click", () => { void opts.onGoals?.(year); });
      stopEditorGrab(fcell);
    }
    if (future) {
      row.createDiv({ cls: "hg-mdone", text: th($ => $.challenge.upcoming) });
      if (hasFreq) row.createDiv();
      row.createDiv({ cls: "hg-msum" });
      row.createDiv();
      continue;
    }
    row.createDiv({ cls: "hg-mdone", text: th($ => $.stats.dayProgress, { done, total: days }) });
    if (hasFreq) {
      let weeksTotal = 0, weeksHit = 0;
      const first = weekStartOf(new Date(year, m, 1), weekStart);
      for (let i = -1; i < 6; i++) {
        const d = addDays(first, i * 7);
        if (weekMonthKey(d) !== key) continue;
        if (fmt(d) > todayStr) break;
        weeksTotal++;
        const wf = freqOf(d);
        if (wf > 0 && (weekHits.get(fmt(d)) || 0) >= wf) weeksHit++;
      }
      row.createDiv({ cls: "hg-mweeks", text: mf && weeksTotal ? th($ => $.stats.weekProgress, { done: weeksHit, total: weeksTotal }) : "—" });
    }
    row.createDiv({ cls: "hg-msum", text: fmtQty(sum, unit) });
    const track = row.createDiv({ cls: "hg-mbar" });
    track.createDiv({ cls: "hg-mbar-fill" }).style.width = `${Math.round((done / days) * 100)}%`;
  }
  if (!rows) table.createDiv({ cls: "hg-empty", text: th($ => $.stats.emptyYear, { year }) });

  window.requestAnimationFrame(() => {
    scroll.classList.toggle("is-overflow", scroll.scrollWidth > scroll.clientWidth + 1);
    if (year === today.getFullYear()) {
      const t = scroll.querySelector(".is-today");
      if (t?.instanceOf(HTMLElement) && t.parentElement) scroll.scrollLeft = t.parentElement.offsetLeft - scroll.clientWidth + 40;
    }
  });
  return card;
}

export function renderItemLog(card: HTMLElement, itemsAll: ItemMap, days: Date[], todayStr: string) {
  const box = card.createDiv({ cls: "hg-itemlog" });
  box.createDiv({ cls: "hg-itemlog-title", text: th($ => $.items.weekHeading) });
  for (const d of days) {
    const ds = fmt(d);
    if (ds > todayStr) continue;
    const its = itemsAll.get(ds) || [];
    const r = box.createDiv({ cls: "hg-itemlog-row" + (ds === todayStr ? " is-today" : "") });
    r.createDiv({ cls: "hg-itemlog-day", text: dateLabel(d, "weekday") });
    const chips = r.createDiv({ cls: "hg-itemlog-chips" });
    if (!its.length) chips.createSpan({ cls: "hg-itemlog-none", text: "—" });
    for (const it of its) chips.createSpan({ cls: "hg-itemlog-chip", text: it });
  }
}
