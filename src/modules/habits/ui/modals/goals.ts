import { Modal } from "obsidian";
import type { App } from "obsidian";
import type { MonthDays, MonthMap } from "../../domain/types";
import { UNIT_HOURS, WD_ORDER } from "../../domain/constants";
import { monthName, dayName, th, unitLabel } from "../../locale";
import { monthKey, pad } from "../../domain/dates";
import { daysLabel, fmtNum, fmtQty, splitHM } from "../../domain/format";
import { goalForMonth, scheduleAt } from "../../domain/stats";
import { iconifyNav } from "../controls";

export interface GoalsModalOptions {
  name: string; unit: string; year: number; explicit?: MonthMap; freqs?: MonthMap; days?: MonthDays;
  measure?: boolean; color?: string; onSave: (work: MonthMap, fwork: MonthMap, dwork: MonthDays) => void | Promise<void>;
}

export class GoalsModal extends Modal {
  private name: string; private unit: string; private year: number; private color?: string;
  private onSave: GoalsModalOptions["onSave"];
  private measure: boolean;
  private work: MonthMap = {}; private fwork: MonthMap = {}; private dwork: MonthDays = {};
  private sel: string | null = null;
  constructor(app: App, o: GoalsModalOptions) {
    super(app);
    this.name = o.name; this.unit = o.unit; this.year = o.year; this.color = o.color; this.onSave = o.onSave;
    this.measure = o.measure !== false;
    for (const [k, v] of Object.entries(o.explicit || {})) this.work[String(k)] = Number(v);
    for (const [k, v] of Object.entries(o.freqs || {})) this.fwork[String(k)] = Number(v);
    for (const [k, v] of Object.entries(o.days || {})) this.dwork[String(k)] = [...v];
  }
  onOpen() {
    this.titleEl.setText(th($ => $.goals.habitHeading, { name: this.name }));
    this.modalEl.addClass("hg-goals-modal");
    if (this.color) this.modalEl.style.setProperty("--hg-on", this.color);
    const cur = monthKey(new Date());
    if (cur.startsWith(`${this.year}-`)) this.sel = cur;
    this.draw();
  }
  scheduleText(key: string) {
    const sc = scheduleAt(this.fwork, this.dwork, key);
    if (!sc || (!sc.days && !sc.n)) return th($ => $.goals.daily);
    return sc.days ? daysLabel(sc.days) : th($ => $.goals.weeklyFrequency, { count: sc.n ?? 0 });
  }
  hasEarlier(key: string) {
    const keys = [...Object.keys(this.fwork), ...Object.keys(this.dwork), ...Object.keys(this.work)];
    return keys.some((k) => k < key);
  }
  draw() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("p", { cls: "hg-modal-desc", text: th($ => $.goals.monthSelectionHint) });

    const nav = contentEl.createDiv({ cls: "hg-yearnav hg-goals-nav" });
    const prev = nav.createEl("button", { cls: "hg-yearbtn", text: "‹" });
    nav.createSpan({ cls: "hg-year", text: `${this.year}` });
    const next = nav.createEl("button", { cls: "hg-yearbtn", text: "›" });
    prev.setAttr("aria-label", th($ => $.calendar.previousYear));
    next.setAttr("aria-label", th($ => $.calendar.nextYear));
    prev.addEventListener("click", () => { this.year--; this.sel = null; this.draw(); });
    next.addEventListener("click", () => { this.year++; this.sel = null; this.draw(); });

    const cur = monthKey(new Date());
    const merged: MonthMap = this.work;
    const grid = contentEl.createDiv({ cls: "hg-gt-grid" });
    for (let m = 1; m <= 12; m++) {
      const key = `${this.year}-${pad(m)}`;
      const own = this.fwork[key] != null || this.dwork[key] != null || this.work[key] != null;
      const tile = grid.createEl("button", { cls: "hg-gt" + (own ? " is-set" : "") + (key === this.sel ? " is-sel" : "") + (key === cur ? " is-now" : "") });
      tile.createDiv({ cls: "hg-gt-m", text: key === cur ? th($ => $.goals.currentMonth, { month: monthName(m) }) : monthName(m) });
      tile.createDiv({ cls: "hg-gt-v", text: this.scheduleText(key) });
      const goal = this.measure ? goalForMonth(merged, key) : 0;
      if (goal) tile.createDiv({ cls: "hg-gt-g", text: fmtQty(goal, this.unit) });
      tile.createDiv({ cls: "hg-gt-s", text: own ? th($ => $.goals.explicit) : this.hasEarlier(key) ? th($ => $.goals.inherited) : th($ => $.goals.default) });
      tile.addEventListener("click", () => { this.sel = key === this.sel ? null : key; this.draw(); });
    }
    if (this.sel) this.drawPanel(contentEl, this.sel, merged);
    iconifyNav(contentEl);

