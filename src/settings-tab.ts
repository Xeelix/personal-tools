import { normalizePrefs } from "./modules/habits/settings";
import { validDashboardPath } from "./navigation";
import { Notice, PluginSettingTab, Setting } from "obsidian";
import type { Plugin } from "obsidian";
import { defaultHomePath, defaultFinancePath, type DashboardId, moduleIds } from "./module-settings";
import type { ModuleId, ModuleSettings } from "./module-settings";
import { t } from "./i18n";

type ModuleState = { active: Set<ModuleId>; failed: Map<ModuleId, unknown> };
const label = (id: ModuleId) => id === "finance" ? t($ => $.module.finance) : t($ => $.module.habits);
const description = (id: ModuleId) => id === "finance" ? t($ => $.module.financeDescription) : t($ => $.module.habitsDescription);

export class PersonalToolsSettingsTab extends PluginSettingTab {
  constructor(
    plugin: Plugin,
    private readonly settings: ModuleSettings,
    private readonly state: ModuleState,
    private readonly habits?: { openDashboard(): Promise<void>; readonly dashboardPath: string; readonly defaultDashboardPath: string },
  ) { super(plugin.app, plugin); }

  private pathSetting(id: DashboardId) {
    const fallback = (key: DashboardId) => {
      if (key === "home") return defaultHomePath;
      if (key === "finance") return defaultFinancePath;
      const prefs = normalizePrefs(this.settings.habitsPrefs());
      return `${prefs.folder}/${prefs.dashboardName}.md`;
    };
    const current = (key = id) => this.settings.dashboardPath(key) || fallback(key);
    const title = id === "home" ? t($ => $.home.path) : t($ => $.settings.dashboardPath);
    const setting = new Setting(this.containerEl).setName(title)
      .setDesc(t($ => $.settings.dashboardHint));
    setting.settingEl.dataset.dashboard = id;
    setting.addText(input => {
      input.setValue(current()).setDisabled(Boolean(this.settings.issue));
      setting.addButton(button => button.setButtonText(t($ => $.settings.savePath))
        .setDisabled(Boolean(this.settings.issue)).onClick(async () => {
          const path = input.getValue().trim();
          const next = path || fallback(id);
          const pages: DashboardId[] = ["home", ...moduleIds];
          if (!validDashboardPath(next) || pages.some(key => key !== id && current(key).toLowerCase() === next.toLowerCase())) {
            new Notice(t($ => $.settings.invalidPath));
            return;
          }
          button.setDisabled(true);
          try {
            await this.settings.setDashboardPath(id, path);
            input.setValue(current());
            new Notice(`${title}: ${current()}`);
          } catch {
            new Notice(t($ => $.settings.saveFailed));
          } finally { button.setDisabled(false); }
        }));
    });
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    this.pathSetting("home");
    new Setting(containerEl).setName(t($ => $.settings.modules)).setHeading();
    const updateStatus = new Map<ModuleId, () => void>();
    const status = containerEl.createDiv({ cls: "personal-tools-module-status", attr: { role: "status" } });
    const renderStatus = () => {
      const pending = moduleIds.some(id => this.settings.enabled(id) !== this.state.active.has(id) && !(this.settings.enabled(id) && this.state.failed.has(id)));
      const active = moduleIds.filter(id => this.state.active.has(id));
      const failed = moduleIds.filter(id => this.state.failed.has(id));
      const messages = [
        active.length === 2 ? t($ => $.settings.allActive) : active.length ? t($ => $.settings.activeModule, { module: label(active[0]) }) : t($ => $.settings.noActive),
        failed.length ? t($ => $.settings.failed, { modules: failed.map(label).join(", ") }) : "",
        pending ? t($ => $.settings.pending) : "",
        this.settings.issue ?? "",
      ];
      status.setText(messages.filter(Boolean).join(" "));
      for (const refresh of updateStatus.values()) refresh();
    };
    for (const id of moduleIds) {
      const setting = new Setting(containerEl).setName(label(id));
      setting.settingEl.dataset.moduleId = id;
      updateStatus.set(id, () => setting.setDesc(`${description(id)}. ${this.state.active.has(id) ? t($ => $.settings.activeNow) : t($ => $.settings.inactiveNow)}`));
      setting.addToggle(toggle => toggle.setValue(this.settings.enabled(id)).setDisabled(Boolean(this.settings.issue)).onChange(async enabled => {
        toggle.setDisabled(true);
        try {
          await this.settings.setEnabled(id, enabled);
          renderStatus();
        } catch {
          toggle.setValue(this.settings.enabled(id));
          new Notice(t($ => $.settings.saveFailed));
        } finally {
          toggle.setDisabled(Boolean(this.settings.issue));
        }
      }));
    }
    containerEl.appendChild(status);
    renderStatus();
    if (this.state.active.has("finance")) new Setting(containerEl).setName(label("finance")).setHeading()
      .setDesc(t($ => $.settings.financeDetail));
    if (this.state.active.has("finance")) this.pathSetting("finance");
    if (this.state.active.has("habits") && this.habits) {
      const habits = this.habits;
      new Setting(containerEl).setName(label("habits")).setHeading();
      this.pathSetting("habits");
      new Setting(containerEl).setName(t($ => $.settings.calendar)).setDesc(t($ => $.settings.calendarDescription)).addButton(button => button.setButtonText(t($ => $.settings.openCalendar)).onClick(async () => {
        try {
          await habits.openDashboard();
        } catch {
          new Notice(t($ => $.settings.openCalendarFailed));
        }
      }));
    }
  }
}
