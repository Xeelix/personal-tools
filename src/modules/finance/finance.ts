import { tf } from "./locale";
import {
  Notice,
  requestUrl,
  Plugin,
  TFile, TFolder, Vault,
} from "obsidian";
import { bookFilePaths, bookPaths, bookPathsList, resolveBookPaths, type ActiveBookPaths, type Book, type DirectoryEdit } from "./book";
import { openDashboardNote } from "../../navigation";
import { t } from "../../i18n";
import { FinanceWidget } from "./widget";
import { Dashboard, FinanceDashboardBlock, viewType } from "./dashboard";
import { BookWrites, BookWriteConflict } from "./book-writes";
import type { BookSnapshot, Entry, InvestmentValuationInput } from "./ledger";
import { JournalSave, type Row } from "./journal-save";
import { OperationInput } from "./operation-input";
import { FinanceFormModal } from "./finance-modal";
import { registerBeancountEditor, type LedgerEditor } from "./editor-entry";
import { canCreateBook, createBook } from "./onboarding";
import { localDate, type ReportPeriod } from "./report-period";

import { cacheAge, fillHistory, fxUnits, isRate, latestRates, utcDay, type Rates } from "./rates";

const ratesKey = "personal-tools-live-rates";
const displayCurrencyKey = "personal-tools:display-currency";
const displayPeriodKey = "personal-tools:display-period";
const autoRatesKey = "personal-tools:auto-rates";
const requestRates = async (url: string) => (await requestUrl({ url })).arrayBuffer;
export interface LoadedBook {
  files: Book;
  book: BookSnapshot;
}

export interface FinanceSurface {
  refresh(): Promise<void>;
  refreshDisplayPreferences(): void;
  updateLocalDay(day: string): void;
  repaintRates(): void;
}

export class Finance {
  constructor(private readonly plugin: Plugin, private readonly dashboardPath: () => string) {}

  private readonly surfaces = new Set<FinanceSurface>();

  subscribe(surface: FinanceSurface) {
    this.surfaces.add(surface);
    return () => { this.surfaces.delete(surface); };
  }

  async openDashboard() {
    try {
      await openDashboardNote(this.app, this.dashboardPath(), "```finance\n```\n");
    } catch {
      new Notice(t($ => $.settings.openFinanceFailed));
    }
  }

  get app() { return this.plugin.app; }
  private writes!: BookWrites;
  private loaded?: LoadedBook;
  private loading?: Promise<LoadedBook>;
  private generation = 0;
  private unloaded = false;
  private writing = false;
  private editor!: LedgerEditor;
  private journalSave!: JournalSave;
  private input?: OperationInput;
  private openingInput = false;
  private ratesRequest?: Promise<{ changed: boolean; received: number }>;
  private ratesDialog?: FinanceFormModal;
  private calendarDay = "";
  private dayTimer?: ReturnType<typeof setTimeout>;

  get displayCurrency(): string {
    const stored: unknown = this.app.loadLocalStorage(displayCurrencyKey);
    return typeof stored === "string" && stored.length > 0 ? stored : "USD";
  }

  setDisplayCurrency(currency: string) {
    if (currency === this.displayCurrency) return;
    this.app.saveLocalStorage(displayCurrencyKey, currency);
    this.refreshDisplayPreferences();
  }

  get displayPeriod(): ReportPeriod {
    return this.app.loadLocalStorage(displayPeriodKey) === "week" ? "week" : "month";
  }

  setDisplayPeriod(period: ReportPeriod) {
    if (period === this.displayPeriod) return;
    this.app.saveLocalStorage(displayPeriodKey, period);
    this.refreshDisplayPreferences();
  }

  private refreshDisplayPreferences() {
    for (const view of this.surfaces) view.refreshDisplayPreferences();
  }

  cachedRates(): Rates {
    return this.app.loadLocalStorage(ratesKey)?.rates ?? {};
  }

