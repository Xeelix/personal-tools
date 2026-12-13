import type { Dashboard, ModuleContext } from "../../core/registry";
import { t } from "../../core/i18n";
import { Notice } from "obsidian";
import { Habits } from "./habits";

export function register({ plugin, prefs, savePrefs, dashboardPath }: ModuleContext): Dashboard {
  const habits = new Habits(plugin, prefs, savePrefs, dashboardPath);
  habits.register();
  return {
    openDashboard: () => habits.openDashboard(),
    settings: [{
      name: t($ => $.settings.calendar),
      desc: t($ => $.settings.calendarDescription),
      render: setting => {
        setting.addButton(button => button.setButtonText(t($ => $.settings.openCalendar)).onClick(async () => {
          try { await habits.openDashboard(); }
          catch { new Notice(t($ => $.settings.openCalendarFailed)); }
        }));
      },
    }],
  };
}
