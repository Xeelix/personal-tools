import { operationBadge } from "./appearance";
import { dateFormat, reconciliationLabel, tf } from "../locale";
import { Notice, setIcon } from "obsidian";
import { renderAccountChoice } from "./account-choice";
import { availableOn } from "../domain/book";
import type { AccountInfo, BookSnapshot, CashFlowEstimate, HistoryCursor, HistoryFeedEntry, HistoryFilter } from "../domain/book-snapshot";
import { historyAmount, historyKinds } from "../domain/history";
import type { Finance } from "../finance";
import type { LoadedBook } from "../finance";
import { formatCashFlowValue, formatEstimate } from "../domain/market-prices";
import type { Rates } from "../domain/rates";
import { periodStart, quickReportRange, type QuickPeriod } from "../domain/report-period";

const pageSize = 50;
const filterKeys = ["account", "category", "kind"] as const;
const displayDate = dateFormat({
  day: "numeric", month: "long", timeZone: "UTC",
});
const displayWeekday = dateFormat({ weekday: "long", timeZone: "UTC" });
const toolbarDate = dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const summaryDate = dateFormat({ dateStyle: "long", timeZone: "UTC" });
type FilterKey = "period" | typeof filterKeys[number];
type FilterPanel = FilterKey | "filters";
export type HistoryTarget = { loaded: LoadedBook; id: number };
let journalId = 0;
const focusSelectors = [
  ".finance-history-search", ...["period", "filters", ...filterKeys].map(key => '[data-history-filter="' + key + '"]'),
  ".finance-history-fields label:first-child input", ".finance-history-fields label:nth-child(2) input",
  ".finance-history-panel .finance-picker-bar input", ".finance-history-sort", ".finance-history-summary-toggle",
];

function dateRange(from?: string, through?: string) {
  if (from && through) return from === through ? from : from + " — " + through;
  if (from) return tf($ => $.history.from, { date: from });
  if (through) return tf($ => $.history.through, { date: through });
  return "";
}

function icon(parent: HTMLElement, name: string) {
  setIcon(parent.createSpan({ cls: "finance-history-icon", attr: { "aria-hidden": "true" } }), name);
}

function action(parent: HTMLElement, label: string, iconName?: string, ariaLabel = label) {
  const button = parent.createEl("button", { type: "button", cls: "finance-control finance-history-action finance-silent-label",
    attr: ariaLabel !== label ? { "aria-label": ariaLabel } : undefined });
  button.createSpan({ text: label });
  if (iconName) icon(button, iconName);
  return button;
}

export class JournalView {
  private filter: HistoryFilter = {};
  private showSummary = false;
  private searchText = "";
  private panel?: FilterPanel;
  private cursors: (HistoryCursor | undefined)[] = [undefined];
  private expanded?: number;
  private target?: HistoryTarget;
  private version?: LoadedBook;
  private section?: HTMLElement;
  private sync?: () => void;
  private searchTimer?: number;


  release() {
    window.clearTimeout(this.searchTimer);
    this.section = undefined;
    this.version = undefined;
    this.sync = undefined;
    this.target = undefined;
  }

  private select(filter: HistoryFilter, target?: HistoryTarget) {
    this.searchText = "";
    this.panel = undefined;
    this.showSummary = !!(filter.from || filter.through);
    this.apply({ ...filter, order: this.filter.order }, target);
  }

  selectAccount(account: string) {
    this.select({ account });
  }

  selectPeriod(from: string, through: string, target?: HistoryTarget) {
    this.select({ from, through }, target);
  }

  selectCategory(category: string, from?: string, through?: string) {
    this.select({ category, from, through });
  }

  private apply(filter: HistoryFilter, target?: HistoryTarget) {
    window.clearTimeout(this.searchTimer);
    this.filter = filter;
    this.cursors = [undefined];
    this.expanded = undefined;
    this.target = target;
    this.sync?.();
  }

