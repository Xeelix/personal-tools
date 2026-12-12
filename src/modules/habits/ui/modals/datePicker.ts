import { App, Modal } from "obsidian";
import { addDays, fmt, toDate, weekStartOf } from "../../domain/dates";
import { dateLabel, dayName, monthName, th } from "../../locale";

export const FIRST_PICKER_YEAR = 1900;

export class HabitDatePicker extends Modal {
  private cursor: Date;
  private choosingPeriod = false;

  constructor(app: App, private selected: string, private today: string, private weekStart: number, private pick: (date: string) => void) {
    super(app);
    this.cursor = toDate(selected);
  }

  onOpen() {
    this.setTitle(th($ => $.calendar.pickDate));
    this.modalEl.addClass("hg-date-modal");
    this.contentEl.addClass("hg-date-calendar");
    this.draw("day");
  }

  onClose() { this.contentEl.empty(); }

  private available(date: Date) { return date.getFullYear() >= FIRST_PICKER_YEAR && fmt(date) <= this.today; }

  private draw(focus: "day" | "year" | "period" | "previous" | "next") {
    const el = this.contentEl;
    el.empty();
    const year = this.cursor.getFullYear(), month = this.cursor.getMonth();
    const now = toDate(this.today);
    const start = new Date(year, month, 1);
    const moveMonth = (delta: number) => {
      const dest = new Date(year, month + delta, 1);
      if (!this.available(dest)) return;
      this.cursor = dest;
      this.draw(delta < 0 ? "previous" : "next");
    };
    const header = el.createDiv({ cls: "hg-date-header" });
    const previous = header.createEl("button", { text: "‹", attr: { type: "button", "aria-label": th($ => $.calendar.pickPreviousMonth) } });
    previous.disabled = year === FIRST_PICKER_YEAR && month === 0;
    previous.onclick = () => moveMonth(-1);
    const period = header.createEl("button", { cls: "hg-date-period", text: th($ => $.calendar.monthYear, { year, month: monthName(month + 1) }), attr: { type: "button", "aria-expanded": String(this.choosingPeriod) } });
    period.onclick = () => { this.choosingPeriod = !this.choosingPeriod; this.draw(this.choosingPeriod ? "year" : "period"); };
    const next = header.createEl("button", { text: "›", attr: { type: "button", "aria-label": th($ => $.calendar.pickNextMonth) } });
    next.disabled = !this.available(new Date(year, month + 1, 1));
    next.onclick = () => moveMonth(1);
    if (this.choosingPeriod) {
      const row = el.createDiv({ cls: "hg-date-header hg-date-quick" });
      const y = row.createEl("select", { cls: "dropdown hg-date-year", attr: { "aria-label": th($ => $.calendar.pickYear) } });
      for (let n = now.getFullYear(); n >= FIRST_PICKER_YEAR; n--) y.createEl("option", { value: String(n), text: String(n) });
      y.value = String(year);
      y.onchange = () => { const n = Number(y.value); this.cursor = new Date(n, n === now.getFullYear() ? Math.min(month, now.getMonth()) : month, 1); this.draw("year"); };
      const m = row.createEl("select", { cls: "dropdown", attr: { "aria-label": th($ => $.calendar.pickMonth) } });
      for (let n = 0; n <= (year === now.getFullYear() ? now.getMonth() : 11); n++) m.createEl("option", { value: String(n), text: monthName(n + 1) });
      m.value = String(month);
      m.onchange = () => { this.cursor = new Date(year, Number(m.value), 1); this.choosingPeriod = false; this.draw("day"); };
      if (focus === "year") y.focus();
    }
    const grid = el.createDiv({ cls: "hg-date-grid" });
    for (let i = 0; i < 7; i++) grid.createSpan({ cls: "hg-date-dow", text: dayName((this.weekStart + i) % 7) });
    const first = weekStartOf(start, this.weekStart);
    let target: HTMLButtonElement | undefined;
    for (let i = 0; i < 42; i++) {
      const date = addDays(first, i);
      if (date.getMonth() !== month) { grid.createSpan(); continue; }
      const ds = fmt(date);
      const button = grid.createEl("button", { text: String(date.getDate()), attr: { type: "button", "data-date": ds, "aria-label": dateLabel(date, "full"), "aria-pressed": String(ds === this.selected) } });
      button.disabled = !this.available(date);
      if (ds === this.today) button.setAttr("aria-current", "date");
      button.tabIndex = ds === fmt(this.cursor) ? 0 : -1;
      if (button.tabIndex === 0) target = button;
      button.onclick = () => { if (this.available(date)) { this.close(); this.pick(ds); } };
      button.onkeydown = (e) => {
        const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        const step = steps[e.key];
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        const dest = addDays(date, step);
        if (!this.available(dest)) return;
        this.cursor = dest;
        this.draw("day");
      };
    }
    if (focus === "day") (target || period).focus();
    if (focus === "period") period.focus();
    if (focus === "previous") (previous.disabled ? period : previous).focus();
    if (focus === "next") (next.disabled ? period : next).focus();
  }
}
