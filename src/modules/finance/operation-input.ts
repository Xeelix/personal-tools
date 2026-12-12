import { decimalSeparator, groupSeparator, numberFormat, tf } from "./locale";
import { Modal, Notice, Platform, type App } from "obsidian";
import { renderAccountChoice } from "./account-choice";
import { labelFinanceDialog } from "./finance-modal";
import { availableOn } from "./book";
import { JournalOutcomeError, type InputState, type JournalSave, type Row } from "./journal-save";
import { actualExchange, displayExchangeDifference, exchangeQuote, historyRates, type DatedExchangeRate, type Rates } from "./rates";
import type { AccountCatalog } from "./book-snapshot";
import type { DraftEntry, Entry, OperationKind, ReconciliationPreview } from "./ledger";

type Engine = typeof import("./ledger");
type InputServices = {
  engine: Engine;
  catalog?: AccountCatalog;
  priceSource?: string;
  initialAccount?: string;
  initialKind?: "Сверка";
  initialReason?: "opening";
  onClosed?: () => void;
  state: InputState;
  journal: JournalSave;
  cachedRates: () => Rates;
  dailyExchange: (from: string, to: string, date: string, rates: Rates) => DatedExchangeRate | undefined;
  refreshRates: () => Promise<boolean>;
  previewReconciliation: (rows: Row[], index: number) => Promise<ReconciliationPreview>;
  save: (rows: Row[], expected: ReadonlyMap<string, string>) => Promise<InputState>;
  openJournal: (line: number, expectedSource?: string) => Promise<void>;
};

const today = () => {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
  n.toString(16).padStart(2, "0"),
).join("");
const inflow = (kind: OperationKind) => kind === "Доход" || kind === "Возврат";
const movement = (kind: OperationKind) => kind === "Перевод" || kind === "Обмен";
const nameOf = (path: string) => path.split(":").pop()?.replace(/-/g, " ") ?? "";
const openingLabel = "Начальный остаток";
const isOpening = (entry: DraftEntry) => entry.kind === "Сверка" && entry.reason === "opening";
const legacyReconciliationReason = (entry: DraftEntry) => entry.kind === "Сверка" && !isOpening(entry) ? entry.reason : undefined;
const operationValue = (entry: DraftEntry) => isOpening(entry) ? openingLabel : entry.kind;
const kindKeys = {
  "Расход": "expense",
  "Доход": "income",
  "Возврат": "refund",
  "Перевод": "transfer",
  "Обмен": "exchange",
  "Сверка": "reconciliation",
} as const satisfies Record<OperationKind, string>;
const operationLabel = (entry: DraftEntry) => isOpening(entry)
  ? tf($ => $.reconciliation.opening) : tf($ => $.kinds[kindKeys[entry.kind]]);
const mismatchMessage = () => tf($ => $.entry.balanceMismatch);
const legacyReconciliationMessage = () => tf($ => $.entry.legacyAdjustment);


const rateFormat = numberFormat({ maximumSignificantDigits: 6 });

function amountText(amount: string, unit: string) {
  const text = amount.trim();
  if (!/^-?\d+(?:[.,]\d+)?$/.test(text)) return [text, unit].filter(Boolean).join(" ");
  const [whole, fraction] = text.split(/[.,]/);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator()).replace(/^-/, "−");
  const value = fraction ? grouped + decimalSeparator() + fraction : grouped;
  return [value, unit].filter(Boolean).join("\u00a0");
}

export class OperationInput extends Modal {
  private rows: Row[];
  private active = 0;
  private editing = false;
  private listScrollTop = 0;
  private catalog?: AccountCatalog;
  private priceSource?: string;
  private saving = false;
  private displayed = false;
  private issue?: { index?: number; field?: keyof Entry; message: string };
  private saveButton?: HTMLButtonElement;
  private state: InputState;
  private locked = false;
  private draftWarning?: string;
  private rateHistory?: ReturnType<typeof historyRates>;
  private rateError?: string;
  private requestedRates = false;
  private openingReceipt = false;
  private openComments = new Map<string, boolean>();
  private reconciliations = new Map<string, { key: string; value?: ReconciliationPreview; error?: string }>();

  constructor(app: App, private services: InputServices) {
    super(app);
    this.catalog = services.catalog;
    this.priceSource = services.priceSource;
    this.state = services.state;
    this.rows = this.state.rows.length ? this.state.rows : [this.newRow()];
    this.reportRestoredDraft();
  }

  refreshCatalog(catalog?: AccountCatalog, priceSource?: string) {
    const catalogChanged = JSON.stringify(this.catalog) !== JSON.stringify(catalog);
    if (priceSource !== this.priceSource) {
      this.priceSource = priceSource;
      this.rateHistory = undefined;
      this.rateError = undefined;
    }
    this.catalog = catalog;
    if (!this.saving) this.reconciliations.clear();
    if (!this.displayed || this.saving || this.state.kind !== "draft") return;
    if (!catalogChanged) {
      this.rows.forEach(row => this.updateSummary(row));
      return;
    }

    const focused = this.contentEl.ownerDocument.activeElement;
    const focus = focused instanceof HTMLElement && this.contentEl.contains(focused) ? focused.dataset.focus : undefined;
    const editable = focused instanceof HTMLInputElement && focus && focused.type === "text" ? focused : undefined;
    this.render(focus, false, true);
    const replacement = focus ? this.contentEl.querySelector<HTMLInputElement>(`input[data-focus="${focus}"]`) : null;
    if (editable && replacement?.type === "text" && editable.selectionStart !== null)
      replacement.setSelectionRange(editable.selectionStart, editable.selectionEnd, editable.selectionDirection ?? undefined);
  }

  private reportRestoredDraft() {
    if (this.state.kind === "draft" && this.state.restored)
      this.issue = { message: tf($ => $.entry.restoredDraft) };
  }

  onOpen() {
    this.displayed = true;
    this.modalEl.addClass("finance-operation-modal");
    this.setTitle(tf($ => $.entry.newTransaction));
    labelFinanceDialog(this);
    this.render(this.rows.length === 1 ? this.preferredFocus() : this.rows[this.active].entry.id, true);
    this.contentEl.addEventListener("keydown", this.keyboard);
  }

  onClose() {
    if (this.displayed && this.state.kind === "saved") {
      void this.services.journal.acknowledge(this.state.receipt).catch(error => new Notice(String(error)));
    }
    this.displayed = false;
    this.contentEl.removeEventListener("keydown", this.keyboard);
    this.contentEl.empty();
    this.services.onClosed?.();
  }