  render(root: HTMLElement, loaded: LoadedBook, plugin: Finance, today: string) {
    window.clearTimeout(this.searchTimer);
    const previous = this.section?.parentElement === root ? this.section : undefined;
    const active = root.ownerDocument.activeElement;
    const rowId = active?.closest<HTMLElement>(".finance-history-entry")?.dataset.historyId;
    const focus = active && previous?.contains(active)
      ? focusSelectors.find(selector => active.matches(selector))
        ?? (rowId ? '[data-history-id="' + rowId + '"] .finance-history-entry-toggle' : undefined)
      : undefined;
    const selection = focus === ".finance-history-search" && active instanceof HTMLInputElement
      ? { start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection } : undefined;
    const previousDates = Array.from(previous?.querySelectorAll<HTMLInputElement>(".finance-history-fields input[type=date]") ?? [],
      field => field.value);
    const pickerSearch = previous?.querySelector<HTMLInputElement>(".finance-history-panel .finance-picker-bar input")?.value;
    previous?.remove();
    if (this.version !== loaded) {
      this.cursors = [undefined];
      this.expanded = undefined;
    }
    if (this.target?.loaded !== loaded) this.target = undefined;
    this.version = loaded;
    this.section = root.createEl("section", { cls: "finance-section finance-journal finance-silent-label", attr: { "aria-label": tf($ => $.history.transactionHistory) } });
    const section = this.section;
    for (const [kind, color] of Object.entries(loaded.book.historyColors())) {
      section.style.setProperty("--finance-history-" + kind + "-light", color.light);
      section.style.setProperty("--finance-history-" + kind + "-dark", color.dark);
    }
    const accounts = loaded.book.catalog().accounts;
    const accountByName = new Map(accounts.map(item => [item.account, item]));
    const labels = historyLabels(accountByName);
    const form = section.createEl("form", { cls: "finance-history-toolbar" });
    const searchBox = form.createDiv({ cls: "finance-history-search-box" });
    icon(searchBox, "search");
    const search = searchBox.createEl("input", {
      type: "search", cls: "finance-history-search finance-silent-label", placeholder: tf($ => $.history.searchTransactions),
      attr: { "aria-label": tf($ => $.history.searchHint) },
    });
    const controls = form.createDiv({ cls: "finance-history-controls" });
    const panelId = "finance-history-panel-" + ++journalId;
    const filterButtons = new Map<FilterPanel, HTMLButtonElement>();
    const panel = section.createDiv({ cls: "finance-popup finance-history-panel", attr: { id: panelId } });
    const selected = section.createDiv({ cls: "finance-history-selection" });
    const summary = section.createDiv({ cls: "finance-history-summary", attr: { id: panelId + "-summary", "aria-live": "polite" } });
    const summaryActions = section.createDiv({ cls: "finance-history-summary-actions" });
    const resultStatus = section.createDiv({ cls: "finance-history-status", attr: { role: "status", "aria-live": "polite" } });
    const results = section.createDiv({ cls: "finance-history-results" });
    const paintPanel = (focusPanel = false, restore = false) => {
      panel.empty();
      panel.hidden = !this.panel;
      const key = this.panel;
      const group = key === "period" ? "period" : "filters";
      for (const [name, button] of filterButtons) button.setAttribute("aria-expanded", String(!!key && name === group));
      if (!key) return;
      const close = () => {
        this.panel = undefined;
        paintPanel();
        filterButtons.get(group)?.focus({ preventScroll: true });
      };
      const back = () => {
        this.panel = "filters";
        paintPanel();
        panel.querySelector<HTMLButtonElement>(`[data-history-filter="${key}"]`)?.focus({ preventScroll: true });
      };
      panel.onkeydown = event => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (key === "period" || key === "filters") close(); else back();
      };
      const commit = (filter: HistoryFilter, showPeriodSummary = true) => {
        this.panel = undefined;
        if (key === "period") this.showSummary = showPeriodSummary;
        this.apply({ ...filter, search: this.searchText.trim() || undefined });
        filterButtons.get(group)?.focus({ preventScroll: true });
      };
      if (key === "period") {
        renderPeriod(panel, this.filter, today, commit, close, restore ? previousDates : []);
        if (focusPanel) panel.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
      } else if (key === "filters") {
        panel.createEl("h3", { text: tf($ => $.history.transactionFilters) });
        const choices = panel.createDiv({ cls: "finance-history-controls" });
        for (const name of filterKeys) {
          const value = this.filter[name];
          const label = value && (name === "kind" ? tf($ => $.kinds[this.filter.kind!]) : accountByName.get(value)?.label ?? value);
          const button = action(choices, label ? tf($ => $.history.filters.withValue, { filter: tf($ => $.history.filters[name]), value: label }) : tf($ => $.history.filters[name]), "chevron-right");
          button.dataset.historyFilter = name;
          button.onclick = () => { this.panel = name; paintPanel(true); };
        }
        action(choices, tf($ => $.actions.close)).onclick = close;
        if (focusPanel) choices.querySelector("button")?.focus({ preventScroll: true });
      } else if (key === "kind") {
        const options = panel.createDiv({ cls: "finance-history-controls" });
        for (const name of ["" as const, ...Object.keys(historyKinds) as (keyof typeof historyKinds)[]]) {
          const button = options.createEl("button", { text: name ? tf($ => $.kinds[name]) : tf($ => $.history.allTransactions), type: "button", cls: "finance-control",
            attr: { "data-history-kind": name, "aria-pressed": String((this.filter.kind ?? "") === name) } });
          button.onclick = () => commit({ ...this.filter, kind: name || undefined });
        }
        action(options, tf($ => $.history.backToFilters)).onclick = back;
        if (focusPanel) options.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
      } else {
        const options = accounts.filter(item => (key === "account" ? /^(Assets|Liabilities|Equity):/ : /^(Expenses|Income):/).test(item.account));
        renderAccountChoices(panel, key, options, this.filter[key],
          value => commit({ ...this.filter, [key]: value }), back, focusPanel);
        const field = panel.querySelector<HTMLInputElement>(".finance-picker-bar input");
        if (restore && field && pickerSearch) {
          field.value = pickerSearch;
          field.dispatchEvent(new Event("input"));
        }
      }
    };

