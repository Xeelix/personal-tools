import { defaultPaths } from "./paths";
import { t } from "./i18n";
import { moduleIds, type ModuleId } from "./registry";

type Data = Record<string, unknown>;
type Storage = { loadData(): Promise<unknown>; saveData(data: unknown): Promise<void> };
const isData = (value: unknown): value is Data => value !== null && typeof value === "object" && !Array.isArray(value);
const record = (value: unknown): Data => isData(value) ? value : {};
const version = 1;
export type DashboardId = ModuleId | "home";
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";

export class ModuleSettings {
  private queue: Promise<void> = Promise.resolve();

  private constructor(private readonly storage: Storage, private data: Data, readonly issue?: string) {}

  static async load(storage: Storage): Promise<ModuleSettings> {
    try {
      const raw = await storage.loadData();
      const data = record(raw);
      if ((data.paths !== undefined && !isData(data.paths)) || (raw != null && !isData(raw)) || (data.modules !== undefined && !isData(data.modules))) {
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
    return text(record(this.data.paths)[id]) || defaultPaths[id];
  }

  setDashboardPath(id: DashboardId, path: string): Promise<void> {
    return this.save(() => ({ paths: { ...record(this.data.paths), [id]: path.trim() || undefined } }));
  }

  prefs(id: ModuleId): unknown {
    return this.section(id).prefs;
  }

  setEnabled(id: ModuleId, enabled: boolean): Promise<void> {
    return this.update(id, { enabled });
  }

  setPrefs(id: ModuleId, prefs: unknown): Promise<void> {
    return this.update(id, { prefs: JSON.parse(JSON.stringify(prefs)) });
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

export async function activateModules<T>(settings: ModuleSettings, start: (id: ModuleId) => Promise<T> | T) {
  const active = new Map<ModuleId, T>();
  const failed = new Map<ModuleId, unknown>();
  for (const id of moduleIds) {
    if (!settings.enabled(id)) continue;
    try {
      active.set(id, await start(id));
    } catch (error) {
      failed.set(id, error);
    }
  }
  return { active, failed };
}