  private keyboard = (event: KeyboardEvent) => {
    if (event.isComposing || event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || this.saving || this.locked || this.state.kind !== "draft") return;
    event.preventDefault();
    if (event.shiftKey) this.addRow();
    else void this.save();
  };

  private newRow(previous?: DraftEntry): Row {
    const entry: DraftEntry = {
      id: newId(), kind: previous ? "Расход" : this.services.initialKind ?? "Расход",
      account: "", date: previous?.date || today(),
      amount: "", received: "", narration: "", currency: "", receivedCurrency: "",
      source: previous && inflow(previous.kind) ? previous.target : previous?.source || this.services.initialAccount || "", target: "",
    };
    if (entry.kind === "Сверка") entry.reason = this.services.initialReason;
    if (!this.accountsFor(entry, "source").some(({ account }) => account === entry.source)) entry.source = "";
    this.defaults(entry, true);
    return { entry, touched: false };
  }

  private accountsFor(entry: DraftEntry, field: "source" | "target") {
    const roots = this.services.engine.groups(entry.kind)[field];
    return (this.catalog?.accounts ?? []).filter(item => availableOn(item, entry.date) && roots.includes(item.account.split(":")[0]));
  }

  private units(entry: DraftEntry, received = false): { choices: string[]; unrestricted: boolean } {
    const account = (field: "source" | "target") =>
      this.accountsFor(entry, field).find(({ account }) => account === entry[field]);
    const source = account("source");
    const target = account("target");
    const unavailable = { choices: [], unrestricted: false };
    const unrestricted = { choices: this.catalog?.currencies ?? [], unrestricted: true };
    if (entry.kind === "Обмен") {
      const selected = received ? target : source;
      if (!selected) return unavailable;
      return selected.currencies.length ? { choices: selected.currencies, unrestricted: false } : unrestricted;
    }
    if ((entry.kind === "Расход" && !source) || (inflow(entry.kind) && !target) || (!source && !target))
      return unavailable;
    const from = source?.currencies ?? [];
    const to = target?.currencies ?? [];
    if (from.length && to.length) return { choices: from.filter(unit => to.includes(unit)), unrestricted: false };
    if (from.length || to.length) return { choices: from.length ? from : to, unrestricted: false };
    return unrestricted;
  }

  private accountLabel(path: string) {
    return this.catalog?.accounts.find(account => account.account === path)?.label || nameOf(path);
  }

  private preferredFocus() {
    const entry = this.rows[this.active]?.entry;
    if (!entry) return undefined;
    const payment = inflow(entry.kind) ? "target" : "source";
    const accountSelected = (field: "source" | "target") =>
      this.accountsFor(entry, field).some(({ account }) => account === entry[field]);
    if (!accountSelected(payment)) return payment;
    if (entry.kind === "Перевод" && !accountSelected("target")) return "target";
    if (this.needsExchange(entry)) return "use-exchange";
    const { choices, unrestricted } = this.units(entry);
    if (unrestricted ? !entry.currency : choices.length > 0 && !choices.includes(entry.currency)) return "currency";
    return "amount";
  }

  private needsExchange(entry: DraftEntry) {
    const { choices, unrestricted } = this.units(entry);
    return entry.kind === "Перевод" &&
      this.accountsFor(entry, "source").some(({ account }) => account === entry.source) &&
      this.accountsFor(entry, "target").some(({ account }) => account === entry.target) &&
      !unrestricted && !choices.length;
  }

  private defaults(entry: DraftEntry, select: boolean) {
    for (const field of ["source", "target"] as const) {
      const choices = this.accountsFor(entry, field);
      if (select && !entry[field] && choices.length === 1) entry[field] = choices[0].account;
    }
    for (const field of ["currency", "receivedCurrency"] as const) {
      const { choices, unrestricted } = this.units(entry, field === "receivedCurrency");
      if (choices.length === 1 && (!unrestricted || !entry[field])) entry[field] = choices[0];
      else if (!unrestricted && !choices.includes(entry[field])) entry[field] = "";
    }
  }

  private persist() {
    try {
      this.services.journal.storeDraft(this.rows.some(row => row.touched) ? this.rows : []);
      this.draftWarning = undefined;
    } catch (error) {
      if (!this.draftWarning) new Notice(String(error), 8000);
      this.draftWarning = tf($ => $.entry.localDraftSaveFailed);
    }
    this.contentEl.querySelector(".finance-draft-warning")?.setText(this.draftWarning ?? "");
  }

  private edit(row: Row, update: () => void) {
    update();
    row.touched = true;
    if (this.issue?.index === this.rows.indexOf(row)) {
      this.issue = undefined;
      this.contentEl.querySelectorAll(".finance-input-field-error").forEach((node) => node.remove());
      this.contentEl.querySelectorAll(".finance-input-fields [aria-invalid]").forEach((node) => node.removeAttribute("aria-invalid"));
      this.contentEl.querySelectorAll('[aria-describedby~="finance-input-error"]').forEach((node) => {
        const descriptions = node.getAttribute("aria-describedby")!.split(" ").filter(id => id !== "finance-input-error");
        if (descriptions.length) node.setAttribute("aria-describedby", descriptions.join(" "));
        else node.removeAttribute("aria-describedby");
      });
    }
    this.persist();
    this.updateSaveButton();
    this.updateSummary(row);
  }

  private addRow() {
    if (this.saving) return;
    const empty = this.rows.findIndex(({ touched }) => !touched);
    if (empty >= 0) this.active = empty;
    else {
      const previous = this.rows[this.active] ?? this.rows[this.rows.length - 1];
      this.rows.push(this.newRow(previous.entry));
      this.active = this.rows.length - 1;
      this.persist();
    }
    this.editing = true;
    this.render(this.preferredFocus(), true);
  }

  private updateSaveButton() {
    if (!this.saveButton) return;
    const touched = this.rows.filter(row => row.touched);
    const status = this.contentEl.querySelector(".finance-input-progress");
    const ready = status ? touched.filter(row => !this.rowIssue(row)).length : touched.length;
    const incomplete = ready < touched.length;
    status?.setText(tf($ => $.entry.progress, { ready, total: this.rows.length }));
    this.saveButton.textContent = this.saving ? tf($ => $.actions.saving) : incomplete ? tf($ => $.entry.goToIncomplete) :
      touched.length > 1 ? tf($ => $.entry.saveTransactions, { count: touched.length }) : tf($ => $.actions.save);
  }