    for (const key of ["period", "filters"] as const) {
      const title = key === "period" ? tf($ => $.history.allDates) : tf($ => $.history.filters.title);
      const button = action(controls, title, "chevron-down");
      button.setAttribute("aria-controls", panelId);
      button.dataset.historyFilter = key;
      filterButtons.set(key, button);
      button.onclick = () => {
        const alreadyOpen = key === "period" ? this.panel === key : !!this.panel && this.panel !== "period";
        this.panel = alreadyOpen ? undefined : key;
        paintPanel(Boolean(this.panel));
      };
      button.onkeydown = event => {
        if (event.key !== "Escape" || event.isComposing || button.getAttribute("aria-expanded") !== "true") return;
        event.preventDefault();
        event.stopPropagation();
        this.panel = undefined;
        paintPanel();
      };
    }
    const sort = action(controls, tf($ => $.labels.date));
    sort.addClass("finance-history-sort");
    sort.onclick = () => this.apply({ ...this.filter, search: this.searchText.trim() || undefined,
      order: this.filter.order === "oldest" ? "newest" : "oldest" });

    const summaryButton = action(summaryActions, tf($ => $.history.showPeriodTotals));
    summaryButton.addClass("finance-history-summary-toggle");
    summaryButton.setAttribute("aria-controls", summary.id);
    summaryButton.onclick = () => {
      if (this.showSummary || this.filter.from || this.filter.through) {
        this.showSummary = !this.showSummary;
        this.panel = undefined;
        this.sync?.();
      } else {
        this.panel = "period";
        paintPanel(true);
      }
    };

    const syncSearch = () => {
      this.searchText = search.value;
      const value = this.searchText.trim() || undefined;
      if (value !== this.filter.search) this.apply({ ...this.filter, search: value });
    };
    const queueSearch = () => {
      this.searchText = search.value;
      window.clearTimeout(this.searchTimer);
      if (!this.searchText.trim()) syncSearch();
      else this.searchTimer = window.setTimeout(syncSearch, 180);
    };
    search.oninput = event => { if (!(event as InputEvent).isComposing) queueSearch(); };
    let composing = false;
    search.addEventListener("compositionstart", () => {
      composing = true;
      window.clearTimeout(this.searchTimer);
    });
    search.addEventListener("compositionend", () => {
      composing = false;
      queueSearch();
    });
    form.onsubmit = event => {
      event.preventDefault();
      if (composing) return;
      window.clearTimeout(this.searchTimer);
      syncSearch();
    };

