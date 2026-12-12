import type { Habit, TodayOpts } from "../types";
import { dateLabel, dayName, th, unitLabel, weekRangeLabel } from "../locale";
import { addDays, fmt, toDate, weekMonthKey, weekStartOf } from "../dates";
import { fmtDurShort, fmtNum } from "../format";
import { goalForMonth, habitStart, scheduleAt } from "../stats";
import { stopEditorGrab } from "../ui";
import { setIcon } from "obsidian";
import { UNIT_HOURS } from "../constants";

export function dueOn(h: Habit, date: Date, weekStart: number, done: boolean) {
  if (done) return true;
  if (!h.days || !Object.keys(h.days).length) return true;
  const sc = scheduleAt(h.freqsRaw, h.days, weekMonthKey(weekStartOf(date, weekStart)));
  return !(sc && sc.days) || sc.days.includes(date.getDay());
}

export interface WeekCell { ds: string; state: "future" | "off" | "on" | "partial" | "none"; text?: string; due?: boolean; n?: number }

import { FIRST_PICKER_YEAR } from "../modals/datePicker";

export function doneOf(h: Habit, ds: string) {
  return h.kind === "check" ? h.set.has(ds) : (h.entries.get(ds) || 0) >= (goalForMonth(h.monthGoals, ds.slice(0, 7)) || 0.0001);
}
export function recOf(h: Habit, ds: string) {
  return h.kind === "check" ? h.set.has(ds) : (h.entries.get(ds) || 0) > 0;
}
export function startedBy(h: Habit, ds: string, todayStr: string) {
  if (ds >= todayStr) return true;
  const start = habitStart(h);
  return !!start && start <= ds;
}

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

function cellAmount(h: Habit, v: number) {
  return h.kind === "measure" && h.unit === UNIT_HOURS ? fmtDurShort(v) : fmtNum(Math.round(v * 10) / 10);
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
        text = cellAmount(h, v);
      }
    }
    return { ds, state, text, due, n };
  });
}

function addFold(parent: HTMLElement, opts: TodayOpts) {
  const b = parent.createEl("button", { cls: "hg-yearbtn hg-todayfold" });
  setIcon(b, opts.collapsed ? "chevron-right" : "chevron-down");
  b.setAttr("aria-label", opts.collapsed ? th($ => $.ui.expand) : th($ => $.ui.collapse));
  b.addEventListener("click", () => { void opts.onCollapse?.(); });
  stopEditorGrab(b);
}

function todayTabs(parent: HTMLElement, mode: "day" | "week", onMode: (m: "day" | "week") => unknown) {
  const tabs = parent.createDiv({ cls: "hg-tabs" });
  for (const [m, label] of [["day", th($ => $.calendar.day)], ["week", th($ => $.calendar.week)]] as ["day" | "week", string][]) {
    const t = tabs.createSpan({ cls: "hg-tab" + (m === mode ? " is-on" : ""), text: label });
    if (m !== mode) t.addEventListener("click", () => { void onMode(m); });
    stopEditorGrab(t);
  }
}

