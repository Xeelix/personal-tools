import { UNIT_HOURS, UNIT_MINUTES, UNIT_PAGES } from "./constants";
import type { Frontmatter } from "./types";

export type FmName = "unit" | "monthGoals" | "weeklyTimes" | "weekdays" | "duration" | "start" | "archived" | "hiddenItems" | "items" | "color" | "routine";

const UNIT_ALIASES: Record<string, string> = {
  hours: UNIT_HOURS, hour: UNIT_HOURS, hrs: UNIT_HOURS, hr: UNIT_HOURS, h: UNIT_HOURS,
  minutes: UNIT_MINUTES, minute: UNIT_MINUTES, mins: UNIT_MINUTES, min: UNIT_MINUTES,
  pages: UNIT_PAGES, page: UNIT_PAGES, pg: UNIT_PAGES,
};

export function fmGet(fm: Frontmatter | null | undefined, name: FmName): unknown {
  const value = fm?.[name];
  return value === null || value === "" || value === false ? undefined : value;
}

export function fmDel(fm: Frontmatter, name: FmName) { delete fm[name]; }

export function fmSet(fm: Frontmatter, name: FmName, value: unknown) { fm[name] = value; }

export function normalizeUnit(unit: unknown) {
  if (typeof unit !== "string") return unit;
  const key = unit.trim().toLowerCase();
  return Object.hasOwn(UNIT_ALIASES, key) ? UNIT_ALIASES[key] : unit.trim();
}
