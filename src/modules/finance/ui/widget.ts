import { MarkdownRenderChild } from "obsidian";
import { availableOn, directoryRoots } from "../domain/book";
import { netCashFlow, type BookSnapshot, type CapitalEstimate, type PeriodCashFlow } from "../domain/book-snapshot";
import type { Finance, FinanceSurface, LoadedBook } from "../finance";
import { historyAmount, historyKinds } from "../domain/history";
import { collator, dateFormat, tf } from "../locale";
import { formatCashFlowValue, formatEstimate, formatUnits } from "../domain/market-prices";
import { localDate, type DateRange } from "../domain/report-period";
import { parseFinanceWidget, widgetRange, type WidgetOptions } from "../domain/widget-options";

const dateLabel = dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const accountOrder = collator({ numeric: true });

function message(parent: HTMLElement, text: string, role?: "alert" | "status") {
  return parent.createDiv({ cls: "finance-widget-note", text, attr: role ? { role } : undefined });
}

function detail(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function title(view: WidgetOptions["view"]) {
  switch (view) {
    case "overview": return tf($ => $.dashboard.overview);
    case "net-worth": return tf($ => $.dashboard.netWorthToday);
    case "expenses": return tf($ => $.labels.expenses);
    case "history": return tf($ => $.dashboard.history);
    case "accounts": return tf($ => $.directory.accounts.title);
    case "cash-flow": return tf($ => $.widget.cashFlow);
  }
}

function approximate(total: CapitalEstimate) {
  return Boolean(total.usedDailyRates || total.monthlyRates?.length);
}

function incomplete(total: CapitalEstimate) {
  return Boolean(total.missing.length || total.conflicts.length);
}

function amount(parent: HTMLElement, text: string, currency: string, tone?: string) {
  const value = parent.createDiv({ cls: tone ? `finance-widget-value ${tone}` : "finance-widget-value" });
  value.createSpan({ text });
  value.createSpan({ cls: "finance-widget-unit", text: currency });
}

function rateNotes(parent: HTMLElement, total: CapitalEstimate, currency: string) {
  if (!incomplete(total)) return;
  if (total.value !== undefined) message(parent, tf($ => $.labels.partial));
  if (total.missing.length) message(parent, tf($ => $.widget.missingRates, { currency, units: total.missing.join(", ") }));
  if (total.conflicts.length) message(parent, tf($ => $.widget.conflictNote, { prices: total.conflicts.join(", ") }));
}

function renderCapital(parent: HTMLElement, total: CapitalEstimate, currency: string, today: string, heading: boolean) {
  if (heading) parent.createEl("h4", { text: tf($ => $.dashboard.netWorthToday) });
  amount(parent, total.value === undefined ? "—" : "≈ " + formatEstimate(total.value, currency), currency);
  message(parent, tf($ => $.dashboard.valuationDate, { date: dateLabel.format(new Date(today)) }));
  rateNotes(parent, total, currency);
}

function renderFlow(parent: HTMLElement, flow: PeriodCashFlow, currency: string, expensesOnly: boolean) {
  const grid = parent.createDiv({ cls: "finance-widget-metrics" });
  const add = (label: string, total: CapitalEstimate, direction: "in" | "out") => {
    const metric = grid.createDiv();
    if (!expensesOnly) metric.createDiv({ text: label });
    const { text, tone } = formatCashFlowValue(total.value, currency, direction, approximate(total) || incomplete(total));
    amount(metric, text, currency, tone);
    rateNotes(metric, total, currency);
  };
  if (!expensesOnly) add(tf($ => $.labels.income), flow.income, "in");
  add(tf($ => $.labels.expenses), flow.expenses, "out");
  if (expensesOnly) return;
  const net = grid.createDiv();
  net.createDiv({ text: tf($ => $.widget.netFlow) });
  const value = netCashFlow(flow);
  const { text, tone } = formatCashFlowValue(value, currency, "in", approximate(flow.income) || approximate(flow.expenses));
  amount(net, text, currency, tone);
  if (value === undefined) message(net, tf($ => $.widget.netUnavailable));
}

function renderHistory(parent: HTMLElement, book: BookSnapshot, range: DateRange, limit: number) {
  const { entries, next } = book.history(range, undefined, limit);
  if (!entries.length) {
    message(parent, tf($ => $.dashboard.noRecentTransactions));
    return;
  }
  const list = parent.createEl("ul", { cls: "finance-widget-list" });
  for (const { narration, payee, summary, postings, date } of entries) {
    const row = list.createEl("li");
    const main = row.createDiv();
    const kind = tf($ => $.kinds[summary.kind]);
    const name = narration === "Операция" ? tf($ => $.history.transaction) :
      narration === historyKinds[summary.kind] ? kind : narration || payee || kind;
    main.createDiv({ text: name });
    const meta = main.createDiv({ cls: "finance-widget-note" });
    meta.createEl("time", { text: dateLabel.format(new Date(date)), attr: { datetime: date } });
    if (payee && payee !== name) meta.createSpan({ text: " · " + payee });
    const funded = postings.filter(posting => /^(Assets|Liabilities):/.test(posting.account));
    const amounts = funded.length ? funded : summary.kind === "other" ? summary.sides : [];
    const values = row.createDiv({ cls: "finance-widget-balances" });
    for (const { number, currency } of amounts) {
      if (number !== null && currency && /[1-9]/.test(number))
        values.createDiv({ text: historyAmount(number, currency) });
    }
  }
  if (next) message(parent, tf($ => $.widget.limited, { limit }));
}

function renderAccounts(parent: HTMLElement, book: BookSnapshot, today: string, limit: number) {
  const accounts = book.catalog().accounts
    .filter(item => directoryRoots.accounts.includes(item.account.split(":")[0]) && availableOn(item, today))
    .sort((a, b) => accountOrder.compare(a.label, b.label) || accountOrder.compare(a.account, b.account));
  if (!accounts.length) {
    message(parent, tf($ => $.widget.noActiveAccounts));
    return;
  }
  const balances = new Map(book.accountBalances(today).map(account => [account.account, account.amounts]));
  const list = parent.createEl("ul", { cls: "finance-widget-list" });
  for (const { account, label } of accounts.slice(0, limit)) {
    const row = list.createEl("li");
    row.createDiv({ text: label, attr: { title: account } });
    const values = row.createDiv({ cls: "finance-widget-balances" });
    const amounts = balances.get(account);
    if (!amounts?.length) message(values, tf($ => $.widget.noBalance));
    else for (const { number, currency } of amounts) values.createDiv({ text: `${formatUnits(number)} ${currency}` });
  }
  if (accounts.length > limit) message(parent, tf($ => $.widget.limited, { limit }));
}

export class FinanceWidget extends MarkdownRenderChild implements FinanceSurface {
  private root?: HTMLElement;
  private body?: HTMLElement;
  private unsubscribe?: () => void;
  private options?: WidgetOptions;
  private loaded?: LoadedBook;
  private today = "";
  private sequence = 0;

  constructor(containerEl: HTMLElement, private readonly finance: Finance, private readonly source: string) {
    super(containerEl);
  }

  onload() {
    this.today = localDate();
    let options: WidgetOptions;
    try {
      options = parseFinanceWidget(this.source);
    } catch (error) {
      this.root = message(this.containerEl, detail(error), "alert");
      return;
    }
    this.options = options;
    const root = this.root = this.containerEl.createEl("section", {
      cls: options.compact ? "finance-widget is-compact" : "finance-widget",
      attr: { "aria-label": `${tf($ => $.dashboard.title)}: ${title(options.view)}` },
    });
    root.createEl("h3", { text: title(options.view) });
    this.body = root.createDiv({ cls: "finance-widget-body" });
    const footer = root.createDiv({ cls: "finance-widget-footer" });
    const open = footer.createEl("button", { type: "button", text: tf($ => $.widget.openDashboard) });
    const notice = footer.createDiv();
    open.onclick = async () => {
      open.disabled = true;
      notice.empty();
      try {
        await this.finance.openDashboard();
      } catch (error) {
        if (this.root === root) message(notice, tf($ => $.widget.openFailed, { detail: detail(error) }), "alert");
      } finally {
        if (this.root === root) open.disabled = false;
      }
    };
    this.unsubscribe = this.finance.subscribe(this);
    void this.refresh();
  }

  onunload() {
    ++this.sequence;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.loaded = undefined;
    this.body = undefined;
    this.root?.remove();
    this.root = undefined;
    this.options = undefined;
  }

  async refresh() {
    const body = this.body;
    if (!body) return;
    const sequence = ++this.sequence;
    this.loaded = undefined;
    body.empty();
    message(body, tf($ => $.dashboard.loadingBook), "status");
    try {
      const loaded = await this.finance.snapshot();
      if (sequence !== this.sequence || !this.finance.isCurrent(loaded)) return;
      this.loaded = loaded;
      this.paint();
    } catch (error) {
      if (sequence !== this.sequence) return;
      body.empty();
      message(body, tf($ => $.dashboard.readBookFailed, { detail: detail(error) }), "alert");
      body.createEl("button", { type: "button", text: tf($ => $.actions.retry) }).onclick = () => void this.refresh();
    }
  }

  refreshDisplayPreferences() { this.paint(); }
  repaintRates() { this.paint(); }
  updateLocalDay(day: string) {
    if (this.today === day) return;
    this.today = day;
    this.paint();
  }

  private paint() {
    const { body, loaded, options, today } = this;
    if (!body || !loaded || !options || !this.finance.isCurrent(loaded)) return;
    const { book } = loaded;
    const { view, period, limit } = options;
    body.empty();
    try {
      if (book.errors.length) message(body, tf($ => $.widget.incompleteBook), "status");
      if (view === "accounts") {
        message(body, tf($ => $.widget.accountsToday, { date: dateLabel.format(new Date(today)) }));
        renderAccounts(body, book, today, limit);
        return;
      }
      const range = view === "net-worth" ? undefined : widgetRange(period, today);
      const currency = view === "history" ? undefined : this.finance.displayCurrency;
      if (currency !== undefined && (view === "overview" || view === "net-worth")) {
        renderCapital(body, book.capital(today, currency, this.finance.rates.cachedRates()), currency, today, view === "overview");
      }
      if (!range) return;
      if (view === "overview") body.createEl("h4", { text: tf($ => $.widget.cashFlow) });
      message(body, dateLabel.formatRange(new Date(range.from), new Date(range.through)));
      if (currency !== undefined) {
        const flow = book.periodCashFlow(range.from, range.through, currency, this.finance.rates.cachedRates());
        renderFlow(body, flow, currency, view === "expenses");
      }
      if (view === "overview") body.createEl("h4", { text: tf($ => $.dashboard.recentTransactions) });
      if (view === "overview" || view === "history") renderHistory(body, book, range, limit);
    } catch (error) {
      body.empty();
      message(body, tf($ => $.dashboard.loadSectionFailed, { detail: detail(error) }), "alert");
    }
  }
}