function renderWeekBar(box: HTMLElement, habits: Habit[], today: Date, opts: TodayOpts) {
  const weekStart = opts.weekStart == null ? 1 : opts.weekStart;
  const todayStr = fmt(today);
  const ws = weekStartOf(toDate(opts.selected), weekStart);
  const body = box.createDiv({ cls: "hg-weekbody" });
  const draw = () => {
    body.empty();
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(ws, i));
    const rows = habits.filter((h: Habit) => weekHasHabit(h, ws, todayStr)).map((h: Habit) => {
      const cells = weekCellsOf(h, days, todayStr, weekStart);
      const target = weekTargetOf(h, ws);
      const achieved = cells.filter((c) => c.state === "on").length;
      return { h, cells, target, achieved };
    });

    const head = body.createDiv({ cls: "hg-todayhead" });
    dateNav(head, todayStr, opts, 7);

    const side = head.createSpan({ cls: "hg-todayright" });
    if (opts.onCollapse) addFold(side, opts);
    if (opts.onMode) todayTabs(side, "week", opts.onMode);
    let due = 0, done = 0;
    for (const r of rows) { due += r.target; done += Math.min(r.achieved, r.target); }
    side.createSpan({ cls: "hg-todaycount", text: `${done}/${due}` });

    if (!rows.length) { body.createSpan({ cls: "hg-todayempty", text: th($ => $.today.emptyWeek) }); return; }
    const grid = body.createDiv({ cls: "hg-wkgrid" });
    grid.style.gridTemplateRows = `repeat(${rows.length + 1}, auto)`;
    const highlight = grid.createDiv({ cls: "hg-wkselection", attr: { "aria-hidden": "true" } });
    highlight.style.gridColumn = `${days.findIndex(d => fmt(d) === opts.selected) + 2} / span 1`;
    highlight.style.gridRow = `1 / span ${rows.length + 1}`;
    grid.createDiv({ cls: "hg-wkcorner" });
    for (const d of days) {
      const ds = fmt(d);
      const c = grid.createEl("button", { cls: "hg-wkday" + (ds === todayStr ? " is-today" : ""), attr: { type: "button", "aria-label": dateLabel(d, "full"), "aria-pressed": String(ds === opts.selected) } });
      c.disabled = ds > todayStr || d.getFullYear() < FIRST_PICKER_YEAR;
      c.onclick = () => opts.onDate(ds, "picker");
      c.createDiv({ cls: "hg-wkdow", text: dayName(d.getDay()) });
      c.createDiv({ cls: "hg-wkdate", text: String(d.getDate()) });
    }
    grid.createDiv({ cls: "hg-wkcorner" });
    for (const { h, cells, target, achieved } of rows) {
      const complete = achieved >= target;
      const color = opts.colorOf(h);
      const paint = <T extends HTMLElement>(el: T): T => { if (color) el.style.setProperty("--hg-on", color); return el; };
      const nameEl = paint(grid.createDiv({ cls: "hg-wkname", text: h.name }));
      nameEl.setAttr("aria-label", h.name);
      for (const c of cells) {
        const open = c.state !== "future" && c.state !== "off";
        const cell = paint(grid.createDiv({
          cls: `hg-wkcell is-${c.state}` + (open && !c.due ? " is-rest" : "") + (c.ds === todayStr ? " is-todaycell" : "") + (complete && c.state === "none" ? " is-dim" : ""),
        }));

        if (c.text) cell.setText(c.text); else if (c.state === "on") cell.setText(c.n ? `✓ ${c.n}` : "✓");
        cell.setAttr("aria-label", `${h.name} · ${dateLabel(toDate(c.ds), "full")}`);
        if (open) {
          cell.addEventListener("click", () => {
            if (h.kind !== "check") void opts.onValue(h, c.ds);
            else if (h.isItems && c.state === "on" && opts.onItems) void opts.onItems(h, c.ds);
            else void opts.onCheck(h, c.ds);
          });
          stopEditorGrab(cell);
        }
      }
      const goal = paint(grid.createDiv({ cls: "hg-wkgoal" + (complete ? " is-done" : ""), text: `${achieved}/${target}` }));
      if (complete) goal.setAttr("aria-label", th($ => $.goals.weeklyReached));
    }
  };
  draw();
}

function dateNav(head: HTMLElement, today: string, opts: TodayOpts, step: number) {
  const nav = head.createSpan({ cls: "hg-todaynav" });
  const date = toDate(opts.selected);
  const onCalendar = (key: string, text: string, label: string, action: () => void) => {
    const b = nav.createEl("button", { text, cls: `hg-yearbtn hg-date-${key}`, attr: { type: "button", "aria-label": label, "data-hg-date-focus": key } });
    b.onclick = action;
    stopEditorGrab(b);
    return b;
  };
  const prev = addDays(date, -step), upcoming = addDays(date, step);
  onCalendar("prev", "‹", step === 1 ? th($ => $.calendar.previousDay) : th($ => $.calendar.previousWeek), () => opts.onDate(fmt(prev), "prev")).disabled = prev.getFullYear() < FIRST_PICKER_YEAR;
  const weekStart = weekStartOf(date, opts.weekStart ?? 1);
  const pickerLabel = step === 7 ? weekRangeLabel(weekStart, addDays(weekStart, 6)) : dateLabel(date, date.getFullYear() === toDate(today).getFullYear() ? "weekday" : "full");
  const picker = onCalendar("picker", `${pickerLabel} ▾`, `${th($ => $.calendar.pickDate)}: ${pickerLabel}`, () => opts.onPickDate(opts.selected));
  picker.addClass("hg-pick-date");
  picker.setAttr("aria-haspopup", "dialog");
  onCalendar("next", "›", step === 1 ? th($ => $.calendar.nextDay) : th($ => $.calendar.nextWeek), () => opts.onDate(fmt(upcoming) > today ? today : fmt(upcoming), "next")).disabled = step === 1 ? opts.selected >= today : fmt(weekStartOf(upcoming, opts.weekStart ?? 1)) > today;
  const now = th($ => $.calendar.today);
  onCalendar("now", now, now, () => opts.onDate(today, "picker")).disabled = opts.selected === today;
}