  get autoRates() {
    return this.app.loadLocalStorage(autoRatesKey) !== "off";
  }

  setAutoRates(enabled: boolean) {
    this.app.saveLocalStorage(autoRatesKey, enabled ? "on" : "off");
    if (enabled) void this.refreshRates().catch(() => {});
  }

  async refreshRates() {
    if (!this.autoRates) return false;
    const cache = this.app.loadLocalStorage(ratesKey);
    if (typeof cache?.checked === "number" && Date.now() - cache.checked < cacheAge) return false;
    return (await this.requestCurrentRates()).changed;
  }

  async checkRates() {
    return (await this.requestCurrentRates()).received;
  }

  private requestCurrentRates() {
    const now = Date.now();
    return this.ratesRequest ??= latestRates(requestRates, utcDay()).then(fresh => {
      if (this.unloaded) return { changed: false, received: 0 };
      const rates = { ...this.cachedRates() };
      let changed = false;
      for (const unit of fxUnits) {
        const candidate = fresh[unit];
        const prior = rates[unit];
        if (isRate(candidate) && (!isRate(prior) || candidate.date >= prior.date)) {
          changed ||= candidate.value !== prior?.value || candidate.date !== prior?.date;
          rates[unit] = candidate;
        }
      }
      const received = fxUnits.filter(unit => isRate(fresh[unit])).length;
      const complete = received === fxUnits.length;
      this.app.saveLocalStorage(ratesKey, { rates, checked: complete ? now : now - cacheAge + 5 * 60_000 });
      if (changed) {
        for (const view of this.surfaces) view.repaintRates();
      }
      return { changed, received };
    }).finally(() => { this.ratesRequest = undefined; });
  }

  openRatesCompletion(trigger?: HTMLElement) {
    if (this.ratesDialog?.modalEl.isConnected) return;
    this.ratesDialog = new FinanceFormModal(this.app, tf($ => $.commands.fillHistoryTitle), {
      submit: tf($ => $.commands.fillHistory),
      render: fields => {
        fields.createEl("p", { text: tf($ => $.commands.fillHistoryDescription) });
      },
      save: () => this.completeRates(),
    }, () => {
      this.ratesDialog = undefined;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else if (trigger) this.app.workspace.activeLeaf?.view.containerEl
        .querySelector<HTMLElement>(".finance-complete-rates")?.focus({ preventScroll: true });
    });
    this.ratesDialog.open();
  }

  private async completeRates() {
    try {
      const path = this.activePaths().prices;
      const file = this.file(path);
      const [engine, before] = await Promise.all([this.engine(), this.app.vault.read(file)]);
      const result = await fillHistory(before, utcDay(), requestRates);
      if (result.added) {
        await this.writes.run(async () => {
          const files = await this.read();
          if (files[path] !== before) throw Error(tf($ => $.commands.ratesFileChanged));
          engine.validateBook({ ...files, [path]: result.source });
          await this.commitText(files, path, result.source, engine);
        });
      }
      if (!result.added && result.missing.length)
        throw Error([tf($ => $.commands.fillAveragesFailed), ...result.missing].join("\n"));
      const message = result.added ? tf($ => $.commands.averagesAdded, { count: result.added })
        : tf($ => $.commands.averagesAlreadyFilled);
      new Notice([message, ...result.missing].join("\n"), result.missing.length ? 10_000 : undefined);
    } catch (error) {
      if (!(error instanceof BookWriteConflict) || !error.committed) throw error;
      new Notice(error.message);
    }
  }

  private engineRequest?: Promise<typeof import("./ledger")>;

  engine() {
    if (!this.engineRequest) {
      this.engineRequest = import("./ledger").then(engine => {
        engine.initializeEmbeddedEngine();
        return engine;
      }).catch((error) => {
        this.engineRequest = undefined;
        throw error;
      });
    }
    return this.engineRequest;
  }

