import { tf } from "../locale";
import { ItemView, MarkdownRenderChild, Notice, View, type WorkspaceLeaf } from "obsidian";
import type { BeancountError } from "@rustledger/wasm";
import type { Finance, FinanceSurface, LoadedBook } from "../finance";
import { bookPaths, directoryRoots } from "../domain/book";
import type { HistoryFilter } from "../domain/ledger";
import { JournalView, type HistoryTarget } from "./journal-view";
import { DirectoryView } from "./directory-view";
import { RatesView } from "./rates-view";
import { FinanceFormModal } from "./finance-modal";
import { renderDashboardHome } from "./dashboard-home";
import { renderDashboardHeader, type FinanceSection as Tab } from "./dashboard-header";
import type { OverviewSelection } from "./overview-range";

export const viewType = "personal-tools-dashboard";

let nextViewId = 0;

class DashboardController implements FinanceSurface {
  private readonly id = "finance-view-" + ++nextViewId;
  private active = false;
  private sequence = 0;
  private tab: Tab = "home";
  private readonly journal = new JournalView();
  private readonly directory = new DirectoryView();
  private readonly rates = new RatesView();
  private setupDialog?: FinanceFormModal;
  private creatingBook = false;
  private toolsOpen = false;
  private issuesOpen = false;
  private panel?: HTMLElement;
  private diagnostics?: HTMLElement;
  private header?: ReturnType<typeof renderDashboardHeader>;
  loaded?: LoadedBook;
  private today = "";
  overviewSelection: OverviewSelection = {};
  rangeEditor?: ReturnType<typeof renderDashboardHome>["editor"];
  private parkedRangeFocus?: string;
  private homeRange?: ReturnType<typeof renderDashboardHome>["range"];
  private paintDisplayPreferences?: () => void;
  private paintRates?: () => void;

  constructor(private readonly contentEl: HTMLElement, private readonly plugin: Finance,
    private readonly canRestoreFocus: () => boolean, private readonly resetScroll?: () => void) {}

  async open() {
    this.active = true;
    this.contentEl.addEventListener("focusin", this.clearParkedFocus);
    await this.refresh();
  }

  close() {
    this.active = false;
    ++this.sequence;
    this.contentEl.removeEventListener("focusin", this.clearParkedFocus);
    this.overviewSelection = {};
    this.resetShell();
    this.journal.release();
    this.directory.release();
    this.setupDialog?.dispose();
  }

  // Choosing another control while the editor is parked cancels focus restoration.
  private clearParkedFocus = () => { this.parkedRangeFocus = undefined; };

  refreshDisplayPreferences() {
    this.paintDisplayPreferences?.();
  }

  updateLocalDay(day: string) {
    if (this.today === day) return;
    this.today = day;
    this.renderTab(); // Uses the current snapshot only; an outstanding refresh supplies its own date.
  }

  repaintRates() {
    this.paintDisplayPreferences?.();
    this.paintRates?.();
  }

  async refresh() {
    if (!this.active || this.creatingBook) return;
    const current = ++this.sequence;
    if (this.plugin.canCreateBook()) {
      this.showSetup();
      return;
    }
    if (!this.contentEl.hasChildNodes()) {
      this.contentEl.addClass("finance-dashboard");
      this.contentEl.createEl("p", { text: tf($ => $.dashboard.loadingBook), attr: { role: "status" } });
    }
    let loaded: LoadedBook;
    try {
      loaded = await this.plugin.snapshot();
    } catch (error) {
      if (current !== this.sequence) return;
      if (this.plugin.canCreateBook()) {
        this.showSetup();
        return;
      }
      this.resetShell();
      this.contentEl.createEl("p", { text: tf($ => $.dashboard.readBookFailed, { detail: String(error) }), attr: { role: "alert" } });
      this.contentEl.createEl("button", { text: tf($ => $.actions.retry), type: "button" }).onclick = () => void this.refresh();
      this.renderSources(this.contentEl);
      return;
    }
    if (current !== this.sequence || !this.plugin.isCurrent(loaded)) return;
    this.today = this.plugin.checkLocalDay();
    this.loaded = loaded;
    if (!this.panel) this.mountShell();
    const diagnostics = this.diagnostics!;
    const existingIssues = diagnostics.querySelector<HTMLDetailsElement>(".finance-book-issues");
    if (existingIssues) this.issuesOpen = existingIssues.open;
    diagnostics.empty();
    this.renderSourcesOnError(diagnostics, loaded.book.errors);
    this.renderTab();
    if (this.tab !== "rates") void this.plugin.rates.refreshRates().catch(() => {});
  }

