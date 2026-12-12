import type { Plugin } from "obsidian";
import { Habits } from "./habits";
import type { Prefs } from "./types";
export { Habits } from "./habits";
export type { Prefs } from "./types";
export { normalizePrefs } from "./settings";

export function registerHabits(plugin: Plugin, saved: unknown, save: (prefs: Prefs) => Promise<void>, customPath: () => string): Habits {
  const habits = new Habits(plugin, saved, save, customPath);
  habits.register();
  return habits;
}