  async openInput(initialAccount?: string, initialKind?: "Сверка", initialReason?: "opening") {
    if (this.openingInput || this.writing || this.input?.modalEl.isConnected) return;
    this.openingInput = true;
    try {
      const selected = resolveBookPaths(this.setupHost.kind);
      const journalPath = selected.kind === "book" ? selected.journal : undefined;
      const checkJournalPath = (path: string) => {
        if (journalPath !== undefined && path !== journalPath)
          throw Error(tf($ => $.entry.recovery.journalPathChangedBeforeSave));
      };
      const [engine, state] = await Promise.all([this.engine(), this.journalSave.recover()]);
      let catalog: ReturnType<BookSnapshot["catalog"]> | undefined;
      let priceSource: string | undefined;
      try {
        const loaded = await this.snapshot();
        const paths = bookPaths(loaded.files);
        checkJournalPath(paths.journal);
        catalog = loaded.book.catalog();
        priceSource = loaded.files[paths.prices];
      } catch (error) {
        if (state.kind === "draft" && !state.rows.length) throw error;
      }
      if (this.unloaded) return;
      const input = new OperationInput(this.app, {
        catalog, priceSource, initialAccount, initialKind, initialReason, engine, state,
        journal: this.journalSave,
        cachedRates: () => this.cachedRates(),
        dailyExchange: (from, to, date, rates) => this.loaded?.book.exchangePrice(from, to, date, rates),
        refreshRates: () => this.refreshRates(),
        previewReconciliation: async (rows, index) => {
          const { files } = await this.snapshot();
          checkJournalPath(bookPaths(files).journal);
          const preceding = rows.slice(0, index).filter(row => row.touched).map(row => row.entry);
          return engine.reconciliationPreview(files, preceding, rows[index].entry);
        },
        save: (rows, expected) => this.saveOperations(rows, expected, journalPath),
        openJournal: async (line, expectedSource) => {
          try {
            const path = this.activePaths().journal;
            checkJournalPath(path);
            await this.openSource(path, line, expectedSource);
          } catch (error) { new Notice(String(error)); }
        },
        onClosed: () => { if (this.input === input) this.input = undefined; },
      });
      this.input = input;
      input.open();
    } catch (error) {
      if (!this.unloaded) new Notice(tf($ => $.commands.openEntryFailed, { detail: String(error) }));
    } finally {
      this.openingInput = false;
    }
  }

  private commitText(files: Book, path: string, text: string, engine: typeof import("./ledger")) {
    return this.writes.process(files, path, current => {
      if (current !== files[path]) throw Error(tf($ => $.commands.fileChangedBeforeSave));
      return text;
    }, latest => engine.validateBook({ ...latest, [path]: text }));
  }

  saveAccount(entry: Entry) {
    return this.writes.run(async () => {
      const [engine, files] = await Promise.all([this.engine(), this.read()]);
      const edit = engine.candidate(files, entry);
      await this.commitText(files, edit.path, edit.after, engine);
    });
  }

  saveDirectory(edit: DirectoryEdit) {
    return this.writes.run(async () => {
      const [engine, files] = await Promise.all([this.engine(), this.read()]);
      const change = engine.directoryCandidate(files, edit);
      try {
        await this.commitText(files, change.path, change.after, engine);
      } catch (error) {
        if (!(error instanceof BookWriteConflict) || !error.committed) throw error;
        new Notice(error.message, 10_000);
      }
    });
  }

  async previewInvestmentValuation(input: InvestmentValuationInput) {
    const [engine, { files }] = await Promise.all([this.engine(), this.snapshot()]);
    return engine.investmentValuationPreview(files, input);
  }

