import { addIcon, App, Notice, setIcon, normalizePath, Plugin, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import { t } from "./i18n";
import { moduleIds, type ModuleId } from "./module-settings";

const iconId = "personal-tools-pt";

function homeTemplate(active: ReadonlySet<ModuleId>): string {
  const sections = ["```personal-tools\nview: navigation\n```"];
  if (active.has("habits")) sections.push(`## ${t($ => $.home.today)}`, "```habit\nview: today\n```");
  if (active.has("finance")) sections.push(`## ${t($ => $.home.month)}`, "```finance\nview: cash-flow\nperiod: month\n```");
  sections.push(`## ${t($ => $.home.important)}`, `- [[${t($ => $.home.plan)}]]\n- [[${t($ => $.home.projects)}]]`);
  return sections.join("\n\n") + "\n";
}

export function registerNavigation(
  plugin: Plugin, active: ReadonlySet<ModuleId>, homePath: () => string, open: (id: ModuleId) => Promise<void>,
): void {
  const enabled = moduleIds.filter(id => active.has(id));
  if (!enabled.length) return;

  addIcon(iconId, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="2.5" width="19" height="19" rx="5"/><path d="M6.5 17V7h3a2.5 2.5 0 0 1 0 5h-3M14 7h5M16.5 7v10"/></svg>');
  const openHome = async () => {
    try { await openDashboardNote(plugin.app, homePath(), homeTemplate(active)); }
    catch { new Notice(t($ => $.home.error)); }
  };
  plugin.addRibbonIcon(iconId, "Personal Tools", openHome);
  plugin.addCommand({ id: "home", name: t($ => $.home.open), callback: openHome });
  plugin.registerMarkdownCodeBlockProcessor("personal-tools", (source, el) => {
    if (!/^view:\s*navigation$/.test(source.trim())) {
      el.createDiv({ text: t($ => $.home.invalid), attr: { role: "alert" } });
      return;
    }
    const nav = el.createEl("nav", { cls: "pt-navigation", attr: { "aria-label": "Personal Tools" } });
    for (const id of enabled) {
      const button = nav.createEl("button", { type: "button" });
      setIcon(button.createSpan(), id === "finance" ? "wallet" : "calendar-check");
      button.createSpan({ text: id === "finance" ? t($ => $.module.finance) : t($ => $.module.habits) });
      setIcon(button.createSpan(), "chevron-right");
      button.onclick = () => void open(id);
    }
  });
}

// Serialize opens for each vault, including the lookup and the tab creation.
const openQueues = new WeakMap<App, Promise<void>>();

export function validDashboardPath(path: string): boolean {
  return /\.md$/i.test(path) && !/\.beancount\.md$/i.test(path)
    && !/[\\\x00-\x1f\x7f:*?"<>|]/.test(path)
    && path.split("/").every(part => part && !part.startsWith(".") && part.trim() === part);
}

async function ensureFile(app: App, path: string, template: string): Promise<TFile> {
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) {
    const folderPath = parts.slice(0, i).join("/");
    let folder = app.vault.getAbstractFileByPath(folderPath);
    if (!folder) {
      try { folder = await app.vault.createFolder(folderPath); }
      catch (error) {
        folder = app.vault.getAbstractFileByPath(folderPath);
        if (!(folder instanceof TFolder)) throw error;
      }
    }
    if (!(folder instanceof TFolder)) throw new Error(`Not a folder: ${folderPath}`);
  }
  let file = app.vault.getAbstractFileByPath(path);
  if (!file) {
    try { file = await app.vault.create(path, template); }
    catch (error) {
      file = app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw error;
    }
  }
  if (!(file instanceof TFile)) throw new Error(`Not a file: ${path}`);
  return file;
}

export function openDashboardNote(app: App, path: string, template: string): Promise<void> {
  const action = async () => {
    if (!validDashboardPath(path)) throw new Error("Invalid dashboard path");
    const file = await ensureFile(app, normalizePath(path), template);
    let existing: WorkspaceLeaf | undefined;
    app.workspace.iterateAllLeaves(leaf => {
      if (existing) return;
      const state = leaf.getViewState();
      if (state.type === "markdown" && state.state?.file === file.path) existing = leaf;
    });
    const leaf = existing ?? app.workspace.getLeaf("tab");
    if (!existing) await leaf.openFile(file, { active: true, state: { mode: "preview" } });
    await app.workspace.revealLeaf(leaf);
    app.workspace.setActiveLeaf(leaf, { focus: true });
  };
  const result = (openQueues.get(app) ?? Promise.resolve()).then(action);
  const settled = result.catch(() => {});
  openQueues.set(app, settled);
  void settled.then(() => { if (openQueues.get(app) === settled) openQueues.delete(app); });
  return result;
}
