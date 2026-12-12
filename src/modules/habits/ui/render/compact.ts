import type { CompactOpts, Habit } from "../../domain/types";
import { markDateFocus, positionDateFocus } from "./dateFocus";
import { WEEK_MS } from "../../domain/constants";
import { dateParts, dateLabel, dayName, monthName, monthlyAmountGoal, th } from "../../locale";
import { addDays, fmt, monthKey, toDate, weekStartOf } from "../../domain/dates";
import { daysLabel, fmtQty } from "../../domain/format";
import { freqOfWeek, goalForMonth, isSchedDay, scheduleAt, weekCounts } from "../../domain/stats";
import { enableHorizontalScroll, makeColorDot, stopEditorGrab } from "../controls";

export function compactGrid(card: HTMLElement, h: Habit, o: CompactOpts) {
  const { today, weekStart } = o;
  const todayStr = fmt(today);
  const rs = o.rangeStart, re = o.rangeEnd;
  const rsStr = fmt(rs), reStr = fmt(re);
  const isM = h.kind === "measure";
  const goals = h.kind === "measure" ? h.monthGoals : {};
  const counts = isM ? null : weekCounts(h.set, weekStart);
  const first = weekStartOf(rs, weekStart);
  const nWeeks = Math.round((weekStartOf(re, weekStart).getTime() - first.getTime()) / WEEK_MS) + 1;

  const scroll = card.createDiv({ cls: `hg-scroll is-year hg-cg hg-cg-${o.mode}` });
  if (o.gridKey) scroll.dataset.hgGrid = o.gridKey;
  const grid = scroll.createDiv({ cls: "hg-grid" });
  const labels = grid.createDiv({ cls: "hg-col hg-labels" });
  labels.createDiv({ cls: "hg-month" });
  for (let i = 0; i < 7; i++) labels.createDiv({ cls: "hg-daylabel", text: i % 2 === 0 ? dayName((weekStart + i) % 7) : "" });

  let prevMonth = -1;
  for (let w = 0; w < nWeeks; w++) {
    const top = addDays(first, w * 7);
    const wf = isM ? 0 : freqOfWeek(h.freqs, top);
    const weekHit = wf > 0 && ((counts?.get(fmt(top))) || 0) >= wf;
    const col = grid.createDiv({ cls: "hg-col" + (weekHit ? " is-week-done" : "") });
    const month = col.createDiv({ cls: "hg-month" });
    const mEnd = addDays(top, 6);
    if (mEnd.getMonth() !== prevMonth) {
      if (mEnd >= rs && mEnd <= addDays(re, 6)) month.setText(monthName(mEnd.getMonth() + 1));
      prevMonth = mEnd.getMonth();
    }
    for (let i = 0; i < 7; i++) {
      const date = addDays(top, i);
      const ds = fmt(date);
      const cell = col.createDiv({ cls: "hg-cell" });
      if (!isM && isSchedDay(h.freqsRaw, h.days, date, today, weekStart)) cell.addClass("is-sched");
      if (ds < rsStr || ds > reStr) { cell.addClass("is-outside"); continue; }
      markDateFocus(cell, ds, o.focusDay);
      if (ds > todayStr) { cell.addClass("is-planned"); continue; }
      if (isM) {
        const v = h.kind === "measure" ? h.entries.get(ds) || 0 : 0;
        const g = goalForMonth(goals, ds.slice(0, 7));
        if (v > 0) {
          cell.addClass("is-level");
          cell.style.setProperty("--hg-level", `${g ? Math.round(34 + 66 * Math.min(1, v / g)) : 100}%`);
        }
        cell.setAttr("aria-label", o.cellLabel ? o.cellLabel(ds, v) : th($ => $.record.dateStatus, { ...dateParts(date), status: v ? fmtQty(v, h.kind === "measure" ? h.unit : "") : th($ => $.record.notLogged) }));
        if (o.onValue) { cell.addClass("is-clickable"); cell.addEventListener("click", () => { void o.onValue?.(ds, v); }); }
      } else {
        const on = h.set.has(ds);
        if (on) cell.addClass("is-on");
        else if (weekHit) cell.addClass("is-rest");
        if (o.onToggle) { cell.addClass("is-clickable"); cell.addEventListener("click", () => { void o.onToggle?.(ds, !on); }); }
        cell.setAttr("aria-label", th($ => $.record.dateStatus, { ...dateParts(date), status: on ? th($ => $.record.done) : weekHit ? th($ => $.goals.weeklyReached) : th($ => $.record.notLogged) }));
      }
      if (ds === todayStr) cell.addClass("is-today");
    }
  }
  enableHorizontalScroll(scroll);
  stopEditorGrab(scroll);
  window.requestAnimationFrame(() => {
    scroll.classList.toggle("is-overflow", scroll.scrollWidth > scroll.clientWidth + 1);
    if (positionDateFocus(scroll, o.gridScroll) || o.gridScroll !== undefined) return;
    if (o.mode === "half") scroll.scrollLeft = scroll.scrollWidth;
    else {
      const t = scroll.querySelector(".is-today");
      scroll.scrollLeft = t?.instanceOf(HTMLElement) && t.parentElement ? t.parentElement.offsetLeft - scroll.clientWidth + 40 : 0;
    }
  });
  return scroll;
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
  for (let i = 0; i < 7; i++) labels.createDiv({ cls: "hg-daylabel", text: i % 2 === 0 ? dayName((weekStart + i) % 7) : "" });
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
      if (o.onToggle && ds <= todayStr) { const on = set.has(ds); cell.addClass("is-clickable"); cell.addEventListener("click", () => { void o.onToggle?.(ds, !on); }); }
    }
  }
  enableHorizontalScroll(scroll);
  stopEditorGrab(scroll);

  if (days <= 120) {
    const side = body.createDiv({ cls: "hg-cside hg-cside-ring" });
    const shown = finished ? days : dayNo;
    const NS = "http://www.w3.org/2000/svg";
    const ringBox = side.createDiv({ cls: "hg-ring" });
    const svg = activeDocument.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 84 84"); svg.setAttribute("width", "84"); svg.setAttribute("height", "84");
    const mkc = (cls: string) => { const c = activeDocument.createElementNS(NS, "circle"); c.setAttribute("cx", "42"); c.setAttribute("cy", "42"); c.setAttribute("r", "35"); c.setAttribute("class", cls); svg.appendChild(c); return c; };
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
  window.requestAnimationFrame(() => {
    scroll.classList.toggle("is-overflow", scroll.scrollWidth > scroll.clientWidth + 1);
    if (positionDateFocus(scroll, o.gridScroll) || o.gridScroll !== undefined) return;
    const t = scroll.querySelector(".is-today");
    scroll.scrollLeft = t?.instanceOf(HTMLElement) && t.parentElement ? Math.max(0, t.parentElement.offsetLeft - scroll.clientWidth + 40) : 0;
  });
  return { done, pct, finished, notStarted, left: Math.round((endD.getTime() - toDate(todayStr).getTime()) / 86400000), days };
}