export function renderTodayBar(parent: HTMLElement, habits: Habit[], today: Date, opts: TodayOpts) {
  const weekStart = opts.weekStart == null ? 1 : opts.weekStart;
  const todayStr = fmt(today);
  const box = parent.createDiv({ cls: "hg-todaybar" + (opts.collapsed ? " is-collapsed" : "") });
  if (opts.mode === "week") { renderWeekBar(box, habits, today, opts); return; }
  const ds = opts.selected;
  const date = toDate(ds);
  const list = habits.filter((h) => startedBy(h, ds, todayStr) && dueOn(h, date, weekStart, recOf(h, ds)));
  const page = box.createDiv({ cls: "hg-todaypage hg-day-content", attr: { "data-date": ds } });
  const head = page.createDiv({ cls: "hg-todayhead" });
  dateNav(head, todayStr, opts, 1);
  const side = opts.onMode || opts.onCollapse ? head.createSpan({ cls: "hg-todayright" }) : head;
  if (opts.onCollapse) addFold(side, opts);
  if (opts.onMode) todayTabs(side, "day", opts.onMode);
  const rkey = (h: Habit) => { const k = (h.routine || "").normalize("NFC"); return k && opts.routines?.has(k) ? k : ""; };
  type Item = { h: Habit } | { routine: string; kids: Habit[] };
  const items: Item[] = [];
  const seen = new Set<string>();
  for (const h of list) {
    const k = rkey(h);
    if (!k) items.push({ h });
    else if (!seen.has(k)) { seen.add(k); items.push({ routine: k, kids: list.filter((x: Habit) => rkey(x) === k) }); }
  }
  const itemDone = (it: Item) => ("h" in it ? doneOf(it.h, ds) : it.kids.every((x: Habit) => doneOf(x, ds)));
  side.createSpan({ cls: "hg-todaycount", text: `${items.filter(itemDone).length}/${items.length}` });

  const lst = page.createDiv({ cls: "hg-todaylist" });
  if (!list.length) lst.createSpan({ cls: "hg-todayempty", text: th($ => $.today.emptyDay) });
  const drawHabit = (box: HTMLElement, h: Habit) => {
    const item = box.createDiv({ cls: "hg-titem" });
    const color = opts.colorOf(h);
    if (color) item.style.setProperty("--hg-on", color);
    if (h.kind === "check") {
      const on = h.set.has(ds);
      const b = item.createDiv({ cls: "hg-tbtn" + (on ? " is-on" : "") });
      b.createSpan({ cls: "hg-tcheck", text: on ? "✓" : "" });
      b.createSpan({ text: h.name });
      const n = h.isItems && h.items ? (h.items.get(ds) || []).length : 0;
      if (n) b.createSpan({ cls: "hg-tval", text: String(n) });
      b.addEventListener("click", () => { void (h.isItems && on && opts.onItems ? opts.onItems(h, ds) : opts.onCheck(h, ds)); });
      stopEditorGrab(b);
    } else {
      const v = h.entries.get(ds) || 0;
      const g = goalForMonth(h.monthGoals, ds.slice(0, 7));
      const on = v > 0 && (!g || v >= g);
      const b = item.createDiv({ cls: "hg-tbtn is-measure" + (on ? " is-on" : v > 0 ? " is-partial" : "") });
      b.createSpan({ text: h.name });
      b.createSpan({ cls: "hg-tval", text: h.unit === UNIT_HOURS ? `${fmtDurShort(v)}${g ? " / " + fmtDurShort(g) : ""}` : `${fmtNum(v)}${g ? "/" + fmtNum(g) : ""}${h.unit ? " " + unitLabel(h.unit, g || v) : ""}` });
      b.addEventListener("click", () => { void opts.onValue(h, ds); });
      stopEditorGrab(b);
    }
  };
  const open: string[] = [];
  for (const it of items) {
    if ("h" in it) { drawHabit(lst, it.h); continue; }
    const nDone = it.kids.filter((x: Habit) => doneOf(x, ds)).length;
    const isOpen = opts.routineOpen ? opts.routineOpen(it.routine) : true;
    if (isOpen) open.push(it.routine);
    const item = lst.createDiv({ cls: "hg-titem hg-troutine" });
    const color = opts.routines?.get(it.routine);
    if (color) item.style.setProperty("--hg-on", color);
    const all = nDone === it.kids.length;
    const b = item.createDiv({ cls: "hg-tbtn" + (all ? " is-on" : nDone ? " is-partial" : "") });
    b.createSpan({ cls: "hg-tcheck", text: all ? "✓" : "" });
    b.createSpan({ text: it.routine });
    b.createSpan({ cls: "hg-tval", text: `${nDone}/${it.kids.length}` });
    b.createSpan({ cls: "hg-tfold", text: isOpen ? "▴" : "▾" });
    b.setAttr("aria-label", isOpen ? th($ => $.ui.collapse) : th($ => $.ui.expand));
    b.addEventListener("click", () => { void opts.onRoutineToggle?.(it.routine); });
    stopEditorGrab(b);
  }
  for (const name of open) {
    const it = items.find((x: Item): x is { routine: string; kids: Habit[] } => "routine" in x && x.routine === name);
    if (!it) continue;
    const box = lst.createDiv({ cls: "hg-trkids" });
    const color = opts.routines?.get(name);
    if (color) box.style.setProperty("--hg-on", color);
    box.createSpan({ cls: "hg-trname", text: name });
    for (const h of it.kids) drawHabit(box, h);
  }
}
