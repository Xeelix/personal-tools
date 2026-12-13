import { MarkdownRenderChild, Modal, setIcon } from "obsidian";
import { CalendarRefresh } from "./calendar-refresh";
import type { Habits } from "../habits";
import type { BlockOptions, CardOpts, CompactOpts, DateStr, Habit, RoutineInfo, RoutineOpts, TodayOpts } from "../domain/types";
import { folderValue } from "../storage/habits-storage";
import { monthName, th } from "../locale";
import { addDays, fmt, toDate, weekStartOf } from "../domain/dates";
import { FIRST_PICKER_YEAR, HabitDatePicker } from "./modals/datePicker";
import { validDate } from "../domain/records";
import { gridKey } from "./render/dateFocus";
import { goalForMonth, doneOf } from "../domain/stats";
import { parseBlock } from "../domain/parse";
import { cardButton, iconifyNav, stopEditorGrab } from "./controls";
import { renderHabit } from "./render/habit";
import { renderArchiveRow, renderCompact } from "./render/compact";
import { renderTodayBar } from "./render/today";
import { renderRoutineCard, routineGridBody } from "./render/routine";
import { buildUnits, routineStats } from "../domain/routines";

type ViewName = "main" | "archive" | "routine";

export class HabitView extends MarkdownRenderChild {
  plugin: Habits;
  opts: BlockOptions;
  private readonly calendar: CalendarRefresh;
  years: Record<string, number> = {};
  months: Record<string, Date | undefined> = {};
  weekAnchors: Record<string, Date | undefined> = {};
  selDays: Record<string, DateStr> = {};
  view: ViewName = "main";
  openKey: string | null = null;
  mainYear: number | null = null;
  halfOffset = 0;
  private detail?: { modal: Modal; key: string; archived: boolean };
  routineList: RoutineInfo[] = [];
  routineYears: Record<string, number> = {};

  constructor(plugin: Habits, el: HTMLElement, source: string) {
    super(el);
    this.calendar = this.addChild(new CalendarRefresh(el, () => void this.render(), () => fmt(new Date()) !== this.seenDay));
    this.plugin = plugin;
    this.opts = parseBlock(source);
  }

  private live = false;
  private revision = 0;
  private watched?: string;
  private releaseFolder?: () => void;
  private seenDay = "";
  private chosenDay?: DateStr;
  private dateFocus?: string;
  private checksInFlight = 0;

  private showTotal = true;
  private gridPositions = new Map<string, number>();

  private selectDay(ds: DateStr, focus: string) {
    const now = new Date(), today = fmt(now);
    if (!validDate(ds) || ds > today || Number(ds.slice(0, 4)) < FIRST_PICKER_YEAR) return;
    const date = toDate(ds);
    this.chosenDay = ds === today ? undefined : ds;
    this.mainYear = date.getFullYear() === now.getFullYear() ? null : date.getFullYear();
    this.halfOffset = Math.floor(((now.getFullYear() - date.getFullYear()) * 12 + now.getMonth() - date.getMonth()) / 6);
    this.dateFocus = focus;
    void this.render();
  }

  get folderPath() { return this.opts.folder ? folderValue(this.opts.folder) : this.plugin.prefs.folder; }

  onload() {
    this.live = true;
    this.register(this.plugin.subscribe(() => this.schedule()));

    void this.render();
  }

  onunload() {
    this.live = false;
    this.detail?.modal.close();
    this.revision++;
    this.releaseFolder?.();
    this.releaseFolder = undefined;
    this.watched = undefined;

  }

  schedule() {
    if (!this.live || !this.plugin.active) return;
    if (!this.checksInFlight) this.calendar.schedule();
  }

