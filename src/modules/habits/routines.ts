import type { DateStr, Habit, MeasureHabit, RoutineInfo } from "./types";
import { addDays, fmt, toDate } from "./dates";
import { habitStart } from "./stats";
import { doneOf, startedBy } from "./render/today";

export type Unit =
  | { kind: "habit"; h: Habit }
  | { kind: "routine"; routine: RoutineInfo; kids: Habit[] };

const nfc = (s: string) => s.normalize("NFC");

export function buildUnits(habits: Habit[], routines: RoutineInfo[]): Unit[] {
  const byName = new Map(routines.map((r) => [nfc(r.name), r]));
  const units: Unit[] = [];
  const placed = new Map<string, Extract<Unit, { kind: "routine" }>>();
  for (const h of habits) {
    const r = h.routine ? byName.get(nfc(h.routine)) : undefined;
    if (!r) { units.push({ kind: "habit", h }); continue; }
    let u = placed.get(nfc(r.name));
    if (!u) { u = { kind: "routine", routine: r, kids: [] }; placed.set(nfc(r.name), u); units.push(u); }
    u.kids.push(h);
  }
  for (const r of routines) if (!placed.has(nfc(r.name))) units.push({ kind: "routine", routine: r, kids: [] });
  return units;
}

export function unitNames(u: Unit): string[] {
  return u.kind === "habit" ? [u.h.name] : u.kids.map((k) => k.name);
}

export function routineDay(kids: Habit[], ds: DateStr, todayStr: DateStr) {
  let done = 0, total = 0;
  for (const h of kids) {
    if (!startedBy(h, ds, todayStr)) continue;
    total++;
    if (doneOf(h, ds)) done++;
  }
  return { done, total };
}

export function routineStats(kids: Habit[], today: Date) {
  const todayStr = fmt(today);
  const entries = new Map<DateStr, number>();
  const full = new Set<DateStr>();
  let first = "";
  for (const h of kids) { const s = habitStart(h); if (s && (!first || s < first)) first = s; }
  if (first) {
    for (let d = toDate(first); fmt(d) <= todayStr; d = addDays(d, 1)) {
      const ds = fmt(d);
      const { done, total } = routineDay(kids, ds, todayStr);
      if (!total || !done) continue;
      entries.set(ds, done / total);
      if (done === total) full.add(ds);
    }
  }
  const t = routineDay(kids, todayStr, todayStr);
  let streak = 0;
  for (let d = full.has(todayStr) ? today : addDays(today, -1); full.has(fmt(d)); d = addDays(d, -1)) streak++;
  let wd = 0, wt = 0;
  for (let i = 0; i < 7; i++) { const r = routineDay(kids, fmt(addDays(today, -i)), todayStr); wd += r.done; wt += r.total; }
  return { entries, full, todayDone: t.done, todayTotal: t.total, streak, weekPct: wt ? Math.round((wd / wt) * 100) : 0 };
}

export function routineAsHabit(r: RoutineInfo, entries: Map<DateStr, number>): MeasureHabit {
  return {
    kind: "measure", name: r.name, key: r.key, fm: {}, color: r.color, freqs: {}, freqsRaw: {}, days: {},
    file: r.file, folder: r.folder, path: r.path, conflicts: [], recordSignatures: new Map(), items: null,
    isItems: false, archived: false, startDate: "", hiddenItems: [], routine: "",
    set: new Set(entries.keys()), unit: "", entries, explicit: {}, monthGoals: { "0000-01": 1 },
  };
}
