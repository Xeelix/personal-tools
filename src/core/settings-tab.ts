import { defaultPaths } from "./paths";
import { validDashboardPath } from "./navigation";
import { Notice, PluginSettingTab, Setting } from "obsidian";
import type { Plugin } from "obsidian";
import { modules, moduleIds, type Dashboard, type ModuleId, type SettingRow } from "./registry";
import type { DashboardId, ModuleSettings } from "./module-settings";
import { t } from "./i18n";

type ModuleState = { active: ReadonlyMap<ModuleId, Dashboard>; failed: Map<ModuleId, unknown> };
const label = (id: ModuleId) => modules[id].label();

export class PersonalToolsSettingsTab extends PluginSettingTab {
  constructor(
    plugin: Plugin,
    private readonly settings: ModuleSettings,
    private readonly state: ModuleState,
  ) { super(plugin.app, plugin); }

  private pathSetting(id: DashboardId): SettingRow {
    const name = id === "home" ? t($ => $.home.path) : t($ => $.settings.dashboardPath);
    return { name, desc: t($ => $.settings.dashboardHint), render: setting => this.pathControls(setting, id, name) };
  }

  private pathControls(setting: Setting, id: DashboardId, title: string) {
    const fallback = (key: DashboardId) => defaultPaths[key];
    const current = (key = id) => this.settings.dashboardPath(key);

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

  private statusText() {
    const pending = moduleIds.some(id => this.settings.enabled(id) !== this.state.active.has(id) && !(this.settings.enabled(id) && this.state.failed.has(id)));
    const active = moduleIds.filter(id => this.state.active.has(id));
    const failed = moduleIds.filter(id => this.state.failed.has(id));
    return [
      active.length === moduleIds.length ? t($ => $.settings.allActive) : active.length ? t($ => $.settings.activeModule, { module: active.map(label).join(", ") }) : t($ => $.settings.noActive),
      failed.length ? t($ => $.settings.failed, { modules: failed.map(label).join(", ") }) : "",
      pending ? t($ => $.settings.pending) : "",
      this.settings.issue ?? "",
    ].filter(Boolean).join(" ");
  }

  private moduleControls(setting: Setting, id: ModuleId) {
    setting.settingEl.dataset.moduleId = id;
    setting.addToggle(toggle => toggle.setValue(this.settings.enabled(id)).setDisabled(Boolean(this.settings.issue)).onChange(async enabled => {
      toggle.setDisabled(true);
      try {
        await this.settings.setEnabled(id, enabled);
        this.containerEl.querySelector(".personal-tools-module-status")?.setText(this.statusText());
      } catch {
        toggle.setValue(this.settings.enabled(id));
        new Notice(t($ => $.settings.saveFailed));
      } finally {
        toggle.setDisabled(Boolean(this.settings.issue));
      }
    }));
    if (id === moduleIds.at(-1)) {
      setting.infoEl.createDiv({ cls: "personal-tools-module-status", text: this.statusText(), attr: { role: "status" } });
    }
  }

  getSettingDefinitions() {
    const groups: { type: "group"; heading: string; items: SettingRow[] }[] = [{
      type: "group", heading: t($ => $.settings.modules), items: moduleIds.map((id): SettingRow => ({
        name: label(id),
        desc: `${modules[id].description()}. ${this.state.active.has(id) ? t($ => $.settings.activeNow) : t($ => $.settings.inactiveNow)}`,
        render: setting => this.moduleControls(setting, id),
      })),
    }];
    for (const [id, dashboard] of this.state.active) {
      const path = this.pathSetting(id);
      if (dashboard.settingsHint) path.desc = `${dashboard.settingsHint} ${path.desc}`;
      groups.push({ type: "group", heading: label(id), items: [path, ...(dashboard.settings ?? [])] });
    }
    return [this.pathSetting("home"), ...groups];
  }

  // Before Obsidian 1.13 the host calls display() instead of rendering definitions.
  display(): void {
    this.containerEl.empty();
    const render = (row: SettingRow) => {
      const setting = new Setting(this.containerEl).setName(row.name);
      if (row.desc) setting.setDesc(row.desc);
      row.render(setting);
    };
    for (const item of this.getSettingDefinitions()) {
      if ("items" in item) {
        new Setting(this.containerEl).setName(item.heading).setHeading();
        item.items.forEach(render);
      } else render(item);
    }
  }
}