  fullCard(wrap: HTMLElement, h: Habit, colorOf: (h: Habit) => string, readonly: boolean) {
    const settings = this.plugin.prefs;
    const key = h.key;
    // When a block pins a year, omit navigation to other years.
    const fixedYear = this.opts.year === "this" ? new Date().getFullYear() : this.opts.year || 0;
    const common = {
      gridKey: key,
      onMonth: (month: Date) => { this.months[key] = month; void this.render(); },
      color: colorOf(h),
      onColor: (evt: MouseEvent) => this.plugin.openColorMenu(evt, h),
      weeks: this.opts.weeks || 20,
      range: this.opts.weeks && !fixedYear ? "recent" as const : "year" as const,
      year: fixedYear || this.years[key],
      yearFixed: !!fixedYear,
      onYear: (y: number) => { this.months[key] = new Date(y, 0, 1); this.years[key] = y; void this.render(); },
      monthAnchor: this.months[key] ?? (fixedYear ? new Date(fixedYear, 0, 1) : undefined),
      weekAnchor: this.weekAnchors[key],
      onNav: (delta: number) => {
        const now = new Date();
        const cur = this.months[key] ?? new Date(fixedYear || now.getFullYear(), fixedYear ? 0 : now.getMonth(), 1);
        const next = delta === 0 ? now : new Date(cur.getFullYear(), cur.getMonth() + delta, 1);
        if (fixedYear && next.getFullYear() !== fixedYear) return;
        this.months[key] = next;
        this.years[key] = next.getFullYear();
        void this.render();
      },
      weekStart: settings.weekStart,
      onMore: (evt: MouseEvent) => this.plugin.openHabitMenu(evt, h),
      freqs: h.freqs, freqsRaw: h.freqsRaw, days: h.days,
      period: h.kind === "check" ? h.period : null,
      onExtend: (n: number) => this.plugin.run(() => this.plugin.extendPeriod(h, n)),
      onPeriod: (evt: MouseEvent) => this.plugin.openPeriodMenu(evt, h),
      onArchive: () => this.plugin.run(() => this.plugin.setArchived(h, true)),
      itemsOf: h.items ? (ds: string) => h.items?.get(ds) || [] : null,
      itemsAll: h.items || null,
      selDay: this.selDays[key],
      onGoals: (yr: number) => this.plugin.openGoals(h, yr),
      goalsFolded: !!(settings.goalsFolded || {})[key],
      onFoldGoals: (v: boolean) => { void this.plugin.run(() => this.plugin.updatePrefs({ goalsFolded: { ...settings.goalsFolded, [key]: v } })); },
      onWeekNav: (delta: number) => {
        const now = weekStartOf(new Date(), settings.weekStart);
        const cur = this.weekAnchors[key] || now;
        const next = delta === 0 ? undefined : addDays(cur, delta * 7);
        this.weekAnchors[key] = next && fmt(next) === fmt(now) ? undefined : next;
        void this.render();
      },
    };
    let o: CardOpts;
    if (h.kind === "check") {
      o = {
        ...common,
        onToggle: settings.clickToToggle ? (ds: string, on: boolean) => this.saveCheck(h, ds, on) : null,
        onSelect: h.items ? (ds: string) => { this.selDays[key] = ds; if (settings.clickToToggle) void this.saveCheck(h, ds, !h.set.has(ds)); else void this.render(); } : null,
      };
    } else {
      o = {
        ...common, measure: true, unit: h.unit, entries: h.entries, monthGoals: h.monthGoals,
        onValue: (ds: string, cur: number) => this.plugin.askValue(h, ds, cur, goalForMonth(h.monthGoals, ds.slice(0, 7))),
        onMonthGoal: (mk: string, cur: number) => this.plugin.askMonthGoal(h, mk, cur),
      };
    }
    if (readonly) {
      o.onColor = o.onMore = o.onToggle = o.onSelect = o.onValue = o.onMonthGoal = o.onGoals = o.onPeriod = o.onExtend = o.onArchive = null;
    }
    return renderHabit(wrap, h.name, h.set, o);
  }

  private async saveCheck(h: Habit, ds: DateStr, on: boolean) {
    if (h.isItems && h.set.has(ds)) { this.plugin.openItems(h, ds); return false; }
    // Coalesce overlapping writes; the active tracker need not wait for the file watcher.
    this.revision++; // Ignore a stale refresh already reading the pre-click snapshot.
    this.checksInFlight++;
    this.calendar.cancelScheduled();
    let saved = false;
    try {
      await this.plugin.run(async () => {
        await this.plugin.recordCheck(h, ds, on, false);
        saved = true;
      });
    } finally {
      this.checksInFlight--;
      if (!this.checksInFlight && this.live && this.plugin.active) void this.render();
    }
    return saved;
  }

