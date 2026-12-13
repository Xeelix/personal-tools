import { tf } from "../locale";
import { availableOn } from "./book";
import type { AccountCatalog } from "./book-snapshot";
import type { DraftEntry, Entry, OperationKind, groups as accountGroups } from "./ledger";

export const inflow = (kind: OperationKind) => kind === "Доход" || kind === "Возврат";

export class OperationCatalog {
  constructor(private readonly groups: typeof accountGroups, public catalog?: AccountCatalog) {}

  accountsFor(entry: DraftEntry, field: "source" | "target") {
    const roots = this.groups(entry.kind)[field];
    return (this.catalog?.accounts ?? []).filter(item => availableOn(item, entry.date) && roots.includes(item.account.split(":")[0]));
  }

  units(entry: DraftEntry, received = false): { choices: string[]; unrestricted: boolean } {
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

  needsExchange(entry: DraftEntry) {
    const { choices, unrestricted } = this.units(entry);
    return entry.kind === "Перевод" &&
      this.accountsFor(entry, "source").some(({ account }) => account === entry.source) &&
      this.accountsFor(entry, "target").some(({ account }) => account === entry.target) &&
      !unrestricted && !choices.length;
  }

  defaults(entry: DraftEntry, select: boolean) {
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

  issue(entry: DraftEntry): { field?: keyof Entry; message: string } | undefined {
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
    return undefined;
  }
}
