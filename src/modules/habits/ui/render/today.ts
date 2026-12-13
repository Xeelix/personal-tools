import type { Habit, TodayOpts } from "../../domain/types";
import { dateLabel, dayName, th, trackerRange } from "../../locale";
import { addDays, fmt, toDate, weekMonthKey, weekStartOf } from "../../domain/dates";
import { fmtQty, fmtQtyShort } from "../../domain/format";
import { habitStart, doneOf, startedBy, recOf, scheduleAt } from "../../domain/stats";
import { stopEditorGrab } from "../controls";
import { setIcon, setTooltip } from "obsidian";


export function dueOn(h: Habit, date: Date, weekStart: number, done: boolean) {
  if (done) return true;
  if (!h.days || !Object.keys(h.days).length) return true;
  const sc = scheduleAt(h.freqsRaw, h.days, weekMonthKey(weekStartOf(date, weekStart)));
  return !(sc && sc.days) || sc.days.includes(date.getDay());
}

export interface WeekCell { ds: string; state: "future" | "off" | "on" | "partial" | "none"; text?: string; due?: boolean; n?: number }

import { FIRST_PICKER_YEAR } from "../modals/datePicker";

export function weekHasHabit(h: Habit, ws: Date, todayStr: string) {
  const end = fmt(addDays(ws, 6));
  const start = habitStart(h);
  if (start ? start > end : end < todayStr) return false;
  if (h.period && h.period.start) {
    const periodEnd = fmt(addDays(toDate(h.period.start), h.period.days - 1));
    if (periodEnd < fmt(ws)) return false;
  }
  return true;
}



export function weekTargetOf(h: Habit, ws: Date) {
  const sc = scheduleAt(h.freqsRaw, h.days, weekMonthKey(ws));
  if (sc && sc.days) return sc.days.length;
  if (sc && sc.n && sc.n > 0 && sc.n < 7) return sc.n;
  return 7;
}

export function weekCellsOf(h: Habit, days: Date[], todayStr: string, weekStart: number): WeekCell[] {
  return days.map((date: Date): WeekCell => {
    const ds = fmt(date);
    if (ds > todayStr) return { ds, state: "future" };
    if (!startedBy(h, ds, todayStr)) return { ds, state: "off" };
    const due = dueOn(h, date, weekStart, recOf(h, ds));
    let state: WeekCell["state"] = "none", text = "", n = 0;
    if (h.kind === "check") {
      if (h.set.has(ds)) state = "on";
      if (h.isItems && h.items) n = (h.items.get(ds) || []).length;
    } else {
      const v = h.entries.get(ds) || 0;
      if (v > 0) {
        state = doneOf(h, ds) ? "on" : "partial";
        text = fmtQtyShort(v, h.unit);
      }
    }
    return { ds, state, text, due, n };
  });
}

function addFold(parent: HTMLElement, opts: TodayOpts) {
  const b = parent.createEl("button", { cls: "hg-yearbtn hg-todayfold" });
  setIcon(b, opts.collapsed ? "chevron-down" : "chevron-up");
  b.type = "button";
  b.setAttr("aria-expanded", String(!opts.collapsed));
  b.setAttr("aria-label", opts.collapsed ? th($ => $.ui.expand) : th($ => $.ui.collapse));
  b.addEventListener("click", () => { void opts.onCollapse?.(); });
  stopEditorGrab(b);
}

function dateNav(head: HTMLElement, today: string, opts: TodayOpts, start: Date) {
  const nav = head.createDiv({ cls: "hg-todaynav" });
  const button = (key: string, label: string, action: () => void, icon?: string) => {
    const b = nav.createEl("button", { cls: `hg-yearbtn hg-date-${key}`, attr: { type: "button", "aria-label": label, "data-hg-date-focus": key } });
    if (icon) setIcon(b, icon);
    b.onclick = action;
    stopEditorGrab(b);
    return b;
  };
  const prev = fmt(addDays(start, -1)), next = fmt(addDays(start, 7));
  const current = next > today;
  button("prev", th($ => $.calendar.previousWeek), () => opts.onDate(prev, "prev"), "chevron-left").disabled = toDate(prev).getFullYear() < FIRST_PICKER_YEAR;
  const range = trackerRange(start, addDays(start, 6), toDate(today).getFullYear());
  const picker = button("picker", `${th($ => $.today.pickWeek)}: ${range}`, () => opts.onPickDate(opts.selected));
  picker.addClass("hg-pick-date");
  picker.setAttr("aria-haspopup", "dialog");
  picker.createSpan({ text: range });
  setIcon(picker.createSpan(), "chevron-down");
  button("next", th($ => $.calendar.nextWeek), () => opts.onDate(current || fmt(addDays(start, 14)) > today ? today : next, "next"), "chevron-right").disabled = current;
  const now = th($ => $.calendar.today);
  const reset = button("now", now, () => opts.onDate(today, "picker"));
  reset.setText(now);
  reset.disabled = current;
}

function progress(done: number, total: number) {
  return th($ => $.today.progress, { done, total });
}

