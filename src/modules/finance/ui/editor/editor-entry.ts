import { tf } from "../../locale";
import { EditableFileView, MarkdownView, Scope, type Plugin, type TFile, type WorkspaceLeaf } from "obsidian";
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

export function registerBeancountEditor(plugin: Plugin, host: EditorHost): LedgerEditor {
  const { app } = plugin;

  class LedgerFileView extends EditableFileView {
    private session?: EditorSession;
    private revision = 0;
    constructor(leaf: WorkspaceLeaf) {
      super(leaf);
      this.scope = new Scope(app.scope);
      this.scope.register(["Mod"], "F", () => {
        return this.session?.toggleSearch() ? false : undefined;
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
        this.session = new EditorSession(app, this.contentEl, file, source, host);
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
  let frame: { win: Window; id: number } | undefined;
  let disposed = false;
  function routeActiveFile() {
    if (disposed) return;
    const win = activeWindow;
    if (frame?.win === win) return;
    if (frame) frame.win.cancelAnimationFrame(frame.id);
    // Navigation can emit both events before the active view has settled.
    const id = win.requestAnimationFrame(() => {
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
    frame = { win, id };
  }
  plugin.register(() => {
    disposed = true;
    if (frame) frame.win.cancelAnimationFrame(frame.id);
  });
  plugin.registerEvent(workspace.on("file-open", routeActiveFile));
  plugin.registerEvent(workspace.on("active-leaf-change", routeActiveFile));
  workspace.onLayoutReady(routeActiveFile);
  return editor;
}