    const paint = () => {
      if (!section.isConnected || !plugin.isCurrent(loaded)) return;
      results.empty();
      selected.empty();
      resultStatus.empty();
      const { account, category, from, through, kind, order = "newest" } = this.filter;
      const remove = (key: FilterKey, value: string, patch: HistoryFilter, path?: string) => {
        const button = selected.createEl("button", { cls: "finance-control finance-history-chip finance-silent-label", type: "button",
          attr: { "aria-label": tf($ => $.history.removeFilter, { filter: tf($ => $.history.filters[key]), value }), "data-value": path ?? value } });
        button.createSpan({ text: tf($ => $.history.filters.withValue, { filter: tf($ => $.history.filters[key]), value }) });
        icon(button, "x");
        button.onclick = () => {
          if (key === "period") this.showSummary = false;
          this.apply({ ...this.filter, ...patch, search: this.searchText.trim() || undefined });
          paintPanel();
          filterButtons.get(key === "period" ? "period" : "filters")?.focus({ preventScroll: true });
        };
      };
      if (from || through) remove("period", dateRange(from, through), { from: undefined, through: undefined });
      if (account) remove("account", accountByName.get(account)?.label ?? account, { account: undefined }, account);
      if (category) remove("category", accountByName.get(category)?.label ?? category, { category: undefined }, category);
      if (kind) remove("kind", tf($ => $.kinds[kind]), { kind: undefined }, kind);
      const selectedAccount = account ? accountByName.get(account) : undefined;
      if (selectedAccount && availableOn(selectedAccount, today) && /^(Assets|Liabilities):/.test(selectedAccount.account)) {
        action(selected, tf($ => $.commands.addTransaction), "plus", tf($ => $.history.addForAccount, { account: selectedAccount.label })).onclick =
          () => void plugin.openInput(selectedAccount.account);
      }
      for (const name of [account, category]) {
        const info = name ? accountByName.get(name) : undefined;
        if (info?.declaration) {
          const { path, line } = info.declaration;
          const declaration = action(selected, tf($ => $.history.declaration, { name: info.label }), "file-code",
            tf($ => $.history.openDeclaration, { account: info.account }));
          declaration.onclick = () => void plugin.openSnapshotSource(loaded, path, line);
        }
      }
      const period = filterButtons.get("period")!;
      const fullRange = dateRange(from, through);
      const shortDate = (day?: string) => day ? toolbarDate.format(new Date(day)) : undefined;
      const caption = from && through ? toolbarDate.formatRange(new Date(from), new Date(through))
        : dateRange(shortDate(from), shortDate(through));
      period.firstElementChild?.setText(caption || tf($ => $.history.allDates));
      period.setAttribute("aria-label", tf($ => $.history.periodWithRange, { range: fullRange || tf($ => $.history.allDates) }));
      const filterCount = filterKeys.filter(key => this.filter[key]).length;
      filterButtons.get("filters")!.firstElementChild?.setText(filterCount ? tf($ => $.history.filters.active, { count: filterCount }) : tf($ => $.history.filters.title));
      sort.firstElementChild?.setText(order === "oldest" ? tf($ => $.history.oldestFirst) : tf($ => $.history.newestFirst));
      sort.setAttribute("aria-label", order === "oldest" ? tf($ => $.history.sortNewestFirst) : tf($ => $.history.sortOldestFirst));
      const valuation = { book: loaded.book, currency: plugin.displayCurrency, rates: plugin.rates.cachedRates() };
      summary.hidden = !this.showSummary;
      summaryButton.setAttribute("aria-expanded", String(this.showSummary));
      summaryButton.firstElementChild?.setText(this.showSummary ? tf($ => $.history.hideTotals) : fullRange ? tf($ => $.history.showTotals) : tf($ => $.history.showPeriodTotals));
      if (this.showSummary) renderCashFlow(summary, this.filter, valuation);
      else summary.empty();
      try {
        let page = loaded.book.history(this.filter, this.cursors.at(-1), pageSize);
        if (this.target && this.cursors.length === 1) {
          const first = page;
          const cursors = [...this.cursors];
          const id = this.target.id;
          while (!page.entries.some(item => item.id === id) && page.next) {
            cursors.push(page.next);
            page = loaded.book.history(this.filter, page.next, pageSize);
          }
          if (page.entries.some(item => item.id === id)) this.cursors = cursors;
          else {
            page = first;
            this.target = undefined;
          }
        }
        if (!page.entries.length) {
          const text = from || through || account || category || kind || this.filter.search
            ? tf($ => $.history.noMatchingTransactions) : tf($ => $.history.noTransactionsYet);
          results.createEl("p", { text, cls: "finance-history-empty" });
          resultStatus.setText(text);
        } else {
          resultStatus.setText(tf($ => $.history.pageStatus, { page: this.cursors.length, count: page.entries.length }));
        }

        let day: HTMLElement | undefined;
        let previousDate: string | undefined;
        let opened: (() => void) | undefined;
        let targeted: HTMLButtonElement | undefined;
        for (const item of page.entries) {
          if (!day || item.date !== previousDate) {
            day = renderDay(results, item.date, today, panelId);
            previousDate = item.date;
          }
          const entry = renderEntry(day, item, labels, panelId, valuation, () => {
            if (plugin.isCurrent(loaded)) void plugin.openSnapshotSource(loaded, item.path, item.line);
            else new Notice(tf($ => $.history.staleEntry));
          });
          const close = () => entry.setOpen(false);
          if (this.target?.id === item.id) {
            targeted = entry.toggle;
            targeted.addClass("is-targeted");
            targeted.setAttribute("aria-current", "true");
          }
          if (this.expanded === item.id) {
            entry.setOpen(true);
            opened = close;
          }
          entry.toggle.onclick = () => {
            if (targeted) {
              targeted.removeClass("is-targeted");
              targeted.removeAttribute("aria-current");
              targeted = undefined;
              this.target = undefined;
            }
            if (opened === close) {
              close();
              opened = undefined;
              this.expanded = undefined;
              return;
            }
            const top = opened ? entry.toggle.getBoundingClientRect().top : undefined;
            opened?.();
            entry.setOpen(true);
            opened = close;
            this.expanded = item.id;
            if (top !== undefined) {
              for (let host = section.parentElement; host; host = host.parentElement) {
                if (!/^(auto|scroll|overlay)$/.test(getComputedStyle(host).overflowY) || host.scrollHeight <= host.clientHeight) continue;
                host.scrollTop += entry.toggle.getBoundingClientRect().top - top;
                break;
              }
            }
          };
        }
        const back = this.cursors.length > 1;
        if (back || page.next) {
          const nav = results.createDiv({ cls: "finance-history-pages" });
          const changePage = () => {
            this.expanded = undefined;
            this.target = undefined;
            paint();
            section.scrollIntoView({ block: "start" });
            results.querySelector<HTMLButtonElement>(".finance-history-entry-toggle")?.focus({ preventScroll: true });
          };
          if (back) nav.createEl("button", { text: tf($ => $.actions.back), type: "button", cls: "finance-control" }).onclick = () => {
            this.cursors.pop();
            changePage();
          };
          nav.createSpan({ text: tf($ => $.history.page, { page: this.cursors.length }), cls: "finance-muted" });
          const next = page.next;
          if (next) nav.createEl("button", { text: tf($ => $.history.nextPage, { count: pageSize }), type: "button", cls: "finance-control" }).onclick = () => {
            this.cursors.push(next);
            changePage();
          };
        }
      } catch (error) {
        results.createEl("p", { text: tf($ => $.history.readFailed, { detail: String(error) }), attr: { role: "alert" } });
      }
    };

