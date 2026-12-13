import { Platform } from "obsidian";
import type { CardOpts, CompactOpts } from "../../domain/types";
import { WEEK_MS } from "../../domain/constants";
import { addDays, fmt, monthKey, weekStartOf } from "../../domain/dates";
import { fmtQty } from "../../domain/format";
import { freqOfWeek, goalForMonth, isSchedDay, weekCounts } from "../../domain/stats";
import { dateParts, dayName, monthName, th } from "../../locale";
import { bindGridCheck, stopEditorGrab } from "../controls";
import { markDateFocus } from "./dateFocus";

type Options = CardOpts & Pick<CompactOpts, "cellLabel">;

// A swipe must not become a check. Never capture the pointer or redirect wheel events.
function guardMovement(root: HTMLElement) {
  stopEditorGrab(root);
  let start: PointerEvent | undefined;
  let moved = false;
  root.addEventListener("dragstart", e => e.preventDefault());
  root.addEventListener("pointerdown", e => { start = e; moved = false; });
  const track = (e: PointerEvent) => {
    if (start && start.pointerId === e.pointerId && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 4) moved = true;
  };
  root.addEventListener("pointermove", track);
  root.addEventListener("pointerup", e => { track(e); start = undefined; });
  root.addEventListener("pointercancel", () => { start = undefined; moved = true; });
  root.addEventListener("click", e => {
    if (moved && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}

function paintDay(cell: HTMLElement, date: Date, done: Set<string>, o: Options, rest: boolean) {
  const ds = fmt(date);
  const empty = th($ => $.record.notLogged);
  if (o.entries) {
    const v = o.entries.get(ds) || 0, goal = goalForMonth(o.monthGoals ?? {}, monthKey(date));
    if (v > 0) {
      cell.addClass("is-level");
      cell.style.setProperty("--hg-level", `${goal ? Math.round(34 + 66 * Math.min(1, v / goal)) : 100}%`);
    }
    if (o.onValue) {
      cell.addClass("is-clickable");
      cell.addEventListener("click", () => { void o.onValue?.(ds, v); });
    }
    const unit = o.unit ?? "";
    const details = { ...dateParts(date), amount: v ? fmtQty(v, unit) : empty };
    return o.cellLabel?.(ds, v) ?? (goal ? th($ => $.record.amountWithGoal, { ...details, goal: fmtQty(goal, unit) }) : th($ => $.record.dateAmount, details));
  }
  const on = done.has(ds);
  if (on) cell.addClass("is-on");
  else if (rest) cell.addClass("is-rest");
  bindGridCheck(cell, ds, o.onToggle);
  const status = on ? th($ => $.record.done) : rest ? th($ => $.goals.weeklyReached) : empty;
  const details = { ...dateParts(date), weekday: dayName(date.getDay()), status };
  const items = o.itemsOf?.(ds);
  return items?.length ? th($ => $.record.dateWeekdayWithItems, { ...details, items: items.join(", ") }) : th($ => $.record.dateWeekdayStatus, details);
}

export function renderAnnual(card: HTMLElement, from: Date, until: Date, done: Set<string>, o: Options, compact = false) {
  const root = card.createDiv({ cls: "hg-scroll is-year hg-annual" + (compact ? " hg-cg" : "") });
  guardMovement(root);
  const today = o.today ?? new Date(), now = fmt(today), ws = o.weekStart ?? 1;
  const counts = weekCounts(done, ws);
  const key = o.gridKey ?? "";
  root.dataset.annualKey = key;
  if (Platform.isMobile) o = { ...o, onToggle: null, onValue: null };
  const names = Array.from({ length: 7 }, (_, i) => dayName((ws + i) % 7));
  const chart = root.createDiv({ cls: "hg-chart" });
  const axes = chart.createDiv({ cls: "hg-axes" });
  const field = chart.createDiv({ cls: "hg-field" });
  const first = weekStartOf(from, ws);
  const column = (d: Date) => 1 + Math.round((weekStartOf(d, ws).getTime() - first.getTime()) / WEEK_MS);
  const weeks = column(until);
  chart.style.setProperty("--weeks", String(weeks));
  if (!compact) {
    const axis = axes.createDiv({ cls: "hg-axis" });
    for (const name of names) axis.createSpan({ text: name });
  }
  const info = root.createDiv({ cls: "hg-info" });
  const cells: HTMLElement[] = [];
  const columns = new Map<number, HTMLElement[]>();
  let previous = "", rest = false;
  for (let date = from; date <= until; date = addDays(date, 1)) {
    const month = monthKey(date);
    const ds = fmt(date), col = column(date), day = (date.getDay() + 7 - ws) % 7;
    const place = (el: HTMLElement, row: number) => {
      el.style.setProperty("--col", String(col));
      el.style.setProperty("--row", String(row));
    };
    if (previous !== month) {
      previous = month;
      if (!compact) {
        const name = monthName(date.getMonth() + 1);
        const button = field.createEl("button", { cls: "hg-month-link", text: name, attr: { type: "button", "data-month": month, "aria-label": th($ => $.calendar.monthYear, { month: name, year: date.getFullYear() }) } });
        place(button, 1);
        button.style.setProperty("--span", String(Math.min(3, weeks - col + 1)));
        button.addEventListener("click", () => { void o.onMonth?.(date); });
      }
    }
    if (!day || date === from) {
      const top = weekStartOf(date, ws), goal = freqOfWeek(o.freqs, top);
      rest = goal > 0 && (counts.get(fmt(top)) ?? 0) >= goal;
    }
    const cell = field.createDiv({ cls: "hg-cell", attr: { "data-annual-date": ds } });
    place(cell, day + 2);
    if (!columns.has(col)) columns.set(col, []);
    columns.get(col)?.push(cell);
    markDateFocus(cell, ds, o.focusDay);
    if (isSchedDay(o.freqsRaw, o.days, date, today, ws)) cell.addClass("is-sched");
    if (ds === now) cell.addClass("is-today");
    if (ds > now) {
      cell.addClass("is-planned");
      cell.setAttr("aria-label", th($ => $.record.dateStatus, { ...dateParts(date), status: th($ => $.challenge.upcoming) }));
      continue;
    }
    cell.setAttr("aria-label", paintDay(cell, date, done, o, rest));
    if (cell.hasClass("is-clickable")) {
      cell.setAttr("role", "button");
      cell.tabIndex = -1;
      cells.push(cell);
    }
  }
  bindNavigation(field, axes, cells, info, columns);
  return root;
}

function bindNavigation(field: HTMLElement, axes: HTMLElement, cells: HTMLElement[], info: HTMLElement, columns: Map<number, HTMLElement[]>) {
  let current = cells.find(c => c.hasClass("is-date-focus")) ?? cells.at(-1);
  if (current) current.tabIndex = 0;
  const show = (cell?: HTMLElement) => {
    const text = cell?.getAttribute("aria-label") ?? "";
    info.setText(text);
    const total = field.closest(".hg-summary")?.querySelector<HTMLElement>(".hg-ctotal");
    if (total) {
      total.dataset.total ??= total.textContent ?? "";
      total.setText(text || total.dataset.total);
    }
    for (const el of field.parentElement!.querySelectorAll(".is-hot")) el.removeClass("is-hot");
    if (!cell) return;
    const row = Number(cell.style.getPropertyValue("--row"));
    for (const axis of axes.children) axis.children[row - 2]?.addClass("is-hot");
    field.querySelector(`[data-month="${cell.dataset.annualDate?.slice(0, 7)}"]`)?.addClass("is-hot");
    const col = cell.style.getPropertyValue("--col");
    for (const c of columns.get(Number(col)) ?? []) c.addClass("is-hot");
  };
  field.addEventListener("pointerover", e => show((e.target as HTMLElement).hasClass("hg-cell") ? e.target as HTMLElement : undefined));
  field.addEventListener("pointerleave", () => show());
  field.addEventListener("focusout", () => show());
  field.addEventListener("focusin", e => {
    const cell = e.target as HTMLElement;
    if (!cell.hasClass("hg-cell")) return;
    if (current) current.tabIndex = -1;
    current = cell;
    current.tabIndex = 0;
    show(cell);
  });
  field.addEventListener("keydown", e => {
    if (!current || e.target !== current) return;
    const dx = 7, dy = 1;
    const steps: Record<string, number> = { ArrowRight: dx, ArrowLeft: -dx, ArrowDown: dy, ArrowUp: -dy };
    if (e.key === "Enter" || e.key === " ") current.click();
    else if (steps[e.key]) cells[cells.indexOf(current) + steps[e.key]]?.focus({ preventScroll: true });
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
}