  private catalogIssue(entry: DraftEntry): { field?: keyof Entry; message: string } | undefined {
    if (!this.catalog) return { message: tf($ => $.entry.directoryUnavailable) };
    for (const field of ["source", "target"] as const) {
      if (entry.kind === "Сверка" && field === "target") continue;
      if (entry[field] && !this.accountsFor(entry, field).some(({ account }) => account === entry[field]))
        return { field, message: tf($ => $.entry.entryUnavailableOnDate) };
    }
    if (this.needsExchange(entry)) return { field: "currency", message: tf($ => $.entry.noSharedCurrency) };
    for (const received of entry.kind === "Обмен" ? [false, true] : [false]) {
      const field = received ? "receivedCurrency" : "currency";
      const { choices, unrestricted } = this.units(entry, received);
      if (entry[field] && !unrestricted && choices.length && !choices.includes(entry[field].trim().toUpperCase()))
        return { field, message: tf($ => $.entry.currencyUnavailable) };
    }
  }

  private rowIssue(row: Row) {
    if (this.issue?.index === this.rows.indexOf(row)) return this.issue?.message;
    if (this.state.kind !== "draft" || !row.touched) return;
    const { entry } = row;
    const issue = this.catalogIssue(entry);
    if (issue) return issue.message;
    if (entry.kind === "Сверка") {
      if (legacyReconciliationReason(entry)) return legacyReconciliationMessage();
      const preview = this.reconciliations.get(entry.id);
      if (preview?.key !== this.reconciliationKey(row) || !preview.value)
        return preview?.error ?? tf($ => $.entry.invalidActualBalance);
      if (preview.value.difference !== "0" && !isOpening(entry)) return mismatchMessage();
      return;
    }
    try { this.services.engine.change(entry); }
    catch (error) {
      const field = error instanceof Error && "field" in error ? error.field : undefined;
      switch (field) {
        case "source":
          return entry.kind === "Доход" ? tf($ => $.entry.missingIncomeCategory) : entry.kind === "Возврат" ? tf($ => $.entry.missingExpenseCategory) : tf($ => $.entry.missingDebitAccount);
        case "target":
          if (entry.source !== entry.target) return entry.kind === "Расход" ? tf($ => $.entry.missingCategory) : tf($ => $.entry.missingCreditAccount);
          break;
        case "currency":
          if (!entry.currency) return tf($ => $.entry.missingCurrency);
          break;
        case "receivedCurrency":
          if (!entry.receivedCurrency) return tf($ => $.entry.missingReceivedCurrency);
          break;
        case "amount":
          if (entry.kind === "Обмен" && !entry.amount.trim()) return tf($ => $.entry.missingAmountSent);
          break;
        case "received":
          if (!entry.received.trim()) return tf($ => $.entry.missingAmountReceived);
          break;
      }
      return error instanceof Error ? error.message : String(error);
    }
  }

  private updateSummary(operation: Row) {
    const { entry } = operation;
    const item = this.contentEl.querySelector('[data-row="' + entry.id + '"]');
    const row = item?.querySelector<HTMLElement>(".finance-input-row-summary");
    if (item && row) {
      const sent = entry.amount.trim() ? amountText(entry.amount, entry.currency) : "—";
      const exchange = entry.kind === "Обмен";
      const sentValue = row.querySelector<HTMLElement>(".finance-input-row-sent")!;
      const rateValue = row.querySelector<HTMLElement>(".finance-input-row-rate")!;
      const mainValue = row.querySelector<HTMLElement>(".finance-input-row-amount")!;

      let title: string;
      let spokenDetails: string[];
      let context = "";
      if (exchange) {
        const received = entry.received.trim() ? amountText(entry.received, entry.receivedCurrency) : "—";
        const actual = actualExchange(entry);
        const rate = actual
          ? tf($ => $.entry.ratePerUnit, { rate: rateFormat.format(actual.rate), received: entry.receivedCurrency, sent: entry.currency })
          : "";
        title = entry.narration.trim() || operationLabel(entry);
        context = [this.accountLabel(entry.source), this.accountLabel(entry.target)].filter(Boolean).join(" → ");
        sentValue.setText(/^\d/.test(sent) ? "−" + sent : sent);
        sentValue.hidden = sent === "—";
        rateValue.setText(rate);
        rateValue.hidden = !rate;
        mainValue.setText(received);
        spokenDetails = [sent === "—" ? "" : tf($ => $.entry.sentAmount, { amount: sent }), received === "—" ? "" : tf($ => $.entry.receivedAmount, { amount: received }),
          rate ? tf($ => $.entry.spokenRate, { rate: rate }) : ""];
      } else {
        const category = this.accountLabel(inflow(entry.kind) ? entry.source : entry.target);
        const accounts = [this.accountLabel(entry.source), this.accountLabel(entry.target)].filter(Boolean).join(" → ");
        const account = this.accountLabel(inflow(entry.kind) ? entry.target : entry.source);
        title = entry.narration.trim() || (movement(entry.kind) || entry.kind === "Сверка" ? operationLabel(entry) : category) ||
          (operation.touched ? operationLabel(entry) : tf($ => $.entry.newTransaction));
        context = movement(entry.kind) ? accounts : [account, category === title ? "" : category].filter(Boolean).join(" · ");
        const sign = entry.kind === "Расход" ? "−" : inflow(entry.kind) ? "+" : "";
        const amount = /^\d/.test(sent) ? sign + sent : sent;
        sentValue.hidden = true;
        rateValue.hidden = true;
        mainValue.setText(amount);
        spokenDetails = [amount];
      }

      row.querySelector<HTMLElement>(".finance-input-row-title")!.setText(title);
      const contextLabel = row.querySelector<HTMLElement>(".finance-input-row-context")!;
      contextLabel.setText(context);
      contextLabel.hidden = !context;
      if (row instanceof HTMLButtonElement) {
        const issue = this.rowIssue(operation);
        const warning = item.querySelector<HTMLElement>(".finance-input-row-warning");

        if (warning) {
          warning.setText(issue ?? "");
          warning.hidden = !issue;
        }
        if (issue && warning) row.setAttribute("aria-describedby", warning.id);
        else row.removeAttribute("aria-describedby");
        const details = [title, context, ...spokenDetails].filter(Boolean).join(" · ");
        row.setAttribute("aria-label", [row.dataset.action, details].filter(Boolean).join(" · "));
      }
    }

    if (operation === this.rows[this.active]) {
      const editing = this.contentEl.querySelector<HTMLElement>(".finance-input-fields > .finance-exchange-preview");
      if (editing) this.updateExchangePreview(editing, entry, this.rows.length === 1);
      const reconcile = this.contentEl.querySelector<HTMLElement>(".finance-reconciliation-preview");
      if (reconcile) this.updateReconciliationPreview(reconcile, operation);
    }
  }