  saveInvestmentValuation(input: InvestmentValuationInput & { amount: string }, expectedBookBalance: string) {
    return this.writes.run(async () => {
      const [engine, files] = await Promise.all([this.engine(), this.read()]);
      const edit = engine.investmentValuationCandidate(files, input, expectedBookBalance);
      try {
        await this.writes.process(files, edit.path, current => {
          if (current !== edit.before) throw Error(tf($ => $.commands.journalChangedRecalculate));
          return edit.after;
        }, latest => {
          const rechecked = engine.investmentValuationCandidate({ ...latest, [edit.path]: edit.before }, input, expectedBookBalance);
          if (rechecked.after !== edit.after)
            throw Error(tf($ => $.commands.accountDetailsChanged));
        });
      } catch (error) {
        if (!(error instanceof BookWriteConflict) || !error.committed) throw error;
        new Notice(error.message, 10_000);
      }
    });
  }

  private async saveOperations(rows: Row[], expected: ReadonlyMap<string, string>, journalPath?: string) {
    if (this.writing) throw Error(tf($ => $.commands.saveInProgress));
    this.writing = true;
    try {
      return await this.writes.run(async () => {
        const [engine, initial] = await Promise.all([this.engine(), this.read()]);
        if (journalPath !== undefined && bookPaths(initial).journal !== journalPath)
          throw Error(tf($ => $.entry.recovery.journalPathChangedBeforeSave));
        const entries = rows.filter(row => row.touched).map(row => row.entry);
        let files = initial;
        let edit = engine.batchCandidate(files, entries, expected);
        if (edit.accounts) {
          const { path, after } = edit.accounts;
          try {
            await this.commitText(files, path, after, engine);
          } catch (error) {
            // A confirmed Vault write is usable even if it reported an error after committing.
            if (!(error instanceof BookWriteConflict) || !error.committed) throw error;
            if (error.target !== "confirmed")
              throw Error(tf($ => $.commands.specialAccountNeedsReview), { cause: error });
          }
          files = await this.read();
          if (files[edit.path] !== edit.before) throw Error(tf($ => $.commands.journalChangedReviewDraft));
          const ready = engine.batchCandidate(files, entries, expected);
          if (ready.accounts || ready.after !== edit.after)
            throw Error(tf($ => $.commands.postingBasisChanged));
          edit = ready;
        }
        let failure: unknown;
        const result = await this.journalSave.append(rows, edit, async update => {
          try {
            return await this.writes.process(files, edit.path, update, latest => {
              // This check is run before or after Vault.process. In both cases
              // replay against the original journal and the current dependencies.
              const rechecked = engine.batchCandidate({ ...latest, [edit.path]: edit.before }, entries, expected);
              if (rechecked.accounts || rechecked.after !== edit.after)
                throw Error(tf($ => $.commands.postingBasisChanged));
            });
          } catch (error) {
            failure = error;
            throw error;
          }
        });
        if (failure instanceof BookWriteConflict && failure.committed) new Notice(failure.message, 10000);
        else if (failure && result.kind === "draft") {
          if (failure instanceof BookWriteConflict && failure.cause instanceof engine.BatchError) throw failure.cause;
          throw failure;
        }
        return result;
      });
    } finally {
      this.writing = false;
    }
  }

  async openSnapshotSource(loaded: LoadedBook, path: string, line: number) {
    if (!this.isCurrent(loaded)) {
      new Notice(tf($ => $.commands.staleSource));
      return;
    }
    await this.openSource(path, line, loaded.files[path]);
  }

