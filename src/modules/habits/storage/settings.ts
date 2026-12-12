import { DEFAULT_SETTINGS } from "../domain/constants";
import { asRecord, folderValue } from "./habits-storage";
import type { Prefs } from "../domain/types";

export function normalizePrefs(saved: unknown): Prefs {
  const v = asRecord(saved), defaults = DEFAULT_SETTINGS;
  const names = ["habitsDir", "archiveDir", "routineDir"] as const;
  const dirs = names.map(k => {
    const s = folderValue(v[k]);
    return s && !s.includes("/") ? s : defaults[k];
  });
  const [habitsDir, archiveDir, routineDir] = new Set(dirs.map(s => s.toLowerCase())).size === dirs.length ? dirs : names.map(k => defaults[k]);
  const flags = (key: string) => Object.fromEntries(Object.entries(asRecord(v[key])).filter(([, b]) => typeof b === "boolean")) as Record<string, boolean>;
  return {
    folder: folderValue(v.folder) ?? defaults.folder,
    color: typeof v.color === "string" && /^#[\da-f]{6}$/i.test(v.color) ? v.color : "",
    weekStart: v.weekStart === 0 ? 0 : 1,
    todayCollapsed: v.todayCollapsed === true,
    todayMode: v.todayMode === "week" ? "week" : "day",
    gridMode: v.gridMode === "half" ? "half" : "year",
    clickToToggle: v.clickToToggle !== false,
    habitsDir, routineDir, archiveDir,
    habitOrder: Array.isArray(v.habitOrder) ? v.habitOrder.filter(n => typeof n === "string") : [],
    modes: Object.fromEntries(Object.entries(asRecord(v.modes)).filter(([, m]) => m === "year" || m === "month")) as Record<string, string>,
    goalsFolded: flags("goalsFolded"),
    routineFolded: flags("routineFolded"),
  };
}
