import { Notice, Modal } from "obsidian";
import type { App } from "obsidian";
import { UNIT_HOURS, UNIT_MINUTES, UNIT_PAGES, WD_ORDER } from "../../domain/constants";
import { dateLabel, dayName, th, unitLabel } from "../../locale";
import { addDays, fmt, toDate } from "../../domain/dates";
import { daysLabel, fmtQty } from "../../domain/format";

export type NewHabitKind = "check" | "measure" | "items" | "routine";
export interface NewHabitResult {
  name: string; kind: NewHabitKind; unit: string; goal: number; start: string; freq: number; days: number[]; period: number;
  routine: string; newRoutine: boolean;
  members: string[];
}
export interface NewHabitContext {
  routines: string[];
  habits: { name: string; routine: string }[];
  routine?: string;
}
interface NewHabitState {
  name: string; kind: NewHabitKind; unit: string; customUnit: string; goalH: string; goalM: string; goalN: string;
  freq: number; mode: "count" | "days"; days: number[]; period: number; customPeriod: boolean; start: string;
  routine: string; newRoutine: boolean; members: string[];
}

export class NewHabitModal extends Modal {
  private onSubmit: (r: NewHabitResult) => void | Promise<void>;
  private ctx: NewHabitContext;
  constructor(app: App, onSubmit: (r: NewHabitResult) => void | Promise<void>, ctx?: NewHabitContext) { super(app); this.onSubmit = onSubmit; this.ctx = ctx || { routines: [], habits: [] }; }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("hg-nh");
    this.titleEl.setText(th($ => $.create.title));
    const S: NewHabitState = { name: "", kind: "check", unit: UNIT_HOURS, customUnit: "", goalH: "", goalM: "", goalN: "", freq: 0, mode: "count", days: [], period: 0, customPeriod: false, start: "", routine: this.ctx.routine || "", newRoutine: false, members: [] };
    const ctx = this.ctx;
    const today = new Date();
    S.start = fmt(today);
    const unitName = () => (S.unit === "custom" ? S.customUnit.trim() : S.unit);
    const goalValue = () => {
      const u = unitName();
      if (u === UNIT_HOURS) return (parseInt(S.goalH, 10) || 0) + (parseInt(S.goalM, 10) || 0) / 60;
      if (u === UNIT_MINUTES) return (parseInt(S.goalH, 10) || 0) * 60 + (parseInt(S.goalM, 10) || 0);
      return parseFloat(S.goalN) || 0;
    };
    const goalText = () => {
      const u = unitName(), v = goalValue();
      if (!v) return "";
      if (u === UNIT_HOURS || u === UNIT_MINUTES) { const mins = u === UNIT_HOURS ? Math.round(v * 60) : Math.round(v); const H = Math.floor(mins / 60), M = mins % 60; return [H ? th($ => $.units.hoursDuration, { hours: H }) : "", M ? th($ => $.units.minutesDuration, { minutes: M }) : ""].filter(Boolean).join(" "); }
      return fmtQty(v, u);
    };

    const lab = (parent: HTMLElement, text: string, hint?: string) => {
      const r = parent.createDiv({ cls: "hg-nh-label" });
      r.createSpan({ text });
      if (hint) r.createSpan({ cls: "hg-nh-hint", text: hint });
    };

    const nameBox = contentEl.createDiv({ cls: "hg-nh-sec" });
    lab(nameBox, th($ => $.create.name));
    const nameIn = nameBox.createEl("input", { type: "text", cls: "hg-nh-input", attr: { placeholder: th($ => $.create.nameExample) } });
    nameIn.addEventListener("input", () => { S.name = nameIn.value.trim(); sum(); });
    nameIn.focus();

    const body = contentEl.createDiv({ cls: "hg-nh-body" });
    const sumBox = contentEl.createDiv({ cls: "hg-nh-sum" });
    const btns = contentEl.createDiv({ cls: "hg-modal-btns" });
    btns.createEl("button", { text: th($ => $.ui.cancel) }).addEventListener("click", () => this.close());
    const ok = btns.createEl("button", { cls: "mod-cta", text: th($ => $.ui.create) });