  private reconciliationKey(row: Row) {
    const index = this.rows.indexOf(row);
    const { date, source, amount, currency, reason } = row.entry;
    return JSON.stringify([date, source, amount, currency, reason, this.rows.slice(0, index).filter(item => item.touched)]);
  }

  private updateReconciliationPreview(element: HTMLElement, row: Row) {
    element.empty();
    const entry = row.entry;
    if (this.state.kind !== "draft" || legacyReconciliationReason(entry) ||
        !entry.source || !entry.currency || !/^-?\d{1,16}(?:[.,]\d{1,10})?$/.test(entry.amount.trim())) return;
    const index = this.rows.indexOf(row);
    const key = this.reconciliationKey(row);
    const cached = this.reconciliations.get(entry.id);
    if (cached?.key !== key) {
      const preview: { key: string; value?: ReconciliationPreview; error?: string } = { key };
      this.reconciliations.set(entry.id, preview);
      const rows = this.rows.map(item => ({ ...item, entry: { ...item.entry } }));
      void this.services.previewReconciliation(rows, index).then(value => {
        preview.value = value;
      }, error => {
        preview.error = error instanceof Error ? error.message : String(error);
      }).then(() => {
        if (this.displayed && this.reconciliations.get(entry.id) === preview && this.reconciliationKey(row) === key) {
          this.updateSummary(row);
          this.updateSaveButton();
        }
      });
      element.setText(tf($ => $.entry.calculatingBalance));
      return;
    }
    if (!cached.value) {
      element.setText(cached.error ?? tf($ => $.entry.calculatingBalance));
      return;
    }
    const { bookBalance, actual, difference, currency } = cached.value;
    const label = (text: string, value: string) => element.createDiv({
      text: text + " · " + amountText(value, currency),
    });
    label(tf($ => $.labels.perBook), bookBalance);
    if (isOpening(entry)) {
      label(openingLabel, actual);
      return;
    }
    label(tf($ => $.entry.perStatement), actual);
    if (difference === "0") element.createDiv({ text: tf($ => $.entry.balancesMatch) });
    else {
      label(tf($ => $.labels.difference), difference);
      element.createDiv({ cls: "finance-input-error", text: mismatchMessage() });
    }
  }

  private updateExchangePreview(preview: HTMLElement, entry: DraftEntry, showTotals: boolean) {
    preview.hidden = entry.kind !== "Обмен";
    preview.empty();
    if (preview.hidden) return;

    const hasAmounts = entry.amount.trim() || entry.received.trim();
    preview.hidden = !hasAmounts;
    if (!hasAmounts) return;

    if (showTotals) {
      const totals = preview.createSpan({ cls: "finance-exchange-totals" });
      totals.createSpan({ text: entry.amount.trim() ? amountText(entry.amount, entry.currency) : "—" });
      totals.createSpan({ text: "→", cls: "finance-exchange-arrow" });
      totals.createSpan({ text: entry.received.trim() ? amountText(entry.received, entry.receivedCurrency) : "—" });
    }
    if (!this.rateHistory) {
      try { this.rateHistory = historyRates(this.priceSource ?? ""); }
      catch (error) {
        this.rateError = error instanceof Error ? error.message : String(error);
        this.rateHistory = new Map();
      }
    }
    const currentDay = today();
    const exchange = {
      ...entry, currency: entry.currency.trim().toUpperCase(), receivedCurrency: entry.receivedCurrency.trim().toUpperCase(),
    };
    if (this.state.kind === "draft" && !this.requestedRates &&
      entry.date.slice(0, 7) === currentDay.slice(0, 7) && entry.date <= currentDay) {
      this.requestedRates = true;
      void this.services.refreshRates().then(changed => {
        if (changed && this.displayed && this.state.kind === "draft") this.rows.forEach(row => this.updateSummary(row));
      }).catch(() => {});
    }

    const cached = this.services.cachedRates();
    const quote = exchangeQuote(exchange, currentDay, cached, this.rateHistory,
      (from, to, day) => this.services.dailyExchange(from, to, day, cached));
    if (!quote) {
      preview.hidden = !showTotals;
      return;
    }

    const perUnit = (rate: number) => "1 " + entry.currency + " = " + rateFormat.format(rate) + " " + entry.receivedCurrency;
    const actual = preview.createSpan({ cls: "finance-exchange-quote" });
    actual.createSpan({ text: tf($ => $.entry.exchangeRate), cls: "finance-exchange-label" });
    actual.createSpan({ text: perUnit(quote.rate), cls: "finance-exchange-rate" });

    const benchmark = preview.createSpan({ cls: "finance-exchange-benchmark" });
    const comparison = quote.comparison;
    if (!comparison) {
      const conflict = quote.conflicts?.length ? tf($ => $.rates.conflictingPrices, { prices: quote.conflicts.join(", ") }) : undefined;
      const historyError = entry.date.slice(0, 7) < currentDay.slice(0, 7) ? this.rateError : undefined;
      benchmark.createSpan({ text: conflict ?? historyError ?? tf($ => $.entry.noComparisonRate), cls: "finance-exchange-label" });
      return;
    }

    const { sign, text } = displayExchangeDifference(comparison.difference, exchange.receivedCurrency === "USDT" ? 4 : 2);
    const label = sign === 0 ? tf($ => $.entry.rateDifference) : sign < 0 ? tf($ => $.entry.rateLoss) : tf($ => $.entry.rateGain);
    const result = benchmark.createSpan({ cls: "finance-exchange-quote" });
    result.createSpan({ text: label });
    const value = result.createSpan({ text: text + "\u00a0" + entry.receivedCurrency, cls: "finance-exchange-difference" });
    if (sign) value.addClass(sign < 0 ? "is-loss" : "is-gain");

    const dates = comparison.dates.map(date => date.split("-").reverse().join(".")).join(" / ");
    const period = comparison.monthly ? tf($ => $.rates.averagePeriod, { period: entry.date.slice(0, 7) }) : tf($ => $.rates.quotePeriod, { dates: dates });
    const reference = benchmark.createSpan({ cls: "finance-exchange-quote finance-exchange-reference" });
    reference.createSpan({ text: period, cls: "finance-exchange-label" });
    reference.createSpan({ text: perUnit(comparison.rate) });
  }

