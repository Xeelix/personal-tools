import type { CardOpts } from "../../domain/types";
import { dateParts, monthName, dateLabel, dayName, th } from "../../locale";
import { addDays, fmt, toDate, weekStartOf } from "../../domain/dates";
import { computeStats, freqOfWeek, isSchedDay, weekCounts } from "../../domain/stats";
import { addMoreButton, enableHorizontalScroll, makeColorDot, stopEditorGrab } from "../controls";
import { renderWeekTop } from "./weekTop";

export function renderChallenge(parent: HTMLElement, name: string, set: Set<string>, opts: CardOpts): HTMLElement {
  const today = opts.today || new Date();
  const weekStart = opts.weekStart ?? 1;
  const todayStr = fmt(today);
  const { days, start: startStr } = opts.period!;
  const startD = toDate(startStr);
  const endD = addDays(startD, days - 1);
  const endStr = fmt(endD);
  const dayNo = Math.max(0, Math.min(days, Math.round((toDate(todayStr).getTime() - startD.getTime()) / 86400000) + 1));
  const finished = todayStr > endStr;
  const notStarted = todayStr < startStr;
  const left = Math.round((endD.getTime() - toDate(todayStr).getTime()) / 86400000);
  let done = 0;
  for (let i = 0; i < days; i++) { const ds = fmt(addDays(startD, i)); if (ds <= todayStr && set.has(ds)) done++; }
  const elapsed = Math.max(1, dayNo);
  const st = computeStats(set, today);
  const md = (d: Date) => dateLabel(d, "weekday");

  const card = parent.createDiv({ cls: "hg-card hg-challenge" });
  if (opts.color) card.style.setProperty("--hg-on", opts.color);

  const head = card.createDiv({ cls: "hg-head" });
  const title = head.createDiv({ cls: "hg-title" });
  const dot = title.createSpan({ cls: "hg-dot" + (st.doneToday ? " is-done" : "") });
  makeColorDot(dot, opts);
  title.createSpan({ cls: "hg-name", text: name });
  const chalChip = head.createSpan({
    cls: "hg-goal" + (finished ? " is-done" : "") + (opts.onPeriod ? " is-clickable" : ""),
    text: finished ? th($ => $.challenge.completedDays, { count: days }) : notStarted ? th($ => $.challenge.notStarted, { count: days }) : th($ => $.challenge.daysRemaining, { duration: days, count: left }),
  });
  if (opts.onPeriod) {
    chalChip.setAttr("aria-label", th($ => $.challenge.changeDuration));
    chalChip.addEventListener("click", (evt) => { void opts.onPeriod?.(evt); });
    stopEditorGrab(chalChip);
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
  stat(finished ? days : dayNo, `/${days}`, th($ => $.challenge.progress), !finished);
  stat(done, th($ => $.units.days), th($ => $.stats.daysDone), done > 0);
  stat(st.current, th($ => $.units.days), th($ => $.stats.streak), st.current > 0);
  stat(Math.round((done / elapsed) * 100), "%", th($ => $.stats.completion));

  const prog = card.createDiv({ cls: "hg-chal-prog" });
  const track = prog.createDiv({ cls: "hg-chal-track" });
  track.createDiv({ cls: "hg-chal-fill" }).style.width = `${Math.round(((finished ? days : dayNo) / days) * 100)}%`;
  const dates = prog.createDiv({ cls: "hg-chal-dates" });
  dates.createSpan({ text: th($ => $.challenge.start, { date: md(startD) }) });
  dates.createSpan({ cls: "hg-chal-today", text: finished ? "" : notStarted ? "" : th($ => $.challenge.currentDay, { date: md(today), dayNumber: dayNo }) });
  dates.createSpan({ text: th($ => $.challenge.end, { date: md(endD) }) });

  if (finished) {
    const ban = card.createDiv({ cls: "hg-chal-banner" });
    ban.createDiv({ cls: "hg-chal-banner-t", text: th($ => $.challenge.finished, { total: days, done, percent: Math.round((done / days) * 100) }) });
    const row = ban.createDiv({ cls: "hg-chal-banner-btns" });
    const b = (label: string, fn: () => void) => { const x = row.createEl("button", { text: label }); x.addEventListener("click", fn); stopEditorGrab(x); };
    if (opts.onExtend) {
      b(th($ => $.challenge.addThirtyDays), () => { void opts.onExtend?.(30); });
      b(th($ => $.challenge.continueIndefinitely), () => { void opts.onExtend?.(0); });
    }
    if (opts.onArchive) b(th($ => $.archive.action), () => { void opts.onArchive?.(); });
  }

  renderWeekTop(card, {
    ...opts, kind: "check", today, weekStart, freqOf: () => 0, minDate: startStr,
    value: (ds: string) => (set.has(ds) ? 1 : 0),
    hit: (ds: string) => set.has(ds),
    onTap: opts.onToggle ? (ds: string) => opts.onToggle?.(ds, !set.has(ds)) : null,
  });

  const scroll = card.createDiv({ cls: "hg-scroll is-year hg-chal-scroll" });
  const grid = scroll.createDiv({ cls: "hg-grid" });
  const labels = grid.createDiv({ cls: "hg-col hg-labels" });
  labels.createDiv({ cls: "hg-month" });
  for (let i = 0; i < 7; i++) labels.createDiv({ cls: "hg-daylabel", text: i % 2 === 0 ? dayName((weekStart + i) % 7) : "" });
  const first = weekStartOf(startD, weekStart);
  const nWeeks = Math.round((weekStartOf(endD, weekStart).getTime() - first.getTime()) / (7 * 86400000)) + 1;
  const counts = weekCounts(set, weekStart);
  let prevMonth = -1;
  for (let w = 0; w < nWeeks; w++) {
    const top = addDays(first, w * 7);
    const wf = freqOfWeek(opts.freqs, top);
    const weekHit = wf > 0 && (counts.get(fmt(top)) || 0) >= wf;
    const col = grid.createDiv({ cls: "hg-col" + (weekHit ? " is-week-done" : "") });
    const month = col.createDiv({ cls: "hg-month" });
    const mEnd = addDays(top, 6);
    if (mEnd.getMonth() !== prevMonth) { month.setText(monthName(mEnd.getMonth() + 1)); prevMonth = mEnd.getMonth(); }
    for (let i = 0; i < 7; i++) {
      const date = addDays(top, i);
      const ds = fmt(date);
      const cell = col.createDiv({ cls: "hg-cell" });
      if (isSchedDay(opts.freqsRaw, opts.days, date, today, weekStart)) cell.addClass("is-sched");
      if (ds < startStr || ds > endStr) { cell.addClass("is-outside"); continue; }
      if (ds === todayStr) cell.addClass("is-today");
      const on = set.has(ds);
      if (ds > todayStr) cell.addClass(weekHit ? "is-rest" : "is-planned");
      else if (on) cell.addClass("is-on");
      else if (weekHit) cell.addClass("is-rest");
      const n = Math.round((date.getTime() - startD.getTime()) / 86400000) + 1;
      cell.setAttr("aria-label", th($ => $.challenge.dayWeekdayStatus, { dayNumber: n, ...dateParts(date), weekday: dayName(date.getDay()), status: on ? th($ => $.record.done) : weekHit ? th($ => $.goals.weeklyReached) : ds > todayStr ? th($ => $.challenge.upcoming) : th($ => $.record.notLogged) }));
      if (opts.onToggle && ds <= todayStr) {
        cell.addClass("is-clickable");
        cell.addEventListener("click", () => { void opts.onToggle?.(ds, !on); });
      }
    }
  }
  enableHorizontalScroll(scroll);
  stopEditorGrab(scroll);
  window.requestAnimationFrame(() => {
    scroll.classList.toggle("is-overflow", scroll.scrollWidth > scroll.clientWidth + 1);
    const t = scroll.querySelector(".is-today");
    scroll.scrollLeft = t?.instanceOf(HTMLElement) && t.parentElement ? t.parentElement.offsetLeft - scroll.clientWidth + 40 : 0;
  });
  return card;
}