    this.sync = () => {
      if (!composing && search.value !== this.searchText) search.value = this.searchText;
      paint();
      if (!this.panel) paintPanel();
    };
    const pendingSearch = this.searchText.trim() || undefined;
    if (this.panel) paintPanel(false, true);
    if (pendingSearch !== this.filter.search) this.apply({ ...this.filter, search: pendingSearch });
    else this.sync();
    if (focus) {
      const field = section.querySelector<HTMLInputElement>(focus);
      field?.focus({ preventScroll: true });
      if (selection?.start != null && selection.end != null)
        field?.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
    }
  }
}

function renderCashFlow(summary: HTMLElement, filter: HistoryFilter,
  { book, currency, rates }: { book: BookSnapshot; currency: string; rates: Rates }) {
  summary.empty();
  const context = summary.createDiv({ cls: "finance-history-summary-context" });
  context.createEl("h3", { text: tf($ => $.history.selectionTotals) });
  const date = (value?: string) => value ? summaryDate.format(new Date(value)) : undefined;
  context.createDiv({ text: dateRange(date(filter.from), date(filter.through)) || tf($ => $.history.allTime) });
  context.createDiv({ text: tf($ => $.history.totalsScope) });
  let flow;
  try {
    flow = book.historyCashFlow(filter, currency, rates);
  } catch {
    context.createDiv({ text: tf($ => $.history.totalsFailed) });
    return;
  }
  const metric = (label: string, total: CashFlowEstimate, kind: "expenses" | "income") => {
    const box = summary.createDiv({ cls: "finance-history-summary-metric", attr: { "data-total": kind } });
    box.createDiv({ text: label });
    const incomplete = total.missing.length > 0 || total.conflicts.length > 0;
    const approximate = incomplete || total.usedDailyRates || total.monthlyRates?.length;
    const { text, tone } = formatCashFlowValue(total.value, currency, kind === "expenses" ? "out" : "in", Boolean(approximate));
    const amount = box.createEl("strong", { cls: ["finance-history-summary-value", ...(tone ? [tone] : [])], text: text + " " });
    amount.createSpan({ cls: "finance-unit", text: currency });
    if (total.value !== undefined && incomplete) box.createDiv({ text: tf($ => $.labels.partial) });
    for (const unit of total.missing) box.createDiv({ text: tf($ => $.rates.missingPair, { from: unit, to: currency }) });
    if (total.conflicts.length) box.createDiv({ text: tf($ => $.rates.bookPriceConflicts, { prices: total.conflicts.join(", ") }) });
  };
  metric(tf($ => $.labels.expenses), flow.expenses, "expenses");
  metric(tf($ => $.labels.income), flow.income, "income");
}

