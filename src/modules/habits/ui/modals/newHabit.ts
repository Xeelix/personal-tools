import { Notice, Modal, setIcon } from "obsidian";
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
  private onSubmit: (r: NewHabitResult) => Promise<boolean>;
  private ctx: NewHabitContext;
  constructor(app: App, onSubmit: (r: NewHabitResult) => Promise<boolean>, ctx?: NewHabitContext) { super(app); this.onSubmit = onSubmit; this.ctx = ctx || { routines: [], habits: [] }; }
  onOpen() {
    const { contentEl } = this;
    this.modalEl.addClass("hg-create-modal");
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

    const body = contentEl.createDiv("hg-nh-body");
    const nameIn = body.createEl("input", { attr: { type: "text", "aria-label": th($ => $.create.name) } });
    const types = body.createDiv({ cls: "hg-nh-types", attr: { role: "group", "aria-label": th($ => $.create.type) } });
    const detail = body.createDiv("hg-nh-note");
    const measure = body.createDiv();
    const schedule = body.createDiv();
    const members = body.createDiv();
    const sumBox = body.createDiv("hg-nh-sum");
    const btns = contentEl.createDiv({ cls: "hg-modal-btns" });
    btns.createEl("button", { text: th($ => $.ui.cancel) }).addEventListener("click", () => this.close());
    const ok = btns.createEl("button", { cls: "mod-cta", text: th($ => $.ui.create) });

    const sum = () => {
      sumBox.empty();
      sumBox.setAttribute("aria-label", th($ => $.create.preview));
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

    const kinds: [NewHabitKind, string, string][] = [
        ["check", th($ => $.create.checkType), th($ => $.create.checkHint)],
        ["measure", th($ => $.create.measureType), th($ => $.create.measureHint)],
        ["items", th($ => $.create.itemsType), th($ => $.create.itemsHint)],
        ["routine", th($ => $.create.routineType), th($ => $.create.routineHint)],
      ];
    const icons = { check: "circle-check", measure: "book-open", items: "list-checks", routine: "layers" };
    for (const [kind, text, hint] of kinds) {
      const button = types.createEl("button", { attr: { type: "button", "data-kind": kind } });
      setIcon(button.createSpan(), icons[kind]);
      button.createSpan({ text });
      button.onclick = () => { S.kind = kind; detail.setText(hint); refresh(); };
    }
    const field = (parent: HTMLElement, title: string) => {
      const label = parent.createEl("label", { cls: "hg-nh-field" });
      label.createSpan({ text: title });
      return label;
    };
    const select = (parent: HTMLElement, title: string, values: string[]) => {
      const control = field(parent, title).createEl("select", { cls: "dropdown" });
      for (const value of values) control.createEl("option", { text: value });
      return control;
    };
    const units = [UNIT_HOURS, UNIT_MINUTES, UNIT_PAGES, "km", "custom"];
    const unit = select(measure, th($ => $.create.unit), units.map(u => u === "custom" ? th($ => $.create.customUnitOption) : unitLabel(u)));
    const custom = measure.createEl("input", { attr: { type: "text", placeholder: th($ => $.create.unitExample), "aria-label": th($ => $.create.unit) } });
    const goal = measure.createDiv("hg-nh-field");
    goal.createSpan({ text: th($ => $.goals.dailyGoal) });
    const inputs = goal.createDiv("hg-nh-amount");
    const number = (key: "goalH" | "goalM" | "goalN", title: string) => {
      const label = inputs.createEl("label");
      const input = label.createEl("input", { attr: { type: "number", min: "0", step: key === "goalN" ? "any" : "1",
        inputmode: key === "goalN" ? "decimal" : "numeric", placeholder: "0", "aria-label": title } });
      if (key === "goalM") input.max = "59";
      if (key !== "goalN") label.createSpan({ text: title });
      input.oninput = () => { S[key] = input.value; sum(); };
      return label;
    };
    const hours = number("goalH", th($ => $.units.hours));
    const minutes = number("goalM", th($ => $.units.minutes));
    const amount = number("goalN", th($ => $.goals.dailyGoal));
    const frequency = select(schedule, th($ => $.create.frequency), [th($ => $.goals.daily),
      ...Array.from({ length: 6 }, (_, index) => th($ => $.goals.weeklyFrequency, { count: index + 1 })), th($ => $.goals.specificDays)]);
    const weekdays = schedule.createDiv("hg-nh-days");
    for (const day of WD_ORDER) {
      const button = weekdays.createEl("button", { text: dayName(day), attr: { type: "button", "aria-pressed": "false" } });
      button.onclick = () => {
        S.days = S.days.includes(day) ? S.days.filter(d => d !== day) : [...S.days, day];
        button.setAttribute("aria-pressed", String(S.days.includes(day)));
        sum();
      };
    }
    const extra = schedule.createEl("details");
    extra.createEl("summary", { text: th($ => $.create.moreOptions) });
    const start = field(extra, th($ => $.challenge.startDate)).createEl("input", { attr: { type: "date", required: "" } });
    start.value = S.start;
    const challenge = extra.createDiv();
    const presets = [0, 30, 66, 100];
    const period = select(challenge, th($ => $.challenge.duration), [...presets.map(days => days ? th($ => $.units.daysShort, { days }) : th($ => $.ui.none)), th($ => $.challenge.customDuration)]);
    const duration = challenge.createEl("input", { attr: { type: "number", min: "1", required: "", inputmode: "numeric",
      placeholder: th($ => $.create.durationExample), "aria-label": th($ => $.challenge.duration) } });
    const range = challenge.createDiv("hg-nh-note");
    const routine = select(extra, th($ => $.create.pickRoutine), [th($ => $.ui.none), ...ctx.routines, th($ => $.create.newRoutine)]);
    routine.selectedIndex = ctx.routines.indexOf(S.routine) + 1;
    const newName = extra.createEl("input", { attr: { type: "text", required: "", placeholder: th($ => $.create.routineExample), "aria-label": th($ => $.create.newRoutine) } });
    members.createDiv({ text: th($ => $.create.groupHabits) });
    if (!ctx.habits.length) members.createDiv({ cls: "hg-nh-note", text: th($ => $.create.noHabitsToGroup) });
    for (const habit of ctx.habits) {
      const label = members.createEl("label", { cls: "hg-nh-member" });
      const check = label.createEl("input", { attr: { type: "checkbox" } });
      check.disabled = !!habit.routine;
      label.createSpan({ text: habit.name });
      if (habit.routine) label.createSpan({ cls: "hg-nh-note", text: th($ => $.create.routineMembership, { name: habit.routine }) });
      check.onchange = () => { S.members = check.checked ? [...S.members, habit.name] : S.members.filter(n => n !== habit.name); sum(); };
    }
    members.createDiv({ cls: "hg-nh-note", text: th($ => $.create.routineRules) });
    const refresh = () => {
      for (const button of types.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.kind === S.kind));
      const group = S.kind === "routine";
      nameIn.placeholder = group ? th($ => $.create.routineExample) : th($ => $.create.nameExample);
      members.hidden = !group;
      measure.hidden = S.kind !== "measure";
      schedule.hidden = group;
      challenge.hidden = S.kind === "measure";
      S.unit = units[unit.selectedIndex];
      S.customUnit = custom.value;
      custom.hidden = S.unit !== "custom";
      const time = [UNIT_HOURS, UNIT_MINUTES].includes(unitName());
      hours.hidden = minutes.hidden = !time;
      amount.hidden = time;
      S.mode = frequency.selectedIndex === 7 ? "days" : "count";
      S.freq = S.mode === "count" ? frequency.selectedIndex : 0;
      weekdays.hidden = S.mode !== "days";
      S.start = start.value;
      S.customPeriod = period.selectedIndex === presets.length;
      duration.hidden = !S.customPeriod;
      S.period = S.customPeriod ? Number(duration.value) : presets[period.selectedIndex];
      const end = S.start && S.period > 0 ? addDays(toDate(S.start), S.period - 1) : null;
      range.setText(end && Number.isFinite(end.getTime()) ? th($ => $.create.challengePreview, { start: dateLabel(toDate(S.start)), end: dateLabel(end) }) : "");
      S.newRoutine = routine.selectedIndex === ctx.routines.length + 1;
      newName.hidden = !S.newRoutine;
      S.routine = S.newRoutine ? newName.value.trim() : ctx.routines[routine.selectedIndex - 1] ?? "";
      sum();
    };
    detail.setText(kinds[0][2]);
    nameIn.oninput = () => { S.name = nameIn.value.trim(); sum(); };
    for (const el of [unit, frequency, period, routine]) el.onchange = refresh;
    for (const el of [custom, start, duration, newName]) el.oninput = refresh;
    refresh();
    nameIn.focus();
    ok.addEventListener("click", () => {
      if (!S.name) { new Notice(th($ => $.create.nameRequired)); nameIn.focus(); return; }
      if (S.kind === "measure" && !unitName()) { new Notice(th($ => $.create.unitRequired)); return; }
      if (S.kind !== "routine") {
        if (!start.validity.valid || (S.newRoutine && !S.routine) || (S.kind !== "measure" && S.customPeriod && !duration.validity.valid)) extra.open = true;
        if (S.newRoutine && !S.routine) { newName.focus(); new Notice(th($ => $.create.nameRequired)); return; }
        for (const input of body.querySelectorAll("input")) if (input.offsetWidth && !input.reportValidity()) return;
      }
      ok.disabled = true;
      void Promise.resolve(this.onSubmit({
        routine: S.kind === "routine" ? "" : S.routine, newRoutine: S.kind !== "routine" && S.newRoutine && !!S.routine, members: S.kind === "routine" ? S.members : [],
        name: S.name, kind: S.kind,
        unit: S.kind === "measure" ? unitName() : "",
        goal: S.kind === "measure" ? goalValue() : 0,
        start: S.start,
        freq: S.mode === "count" ? S.freq : 0, days: S.mode === "days" && S.days.length > 0 && S.days.length < 7 ? S.days : [], period: S.kind === "measure" || S.kind === "routine" ? 0 : (S.period > 0 ? S.period : 0),
      })).then(success => { if (success) this.close(); }).finally(() => { ok.disabled = false; });
    });
  }
  onClose() { this.contentEl.empty(); }
}
