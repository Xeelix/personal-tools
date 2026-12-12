import { Notice, Modal } from "obsidian";
import type { App } from "obsidian";
import type { Habits } from "../../habits";
import type { Habit } from "../../domain/types";
import { dateParts, dateLabel, th, unitLabel } from "../../locale";
import { addDays, fmt, toDate } from "../../domain/dates";
import { fmtDur, fmtNum, splitHM } from "../../domain/format";
import { goalForMonth } from "../../domain/stats";
import { UNIT_HOURS } from "../../domain/constants";

export class RecordModal extends Modal {
  plugin: Habits;
  date: Date;
  private alive = false;
  private revision = 0;
  constructor(app: App, plugin: Habits, date: Date, private folder: string) {
    super(app);
    this.plugin = plugin;
    this.date = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }
  onOpen() {
    this.alive = true;
    this.titleEl.setText(th($ => $.record.title));
    this.modalEl.addClass("hg-record-modal");
    void this.plugin.run(() => this.draw());
  }
  async draw() {
    const { contentEl } = this;
    const version = ++this.revision;
    const habits = ((await this.plugin.loadHabits(this.folder)) || []).filter(h => !h.archived);
    if (!this.alive || !this.plugin.active || version !== this.revision) return;
    const ds = fmt(this.date);
    const today = new Date();
    contentEl.empty();

    const dates = contentEl.createDiv({ cls: "hg-rdates" });
    const quick: [string, number][] = [[th($ => $.calendar.today), 0], [th($ => $.calendar.yesterday), -1], [th($ => $.calendar.twoDaysAgo), -2]];
    for (const [label, off] of quick) {
      const d = addDays(today, off);
      const b = dates.createEl("button", { text: label, cls: fmt(d) === ds ? "mod-cta" : "" });
      b.addEventListener("click", () => { this.date = d; void this.plugin.run(() => this.draw()); });
    }
    const picker = dates.createEl("input", { type: "date" });
    picker.value = ds;
    picker.max = fmt(today);
    picker.addEventListener("change", () => { if (picker.value) { this.date = toDate(picker.value); void this.plugin.run(() => this.draw()); } });
    contentEl.createDiv({ cls: "hg-rdate", text: dateLabel(this.date, "full") });

    if (!habits.length) { contentEl.createDiv({ cls: "hg-empty", text: th($ => $.habit.empty) }); return; }

    const changes = new Map<Habit, boolean | number>();
    const list = contentEl.createDiv({ cls: "hg-rlist" });
    for (const h of habits) {
      const row = list.createDiv({ cls: "hg-rrow" });
      if (h.color) row.style.setProperty("--hg-on", h.color);
      row.createSpan({ cls: "hg-dot is-done" });
      row.createSpan({ cls: "hg-rname", text: h.name });
      if (h.kind === "check") {
        const cb = row.createEl("input", { type: "checkbox" });
        cb.checked = h.set.has(ds);
        cb.addEventListener("change", () => changes.set(h, cb.checked));
      } else {
        const g = goalForMonth(h.monthGoals, ds.slice(0, 7));
        const v = h.entries.get(ds) || 0;
        if (h.unit === UNIT_HOURS) {
          const [H, M] = splitHM(v);
          const hIn = row.createEl("input", { type: "number", attr: { min: "0", step: "1", inputmode: "numeric" } });
          hIn.addClass("hg-rnum");
          row.createSpan({ cls: "hg-modal-unit", text: th($ => $.units.hours) });
          const mIn = row.createEl("input", { type: "number", attr: { min: "0", max: "59", step: "1", inputmode: "numeric" } });
          mIn.addClass("hg-rnum");
          row.createSpan({ cls: "hg-modal-unit", text: g ? th($ => $.record.unitWithGoal, { unit: th($ => $.units.minutes), goal: fmtDur(g) }) : th($ => $.units.minutes) });
          if (v) { hIn.value = String(H); mIn.value = String(M); }
          hIn.placeholder = "0"; mIn.placeholder = "0";
          const upd = () => changes.set(h, (parseInt(hIn.value, 10) || 0) + (parseInt(mIn.value, 10) || 0) / 60);
          hIn.addEventListener("input", upd); mIn.addEventListener("input", upd);
        } else {
          const input = row.createEl("input", { type: "number", attr: { step: "any", min: "0", inputmode: "decimal" } });
          input.addClass("hg-rnum");
          if (v) input.value = String(v);
          input.placeholder = "0";
          input.addEventListener("input", () => changes.set(h, parseFloat(input.value) || 0));
          row.createSpan({ cls: "hg-modal-unit", text: g ? th($ => $.record.unitWithGoal, { unit: unitLabel(h.unit), goal: fmtNum(g) }) : unitLabel(h.unit) });
        }
      }
    }

    const btns = contentEl.createDiv({ cls: "hg-modal-btns" });
    btns.createEl("button", { text: th($ => $.ui.close) }).addEventListener("click", () => this.close());
    const ok = btns.createEl("button", { cls: "mod-cta", text: th($ => $.ui.save) });
    const save = async () => {
      for (const [h, val] of changes) {
        if (!this.alive || !this.plugin.active || version !== this.revision) return;
        if (h.kind === "check") { if (typeof val === "boolean" && val !== h.set.has(ds)) await this.plugin.recordCheck(h, ds, val, false); }
        else if (typeof val === "number" && val !== (h.entries.get(ds) || 0)) await this.plugin.recordValue(h, ds, val);
      }
      new Notice(th($ => $.record.saved, dateParts(this.date)));
      this.close();
    };
    ok.addEventListener("click", () => {
      if (ok.disabled) return;
      for (const field of Array.from(list.querySelectorAll<HTMLInputElement>("input[type=number]"))) if (!field.reportValidity()) return;
      ok.disabled = true;
      void this.plugin.run(save).finally(() => { ok.disabled = false; });
    });
  }
  onClose() { this.alive = false; this.revision++; this.contentEl.empty(); }
}
