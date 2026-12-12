import { dateFormat, tf } from "../locale";
import { fxUnits } from "../domain/rates";
import { Notice, setIcon } from "obsidian";
import { netCashFlow, type CashFlowEstimate, type HistoryFeedEntry } from "../domain/book-snapshot";
import { historyAmount, historyKinds } from "../domain/history";
import type { AccountCatalog, CapitalEstimate } from "../domain/ledger";
import type { Finance } from "../finance";
import type { LoadedBook } from "../finance";
import { formatCashFlowValue, formatEstimate } from "../domain/market-prices";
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

function renderAmount(parent: HTMLElement, text: string, currency: string, tone?: string) {
  parent.empty();
  const value = parent.createDiv({ cls: "finance-home-total" });
  if (tone) value.addClass(tone);
  value.createSpan({ text });
  value.createSpan({ cls: "finance-unit", text: currency });
}

function usesRates(total: CapitalEstimate) {
  return Boolean(total.monthlyRates?.length || total.usedDailyRates);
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
    const { text, tone } = formatCashFlowValue(total.value, currency, kind === "expenses" ? "out" : "in", incomplete || usesRates(total));
    renderAmount(parent, text, currency, tone);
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
  list: HTMLUListElement, item: HistoryFeedEntry, labels: ReadonlyMap<string, string>, today: string, showInHistory: () => void,
) {
  const row = list.createEl("li").createEl("button", { cls: "finance-home-expense", type: "button",
    attr: { "data-kind": item.summary.kind, "data-history-id": String(item.id) } });
  const kind = tf($ => $.kinds[item.summary.kind]);
  const title = item.narration === "Операция" ? tf($ => $.history.transaction) :
    item.narration === historyKinds[item.summary.kind] ? kind : item.narration || item.payee || kind;
  row.createSpan({ cls: "finance-home-expense-title", text: title });
  const metadata = row.createSpan({ cls: "finance-home-expense-meta" });
  metadata.createEl("time", { text: activityDate(item.date, today), attr: { datetime: item.date } });
  if (item.payee && item.payee !== title) metadata.createSpan({ text: " · " + item.payee });
  const funded = item.postings.filter(posting => /^(Assets|Liabilities):/.test(posting.account));
  const categories = item.postings.filter(posting => /^(Expenses|Income):/.test(posting.account));
  if (title !== kind && item.summary.kind !== "other") metadata.createSpan({ text: " · " + kind });
  const names = [...new Set([...funded, ...categories].map(posting => accountLabel(posting.account, labels)))];
  if (names.length) metadata.createSpan({ text: " · " + names.join(" · ") });
  const values = row.createSpan({ cls: "finance-home-expense-amounts" });
  const amounts = funded.length ? funded : item.summary.kind === "other" ? item.summary.sides : [];
  for (const { number, currency } of amounts) {
    if (number === null || !currency || !/[1-9]/.test(number)) continue;
    values.createSpan({ cls: "finance-home-expense-amount", text: historyAmount(number, currency) });
  }
  row.onclick = showInHistory;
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
      text: currency, type: "button", cls: "finance-currency-option finance-quiet",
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
    if (!chooser.open) {
      search.value = "";
      filter();
    }
  };
  chooser.onkeydown = event => {
    if (event.key !== "Escape" || !chooser.open) return;
    event.stopPropagation();
    chooser.open = false;
    summary.focus({ preventScroll: true });
  };
  return (currency: string) => {
    code.setText(currency);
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
  onShowHistory: (target?: { id: number; from: string; through: string }) => void,
  onShowRates: () => void,
  repaint: () => void,
  previousRange?: ReturnType<typeof renderOverviewRange>,
) {
  // Native date segments may be partially filled while input.value is still empty.
  // Leave the open editor connected; replace everything that depends on the book.
  const keptHeader = previousRange?.anchor.parentElement;
  const keptActivity = keptHeader?.parentElement;
  for (const child of Array.from(root.children)) if (child !== keptActivity) child.remove();
  if (keptActivity) for (const child of Array.from(keptActivity.children)) {
    if (child !== keptHeader) child.remove();
  }
  const { book } = loaded;
  const end = new Date(today);
  const labels = new Map(catalog.accounts.map(account => [account.account, account.label]));
  const capitalHeading = root.id + "-capital";
  const summary = root.createEl("section", { cls: "finance-home-summary", attr: { "aria-labelledby": capitalHeading } });
  const summaryHeader = summary.createDiv({ cls: "finance-section-header" });
  summaryHeader.createEl("h2", { text: tf($ => $.dashboard.netWorthToday), cls: "finance-home-metric-label", attr: { id: capitalHeading } });
  const paintCurrency = renderCurrency(summaryHeader, catalog, plugin);
  const capital = summary.createDiv({ cls: "finance-home-capital finance-home-metric" });
  summary.createDiv({ cls: "finance-muted", text: tf($ => $.dashboard.valuationDate, { date: dateLabel.format(end) }) });

  const activity = keptActivity ?? root.createEl("section", { cls: "finance-home-activity finance-silent-label", attr: { "aria-label": tf($ => $.dashboard.incomeAndExpenses) } });
  if (keptActivity) root.insertBefore(summary, keptActivity);
  const activityHeader = keptHeader ?? activity.createDiv({ cls: "finance-section-header finance-home-section-header" });
  if (!keptHeader) activityHeader.createEl("h2", { text: tf($ => $.dashboard.incomeAndExpenses) });
  const editor = previousRange ?? renderOverviewRange(activityHeader, root.id + "-range", selection, repaint, plugin.checkLocalDay.bind(plugin));
  if (!keptHeader && previousRange) activityHeader.append(editor.anchor);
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
        editor.close();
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
    cls: "finance-control finance-control-apply finance-month-apply", text: tf($ => $.dashboard.applyMonth), type: "button",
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

  const flowMetrics = activity.createDiv({ cls: "finance-home-flow" });
  const flowMetric = (label: string, kind: string, cls: string) => {
    const metric = flowMetrics.createDiv({ cls: "finance-home-metric " + cls, attr: { "data-total": kind } });
    metric.createSpan({ text: label, cls: "finance-home-metric-label" });
    return metric.createDiv({ cls: "finance-home-valuation" });
  };
  const income = flowMetric(tf($ => $.labels.income), "income", "finance-home-income");
  const expenses = flowMetric(tf($ => $.labels.expenses), "expenses", "finance-home-spent");
  const net = flowMetric(tf($ => $.labels.difference), "net", "finance-home-net");
  const rates = activity.createEl("button", {
    cls: "finance-control finance-home-rates-link", text: tf($ => $.dashboard.checkExchangeRates), type: "button",
  });
  rates.onclick = onShowRates;

  const recent = root.createEl("section", { cls: "finance-home-recent" });
  const recentHeader = recent.createDiv({ cls: "finance-section-header finance-home-section-header" });
  recentHeader.createEl("h2", { text: tf($ => $.dashboard.recentTransactions) });
  const history = recentHeader.createEl("button", {
    cls: "finance-control finance-home-history-link", type: "button",
  });
  history.createSpan({ text: tf($ => $.dashboard.viewHistory) });
  setIcon(history.createSpan({ cls: "finance-action-icon", attr: { "aria-hidden": "true" } }), "arrow-right");
  history.onclick = () => onShowHistory();
  const recentBody = recent.createDiv();
  let recentRange: string | undefined;
  const paintRecent = (from: string, through: string) => {
    const key = from + "/" + through;
    if (recentRange === key) return;
    recentRange = undefined;
    recentBody.empty();
    try {
      const { entries: latest } = book.history({ from, through }, undefined, 5);
      if (latest.length) {
        const list = recentBody.createEl("ul", { cls: "finance-home-expenses" });
        for (const item of latest) renderRecentOperation(list, item, labels, today,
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
    editor.paint((currentYear ? dateLabel : shortRangeLabel).formatRange(start, end), dateRangeLabel.formatRange(start, end));
    for (const [name, button] of periodButtons)
      button.setAttribute("aria-pressed", String(!selection.custom && name === period));
    paintMonth();
    try {
      const cachedRates = plugin.rates.cachedRates();
      const capitalValue = book.capital(today, currency, cachedRates);
      const flow = book.periodCashFlow(from, through, currency, cachedRates);
      estimate(capital, capitalValue, currency, today, "capital");
      estimate(expenses, flow.expenses, currency, today, "expenses");
      estimate(income, flow.income, currency, today, "income");
      const difference = formatCashFlowValue(netCashFlow(flow), currency, "in", usesRates(flow.expenses) || usesRates(flow.income));
      renderAmount(net, difference.text, currency, difference.tone);
      rates.hidden = ![capitalValue, flow.expenses, flow.income].some(total => total.missing.length || total.conflicts.length);
    } catch (error) {
      capital.empty();
      capital.createEl("p", { text: tf($ => $.dashboard.valuationFailed, { detail: String(error) }), attr: { role: "alert" } });
      expenses.setText("—");
      income.setText("—");
      net.setText("—");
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