  private parkRangeEditor(focus = this.contentEl.ownerDocument.activeElement) {
    const editor = this.rangeEditor;
    if (!editor || !this.overviewSelection.draft) {
      editor?.suspend();
      this.rangeEditor = undefined;
      this.parkedRangeFocus = undefined;
      return;
    }
    const control = editor.popup.contains(focus) && this.contentEl.ownerDocument.hasFocus()
      ? focus?.getAttribute("data-range-control") : null;
    // Closing a native modal can focus its trigger synchronously.
    editor.suspend();
    if (control) this.parkedRangeFocus = control;
  }

  private resetShell() {
    this.directory.closeActions?.();
    this.homeRange = undefined;
    this.parkRangeEditor();
    this.loaded = undefined;
    this.panel = undefined;
    this.diagnostics = undefined;
    this.header?.release();
    this.header = undefined;
    this.paintDisplayPreferences = undefined;
    this.paintRates = undefined;
    this.contentEl.empty();
  }

  private mountShell() {
    const root = this.contentEl;
    root.empty();
    root.addClass("finance-dashboard");
    this.header = renderDashboardHeader(root, this.id, tab => this.selectTab(tab), () => void this.plugin.openInput());
    this.diagnostics = root.createDiv();
    this.panel = root.createEl("section", {
      cls: "finance-tab-panel",
      attr: { role: "tabpanel", id: this.id + "-panel", tabindex: "0" },
    });
    this.panel.addEventListener("finance-rates-repaint", () => this.paintRates?.());
    this.panel.addEventListener("click", () => this.plugin.checkLocalDay());
  }

  private selectTab(tab: Tab, addFirstAccount = false) {
    if (tab === this.tab) return;
    this.tab = tab;
    this.renderTab(addFirstAccount);
    this.resetScroll?.();

  }

  private openHistory({ account, category, from, through }: HistoryFilter, target?: HistoryTarget) {
    if (account) this.journal.selectAccount(account);
    else if (category) this.journal.selectCategory(category, from, through);
    else if (from && through) this.journal.selectPeriod(from, through, target);
    this.selectTab("history");
    const row = target && this.panel?.querySelector<HTMLButtonElement>(".finance-history-entry-toggle.is-targeted");
    row?.scrollIntoView({ block: "nearest", inline: "nearest" });
    (row || this.panel?.querySelector<HTMLInputElement>(".finance-history-search"))?.focus({ preventScroll: true });
  }