export function renderCompact(parent: HTMLElement, h: Habit, o: CompactOpts) {
  const { today, weekStart } = o;
  const todayStr = fmt(today);
  const isM = h.kind === "measure";
  const card = parent.createDiv({ cls: "hg-card hg-compact" + (isM ? " is-measure" : "") });
  if (o.color) card.style.setProperty("--hg-on", o.color);

  const isCur = o.isCurrent !== false;
  const rs = o.rangeStart ? fmt(o.rangeStart) : "0000-00-00", re = o.rangeEnd ? fmt(o.rangeEnd) : "9999-99-99";
  const inRange = (ds: string) => ds >= rs && ds <= re;
  let ref = o.refDate || today;
  if (!isCur) {
    let last = "";
    for (const ds of (h.kind === "measure" ? [...h.entries].filter(([, v]) => v > 0).map(([d]) => d) : h.set)) if (inRange(ds) && ds > last) last = ds;
    if (last) ref = toDate(last);
  }
  const refKey = monthKey(ref), refMonth = ref.getMonth() + 1;
  const fOf = (g: Record<string, number>) => { const f = goalForMonth(g, refKey); return f > 0 && f < 7 ? Math.round(f) : 0; };
  let chip = "", chipDone = false, doneToday: boolean;
  if (h.kind === "measure") {
    const goals = h.monthGoals;
    const hit = (ds: string, v: number) => v > 0 && v >= goalForMonth(goals, ds.slice(0, 7));
    doneToday = hit(todayStr, h.entries.get(todayStr) || 0);
    const curGoal = goalForMonth(goals, refKey);
    const freq = isCur ? freqOfWeek(h.freqs, weekStartOf(today, weekStart)) : fOf(h.freqs);
    if (isCur) {
      let weekCount = 0;
      const wk = fmt(weekStartOf(today, weekStart));
      for (const [ds, v] of h.entries) if (hit(ds, v) && fmt(weekStartOf(toDate(ds), weekStart)) === wk) weekCount++;
      chipDone = !!freq && weekCount >= freq;
    }
    const hasRec = [...h.entries].some(([ds, v]) => v > 0 && inRange(ds));
    if (curGoal && (isCur || hasRec)) chip = monthlyAmountGoal(monthName(refMonth), fmtQty(curGoal, h.unit), freq) + (chipDone ? " ✓" : "");
    else if (isCur) chip = th($ => $.goals.none);
  } else {
    doneToday = h.set.has(todayStr);
    if (!h.period) {
      const goal = isCur ? freqOfWeek(h.freqs, weekStartOf(today, weekStart)) : fOf(h.freqs);
      if (isCur) {
        const wc = weekCounts(h.set, weekStart).get(fmt(weekStartOf(today, weekStart))) || 0;
        chipDone = !!goal && wc >= goal;
      }
      const hasRec = [...h.set].some(inRange);
      const sch = scheduleAt(h.freqsRaw, h.days, refKey);
      if (goal && (isCur || hasRec)) chip = (sch && sch.days ? th($ => $.goals.monthWeekdays, { month: monthName(refMonth), weekdays: daysLabel(sch.days) }) : th($ => $.goals.monthWeekly, { month: monthName(refMonth), count: goal })) + (chipDone ? " ✓" : "");
      else if (isCur) chip = th($ => $.goals.daily);
      else if (hasRec) chip = th($ => $.goals.daily);
    }
  }

  const head = card.createDiv({ cls: "hg-head hg-head-open" });
  const title = head.createDiv({ cls: "hg-title" });
  const dot = title.createSpan({ cls: "hg-dot" + (doneToday ? " is-done" : "") });
  makeColorDot(dot, o);
  title.createSpan({ cls: "hg-name", text: h.name });
  const right = head.createDiv({ cls: "hg-headright" });
  const chipEl = (chip || (!isM && h.period)) ? right.createSpan({ cls: "hg-goal" + (chipDone ? " is-done" : ""), text: chip }) : null;
  const chipAct = (!isM && h.period) ? (o.onPeriod ? (evt: MouseEvent) => o.onPeriod?.(evt) : null) : (o.onGoals ? () => o.onGoals?.(ref.getFullYear()) : null);
  if (chipAct && chipEl) {
    chipEl.addClass("is-clickable");
    chipEl.setAttr("aria-label", (!isM && h.period) ? th($ => $.challenge.changeDuration) : th($ => $.goals.settings));
    chipEl.addEventListener("click", (evt: MouseEvent) => { evt.stopPropagation(); void chipAct(evt); });
    stopEditorGrab(chipEl);
  }
  if (o.onMore) {
    const more = right.createSpan({ cls: "hg-more hg-more-lg", text: "⋯" });
    more.setAttr("aria-label", th($ => $.ui.habitMenu));
    more.addEventListener("click", (evt: MouseEvent) => { evt.stopPropagation(); void o.onMore?.(evt); });
    stopEditorGrab(more);
  }
  right.createSpan({ cls: "hg-chev", text: "›" });
  head.setAttr("aria-label", th($ => $.habit.open, { name: h.name }));
  head.addEventListener("click", () => { void o.onOpen?.(); });
  stopEditorGrab(head);

  let footer: string | undefined;
  if (!isM && h.period) {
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
  } else {
    compactGrid(card, h, o);
    const rsStr = fmt(o.rangeStart), reStr = fmt(o.rangeEnd);
    if (isM) {
      let sum = 0;
      for (const [ds, v] of h.entries) if (ds >= rsStr && ds <= reStr) sum += v;
      footer = `${o.rangeText ?? ""} ${fmtQty(sum, h.unit)}`;
    } else {
      let n = 0;
      for (const ds of h.set) if (ds >= rsStr && ds <= reStr) n++;
      footer = o.rangeText ? th($ => $.stats.rangeCount, { range: o.rangeText, count: n }) : th($ => $.stats.recordCount, { count: n });
    }
  }
  if (footer) card.createDiv({ cls: "hg-ctotal", text: footer });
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