  todayOpts(colorOf: (h: Habit) => string, today: Date): TodayOpts {
    const settings = this.plugin.prefs;
    return {
      colorOf,
      weekStart: settings.weekStart,
      selected: this.chosenDay ?? fmt(today),
      onDate: (ds, focus) => this.selectDay(ds, focus),
      onPickDate: ds => new HabitDatePicker(this.plugin.app, ds, fmt(today), settings.weekStart, date => this.selectDay(date, "picker")).open(),
      collapsed: !!settings.todayCollapsed,
      onCollapse: () => { void this.plugin.run(() => this.plugin.updatePrefs({ todayCollapsed: !settings.todayCollapsed })); },
      onCheck: (h, ds) => this.saveCheck(h, ds, !h.set.has(ds)),
      onItems: (h: Habit, ds: string) => this.plugin.openItems(h, ds),
      onValue: (h: Habit, ds: string) => (h.kind === "measure" ? this.plugin.askValue(h, ds, h.entries.get(ds) || 0, goalForMonth(h.monthGoals, ds.slice(0, 7))) : undefined),
    };
  }

  async render() {
    const settings = this.plugin.prefs;
    const el = this.containerEl;
    this.gridPositions.clear();
    for (const grid of el.querySelectorAll<HTMLElement>(".hg-scroll[data-hg-grid]")) this.gridPositions.set(grid.dataset.hgGrid!, grid.scrollLeft);
    const wrap = el.doc.adoptNode(createDiv({ cls: "hg-wrap" + (this.opts.habits ? "" : " hg-v24") }));
    const version = ++this.revision;
    const current = () => this.live && this.plugin.active && version === this.revision;
    if (!current()) return;
    const folder = this.folderPath;
    if (!folder) {
      wrap.createDiv({ cls: "hg-empty", text: th($ => $.error.invalidFolder) });
      el.empty(); el.appendChild(wrap);
      return;
    }
    if (folder !== this.watched) {
      this.releaseFolder?.();
      this.releaseFolder = this.plugin.storage.watch(folder);
      this.watched = folder;
    }

    let loaded: Habit[] | null;
    try {
      const [habits, routines] = await Promise.all([this.plugin.loadHabits(folder, this.opts.habits), this.plugin.loadRoutines(folder)]);
      if (!current()) return;
      loaded = habits;
      this.routineList = routines;
    } catch (error) {
      if (!current()) return;
      console.error("Personal Tools / Habits", error);
      wrap.createDiv({ cls: "hg-empty", text: th($ => $.error.readFiles) });
      el.empty(); el.appendChild(wrap);
      return;
    }
    const habits = (loaded ?? []).filter(h => !h.archived);
    const archived = (loaded ?? []).filter(h => h.archived);
    for (const h of loaded ?? []) {
      if (h.conflicts.length) wrap.createDiv({ cls: "hg-conflict", text: th($ => $.error.conflictingRecords, { name: h.name, dates: h.conflicts.join(", ") }) });
    }

    const today = new Date();
    this.seenDay = fmt(today);
    const colorOf = (h: Habit) => h.color || this.opts.color || settings.color;

    if (this.opts.view) {
      // Existing day and today blocks open the same weekly tracker.
      if (habits.length) renderTodayBar(wrap, habits, today, this.todayOpts(colorOf, today));
      else wrap.createDiv({ cls: "hg-empty", text: th($ => $.dashboard.emptyActive) });
    } else if (this.opts.habits) {
      // A block selecting specific habits shows only their summary cards.
      if (!habits.length) wrap.createDiv({ cls: "hg-empty", text: th($ => $.dashboard.emptyRecords) });
      const r = this.embedRange(today);
      for (const h of habits) renderCompact(wrap, h, this.compactOpts(h, colorOf, today, r.mode, r.start, r.end, r.text));
    } else {
      if (this.view === "routine" && !this.routineList.find((x) => x.key === this.openKey)) this.view = "main";
      if (this.view === "routine") this.renderRoutineDetail(wrap, habits, colorOf, today);
      else if (this.view === "archive") this.renderArchive(wrap, archived, colorOf, today);
      else this.renderMain(wrap, habits, archived, colorOf, today);
    }

    this.mount(el, wrap);
    const detail = this.detail;
    if (detail) {
      const h = (detail.archived ? archived : habits).find(item => item.key === detail.key);
      if (h) this.renderDetail(detail.modal, h, colorOf);
      else detail.modal.close();
    }
  }