  private render(focus?: string, scroll = false, preserveFocus = false) {
    if (!this.displayed) return;
    const scrollTop = this.contentEl.querySelector(".finance-input-body")?.scrollTop ?? 0;
    const previousList = this.contentEl.querySelector<HTMLElement>(".finance-input-overview");
    const previousEditor = this.contentEl.querySelector<HTMLElement>(".finance-input-editor");
    if (previousList?.offsetWidth) this.listScrollTop = previousList.scrollTop;
    this.modalEl.toggleClass("is-finance-batch", this.state.kind === "draft" && this.rows.length > 1);
    this.contentEl.empty();
    const body = this.contentEl.createDiv({ cls: "finance-input-body" });
    if (this.state.kind === "saved") {
      this.setTitle(tf($ => $.entry.transactionsSaved));
      const { lines } = this.state.receipt;
      const saved = body.createEl("ul", { cls: "finance-input-list" });
      this.rows.filter(row => row.touched).forEach((row, index) => {
        const item = saved.createEl("li", { cls: "finance-input-row", attr: { "data-row": row.entry.id } });
        const line = lines[index];
        this.summary(item, line === undefined ? undefined : () => this.finishReceipt(line), tf($ => $.entry.openJournal));
        this.updateSummary(row);
      });
      const footer = this.contentEl.createDiv({ cls: "finance-input-footer" });
      const done = footer.createEl("button", { text: tf($ => $.entry.done), cls: "mod-cta" });
      done.onclick = () => this.finishReceipt();
      done.focus({ preventScroll: true });
      return;
    }
    if (this.state.kind === "review") {
      this.renderReview(body, this.state);
      return;
    }
    body.createDiv({ cls: "finance-draft-warning finance-input-error", text: this.draftWarning ?? "", attr: { role: "status" } });
    const batch = this.rows.length > 1;
    const row = this.rows[this.active];
    this.setTitle(batch ? tf($ => $.entry.enterTransactions) : row.entry.kind === "Сверка" ? operationLabel(row.entry) : tf($ => $.entry.newTransaction));
    const workspace = body.createDiv({ cls: batch ? "finance-input-workspace" : "" });
    const editorId = `finance-input-edit-${row.entry.id}`;
    body.toggleClass("has-batch", batch);
    body.toggleClass("is-editing", this.editing);
    const count = this.rows.length;
    const listLabel = tf($ => $.entry.transactionCount, { count });
    if (batch) {
      const overview = workspace.createDiv({ cls: "finance-input-overview" });
      const header = overview.createDiv({ cls: "finance-input-batch" });
      header.createEl("h3", { text: tf($ => $.entry.draft) });
      header.createSpan({ text: listLabel });
      const list = overview.createEl("ol", { cls: "finance-input-list" });
      for (const [index, draft] of this.rows.entries()) {
        const id = draft.entry.id;
        const item = list.createEl("li", { cls: "finance-input-row", attr: { "data-row": id } });
        const button = this.summary(item, () => {
          this.active = index;
          this.editing = true;
          this.render("editor", true);
        }, tf($ => $.entry.editTransaction));
        button.dataset.focus = id;
        if (index === this.active) {
          button.setAttribute("aria-current", "true");
          button.setAttribute("aria-controls", editorId);
        }
        item.createDiv({ cls: "finance-input-row-warning", attr: { id: `finance-input-warning-${id}`, hidden: "" } });
      }
    }
    if (batch) {
      const back = workspace.createEl("button", {
        cls: "finance-input-back", text: tf($ => $.entry.backToList, { count }), attr: { type: "button", "data-focus": "back" },
      });
      back.onclick = () => {
        this.editing = false;
        this.render(row.entry.id);
      };
    }
    const editor = workspace.createDiv({ cls: batch ? "finance-input-editor" : "", attr: { id: editorId } });
    if (batch) {
      editor.createEl("h3", { cls: "finance-input-editor-title", text: tf($ => $.entry.position, { current: this.active + 1, total: count }),
        attr: { tabindex: "-1", "data-focus": "editor" } });
    }
    this.renderFields(editor.createDiv({ cls: "finance-input-fields" }), row);
    this.rows.forEach(draft => this.updateSummary(draft));
    if (this.issue && this.issue.index === undefined)
      body.createDiv({ text: this.issue.message, cls: "finance-input-error", attr: { role: "alert" } });
    const footer = this.contentEl.createDiv({ cls: "finance-input-footer" });
    const more = footer.createEl("button", { text: tf($ => $.entry.addAnother), attr: { type: "button", "data-focus": "add-row" } });
    more.onclick = () => this.addRow();
    if (batch) footer.createSpan({ cls: "finance-input-progress" });
    this.saveButton = footer.createEl("button", { cls: "mod-cta", attr: { type: "button", "data-focus": "save" } });
    this.saveButton.onclick = () => void this.save();
    this.updateSaveButton();
    if (this.saving || this.locked) this.contentEl.querySelectorAll("button, input, select").forEach((el) =>
      (el as HTMLButtonElement | HTMLInputElement | HTMLSelectElement).disabled = true,
    );
    body.scrollTop = scrollTop;
    const overview = workspace.querySelector<HTMLElement>(".finance-input-overview");
    if (overview?.offsetWidth) overview.scrollTop = this.listScrollTop;
    if (previousEditor?.id === editor.id) editor.scrollTop = previousEditor.scrollTop;
    if (focus) {
      const target = this.contentEl.querySelector<HTMLElement>(`[data-focus="${focus}"]`);
      const focusTarget = !preserveFocus && Platform.isMobile && target?.matches("input") && this.issue?.field !== focus
        ? editor.querySelector<HTMLElement>("[data-focus=editor]") ?? target
        : target;
      focusTarget?.focus({ preventScroll: true });
      if (scroll) {
        overview?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
        focusTarget?.scrollIntoView({ block: "nearest" });
      }
    }
  }

  private async finishReceipt(line?: number) {
    if (this.openingReceipt || this.state.kind !== "saved") return;
    if (line === undefined) {
      this.close();
      return;
    }
    this.openingReceipt = true;
    try {
      const source = await this.services.journal.sourceForReceipt(this.state.receipt, line);
      if (!this.displayed) return;
      if (source === undefined) {
        const state = await this.services.journal.recover();
        if (this.displayed) {
          this.setState(state);
          this.render();
        }
        return;
      }
      this.close();
      await this.services.openJournal(line, source);
    } catch (error) { new Notice(String(error)); }
    finally { this.openingReceipt = false; }
  }