function renderPeriod(panel: HTMLElement, filter: HistoryFilter, today: string, commit: (filter: HistoryFilter, showPeriodSummary?: boolean) => void, close: () => void, draft: string[]) {
  const form = panel.createEl("form", { cls: "finance-history-fields" });
  const field = (text: string, value?: string) => {
    const label = form.createEl("label", { text });
    const input = label.createEl("input", { type: "date" });
    input.value = value ?? "";
    return input;
  };
  const from = field(tf($ => $.history.fromDate), draft[0] ?? filter.from);
  const through = field(tf($ => $.history.throughDateInclusive), draft[1] ?? filter.through);
  const sync = () => {
    through.min = from.value;
    from.max = through.value;
  };
  form.oninput = sync;
  sync();
  form.createEl("button", { text: tf($ => $.actions.apply), type: "submit", cls: "finance-control finance-control-apply" });
  action(form, tf($ => $.actions.cancel)).onclick = close;
  form.onsubmit = event => {
    event.preventDefault();
    commit({ ...filter, from: from.value || undefined, through: through.value || undefined }, Boolean(from.value || through.value));
  };
  const presets = panel.createDiv({ cls: "finance-history-controls" });
  const quick: [QuickPeriod, string][] = [["today", tf($ => $.history.today)], ["yesterday", tf($ => $.history.yesterday)],
    ["twoDays", tf($ => $.history.last2Days)], ["sevenDays", tf($ => $.history.last7Days)]];
  for (const [key, text] of quick)
    presets.createEl("button", { text, type: "button", cls: "finance-control" }).onclick = () =>
      commit({ ...filter, ...quickReportRange(today, key) });
  presets.createEl("button", { text: tf($ => $.history.thisWeek), type: "button", cls: "finance-control" }).onclick = () =>
    commit({ ...filter, from: periodStart(today, "week"), through: today });
  presets.createEl("button", { text: tf($ => $.history.thisMonth), type: "button", cls: "finance-control" }).onclick = () =>
    commit({ ...filter, from: periodStart(today, "month"), through: today });
  presets.createEl("button", { text: tf($ => $.history.allTime), type: "button", cls: "finance-control" }).onclick = () =>
    commit({ ...filter, from: undefined, through: undefined });
}

function renderAccountChoices(panel: HTMLElement, key: "account" | "category", accounts: AccountInfo[], current: string | undefined,
  commit: (name?: string) => void, close: () => void, focus: boolean) {
  const title = key === "account" ? tf($ => $.history.searchAccounts) : tf($ => $.history.searchCategories);
  renderAccountChoice(panel, accounts, title, item => commit(item.account), close, current, focus);
  if (current) panel.createEl("button", { cls: "finance-control", type: "button",
    text: key === "account" ? tf($ => $.history.allAccounts) : tf($ => $.history.allCategories) }).onclick = () => commit();
}

function renderDay(results: HTMLElement, date: string, today: string, prefix: string) {
  const titleId = prefix + "-day-" + date;
  const day = results.createEl("section", { cls: "finance-history-day", attr: { "aria-labelledby": titleId } });
  const title = day.createEl("h3", { cls: "finance-history-date", attr: { id: titleId } });
  const moment = new Date(date + "T00:00:00Z");
  const year = date.slice(0, 4);
  title.createEl("time", { text: displayDate.format(moment) + (year === today.slice(0, 4) ? "" : " " + year),
    attr: { datetime: date } });
  title.createSpan({ text: displayWeekday.format(moment) });
  return day;
}