  private mount(el: HTMLElement, wrap: HTMLElement) {
    const active = el.querySelector<HTMLElement>(".hg-annual :focus, .hg-quick:focus, .hg-cal-cell:focus");
    const annualKey = active?.closest(".hg-card")?.querySelector<HTMLElement>(".hg-annual")?.dataset.annualKey;
    el.replaceChildren(wrap);
    iconifyNav(wrap);
    if (this.dateFocus) {
      const control = wrap.querySelector<HTMLButtonElement>(`[data-hg-date-focus="${this.dateFocus}"]`);
      (control && !control.disabled ? control : wrap.querySelector<HTMLElement>(".hg-pick-date"))?.focus({ preventScroll: true });
      this.dateFocus = undefined;
    } else if (active && annualKey !== undefined) {
      const grid = [...wrap.querySelectorAll<HTMLElement>(".hg-annual")].find(g => g.dataset.annualKey === annualKey);
      const { annualDate, month, calendarDay } = active.dataset;
      if (calendarDay || active.hasClass("hg-quick")) {
        const selector = calendarDay ? `[data-calendar-day="${calendarDay}"]` : ".hg-quick";
        grid?.closest(".hg-card")?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
        return;
      }
      const selector = annualDate ? `[data-annual-date="${annualDate}"]` : `[data-month="${month}"]`;
      grid?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    }
  }

  go(view: ViewName, key?: string) {
    this.view = view;
    this.openKey = key || null;
    void this.render();
  }

  backBar(wrap: HTMLElement, label: string, onBack: () => void, mid?: string, color?: string, onMore?: ((evt: MouseEvent) => void) | null) {
    const bar = wrap.createDiv({ cls: "hg-backbar" });
    if (color) bar.style.setProperty("--hg-on", color);
    const left = bar.createDiv({ cls: "hg-bb-left" });
    const back = left.createEl("button", { cls: "hg-backbtn", text: `‹ ${label}` });
    back.setAttr("aria-label", th($ => $.ui.backTo, { label }));
    back.addEventListener("click", onBack);
    stopEditorGrab(back);
    const t = bar.createDiv({ cls: "hg-bartitle" });
    if (color) t.createSpan({ cls: "hg-dot is-done" });
    t.createSpan({ text: mid || "" });
    const right = bar.createDiv({ cls: "hg-bb-right" });
    if (onMore) cardButton(right, "hg-circbtn", th($ => $.ui.more), onMore, "⋯");
  }

  compactOpts(h: Habit, colorOf: (h: Habit) => string, today: Date, mode: "year" | "half", rangeStart: Date, rangeEnd: Date, rangeText: string): CompactOpts {
    const settings = this.plugin.prefs;
    const isCurrent = fmt(today) >= fmt(rangeStart) && fmt(today) <= fmt(rangeEnd);
    return {
      color: colorOf(h), today, weekStart: settings.weekStart, mode, rangeStart, rangeEnd, rangeText,
      isCurrent, refDate: isCurrent ? today : rangeEnd,
      focusDay: this.chosenDay ?? fmt(today),
      showTotal: this.showTotal,
      gridScroll: this.gridPositions.get(gridKey(h.key, rangeStart, rangeEnd)),
      gridKey: gridKey(h.key, rangeStart, rangeEnd),
      onColor: (evt: MouseEvent) => this.plugin.openColorMenu(evt, h),
      onOpen: () => {
        this.months[h.key] = isCurrent ? today : rangeEnd;
        this.years[h.key] = (isCurrent ? today : rangeEnd).getFullYear();
        this.openDetail(h, colorOf);
      },
      onMore: (evt: MouseEvent) => this.plugin.openHabitMenu(evt, h),
      onGoals: (yr: number) => this.plugin.openGoals(h, yr),
      onToggle: (h.kind === "check" && settings.clickToToggle) ? (ds: string, on: boolean) => this.saveCheck(h, ds, on) : null,
      onValue: h.kind === "measure" ? (ds: string, cur: number) => this.plugin.askValue(h, ds, cur, goalForMonth(h.monthGoals, ds.slice(0, 7))) : null,
      onPeriod: (evt: MouseEvent) => this.plugin.openPeriodMenu(evt, h),
      onExtend: (n: number) => this.plugin.run(() => this.plugin.extendPeriod(h, n)),
      onArchive: () => this.plugin.run(() => this.plugin.setArchived(h, true)),
    };
  }

