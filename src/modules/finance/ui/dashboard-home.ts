import { operationBadge, renderBadge } from "./appearance";
import { appearanceOf } from "../domain/appearance";
import { dateFormat, tf } from "../locale";
import { fxUnits } from "../domain/rates";
import { Notice, setIcon } from "obsidian";
import { type AccountInfo, type CashFlowEstimate, type HistoryFeedEntry } from "../domain/book-snapshot";
import { historyAmount, historyKinds } from "../domain/history";
import type { AccountCatalog, CapitalEstimate } from "../domain/ledger";
import type { Finance } from "../finance";
import type { LoadedBook } from "../finance";
import { formatEstimate } from "../domain/market-prices";
import { monthReportRange, periodStart, type ReportPeriod } from "../domain/report-period";
import { renderOverviewRange, type OverviewSelection } from "./overview-range";

const shortDate = dateFormat({ day: "numeric", month: "short", timeZone: "UTC" });
const datedYear = dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const dateLabel = dateFormat({ day: "numeric", month: "long", timeZone: "UTC" });
const dateRangeLabel = dateFormat({ day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortRangeLabel = dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthLabel = dateFormat({ month: "long", timeZone: "UTC" });

function activityDate(date: string, today: string) {
  const format = date.slice(0, 4) === today.slice(0, 4) ? shortDate : datedYear;
  return format.format(new Date(date));
}

function accountLabel(name: string, labels: ReadonlyMap<string, string>) {
  return labels.get(name) || name.split(":").at(-1)?.replace(/-/g, " ") || name;
}

function rateMonthLabel(month: string) {
  return monthLabel.format(new Date(month + "-01")) + " " + month.slice(0, 4);
}

function renderAmount(parent: HTMLElement, text: string, currency: string) {
  parent.empty();
  const value = parent.createDiv({ cls: "finance-home-total" });
  value.createSpan({ text });
  value.createSpan({ cls: "finance-unit", text: currency });
}

function usesRates(total: CapitalEstimate) {
  return Boolean(total.monthlyRates?.length || total.usedDailyRates);
}

function flowText(total: CapitalEstimate, currency: string) {
  if (total.value === undefined) return "—";
  const partial = total.missing.length || total.conflicts.length;
  return (partial || usesRates(total) ? "≈ " : "") + formatEstimate(total.value, currency);
}

function estimate(
  parent: HTMLElement, total: CapitalEstimate | CashFlowEstimate,
  currency: string, today: string, kind: "capital" | "income" | "expenses",
) {
  const incomplete = total.missing.length > 0 || total.conflicts.length > 0;
  const months = [...new Set(total.monthlyRates?.map(rate => rate.month))].sort();
  if (kind === "capital") {
    renderAmount(parent, total.value === undefined ? "—" : "≈ " + formatEstimate(total.value, currency), currency);
  } else {
    renderAmount(parent, flowText(total, currency), currency);
  }
  if (total.value !== undefined && incomplete)
    parent.createDiv({ cls: "finance-home-rate-note", text: tf($ => $.labels.partial) });
  if (months.length) {
    const labels = months.map(rateMonthLabel);
    const text = tf($ => {
      const basis = $.dashboard.rateBasis;
      return total.usedDailyRates
        ? (months.length === 1 ? basis.dailyAndMonthlySingle : basis.dailyAndMonthlyMultiple)
        : (months.length === 1 ? basis.monthlySingle : basis.monthlyMultiple);
    }, { months: labels.join(", ") });
    parent.createDiv({ cls: "finance-home-rate-note", text });
  }
  const formatMissingDate = (date: string) => {
    const format = date.slice(0, 4) === today.slice(0, 4) ? dateLabel : dateRangeLabel;
    return format.format(new Date(date));
  };
  for (const unit of total.missing) {
    const dates = "missingDates" in total ? total.missingDates.get(unit) : undefined;
    const [first, ...rest] = dates ?? [today];
    const message = tf($ => $.dashboard.missingRate, { from: unit, to: currency, date: formatMissingDate(first) });
    if (rest.length) {
      const details = parent.createEl("details", { cls: "finance-home-rate-note" });
      details.createEl("summary", { text: tf($ => $.dashboard.missingRateMore, { message, count: rest.length }) });
      details.createDiv({ text: rest.map(formatMissingDate).join(", ") });
    } else parent.createDiv({ cls: "finance-home-rate-note", text: message });
  }
  if (total.conflicts.length)
    parent.createDiv({ cls: "finance-home-rate-note", text: tf($ => $.rates.bookPriceConflicts, { prices: total.conflicts.join(", ") }) });
}

function renderRecentOperation(
  list: HTMLUListElement, item: HistoryFeedEntry, accounts: ReadonlyMap<string, AccountInfo>, labels: ReadonlyMap<string, string>, today: string, showInHistory: () => void,
) {
  const entry = list.createEl("li");
  const row = entry.createEl("button", { cls: "finance-home-expense", type: "button",
    attr: { "data-kind": item.summary.kind, "data-history-id": String(item.id) } });
  operationBadge(row, item.summary, accounts);
  const kind = tf($ => $.kinds[item.summary.kind]);
  const title = item.narration === "Операция" ? tf($ => $.history.transaction) :
    item.narration === historyKinds[item.summary.kind] ? kind : item.narration || item.payee || kind;
  row.createSpan({ cls: "finance-home-expense-title", text: title });
  const metadata = row.createSpan({ cls: "finance-home-expense-meta" });
  metadata.createEl("time", { text: activityDate(item.date, today), attr: { datetime: item.date } });
  const funded = item.postings.filter(posting => /^(Assets|Liabilities):/.test(posting.account));
  const categories = item.postings.filter(posting => /^(Expenses|Income):/.test(posting.account));
  const names = [...new Set([...categories, ...funded].map(posting => accountLabel(posting.account, labels)))];
  if (names.length) metadata.createSpan({ text: " · " + names.join(" · ") });
  const values = row.createSpan({ cls: "finance-home-expense-amounts" });
  const amounts = funded.length ? funded : item.summary.kind === "other" ? item.summary.sides : [];
  for (const { number, currency } of amounts) {
    if (number === null || !currency || !/[1-9]/.test(number)) continue;
    const tone = number.startsWith("-") ? "finance-amount-negative" : "finance-amount-positive";
    values.createSpan({ cls: "finance-home-expense-amount " + tone, text: historyAmount(number, currency) });
  }
  setIcon(row.createSpan({ cls: "finance-disclosure", attr: { "aria-hidden": "true" } }), "chevron-right");
  const detail = entry.createDiv({ cls: "finance-recent-detail" });
  detail.hidden = true;
  row.setAttribute("aria-expanded", "false");
  row.onclick = () => {
    detail.hidden = !detail.hidden;
    row.setAttribute("aria-expanded", String(!detail.hidden));
    if (detail.hidden || detail.childElementCount) return;
    const facts = [kind, item.payee !== title ? item.payee : undefined].filter(Boolean);
    detail.createDiv({ cls: "finance-muted", text: facts.join(" · ") });
    for (const posting of item.postings) {
      const line = detail.createDiv();
      line.createSpan({ text: posting.account });
      line.createSpan({ text: posting.number !== null && posting.currency ? historyAmount(posting.number, posting.currency) : "—" });
    }
    detail.createEl("button", { cls: "finance-control", text: tf($ => $.dashboard.viewHistory), attr: { type: "button" } }).onclick = showInHistory;
  };
}

function currencyLabel(currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return currency === "USDT" ? "₮ USDT" : currency;
  const symbol = new Intl.NumberFormat(undefined, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
    .formatToParts(1).find(part => part.type === "currency")?.value;
  return symbol && symbol !== currency ? `${symbol} ${currency}` : currency;
}

function renderCurrency(root: HTMLElement, catalog: AccountCatalog, plugin: Finance) {
  const chooser = root.createEl("details", { cls: "finance-display-currency" });
  const summary = chooser.createEl("summary", { cls: "finance-silent-label finance-control", attr: { tabindex: "0" } });
  const code = summary.createSpan();
  setIcon(summary.createSpan({ cls: "finance-action-icon", attr: { "aria-hidden": "true" } }), "chevrons-up-down");
  const list = chooser.createDiv({ cls: "finance-currency-picker" });
  const search = list.createEl("input", {
    type: "search", cls: "finance-silent-label", placeholder: tf($ => $.dashboard.currencyCode), attr: { "aria-label": tf($ => $.dashboard.findValuationCurrency) },
  });
  const choices = list.createDiv({ cls: "finance-currency-options finance-silent-label", attr: { role: "group", "aria-label": tf($ => $.dashboard.currency.title) } });
  const empty = list.createEl("p", { text: tf($ => $.dashboard.noCurrenciesFound), cls: "finance-muted", attr: { role: "status" } });
  const currencies = [...new Set(["USD", ...fxUnits, ...catalog.currencies, plugin.displayCurrency])];
  const options = new Map<string, HTMLButtonElement>();
  for (const currency of currencies) {
    const option = choices.createEl("button", {
      text: currencyLabel(currency), type: "button", cls: "finance-currency-option finance-quiet",
      attr: { "data-currency": currency },
    });
    setIcon(option.createSpan({ cls: "finance-currency-mark", attr: { "aria-hidden": "true" } }), "check");
    option.onclick = () => {
      try {
        plugin.setDisplayCurrency(currency);
        chooser.open = false;
        summary.focus({ preventScroll: true });
      } catch (error) {
        new Notice(tf($ => $.dashboard.currency.saveFailed, { detail: String(error) }));
      }
    };
    options.set(currency, option);
  }
  const filter = () => {
    const query = search.value.trim().toUpperCase();
    let count = 0;
    for (const [currency, option] of options) {
      option.hidden = !currency.includes(query);
      if (!option.hidden) ++count;
    }
    empty.hidden = count > 0;
  };
  filter();
  search.oninput = filter;
  chooser.ontoggle = () => {
    if (chooser.open) {
      const selected = choices.querySelector<HTMLElement>("[aria-pressed=true]");
      if (selected && !selected.hidden) choices.scrollTop = selected.offsetTop - choices.offsetTop;
    } else {
      search.value = "";
      filter();
    }
  };
  chooser.addEventListener("focusout", event => {
    if (event.relatedTarget && !chooser.contains(event.relatedTarget as Node)) chooser.open = false;
  });
  chooser.onkeydown = event => {
    if (chooser.open && !event.isComposing && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const visible = [...options.values()].filter(option => !option.hidden);
      const index = visible.findIndex(option => option === event.target);
      (visible[index + (event.key === "ArrowDown" ? 1 : -1)] ?? search).focus();
      return;
    }
    if (event.key !== "Escape" || !chooser.open) return;
    event.preventDefault();
    event.stopPropagation();
    chooser.open = false;
    summary.focus({ preventScroll: true });
  };
  return (currency: string) => {
    code.setText(currencyLabel(currency));
    summary.setAttribute("aria-label", tf($ => $.dashboard.currency.valuationWithCode, { currency: currency }));
    for (const [unit, option] of options)
      option.setAttribute("aria-pressed", String(currency === unit));
  };
}

export function renderDashboardHome(
  root: HTMLElement,
  loaded: LoadedBook,
  plugin: Finance,
  catalog: AccountCatalog,
  today: string,
  selection: OverviewSelection,
  onShowHistory: (target?: { from: string; through: string } & ({ id: number } | { category: string })) => void,
  onShowAccounts: () => void,
  onShowRates: () => void,
  repaint: () => void,
  previousRange?: ReturnType<typeof renderOverviewRange>,
) {
  // The dialog owns the native date inputs, including any incomplete segments.
  root.empty();
  const { book } = loaded;
  const end = new Date(today);
  const accounts = new Map(catalog.accounts.map(item => [item.account, item]));
  const labels = new Map(catalog.accounts.map(account => [account.account, account.label]));
  const capitalHeading = root.id + "-capital";
  const summary = root.createEl("section", { cls: "finance-home-summary", attr: { "aria-labelledby": capitalHeading } });
  const summaryHeader = summary.createDiv({ cls: "finance-worth" });
  summaryHeader.createEl("h2", { text: tf($ => $.dashboard.netWorthToday), cls: "finance-home-metric-label", attr: { id: capitalHeading } });
  const capital = summaryHeader.createDiv({ cls: "finance-home-capital finance-home-metric",
    attr: { title: tf($ => $.dashboard.valuationDate, { date: dateLabel.format(end) }) } });
  const links = summary.createDiv("finance-worth-controls");
  const paintCurrency = renderCurrency(links, catalog, plugin);
  const accountsLink = links.createEl("button", { type: "button", cls: "finance-control finance-accounts-link",
    text: tf($ => $.directory.accounts.title) });
  setIcon(accountsLink.createSpan("finance-action-icon"), "arrow-right");
  accountsLink.onclick = onShowAccounts;

  const activity = root.createEl("section", { cls: "finance-home-activity finance-silent-label", attr: { "aria-label": tf($ => $.dashboard.incomeAndExpenses) } });
  const activityHeader = activity.createDiv({ cls: "finance-section-header finance-home-section-header" });
  activityHeader.createEl("h2", { text: tf($ => $.dashboard.incomeAndExpenses) });
  const editor = previousRange ?? renderOverviewRange(plugin.app, activityHeader, root.id + "-range", selection, repaint, plugin.checkLocalDay.bind(plugin));
  if (previousRange) activityHeader.append(editor.anchor, editor.modes);
  const periodControl = editor.modes;
  periodControl.empty();
  const periodButtons = new Map<ReportPeriod, HTMLButtonElement>();
  for (const period of ["week", "month"] as const) {
    const button = periodControl.createEl("button", {
      cls: "finance-control", type: "button", text: tf($ => $.dashboard.period[period]),
      attr: { "data-period": period, "data-range-control": period, "aria-pressed": "false" },
    });
    button.onclick = () => {
      try {
        plugin.setDisplayPeriod(period);
        selection.custom = undefined;
        selection.month = undefined;
        if (selection.draft) editor.close();
        paintHome();
      } catch (error) {
        new Notice(tf($ => $.dashboard.period.saveFailed, { detail: String(error) }));
      }
    };
    periodButtons.set(period, button);
  }

  const dataMonths = book.accountOperationMonths(today);
  const currentMonth = today.slice(0, 7);
  const months = dataMonths.length ? [...new Set([currentMonth, ...dataMonths])].sort().reverse() : [];
  if (selection.month && !months.includes(selection.month)) selection.month = undefined;
  const selectedMonth = () => selection.month ?? currentMonth;
  editor.months.empty();
  const monthControl = editor.months.createDiv({
    cls: "finance-home-month", attr: { role: "group", "aria-label": tf($ => $.dashboard.chooseMonth) },
  });
  const monthArrow = (label: string, icon: string) => {
    const button = monthControl.createEl("button", { cls: "finance-control", type: "button", attr: { "aria-label": label, title: label } });
    setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), icon);
    return button;
  };
  const previousMonth = monthArrow(tf($ => $.dashboard.previousMonth), "chevron-left");
  const monthPicker = monthControl.createEl("select", { cls: "dropdown", attr: { "aria-label": tf($ => $.dashboard.overviewMonth) } });
  let yearGroup: HTMLOptGroupElement | undefined;
  for (const month of months) {
    const year = month.slice(0, 4);
    if (yearGroup?.label !== year) yearGroup = monthPicker.createEl("optgroup", { attr: { label: year } });
    const label = rateMonthLabel(month);
    yearGroup.createEl("option", { value: month, text: month === currentMonth ? tf($ => $.dashboard.period.currentMonthWithLabel, { month: label }) : label });
  }
  const nextMonth = monthArrow(tf($ => $.dashboard.nextMonth), "chevron-right");
  const applyMonth = monthControl.createEl("button", {
    cls: "finance-month-apply", text: tf($ => $.dashboard.applyMonth), type: "button",
    attr: { "data-range-control": "apply-month" },
  });
  const paintMonth = () => {
    const pending = selection.draft?.month;
    monthControl.hidden = !months.length;
    monthPicker.value = pending ?? selectedMonth();
    const index = months.indexOf(monthPicker.value);
    previousMonth.disabled = index < 0 || index >= months.length - 1;
    nextMonth.disabled = index <= 0;
    applyMonth.disabled = index < 0;
  };
  editor.setMonthPainter(paintMonth);
  const range = () => selection.custom ?? (plugin.displayPeriod === "week"
    ? { from: periodStart(today, "week"), through: today }
    : monthReportRange(today, selectedMonth()));

  const flowMetrics = activity.createDiv({ cls: "finance-home-flow", attr: { "aria-live": "polite" } });
  const flowMetric = (kind: "income" | "expenses", cls: string) => {
    const metric = flowMetrics.createDiv({ cls: "finance-home-metric " + cls, attr: { "data-total": kind } });
    const button = metric.createEl("button", { type: "button", cls: "finance-quiet finance-flow-toggle",
      attr: { "aria-expanded": "false" } });
    const incoming = kind === "income";
    const arrow = button.createSpan({ cls: "finance-direction", attr: { "aria-hidden": "true" } });
    setIcon(arrow, incoming ? "arrow-down-left" : "arrow-up-right");
    button.createSpan({ text: tf($ => $.labels[kind]), cls: "finance-home-metric-label" });
    const value = button.createSpan("finance-home-valuation");
    setIcon(button.createSpan({ cls: "finance-disclosure", attr: { "aria-hidden": "true" } }), "chevron-right");
    const list = metric.createDiv("finance-flow-parts");
    const collapse = () => {
      list.hidden = true;
      list.empty();
      button.setAttribute("aria-expanded", "false");
    };
    collapse();
    button.onclick = () => {
      if (!list.hidden) return collapse();
      if (!plugin.isCurrent(loaded)) { new Notice(tf($ => $.history.staleEntry)); return; }
      const { from, through } = range();
      const currency = plugin.displayCurrency;
      try {
        const parts = book.categoryFlow(from, through, currency, kind, plugin.rates.cachedRates());
        for (const [category, total] of parts) {
          const row = list.createEl("button", { type: "button", cls: "finance-quiet finance-category-flow" });
          renderBadge(row, appearanceOf(category, accounts));
          row.createSpan({ text: accountLabel(category, labels), attr: { title: category } });
          const amount = row.createSpan("finance-home-valuation");
          if (total.missing.length || total.conflicts.length) amount.setText("— · " + tf($ => $.labels.partial));
          else amount.setText(flowText(total, currency) + " " + currency);
          row.onclick = () => onShowHistory({ category, from, through });
        }
        if (!parts.size) list.createEl("small", { text: tf($ => $.dashboard.noRecentTransactions) });
      } catch (error) {
        list.createEl("small", { text: tf($ => $.dashboard.valuationFailed, { detail: String(error) }), attr: { role: "alert" } });
      }
      list.hidden = false;
      button.setAttribute("aria-expanded", "true");
    };
    return { value, collapse };
  };
  const income = flowMetric("income", "finance-home-income");
  const expenses = flowMetric("expenses", "finance-home-spent");
  const rates = activity.createEl("button", {
    cls: "finance-control finance-home-rates-link", text: tf($ => $.dashboard.checkExchangeRates), type: "button",
  });
  rates.onclick = onShowRates;

  const recent = root.createEl("section", { cls: "finance-home-recent" });
  const recentHeader = recent.createDiv({ cls: "finance-section-header finance-home-section-header" });
  const recentKey = "personal-tools:finance-recent-collapsed";
  const toggle = recentHeader.createEl("h2").createEl("button", { type: "button", cls: "finance-quiet finance-recent-toggle" });
  const chevron = toggle.createSpan({ attr: { "aria-hidden": "true" } });
  toggle.createSpan({ text: tf($ => $.dashboard.recentTransactions) });
  const history = recentHeader.createEl("button", {
    cls: "finance-control finance-home-history-link", type: "button",
  });
  history.createSpan({ text: tf($ => $.dashboard.history) });
  setIcon(history.createSpan({ cls: "finance-action-icon", attr: { "aria-hidden": "true" } }), "arrow-right");
  history.onclick = () => onShowHistory();
  const recentBody = recent.createDiv();
  const showRecent = (visible: boolean) => {
    recentBody.hidden = !visible;
    toggle.setAttribute("aria-expanded", String(visible));
    setIcon(chevron, visible ? "chevron-down" : "chevron-right");
  };
  showRecent(plugin.app.loadLocalStorage(recentKey) !== true);
  toggle.onclick = () => {
    showRecent(Boolean(recentBody.hidden));
    plugin.app.saveLocalStorage(recentKey, recentBody.hidden);
    const { from, through } = range();
    if (plugin.isCurrent(loaded)) paintRecent(from, through);
  };
  let recentRange: string | undefined;
  const paintRecent = (from: string, through: string) => {
    const key = from + "/" + through;
    if (recentBody.hidden || recentRange === key) return;
    recentRange = undefined;
    recentBody.empty();
    try {
      const { entries: latest } = book.history({ from, through }, undefined, 3);
      if (latest.length) {
        const list = recentBody.createEl("ul", { cls: "finance-home-expenses" });
        for (const item of latest) renderRecentOperation(list, item, accounts, labels, today,
          () => onShowHistory({ id: item.id, from, through }));
      } else recentBody.createEl("p", { cls: "finance-muted", text: tf($ => $.dashboard.noRecentTransactions) });
      recentRange = key;
    } catch (error) {
      recentBody.createEl("p", { text: tf($ => $.dashboard.recentReadFailed, { detail: String(error) }), attr: { role: "alert" } });
    }
  };

  const reconciliation = book.lastReconciliation(today);
  if (reconciliation) {
    const status = root.createEl("section", { cls: "finance-home-reconciliation" });
    status.createEl("h2", { text: tf($ => $.directory.lastReconciliation) });
    const details = [accountLabel(reconciliation.account, labels), activityDate(reconciliation.date, today),
      reconciliation.currency].join(" · ");
    status.createEl("button", { cls: "finance-control", text: details, type: "button" }).onclick =
      () => void plugin.openSnapshotSource(loaded, reconciliation.path, reconciliation.line);
  }

  const paintHome = () => {
    if (!plugin.isCurrent(loaded)) return;
    const currency = plugin.displayCurrency;
    paintCurrency(currency);
    const period = plugin.displayPeriod;
    const { from, through } = range();
    const start = new Date(from), end = new Date(through);
    const currentYear = from.slice(0, 4) === today.slice(0, 4) && through.slice(0, 4) === today.slice(0, 4);
    editor.paint({ from, through }, (currentYear ? dateLabel : shortRangeLabel).formatRange(start, end), dateRangeLabel.formatRange(start, end));
    for (const [name, button] of periodButtons)
      button.setAttribute("aria-pressed", String(!selection.custom && name === period && (period === "week" || selectedMonth() === currentMonth)));
    paintMonth();
    income.collapse();
    expenses.collapse();
    try {
      const cachedRates = plugin.rates.cachedRates();
      const capitalValue = book.capital(today, currency, cachedRates);
      const flow = book.periodCashFlow(from, through, currency, cachedRates);
      estimate(capital, capitalValue, currency, today, "capital");
      estimate(expenses.value, flow.expenses, currency, today, "expenses");
      estimate(income.value, flow.income, currency, today, "income");
      rates.hidden = ![capitalValue, flow.expenses, flow.income].some(total => total.missing.length || total.conflicts.length);
    } catch (error) {
      capital.empty();
      capital.createEl("p", { text: tf($ => $.dashboard.valuationFailed, { detail: String(error) }), attr: { role: "alert" } });
      expenses.value.setText("—");
      income.value.setText("—");
      rates.hidden = false;
    }
    paintRecent(from, through);
  };
  const selectMonth = (month: string) => {
    if (!selection.draft || !months.includes(month)) return;
    selection.draft.month = month;
    paintMonth();
  };
  applyMonth.onclick = () => {
    const month = monthPicker.value;
    if (!selection.draft || !months.includes(month)) return;
    try {
      plugin.setDisplayPeriod("month");
      selection.month = month;
      selection.custom = undefined;
      editor.close();
      paintHome();
    } catch (error) {
      new Notice(tf($ => $.dashboard.period.saveFailed, { detail: String(error) }));
    }
  };
  monthPicker.onchange = () => selectMonth(monthPicker.value);
  previousMonth.onclick = () => {
    selectMonth(months[months.indexOf(monthPicker.value) + 1]);
    if (previousMonth.disabled) monthPicker.focus({ preventScroll: true });
  };
  nextMonth.onclick = () => {
    selectMonth(months[months.indexOf(monthPicker.value) - 1]);
    if (nextMonth.disabled) monthPicker.focus({ preventScroll: true });
  };
  paintHome();
  return { paintHome, editor, range };
}