  private renderReview(body: HTMLElement, state: Extract<InputState, {kind: "review"}>) {
    this.setTitle(tf($ => $.entry.verifySave));
    body.createEl("p", { text: state.legacy
      ? tf($ => $.entry.oldDraftWarning)
      : tf($ => $.entry.unknownSaveOutcome) });
    body.createEl("p", { text: tf($ => $.entry.reviewProposedLines) });
    body.createEl("h3", { text: tf($ => $.entry.proposedTransactions) });
    const proposed = state.proposed ?? state.rows.filter(row => row.touched).map(({ entry }) => {
      try { return this.services.engine.change(entry).text; }
      catch {
        return [entry.date, entry.narration || operationLabel(entry), entry.source, entry.target,
          entry.amount, entry.currency, entry.received, entry.receivedCurrency].filter(Boolean).join(" · ");
      }
    }).join("\n\n");
    body.createEl("pre", { text: proposed, cls: "finance-review-source" });
    body.createEl("h3", { text: tf($ => $.entry.currentJournalEnd) });
    body.createEl("pre", { text: state.source.split(/\r?\n/).slice(-24).join("\n") || tf($ => $.entry.journalIsEmpty), cls: "finance-review-source" });
    body.createEl("button", { text: tf($ => $.entry.openJournal) }).onclick = () => {
      this.close();
      void this.services.openJournal(1);
    };
    const footer = this.contentEl.createDiv({ cls: "finance-input-footer" });
    footer.createEl("button", { text: tf($ => $.entry.keepForEditing), cls: "mod-cta" }).onclick = () => void this.resolve(state, true);
    footer.createEl("button", { text: tf($ => $.entry.discardDraft) }).onclick = () => void this.resolve(state, false);
    footer.querySelectorAll("button").forEach(button => { button.disabled = this.saving; });
  }

  private async resolve(state: Extract<InputState, {kind: "review"}>, keep: boolean) {
    if (this.saving) return;
    this.saving = true;
    this.render();
    try {
      this.setState(await this.services.journal.resolve(state, keep));
    } catch (error) { new Notice(String(error)); }
    finally {
      this.saving = false;
      this.render();
    }
  }

  private setState(state: InputState) {
    this.state = state;
    this.rows = state.rows.length ? state.rows : [this.newRow()];
    this.active = 0;
    this.editing = false;
    this.listScrollTop = 0;
    this.openComments.clear();
    this.reconciliations.clear();
    this.draftWarning = undefined;
    this.reportRestoredDraft();
  }

  private summary(parent: HTMLElement, action: (() => void) | undefined, label: string) {
    const summary = action ? parent.createEl("button", {
      cls: "finance-input-row-summary finance-input-row-button finance-silent-label", type: "button",
    }) : parent.createDiv({ cls: "finance-input-row-summary" });
    summary.dataset.action = label;
    const heading = summary.createSpan({ cls: "finance-input-row-heading" });
    heading.createSpan({ cls: "finance-input-row-title" });
    heading.createSpan({ cls: "finance-input-row-context", attr: { hidden: "" } });
    summary.createSpan({ cls: "finance-input-row-sent", attr: { hidden: "" } });
    summary.createSpan({ cls: "finance-input-row-rate", attr: { hidden: "" } });
    summary.createSpan({ cls: "finance-input-row-amount" });
    if (action) summary.onclick = action;
    return summary;
  }

