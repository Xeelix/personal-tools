import { openDashboardNote } from "../../core/navigation";
import { Menu, Notice } from "obsidian";
import type { Modal, Plugin } from "obsidian";
import { DASHBOARD_TEMPLATE, PRESET_COLORS, UNIT_HOURS, WD_ORDER } from "./domain/constants";
import { th, unitLabel } from "./locale";
import { fmDel, fmGet, fmSet, normalizeUnit } from "./domain/frontmatter";
import { addDays, fmt, monthKey } from "./domain/dates";
import { habitStart } from "./domain/stats";
import { knownItems, splitItem } from "./domain/parse";
import { HabitConflict, safeFileName, validDate } from "./domain/records";
import { asArray, asString, CommentedFrontmatter, HabitsStorage, nfc, numMap } from "./storage/habits-storage";
import { normalizePrefs } from "./storage/settings";
import { buildUnits, unitNames } from "./domain/routines";
import type { Unit } from "./domain/routines";
import { HabitView } from "./ui/view";
import { ConfirmModal, DateModal, NumberModal, PeriodModal } from "./ui/modals/simple";
import { GoalsModal } from "./ui/modals/goals";
import { RecordModal } from "./ui/modals/record";
import { ItemsModal } from "./ui/modals/items";
import { NewHabitModal } from "./ui/modals/newHabit";
import type { NewHabitResult } from "./ui/modals/newHabit";
import type { Habit, MeasureHabit, MonthMap, Prefs, RoutineInfo } from "./domain/types";

type FileCard = Pick<Habit, "file" | "path" | "fm" | "name">;

export class Habits {
  prefs: Prefs;
  readonly storage: HabitsStorage;
  private lifetime = new AbortController();
  private listeners = new Set<() => void>();
  private modals = new Set<Modal>();
  private routines = new Map<string, RoutineInfo[]>();
  private menu?: Menu;
  private closeColor?: () => void;
  private settingsQueue = Promise.resolve();

  constructor(private plugin: Plugin, saved: unknown, private save: (prefs: Prefs) => Promise<void>, private customPath: () => string) {
    this.prefs = normalizePrefs(saved);
    this.storage = new HabitsStorage(this.app, () => this.prefs, this.lifetime.signal);
  }

  get app() { return this.plugin.app; }
  get active() { return !this.lifetime.signal.aborted; }
  get dashboardPath() { return this.customPath(); }