  routineOpts(r: RoutineInfo, today: Date, mode: "year" | "half", rangeStart: Date, rangeEnd: Date, rangeText: string): RoutineOpts {
    const settings = this.plugin.prefs;
    const isCurrent = fmt(today) >= fmt(rangeStart) && fmt(today) <= fmt(rangeEnd);
    return {
      color: r.color || this.opts.color || settings.color, today, weekStart: settings.weekStart, mode, rangeStart, rangeEnd, rangeText,
      isCurrent, refDate: isCurrent ? today : rangeEnd,
      focusDay: this.chosenDay ?? fmt(today),
      showTotal: this.showTotal,
      gridScroll: this.gridPositions.get(gridKey(r.key, rangeStart, rangeEnd)),
      gridKey: gridKey(r.key, rangeStart, rangeEnd),
      onColor: (evt: MouseEvent) => this.plugin.openColorMenu(evt, r),
      onOpen: () => this.go("routine", r.key),
      onMore: (evt: MouseEvent) => this.plugin.openRoutineMenu(evt, r),
      folded: !!(settings.routineFolded || {})[r.key],
      onFold: (v: boolean) => { void this.plugin.run(() => this.plugin.updatePrefs({ routineFolded: { ...settings.routineFolded, [r.key]: v } })); },
      onAdd: () => this.plugin.run(() => this.plugin.newHabit(r.name, r.folder)),
      onCell: (h: Habit, ds: string) => this.cellClick(h, ds),
      onKid: (h: Habit) => this.openDetail(h, item => item.color || this.opts.color || settings.color),
    };
  }

  cellClick(h: Habit, ds: DateStr): void | Promise<unknown> {
    if (h.kind !== "check") return this.plugin.askValue(h, ds, h.entries.get(ds) || 0, goalForMonth(h.monthGoals, ds.slice(0, 7)));
    if (h.isItems && h.set.has(ds)) return this.plugin.openItems(h, ds);
    return this.plugin.run(() => this.plugin.run(() => this.plugin.recordCheck(h, ds, !h.set.has(ds))));
  }

  embedRange(today: Date): { mode: "year" | "half"; start: Date; end: Date; text: string } {
    const fixed = this.opts.year === "this" ? today.getFullYear() : this.opts.year || 0;
    if (!fixed && this.opts.weeks) {
      const start = addDays(today, -this.opts.weeks * 7 + 1);
      return { mode: "half" as const, start, end: today, text: th($ => $.calendar.lastWeeks, { count: this.opts.weeks }) };
    }
    const year = fixed || today.getFullYear();
    return { mode: "year" as const, start: new Date(year, 0, 1), end: new Date(year, 11, 31), text: String(year) };
  }

