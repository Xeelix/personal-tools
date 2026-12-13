import { decimalSeparator, groupSeparator, numberFormat, tf } from "../locale";
import { displayExchangeDifference, exchangeQuote, historyRates, type DatedExchangeRate, type Rates } from "../domain/rates";
import { localDate } from "../domain/report-period";
import type { DraftEntry } from "../domain/ledger";

export const rateFormat = numberFormat({ maximumSignificantDigits: 6 });

export function amountText(amount: string, unit: string) {
  const text = amount.trim();
  if (!/^-?\d+(?:[.,]\d+)?$/.test(text)) return [text, unit].filter(Boolean).join(" ");
  const [whole, fraction] = text.split(/[.,]/);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator()).replace(/^-/, "−");
  const value = fraction ? grouped + decimalSeparator() + fraction : grouped;
  return [value, unit].filter(Boolean).join("\u00a0");
}

export interface ExchangeServices {
  priceSource?: string;
  cachedRates: () => Rates;
  dailyExchange: (from: string, to: string, date: string, rates: Rates) => DatedExchangeRate | undefined;
  refreshRates: () => Promise<boolean>;
}

export class ExchangePreview {
  private history?: ReturnType<typeof historyRates>;
  private error?: string;
  private source?: string;
  private requested = false;

  constructor(private readonly services: ExchangeServices) {
    this.source = services.priceSource;
  }

  setSource(source?: string) {
    if (source === this.source) return;
    this.source = source;
    this.history = undefined;
    this.error = undefined;
  }

  render(preview: HTMLElement, entry: DraftEntry, showTotals: boolean, refreshDraft?: () => void) {
    preview.empty();
    preview.hidden = entry.kind !== "Обмен" || !(entry.amount.trim() || entry.received.trim());
    if (preview.hidden) return;
    if (showTotals) {
      const totals = preview.createSpan({ cls: "finance-exchange-totals" });
      totals.createSpan({ text: entry.amount.trim() ? amountText(entry.amount, entry.currency) : "—" });
      totals.createSpan({ text: "→", cls: "finance-exchange-arrow" });
      totals.createSpan({ text: entry.received.trim() ? amountText(entry.received, entry.receivedCurrency) : "—" });
    }
    if (!this.history) {
      try { this.history = historyRates(this.source ?? ""); }
      catch (error) {
        this.error = error instanceof Error ? error.message : String(error);
        this.history = new Map();
      }
    }
    const today = localDate();
    const month = entry.date.slice(0, 7);
    if (refreshDraft && !this.requested && month === today.slice(0, 7) && entry.date <= today) {
      this.requested = true;
      void this.services.refreshRates().then(changed => { if (changed) refreshDraft(); }).catch(() => {});
    }
    const exchange = {
      ...entry, currency: entry.currency.trim().toUpperCase(), receivedCurrency: entry.receivedCurrency.trim().toUpperCase(),
    };
    const cached = this.services.cachedRates();
    const quote = exchangeQuote(exchange, today, cached, this.history,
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
      const historyError = month < today.slice(0, 7) ? this.error : undefined;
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
    const period = comparison.monthly ? tf($ => $.rates.averagePeriod, { period: month }) : tf($ => $.rates.quotePeriod, { dates });
    const reference = benchmark.createSpan({ cls: "finance-exchange-quote finance-exchange-reference" });
    reference.createSpan({ text: period, cls: "finance-exchange-label" });
    reference.createSpan({ text: perUnit(comparison.rate) });
  }
}