    const btns = contentEl.createDiv({ cls: "hg-modal-btns" });
    btns.createEl("button", { text: th($ => $.ui.cancel) }).addEventListener("click", () => this.close());
    const ok = btns.createEl("button", { cls: "mod-cta", text: th($ => $.ui.save) });
    ok.addEventListener("click", () => {
      const active = contentEl.querySelector("input:focus");
      if (active?.instanceOf(HTMLElement)) active.blur();
      this.close();
      void this.onSave(this.work, this.fwork, this.dwork);
    });
  }
  drawPanel(parent: HTMLElement, key: string, merged: MonthMap) {
    const panel = parent.createDiv({ cls: "hg-gt-panel" });
    const [sy, sm] = key.split("-").map(Number);
    panel.createDiv({ cls: "hg-gt-ptitle", text: th($ => $.calendar.monthYear, { year: sy, month: monthName(sm) }) });

    panel.createDiv({ cls: "hg-gt-lab", text: th($ => $.goals.timesPerWeek) });
    const ownD = this.dwork[key] != null;
    const ownF = this.fwork[key] != null || ownD;
    const prevKeys = [...new Set([...Object.keys(this.fwork), ...Object.keys(this.dwork)])].filter((k) => k < key).sort();
    const prevSch = prevKeys.length ? scheduleAt(this.fwork, this.dwork, prevKeys[prevKeys.length - 1]) : null;
    const prevText = (!prevSch || (!prevSch.days && !prevSch.n)) ? th($ => $.goals.daily) : (prevSch.days ? daysLabel(prevSch.days) : th($ => $.goals.weeklyFrequency, { count: prevSch.n ?? 0 }));
    const chips = panel.createDiv({ cls: "hg-nh-chips" });
    const chip = (label: string, on: boolean, fn: () => void) => {
      const c = chips.createEl("button", { cls: "hg-nh-chip" + (on ? " is-on" : ""), text: label });
      c.addEventListener("click", fn);
    };
    chip(th($ => $.goals.inheritedGoal, { goal: prevText }), !ownF, () => { delete this.fwork[key]; delete this.dwork[key]; this.draw(); });
    chip(th($ => $.goals.daily), this.fwork[key] === 0 && !ownD, () => { this.fwork[key] = 0; delete this.dwork[key]; this.draw(); });
    for (let n = 1; n <= 6; n++) chip(th($ => $.goals.weeklyFrequency, { count: n }), this.fwork[key] === n && !ownD, () => { this.fwork[key] = n; delete this.dwork[key]; this.draw(); });
    chip(th($ => $.goals.specificDays), ownD, () => { delete this.fwork[key]; this.dwork[key] = this.dwork[key] || (prevSch && prevSch.days ? [...prevSch.days] : []); this.draw(); });
    if (ownD) {
      const drow = panel.createDiv({ cls: "hg-goals-days" });
      for (const d of WD_ORDER) {
        const on = this.dwork[key].includes(d);
        const b = drow.createEl("button", { cls: "hg-nh-chip hg-daychip" + (on ? " is-on" : ""), text: dayName(d) });
        b.addEventListener("click", () => {
          const list = this.dwork[key];
          this.dwork[key] = on ? list.filter((x) => x !== d) : [...list, d];
          this.draw();
        });
      }
    }

    if (this.measure) {
      panel.createDiv({ cls: "hg-gt-lab", text: th($ => $.goals.dailyGoal) });
      const row = panel.createDiv({ cls: "hg-gt-inputs" });
      const effective = goalForMonth(merged, key);
      const own = this.work[key] != null;
      const save = (v: number) => {
        if (isNaN(v) || v <= 0) delete this.work[key]; else this.work[key] = Math.round(v * 10000) / 10000;
        this.draw();
      };
      if (this.unit === UNIT_HOURS) {
        const [eh, em] = splitHM(own ? this.work[key] : effective);
        const hIn = row.createEl("input", { type: "number", attr: { min: "0", step: "1", inputmode: "numeric" } });
        row.createSpan({ cls: "hg-modal-unit", text: th($ => $.units.hours) });
        const mIn = row.createEl("input", { type: "number", attr: { min: "0", max: "59", step: "5", inputmode: "numeric" } });
        row.createSpan({ cls: "hg-modal-unit", text: th($ => $.units.minutes) });
        if (own) { hIn.value = String(eh); mIn.value = String(em); }
        else if (effective) { hIn.placeholder = String(eh); mIn.placeholder = String(em); }
        else { hIn.placeholder = "—"; mIn.placeholder = ""; }
        const onChange = () => {
          if (hIn.value === "" && mIn.value === "") return save(NaN);
          save((parseInt(hIn.value, 10) || 0) + (parseInt(mIn.value, 10) || 0) / 60);
        };
        hIn.addEventListener("change", onChange);
        mIn.addEventListener("change", onChange);
      } else {
        const input = row.createEl("input", { type: "number", attr: { step: "0.5", min: "0", inputmode: "decimal" } });
        if (own) input.value = String(this.work[key]);
        else input.placeholder = effective ? fmtNum(effective) : "—";
        row.createSpan({ cls: "hg-modal-unit", text: unitLabel(this.unit) });
        input.addEventListener("change", () => save(parseFloat(input.value)));
      }
    }

    const reset = panel.createEl("button", { cls: "hg-gt-reset", text: th($ => $.goals.usePrevious) });
    reset.addEventListener("click", () => { delete this.fwork[key]; delete this.dwork[key]; delete this.work[key]; this.draw(); });
  }
  onClose() { this.contentEl.empty(); }
}