  private renderFields(area: HTMLElement, row: Row) {
    const entry = row.entry;
    const error = this.issue?.index === this.active ? this.issue : undefined;
    const fieldLabel = (container: HTMLElement, title: string) => {
      const label = container.createEl("label", { cls: "finance-input-field" });
      label.createSpan({ text: title });
      return label;
    };
    const setup = (field: keyof Entry, label: HTMLElement, control: HTMLElement) => {
      control.dataset.focus = field;
      if (error?.field === field) {
        control.setAttribute("aria-invalid", "true");
        control.setAttribute("aria-describedby",
          [control.getAttribute("aria-describedby"), "finance-input-error"].filter(Boolean).join(" "));
        label.createSpan({ text: error.message, cls: "finance-input-error finance-input-field-error",
          attr: { id: "finance-input-error", role: "alert" } });
      }
    };
    const input = (field: "amount" | "received" | "date" | "narration" | "currency" | "receivedCurrency",
      container: HTMLElement, title: string, attrs: Record<string, string> = {}, unit?: string) => {
      const label = fieldLabel(container, title);
      const slot = unit ? label.createSpan({ cls: "finance-input-number-unit" }) : label;
      const control = slot.createEl("input", { value: entry[field], attr: { type: "text", ...attrs } });
      if (unit) {
        const suffix = slot.createSpan({
          text: unit, cls: "finance-input-unit", attr: { id: `finance-input-unit-${field}` },
        });
        control.setAttribute("aria-describedby", suffix.id);
      }
      control.value = entry[field];
      setup(field, label, control);
      control.oninput = () => this.edit(row, () => { entry[field] = control.value; });
      return control;
    };
    const select = (field: "kind" | "currency" | "receivedCurrency",
      container: HTMLElement, title: string, options: [string, string][],
      update: (value: string) => void, placeholder?: string, selected: string = entry[field]) => {
      const label = fieldLabel(container, title);
      const control = label.createEl("select", { cls: "dropdown" });
      if (placeholder !== undefined) control.createEl("option", { text: placeholder, value: "" });
      if (selected && !options.some(([value]) => value === selected))
        control.createEl("option", { text: nameOf(selected) || selected, value: selected });
      for (const [value, text] of options) control.createEl("option", { text, value });
      control.value = selected;
      setup(field, label, control);
      control.onchange = () => {
        this.edit(row, () => update(control.value));
        this.render(field);
      };
    };
    const changeKind = (value: string) => {
      const previous = entry.kind;
      entry.kind = value === openingLabel ? "Сверка" : value as OperationKind;
      entry.reason = value === openingLabel ? "opening" : undefined;
      if (inflow(previous) !== inflow(entry.kind)) {
        if (inflow(entry.kind)) {
          entry.target = entry.source;
          entry.source = "";
        } else {
          entry.source = entry.target;
          entry.target = "";
        }
      } else if (inflow(entry.kind) && previous !== entry.kind) entry.source = "";
      else if ((previous === "Расход") !== (entry.kind === "Расход") ||
               (previous === "Сверка") !== (entry.kind === "Сверка")) entry.target = "";
      this.defaults(entry, true);
    };
    const kinds = this.services.engine.operationKinds.map((kind): [string, string] => [kind, tf($ => $.kinds[kindKeys[kind]])]);
    kinds.push([openingLabel, tf($ => $.reconciliation.opening)]);
    select("kind", area, tf($ => $.entry.transactionType), kinds, changeKind, undefined, operationValue(entry));

    const money = (container: HTMLElement, received = false) => {
      const { choices, unrestricted } = this.units(entry, received);
      const group = container.createDiv({ cls: "finance-input-money" });
      const title = received ? tf($ => $.entry.amountReceived) :
        isOpening(entry) ? tf($ => $.entry.openingBalanceAmount) : entry.kind === "Сверка" ? tf($ => $.entry.actualBalance) :
          entry.kind === "Обмен" ? tf($ => $.entry.amountSent) : entry.kind === "Перевод" ? tf($ => $.entry.transferAmount) : tf($ => $.entry.amount);
      input(received ? "received" : "amount", group, title, {
        inputmode: entry.kind === "Сверка" ? "text" : "decimal", placeholder: `0${decimalSeparator()}00`, autocomplete: "off",
      }, !unrestricted && choices.length === 1 ? choices[0] : undefined).addClass("finance-input-number");
      const key = received ? "receivedCurrency" : "currency";
      if (unrestricted) {
        group.addClass("has-currency-select");
        const listId = `finance-currency-${entry.id}-${key}`;
        input(key, group, tf($ => $.labels.currency), {
          list: listId, size: "8", placeholder: tf($ => $.entry.code), autocapitalize: "characters", autocomplete: "off", spellcheck: "false",
        });
        const list = group.createEl("datalist", { attr: { id: listId } });
        for (const unit of choices) list.createEl("option", { value: unit });
      } else if (choices.length > 1 || choices.length === 1 && entry[key] !== choices[0]) {
        group.addClass("has-currency-select");
        select(key, group, tf($ => $.labels.currency), choices.map(unit => [unit, unit]), value => {
          entry[key] = value;
          this.defaults(entry, false);
        }, tf($ => $.entry.select));
      }
    };

    let closePicker: (() => void) | undefined;
    const account = (container: HTMLElement, field: "source" | "target", title: string, category = false) => {
      const choices = this.accountsFor(entry, field);
      const selected = choices.find(account => account.account === entry[field]);
      const label = fieldLabel(container, title);
      const choose = label.createEl("button", { cls: "finance-choose", attr: { type: "button", "aria-expanded": "false" } });
      choose.createSpan({ text: selected ? selected.label || nameOf(selected.account) : entry[field] || (category ? tf($ => $.entry.selectCategory) : tf($ => $.entry.selectAccount)) });
      if (selected) {
        const parent = selected.account.split(":").slice(1, -1).join(" › ");
        const context = [...new Set([parent, selected.currencies.join(", "), selected.investment ? tf($ => $.directory.investments) : ""])]
          .filter(Boolean).join(" · ");
        if (context) choose.createSpan({ cls: "finance-muted", text: context });
      }
      setup(field, label, choose);
      choose.onclick = () => {
        const expanded = choose.getAttribute("aria-expanded") === "true";
        closePicker?.();
        if (expanded) return;
        const slot = document.createElement("div");
        slot.className = "finance-input-picker";
        label.after(slot);
        choose.setAttribute("aria-expanded", "true");
        const close = () => {
          slot.remove();
          choose.setAttribute("aria-expanded", "false");
          closePicker = undefined;
          choose.focus();
        };
        closePicker = close;
        renderAccountChoice(slot, choices, category ? tf($ => $.entry.findCategory) : tf($ => $.entry.findAccount), selected => {
          if (!this.accountsFor(entry, field).some(({ account }) => account === selected.account)) {
            new Notice(tf($ => $.entry.directoryRefreshed));
            this.render(field);
            return;
          }
          this.edit(row, () => {
            entry[field] = selected.account;
            this.defaults(entry, false);
          });
          this.render(field);
        }, close, entry[field]);
      };
    };

    switch (entry.kind) {
      case "Расход":
        account(area, "source", tf($ => $.entry.fromAccount));
        money(area);
        account(area, "target", tf($ => $.history.category), true);
        break;
      case "Доход":
        account(area, "target", tf($ => $.entry.toAccount));
        money(area);
        account(area, "source", tf($ => $.entry.incomeCategory), true);
        break;
      case "Возврат":
        account(area, "target", tf($ => $.entry.toAccount));
        money(area);
        account(area, "source", tf($ => $.entry.originalExpenseCategory), true);
        break;
      case "Сверка": {
        account(area, "source", tf($ => $.entry.accountToReconcile));
        money(area);
        const legacyReason = legacyReconciliationReason(entry);
        if (legacyReason) {
          const warning = area.createDiv({ cls: "finance-input-unit-hint" });
          const reason = tf($ => $.reconciliation[legacyReason]);
          warning.createSpan({ text: reason + ". " + legacyReconciliationMessage() });
          const convert = warning.createEl("button", {
            text: tf($ => $.entry.convertToReconciliation), attr: { type: "button", "data-focus": "convert-reconciliation" },
          });
          convert.onclick = () => {
            this.edit(row, () => { entry.reason = undefined; });
            this.render("date", true);
          };
        } else {
          const description = isOpening(entry) ? tf($ => $.entry.openingHint) :
            tf($ => $.entry.reconciliationHint);
          area.createDiv({ cls: "finance-input-unit-hint", text: description });
          area.createDiv({ cls: "finance-reconciliation-preview finance-exchange-preview", attr: { "aria-live": "polite" } });
        }
        break;
      }
      case "Перевод": {
        const accounts = area.createDiv({ cls: "finance-input-sides" });
        account(accounts, "source", tf($ => $.entry.fromAccount));
        account(accounts, "target", tf($ => $.entry.toAccount));
        if (this.needsExchange(entry)) {
          const hint = area.createDiv({ cls: "finance-input-unit-hint" });
          hint.createSpan({ text: tf($ => $.entry.noSharedCurrency) });
          const switcher = hint.createEl("button", {
            text: tf($ => $.entry.switchToExchange), attr: { type: "button", "data-focus": "use-exchange" },
          });
          switcher.onclick = () => {
            this.edit(row, () => changeKind("Обмен"));
            this.render(this.preferredFocus(), true);
          };
        }
        money(area);
        break;
      }
      case "Обмен": {
        const sides = area.createDiv({ cls: "finance-input-sides" });
        for (const received of [false, true]) {
          const side = sides.createEl("fieldset", { cls: "finance-input-side" });
          side.createEl("legend", { text: received ? tf($ => $.entry.youReceive) : tf($ => $.entry.youSend) });
          account(side, received ? "target" : "source", received ? tf($ => $.entry.toAccount) : tf($ => $.entry.fromAccount));
          money(side, received);
        }
        area.createDiv({ cls: "finance-exchange-preview" });
        break;
      }
    }

    const extra = area.createDiv({ cls: "finance-input-extra" });
    let renderedDate = entry.date;
    const dateLabel = isOpening(entry) ? tf($ => $.entry.bookkeepingStartDate) : entry.kind === "Сверка" ? tf($ => $.entry.statementDate) : tf($ => $.labels.date);
    const date = input("date", extra, dateLabel, { type: "date" });
    date.onchange = () => {
      const accountListChanged = (["source", "target"] as const).some((field) =>
        this.accountsFor({ ...entry, date: renderedDate }, field)
          .map(({ account }) => account).join() !== this.accountsFor(entry, field).map(({ account }) => account).join(),
      );
      renderedDate = entry.date;
      if (accountListChanged) {
        this.render("date");
      }
    };
    const commentId = `finance-input-comment-${entry.id}`;
    const reveal = extra.createEl("button", {
      cls: "finance-input-link",
      attr: { type: "button", "aria-controls": commentId, "data-focus": "comment" },
    });
    const commentField = extra.createDiv({ cls: "finance-input-comment", attr: { id: commentId } });
    const narration = input("narration", commentField, tf($ => $.entry.comment));
    const showComment = (expanded: boolean) => {
      reveal.setAttribute("aria-expanded", String(expanded));
      reveal.setText(expanded ? tf($ => $.entry.hideComment) : tf($ => $.entry.addComment));
      commentField.hidden = !expanded;
    };
    const override = this.openComments.get(entry.id);
    showComment(error?.field === "narration" || (override ?? Boolean(entry.narration)));
    reveal.onclick = () => {
      const expanded = Boolean(commentField.hidden);
      this.openComments.set(entry.id, expanded);
      showComment(expanded);
      if (expanded) narration.focus();
    };
    if (error && !error.field)
      area.createDiv({ text: error.message, cls: "finance-input-error finance-input-field-error", attr: { role: "alert" } });
    const actions = area.createDiv({ cls: "finance-input-row-actions" });
    if (row.touched) {
      actions.createEl("button", { text: tf($ => $.entry.duplicate), attr: { type: "button", "data-focus": "duplicate" } }).onclick = () => {
        this.rows.splice(this.active + 1, 0, { touched: true, entry: { ...entry, id: newId() } });
        this.active++;
        this.editing = true;
        this.issue = undefined;
        this.persist();
        this.render(this.preferredFocus(), true);
      };
    }
    actions.createEl("button", {
      text: this.rows.length === 1 ? tf($ => $.entry.clearDraft) : tf($ => $.entry.removeRow), attr: { type: "button", "data-focus": "remove-row" },
    }).onclick = () => {
      this.rows.splice(this.active, 1);
      this.openComments.delete(entry.id);
      if (!this.rows.length) this.rows.push(this.newRow());
      this.active = Math.min(this.active, this.rows.length - 1);
      this.issue = undefined;
      this.persist();
      this.render(this.preferredFocus(), true);
    };
  }

