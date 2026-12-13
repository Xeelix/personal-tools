import type { App } from "obsidian";
import { isRecord } from "../../../core/values";
import { cacheAge, fxUnits, isRate, latestRates, utcDay, type Rates } from "../domain/rates";

const ratesKey = "personal-tools-live-rates";
const autoRatesKey = "personal-tools:auto-rates";

export class LiveRates {
  private ratesRequest?: Promise<{ changed: boolean; received: number }>;

  constructor(
    private readonly app: App,
    private readonly request: (url: string) => Promise<ArrayBuffer>,
    private readonly unloaded: () => boolean,
    private readonly onChange: () => void,
  ) {}

  cachedRates(): Rates {
    const cache: unknown = this.app.loadLocalStorage(ratesKey);
    const rates: Rates = {};
    if (isRecord(cache) && isRecord(cache.rates)) {
      for (const unit of fxUnits) {
        const quote = cache.rates[unit];
        if (isRate(quote)) rates[unit] = { date: quote.date, value: quote.value };
      }
    }
    return rates;
  }

  get autoRates() {
    return this.app.loadLocalStorage(autoRatesKey) === "on";
  }

  setAutoRates(enabled: boolean) {
    this.app.saveLocalStorage(autoRatesKey, enabled ? "on" : "off");
    if (enabled) void this.refreshRates().catch(() => {});
  }

  async refreshRates() {
    if (this.unloaded() || !this.autoRates) return false;
    const cache: unknown = this.app.loadLocalStorage(ratesKey);
    if (isRecord(cache) && typeof cache.checked === "number" && cache.checked <= Date.now() && Date.now() - cache.checked < cacheAge) return false;
    return (await this.requestCurrentRates()).changed;
  }

  async checkRates() {
    if (this.unloaded()) return 0;
    return (await this.requestCurrentRates()).received;
  }

  private requestCurrentRates() {
    const now = Date.now();
    return this.ratesRequest ??= latestRates(this.request, utcDay()).then(fresh => {
      if (this.unloaded()) return { changed: false, received: 0 };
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
      if (changed) this.onChange();
      return { changed, received };
    }).finally(() => { this.ratesRequest = undefined; });
  }
}
