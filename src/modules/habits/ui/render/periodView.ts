import type { PeriodOpts } from "../../domain/types";
import { monthName, dateLabel, dayName, th } from "../../locale";
import { addDays, fmt, toDate, weekStartOf } from "../../domain/dates";
import { fmtQty, fmtQtyShort } from "../../domain/format";
import { bindGridCheck, stopEditorGrab } from "../controls";

export function renderPeriodView(card: HTMLElement, c: PeriodOpts) {
  const { today, weekStart, kind } = c;
  const unit = c.unit ?? "";
  const freqOf = c.freqOf || (() => 0);
  const todayStr = fmt(today);
  const measure = kind === "measure";
  const goalOf = c.goalOf || (() => 0);
  const bar = card.createDiv({ cls: "hg-yearbar" });
  const nav = bar.createDiv({ cls: "hg-yearnav" });
  const right = bar.createDiv({ cls: "hg-barright" });
  const navBtn = (label: string, aria: string, fn: () => void, enabled = true) => {
    const b = nav.createEl("button", { cls: "hg-yearbtn", text: label });
    b.setAttr("aria-label", aria);
    if (!enabled) { b.addClass("is-disabled"); b.disabled = true; }
    else b.addEventListener("click", fn);
    stopEditorGrab(b);
  };
  const weekdayNames = Array.from({ length: 7 }, (_, i) => dayName((weekStart + i) % 7));
  const cellText = (ds: string) => {
    const v = c.value(ds);
    if (!v) return "";
    return measure ? fmtQtyShort(v, unit) : "✓";
  };

  const anchor = c.monthAnchor || new Date(today.getFullYear(), today.getMonth(), 1);
  const y = anchor.getFullYear(), m = anchor.getMonth();
  const isCur = y === today.getFullYear() && m === today.getMonth();
  navBtn("‹", th($ => $.calendar.previousMonth), () => { void c.onNav?.(-1); }, !c.yearFixed || m > 0);
  nav.createSpan({ cls: "hg-year hg-year-wide", text: th($ => $.calendar.monthYear, { year: y, month: monthName(m + 1) }) });
  navBtn("›", th($ => $.calendar.nextMonth), () => { void c.onNav?.(1); }, !isCur && (!c.yearFixed || m < 11));
  if (!c.yearFixed || y === today.getFullYear()) {
    const back = nav.createSpan({ cls: "hg-yearbtn hg-thisyear" + (isCur ? " is-ghost" : ""), text: th($ => $.calendar.thisMonth) });
    if (!isCur) back.addEventListener("click", () => { void c.onNav?.(0); });
    stopEditorGrab(back);
  }
  const days = new Date(y, m + 1, 0).getDate();
  let sum = 0, hits = 0;
  for (let d = 1; d <= days; d++) { const ds = fmt(new Date(y, m, d)); sum += c.value(ds); if (c.value(ds) && c.hit(ds)) hits++; }
  right.createSpan({ cls: "hg-yearsum", text: measure ? th($ => $.stats.monthSummary, { amount: fmtQty(sum, unit), done: hits, total: days }) : th($ => $.stats.dayProgress, { done: hits, total: days }) });

  const weekHit = (ws: Date) => {
    const f = freqOf(ws);
    if (!f || measure) return false;
    let n = 0;
    for (let i = 0; i < 7; i++) if (c.hit(fmt(addDays(ws, i)))) n++;
    return n >= f;
  };

  const cal = card.createDiv({ cls: "hg-cal" });
  for (const n of weekdayNames) cal.createDiv({ cls: "hg-cal-head", text: n });
  const first = weekStartOf(new Date(y, m, 1), weekStart);
  for (let w = 0; w < 6; w++) {
    const ws = addDays(first, w * 7);
    if (w > 0 && ws.getMonth() !== m) break;
    const rest = weekHit(ws);
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      const ds = fmt(d);
      const cell = cal.createDiv({ cls: "hg-cal-cell", attr: { "data-calendar-day": ds } });
      cell.createDiv({ cls: "hg-cal-num", text: String(d.getDate()) });
      if (d.getMonth() !== m) { cell.addClass("is-outside"); continue; }
      if (ds > todayStr) { cell.addClass(rest ? "is-rest" : "is-future"); continue; }
      const v = c.value(ds);
      if (v && c.hit(ds)) cell.addClass("is-on");
      else if (v) {
        cell.addClass("is-partial");
        const g = goalOf(ds);
        cell.style.setProperty("--hg-ratio", `${g ? Math.round(12 + 88 * Math.min(1, v / g)) : 100}%`);
      } else if (rest) cell.addClass("is-rest");
      if (ds === todayStr) cell.addClass("is-today");
      const its = c.itemsOf ? c.itemsOf(ds) : [];
      if (c.itemsOf) {
        if (its.length) {
          cell.addClass("has-items");
          const box = cell.createDiv({ cls: "hg-cal-items" });
          its.slice(0, 2).forEach((t: string) => box.createDiv({ cls: "hg-cal-item", text: t }));
          if (its.length > 2) box.createDiv({ cls: "hg-cal-more", text: `+${its.length - 2}` });
        }
        if (ds === c.selDay) cell.addClass("is-selected");
      } else cell.createDiv({ cls: "hg-cal-val", text: cellText(ds) });
      if (c.onCell) {
        cell.addClass("is-clickable");
        cell.tabIndex = 0;
        cell.setAttr("role", "button");
        cell.setAttr("aria-label", `${dateLabel(d, "full")} · ${cellText(ds) || th($ => $.record.notLogged)}`);
        cell.addEventListener("keydown", e => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); cell.click(); }
        });
        if (c.onToggle && !c.onSelect && !measure) bindGridCheck(cell, ds, c.onToggle);
        else cell.addEventListener("click", () => { void c.onCell?.(ds); });
      }
      stopEditorGrab(cell);
    }
  }
  if (c.itemsOf) {
    const sel = c.selDay || todayStr;
    const sd = toDate(sel);
    const its = c.itemsOf(sel);
    const det = card.createDiv({ cls: "hg-daydetail" });
    det.createDiv({ cls: "hg-daydetail-title", text: its.length ? th($ => $.items.dateHeading, { date: dateLabel(sd, "weekday"), count: its.length }) : dateLabel(sd, "weekday") });
    if (its.length) { const l = det.createDiv({ cls: "hg-itemlog-chips" }); its.forEach((t: string) => l.createSpan({ cls: "hg-itemlog-chip", text: t })); }
    else det.createDiv({ cls: "hg-itemlog-none", text: th($ => $.items.emptyDay) });
    det.createDiv({ cls: "hg-daydetail-hint", text: th($ => $.items.pickDate) });
  }
}
