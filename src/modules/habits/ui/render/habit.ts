import type { CardOpts } from "../../domain/types";
import { dateParts, monthName, dayName, th } from "../../locale";
import { addDays, fmt, toDate, weekStartOf } from "../../domain/dates";
import { computeStats, computeWeeklyStats, freqOfWeek, weekCounts } from "../../domain/stats";
import { addMoreButton, enableHorizontalScroll, makeColorDot, stopEditorGrab } from "../controls";
import { renderChallenge } from "./challenge";
import { renderMeasured } from "./measured";
import { renderWeekTop } from "./weekTop";
import { modeTabs, renderPeriodView } from "./periodView";

export function renderHabit(parent: HTMLElement, name: string, set: Set<string>, opts: CardOpts): HTMLElement {
  if (opts.period && !opts.measure) return renderChallenge(parent, name, set, opts);
  if (opts.measure) return renderMeasured(parent, name, opts.entries || new Map<string, number>(), opts);
  const today = opts.today || new Date();
  const weekStart = opts.weekStart ?? 1;
  const WEEK_MS = 7 * 86400000;
  const firstRecord = set.size ? [...set].sort()[0] : null;
  const year = opts.range === "year" ? (opts.year || today.getFullYear()) : null;
  let weeks: number, start: Date;
  if (year) {
    start = weekStartOf(new Date(year, 0, 1), weekStart);
    weeks = Math.round((weekStartOf(new Date(year, 11, 31), weekStart).getTime() - start.getTime()) / WEEK_MS) + 1;
  } else {
    weeks = Math.max(4, opts.weeks || 20);
    if (opts.range === "all" && firstRecord) {
      const span = Math.round((weekStartOf(today, weekStart).getTime() - weekStartOf(toDate(firstRecord), weekStart).getTime()) / WEEK_MS) + 1;
      weeks = Math.max(weeks, span);
    }
    start = addDays(weekStartOf(today, weekStart), -(weeks - 1) * 7);
  }
  const freqOf = (ws: Date) => freqOfWeek(opts.freqs, ws);
  const goal = freqOf(weekStartOf(today, weekStart));
  const wst = goal ? computeWeeklyStats(set, today, freqOf, weekStart) : null;
  const dst = goal ? null : computeStats(set, today);
  const st = wst ?? dst!;
  const counts = weekCounts(set, weekStart);

  const card = parent.createDiv({ cls: "hg-card" });
  if (opts.color) card.style.setProperty("--hg-on", opts.color);

  const head = card.createDiv({ cls: "hg-head" });
  const title = head.createDiv({ cls: "hg-title" });
  const dot = title.createSpan({ cls: "hg-dot" + (st.doneToday ? " is-done" : "") });
  makeColorDot(dot, opts);
  title.createSpan({ cls: "hg-name", text: name });
  const chip = head.createSpan({
    cls: "hg-goal" + (goal && wst?.weekDone ? " is-done" : "") + (opts.onGoals ? " is-clickable" : ""),
    text: goal ? th($ => $.goals.monthWeekly, { month: monthName(today.getMonth() + 1), count: goal }) + (wst?.weekDone ? " ✓" : "") : th($ => $.goals.daily),
  });
  if (opts.onGoals) {
    chip.setAttr("aria-label", th($ => $.goals.setMonthly));
    chip.addEventListener("click", () => { void opts.onGoals?.(today.getFullYear()); });
    stopEditorGrab(chip);
  }
  addMoreButton(head, opts);

  const stats = card.createDiv({ cls: "hg-stats" });
  const stat = (value: number | string, unit: string, label: string, accent?: boolean) => {
    const box = stats.createDiv({ cls: "hg-stat" + (accent ? " is-accent" : "") });
    const v = box.createDiv({ cls: "hg-stat-value" });
    v.createSpan({ text: String(value) });
    v.createSpan({ cls: "hg-stat-unit", text: unit });
    box.createDiv({ cls: "hg-stat-label", text: label });
  };
  if (wst) {
    stat(wst.current, th($ => $.units.weeks), th($ => $.stats.weeklyStreak), wst.current > 0);
    stat(wst.longest, th($ => $.units.weeks), th($ => $.stats.bestWeeklyStreak));
    stat(wst.thisCount, `/${goal}`, th($ => $.calendar.thisWeek), wst.weekDone);
    stat(wst.total, th($ => $.units.times), th($ => $.stats.overall));
  } else if (dst) {
    stat(dst.current, th($ => $.units.days), th($ => $.stats.streak), dst.current > 0);
    stat(dst.longest, th($ => $.units.days), th($ => $.stats.bestStreak));
    stat(dst.monthDone, `/${dst.monthDays}`, th($ => $.calendar.thisMonth));
    stat(dst.total, th($ => $.units.times), th($ => $.stats.overall));
  }

  renderWeekTop(card, {
    ...opts, kind: "check", today, weekStart, freqOf,
    value: (ds: string) => (set.has(ds) ? 1 : 0),
    hit: (ds: string) => set.has(ds),
    onTap: opts.onToggle ? (ds: string) => opts.onToggle?.(ds, !set.has(ds)) : null,
  });

  if (year && opts.mode === "month") {
    renderPeriodView(card, {
      ...opts, kind: "check", today, weekStart, freqOf,
      value: (ds: string) => (set.has(ds) ? 1 : 0),
      hit: (ds: string) => set.has(ds),
      onCell: opts.onSelect ? (ds: string) => opts.onSelect?.(ds) : opts.onToggle ? (ds: string) => opts.onToggle?.(ds, !set.has(ds)) : null,
    });
    return card;
  }

  if (year) {
    const bar = card.createDiv({ cls: "hg-yearbar" });
    const nav = bar.createDiv({ cls: "hg-yearnav" });
    const btn = (label: string, aria: string, target: number, enabled: boolean) => {
      const b = nav.createEl("button", { cls: "hg-yearbtn", text: label });
      b.setAttr("aria-label", aria);
      stopEditorGrab(b);
      if (!enabled) b.addClass("is-disabled");
      else if (opts.onYear) b.addEventListener("click", () => { void opts.onYear?.(target); });
    };
    if (!opts.yearFixed) btn("‹", th($ => $.calendar.previousYear), year - 1, true);
    nav.createSpan({ cls: "hg-year", text: `${year}` });
    if (!opts.yearFixed) {
      const isNow = year >= today.getFullYear();
      btn("›", th($ => $.calendar.nextYear), year + 1, !isNow);
      const back = nav.createSpan({ cls: "hg-yearbtn hg-thisyear" + (isNow ? " is-ghost" : ""), text: th($ => $.calendar.thisYear) });
      if (!isNow) back.addEventListener("click", () => { void opts.onYear?.(today.getFullYear()); });
      stopEditorGrab(back);
    }
    const prefix = `${year}-`;
    let yearCount = 0;
    for (const d of set) if (d.startsWith(prefix)) yearCount++;
    const right = bar.createDiv({ cls: "hg-barright" });
    right.createSpan({ cls: "hg-yearsum", text: th($ => $.stats.yearCount, { year, count: yearCount }) });
    if (opts.onMode) modeTabs(right, "year", opts.onMode);
  }

  const scroll = card.createDiv({ cls: "hg-scroll" + (year ? " is-year" : "") });
  const grid = scroll.createDiv({ cls: "hg-grid" });

  const labels = grid.createDiv({ cls: "hg-col hg-labels" });
  labels.createDiv({ cls: "hg-month" });
  for (let i = 0; i < 7; i++) {
    const dow = (weekStart + i) % 7;
    labels.createDiv({ cls: "hg-daylabel", text: i % 2 === 0 ? dayName(dow) : "" });
  }

  const todayStr = fmt(today);
  let prevMonth = -1;
  for (let w = 0; w < weeks; w++) {
    const top = addDays(start, w * 7);
    const wf = freqOf(top);
    const weekHit = wf > 0 && (counts.get(fmt(top)) || 0) >= wf;
    const col = grid.createDiv({ cls: "hg-col" + (weekHit ? " is-week-done" : "") });
    const month = col.createDiv({ cls: "hg-month" });
    const end = addDays(top, 6);
    if (end.getMonth() !== prevMonth) {
      if (!(year && end.getFullYear() !== year)) {
        month.setText(!year && end.getMonth() === 0 ? `${end.getFullYear()}` : monthName(end.getMonth() + 1));
      }
      prevMonth = end.getMonth();
    }
    for (let i = 0; i < 7; i++) {
      const date = addDays(top, i);
      const ds = fmt(date);
      const cell = col.createDiv({ cls: "hg-cell" });
      const on = set.has(ds);
      if (year && date.getFullYear() !== year) { cell.addClass("is-outside"); continue; }
      if (ds > todayStr) { cell.addClass(weekHit ? "is-rest" : year ? "is-planned" : "is-future"); continue; }
      if (on) cell.addClass("is-on");
      else if (weekHit) cell.addClass("is-rest");
      if (ds === todayStr) cell.addClass("is-today");
      const status = on ? th($ => $.record.done) : weekHit ? th($ => $.goals.weeklyReached) : th($ => $.record.notLogged);
      const details = { ...dateParts(date), weekday: dayName(date.getDay()), status };
      const items = opts.itemsOf?.(ds);
      cell.setAttr("aria-label", items?.length
        ? th($ => $.record.dateWeekdayWithItems, { ...details, items: items.join(", ") })
        : th($ => $.record.dateWeekdayStatus, details));
      if (opts.onToggle) {
        cell.addClass("is-clickable");
        cell.addEventListener("click", () => { void opts.onToggle?.(ds, !on); });
      }
    }
  }

  enableHorizontalScroll(scroll);
  stopEditorGrab(scroll);

  window.requestAnimationFrame(() => {
    scroll.toggleClass("is-overflow", scroll.scrollWidth > scroll.clientWidth + 1);
    if (!year || year === today.getFullYear()) {
      const t = scroll.querySelector(".is-today");
      scroll.scrollLeft = t?.instanceOf(HTMLElement) && t.parentElement ? t.parentElement.offsetLeft - scroll.clientWidth + 40 : scroll.scrollWidth;
    } else scroll.scrollLeft = 0;
  });
  return card;
}
