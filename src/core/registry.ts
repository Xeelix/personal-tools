import type { Plugin } from "obsidian";
import { t } from "./i18n";

export const modules = {
  finance: {
    icon: "wallet",
    label: () => t($ => $.module.finance),
    description: () => t($ => $.module.financeDescription),
  },
  habits: {
    icon: "calendar-check",
    label: () => t($ => $.module.habits),
    description: () => t($ => $.module.habitsDescription),
  },
};

export type ModuleId = keyof typeof modules;
export const moduleIds = Object.keys(modules) as ModuleId[];

export interface ModuleContext {
  plugin: Plugin;
  dashboardPath(): string;
  prefs: unknown;
  savePrefs(prefs: unknown): Promise<void>;
}

export interface Dashboard {
  openDashboard(): Promise<void>;
  settingsHint?: string;
  renderSettings?(container: HTMLElement): void;
}