  async openSource(path: string, line = 1, expectedSource?: string) {
    try {
      await this.editor.open(this.file(path), line, expectedSource);
    } catch (error) {
      new Notice(String(error));
    }
  }
  file(path: string) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw Error(tf($ => $.book.fileMissing, { path: path }));
    return file;
  }
  private hasLegacyOperations() {
    const previous = this.app.vault.getAbstractFileByPath("Finance/operations");
    let containsOperations = false;
    if (previous instanceof TFolder) Vault.recurseChildren(previous, file => {
      if (file instanceof TFile && file.extension === "beancount") containsOperations = true;
    });
    return containsOperations;
  }

  private readonly setupHost = {
    kind: (path: string) => {
      const file = this.app.vault.getAbstractFileByPath(path);
      return file instanceof TFolder ? "folder" as const : file instanceof TFile ? "file" as const : undefined;
    },
    read: (path: string) => this.app.vault.read(this.file(path)),
    createFile: async (path: string, source: string, checkReady: () => void) => {
      const vault = this.app.vault;
      if (await vault.adapter.exists(path)) throw Error(tf($ => $.book.pathExists, { path: path }));
      checkReady();
      await vault.create(path, source);
    },
    createFolder: async (path: string) => { await this.app.vault.createFolder(path); },
    hasLegacyOperations: () => this.hasLegacyOperations(),
  };

  canCreateBook() { return canCreateBook(this.setupHost); }

  createBook() {
    return this.writes.run(async () => {
      const engine = await this.engine();
      await createBook(this.setupHost, engine.validateBook);
      this.invalidate();
    });
  }

  activePaths() {
    const selected = resolveBookPaths(this.setupHost.kind);
    if (selected.kind !== "book") throw Error(selected.kind === "conflict" ? selected.reason : tf($ => $.book.bookNotFound));
    return selected;
  }

  private activeFiles(selected: ActiveBookPaths) {
    return bookPathsList(selected).filter(path => this.setupHost.kind(path) === "file");
  }

  private assertNoLegacyOperations() {
    if (this.hasLegacyOperations()) throw Error(tf($ => $.commands.legacyOperationFiles));
  }

  async read(): Promise<Book> {
    this.assertNoLegacyOperations();
    const selected = this.activePaths();
    const paths = this.activeFiles(selected);
    const result = Object.fromEntries(await Promise.all(paths.map(async path => [path, await this.setupHost.read(path)])));
    this.assertNoLegacyOperations();
    const current = this.activeFiles(this.activePaths());
    if (paths.length !== current.length || current.some(path => !Object.hasOwn(result, path)))
      throw Error(tf($ => $.commands.pathsChangedWhileReading));
    return result;
  }

  snapshot(): Promise<LoadedBook> {
    if (this.unloaded) return Promise.reject(Error(tf($ => $.commands.pluginUnloaded)));
    if (this.loaded) return Promise.resolve(this.loaded);
    if (this.loading) return this.loading;
    const version = this.generation;
    const request = Promise.all([this.engine(), this.read()]).then(([engine, files]) => {
      if (version !== this.generation || this.unloaded) return this.snapshot();
      const loaded = { files, book: new engine.BookSnapshot(files) };
      this.loaded = loaded;
      return loaded;
    }, error => {
      if (version !== this.generation && !this.unloaded) return this.snapshot();
      throw error;
    }).finally(() => {
      if (this.loading === request) this.loading = undefined;
    });
    this.loading = request;
    return request;
  }

  isCurrent(loaded: LoadedBook) {
    return this.loaded === loaded && !this.unloaded;
  }

  private invalidate() {
    this.generation++;
    this.loaded?.book.free();
    this.loaded = undefined;
    this.loading = undefined;
  }

  private unload() {
    this.unloaded = true;
    this.surfaces.clear();
    this.invalidate();
    this.input?.close();
    this.ratesDialog?.close();
  }

  private refreshViews() {
    this.refreshDashboards();
    const input = this.input;
    if (!input) return;
    void this.snapshot().then(loaded => {
      if (input === this.input && this.isCurrent(loaded))
        input.refreshCatalog(loaded.book.catalog(), loaded.files[bookPaths(loaded.files).prices]);
    }).catch(() => { if (input === this.input) input.refreshCatalog(undefined, undefined); });
  }

  private refreshDashboards() {
    for (const view of this.surfaces) void view.refresh();
  }

  checkLocalDay() {
    const now = new Date();
    const day = localDate(now);
    const midnight = new Date(now.getTime()).setHours(24, 0, 0, 0);
    if (this.unloaded) return day;
    // Timeouts measure elapsed time; a wall-clock adjustment can leave the same midnight timestamp.
    clearTimeout(this.dayTimer);
    this.dayTimer = setTimeout(() => this.checkLocalDay(), Math.max(1, midnight - now.getTime()));
    if (day !== this.calendarDay) {
      const rollover = !!this.calendarDay;
      this.calendarDay = day;
      const views = this.surfaces;
      for (const view of views) view.updateLocalDay(day);
      if (rollover && this.loaded && views.size) void this.refreshRates().catch(() => {});
    }
    return day;
  }

  register() {
    this.plugin.register(() => this.unload());
    this.writes = new BookWrites({
      read: () => this.read(),
      matchesPaths: files => {
        try {
          this.assertNoLegacyOperations();
          const active = this.activeFiles(this.activePaths());
          return active.length === Object.keys(files).length && active.every(path => Object.hasOwn(files, path));
        } catch { return false; }
      },
      process: (path, update) => this.app.vault.process(this.file(path), update),
    });
    // Sync can change bytes before Vault dispatches its modify event.
    this.journalSave = new JournalSave(this.app, async () => this.app.vault.adapter.read(this.activePaths().journal),
      () => this.activePaths().journal);
    this.editor = registerBeancountEditor(this.plugin, {
      isBookPath: path => bookFilePaths.includes(path),
      isActiveFile: path => {
        try { return bookPathsList(this.activePaths()).includes(path) && this.setupHost.kind(path) === "file"; }
        catch { return false; }
      },
      read: () => this.read(),
      engine: () => this.engine(),
      writes: this.writes,
      open: (path, line) => this.openSource(path, line),
    });
    this.plugin.registerView(viewType, (leaf) => new Dashboard(leaf, this));
    this.plugin.registerMarkdownCodeBlockProcessor("finance", (source, el, ctx) => {
      if (this.unloaded) return;
      ctx.addChild(source.trim() ? new FinanceWidget(el, this, source) : new FinanceDashboardBlock(el, this));
    });

    const isBookPath = (path: string) => bookFilePaths.some(p => p === path || p.startsWith(path + "/"))
      || path === "Finance/operations" || path.startsWith("Finance/operations/");
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshAfterLayout = false;
    const scheduleRefresh = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => this.refreshViews(), 120);
    };
    const changed = (file: { path: string }, previousPath?: string) => {
      if (!isBookPath(file.path) && !(previousPath && isBookPath(previousPath))) return;
      this.writes.changed();
      this.invalidate();
      // Restored views may read the book during startup. Invalidate immediately,
      // but wait to refresh the UI until the initial Vault events have settled.
      if (this.app.workspace.layoutReady) scheduleRefresh();
      else refreshAfterLayout = true;
    };
    this.plugin.register(() => clearTimeout(refreshTimer));
    this.plugin.registerEvent(this.app.vault.on("create", changed));
    this.plugin.registerEvent(this.app.vault.on("modify", changed));
    this.plugin.registerEvent(this.app.vault.on("delete", changed));
    this.plugin.registerEvent(this.app.vault.on("rename", changed));
    this.app.workspace.onLayoutReady(() => {
      if (refreshAfterLayout && !this.unloaded) scheduleRefresh();
    });
    const checkDay = () => { this.checkLocalDay(); };
    checkDay();
    this.plugin.registerDomEvent(window, "focus", checkDay);
    this.plugin.registerDomEvent(document, "visibilitychange", () => { if (!document.hidden) checkDay(); });
    this.plugin.registerEvent(this.app.workspace.on("active-leaf-change", checkDay));
    this.plugin.register(() => clearTimeout(this.dayTimer));
    this.plugin.addCommand({ id: "fill-rates", name: tf($ => $.commands.fillAverages), callback: () => this.openRatesCompletion() });
    this.plugin.addCommand({ id: "add-operation", name: tf($ => $.commands.addTransaction), callback: () => void this.openInput() });
    this.plugin.addCommand({ id: "open", name: tf($ => $.commands.openFinance), callback: () => this.openDashboard() });
  }
}
