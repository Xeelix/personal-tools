import { t } from "./i18n";

export const moduleIds = ["finance", "habits"] as const;
export type ModuleId = typeof moduleIds[number];

type Data = Record<string, unknown>;
type Storage = { loadData(): Promise<unknown>; saveData(data: unknown): Promise<void> };
const isData = (value: unknown): value is Data => value !== null && typeof value === "object" && !Array.isArray(value);
const record = (value: unknown): Data => isData(value) ? value : {};
const version = 1;
export type DashboardId = ModuleId | "home";
export const defaultHomePath = "Personal Tools/Home.md";
export const defaultFinancePath = "Personal Tools/Finance.md";

export class ModuleSettings {
  private queue: Promise<void> = Promise.resolve();

  private constructor(private readonly storage: Storage, private data: Data, readonly issue?: string) {}

  static async load(storage: Storage): Promise<ModuleSettings> {
    try {
      const raw = await storage.loadData();
      const data = record(raw);
      if ((raw != null && !isData(raw)) || (data.modules !== undefined && !isData(data.modules))) {
        return new ModuleSettings(storage, {}, t($ => $.settings.invalid));
      }
      if (data.schemaVersion !== undefined && data.schemaVersion !== version) {
        return new ModuleSettings(storage, data, t($ => $.settings.unsupported));
      }
      return new ModuleSettings(storage, data);
    } catch {
      return new ModuleSettings(storage, {}, t($ => $.settings.loadFailed));
    }
  }

  enabled(id: ModuleId): boolean {
    return this.section(id).enabled !== false;
  }

  dashboardPath(id: DashboardId): string {
    if (id === "home") return typeof this.data.homePath === "string" && this.data.homePath || defaultHomePath;
    const path = this.section(id).dashboardPath;
    if (typeof path === "string" && path) return path;
    return id === "finance" ? defaultFinancePath : "";
  }

  setDashboardPath(id: DashboardId, path: string): Promise<void> {
    if (id === "home") return this.save(() => ({ homePath: path.trim() || undefined }));
    return this.update(id, { dashboardPath: path.trim() || undefined });
  }

  habitsPrefs(): unknown {
    return this.section("habits").prefs;
  }

  setEnabled(id: ModuleId, enabled: boolean): Promise<void> {
    return this.update(id, { enabled });
  }

  setHabitsPrefs(prefs: unknown): Promise<void> {
    return this.update("habits", { prefs: JSON.parse(JSON.stringify(prefs)) });
  }

  private section(id: ModuleId): Data {
    return record(record(this.data.modules)[id]);
  }

  private update(id: ModuleId, patch: Data): Promise<void> {
    return this.save(() => ({ modules: { ...record(this.data.modules), [id]: { ...this.section(id), ...patch } } }));
  }

  private save(changes: () => Data): Promise<void> {
    const save = async () => {
      if (this.issue) throw new Error(this.issue);
      const next = {
        ...this.data,
        schemaVersion: version,
        ...changes(),
      };
      await this.storage.saveData(next);
      this.data = next;
    };
    const action = this.queue.then(save);
    this.queue = action.catch(() => {});
    return action;
  }
}

export async function activateModules(settings: ModuleSettings, start: Record<ModuleId, () => unknown>) {
  const active = new Set<ModuleId>();
  const failed = new Map<ModuleId, unknown>();
  for (const id of moduleIds) {
    if (!settings.enabled(id)) continue;
    try {
      await start[id]();
      active.add(id);
    } catch (error) {
      failed.set(id, error);
    }
  }
  return { active, failed };
}
