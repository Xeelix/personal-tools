import { MarkdownView, normalizePath, parseYaml, TFile, TFolder } from "obsidian";
import type { App } from "obsidian";
import { hasControl, isRecord } from "../../../core/values";
import { fmGet, normalizeUnit } from "../domain/frontmatter";
import { HabitConflict, readDays, rewriteDay, validDate } from "../domain/records";
import type { DayMode, DayValue } from "../domain/records";
import type { Frontmatter, Habit, HabitBase, MonthDays, MonthMap, Prefs, RoutineInfo } from "../domain/types";

export class CommentedFrontmatter extends Error {}

export const nfc = (s: string) => s.normalize("NFC");
export const asString = (v: unknown) => typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "";
export const asArray = (v: unknown): unknown[] => Array.isArray(v) ? v : v == null || v === "" ? [] : [v];
export function asRecord(v: unknown): Frontmatter { return v && typeof v === "object" && !Array.isArray(v) ? v as Frontmatter : {}; }
export function numMap(v: unknown): MonthMap {
  const out: MonthMap = {};
  for (const [k, x] of Object.entries(asRecord(v))) {
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(k)) continue;
    const n = Number(x);
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return out;
}

export function folderValue(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const path = v.trim();
  if (!path || hasControl(path) || /^[/\\]|[\\:*?"<>|]/.test(path)) return null;
  if (path.split("/").some(part => !part || part.trim() !== part || part.startsWith("."))) return null;
  return normalizePath(nfc(path));
}

interface Snapshot { habits: Habit[]; routines: RoutineInfo[] }
interface Cache { promise?: Promise<Snapshot | null>; watching: number; habits: Map<string, Habit> }
type FileSnapshot = Pick<Habit, "file" | "path" | "fm">;

export class HabitsStorage {
  private cache = new Map<string, Cache>();
  private pending = new Map<string, Promise<unknown>>();
  constructor(private app: App, private prefs: () => Prefs, private signal: AbortSignal) {}

  private assertActive() {
    if (this.signal.aborted) throw new Error("Habits is disabled");
  }

  clear() { this.cache.clear(); }
  invalidateAll() { for (const cache of this.cache.values()) { cache.promise = undefined; cache.habits.clear(); } }
  watch(path: string) {
    const cache = this.entry(path);
    cache.watching++;
    return () => { if (--cache.watching === 0 && this.cache.get(path) === cache) this.cache.delete(path); };
  }

  private entry(path: string) {
    let cache = this.cache.get(path);
    if (!cache) { cache = { watching: 0, habits: new Map() }; this.cache.set(path, cache); }
    return cache;
  }

  affected(folder: string, path: string) {
    path = nfc(path);
    if (folder === path || folder.startsWith(`${path}/`)) return true;
    const { habitsDir, archiveDir, routineDir } = this.prefs();
    return [habitsDir, archiveDir, routineDir].some(sub => {
      const dir = `${folder}/${nfc(sub)}`;
      return path === dir || (path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes("/") && /\.md$/i.test(path));
    });
  }

  invalidate(path: string) {
    let changed = false;
    for (const [folder, cache] of this.cache) if (this.affected(folder, path)) {
      cache.promise = undefined;
      if (/\.md$/i.test(path)) cache.habits.delete(path);
      else cache.habits.clear();
      changed = true;
    }
    return changed;
  }

  async load(folder: string): Promise<Snapshot | null> {
    this.assertActive();
    const cache = this.entry(folder);
    try {
      while (!this.signal.aborted) {
        const promise = cache.promise ??= this.readFolder(folder, cache.habits).then(snapshot => {
          if (cache.promise === promise) cache.habits = new Map(snapshot?.habits.map(h => [h.path, h]));
          return snapshot;
        });
        try {
          const snapshot = await promise;
          if (cache.promise === promise && !this.signal.aborted) return snapshot;
        } catch (error) {
          if (cache.promise === promise) { cache.promise = undefined; throw error; }
        }
      }
      return null;
    } finally {
      if (!cache.watching && this.cache.get(folder) === cache) this.cache.delete(folder);
    }
  }

  private async readFolder(folder: string, previous: ReadonlyMap<string, Habit>): Promise<Snapshot | null> {
    const root = this.app.vault.getAbstractFileByPath(folder);
    if (!(root instanceof TFolder)) return null;
    const { habitsDir, archiveDir, routineDir } = this.prefs();
    const list = this.files(root, habitsDir);
    const archive = this.files(root, archiveDir);
    const routines = this.files(root, routineDir);
    const read = async (file: TFile) => {
      this.assertActive();
      const text = await this.app.vault.cachedRead(file);
      const fm = readFrontmatter(text);
      return { file, text, fm, name: nfc(file.basename), path: file.path };
    };
    const files = [...list, ...archive];
    const archived = new Set(archive);
    const counts = new Map<string, number>();
    for (const file of files) {
      const name = nfc(file.basename);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const loadHabit = async (file: TFile) => {
      const duplicate = counts.get(nfc(file.basename))! > 1;
      const cached = previous.get(file.path);
      if (cached?.file === file && (cached.key === file.path) === duplicate) return cached;
      const row = await read(file);
      if (row.fm["habit-dashboard"]) return;
      return materializeHabit(row, folder, archived.has(file), duplicate);
    };
    const [habits, rRows] = await Promise.all([Promise.all(files.map(loadHabit)), Promise.all(routines.map(read))]);
    return {
      habits: habits.filter((h): h is Habit => h !== undefined),
      routines: rRows.map(r => ({ file: r.file, path: r.path, name: r.name, folder, key: `${folder}/${routineDir}/${r.name}`, fm: r.fm, color: asString(fmGet(r.fm, "color")) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  private files(root: TFolder, name: string): TFile[] {
    const child = root.children.find(c => c instanceof TFolder && nfc(c.name) === nfc(name));
    return child instanceof TFolder ? child.children.filter((f): f is TFile => f instanceof TFile && f.extension.toLowerCase() === "md") : [];
  }

  sameName(folder: string, name: string, ...dirs: string[]) {
    const root = this.app.vault.getAbstractFileByPath(folder);
    return root instanceof TFolder && dirs.some(dir => this.files(root, dir).some(file => nfc(file.basename).toLowerCase() === nfc(name).toLowerCase()));
  }

  async queue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const next = (this.pending.get(key) || Promise.resolve()).catch(() => {}).then(() => { this.assertActive(); return task(); });
    this.pending.set(key, next);
    try { return await next; }
    finally { if (this.pending.get(key) === next) this.pending.delete(key); }
  }

  private assertFile(s: FileSnapshot) {
    this.assertActive();
    if (s.file.path !== s.path || this.app.vault.getAbstractFileByPath(s.path) !== s.file) throw new HabitConflict(s.path);
  }

  private assertEditor(s: FileSnapshot, disk: string) {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file === s.file && view.getMode() === "source" && view.editor.getValue() !== disk.replace(/\r\n?/g, "\n")) {
        throw new HabitConflict(s.path);
      }
    }
  }

  async ensureFolder(path: string): Promise<void> {
    const segments = path.split("/");
    for (let i = 1; i <= segments.length; i++) {
      this.assertActive();
      const dir = segments.slice(0, i).join("/");
      const current = this.app.vault.getAbstractFileByPath(dir);
      if (current instanceof TFolder) continue;
      if (current) throw new HabitConflict(dir);
      try { await this.app.vault.createFolder(dir); }
      catch (error) { if (!(this.app.vault.getAbstractFileByPath(dir) instanceof TFolder)) throw error; }
    }
  }

  async create(path: string, text: string, reuse = false): Promise<TFile> {
    this.assertActive();
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile && reuse) return existing;
    if (existing) throw new HabitConflict(path);
    try { return await this.app.vault.create(path, text); }
    catch (error) {
      const current = this.app.vault.getAbstractFileByPath(path);
      if (current instanceof TFile && reuse) return current;
      throw error;
    }
  }

  async setDay(h: Habit, ds: string, desired: DayValue): Promise<void> {
    await this.queue(h.path, () => this.app.vault.process(h.file, text => {
      this.assertFile(h);
      this.assertEditor(h, text);
      const fm = readFrontmatter(text);
      // These properties can change how the same line is interpreted or where to record it.
      for (const prop of ["unit", "items", "archived", "duration", "start"] as const) {
        if (!equal(fmGet(fm, prop), fmGet(h.fm, prop))) throw new HabitConflict(ds);
      }
      const mode = dayMode(h.fm);
      const expected = h.kind === "measure" ? h.entries.get(ds) ?? null : h.set.has(ds) ? mode.kind === "items" ? h.items?.get(ds) ?? [] : true : null;
      return rewriteDay(text, ds, expected, desired, mode, h.recordSignatures.get(ds));
    }));
    this.invalidate(h.path);
  }

  async readForUpdate(s: FileSnapshot) {
    this.assertFile(s);
    const disk = await this.app.vault.read(s.file);
    this.assertFile(s);
    this.assertEditor(s, disk);
    return disk;
  }

  async updateProperties(s: FileSnapshot, edit: (fm: Frontmatter) => void, destination?: string) {
    await this.queue(s.path, async () => {
      if (destination && destination !== s.path) {
        await this.ensureFolder(destination.slice(0, destination.lastIndexOf("/")));
        if (this.app.vault.getAbstractFileByPath(destination)) throw new HabitConflict(destination);
      }
      const disk = await this.readForUpdate(s);
      // Compare only properties actually changed by this action. Merge unrelated properties.
      const base = structuredClone(s.fm);
      const wanted = structuredClone(s.fm);
      edit(wanted);
      const keys = [...new Set([...Object.keys(base), ...Object.keys(wanted)])].filter(k => !equal(base[k], wanted[k]));
      if (keys.length) {
        // Obsidian reserializes the YAML block. Leave possible comments intact instead.
        if (/(?:^|\s)#/.test(frontmatterYaml(disk) ?? "")) throw new CommentedFrontmatter();
        await this.app.fileManager.processFrontMatter(s.file, (fm: unknown) => {
          this.assertFile(s);
          if (!isRecord(fm)) throw new HabitConflict(s.path);
          if (keys.some(k => !equal(fm[k], base[k]) && !equal(fm[k], wanted[k]))) throw new HabitConflict(s.path);
          for (const k of keys) {
            if (Object.hasOwn(wanted, k)) fm[k] = wanted[k]; else delete fm[k];
          }
        });
      }
      if (destination && destination !== s.path) {
        this.assertFile(s);
        if (this.app.vault.getAbstractFileByPath(destination)) throw new HabitConflict(destination);
        await this.app.fileManager.renameFile(s.file, destination);
      }
    });
    this.invalidate(s.path);
    if (destination) this.invalidate(destination);
  }
}

function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const other = b as Frontmatter;
  const entries = Object.entries(a);
  return entries.length === Object.keys(other).length && entries.every(([k, v]) => Object.hasOwn(other, k) && equal(v, other[k]));
}

function frontmatterYaml(text: string): string | undefined {
  if (!/^\ufeff?---[ \t]*(?:\r\n|\n|\r)/.test(text)) return;
  const m = text.replace(/\r\n?/g, "\n").match(/^\ufeff?---[ \t]*\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*$/m);
  if (!m) throw new Error("Unclosed habit frontmatter");
  return m[1];
}

function readFrontmatter(text: string): Frontmatter {
  const yaml = frontmatterYaml(text);
  return yaml ? asRecord(parseYaml(yaml)) : {};
}

function dayMode(fm: Frontmatter): DayMode {
  const unit = normalizeUnit(fmGet(fm, "unit"));
  return typeof unit === "string" && unit ? { kind: "measure", unit } : { kind: fmGet(fm, "items") ? "items" : "check" };
}

function materializeHabit({ file, text, fm, name, path }: { file: TFile; text: string; fm: Frontmatter; name: string; path: string }, folder: string, inArchive: boolean, sameNames: boolean): Habit {
  const freqsRaw = numMap(fmGet(fm, "weeklyTimes"));
  const days: MonthDays = {};
  for (const [k, v] of Object.entries(asRecord(fmGet(fm, "weekdays")))) {
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(k) || !Array.isArray(v)) continue;
    const nums = [...new Set(v.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))];
    if (nums.length) days[k] = nums;
  }
  const freqs = { ...freqsRaw };
  for (const [k, v] of Object.entries(days)) freqs[k] = v.length;
  const startRaw = fmGet(fm, "start");
  const start = startRaw instanceof Date ? startRaw.toISOString().slice(0, 10) : asString(startRaw).slice(0, 10);
  const startDate = validDate(start) ? start : "";
  const mode = dayMode(fm);
  const set = new Set<string>(), items = new Map<string, string[]>(), entries = new Map<string, number>(), conflicts: string[] = [];
  const recordSignatures = new Map<string, string>();
  for (const [ds, day] of readDays(text, mode)) {
    if (day.conflict) { conflicts.push(ds); continue; }
    recordSignatures.set(ds, day.signature);
    if (day.value === null) continue;
    set.add(ds);
    if (typeof day.value === "number") entries.set(ds, day.value);
    else if (Array.isArray(day.value)) items.set(ds, day.value);
  }
  const base: HabitBase = {
    name, key: sameNames ? path : `${folder}/${name}`, file, folder, path, fm,
    color: asString(fmGet(fm, "color")), freqs, freqsRaw, days, conflicts, recordSignatures, items: mode.kind === "items" ? items : null,
    isItems: mode.kind === "items", archived: inArchive || !!fmGet(fm, "archived"), startDate,
    hiddenItems: asArray(fmGet(fm, "hiddenItems")).map(String), routine: nfc(asString(fmGet(fm, "routine"))),
  };
  if (mode.kind === "measure") {
    const explicit = numMap(fmGet(fm, "monthGoals"));
    return { ...base, kind: "measure", unit: mode.unit, entries, set, explicit, monthGoals: explicit };
  }
  const duration = Number(fmGet(fm, "duration"));
  return { ...base, kind: "check", set, period: Number.isSafeInteger(duration) && duration > 0 && startDate ? { days: duration, start: startDate } : null };
}