  private async save() {
    if (this.saving || this.locked || this.state.kind !== "draft") return;
    const rows = this.rows.filter(({ touched }) => touched);
    if (!rows.length) {
      this.active = 0;
      const focus = this.preferredFocus();
      const field = focus === "source" || focus === "target" || focus === "currency" || focus === "amount" ? focus : undefined;
      const message = field === "source" || field === "target" ? tf($ => $.entry.missingAccount) :
        field === "currency" ? tf($ => $.entry.missingCurrency) : tf($ => $.entry.incompleteTransaction);
      this.issue = { index: 0, field, message };
      this.render(focus, true);
      return;
    }
    this.saving = true;
    this.issue = undefined;
    this.render();
    let focus: string | undefined;
    try {
      const expected = new Map<string, string>();
      for (const [index, row] of rows.entries()) {
        const { entry } = row;
        const issue = this.catalogIssue(entry);
        if (issue) throw new this.services.engine.BatchError(index, issue.message, issue.field);
        if (entry.kind === "Сверка") {
          if (legacyReconciliationReason(entry)) throw new this.services.engine.BatchError(index, legacyReconciliationMessage());
          const preview = this.reconciliations.get(entry.id);
          if (!preview?.value || preview.key !== this.reconciliationKey(row))
            throw new this.services.engine.BatchError(index, preview?.error ?? tf($ => $.entry.checkBookBalance), "amount");
          if (!isOpening(entry) && preview.value.difference !== "0")
            throw new this.services.engine.BatchError(index, mismatchMessage(), "amount");
          expected.set(entry.id, preview.value.bookBalance);
        }
      }
      this.setState(await this.services.save(this.rows, expected));
    } catch (error) {
      if (error instanceof JournalOutcomeError) this.locked = true;
      if (!(error instanceof this.services.engine.BatchError)) {
        this.issue = { message: error instanceof Error ? error.message : String(error) };
        return;
      }

      this.active = this.rows.indexOf(rows[error.index]);
      const row = rows[error.index];
      let field = error.field;
      let message = error.message;
      const entry = row.entry;
      if (entry.kind === "Сверка" && field === "amount") this.reconciliations.delete(entry.id);
      if (field === "source" || field === "target") {
        if (!entry[field]) {
          const category = inflow(entry.kind) && field === "source" || entry.kind === "Расход" && field === "target";
          message = category ? tf($ => $.entry.missingCategory) : tf($ => $.entry.missingAccount);
        }
      } else if (field === "currency" || field === "receivedCurrency") {
        const received = field === "receivedCurrency";
        const { choices, unrestricted } = this.units(entry, received);
        if (this.needsExchange(entry)) {
          focus = "use-exchange";
          field = undefined;
          message = tf($ => $.entry.exchangeRequired);
        } else if (!unrestricted && choices.length === 0) {
          field = received || inflow(entry.kind) ? "target" : "source";
          message = tf($ => $.entry.invalidSelectedAccount);
        } else if (!entry[field]) {
          message = tf($ => $.entry.missingCurrency);
        }
      }
      this.editing = true;
      focus ??= field ?? (this.rows.length > 1 ? "editor" : this.preferredFocus());
      this.issue = { index: this.active, field, message };
    } finally {
      this.saving = false;
      this.render(focus, Boolean(focus));
    }
  }
}