  private renderTab(addFirstAccount = false) {
    if (this.tab !== "accounts" && this.tab !== "categories") this.directory.closeActions?.();
    this.homeRange = undefined;
    const loaded = this.loaded;
    const panel = this.panel;
    if (!panel || !loaded || !this.plugin.isCurrent(loaded)) return;
    const tools = panel.querySelector<HTMLDetailsElement>(".finance-book-tools");
    if (tools) this.toolsOpen = tools.open;
    this.paintDisplayPreferences = undefined;
    this.paintRates = undefined;
    const previousTab = panel.dataset.tab;
    if (!this.overviewSelection.draft) this.rangeEditor = undefined;
    if (this.tab !== "home" && this.rangeEditor) {
      this.parkRangeEditor(null);
      this.parkedRangeFocus = undefined;
    }
    this.header!.paint(this.tab);
    panel.setAttribute("aria-labelledby", this.id + "-" + this.tab);
    panel.dataset.tab = this.tab;
    panel.toggleClass("finance-home", this.tab === "home");
    const focus = panel.ownerDocument.activeElement;
    try {
      const catalog = loaded.book.catalog();
      const hasAccounts = catalog.accounts.some(({ account }) => directoryRoots.accounts.includes(account.split(":")[0]));
      if (this.header) this.header.expense.hidden = !hasAccounts;
      if (this.tab === "home") {
        if (!hasAccounts) {
          this.parkRangeEditor();
          const restoreFocus = panel.contains(focus) && focus?.classList.contains("finance-first-account");
          panel.empty();
          const empty = panel.createEl("section", { cls: "finance-home-empty" });
          empty.createEl("h2", { text: tf($ => $.dashboard.noAccounts) });
          const add = empty.createEl("button", {
            cls: "mod-cta finance-first-account", text: tf($ => $.dashboard.addFirstAccount), type: "button",
          });
          add.onclick = () => this.selectTab("accounts", true);
          if (restoreFocus) add.focus({ preventScroll: true });
          this.renderBookTools(panel);
          return;
        }
        const currency = panel.querySelector<HTMLDetailsElement>(".finance-display-currency");
        const restoreCurrencyFocus = Boolean(focus && currency?.contains(focus));
        const restoreCurrencyOpen = currency?.open ?? false;
        const search = currency?.querySelector<HTMLInputElement>("input");
        const searchSelection = search && [search.value, search.selectionStart, search.selectionEnd] as const;
        const monthControl = this.rangeEditor?.popup.querySelector(".finance-home-month");
        const monthFocusLabel = monthControl?.contains(focus) ? focus?.getAttribute("aria-label") : undefined;
        const doc = panel.ownerDocument;
        const rangeFocus = panel.contains(focus) || this.rangeEditor?.popup.contains(focus) ? focus?.getAttribute("data-range-control")
          : focus === doc.body && doc.hasFocus() && this.canRestoreFocus() ? this.parkedRangeFocus : null;
        const home = renderDashboardHome(
          panel, loaded, this.plugin, catalog, this.today, this.overviewSelection,
          target => {
            this.plugin.checkLocalDay(); // May replace the home view and its range calculation.
            const show = () => {
              if (this.tab !== "home" || !this.homeRange || !this.loaded || !this.plugin.isCurrent(this.loaded)) return;
              // Entry IDs belong to the snapshot that supplied the clicked row.
              if (target && "id" in target && this.loaded !== loaded) new Notice(tf($ => $.history.staleEntry));
              this.openHistory(target ?? this.homeRange(), target && "id" in target && this.loaded === loaded ? { loaded, id: target.id } : undefined);
            };
            if (this.loaded && this.plugin.isCurrent(this.loaded)) show();
            else void this.refresh().then(show);
          },
          () => { this.selectTab("accounts"); this.header?.focus(); },
          () => { this.selectTab("rates"); this.header?.focus(); },
          () => this.refreshDisplayPreferences(), this.rangeEditor,
        );
        this.paintDisplayPreferences = home.paintHome;
        this.rangeEditor = home.editor;
        this.homeRange = home.range;
        this.parkedRangeFocus = undefined;
        if (rangeFocus) {
          if (this.overviewSelection.draft && rangeFocus !== "toggle") home.editor.open();
          const scope = home.editor.popup.isConnected ? home.editor.popup : panel;
          scope.querySelector<HTMLElement>(`[data-range-control="${CSS.escape(rangeFocus)}"]`)?.focus({ preventScroll: true });
        }
        if (monthFocusLabel) {
          const updated = home.editor.months.querySelector<HTMLElement>(".finance-home-month");
          if (updated && !updated.hidden) {
            const target = Array.from(updated.querySelectorAll<HTMLElement>("button:not(:disabled), select"))
              .find(element => element.getAttribute("aria-label") === monthFocusLabel);
            (target ?? updated.querySelector("select"))?.focus({ preventScroll: true });
          }
        }
        this.renderBookTools(panel);
        const updatedCurrency = panel.querySelector<HTMLDetailsElement>(".finance-display-currency");
        if (updatedCurrency) {
          updatedCurrency.open = restoreCurrencyOpen;
          const updatedSearch = updatedCurrency.querySelector<HTMLInputElement>("input");
          if (restoreCurrencyOpen && updatedSearch && searchSelection) {
            const [value, start, end] = searchSelection;
            updatedSearch.value = value;
            updatedSearch.trigger("input");
            if (start !== null && end !== null) updatedSearch.setSelectionRange(start, end);
            if (restoreCurrencyFocus) updatedSearch.focus({ preventScroll: true });
          } else if (restoreCurrencyFocus) {
            updatedCurrency.querySelector("summary")?.focus({ preventScroll: true });
          }
        }
      } else if (this.tab === "history") {
        if (previousTab !== "history") panel.empty();
        this.paintDisplayPreferences = () => {
          if (this.plugin.isCurrent(loaded)) this.journal.render(panel, loaded, this.plugin, this.today);
        };
        this.paintDisplayPreferences();
      } else if (this.tab === "rates") {
        this.paintRates = () => {
          if (this.plugin.isCurrent(loaded)) this.rates.render(panel, loaded, this.plugin, this.today);
        };
        this.paintRates();
      } else {
        const add = this.directory.render(panel, this.tab, loaded, this.plugin, this.today,
          filter => this.openHistory(filter), () => void this.refresh());
        if (addFirstAccount) add();
      }
    } catch (error) {
      this.parkRangeEditor(focus);
      panel.empty();
      this.homeRange = undefined;
      this.paintDisplayPreferences = undefined;
      this.paintRates = undefined;
      panel.createEl("p", { text: tf($ => $.dashboard.loadSectionFailed, { detail: String(error) }), attr: { role: "alert" } });
      panel.createEl("button", { text: tf($ => $.actions.retry), type: "button" }).onclick = () => void this.refresh();
      this.renderBookTools(panel);
    }
  }

  private renderSources(root: HTMLElement, sources?: readonly string[]) {
    if (!sources) {
      try {
        const selected = this.plugin.activePaths();
        sources = [selected.main, selected.accounts, selected.journal, selected.prices];
      } catch { return; }
    }
    const links = root.createDiv({ cls: "finance-actions finance-source-links" });
    for (const path of sources)
      links.createEl("button", { text: path.split("/").pop(), cls: "finance-quiet", type: "button" }).onclick = () =>
        void this.plugin.openSource(path);
  }

