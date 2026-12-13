import { Platform, setIcon } from "obsidian";
import { weekTargetOf } from "./today";
import { renderAnnual } from "./annual";
import type { CompactOpts, Habit } from "../../domain/types";
import { layoutCalendar, markDateFocus } from "./dateFocus";
import { WEEK_MS } from "../../domain/constants";
import { dateParts, dateLabel, dayName, monthName, th } from "../../locale";
import { addDays, fmt, toDate, weekStartOf } from "../../domain/dates";
import { fmtQty } from "../../domain/format";
import { freqOfWeek, isSchedDay, doneOf, weekCounts } from "../../domain/stats";
import { cardButton, bindGridCheck, quickAction, makeColorDot, stopEditorGrab } from "../controls";

export function compactGrid(card: HTMLElement, h: Habit, o: CompactOpts) {
  return renderAnnual(card, o.rangeStart, o.rangeEnd, h.set, {
    ...o, freqs: h.freqs, freqsRaw: h.freqsRaw, days: h.days,
    ...(h.kind === "measure" ? { entries: h.entries, monthGoals: h.monthGoals, unit: h.unit } : {}),
  }, true);
}

export function compactChallengeBody(card: HTMLElement, h: Habit, o: CompactOpts) {
  const { today, weekStart } = o;
  const todayStr = fmt(today);
  const set = h.set;
  const { days, start: startStr } = h.period!;
  const startD = toDate(startStr);
  const endD = addDays(startD, days - 1);
  const endStr = fmt(endD);
  const dayNo = Math.max(0, Math.min(days, Math.round((toDate(todayStr).getTime() - startD.getTime()) / 86400000) + 1));
  const finished = todayStr > endStr;
  const notStarted = todayStr < startStr;
  let done = 0;
  for (let i = 0; i < days; i++) { const ds = fmt(addDays(startD, i)); if (ds <= todayStr && set.has(ds)) done++; }
  const pct = Math.round((done / Math.max(1, dayNo)) * 100);
  const md = (d: Date) => dateLabel(d, "weekday");

  const body = card.createDiv({ cls: "hg-cbody" });
  const scroll = body.createDiv({ cls: "hg-scroll is-year hg-cg hg-cg-half" });
  const step = Math.min(7, Math.max(1, Math.ceil(days / 30)));
  const CELL = [0, 30, 26, 22, 18, 15, 13, 11][step];
  const GAP = CELL >= 22 ? 5 : CELL >= 15 ? 4 : 3;
  scroll.style.setProperty("--cc", `${CELL}px`);
  scroll.style.setProperty("--cgap", `${GAP}px`);
  if (o.gridKey) scroll.dataset.hgGrid = o.gridKey;
  const grid = scroll.createDiv({ cls: "hg-grid" });
  const labels = grid.createDiv({ cls: "hg-col hg-labels" });
  labels.createDiv({ cls: "hg-month" });
  for (let i = 0; i < 7; i++) labels.createDiv({ cls: "hg-daylabel", text: dayName((weekStart + i) % 7) });
  const first = weekStartOf(startD, weekStart);
  const nWeeks = Math.round((weekStartOf(endD, weekStart).getTime() - first.getTime()) / WEEK_MS) + 1;
  const counts = weekCounts(set, weekStart);
  let prevMonth = -1;
  for (let w = 0; w < nWeeks; w++) {
    const top = addDays(first, w * 7);
    const wf = freqOfWeek(h.freqs, top);
    const weekHit = wf > 0 && ((counts?.get(fmt(top))) || 0) >= wf;
    const col = grid.createDiv({ cls: "hg-col" + (weekHit ? " is-week-done" : "") });
    const month = col.createDiv({ cls: "hg-month" });
    const mEnd = addDays(top, 6);
    if (mEnd.getMonth() !== prevMonth) { month.setText(monthName(mEnd.getMonth() + 1)); prevMonth = mEnd.getMonth(); }
    for (let i = 0; i < 7; i++) {
      const date = addDays(top, i);
      const ds = fmt(date);
      const cell = col.createDiv({ cls: "hg-cell" });
      if (isSchedDay(h.freqsRaw, h.days, date, today, weekStart)) cell.addClass("is-sched");
      if (ds < startStr || ds > endStr) { cell.addClass("is-outside"); continue; }
      if (ds > todayStr) cell.addClass(weekHit ? "is-rest" : "is-planned");
      else if (set.has(ds)) cell.addClass("is-on");
      else if (weekHit) cell.addClass("is-rest");
      markDateFocus(cell, ds, o.focusDay);
      if (ds === todayStr) cell.addClass("is-today");
      const n = Math.round((date.getTime() - startD.getTime()) / 86400000) + 1;
      cell.setAttr("aria-label", th($ => $.challenge.dayStatus, { dayNumber: n, ...dateParts(date), status: set.has(ds) ? th($ => $.record.done) : weekHit ? th($ => $.goals.weeklyReached) : ds > todayStr ? th($ => $.challenge.upcoming) : th($ => $.record.notLogged) }));
      if (ds <= todayStr) bindGridCheck(cell, ds, o.onToggle);
    }
  }
  stopEditorGrab(scroll);

  if (days <= 120) {
    const side = body.createDiv({ cls: "hg-cside hg-cside-ring" });
    const shown = finished ? days : dayNo;
    const NS = "http://www.w3.org/2000/svg";
    const ringBox = side.createDiv({ cls: "hg-ring" });
    const svg = ringBox.doc.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 84 84"); svg.setAttribute("width", "84"); svg.setAttribute("height", "84");
    const mkc = (cls: string) => { const c = ringBox.doc.createElementNS(NS, "circle"); c.setAttribute("cx", "42"); c.setAttribute("cy", "42"); c.setAttribute("r", "35"); c.setAttribute("class", cls); svg.appendChild(c); return c; };
    mkc("hg-ring-bg");
    const arc = mkc("hg-ring-fg");
    const circ = 2 * Math.PI * 35;
    arc.setAttribute("stroke-dasharray", `${(circ * shown / days).toFixed(1)} ${circ.toFixed(1)}`);
    arc.setAttribute("transform", "rotate(-90 42 42)");
    ringBox.appendChild(svg);
    const mid = ringBox.createDiv({ cls: "hg-ring-mid" });
    mid.createEl("b", { text: String(shown) });
    mid.createSpan({ text: th($ => $.challenge.durationTarget, { total: days }) });
    const info = side.createDiv({ cls: "hg-cinfo" });
    const rate = finished ? Math.round((done / days) * 100) : pct;
    info.createDiv({ cls: "hg-cinfo-a", text: th($ => $.challenge.loggedDays, { days: done }) });
    const l2 = info.createDiv({ cls: "hg-cinfo-a" }); if (finished) l2.setText(th($ => $.challenge.completionRate, { total: days, percent: rate }));
    else if (dayNo > 0) l2.setText(th($ => $.challenge.elapsedRate, { elapsed: dayNo, percent: rate }));
    else l2.remove();
    info.createDiv({ cls: "hg-cinfo-b", text: finished ? th($ => $.challenge.ends, { date: md(endD) }) : th($ => $.challenge.endsWithRemaining, { date: md(endD), count: Math.round((endD.getTime() - toDate(todayStr).getTime()) / 86400000) }) });

  }
  layoutCalendar(scroll, "today", o.gridScroll);
  return { done, pct, finished, notStarted, left: Math.round((endD.getTime() - toDate(todayStr).getTime()) / 86400000), days };
}