  renderMain(wrap: HTMLElement, habits: Habit[], archived: Habit[], colorOf: (h: Habit) => string, today: Date) {
    const settings = this.plugin.prefs;
    const mode: "year" | "half" = settings.gridMode === "half" ? "half" : "year";

    let rangeStart: Date, rangeEnd: Date, label: string, rangeText: string, canPrev: boolean, atNow: boolean, onPrev: () => void, onNext: () => void, onNow: () => void;
    if (mode === "year") {
      const cur = today.getFullYear();
      const year = this.mainYear || cur;
      rangeStart = new Date(year, 0, 1); rangeEnd = new Date(year, 11, 31);
      label = `${year}`; rangeText = String(year);
      atNow = year >= cur;
      canPrev = true;
      onPrev = () => { this.mainYear = year - 1; };
      onNext = () => { this.mainYear = year + 1 >= cur ? null : year + 1; };
      onNow = () => { this.mainYear = null; };
    } else {
      const off = this.halfOffset || 0;
      const endIdx = today.getFullYear() * 12 + today.getMonth() - 6 * off;
      const startIdx = endIdx - 5;
      const sy = Math.floor(startIdx / 12), sm = startIdx % 12, ey = Math.floor(endIdx / 12), em = endIdx % 12;
      rangeStart = new Date(sy, sm, 1);
      rangeEnd = off === 0 ? today : new Date(ey, em + 1, 0);
      label = sy === ey ? `${monthName(sm + 1)} – ${th($ => $.calendar.monthYear, { year: ey, month: monthName(em + 1) })}` : `${th($ => $.calendar.monthYear, { year: sy, month: monthName(sm + 1) })} – ${th($ => $.calendar.monthYear, { year: ey, month: monthName(em + 1) })}`;
      rangeText = label;
      atNow = off === 0;
      canPrev = true;
      onPrev = () => { this.halfOffset = off + 1; };
      onNext = () => { this.halfOffset = Math.max(0, off - 1); };
      onNow = () => { this.halfOffset = 0; };
    }

    const bar = wrap.createDiv({ cls: "hg-topbar hg-maintop" });
    const heading = bar.createDiv({ cls: "hg-heading" });
    heading.createEl("strong", { text: th($ => $.today.habits) });
    const ds = fmt(today);
    const active = habits.filter(h => !h.period || (ds >= h.period.start && ds < fmt(addDays(toDate(h.period.start), h.period.days))));
    heading.createDiv({ cls: "hg-summary-count", text: th($ => $.routine.todayProgress, { done: active.filter(h => doneOf(h, ds)).length, total: active.length }) });
    const actions = bar.createDiv({ cls: "hg-actions" });
    const add = actions.createEl("button", { cls: "hg-create mod-cta", attr: { type: "button", "aria-label": th($ => $.dashboard.newHabit) } });
    setIcon(add, "plus");
    add.createSpan({ text: th($ => $.dashboard.newHabit) });
    add.addEventListener("click", () => { void this.plugin.run(() => this.plugin.newHabit(undefined, this.folderPath ?? undefined)); });
    stopEditorGrab(add);
    cardButton(actions, "hg-actions-more", th($ => $.ui.more), evt => this.plugin.openOverviewMenu(evt, archived.length,
      () => this.go("archive"), this.showTotal, () => { this.showTotal = !this.showTotal; void this.render(); }), "⋯");
    if (habits.length) renderTodayBar(wrap, habits, today, this.todayOpts(colorOf, today));
    else wrap.createDiv({ cls: "hg-empty", text: th($ => $.dashboard.emptyActive) });
    const nav = wrap.createDiv({ cls: "hg-yearnav hg-range-nav" });
    const btn = (text: string, aria: string, enabled: boolean, fn: () => void) => {
      const b = nav.createEl("button", { cls: "hg-yearbtn", text });
      b.setAttr("aria-label", aria);
      stopEditorGrab(b);
      if (!enabled) b.addClass("is-disabled");
      else b.addEventListener("click", () => { fn(); void this.render(); });
    };
    btn("‹", mode === "year" ? th($ => $.calendar.previousYear) : th($ => $.calendar.previousHalf), canPrev, onPrev);
    nav.createSpan({ cls: "hg-year hg-year-wide", text: label });
    btn("›", mode === "year" ? th($ => $.calendar.nextYear) : th($ => $.calendar.nextHalf), !atNow, onNext);
    const now = nav.createSpan({ cls: "hg-yearbtn hg-thisyear" + (atNow ? " is-ghost" : ""), text: th($ => $.calendar.thisYear) });
    if (!atNow) now.addEventListener("click", () => { onNow(); void this.render(); });
    stopEditorGrab(now);
    const rsStr = fmt(rangeStart), reStr = fmt(rangeEnd);
    const todayInRange = ds >= rsStr && ds <= reStr;
    const visible = habits.filter((h) => {
      let first = "";
      for (const ds of (h.kind === "measure" ? [...h.entries].filter(([, v]) => v > 0).map(([d]) => d) : h.set)) if (!first || ds < first) first = ds;
      if (h.period && h.period.start && (!first || h.period.start < first)) first = h.period.start;
      if (first ? first > reStr : !todayInRange) return false;
      if (h.kind !== "check" || !h.period) return true;
      const endStr = fmt(addDays(toDate(h.period.start), h.period.days - 1));
      return h.period.start <= reStr && endStr >= rsStr;
    });
    const shown = new Set(visible);
    const inRoutine = (h: Habit) => !!h.routine && this.routineList.some((r) => r.name === h.routine.normalize("NFC"));
    for (const u of buildUnits(habits.filter((h) => shown.has(h) || inRoutine(h)), this.routineList)) {
      if (u.kind === "habit") renderCompact(wrap, u.h, this.compactOpts(u.h, colorOf, today, mode, rangeStart, rangeEnd, rangeText));
      else renderRoutineCard(wrap, u.routine, u.kids, this.routineOpts(u.routine, today, mode, rangeStart, rangeEnd, rangeText));
    }

  }

