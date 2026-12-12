import type { Dashboard, ModuleContext } from "../../core/registry";
import { t } from "../../core/i18n";
import { Notice, Setting } from "obsidian";
import { Habits } from "./habits";

export function register({ plugin, prefs, savePrefs, dashboardPath }: ModuleContext): Dashboard {
  const habits = new Habits(plugin, prefs, savePrefs, dashboardPath);
  habits.register();
  return {
    openDashboard: () => habits.openDashboard(),
    renderSettings(container) {
      new Setting(container)
        .setName(t($ => $.settings.calendar))
        .setDesc(t($ => $.settings.calendarDescription))
        .addButton(button => button.setButtonText(t($ => $.settings.openCalendar)).onClick(async () => {
          try { await habits.openDashboard(); }
          catch { new Notice(t($ => $.settings.openCalendarFailed)); }
        }));
    },
  };
}
