import { dateFormat, numberFormat, tf } from "../locale";
import { setIcon } from "obsidian";
import { bookPaths } from "../domain/book";
import type { Finance } from "../finance";
import type { LoadedBook } from "../finance";
import { cacheRateAge, formatUnits } from "../domain/market-prices";
import { fxUnits, historyRates, isRate, type Ratio } from "../domain/rates";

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
  private mode: "daily" | "monthly" = "monthly";
  private month = "";
  private settingsOpen = false;
  private checking = false;
  private message = "";

  render(root: HTMLElement, loaded: LoadedBook, plugin: Finance, today: string) {
    const active = root.ownerDocument.activeElement as HTMLElement | null;
    const focus = active && root.contains(active) ? active.dataset.ratesFocus : undefined;
    root.empty();
    const { book, files } = loaded;
    const panel = root.createEl("section", { cls: "finance-rates" });
    const heading = panel.createDiv("finance-rates-heading");
    heading.createEl("h2", { text: tf($ => $.rates.title) });
    const modes = heading.createDiv("finance-rates-modes");
    const selectMode = (mode: typeof this.mode, label: string) => {
      const button = modes.createEl("button", {
        cls: "finance-control", type: "button", text: label,
        attr: { "aria-pressed": String(this.mode === mode), "data-rates-focus": mode },
      });
      button.onclick = () => {
        this.mode = mode;
        this.render(root, loaded, plugin, today);
        root.querySelector<HTMLElement>('[data-rates-focus="' + mode + '"]')?.focus({ preventScroll: true });
      };
    };
    selectMode("monthly", tf($ => $.rates.monthlyAverages));
    selectMode("daily", tf($ => $.rates.currentRates));

    if (this.mode === "daily") {
      const rates = plugin.rates.cachedRates();
      const table = panel.createEl("table", { cls: "finance-rates-table finance-rates-daily" });
      const head = table.createEl("thead").createEl("tr");
      for (const text of [tf($ => $.rates.perUsd), tf($ => $.rates.inBook), tf($ => $.rates.cache)])
        head.createEl("th", { text, attr: { scope: "col" } });
      head.createEl("th", { cls: "finance-rate-toggle-cell", attr: { scope: "col", "aria-label": tf($ => $.labels.details) } });
      const body = table.createEl("tbody");
      for (const unit of fxUnits) {
        const row = body.createEl("tr", { attr: { "data-currency": unit } });
        row.createEl("th", { text: unit, attr: { scope: "row" } });
        const stored = row.createEl("td", { cls: "finance-rate-book" });
        const local = row.createEl("td", { cls: "finance-rate-local" });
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
        this.quote(stored, bookQuote);
        this.quote(local, cacheQuote);
        const detailId = `finance-rate-details-${this.id}-${unit}`;
        const open = this.openQuotes.has(unit);
        const toggle = row.createEl("td", { cls: "finance-rate-toggle-cell" }).createEl("button", {
          cls: "finance-control finance-rate-toggle", type: "button",
          attr: { "aria-label": tf($ => $.rates.detailsFor, { currency: unit }), "aria-expanded": String(open),
            "aria-controls": detailId, "data-rates-focus": `quote-${unit}` },
        });
        setIcon(toggle, open ? "chevron-down" : "chevron-right");
        const detailRow = body.createEl("tr", { cls: "finance-rate-details-row", attr: { id: detailId } });
        detailRow.hidden = !open;
        const details = detailRow.createEl("td", { attr: { colspan: "4" } }).createDiv("finance-rate-details");
        this.quoteDetail(details, tf($ => $.rates.inBook), bookQuote);
        this.quoteDetail(details, tf($ => $.rates.deviceCache), cacheQuote);
        toggle.onclick = () => {
          if (this.openQuotes.has(unit)) this.openQuotes.delete(unit); else this.openQuotes.add(unit);
          const expanded = this.openQuotes.has(unit);
          detailRow.hidden = !expanded;
          toggle.setAttribute("aria-expanded", String(expanded));
          setIcon(toggle, expanded ? "chevron-down" : "chevron-right");
        };
      }
      panel.createEl("p", { cls: "finance-rate-legend", text: tf($ => $.rates.valuationLegend) });
    } else {
      try {
        const rates = historyRates(files[bookPaths(files).prices]);
        const months = [...rates.keys()].sort().reverse();
        if (!months.includes(this.month)) this.month = months[0] ?? "";
        if (this.month) {
          const month = panel.createDiv("finance-rates-period");
          const step = (direction: number, label: string, icon: string) => {
            const next = months[months.indexOf(this.month) + direction];
            const button = month.createEl("button", { cls: "finance-quiet", type: "button",
              attr: { "aria-label": label, "data-rates-focus": icon } });
            setIcon(button, icon);
            button.disabled = !next;
            button.onclick = () => {
              this.month = next;
              this.render(root, loaded, plugin, today);
            };
          };
          step(1, tf($ => $.rates.previousAvailableMonth), "chevron-left");
          month.createSpan({ text: monthLabel.format(new Date(this.month + "-01")), attr: { role: "status" } });
          step(-1, tf($ => $.rates.nextAvailableMonth), "chevron-right");
          const table = panel.createEl("table", { cls: "finance-rates-table" });
          const head = table.createEl("thead").createEl("tr");
          head.createEl("th", { text: tf($ => $.rates.perUsd), attr: { scope: "col" } });
          head.createEl("th", { text: tf($ => $.rates.averageRateInBook), attr: { scope: "col" } });
          const body = table.createEl("tbody");
          for (const unit of fxUnits) {
            const row = body.createEl("tr", { attr: { "data-currency": unit } });
            row.createEl("th", { text: unit, attr: { scope: "row" } });
            const rate = rates.get(this.month)?.[unit];
            row.createEl("td", { text: rate ? formatUnits(rate.decimal) : tf($ => $.rates.noRate), cls: "finance-rate-book" });
          }
        } else panel.createEl("p", { cls: "finance-muted", text: tf($ => $.rates.noMonthlyAverages) });
      } catch (error) {
        panel.createEl("p", { text: error instanceof Error ? error.message : String(error), attr: { role: "alert" } });
      }
    }

    const actions = panel.createDiv("finance-rates-actions");
    const file = actions.createEl("button", {
      text: tf($ => $.rates.openRatesFile), cls: "finance-quiet", attr: { type: "button", "data-rates-focus": "file" },
    });
    file.onclick = () => void plugin.openSource(bookPaths(files).prices);
    if (this.mode === "monthly") {
      const fill = actions.createEl("button", {
        text: tf($ => $.rates.fillHistory), cls: "finance-complete-rates", attr: { type: "button", "data-rates-focus": "fill" },
      });
      fill.onclick = () => plugin.openRatesCompletion(fill);
    } else {
      const check = actions.createEl("button", {
        text: this.checking ? tf($ => $.rates.checking) : tf($ => $.rates.checkCache),
        attr: { type: "button", "data-rates-focus": "check" },
      });
      check.disabled = this.checking;
      const status = panel.createEl("p", { cls: "finance-rates-status finance-muted",
        text: this.message, attr: { role: "status" } });
      check.onclick = async () => {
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
            root.dispatchEvent(new Event("finance-rates-repaint"));
        }
      };

      const settings = panel.createEl("details", { cls: "finance-rates-settings" });
      settings.open = this.settingsOpen;
      settings.ontoggle = () => { if (settings.isConnected) this.settingsOpen = settings.open; };
      settings.createEl("summary", { text: tf($ => $.rates.cacheSettings), attr: { "data-rates-focus": "settings" } });
      const label = settings.createEl("label", { cls: "finance-rates-setting" });
      const auto = label.createEl("input", { type: "checkbox", attr: { "data-rates-focus": "auto" } });
      auto.checked = plugin.rates.autoRates;
      label.createSpan({ text: tf($ => $.rates.autoUpdate) });
      auto.onchange = () => plugin.rates.setAutoRates(auto.checked);
      settings.createEl("p", { cls: "finance-muted", text: tf($ => $.rates.providerHint) });
    }
    actions.appendChild(file);
    if (focus) {
      const target = root.querySelector<HTMLButtonElement>('[data-rates-focus="' + focus + '"]');
      (target?.disabled ? modes.querySelector<HTMLElement>('[aria-pressed="true"]') : target)?.focus({ preventScroll: true });
    }
  }

  private quote(cell: HTMLElement, quote: QuoteDisplay) {
    const line = cell.createSpan({ cls: "finance-rate-quote" });
    if (quote.value) line.createSpan({ text: quote.value, cls: "finance-rate-value" });
    if (quote.used) line.createSpan({ text: "*", cls: "finance-rate-used", attr: { "aria-label": tf($ => $.rates.usedForValuation) } });
    if (quote.status) line.createSpan({ text: quote.status, cls: "finance-rate-warning" });
    if (!quote.value && !quote.status) line.createSpan({ text: "—", attr: { "aria-label": tf($ => $.rates.noRate) } });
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
