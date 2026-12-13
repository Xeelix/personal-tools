import { operationBadge, renderBadge } from "./appearance";
import { appearanceOf } from "../domain/appearance";
import { MarkdownRenderChild, setIcon, setTooltip } from "obsidian";
import { availableOn, directoryRoots } from "../domain/book";
import { netCashFlow, type BookSnapshot, type CapitalEstimate, type PeriodCashFlow } from "../domain/book-snapshot";
import type { Finance, FinanceSurface, LoadedBook } from "../finance";
import { historyAmount, historyKinds } from "../domain/history";
import { collator, dateFormat, tf } from "../locale";
import { flowText, formatCashFlowValue, formatEstimate, formatUnits, usesRates } from "../domain/market-prices";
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

function incomplete(total: CapitalEstimate) {
  return Boolean(total.missing.length || total.conflicts.length);
}

function amount(parent: HTMLElement, text: string, currency: string) {
  const value = parent.createDiv({ cls: "finance-widget-value" });
  value.createSpan({ text });
  value.createSpan({ cls: "finance-widget-unit", text: currency });
}

function rateNotes(parent: HTMLElement, total: CapitalEstimate, currency: string) {
  if (!incomplete(total)) return;
  if (total.value !== undefined) message(parent, tf($ => $.labels.partial));
  if (total.missing.length) message(parent, tf($ => $.widget.missingRates, { currency, units: total.missing.join(", ") }));
  if (total.conflicts.length) message(parent, tf($ => $.widget.conflictNote, { prices: total.conflicts.join(", ") }));
}

function renderCapital(parent: HTMLElement, total: CapitalEstimate, currency: string, heading: boolean) {
  const hero = parent.createDiv({ cls: "finance-widget-hero" });
  if (heading) message(hero, tf($ => $.dashboard.netWorthToday));
  amount(hero, total.value === undefined ? "—" : "≈ " + formatEstimate(total.value, currency), currency);
  rateNotes(hero, total, currency);
}

function renderFlow(parent: HTMLElement, flow: PeriodCashFlow, currency: string, expensesOnly: boolean) {
  const grid = parent.createDiv({ cls: expensesOnly ? "finance-widget-hero" : "finance-widget-metrics" });
  const add = (label: string, total: CapitalEstimate, direction: "in" | "out") => {
    const metric = grid.createDiv();
    if (!expensesOnly) {
      const caption = metric.createDiv({ cls: "finance-widget-label" });
      setIcon(caption.createSpan({ cls: `is-${direction}`, attr: { "aria-hidden": "true" } }), direction === "in" ? "arrow-down-left" : "arrow-up-right");
      caption.createSpan({ text: label });
    }
    amount(metric, flowText(total, currency), currency);
    rateNotes(metric, total, currency);
  };
  if (!expensesOnly) add(tf($ => $.labels.income), flow.income, "in");
  add(tf($ => $.labels.expenses), flow.expenses, "out");
}

function renderNet(parent: HTMLElement, flow: PeriodCashFlow, currency: string) {
  const net = parent.createDiv({ cls: "finance-widget-net" });
  message(net, tf($ => $.widget.netFlow));
  const value = netCashFlow(flow);
  const { text } = formatCashFlowValue(value, currency, "in", usesRates(flow.income) || usesRates(flow.expenses));
  amount(net, text, currency);
  if (value === undefined) message(parent, tf($ => $.widget.netUnavailable));
}

function renderHistory(parent: HTMLElement, book: BookSnapshot, range: DateRange, limit: number) {
  const { entries, next } = book.history(range, undefined, limit);
  if (!entries.length) {
    message(parent, tf($ => $.dashboard.noRecentTransactions));
    return;
  }
  const list = parent.createEl("ul", { cls: "finance-widget-list" });
  const accounts = new Map(book.catalog().accounts.map(item => [item.account, item]));
  for (const { narration, payee, summary, postings, date } of entries) {
    const row = list.createEl("li");
    operationBadge(row, summary, accounts);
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
  const catalog = book.catalog().accounts;
  const appearances = new Map(catalog.map(item => [item.account, item]));
  const accounts = catalog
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
    renderBadge(row, appearanceOf(account, appearances));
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
  private readonly expanded = new Set<string>();

  private disclosure(parent: HTMLElement, key: string, label: string) {
    const section = parent.createEl("details");
    const summary = section.createEl("summary", { text: label });
    setIcon(summary.createSpan({ attr: { "aria-hidden": "true" } }), "chevron-down");
    section.open = this.expanded.has(key);
    section.ontoggle = () => {
      if (!section.isConnected) return;
      if (section.open) this.expanded.add(key);
      else this.expanded.delete(key);
    };
    return section;
  }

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
    const head = root.createDiv({ cls: "finance-widget-head" });
    const label = title(options.view);
    const action = tf($ => $.widget.openDashboard);
    const open = head.createEl("button", { cls: "finance-widget-open", text: label, attr: { type: "button", "aria-label": `${label}: ${action}` } });
    setIcon(open.createSpan({ attr: { "aria-hidden": "true" } }), "arrow-up-right");
    setTooltip(open, action);
    head.createEl("time");
    this.body = root.createDiv({ cls: "finance-widget-body" });
    const notice = root.createDiv();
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
      const range = view === "net-worth" || view === "accounts" ? undefined : widgetRange(period, today);
      const time = this.root?.querySelector("time");
      if (time) time.setText(range ? dateLabel.formatRange(new Date(range.from), new Date(range.through)) : dateLabel.format(new Date(today)));
      if (book.errors.length) message(body, tf($ => $.widget.incompleteBook), "status");
      if (view === "accounts") {
        renderAccounts(body, book, today, limit);
        return;
      }
      const currency = view === "history" ? undefined : this.finance.displayCurrency;
      if (currency !== undefined && (view === "overview" || view === "net-worth")) {
        renderCapital(body, book.capital(today, currency, this.finance.rates.cachedRates()), currency, view === "overview");
      }
      if (!range) return;
      if (currency !== undefined) {
        const flow = book.periodCashFlow(range.from, range.through, currency, this.finance.rates.cachedRates());
        renderFlow(body, flow, currency, view === "expenses");
        if (view !== "expenses") renderNet(this.disclosure(body, "net", tf($ => $.widget.periodTotal)), flow, currency);
      }
      if (view === "overview" || view === "history") {
        const list = view === "overview" ? this.disclosure(body, "recent", tf($ => $.dashboard.recentTransactions)) : body;
        renderHistory(list, book, range, limit);
      }
    } catch (error) {
      body.empty();
      message(body, tf($ => $.dashboard.loadSectionFailed, { detail: detail(error) }), "alert");
    }
  }
}