    const sum = () => {
      sumBox.empty();
      sumBox.createDiv({ cls: "hg-nh-sumt", text: th($ => $.create.preview) });
      const parts: string[] = [];
      if (S.kind === "routine") {
        parts.push(th($ => $.routine.title), S.members.length ? th($ => $.routine.habitCount, { count: S.members.length }) : th($ => $.routine.noHabits));
        const line = sumBox.createDiv({ cls: "hg-nh-sumline" });
        line.createEl("b", { text: S.name || th($ => $.create.name) });
        line.createSpan({ text: parts.join(" · ") });
        return;
      }
      if (S.kind === "measure") { const g = goalText(); parts.push(g ? th($ => $.goals.dailyFrequency, { goal: g }) : th($ => $.create.tracksUnit, { unit: unitLabel(unitName()) || th($ => $.create.unit) })); }
      else if (S.kind === "items") parts.push(th($ => $.create.itemsType));
      else parts.push(th($ => $.create.checkType));
      parts.push(S.mode === "days" && S.days.length && S.days.length < 7 ? daysLabel(S.days) : (S.mode === "count" && S.freq ? th($ => $.goals.weeklyFrequency, { count: S.freq }) : th($ => $.goals.daily)));
      if (S.period > 0 && S.kind !== "measure") parts.push(th($ => $.challenge.durationLabel, { count: S.period }));
      if (S.routine) parts.push(S.routine);
      const line = sumBox.createDiv({ cls: "hg-nh-sumline" });
      line.createEl("b", { text: S.name || th($ => $.create.name) });
      line.createSpan({ text: parts.join(" · ") });
    };

    const chip = (parent: HTMLElement, text: string, on: boolean, fn: () => void, disabled?: boolean) => {
      const c = parent.createEl("button", { cls: "hg-nh-chip" + (on ? " is-on" : "") + (disabled ? " is-disabled" : ""), text });
      if (!disabled) c.addEventListener("click", fn);
      return c;
    };
    const numIn = (parent: HTMLElement, key: "goalH" | "goalM" | "goalN", ph: string, w?: string) => {
      const i = parent.createEl("input", { type: "number", cls: "hg-nh-num", attr: { min: "0", inputmode: "numeric", placeholder: ph || "" } });
      i.value = S[key] || "";
      if (w) i.style.width = w;
      i.addEventListener("input", () => { S[key] = i.value; sum(); });
      return i;
    };