export function renderCompact(parent: HTMLElement, h: Habit, o: CompactOpts) {
  const { today, weekStart } = o;
  const todayStr = fmt(today);
  const isM = h.kind === "measure";
  const card = parent.createDiv({ cls: "hg-card hg-compact" + (isM ? " is-measure" : "") });
  if (o.color) card.style.setProperty("--hg-on", o.color);

  if (!h.period) {
    card.addClass("hg-summary");
    const head = card.createDiv({ cls: "hg-summary-head" });
    const title = head.createEl("button", { cls: "hg-head-open", attr: { type: "button", "aria-label": th($ => $.habit.open, { name: h.name }) } });
    title.dataset.habitOpen = h.key;
    title.setAttr("aria-haspopup", "dialog");
    setIcon(title.createSpan({ cls: "hg-symbol" }), isM ? "chart-no-axes-column" : h.isItems ? "list-checks" : "circle-check");
    title.createSpan({ text: h.name });
    setIcon(title.createSpan({ cls: "hg-arrow" }), "chevron-right");
    stopEditorGrab(card);
    card.addEventListener("click", e => {
      const target = e.target as HTMLElement;
      if (target.closest(".hg-quick") || (!Platform.isMobile && target.closest(".hg-annual"))) return;
      void o.onOpen?.();
    });
    if (o.isCurrent !== false) quickAction(head, h.name, {
      onToggle: o.onToggle, onValue: o.onValue, measure: isM, entries: isM ? h.entries : undefined,
      itemsOf: h.isItems ? ds => h.items?.get(ds) ?? [] : null,
    }, todayStr, doneOf(h, todayStr));
    compactGrid(card, h, o);
    const foot = card.createDiv({ cls: "hg-metrics" });
    const ref = o.refDate ?? today;
    const start = weekStartOf(ref, weekStart);
    let streak = 0, count = 0;
    for (let d = doneOf(h, fmt(ref)) ? ref : addDays(ref, -1); doneOf(h, fmt(d)); d = addDays(d, -1)) streak++;
    for (let i = 0; i < 7; i++) {
      const ds = fmt(addDays(start, i));
      if (ds <= todayStr && doneOf(h, ds)) count++;
    }
    const metric = (icon: string, text: string, label: string) => {
      const badge = foot.createSpan({ cls: "hg-badge", attr: { "aria-label": `${label}: ${text}` } });
      setIcon(badge.createSpan(), icon);
      badge.createSpan({ text });
    };
    metric("flame", `${streak} ${th($ => $.units.days)}`, th($ => $.stats.streak));
    metric("target", th($ => $.dashboard.weekGoal, { done: count, total: weekTargetOf(h, start) }), th($ => $.goals.weeklyGoal));
    if (o.showTotal !== false) {
      const from = fmt(o.rangeStart), to = fmt(o.rangeEnd);
      let total = 0;
      if (isM) {
        for (const [ds, value] of h.entries) if (ds >= from && ds <= to) total += value;
      } else {
        for (const ds of h.set) if (ds >= from && ds <= to) total++;
      }
      foot.createSpan({ cls: "hg-ctotal", text: isM ? fmtQty(total, h.unit) : th($ => $.stats.recordCount, { count: total }) });
    }
    return card;
  }
  const doneToday = h.set.has(todayStr);
  const head = card.createDiv({ cls: "hg-head hg-head-open" });
  const title = head.createDiv({ cls: "hg-title" });
  makeColorDot(title, doneToday, o.onColor);
  title.createSpan({ cls: "hg-name", text: h.name });
  const right = head.createDiv({ cls: "hg-headright" });
  const chipEl = right.createSpan({ cls: "hg-goal" });
  if (o.onPeriod) {
    chipEl.addClass("is-clickable");
    chipEl.setAttr("aria-label", th($ => $.challenge.changeDuration));
    chipEl.addEventListener("click", evt => { evt.stopPropagation(); void o.onPeriod?.(evt); });
    stopEditorGrab(chipEl);
  }
  if (o.onMore) cardButton(right, "hg-more hg-more-lg", th($ => $.ui.habitMenu), o.onMore, "⋯");
  right.createSpan({ cls: "hg-chev", text: "›" });
  head.setAttr("aria-label", th($ => $.habit.open, { name: h.name }));
  head.dataset.habitOpen = h.key;
  head.tabIndex = -1;
  head.addEventListener("click", () => { void o.onOpen?.(); });
  stopEditorGrab(head);

  {
    const r = compactChallengeBody(card, h, o);
    chipEl?.setText(r.finished ? th($ => $.challenge.completedDays, { count: r.days }) : r.notStarted ? th($ => $.challenge.notStarted, { count: r.days }) : th($ => $.challenge.daysRemaining, { duration: r.days, count: r.left }));
    if (r.finished) chipEl?.addClass("is-done");
    if (r.finished) {
      const ban = card.createDiv({ cls: "hg-chal-banner" });
      ban.createDiv({ cls: "hg-chal-banner-t", text: th($ => $.challenge.finished, { total: r.days, done: r.done, percent: Math.round((r.done / r.days) * 100) }) });
      const row = ban.createDiv({ cls: "hg-chal-banner-btns" });
      const b = (label: string, fn: () => void) => { const x = row.createEl("button", { text: label }); x.addEventListener("click", fn); stopEditorGrab(x); };
      if (o.onExtend) { b(th($ => $.challenge.addThirtyDays), () => { void o.onExtend?.(30); }); b(th($ => $.challenge.continueIndefinitely), () => { void o.onExtend?.(0); }); }
      if (o.onArchive) b(th($ => $.archive.action), () => { void o.onArchive?.(); });
    }
  }
  return card;
}