  private openDetail(h: Habit, colorOf: (habit: Habit) => string) {
    if (this.detail) return;
    const modal = new Modal(this.plugin.app);
    modal.modalEl.addClass("hg-detail-modal");
    this.detail = { modal, key: h.key, archived: !!h.archived };
    modal.onOpen = () => this.renderDetail(modal, h, colorOf);
    modal.onClose = () => {
      this.detail = undefined;
      modal.contentEl.empty();
      if (!this.live) return;
      const buttons = this.containerEl.querySelectorAll<HTMLElement>("[data-habit-open]");
      const trigger = [...buttons].find(button => button.dataset.habitOpen === h.key);
      trigger?.focus({ preventScroll: true });
    };
    this.plugin.showModal(modal);
  }

  private renderDetail(modal: Modal, h: Habit, colorOf: (habit: Habit) => string) {
    const wrap = modal.contentEl.doc.adoptNode(createDiv({ cls: "hg-wrap hg-v24" }));
    modal.modalEl.setAttr("aria-label", h.name);
    const scroll = modal.contentEl.scrollTop;
    if (h.archived) {
      const ban = wrap.createDiv({ cls: "hg-archbanner" });
      const lastDs = [...h.set].sort().pop();
      ban.createDiv({ cls: "hg-archbanner-t", text: lastDs ? th($ => $.archive.readOnlyWithLastDate, { year: lastDs.slice(0, 4), month: lastDs.slice(5, 7), day: lastDs.slice(8, 10) }) : th($ => $.archive.readOnly) });
      const b = ban.createEl("button", { cls: "hg-abtn2 is-primary", text: th($ => $.archive.restore) });
      b.addEventListener("click", () => { void this.plugin.run(async () => { await this.plugin.setArchived(h, false); modal.close(); this.go("main"); }); });
      stopEditorGrab(b);
    }
    this.fullCard(wrap, h, colorOf, !!h.archived);
    this.mount(modal.contentEl, wrap);
    modal.contentEl.scrollTop = scroll;
  }