export function renderTodayBar(parent: HTMLElement, habits: Habit[], today: Date, opts: TodayOpts) {
  const weekStart = opts.weekStart ?? 1;
  const todayStr = fmt(today);
  const start = weekStartOf(toDate(opts.selected), weekStart);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const rows = habits.filter(h => weekHasHabit(h, start, todayStr)).map(h => {
    const cells = weekCellsOf(h, days, todayStr, weekStart);
    return { h, cells, target: weekTargetOf(h, start), achieved: cells.filter(c => c.state === "on").length };
  });
  const box = parent.createDiv({ cls: "hg-todaybar" });
  const body = box.createDiv({ cls: "hg-weekbody", attr: { "data-date": opts.selected } });
  const head = body.createDiv({ cls: "hg-todayhead" });
  dateNav(head, todayStr, opts, start);
  let due = 0, done = 0;
  for (const r of rows) { due += r.target; done += Math.min(r.achieved, r.target); }
  const summary = head.createDiv({ cls: "hg-todaycount" });
  summary.createSpan({ cls: "hg-wkcaption", text: th($ => $.today.summary) });
  const ring = summary.createSpan({ cls: "hg-wkring", attr: { "aria-hidden": "true" } });
  const count = summary.createSpan();
  const updateSummary = () => {
    ring.style.setProperty("--hg-completed", `${due ? 100 * done / due : 0}%`);
    count.setText(progress(done, due));
  };
  updateSummary();
  if (opts.onCollapse) addFold(head, opts);
  if (opts.collapsed) return;
  if (!rows.length) { body.createSpan({ cls: "hg-todayempty", text: th($ => $.today.emptyWeek) }); return; }
  const grid = body.createDiv({ cls: "hg-wkgrid" });
  const header = grid.createDiv({ cls: "hg-wkrow hg-wkhead" });
  header.createSpan({ cls: "hg-wkcorner", text: th($ => $.today.habits) });
  for (const d of days) {
    const day = header.createDiv({ cls: "hg-wkday" });
    if (fmt(d) === todayStr) { day.addClass("is-today"); day.setAttr("aria-current", "date"); }
    day.createSpan({ text: dayName(d.getDay()) });
    day.createSpan({ cls: "hg-wkdate", text: String(d.getDate()) });
  }
  header.createSpan({ cls: "hg-wkcorner hg-wkgoal", text: th($ => $.today.goal) });
  for (const { h, cells, target, achieved: initial } of rows) {
    let achieved = initial;
    const row = grid.createDiv({ cls: "hg-wkrow" });
    const color = opts.colorOf(h);
    if (color) row.style.setProperty("--hg-on", color);
    const name = row.createDiv({ cls: "hg-wkname" });
    setIcon(name.createSpan(), h.kind === "measure" ? "gauge" : h.isItems ? "list-checks" : "circle-check");
    name.createSpan({ text: h.name });
    const goal = createSpan({ cls: "hg-wkgoal" });
    const buttons: HTMLButtonElement[] = [];
    const updateGoal = () => {
      goal.setText(progress(achieved, target));
      goal.toggleClass("is-done", achieved >= target);
      if (achieved >= target) goal.setAttr("aria-label", th($ => $.goals.weeklyReached));
      else goal.removeAttribute("aria-label");
      cells.forEach((c, i) => buttons[i].toggleClass("is-rest", c.state === "none" && (!c.due || achieved >= target)));
    };
    for (const c of cells) {
      const open = c.state !== "future" && c.state !== "off";
      const cell = row.createEl("button", { cls: `hg-wkcell is-${c.state}`, attr: { type: "button", "data-date": c.ds } });
      if (c.ds === todayStr) cell.addClass("is-todaycell");
      buttons.push(cell);
      cell.disabled = !open;
      const marker = cell.createSpan({ cls: "hg-wkmark" });
      const value = c.text || (c.n ? `✓ ${c.n}` : "");
      if (value) { marker.setText(value); marker.addClass("has-value"); }
      else if (c.state === "on") setIcon(marker, "check");
      const detail = h.kind === "measure" && value ? fmtQty(h.entries.get(c.ds) ?? 0, h.unit) : value;
      const label = [h.name, dateLabel(toDate(c.ds), "full"), detail].filter(Boolean).join(" · ");
      cell.setAttr("aria-label", label);
      if (!open) continue;
      setTooltip(cell, label);
      cell.setAttr("aria-pressed", String(c.state === "on"));
      // Only the local projection changes before the guarded Markdown write succeeds.
      const paint = (on: boolean) => {
        const before = Math.min(target, achieved);
        c.state = on ? "on" : "none";
        achieved += on ? 1 : -1;
        done += Math.min(target, achieved) - before;
        cell.toggleClass("is-on", on);
        cell.toggleClass("is-none", !on);
        cell.setAttr("aria-pressed", String(on));
        marker.empty();
        if (on) setIcon(marker, "check");
        updateGoal();
        updateSummary();
      };
      cell.onclick = () => {
        if (cell.hasAttribute("aria-busy")) return;
        if (h.kind !== "check") void opts.onValue(h, c.ds);
        else if (h.isItems && c.state === "on" && opts.onItems) void opts.onItems(h, c.ds);
        else {
          const wasOn = c.state === "on";
          cell.setAttr("aria-busy", "true");
          paint(!wasOn);
          void opts.onCheck(h, c.ds).then(saved => {
            if (!saved) { paint(wasOn); cell.removeAttribute("aria-busy"); }
          });
        }
      };
      stopEditorGrab(cell);
    }
    row.appendChild(goal);
    updateGoal();
  }
}