  private renderBookTools(root: HTMLElement) {
    const footer = root.createEl("details", { cls: "finance-footer finance-book-tools" });
    footer.open = this.toolsOpen;
    footer.createEl("summary", { text: tf($ => $.dashboard.bookFiles) });
    if (!this.loaded) { this.renderSources(footer); return; }
    const { main, accounts, journal, categories } = bookPaths(this.loaded.files);
    this.renderSources(footer, this.loaded.files[categories] !== undefined
      ? [main, accounts, categories, journal]
      : [main, accounts, journal]);
  }

  private showSetup() {
    const root = this.contentEl;
    this.resetShell();
    root.addClass("finance-dashboard");
    root.createEl("h1", { text: tf($ => $.dashboard.title) });
    root.createEl("p", { text: tf($ => $.dashboard.emptyBookDescription) });
    const create = root.createEl("button", { text: tf($ => $.dashboard.createBook), cls: "mod-cta", type: "button" });
    create.onclick = () => {
      if (this.setupDialog?.modalEl.isConnected) return;
      this.setupDialog = new FinanceFormModal(this.plugin.app, tf($ => $.dashboard.newBook), {
        submit: tf($ => $.dashboard.createBook),
        render: fields => {
          fields.createEl("p", { text: tf($ => $.dashboard.newBookDescription) });
        },
        save: async () => {
          this.creatingBook = true;
          try { await this.plugin.createBook(); }
          finally { this.creatingBook = false; }
        },
        saved: () => { void this.refresh(); },
      }, () => {
        this.setupDialog = undefined;
        if (create.isConnected) create.focus({ preventScroll: true });
      });
      this.setupDialog.open();
    };
  }

  private renderSourcesOnError(root: HTMLElement, problems: readonly BeancountError[]) {
    if (!problems.length) return;
    const panel = root.createEl("details", { cls: "finance-book-issues" });
    panel.open = this.issuesOpen;
    panel.ontoggle = () => { if (panel.isConnected) this.issuesOpen = panel.open; };
    panel.createEl("summary", { text: tf($ => $.dashboard.bookAlerts, { count: problems.length }) });
    for (const problem of problems.slice(0, 20)) {
      const text = [problem.file, problem.line, problem.message].filter(Boolean).join(" · ");
      if (problem.file && this.loaded && problem.file in this.loaded.files) {
        panel.createEl("button", { text }).onclick = () => void this.plugin.openSource(problem.file!, problem.line ?? 1);
      } else panel.createEl("p", { text });
    }
  }
}

export class Dashboard extends ItemView implements FinanceSurface {
  private readonly controller: DashboardController;
  private unsubscribe?: () => void;

  constructor(leaf: WorkspaceLeaf, readonly plugin: Finance) {
    super(leaf);
    this.controller = new DashboardController(this.contentEl, plugin, () => this.app.workspace.getActiveViewOfType(Dashboard) === this,
      () => { this.contentEl.scrollTop = 0; });
  }

  getViewType() { return viewType; }
  getDisplayText() { return tf($ => $.dashboard.title); }
  getIcon() { return "wallet"; }

  get loaded() { return this.controller.loaded; }
  get rangeEditor() { return this.controller.rangeEditor; }
  get overviewSelection() { return this.controller.overviewSelection; }

  refresh() { return this.controller.refresh(); }
  refreshDisplayPreferences() { this.controller.refreshDisplayPreferences(); }
  updateLocalDay(day: string) { this.controller.updateLocalDay(day); }
  repaintRates() { this.controller.repaintRates(); }

  async onOpen() {
    this.unsubscribe = this.plugin.subscribe(this);
    await this.controller.open();
  }

  async onClose() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.controller.close();
  }
}

export class FinanceDashboardBlock extends MarkdownRenderChild {
  private root?: HTMLElement;
  private controller?: DashboardController;
  private unsubscribe?: () => void;

  constructor(containerEl: HTMLElement, private readonly plugin: Finance) {
    super(containerEl);
  }

  onload() {
    const root = this.root = this.containerEl.createDiv({ cls: "finance-dashboard finance-dashboard-embedded",
      attr: { contenteditable: "false" } });
    // Keep controls usable inside CodeMirror without suppressing native clicks or key defaults.
    const stop = (event: Event) => event.stopPropagation();
    for (const type of ["pointerdown", "mousedown", "click", "keydown"] as const)
      this.registerDomEvent(root, type, stop);
    const controller = this.controller = new DashboardController(root, this.plugin,
      () => !!this.plugin.app.workspace.getActiveViewOfType(View)?.containerEl.contains(root));
    this.unsubscribe = this.plugin.subscribe(controller);
    void controller.open();
  }

  onunload() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.controller?.close();
    this.controller = undefined;
    this.root?.remove();
    this.root = undefined;
  }
}