export function renderArchiveRow(parent: HTMLElement, h: Habit, o: Pick<CompactOpts, "color" | "today" | "onOpen" | "onRestore">) {
  const today = o.today;
  const isM = h.kind === "measure";
  const card = parent.createDiv({ cls: "hg-card hg-arch-row" });
  if (o.color) card.style.setProperty("--hg-on", o.color);
  const dates = [...h.set].sort();
  const firstDs = dates[0], lastDs = dates[dates.length - 1];
  let badge: string = th($ => $.archive.archived);
  let badgeDone = false;
  if (!isM && h.period) {
    const endStr = fmt(addDays(toDate(h.period.start), h.period.days - 1));
    if (fmt(today) > endStr) { badge = th($ => $.challenge.completedDays, { count: h.period.days }); badgeDone = true; }
  }
  const head = card.createDiv({ cls: "hg-head hg-head-open" });
  const title = head.createDiv({ cls: "hg-title" });
  title.createSpan({ cls: "hg-dot is-done" });
  title.createSpan({ cls: "hg-name", text: h.name });
  title.createSpan({ cls: "hg-goal" + (badgeDone ? " is-done" : ""), text: badge });
  head.createSpan({ cls: "hg-chev", text: "›" });
  head.dataset.habitOpen = h.key;
  head.tabIndex = -1;
  head.addEventListener("click", () => { void o.onOpen?.(); });
  stopEditorGrab(head);

  const ym = (ds: string) => th($ => $.calendar.monthYear, { year: ds.slice(0, 4), month: monthName(Number(ds.slice(5, 7))) });
  const total = h.kind === "measure" ? fmtQty([...h.entries.values()].reduce((a, b) => a + b, 0), h.unit) : th($ => $.stats.recordCount, { count: h.set.size });
  let line: string = th($ => $.stats.emptyRecords);
  if (firstDs) {
    const span = Math.round((toDate(lastDs).getTime() - toDate(firstDs).getTime()) / 86400000) + 1;
    const rate = Math.round((h.set.size / span) * 100);
    line = th($ => $.stats.rangeSummary, { from: ym(firstDs), to: ym(lastDs), total, percent: rate });
  }
  card.createDiv({ cls: "hg-ainfo2", text: line });

  if (lastDs) {
    const yr = lastDs.slice(0, 4);
    const per: number[] = new Array<number>(12).fill(0);
    if (h.kind === "measure") { for (const [ds, v] of h.entries) if (ds.startsWith(yr)) per[Number(ds.slice(5, 7)) - 1] += v; }
    else { for (const ds of h.set) if (ds.startsWith(yr)) per[Number(ds.slice(5, 7)) - 1]++; }
    const max = Math.max(...per, 1);
    const strip = card.createDiv({ cls: "hg-astrip" });
    per.forEach((v, i) => {
      const c = strip.createEl("i");
      c.style.setProperty("--p", v ? `${Math.round(25 + 75 * (v / max))}%` : "0%");
      c.setAttr("aria-label", th($ => $.calendar.monthYear, { year: yr, month: monthName(i + 1) }));
    });
    const ax = card.createDiv({ cls: "hg-aaxis" });
    ax.createSpan({ text: th($ => $.calendar.monthYear, { year: yr, month: monthName(1) }) });
    ax.createSpan({ text: monthName(12) });
  }
  const act = card.createDiv({ cls: "hg-aact" });
  const back = act.createEl("button", { cls: "hg-abtn2", text: th($ => $.archive.restore) });
  back.addEventListener("click", (e: MouseEvent) => { e.stopPropagation(); void o.onRestore?.(); });
  stopEditorGrab(back);
  return card;
}
