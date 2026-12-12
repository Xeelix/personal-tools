import { addDays, fmt, toDate, weekMonthKey, weekStartOf } from "./dates";
import type { Habit, MonthDays, MonthMap, Schedule } from "./types";

export function weekCounts(set: Set<string>, weekStart: number) {
  const counts = new Map<string, number>();
  for (const s of set) {
    const k = fmt(weekStartOf(toDate(s), weekStart));
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return counts;
}

export function freqOfWeek(freqs: MonthMap | undefined, ws: Date) {
  const f = goalForMonth(freqs || {}, weekMonthKey(ws));
  return f > 0 && f < 7 ? Math.round(f) : 0;
}

export function computeWeeklyStats(set: Set<string>, today: Date, freqOf: (d: Date) => number, weekStart: number) {
  const counts = weekCounts(set, weekStart);
  const hit = (k: string) => { const f = freqOf(toDate(k)); return f > 0 && (counts.get(k) || 0) >= f; };
  const thisWeek = weekStartOf(today, weekStart);
  const thisCount = counts.get(fmt(thisWeek)) || 0;
  const goal = freqOf(thisWeek);

  let current = 0;
  let w = hit(fmt(thisWeek)) ? thisWeek : addDays(thisWeek, -7);
  while (hit(fmt(w))) { current++; w = addDays(w, -7); }

  let longest = 0, run = 0, prev: Date | null = null;
  for (const k of [...counts.keys()].filter(hit).sort()) {
    run = prev && fmt(addDays(prev, 7)) === k ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = toDate(k);
  }
  return { total: set.size, current, longest, thisCount, doneToday: set.has(fmt(today)), weekDone: thisCount >= goal };
}

export function isSchedDay(fr: MonthMap | undefined, dd: MonthDays | undefined, date: Date, today: Date, weekStart: number) {
  if (!dd || !Object.keys(dd).length) return false;
  const ws = weekStartOf(today, weekStart);
  if (fmt(weekStartOf(date, weekStart)) !== fmt(ws)) return false;
  const sc = scheduleAt(fr, dd, weekMonthKey(ws));
  return !!(sc && sc.days && sc.days.includes(date.getDay()));
}

export function scheduleAt(fr: MonthMap | undefined, dd: MonthDays | undefined, key: string): Schedule | null {
  const ks = [...new Set([...Object.keys(fr || {}), ...Object.keys(dd || {})])].filter((k) => k <= key).sort();
  if (!ks.length) return null;
  const k = ks[ks.length - 1];
  if (dd && dd[k] && dd[k].length) return { days: dd[k] };
  return { n: Number(fr && fr[k]) || 0 };
}

export function goalForMonth(goals: MonthMap | null | undefined, key: string) {
  if (!goals) return 0;
  if (goals[key] != null) return Number(goals[key]) || 0;
  const earlier = Object.keys(goals).filter((k) => k < key).sort();
  return earlier.length ? Number(goals[earlier[earlier.length - 1]]) || 0 : 0;
}

export function computeStats(set: Set<string>, today: Date) {
  let current = 0;
  let d = set.has(fmt(today)) ? today : addDays(today, -1);
  while (set.has(fmt(d))) { current++; d = addDays(d, -1); }

  let longest = 0, run = 0, prev: Date | null = null;
  for (const s of [...set].sort()) {
    run = prev && fmt(addDays(prev, 1)) === s ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = toDate(s);
  }

  const monthPrefix = fmt(today).slice(0, 8);
  let monthDone = 0;
  for (const s of set) if (s.startsWith(monthPrefix) && s <= fmt(today)) monthDone++;

  return { total: set.size, current, longest, monthDone, monthDays: new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate(), doneToday: set.has(fmt(today)) };
}

export function habitStart(h: Habit) {
  if (h.period && h.period.start) return h.period.start;
  if (h.startDate) return h.startDate;
  const all = h.kind === "check" ? [...h.set] : [...h.entries].filter(([, v]) => v > 0).map(([d]) => d);
  return all.reduce((a, d) => (!a || d < a ? d : a), "");
}

export function doneOf(h: Habit, ds: string) {
  return h.kind === "check" ? h.set.has(ds) : (h.entries.get(ds) || 0) >= (goalForMonth(h.monthGoals, ds.slice(0, 7)) || 0.0001);
}
export function recOf(h: Habit, ds: string) {
  return h.kind === "check" ? h.set.has(ds) : (h.entries.get(ds) || 0) > 0;
}
export function startedBy(h: Habit, ds: string, todayStr: string) {
  if (ds >= todayStr) return true;
  const start = habitStart(h);
  return !!start && start <= ds;
}
