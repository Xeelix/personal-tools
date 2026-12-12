import { registerNavigation } from "./navigation";
import { getLanguage as getObsidianLanguage, Plugin } from "obsidian";
import { resolveLanguage, setLanguage } from "./i18n";
import { activateModules, ModuleSettings } from "./module-settings";
import { PersonalToolsSettingsTab } from "./settings-tab";
import { registerFinance } from "./modules/finance";
import { registerHabits } from "./modules/habits";

export default class PersonalToolsPlugin extends Plugin {
  async onload() {
    await setLanguage(resolveLanguage(getObsidianLanguage()));
    const settings = await ModuleSettings.load(this);
    let finance: ReturnType<typeof registerFinance> | undefined;
    let habits: ReturnType<typeof registerHabits> | undefined;
    const state = await activateModules(settings, {
      finance: () => { finance = registerFinance(this, () => settings.dashboardPath("finance")); },
      habits: () => { habits = registerHabits(this, settings.habitsPrefs(), prefs => settings.setHabitsPrefs(prefs), () => settings.dashboardPath("habits")); },
    });
    for (const [id, error] of state.failed) console.error(`Personal Tools: could not start ${id}`, error);
    registerNavigation(this, state.active, () => settings.dashboardPath("home"), async id => {
      const target = id === "finance" ? finance : habits;
      await target?.openDashboard();
    });
    this.addSettingTab(new PersonalToolsSettingsTab(this, settings, state, habits));
  }
}