function historyLabels(accounts: Map<string, AccountInfo>) {
  const name = (account: string) => accounts.get(account)?.label ?? account.split(":").at(-1) ?? account;
  const names = new Map<string, number>();
  for (const account of accounts.keys()) {
    const label = name(account);
    names.set(label, (names.get(label) ?? 0) + 1);
  }
  const path = (account: string) => {
    const parts = account.split(":");
    return parts.slice(1).map((part, index) => {
      const key = parts.slice(0, index + 2).join(":");
      return accounts.get(key)?.label ?? part;
    });
  };
  const displayPaths = new Map<string, number>();
  for (const key of accounts.keys()) {
    const display = path(key).join(" › ");
    displayPaths.set(display, (displayPaths.get(display) ?? 0) + 1);
  }
  const category = (account: string) => path(account).join(" › ") || account;
  const account = (key: string, currency?: string) => {
    const parts = path(key);
    const full = parts.join(" › ");
    const label = name(key);
    const duplicate = (names.get(label) ?? 0) > 1;
    let context = label;
    if ((displayPaths.get(full) ?? 0) > 1) context = key;
    else if (currency && !duplicate && label === currency && parts.length > 1) context = parts.slice(0, -1).join(" › ");
    else if (duplicate || label === key.split(":").at(-1)) context = full || key;
    return currency ? context + " (" + currency + ")" : context;
  };
  return { account, category, name, accounts };
}

function approximateAmount(number: string, currency: string) {
  return "≈ " + formatEstimate(number, currency) + "\u00a0" + currency;
}