    const draw = () => {
      body.empty();
      const ks = body.createDiv({ cls: "hg-nh-sec" });
      lab(ks, th($ => $.create.type));
      const kinds: [NewHabitKind, string, string][] = [
        ["check", th($ => $.create.checkType), th($ => $.create.checkHint)],
        ["measure", th($ => $.create.measureType), th($ => $.create.measureHint)],
        ["items", th($ => $.create.itemsType), th($ => $.create.itemsHint)],
        ["routine", th($ => $.create.routineType), th($ => $.create.routineHint)],
      ];
      for (const [k, t, sub] of kinds) {
        const card = ks.createDiv({ cls: "hg-nh-kind" + (S.kind === k ? " is-on" : "") });
        const head = card.createDiv({ cls: "hg-nh-khead" });
        head.createSpan({ cls: "hg-nh-radio" });
        head.createSpan({ cls: "hg-nh-ktitle", text: t });
        card.createDiv({ cls: "hg-nh-ksub", text: sub });
        head.addEventListener("click", () => { S.kind = k; draw(); });
        card.querySelector(".hg-nh-ksub")?.addEventListener("click", () => { S.kind = k; draw(); });
        if (k === "measure" && S.kind === "measure") {
          const ex = card.createDiv({ cls: "hg-nh-extra" });
          lab(ex, th($ => $.create.unit));
          const row = ex.createDiv({ cls: "hg-nh-chips" });
          for (const u of [UNIT_HOURS, UNIT_PAGES, "km"]) chip(row, unitLabel(u), S.unit === u, () => { S.unit = u; draw(); });
          chip(row, th($ => $.create.customUnitOption), S.unit === "custom", () => { S.unit = "custom"; draw(); });
          if (S.unit === "custom") {
            const ci = ex.createEl("input", { type: "text", cls: "hg-nh-input", attr: { placeholder: th($ => $.create.unitExample) } });
            ci.value = S.customUnit;
            ci.addEventListener("input", () => { S.customUnit = ci.value; sum(); });
            ci.focus();
          }
          lab(ex, th($ => $.goals.dailyGoal), th($ => $.ui.optional));
          const g = ex.createDiv({ cls: "hg-nh-goal" });
          const u = unitName();
          if (u === UNIT_HOURS || u === UNIT_MINUTES) {
            numIn(g, "goalH", "0", "64px"); g.createSpan({ text: th($ => $.units.hours) });
            numIn(g, "goalM", "0", "64px"); g.createSpan({ text: th($ => $.units.minutes) });
          } else {
            numIn(g, "goalN", "0", "84px"); g.createSpan({ text: unitLabel(u) });
          }
        }
      }
      nameIn.placeholder = S.kind === "routine" ? th($ => $.create.routineExample) : th($ => $.create.nameExample);
      if (S.kind === "routine") { drawMembers(); sum(); return; }
      const fs = body.createDiv({ cls: "hg-nh-sec" });
      lab(fs, th($ => $.create.frequency), th($ => $.goals.monthlyHint));
      const mr = fs.createDiv({ cls: "hg-nh-chips" });
      chip(mr, th($ => $.goals.timesPerWeek), S.mode === "count", () => { S.mode = "count"; draw(); });
      chip(mr, th($ => $.goals.specificDays), S.mode === "days", () => { S.mode = "days"; draw(); });
      const fr = fs.createDiv({ cls: "hg-nh-chips" });
      if (S.mode === "count") {
        chip(fr, th($ => $.goals.daily), S.freq === 0, () => { S.freq = 0; draw(); });
        for (let n = 1; n <= 6; n++) chip(fr, th($ => $.goals.weeklyFrequency, { count: n }), S.freq === n, () => { S.freq = n; draw(); });
      } else {
        for (const d of WD_ORDER) chip(fr, dayName(d), S.days.includes(d), () => { S.days = S.days.includes(d) ? S.days.filter((x) => x !== d) : [...S.days, d]; draw(); });
        fs.createDiv({ cls: "hg-nh-note", text: th($ => $.goals.weekdaysHint) });
      }
      const ps = body.createDiv({ cls: "hg-nh-sec" });
      const noPeriod = S.kind === "measure";
      lab(ps, th($ => $.challenge.duration), noPeriod ? th($ => $.create.measureDurationHint) : th($ => $.create.durationHint));
      const pr = ps.createDiv({ cls: "hg-nh-chips" });
      chip(pr, th($ => $.ui.none), !noPeriod && S.period === 0 && !S.customPeriod, () => { S.period = 0; S.customPeriod = false; draw(); }, noPeriod);
      for (const n of [30, 66, 100]) chip(pr, th($ => $.units.daysShort, { days: n }), !noPeriod && S.period === n && !S.customPeriod, () => { S.period = n; S.customPeriod = false; draw(); }, noPeriod);
      chip(pr, th($ => $.challenge.customDuration), !noPeriod && S.customPeriod, () => { S.customPeriod = true; draw(); }, noPeriod);
      if (!noPeriod && S.customPeriod) {
        const r = ps.createDiv({ cls: "hg-nh-goal" });
        const i = r.createEl("input", { type: "number", cls: "hg-nh-num", attr: { min: "1", inputmode: "numeric", placeholder: th($ => $.create.durationExample) } });
        i.addClass("hg-nh-num-wide");
        if (S.period) i.value = String(S.period);
        i.addEventListener("input", () => { S.period = parseInt(i.value, 10) || 0; sum(); });
        r.createSpan({ text: th($ => $.units.days) });
        i.focus();
      }
      const startD = toDate(S.start);
      if (!noPeriod && S.period > 0) ps.createDiv({ cls: "hg-nh-note", text: th($ => $.create.challengePreview, { start: dateLabel(startD), end: dateLabel(addDays(startD, S.period - 1)) }) });
      const ss = body.createDiv({ cls: "hg-nh-sec" });
      lab(ss, th($ => $.challenge.startDate), th($ => $.challenge.startHint));
      const sin = ss.createEl("input", { type: "date", cls: "hg-nh-input hg-nh-date" });
      sin.value = S.start;
      sin.addEventListener("change", () => { S.start = sin.value || fmt(today); draw(); });
      const rs = body.createDiv({ cls: "hg-nh-sec" });
      lab(rs, th($ => $.create.pickRoutine), th($ => $.create.routineOptional));
      const rr = rs.createDiv({ cls: "hg-nh-chips" });
      chip(rr, th($ => $.ui.none), !S.newRoutine && !S.routine, () => { S.routine = ""; S.newRoutine = false; draw(); });
      for (const r of ctx.routines) chip(rr, r, !S.newRoutine && S.routine === r, () => { S.routine = r; S.newRoutine = false; draw(); });
      chip(rr, th($ => $.create.newRoutine), S.newRoutine, () => { S.newRoutine = true; S.routine = ""; draw(); });
      if (S.newRoutine) {
        const ni = rs.createEl("input", { type: "text", cls: "hg-nh-input", attr: { placeholder: th($ => $.create.routineExample) } });
        ni.value = S.routine;
        ni.addEventListener("input", () => { S.routine = ni.value.trim(); sum(); });
        ni.focus();
      }
      sum();
    };

