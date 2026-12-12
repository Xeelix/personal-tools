import type { ItemMap, PeriodOpts } from "../../domain/types";
import { dateLabel, dateParts, dayName, th, weekRangeLabel } from "../../locale";
import { addDays, fmt, weekStartOf } from "../../domain/dates";
import { fmtQty, fmtQtyShort } from "../../domain/format";
import { stopEditorGrab } from "../controls";

export function renderWeekTop(card: HTMLElement, c: PeriodOpts) {
  const { today, weekStart, kind } = c;
  const unit = c.unit ?? "";
  const measure = kind === "measure";
  const todayStr = fmt(today);
  const curWs = weekStartOf(today, weekStart);
  const ws = c.weekAnchor || curWs;
  const we = addDays(ws, 6);
  const isCur = fmt(ws) === fmt(curWs);
  const goalOf = c.goalOf || (() => 0);

  const bar = card.createDiv({ cls: "hg-weektop" });
  const nav = bar.createDiv({ cls: "hg-yearnav" });
  const navBtn = (label: string, aria: string, delta: number, enabled = true) => {
    const b = nav.createEl("button", { cls: "hg-yearbtn", text: label });
    b.setAttr("aria-label", aria);
    if (!enabled) b.addClass("is-disabled");
    else if (c.onWeekNav) b.addEventListener("click", () => { void c.onWeekNav?.(delta); });
    stopEditorGrab(b);
  };
  navBtn("‹", th($ => $.calendar.previousWeek), -1);
  const range = weekRangeLabel(ws, we);
  nav.createSpan({ cls: "hg-year hg-year-wide", text: range });
  navBtn("›", th($ => $.calendar.nextWeek), 1, !isCur);
  {
    const back = nav.createSpan({ cls: "hg-yearbtn hg-thisyear" + (isCur ? " is-ghost" : ""), text: th($ => $.calendar.thisWeek) });
    if (!isCur && c.onWeekNav) back.addEventListener("click", () => { void c.onWeekNav?.(0); });
    stopEditorGrab(back);
  }
  let sum = 0, hits = 0;
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  for (const d of days) { const ds = fmt(d); const v = c.value(ds); sum += v; if (v && c.hit(ds)) hits++; }
  bar.createSpan({ cls: "hg-yearsum", text: measure ? th($ => $.stats.totalAmount, { amount: fmtQty(sum, unit) }) : th($ => $.stats.weekDaysDone, { done: hits }) });

  const row = card.createDiv({ cls: "hg-recent" });
  for (const d of days) {
    const ds = fmt(d);
    const v = c.value(ds);
    const fut = ds > todayStr;
    const locked = !!c.minDate && ds < c.minDate;
    let state = "off";
    if (!fut && v) state = c.hit(ds) ? "on" : "partial";
    const b = row.createDiv({ cls: `hg-day is-${state}` + (ds === todayStr ? " is-today" : "") + (fut ? " is-future" : "") + (locked ? " is-locked" : "") });
    if (state === "partial") {
      const g = goalOf(ds);
      b.style.setProperty("--hg-ratio", `${g ? Math.round(12 + 88 * Math.min(1, v / g)) : 100}%`);
    }
    b.createDiv({ cls: "hg-day-dow", text: ds === todayStr ? th($ => $.calendar.today) : dayName(d.getDay()) });
    b.createDiv({ cls: "hg-day-mark", text: fut ? String(d.getDate()) : v ? (measure ? fmtQtyShort(v, unit) : "✓") : String(d.getDate()) });
    b.setAttr("aria-label", th($ => $.calendar.dateShort, dateParts(d)));
    if (c.onTap && !fut && !locked) b.addEventListener("click", () => { void c.onTap?.(ds); });
    stopEditorGrab(b);
  }

  if (c.itemsAll) renderItemLog(card, c.itemsAll, days, todayStr);

  const f = c.freqOf ? c.freqOf(ws) : 0;
  if (f) {
    const wk = card.createDiv({ cls: "hg-weekbar" + (hits >= f ? " is-done" : "") });
    wk.createSpan({ cls: "hg-weekbar-label", text: th($ => $.goals.weeklyFrequency, { count: f }) });
    const track = wk.createDiv({ cls: "hg-weekbar-track" });
    for (let n = 0; n < f; n++) track.createDiv({ cls: "hg-weekbar-seg" + (n < hits ? " is-on" : "") });
    wk.createSpan({ cls: "hg-weekbar-count", text: th($ => $.stats.countProgress, { done: hits, total: f }) + (hits >= f ? " ✓" : "") });
  }
}

function renderItemLog(card: HTMLElement, itemsAll: ItemMap, days: Date[], todayStr: string) {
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
