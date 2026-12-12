import { registerNavigation } from "./core/navigation";
import { getLanguage as getObsidianLanguage, Plugin } from "obsidian";
import { resolveLanguage, setLanguage } from "./core/i18n";
import { activateModules, ModuleSettings } from "./core/module-settings";
import { PersonalToolsSettingsTab } from "./core/settings-tab";
import type { Dashboard, ModuleId } from "./core/registry";

const loaders = {
  finance: () => import("./modules/finance"),
  habits: () => import("./modules/habits"),
} satisfies Record<ModuleId, () => Promise<unknown>>;

export default class PersonalToolsPlugin extends Plugin {
  async onload() {
    await setLanguage(resolveLanguage(getObsidianLanguage()));
    const settings = await ModuleSettings.load(this);
    const state = await activateModules<Dashboard>(settings, async id => {
      const { register } = await loaders[id]();
      return register({
        plugin: this,
        dashboardPath: () => settings.dashboardPath(id),
        prefs: settings.prefs(id),
        savePrefs: prefs => settings.setPrefs(id, prefs),
      });
    });
    for (const [id, error] of state.failed) console.error(`Personal Tools: could not start ${id}`, error);
    registerNavigation(this, state.active, () => settings.dashboardPath("home"));
    this.addSettingTab(new PersonalToolsSettingsTab(this, settings, state));
  }
}