  renderRoutineDetail(wrap: HTMLElement, habits: Habit[], colorOf: (h: Habit) => string, today: Date) {
    const r = this.routineList.find((x) => x.key === this.openKey);
    if (!r) return;
    const settings = this.plugin.prefs;
    const kids = habits.filter((h) => (h.routine || "").normalize("NFC") === r.name);
    const color = r.color || this.opts.color || settings.color;
    this.backBar(wrap, th($ => $.dashboard.list), () => this.go("main"), r.name, color, (evt) => this.plugin.openRoutineMenu(evt, r));
    const st = routineStats(kids, today);
    const year = this.routineYears[r.key] || today.getFullYear();
    const rs = new Date(year, 0, 1), re = new Date(year, 11, 31);
    const rsStr = fmt(rs), reStr = fmt(re);
    let fullDays = 0;
    for (const ds of st.full) if (ds >= rsStr && ds <= reStr) fullDays++;

    const stats = wrap.createDiv({ cls: "hg-stats" });
    stats.style.setProperty("--hg-on", color || "var(--interactive-accent)");
    const stat = (value: number | string, unit: string, label: string, accent?: boolean) => {
      const box = stats.createDiv({ cls: "hg-stat" + (accent ? " is-accent" : "") });
      const v = box.createDiv({ cls: "hg-stat-value" });
      v.createSpan({ text: String(value) });
      v.createSpan({ cls: "hg-stat-unit", text: unit });
      box.createDiv({ cls: "hg-stat-label", text: label });
    };
    stat(st.todayDone, `/${st.todayTotal}`, th($ => $.calendar.today), st.todayTotal > 0 && st.todayDone >= st.todayTotal);
    stat(st.weekPct, "%", th($ => $.routine.lastSevenDays));
    stat(fullDays, th($ => $.units.days), th($ => $.routine.yearDone, { year }));
    stat(st.streak, th($ => $.units.days), th($ => $.routine.streak), st.streak > 0);

    const o = this.routineOpts(r, today, "year", rs, re, String(year));
    const card = wrap.createDiv({ cls: "hg-card hg-compact is-measure hg-routine" });
    if (color) card.style.setProperty("--hg-on", color);
    const head = card.createDiv({ cls: "hg-head" });
    head.createSpan({ cls: "hg-name", text: th($ => $.routine.whole) });
    const nav = head.createDiv({ cls: "hg-yearnav" });
    const yb = (text: string, aria: string, enabled: boolean, fn: () => void) => {
      const b = nav.createEl("button", { cls: "hg-yearbtn", text });
      b.setAttr("aria-label", aria);
      stopEditorGrab(b);
      if (!enabled) b.addClass("is-disabled"); else b.addEventListener("click", () => { fn(); void this.render(); });
    };
    yb("‹", th($ => $.calendar.previousYear), true, () => { this.routineYears[r.key] = year - 1; });
    nav.createSpan({ cls: "hg-year hg-year-wide", text: String(year) });
    yb("›", th($ => $.calendar.nextYear), year < today.getFullYear(), () => { this.routineYears[r.key] = year + 1; });
    if (kids.length) routineGridBody(card, r, kids, st, o);
    else card.createDiv({ cls: "hg-rempty", text: th($ => $.routine.emptyHint) });

    wrap.createDiv({ cls: "hg-rsubtitle", text: th($ => $.routine.habitsHeading, { count: kids.length }) });
    for (const h of kids) {
      const co = this.compactOpts(h, colorOf, today, "year", rs, re, String(year));
      renderCompact(wrap, h, co);
    }
    const add = wrap.createEl("button", { cls: "hg-add hg-radd-lg", text: th($ => $.routine.addToThisButton) });
    add.addEventListener("click", () => { void this.plugin.run(() => this.plugin.newHabit(r.name, r.folder)); });
    stopEditorGrab(add);
  }

  renderArchive(wrap: HTMLElement, archived: Habit[], colorOf: (h: Habit) => string, today: Date) {
    this.backBar(wrap, th($ => $.dashboard.list), () => this.go("main"), th($ => $.archive.title));
    wrap.createDiv({ cls: "hg-ainfo2 hg-aintro" + (archived.length ? "" : " is-empty"), text: archived.length ? th($ => $.archive.summary, { count: archived.length }) : th($ => $.archive.empty) });
    for (const h of archived) {
      renderArchiveRow(wrap, h, {
        color: colorOf(h), today,
        onOpen: () => this.openDetail(h, colorOf),
        onRestore: () => this.plugin.run(() => this.plugin.setArchived(h, false)),
      });
    }
    if (archived.length) wrap.createDiv({ cls: "hg-ainfo2 hg-afoot", text: th($ => $.archive.historyHint) });
  }
}
