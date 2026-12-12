import { defaultPaths } from "../../../core/paths";
import type { Prefs } from "./types";

// Stable unit IDs used by the English Markdown schema.
export const UNIT_HOURS = "hours";
export const UNIT_MINUTES = "minutes";
export const UNIT_PAGES = "pages";

// Defaults

export const DEFAULT_SETTINGS: Prefs = {
  folder: defaultPaths.habitsFolder,
  color: "",
  weekStart: 1, // 0 = Sunday, 1 = Monday
  todayCollapsed: false,
  todayMode: "day",
  gridMode: "year",
  clickToToggle: true,
  routineDir: "routine",
  habitsDir: "list",
  archiveDir: "archive",
};

// Keep the Markdown and path language-neutral. The block renders its own localized heading.
export const DASHBOARD_TEMPLATE = `---
habit-dashboard: true
---

\`\`\`habit
\`\`\`
`;

export const WD_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const PRESET_COLORS = [
  ["violet", "#7567d9"], ["blue", "#3f7fd1"], ["teal", "#2c9a92"], ["green", "#4f9d5d"],
  ["amber", "#c98a2b"], ["orange", "#d57a45"], ["rose", "#cf5f66"], ["pink", "#c55f95"],
] as const;

export const WEEK_MS = 7 * 86400000;
