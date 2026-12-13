import { dateFormat, numberFormat, tf } from "../locale";
import { setIcon, setTooltip } from "obsidian";
import { bookPaths } from "../domain/book";
import type { Finance } from "../finance";
import type { LoadedBook } from "../finance";
import { cacheRateAge, formatUnits } from "../domain/market-prices";
import { fxUnits, historyPlan, isRate, type Ratio } from "../domain/rates";

const monthLabel = dateFormat({ year: "numeric", month: "long", timeZone: "UTC" });
const dateLabel = dateFormat({ year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const quoted = numberFormat({ maximumSignificantDigits: 12 });
const dateText = (date: string) => dateLabel.format(new Date(date));
let ratesViewId = 0;

type QuoteDisplay = { value?: string; date?: string; status?: string; reason?: string; used?: boolean };

function ratioText({ numerator, denominator }: Ratio) {
  const places = String(denominator).length - 1;
  if (denominator !== 10n ** BigInt(places)) return "≈ " + quoted.format(Number(numerator) / Number(denominator));
  const digits = String(numerator).padStart(places + 1, "0");
  return formatUnits(places ? digits.slice(0, -places) + "." + digits.slice(-places) : digits);
}

export class RatesView {
  private readonly id = ++ratesViewId;
  private readonly openQuotes = new Set<string>();
  private expanded = false;
  private month = "";
  private checking = false;
  private message = "";

  render(root: HTMLElement, loaded: LoadedBook, plugin: Finance, today: string) {
    const active = root.ownerDocument.activeElement as HTMLElement | null;
    const focus = active && root.contains(active) ? active.dataset.ratesFocus : undefined;
    root.empty();
    const { book, files } = loaded;
    const panel = root.createEl("section", { cls: "finance-rates" });
    const heading = panel.createDiv("finance-rates-heading");
    heading.createEl("h2", { text: tf($ => $.rates.valuation) });
    const actions = heading.createDiv("finance-rates-actions");
    const check = actions.createEl("button", {
      text: this.checking ? tf($ => $.rates.checking) : tf($ => $.rates.check),
      attr: { type: "button", "data-rates-focus": "check" },
    });
    check.disabled = this.checking;
    const status = panel.createEl("p", { cls: "finance-rates-status finance-muted",
      text: this.message, attr: { role: "status" } });
    const refresh = async () => {
      if (this.checking) return;
      this.checking = check.disabled = true;
      this.message = "";
      check.setText(tf($ => $.rates.checking));
      status.empty();
      try {
        const received = await plugin.rates.checkRates();
        this.message = received === fxUnits.length ? tf($ => $.rates.ratesChecked) : received
          ? tf($ => $.rates.someSourcesUnavailable)
          : tf($ => $.rates.sourcesUnavailable);
      } catch (error) {
        this.message = tf($ => $.rates.cacheCheckFailed, { detail: String(error) });
      } finally {
        this.checking = false;
        // A background book refresh might have already replaced this panel.
        if (root.dataset.tab === "rates" && root.isConnected)
          root.trigger("finance-rates-repaint");
      }
    };

    check.onclick = () => plugin.openRatesDialog(tf($ => $.rates.checkTitle), {
      submit: tf($ => $.rates.check),
      render: fields => {
        fields.createEl("p", { text: tf($ => $.rates.checkHint) });
        fields.createEl("small", { text: tf($ => $.rates.providers) });
      },
      save: refresh,
    }, check);
    const settings = actions.createEl("button", { cls: "finance-rates-settings finance-control",
      attr: { type: "button", "aria-label": tf($ => $.rates.cacheSettings), "data-rates-focus": "settings" } });
    setIcon(settings, "more-horizontal");
    setTooltip(settings, tf($ => $.rates.cacheSettings));
    settings.onclick = () => {
      let enabled = plugin.rates.autoRates;
      const dialog = plugin.openRatesDialog(tf($ => $.rates.cacheSettings), {
        submit: tf($ => $.actions.save),
        render: fields => {
          const label = fields.createEl("label", { cls: "finance-rates-setting" });
          const auto = label.createEl("input", { type: "checkbox" });
          auto.checked = enabled;
          auto.onchange = () => { enabled = auto.checked; };
          label.createSpan({ text: tf($ => $.rates.autoUpdate) });
          fields.createEl("small", { text: tf($ => $.rates.providers) + " " + tf($ => $.rates.providerHint) });
          fields.createEl("button", { attr: { type: "button" }, text: tf($ => $.rates.openRatesFile) }).onclick = () => {
            dialog?.close();
            void plugin.openSource(bookPaths(files).prices);
          };
        },
        save: async () => {
          if (enabled !== plugin.rates.autoRates) plugin.rates.setAutoRates(enabled);
        },
      }, settings);
    };
    const base = panel.createDiv("finance-rate-basis");
    currencyBadge(base, "USD");
    base.createSpan({ text: tf($ => $.rates.perUsd) + " · " + dateText(today) });
    const rates = plugin.rates.cachedRates();
    for (const unit of fxUnits) {
      let bookQuote: QuoteDisplay = {};
      let cacheQuote: QuoteDisplay = {};
      let selected: ReturnType<typeof book.currentPrice>;
      try {
        const recorded = book.currentPrice(unit, today, {});
        selected = book.currentPrice(unit, today, rates);
        if (recorded && "conflict" in recorded)
          bookQuote = { status: tf($ => $.rates.conflict), reason: tf($ => $.rates.conflictingRates, { rates: recorded.conflict }) };
        else if (recorded) bookQuote = { value: ratioText(recorded.factor), date: recorded.date,
          used: !!selected && !("conflict" in selected) && selected.source === "book" };
      } catch (error) {
        bookQuote = { status: tf($ => $.rates.error), reason: tf($ => $.rates.readBookFailed, { detail: (error instanceof Error ? error.message : String(error)) }) };
      }
      const rate = rates[unit];
      if (isRate(rate)) {
        const age = cacheRateAge(rate.date, today);
        cacheQuote = { value: quoted.format(rate.value), date: rate.date,
          used: !!selected && !("conflict" in selected) && selected.source === "cache",
          status: age === "future" ? tf($ => $.rates.future) : age === "old" ? tf($ => $.rates.outOfDate) : undefined,
          reason: age === "future" ? tf($ => $.rates.futureDate) : age === "old" ? tf($ => $.rates.tooOldForValuation) : undefined };
      }
      const price = bookQuote.used ? bookQuote : cacheQuote.used ? cacheQuote : undefined;
      const detailId = `finance-rate-details-${this.id}-${unit}`;
      const toggle = panel.createEl("button", { type: "button", cls: "finance-quote finance-quiet",
        attr: { "aria-controls": detailId, "data-rates-focus": `quote-${unit}`, "data-currency": unit } });
      currencyBadge(toggle, unit);
      const name = toggle.createSpan();
      name.createSpan({ text: tf($ => unit === "RUB" ? $.rates.rub : unit === "TRY" ? $.rates.try : $.rates.usdt) });
      const source = bookQuote.used ? tf($ => $.rates.inBook) : cacheQuote.used ? tf($ => $.rates.deviceCache) : undefined;
      name.createEl("small", { text: source ? unit + " · " + source : unit });
      const value = toggle.createSpan({ cls: "finance-rate-value", text: price?.value ?? "—" });
      const problem = bookQuote.status ?? cacheQuote.status;
      if (problem && !price) value.createEl("small", { text: problem, cls: "finance-rate-warning" });
      const arrow = toggle.createSpan({ attr: { "aria-hidden": "true" } });
      const details = panel.createDiv({ cls: "finance-rate-details", attr: { id: detailId } });
      this.quoteDetail(details, tf($ => $.rates.inBook), bookQuote);
      this.quoteDetail(details, tf($ => $.rates.deviceCache), cacheQuote);
      const paint = () => {
        const expanded = this.openQuotes.has(unit);
        details.hidden = !expanded;
        toggle.setAttribute("aria-expanded", String(expanded));
        setIcon(arrow, expanded ? "chevron-down" : "chevron-right");
      };
      toggle.onclick = () => {
        if (this.openQuotes.has(unit)) this.openQuotes.delete(unit); else this.openQuotes.add(unit);
        paint();
      };
      paint();
    }
    try {
      this.renderArchive(panel, plugin, historyPlan(files[bookPaths(files).prices], today));
    } catch (error) {
      panel.createEl("p", { text: error instanceof Error ? error.message : String(error), attr: { role: "alert" } });
    }
    if (focus) root.querySelector<HTMLElement>(`[data-rates-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }

  private renderArchive(panel: HTMLElement, plugin: Finance, plan: ReturnType<typeof historyPlan>) {
    const { layout, months, requested, missing } = plan;
    const count = [...requested.values()].reduce((sum, units) => sum + units.length, 0);
    const archive = panel.createEl("details", { cls: "finance-monthly" });
    const summary = archive.createEl("summary", { text: tf($ => $.rates.past), attr: { "data-rates-focus": "archive" } });
    if (count) summary.createEl("small", { text: tf($ => $.rates.missingCount, { count }) });
    archive.open = this.expanded;
    archive.ontoggle = () => { if (archive.isConnected) this.expanded = archive.open; };
    const nav = archive.createDiv("finance-rates-period");
    const prev = nav.createEl("button", { type: "button", cls: "finance-quiet", attr: { "aria-label": tf($ => $.rates.previousAvailableMonth) } });
    setIcon(prev, "chevron-left");
    const next = nav.createEl("button", { type: "button", cls: "finance-quiet", attr: { "aria-label": tf($ => $.rates.nextAvailableMonth) } });
    setIcon(next, "chevron-right");
    nav.hidden = months.length <= 2;
    const table = archive.createEl("table", { cls: "finance-rates-table" });
    const paint = () => {
      table.empty();
      const index = months.indexOf(this.month);
      const end = index < 0 ? months.length : Math.min(months.length, Math.max(2, index + 1));
      const page = months.slice(Math.max(0, end - 2), end);
      prev.disabled = end <= 2;
      next.disabled = end === months.length;
      prev.onclick = () => { this.month = months[end - 2]; paint(); };
      next.onclick = () => { this.month = months[end]; paint(); };
      const head = table.createEl("thead").createEl("tr");
      head.createEl("th", { text: tf($ => $.rates.perUsd) });
      for (const month of page) head.createEl("th", { text: monthLabel.format(new Date(month + "-01")) });
      const body = table.createEl("tbody");
      for (const unit of fxUnits) {
        const row = body.createEl("tr", { attr: { "data-currency": unit } });
        const title = row.createEl("th", { attr: { scope: "row" } });
        currencyBadge(title, unit);
        title.createSpan({ text: unit });
        for (const month of page) {
          const rate = layout.months.get(month)?.[unit];
          row.createEl("td", { text: rate ? formatUnits(rate.decimal) : "—", cls: "finance-rate-book" });
        }
      }
    };
    paint();
    if (count) {
      const line = archive.createDiv("finance-rate-gap");
      const first = [...requested].at(-1)!;
      line.createSpan({ text: monthLabel.format(new Date(first[0] + "-01")) + " · " + first[1].join(", ") });
      const fill = line.createEl("button", { type: "button", cls: "finance-complete-rates finance-control",
        text: tf($ => $.rates.review), attr: { "data-rates-focus": "fill" } });
      fill.onclick = () => plugin.openRatesCompletion(fill, [...requested].map(([month, units]) =>
        monthLabel.format(new Date(month + "-01")) + " · " + units.join(", ")).join("\n"));
    } else if (!missing.length) archive.createEl("small", { text: tf($ => $.rates.allSet) });
    for (const reason of missing) archive.createEl("p", { text: reason, cls: "finance-muted" });
  }

  private quoteDetail(parent: HTMLElement, label: string, quote: QuoteDisplay) {
    const detail = parent.createDiv();
    detail.createEl("strong", { text: label });
    if (quote.value) detail.createEl("small", { text: quote.value });
    if (quote.date) detail.createEl("time", { text: dateText(quote.date), attr: { datetime: quote.date } });
    if (!quote.value && !quote.status) detail.createEl("small", { text: tf($ => $.rates.noRate) });
    if (quote.used) detail.createEl("small", { text: tf($ => $.rates.usedForValuation), cls: "finance-rate-used" });
    if (quote.reason) detail.createEl("small", { text: quote.reason, cls: "finance-rate-warning" });
  }
}
const currencyMarks = {
  RUB: "M8 21V4h6a5 5 0 0 1 0 10H5M5 17h10", TRY: "M9 3v17c6 0 10-3 11-8M5 10l10-4M5 14l10-4",
  USDT: "M5 5h14M12 5v15M10 10c-9 0-10 4 2 4s11-4 2-4", USD: "M12 2v20M18 7c-1-4-12-4-12 1 0 6 12 2 12 8 0 5-11 5-12 1",
};
function currencyBadge(parent: HTMLElement, unit: keyof typeof currencyMarks) {
  const color = { USD: "gray", RUB: "violet", TRY: "orange", USDT: "mint" }[unit];
  const badge = parent.createSpan({ cls: "finance-badge", attr: { "aria-hidden": "true", "data-color": color } });
  const svg = badge.createSvg("svg", { attr: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" } });
  svg.createSvg("path", { attr: { d: currencyMarks[unit] } });
}