function renderEntry(day: HTMLElement, item: HistoryFeedEntry, labels: ReturnType<typeof historyLabels>, prefix: string,
  { book, currency, rates }: { book: BookSnapshot; currency: string; rates: Rates },
  openSource: () => void) {
  const summary = item.summary;
  const detailId = prefix + "-entry-" + item.id;
  const row = day.createDiv({ cls: "finance-history-entry", attr: { "data-kind": summary.kind, "data-history-id": String(item.id) } });
  const toggle = row.createEl("button", { type: "button", cls: "finance-quiet finance-history-entry-toggle finance-silent-label",
    attr: { "aria-controls": detailId, "aria-expanded": "false" } });
  operationBadge(toggle, summary, labels.accounts);
  const generic = item.narration === "Операция" || item.narration === historyKinds[summary.kind];
  const title = generic
    ? item.payee || (summary.kind === "expense" && summary.categories.length === 1
      ? labels.name(summary.categories[0].account) : item.narration === "Операция"
        ? tf($ => $.history.transaction) : tf($ => $.kinds[summary.kind]))
    : item.narration;
  toggle.createSpan({ text: title, cls: "finance-history-title" });
  const amounts = toggle.createSpan({ cls: "finance-history-amount" });
  const context = toggle.createSpan({ cls: "finance-history-context" });
  icon(toggle, "chevron-down");
  const detail = row.createDiv({ cls: "finance-history-detail", attr: { id: detailId } });
  detail.hidden = true;

  const facts: [string, string][] = [];
  const amountLine = (number: string, currency: string, style?: "is-received" | "is-paid" | "unsigned") => {
    amounts.createSpan({ cls: ["finance-history-amount-line", ...(style ? [style] : [])],
      text: historyAmount(number, currency, style === "is-received" ? "positive" : style === "unsigned" ? "unsigned" : undefined) });
  };
  const describe = (...parts: string[]) => {
    if (summary.kind !== "expense" || !parts.length) context.createSpan({ text: tf($ => $.kinds[summary.kind]), cls: "finance-history-kind" });
    if (parts.length) context.createSpan({ text: (context.childElementCount ? " · " : "") + parts.join(" · ") });
  };
  const plainAmount = ({ number, currency }: { number: string; currency: string }) => historyAmount(number, currency, "unsigned");

  if (summary.kind === "exchange") {
    const { from, receipts, fees } = summary;
    const source = labels.account(from.account, receipts.some(to => from.account === to.account) ? from.currency : undefined);
    const targets = receipts.map(to => labels.account(to.account, to.currency));
    describe(source + " → " + [...new Set(targets)].join(", "));
    amountLine(from.number, from.currency, "is-paid");
    const result = book.historyExchangeAmounts(summary, item.date, rates);
    if (result.received !== undefined) amountLine(result.received, result.currency, "is-received");
    facts.push([tf($ => $.history.debited), plainAmount(from) + " · " + source]);
    for (const [index, to] of receipts.entries()) facts.push([tf($ => $.history.received), plainAmount(to) + " · " + targets[index]]);
    if (fees.length) context.createSpan({ text: tf($ => $.history.fee, { amount: fees.map(plainAmount).join(" + ") }) });
    else if (result.difference && /[1-9]/.test(result.difference)) {
      const loss = result.difference.startsWith("-");
      context.createSpan({ text: tf($ => loss ? $.history.fee : $.history.gain, {
        amount: approximateAmount(loss ? result.difference.slice(1) : result.difference, result.currency),
      }) });
    }
  } else if (summary.kind === "transfer") {
    const source = labels.account(summary.from.account);
    const target = labels.account(summary.to.account);
    describe(source + " → " + target);
    amountLine(summary.from.number, summary.from.currency, "unsigned");
    facts.push([tf($ => $.history.fromAccount), source], [tf($ => $.history.toAccount), target]);
  } else if (summary.kind === "expense" || summary.kind === "income" || summary.kind === "refund") {
    const account = labels.account(summary.account.account);
    const categories = [...new Set(summary.categories.map(posting => labels.category(posting.account)))].join(", ");
    describe(...(summary.kind === "income" ? [account] : [categories, account]));
    amountLine(summary.account.number, summary.account.currency, summary.kind === "expense" ? undefined : "is-received");
    if (summary.kind === "expense" && summary.account.currency !== currency) {
      const estimate = book.estimateCashFlowAmount(summary.account, item.date, currency, rates);
      if (estimate !== undefined) {
        amounts.createSpan({ text: approximateAmount(estimate, currency), cls: "finance-history-amount-line is-estimate" });
      }
    }
    facts.push([summary.kind === "expense" ? tf($ => $.history.debit) : tf($ => $.history.credit), plainAmount(summary.account) + " · " + account]);
    facts.push([summary.kind === "refund" ? tf($ => $.history.refundCategory) : tf($ => $.history.category), categories]);
  } else if (summary.kind === "reconciliation") {
    const account = labels.account(summary.account.account);
    describe(account);
    amountLine(summary.account.number, summary.account.currency);
    facts.push([reconciliationLabel(summary.reason), historyAmount(summary.account.number, summary.account.currency) + " · " + account]);
  } else if (summary.kind === "other") {
    const accounts = [...new Set(summary.sides.map(posting =>
      /^(Expenses|Income):/.test(posting.account) ? labels.category(posting.account) : labels.account(posting.account)))];
    describe(...(accounts.length ? [accounts.join(", ")] : []));
    for (const { number, currency } of summary.sides) if (number !== null && currency) amountLine(number, currency);
    if (accounts.length) facts.push([tf($ => $.history.accountsAndCategories), accounts.join(", ")]);
  }
  if (!amounts.childElementCount) amounts.createSpan({ text: "—", cls: "finance-history-amount-line" });
  if (item.payee && item.payee !== item.narration) facts.unshift([tf($ => $.history.payee), item.payee]);

  const setOpen = (open: boolean) => {
    toggle.setAttribute("aria-expanded", String(open));
    detail.hidden = !open;
    if (!open || detail.childElementCount) return;
    if (facts.length) {
      const fields = detail.createEl("dl", { cls: "finance-history-facts" });
      for (const [label, value] of facts) {
        const line = fields.createDiv();
        line.createEl("dt", { text: label });
        line.createEl("dd", { text: value });
      }
    }
    const disclosure = detail.createEl("details", { cls: "finance-history-posting-disclosure" });
    disclosure.createEl("summary", { text: tf($ => $.history.postings) });
    const postings = disclosure.createEl("ul", { cls: "finance-history-postings finance-silent-label", attr: { "aria-label": tf($ => $.history.postings) } });
    for (const posting of item.postings) {
      const line = postings.createEl("li");
      line.createSpan({ text: posting.account });
      line.createSpan({ cls: "finance-history-amount", text: posting.number !== null && posting.currency
        ? historyAmount(posting.number, posting.currency) : "—" });
    }
    action(detail, tf($ => $.history.sourceEntry), "file-code", tf($ => $.history.sourceEntryFor, { title: title })).onclick = openSource;
  };
  return { toggle, setOpen };
}
