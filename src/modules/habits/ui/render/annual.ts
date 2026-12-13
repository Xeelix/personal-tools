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
  const saved = o.annualMonths?.get(key);
  let zoom = saved && saved >= monthKey(from) && saved <= monthKey(until) ? saved : "";
  const names = Array.from({ length: 7 }, (_, i) => dayName((ws + i) % 7));
  function switchMonth(next: string) {
    const previous = zoom;
    zoom = next;
    if (next) o.annualMonths?.set(key, next);
    else o.annualMonths?.delete(key);
    draw();
    root.querySelector<HTMLElement>(next ? ".hg-overview" : `[data-month="${previous}"]`)?.focus({ preventScroll: true });
  }
  root.addEventListener("keydown", e => {
    if (zoom && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); switchMonth(""); }
  });
  function draw() {
    root.empty();
    root.toggleClass("is-zoom", !!zoom);
    const chart = root.createDiv({ cls: "hg-chart" });
    const axes = chart.createDiv({ cls: "hg-axes" });
    const field = chart.createDiv({ cls: "hg-field" });
    const first = weekStartOf(from, ws);
    const column = (d: Date) => 1 + Math.round((weekStartOf(d, ws).getTime() - first.getTime()) / WEEK_MS);
    const weeks = column(until);
    const july = new Date(from.getFullYear(), 6, 1);
    const split = !zoom && from.getMonth() === 0 && until.getMonth() === 11 && from.getFullYear() === until.getFullYear();
    chart.toggleClass("can-split", split);
    chart.style.setProperty("--weeks", String(weeks));
    chart.style.setProperty("--half-weeks", String(Math.max(column(addDays(july, -1)), weeks - column(july) + 1)));
    if (zoom) {
      const back = chart.createEl("button", { cls: "hg-overview", text: `‹  ${th($ => $.calendar.overview)}  ·  ${monthName(Number(zoom.slice(5)))} ${zoom.slice(0, 4)}`, attr: { type: "button" } });
      back.addEventListener("click", () => switchMonth(""));
      for (const name of names) field.createSpan({ text: name });
    } else {
      for (let i = 0; i < (split ? 2 : 1); i++) {
        const axis = axes.createDiv({ cls: "hg-axis" });
        for (const name of names) axis.createSpan({ text: name });
      }
    }
    const footer = root.createDiv({ cls: "hg-key" });
    footer.toggleClass("is-routine", !!o.cellLabel);
    const legend = footer.createDiv({ cls: "hg-legend" });
    legend.createSpan({ text: th($ => $.record.notLogged) });
    legend.createSpan({ text: th($ => $.record.done) });
    legend.createSpan({ text: th($ => $.calendar.today) });
    const info = footer.createSpan({ cls: "hg-info" });
    const cells: HTMLElement[] = [];
    const columns = new Map<number, HTMLElement[]>();
    let previous = "", firstWeek = 0, rest = false;
    for (let date = from; date <= until; date = addDays(date, 1)) {
      const month = monthKey(date);
      if (zoom && month !== zoom) continue;
      const ds = fmt(date), col = column(date), day = (date.getDay() + 7 - ws) % 7;
      const second = split && date >= july;
      const place = (el: HTMLElement, row: number) => {
        el.style.setProperty("--col", String(col));
        el.style.setProperty("--row", String(row));
        if (second) {
          el.style.setProperty("--split-col", String(col - column(july) + 1));
          el.style.setProperty("--split-row", String(row + 8));
        }
      };
      if (previous !== month) {
        previous = month;
        firstWeek = col;
        if (!zoom) {
          const name = monthName(date.getMonth() + 1);
          const button = field.createEl("button", { cls: "hg-month-link", text: name, attr: { type: "button", "data-month": month, "aria-label": th($ => $.calendar.monthYear, { month: name, year: date.getFullYear() }) } });
          place(button, 1);
          button.style.setProperty("--span", String(Math.min(3, weeks - col + 1)));
          button.addEventListener("click", () => switchMonth(month));
        }
      }
      if (!day || date === from || (zoom && date.getDate() === 1)) {
        const top = weekStartOf(date, ws), goal = freqOfWeek(o.freqs, top);
        rest = goal > 0 && (counts.get(fmt(top)) ?? 0) >= goal;
      }
      const cell = field.createDiv({ cls: "hg-cell", attr: { "data-annual-date": ds } });
      if (zoom) {
        cell.setText(String(date.getDate()));
        cell.style.gridColumn = String(day + 1);
        cell.style.gridRow = String(col - firstWeek + 2);
      } else {
        place(cell, day + 2);
        if (!columns.has(col)) columns.set(col, []);
        columns.get(col)?.push(cell);
      }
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
    bindNavigation(field, axes, cells, info, legend, columns);
  }
  draw();
  return root;
}

function bindNavigation(field: HTMLElement, axes: HTMLElement, cells: HTMLElement[], info: HTMLElement, legend: HTMLElement, columns: Map<number, HTMLElement[]>) {
  const zoom = !columns.size;
  let current = cells.find(c => c.hasClass("is-date-focus")) ?? cells.at(-1);
  if (current) current.tabIndex = 0;
  const show = (cell?: HTMLElement) => {
    info.setText(cell?.getAttribute("aria-label") ?? "");
    legend.hidden = !!cell;
    for (const el of field.parentElement!.querySelectorAll(".is-hot")) el.removeClass("is-hot");
    if (!cell || zoom) return;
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
    const dx = zoom ? 1 : 7, dy = zoom ? 7 : 1;
    const steps: Record<string, number> = { ArrowRight: dx, ArrowLeft: -dx, ArrowDown: dy, ArrowUp: -dy };
    if (e.key === "Enter" || e.key === " ") current.click();
    else if (steps[e.key]) cells[cells.indexOf(current) + steps[e.key]]?.focus({ preventScroll: true });
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
}