    const drawMembers = () => {
      const ms = body.createDiv({ cls: "hg-nh-sec" });
      lab(ms, th($ => $.create.groupHabits), th($ => $.create.groupHint));
      const box = ms.createDiv({ cls: "hg-nh-mem" });
      if (!ctx.habits.length) box.createDiv({ cls: "hg-nh-note", text: th($ => $.create.noHabitsToGroup) });
      for (const h of ctx.habits) {
        const locked = !!h.routine;
        const on = S.members.includes(h.name);
        const row = box.createDiv({ cls: "hg-nh-memrow" + (locked ? " is-locked" : "") });
        row.createSpan({ cls: "hg-nh-box" + (on ? " is-on" : ""), text: on ? "✓" : "" });
        row.createSpan({ cls: "hg-nh-memname", text: h.name });
        if (locked) row.createSpan({ cls: "hg-nh-hint", text: th($ => $.create.routineMembership, { name: h.routine }) });
        else row.addEventListener("click", () => { S.members = on ? S.members.filter((x) => x !== h.name) : [...S.members, h.name]; draw(); });
      }
      ms.createDiv({ cls: "hg-nh-note", text: th($ => $.create.routineRules) });
    };

    ok.addEventListener("click", () => {
      if (!S.name) { new Notice(th($ => $.create.nameRequired)); nameIn.focus(); return; }
      if (S.kind === "measure" && !unitName()) { new Notice(th($ => $.create.unitRequired)); return; }
      this.close();
      void this.onSubmit({
        routine: S.kind === "routine" ? "" : S.routine, newRoutine: S.kind !== "routine" && S.newRoutine && !!S.routine, members: S.kind === "routine" ? S.members : [],
        name: S.name, kind: S.kind,
        unit: S.kind === "measure" ? unitName() : "",
        goal: S.kind === "measure" ? goalValue() : 0,
        start: S.start,
        freq: S.mode === "count" ? S.freq : 0, days: S.mode === "days" && S.days.length > 0 && S.days.length < 7 ? S.days : [], period: S.kind === "measure" || S.kind === "routine" ? 0 : (S.period > 0 ? S.period : 0),
      });
    });
    draw();
  }
  onClose() { this.contentEl.empty(); }
}
