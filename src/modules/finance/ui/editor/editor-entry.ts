import { tf } from "../../locale";
import { EditableFileView, MarkdownView, Scope, TFolder, Vault, type Plugin, type TFile, type WorkspaceLeaf } from "obsidian";
import type { Book } from "../../domain/book";
import type { BookWrites } from "../../storage/book-writes";
import type { EditorSession } from "./editor";

const viewType = "personal-tools-beancount";

export interface LedgerEditor {
  open(file: TFile, line: number, expectedSource?: string): Promise<void>;
}

export interface EditorHost {
  isBookPath(path: string): boolean;
  isActiveFile(path: string): boolean;
  read(): Promise<Book>;
  engine(): Promise<typeof import("../../domain/ledger")>;
  writes: BookWrites;
  open(path: string, line: number): Promise<void>;
}

export interface Draft {
  base: string;
  text: string;
}

export interface DraftSlot {
  draft?: Draft;
  store(draft?: Draft): boolean;
  release(): void;
}

export function registerBeancountEditor(plugin: Plugin, host: EditorHost): LedgerEditor {
  const { app } = plugin;
  type Record = Draft & { id: string };
  const openDrafts = new Set<string>();
  const memory = new Map<string, Record[]>();
  const storageKey = (path: string) => "personal-tools:source-drafts:" + path;
  const records = (path: string): Record[] => memory.get(path) ?? app.loadLocalStorage(storageKey(path)) ?? [];
  function storeRecords(path: string, next: Record[]) {
    try {
      app.saveLocalStorage(storageKey(path), next.length ? next : null);
      const stored = app.loadLocalStorage(storageKey(path)) ?? null;
      if (JSON.stringify(stored) !== JSON.stringify(next.length ? next : null)) throw Error(tf($ => $.editor.draftStateLost));
      memory.delete(path);
      return true;
    } catch {
      memory.set(path, next);
      return false;
    }
  }
  function moveDrafts(from: string, to: string) {
    const old = records(from);
    if (!old.length) return;
    const current = records(to);
    const moved = old.flatMap(draft => {
      const same = current.find(item => item.id === draft.id);
      if (!same) return [draft];
      if (same.base === draft.base && same.text === draft.text) return [];
      return [{ ...draft, id: Array.from(crypto.getRandomValues(new Uint8Array(16))).join("-") }];
    });
    if (storeRecords(to, [...current, ...moved])) storeRecords(from, []);
  }
  function draftSlot(file: TFile, source: string): DraftSlot {
    const available = records(file.path).find((draft) => !openDrafts.has(draft.id));
    const id = available?.id ?? Array.from(crypto.getRandomValues(new Uint8Array(16))).join("-");
    openDrafts.add(id);
    const slot: DraftSlot = {
      draft: available?.text === source ? undefined : available,
      store(draft) {
        const path = file.path;
        const previous = records(path);
        if (!draft && !previous.some((item) => item.id === id)) return true;
        const next = previous.filter((item) => item.id !== id);
        if (draft) next.unshift({ ...draft, id });
        return storeRecords(path, next);
      },
      release() { openDrafts.delete(id); },
    };
    if (available && !slot.draft) slot.store();
    return slot;
  }

  class LedgerFileView extends EditableFileView {
    private session?: EditorSession;
    private revision = 0;
    constructor(leaf: WorkspaceLeaf) {
      super(leaf);
      this.scope = new Scope(app.scope);
      this.scope.register(["Mod"], "F", () => {
        if (this.session?.toggleSearch()) return false;
      });
      this.scope.register(["Mod"], "S", () => {
        void this.session?.save();
        return false;
      });
    }

    getViewType() { return viewType; }
    getIcon() { return "file-code"; }
    // A Markdown extension alone never selects this view.
    canAcceptExtension() { return false; }

    async onLoadFile(file: TFile) {
      const revision = ++this.revision;
      try {
        if (!host.isActiveFile(file.path)) throw Error(tf($ => $.editor.fileOutOfBook));
        const [{ EditorSession }, source] = await Promise.all([
          import("./editor"),
          app.vault.read(file),
        ]);
        if (revision !== this.revision) return;
        this.session = new EditorSession(app, this.contentEl, file, source, draftSlot(file, source), host);
      } catch (error) {
        if (revision === this.revision) this.contentEl.setText(String(error));
      }
    }

    async onUnloadFile() {
      await this.reset();
      this.contentEl.empty();
    }

    async onRename(file: TFile) {
      await super.onRename(file);
      this.session?.renamed();
    }

    revealLine(line: number, expectedSource?: string) {
      return this.session?.revealSourceLine(line, expectedSource);
    }

    format() {
      if (!this.session) return false;
      void this.session.format();
      return true;
    }

    async onClose() { await this.reset(); }

    private async reset() {
      ++this.revision;
      const session = this.session;
      this.session = undefined;
      await session?.finish();
    }
  }

  plugin.registerEvent(app.vault.on("rename", (file, oldPath) => {
    if (file instanceof TFolder) Vault.recurseChildren(file, child => {
      if (child.path.endsWith(".beancount.md")) moveDrafts(oldPath + child.path.slice(file.path.length), child.path);
    });
    else if (oldPath.endsWith(".beancount.md") && file.path.endsWith(".beancount.md")) moveDrafts(oldPath, file.path);
  }));
  plugin.registerView(viewType, (leaf: WorkspaceLeaf) => new LedgerFileView(leaf));

  plugin.addCommand({
    id: "format-beancount",
    name: tf($ => $.editor.formatBeancount),
    checkCallback: (checking) => {
      const view = app.workspace.getActiveViewOfType(LedgerFileView);
      return checking ? Boolean(view) : view?.format() ?? false;
    },
  });

  const editor: LedgerEditor = {
    async open(file, line, expectedSource) {
      if (!host.isActiveFile(file.path)) throw Error(tf($ => $.editor.fileOutOfBook));
      const leaf = app.workspace.getLeavesOfType(viewType).find(
        (item) => item.getViewState().state?.file === file.path,
      ) ?? app.workspace.getLeaf("tab");
      if (leaf.getViewState().state?.file !== file.path)
        await leaf.setViewState({ type: viewType, state: { file: file.path }, active: true });
      await app.workspace.revealLeaf(leaf);
      app.workspace.setActiveLeaf(leaf, { focus: true });

      if (leaf.view instanceof LedgerFileView) await leaf.view.revealLine(line, expectedSource);
    },
  };

  const { workspace } = app;
  const switching = new WeakSet<WorkspaceLeaf>();
  let frame: number | undefined;
  let disposed = false;
  function routeActiveFile() {
    if (disposed || frame !== undefined) return;
    // Navigation can emit both events before the active view has settled.
    frame = requestAnimationFrame(() => {
      frame = undefined;
      const view = workspace.getActiveViewOfType(MarkdownView);
      if (!view?.file) return;
      const { leaf, file } = view;
      if (!file.path.endsWith(".beancount.md") || !host.isActiveFile(file.path) || switching.has(leaf)) return;
      switching.add(leaf);
      void leaf.setViewState({ ...leaf.getViewState(), type: viewType, state: { file: file.path } })
        .catch(error => console.error(tf($ => $.editor.openFailed, { lng: "en" }), error))
        .finally(() => switching.delete(leaf));
    });
  }
  plugin.register(() => {
    disposed = true;
    if (frame !== undefined) cancelAnimationFrame(frame);
  });
  plugin.registerEvent(workspace.on("file-open", routeActiveFile));
  plugin.registerEvent(workspace.on("active-leaf-change", routeActiveFile));
  workspace.onLayoutReady(routeActiveFile);
  return editor;
}