  register() {
    const { plugin, app } = this;
    plugin.register(() => {
      this.lifetime.abort();
      this.menu?.hide();
      this.closeColor?.();
      for (const modal of this.modals) modal.close();
      this.modals.clear();
      this.listeners.clear();
      this.routines.clear();
      this.storage.clear();
    });
    plugin.registerMarkdownCodeBlockProcessor("habit", (source, el, ctx) => {
      if (this.active) ctx.addChild(new HabitView(this, el, source));
    });
    plugin.addCommand({ id: "habits-open", name: th($ => $.commands.openDashboard), callback: () => this.openDashboard() });
    plugin.addCommand({ id: "habits-create", name: th($ => $.commands.createHabit), callback: () => this.run(() => this.newHabit()) });
    plugin.addCommand({ id: "habits-record", name: th($ => $.commands.recordHabits), callback: () => this.openRecorder() });
    const change = (path: string) => { if (this.storage.invalidate(path)) this.refresh(); };
    plugin.registerEvent(app.vault.on("modify", f => change(f.path)));
    plugin.registerEvent(app.vault.on("create", f => change(f.path)));
    plugin.registerEvent(app.vault.on("delete", f => change(f.path)));
    plugin.registerEvent(app.vault.on("rename", (f, old) => { change(old); change(f.path); }));
    plugin.registerEvent(app.metadataCache.on("changed", f => change(f.path)));
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  refresh() { if (this.active) for (const fn of this.listeners) fn(); }

  async run(work: () => unknown) {
    if (!this.active) return;
    try { await work(); }
    catch (error) {
      if (!this.active) return;
      if (error instanceof HabitConflict) {
        new Notice(th($ => $.error.dataConflict, { detail: error.detail }));
        this.refresh();
      } else if (error instanceof CommentedFrontmatter) {
        new Notice(th($ => $.error.editMarkdown));
      } else {
        console.error("Personal Tools / Habits", error);
        new Notice(th($ => $.error.actionFailed));
      }
    }
  }

  private showModal(modal: Modal) {
    if (!this.active) return;
    const close = modal.onClose.bind(modal);
    modal.onClose = () => { this.modals.delete(modal); close(); };
    this.modals.add(modal);
    modal.open();
  }

  private showMenu(menu: Menu, evt: MouseEvent) {
    if (!this.active) return;
    this.menu?.hide();
    this.menu = menu;
    menu.onHide(() => { if (this.menu === menu) this.menu = undefined; });
    menu.showAtMouseEvent(evt);
  }

  openDashboard(): Promise<void> {
    return this.run(() => openDashboardNote(this.app, this.dashboardPath, DASHBOARD_TEMPLATE));
  }

  async loadHabits(folder: string, only?: string[]) {
    const snapshot = await this.storage.load(folder);
    if (!snapshot) return null;
    const names = only ? new Set(only.map(nfc)) : null;
    const order = new Map((this.prefs.habitOrder ?? []).map((name, i) => [nfc(name), i]));
    const rank = (name: string) => order.get(name) ?? Number.MAX_SAFE_INTEGER;
    return snapshot.habits.filter(h => !names || names.has(h.name)).sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  }

  async loadRoutines(folder: string) {
    const routines = (await this.storage.load(folder))?.routines ?? [];
    if (this.active) this.routines.set(folder, routines);
    return routines;
  }

  async createRoutineFile(name: string, folder: string) {
    const safe = safeFileName(name);
    if (!safe) throw new Error("Invalid routine name");
    await this.storage.ensureFolder(`${folder}/${this.prefs.routineDir}`);
    if (this.storage.sameName(folder, safe, this.prefs.routineDir)) throw new HabitConflict(safe);
    await this.storage.create(`${folder}/${this.prefs.routineDir}/${safe}.md`, "");
    return safe;
  }

  async setRoutine(h: Habit, name: string, silent = false) {
    await this.storage.updateProperties(h, fm => {
      if (name) fmSet(fm, "routine", name); else fmDel(fm, "routine");
    });
    if (this.active && !silent) new Notice(name ? th($ => $.routine.habitMoved, { habit: h.name, routine: name }) : th($ => $.routine.habitRemoved, { name: h.name }));
    this.refresh();
  }

  openRoutineMenu(evt: MouseEvent, r: RoutineInfo) {
    const menu = new Menu();
    menu.addItem(i => i.setTitle(th($ => $.colors.change)).setIcon("palette").onClick(() => this.openColorMenu(evt, r)));
    menu.addItem(i => i.setTitle(th($ => $.routine.addToThis)).setIcon("plus").onClick(() => this.run(() => this.newHabit(r.name, r.folder))));
    menu.addSeparator();
    menu.addItem(i => i.setTitle(th($ => $.ui.moveUp)).setIcon("arrow-up").onClick(() => this.run(() => this.moveRoutine(r, -1))));
    menu.addItem(i => i.setTitle(th($ => $.ui.moveDown)).setIcon("arrow-down").onClick(() => this.run(() => this.moveRoutine(r, 1))));
    menu.addItem(i => i.setTitle(th($ => $.routine.ungroup)).setIcon("ungroup").onClick(() => this.ungroupRoutine(r)));
    this.showMenu(menu, evt);
  }

  private ungroupRoutine(r: RoutineInfo) {
    this.showModal(new ConfirmModal(this.app, {
      title: th($ => $.routine.confirmUngroup, { name: r.name }),
      desc: [th($ => $.routine.ungroupHint)],
      okText: th($ => $.routine.ungroup),
      onOk: () => this.run(async () => {
        const destination = `${r.folder}/Archived routine - ${r.file.name}`;
        const habits = await this.loadHabits(r.folder);
        if (!habits) throw new HabitConflict(r.path);
        await this.storage.readForUpdate(r);
        if (this.app.vault.getAbstractFileByPath(destination)) throw new HabitConflict(destination);
        // Keep the routine available for retry if a member cannot be updated.
        for (const h of habits) {
          if (h.routine === r.name) await this.storage.updateProperties(h, fm => fmDel(fm, "routine"));
        }
        await this.storage.updateProperties(r, () => {}, destination);
        this.refresh();
      }),
    }));
  }

  async recordCheck(h: Habit, ds: string, on: boolean, notify = true) {
    if (h.period && ds < h.period.start) throw new HabitConflict(ds);
    await this.storage.setDay(h, ds, on ? (h.isItems ? h.items?.get(ds) ?? [] : true) : null);
    if (this.active && notify) {
      const [, m, d] = ds.split("-");
      new Notice(th($ => on ? $.record.markedDay : $.record.unmarkedDay, { name: h.name, month: m, day: d }));
    }
    this.refresh();
  }

  async recordValue(h: MeasureHabit, ds: string, value: number) {
    await this.storage.setDay(h, ds, value);
    this.refresh();
  }

  openHabitMenu(evt: MouseEvent, h: Habit) {
    const menu = new Menu();
    menu.addItem(i => i.setTitle(th($ => $.colors.change)).setIcon("palette").onClick(() => this.openColorMenu(evt, h)));
    menu.addItem(i => i.setTitle(th($ => $.challenge.changeStart)).setIcon("calendar").onClick(() => this.askStart(h)));
    if (h.kind === "check") {
      this.addPeriodItems(menu, h);
      menu.addItem(i => i.setTitle(th($ => h.isItems ? $.items.disable : $.items.enable)).onClick(() => this.run(() => this.storage.updateProperties(h, fm => {
        if (h.isItems) fmDel(fm, "items"); else fmSet(fm, "items", true);
      }))));
    }
    menu.addItem(i => i.setTitle(th($ => $.ui.moveUp)).setIcon("arrow-up").onClick(() => this.run(() => this.moveHabit(h, -1))));
    menu.addItem(i => i.setTitle(th($ => $.ui.moveDown)).setIcon("arrow-down").onClick(() => this.run(() => this.moveHabit(h, 1))));
    const routines = this.routines.get(h.folder) ?? [];
    for (const r of routines.filter(r => r.name !== h.routine)) {
      menu.addItem(i => i.setTitle(th($ => $.routine.moveTo, { name: r.name })).onClick(() => this.run(() => this.setRoutine(h, r.name))));
    }
    if (h.routine) menu.addItem(i => i.setTitle(th($ => $.routine.remove)).onClick(() => this.run(() => this.setRoutine(h, ""))));
    menu.addItem(i => i.setTitle(th($ => $.record.logPast)).onClick(() => this.openRecorder(new Date(), h.folder)));
    menu.addItem(i => i.setTitle(th($ => $.archive.move)).setIcon("archive").onClick(() => this.run(() => this.setArchived(h, true))));
    this.showMenu(menu, evt);
  }

  private addPeriodItems(menu: Menu, h: Habit) {
    if (h.period) {
      menu.addItem(i => i.setTitle(th($ => $.goals.setFrequency)).onClick(() => this.openGoals(h, new Date().getFullYear())));
      for (const n of [30, 66, 0]) {
        menu.addItem(i => i.setTitle(n > 0 ? th($ => $.challenge.extend, { count: n }) : th($ => $.challenge.removeDuration)).onClick(() => this.run(() => this.extendPeriod(h, n))));
      }
    }
    menu.addItem(i => i.setTitle(th($ => $.challenge.setDuration)).onClick(() => this.askPeriod(h)));
  }

  openPeriodMenu(evt: MouseEvent, h: Habit) {
    const menu = new Menu();
    this.addPeriodItems(menu, h);
    menu.addItem(i => i.setTitle(th($ => $.challenge.changeStart)).onClick(() => this.askStart(h)));
    this.showMenu(menu, evt);
  }

  async extendPeriod(h: Habit, n: number, confirmed = false) {
    if (n === 0 && h.period && !confirmed) {
      this.showModal(new ConfirmModal(this.app, {
        title: th($ => $.challenge.confirmRemove),
        desc: th($ => $.challenge.removeDetails, { name: h.name, count: h.period.days }),
        okText: th($ => $.challenge.removeDuration), onOk: () => this.run(() => this.extendPeriod(h, 0, true)),
      }));
      return;
    }
    await this.storage.updateProperties(h, fm => {
      if (n === 0) { fmDel(fm, "duration"); fmDel(fm, "start"); return; }
      fmSet(fm, "duration", (h.period?.days ?? 0) + n);
      if (!h.period) fmSet(fm, "start", fmt(new Date()));
    });
    this.refresh();
  }

  private askStart(h: Habit) {
    this.showModal(new DateModal(this.app, {
      title: th($ => $.challenge.startDate), desc: th($ => $.challenge.startHint), value: habitStart(h) || fmt(new Date()),
      onSubmit: ds => this.run(async () => {
        if (!validDate(ds)) throw new Error("Invalid habit date");
        await this.storage.updateProperties(h, fm => { fmSet(fm, "start", ds); });
        this.refresh();
      }),
    }));
  }

  private askPeriod(h: Habit) {
    this.showModal(new PeriodModal(this.app, {
      title: th($ => $.challenge.setDuration), days: h.period?.days ?? 66, start: h.period?.start || habitStart(h) || fmt(new Date()),
      onSubmit: (days, ds) => this.run(async () => {
        if (!validDate(ds) || !Number.isSafeInteger(days) || days <= 0) throw new Error("Invalid challenge period");
        await this.storage.updateProperties(h, fm => { fmSet(fm, "duration", days); fmSet(fm, "start", ds); });
        this.refresh();
      }),
    }));
  }

  openItems(h: Habit, ds: string) {
    const { names, last } = knownItems(h.items, fmt(addDays(new Date(), -60)));
    const [, m, d] = ds.split("-");
    this.showModal(new ItemsModal(this.app, {
      title: th($ => $.record.habitDate, { name: h.name, month: m, day: d }),
      known: names.filter(n => !h.hiddenItems.includes(n)), lastAmount: last,
      selected: (h.items?.get(ds) ?? []).map(splitItem), hasRecord: h.set.has(ds),
      onSubmit: items => this.run(async () => {
        if (h.period && ds < h.period.start) throw new HabitConflict(ds);
        await this.storage.setDay(h, ds, items);
        this.refresh();
        const names = new Set(items.map(item => splitItem(item).name));
        if (h.hiddenItems.some(name => names.has(name))) await this.storage.updateProperties(h, fm => {
          const hidden = asArray(fmGet(fm, "hiddenItems")).map(String).filter(name => !names.has(name));
          if (hidden.length) fmSet(fm, "hiddenItems", hidden); else fmDel(fm, "hiddenItems");
        });
      }),
      onClear: () => this.run(() => this.recordCheck(h, ds, false)),
      onHide: (name, done) => this.showModal(new ConfirmModal(this.app, {
        title: th($ => $.items.confirmRemove, { name }),
        desc: th($ => $.items.removeHint), okText: th($ => $.items.remove),
        onOk: () => this.run(async () => {
          await this.storage.updateProperties(h, fm => { fmSet(fm, "hiddenItems", [...new Set([...asArray(fmGet(fm, "hiddenItems")).map(String), name])]); });
          done(); this.refresh();
        }),
      })),
    }));
  }

  private async loadUnits(folder: string) {
    return buildUnits(((await this.loadHabits(folder)) ?? []).filter(h => !h.archived), await this.loadRoutines(folder));
  }

  private async saveOrder(units: Unit[]) {
    const names = units.flatMap(unitNames);
    await this.updatePrefs({ habitOrder: [...names, ...(this.prefs.habitOrder ?? []).filter(n => !names.includes(n))] });
  }

  private async moveHabit(h: Habit, delta: number) {
    const units = await this.loadUnits(h.folder);
    const i = units.findIndex(u => u.kind === "habit" ? u.h.path === h.path : u.kids.some(k => k.path === h.path));
    if (i < 0) return;
    const u = units[i];
    if (u.kind === "routine") {
      const j = u.kids.findIndex(k => k.path === h.path);
      if (j + delta < 0 || j + delta >= u.kids.length) return;
      [u.kids[j], u.kids[j + delta]] = [u.kids[j + delta], u.kids[j]];
    } else {
      if (!this.moveUnit(units, i, delta)) return;
    }
    await this.saveOrder(units);
  }

  private async moveRoutine(r: RoutineInfo, delta: number) {
    const units = await this.loadUnits(r.folder);
    const i = units.findIndex(u => u.kind === "routine" && u.routine.path === r.path);
    if (i >= 0 && unitNames(units[i]).length && this.moveUnit(units, i, delta)) await this.saveOrder(units);
  }

  private moveUnit(units: Unit[], i: number, delta: number) {
    let j = i + delta;
    while (j >= 0 && j < units.length && !unitNames(units[j]).length) j += delta;
    if (j < 0 || j >= units.length) return false;
    [units[i], units[j]] = [units[j], units[i]];
    return true;
  }

  async setArchived(h: Habit, on: boolean) {
    const dir = on ? this.prefs.archiveDir : this.prefs.habitsDir;
    const dest = `${h.folder}/${dir}/${h.file.name}`;
    await this.storage.updateProperties(h, fm => {
      if (on) fmSet(fm, "archived", true); else fmDel(fm, "archived");
    }, dest);
    this.refresh();
    if (this.active) new Notice(on ? th($ => $.archive.moved, { name: h.name }) : th($ => $.archive.restored, { name: h.name }));
  }

  openRecorder(date = new Date(), folder = this.prefs.folder) {
    this.showModal(new RecordModal(this.app, this, date, folder));
  }

  askValue(h: MeasureHabit, ds: string, cur: number, fallback: number) {
    const [, m, d] = ds.split("-");
    this.showModal(new NumberModal(this.app, {
      title: th($ => $.record.habitDate, { name: h.name, month: m, day: d }),
      desc: h.unit === UNIT_HOURS ? th($ => $.record.enterTime) : th($ => $.record.enterAmount),
      value: cur || fallback || 0, unit: h.unit, allowClear: cur > 0,
      onSubmit: v => this.run(() => this.recordValue(h, ds, v)),
    }));
  }

  openColorMenu(evt: MouseEvent, card: FileCard) {
    if (!this.active) return;
    const apply = (color: string) => this.run(async () => {
      await this.storage.updateProperties(card, fm => {
        if (color) fmSet(fm, "color", color); else fmDel(fm, "color");
      });
      this.refresh();
    });
    const doc = (evt.target as Node | null)?.ownerDocument || activeDocument;
    const win = doc.defaultView;
    if (!win) return;
    this.closeColor?.();
    const pop = doc.body.createDiv({ cls: "hg-pop" });
    const close = () => {
      pop.remove(); doc.removeEventListener("mousedown", outside, true); doc.removeEventListener("keydown", key, true);
      if (this.closeColor === close) this.closeColor = undefined;
    };
    const outside = (e: MouseEvent) => { if (!pop.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    this.closeColor = close;
    doc.addEventListener("mousedown", outside, true);
    doc.addEventListener("keydown", key, true);
    const cur = asString(fmGet(card.fm, "color")).toLowerCase();
    for (const [label, color] of [["default", ""], ...PRESET_COLORS] as const) {
      const on = cur === color;
      const row = pop.createEl("button", { cls: "hg-pop-row" + (on ? " is-on" : ""), attr: { "aria-pressed": String(on) } });
      row.createSpan({ cls: "hg-pop-sw" }).style.background = color || "var(--interactive-accent)";
      row.createSpan({ cls: "hg-pop-name", text: th($ => $.colors[label]) });
      if (on) row.createSpan({ cls: "hg-pop-check", text: "✓" });
      row.addEventListener("click", () => { close(); void apply(color); });
    }
    const label = pop.createEl("label", { cls: "hg-pop-row", text: th($ => $.colors.custom) });
    const input = label.createEl("input", { type: "color", attr: { "aria-label": th($ => $.colors.custom) } });
    if (/^#[a-f0-9]{6}$/i.test(cur)) input.value = cur;
    input.addEventListener("change", () => { const color = input.value; close(); void apply(color); });
    pop.style.left = `${Math.max(8, Math.min(evt.clientX || 80, win.innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min((evt.clientY || 80) + 8, win.innerHeight - pop.offsetHeight - 8))}px`;
  }

  openGoals(h: Habit, year: number) {
    this.showModal(new GoalsModal(this.app, {
      name: h.name, unit: h.kind === "measure" ? h.unit : "", year, measure: h.kind === "measure", color: h.color || this.prefs.color,
      explicit: h.kind === "measure" ? h.explicit : {}, freqs: h.freqsRaw, days: h.days,
      onSave: (goals, freqs, days) => this.run(async () => {
        await this.storage.updateProperties(h, fm => {
          if (h.kind === "measure") {
            if (Object.keys(goals).length) fmSet(fm, "monthGoals", goals); else fmDel(fm, "monthGoals");
          }
          const scheduled = Object.fromEntries(Object.entries(days).filter(([, values]) => values.length));
          if (Object.keys(scheduled).length) fmSet(fm, "weekdays", scheduled); else fmDel(fm, "weekdays");
          if (Object.keys(freqs).length) fmSet(fm, "weeklyTimes", freqs); else fmDel(fm, "weeklyTimes");
        });
        this.refresh();
        if (this.active) new Notice(th($ => $.goals.saved, { name: h.name }));
      }),
    }));
  }

  askMonthGoal(h: MeasureHabit, key: string, cur: number) {
    const [y, m] = key.split("-").map(Number);
    this.showModal(new NumberModal(this.app, {
      title: th($ => $.goals.monthHeading, { name: h.name, year: y, month: m }), desc: th($ => $.goals.dailyHint, { unit: unitLabel(h.unit) }),
      value: cur, unit: h.unit, allowClear: true,
      onSubmit: value => this.run(async () => {
        if (!Number.isFinite(value) || value < 0) throw new Error("Invalid goal");
        await this.storage.updateProperties(h, fm => {
          const goals: MonthMap = numMap(fmGet(fm, "monthGoals"));
          if (value > 0) goals[key] = value; else delete goals[key];
          if (Object.keys(goals).length) fmSet(fm, "monthGoals", goals); else fmDel(fm, "monthGoals");
        });
        this.refresh();
      }),
    }));
  }

  async newHabit(routine?: string, folder = this.prefs.folder) {
    const routines = (await this.loadRoutines(folder)).map(r => r.name);
    const habits = ((await this.loadHabits(folder)) ?? []).filter(h => !h.archived).map(h => ({ name: h.name, routine: routines.includes(h.routine) ? h.routine : "" }));
    const submit = (res: NewHabitResult) => this.run(() => this.storage.queue(`new:${folder}`, async () => {
      const { name, kind, unit, goal, freq, days, period, start } = res;
      if (kind === "routine") {
        const safe = await this.createRoutineFile(name, folder);
        const all = (await this.loadHabits(folder)) ?? [];
        for (const member of res.members) {
          const h = all.find(x => !x.archived && x.name === nfc(member));
          if (h) await this.setRoutine(h, safe, true);
        }
        if (this.active) new Notice(th($ => $.routine.created, { name: safe }));
        this.refresh();
        return;
      }
      const safe = safeFileName(name), date = start || fmt(new Date());
      if (!safe || !validDate(date)) throw new Error("Invalid habit name or start date");
      const { habitsDir, archiveDir } = this.prefs;
      const dir = `${folder}/${habitsDir}`;
      await this.storage.ensureFolder(dir);
      if (this.storage.sameName(folder, safe, habitsDir, archiveDir)) throw new HabitConflict(safe);
      const group = res.routine ? (res.newRoutine ? await this.createRoutineFile(res.routine, folder) : res.routine) : "";
      const key = monthKey(new Date());
      const fm: string[] = [];
      if (kind === "measure") {
        fm.push(`unit: ${JSON.stringify(normalizeUnit(unit))}`);
        if (Number.isFinite(goal) && goal > 0) fm.push(`monthGoals:`, `  "${key}": ${goal}`);
      }
      if (days?.length) fm.push(`weekdays:`, `  "${key}": [${WD_ORDER.filter(d => days.includes(d)).join(", ")}]`);
      else if (Number.isFinite(freq) && freq > 0) fm.push(`weeklyTimes:`, `  "${key}": ${freq}`);
      if (Number.isSafeInteger(period) && period > 0) fm.push(`duration: ${period}`);
      fm.push(`start: ${date}`);
      if (kind === "items") fm.push(`items: true`);
      if (group) fm.push(`routine: ${JSON.stringify(group)}`);
      await this.storage.create(`${dir}/${safe}.md`, `---\n${fm.join("\n")}\n---\n`);
      if (this.active) new Notice(th($ => $.create.created, { name: safe }));
      this.refresh();
    }));
    this.showModal(new NewHabitModal(this.app, submit, { routines, habits, routine: routine ? nfc(routine) : "" }));
  }

  async updatePrefs(changes: Partial<Prefs>) {
    const next = this.settingsQueue.then(async () => {
      if (!this.active) return;
      const prefs = normalizePrefs({ ...this.prefs, ...changes });
      await this.save(structuredClone(prefs));
      if (!this.active) return;
      if ((["habitsDir", "routineDir", "archiveDir"] as const).some(key => prefs[key] !== this.prefs[key])) this.storage.invalidateAll();
      this.prefs = prefs;
      this.refresh();
    });
    this.settingsQueue = next.catch(() => {});
    await next;
  }
}
