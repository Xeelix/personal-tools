import type { Appearance } from "./appearance";
import { tf } from "../locale";
import { financeFolder } from "../../../core/paths";

export type Book = Record<string, string>;

export type ActiveBookPaths = Readonly<{
  kind: "book";
  main: string;
  accounts: string;
  journal: string;
  prices: string;
  categories: string;
}>;
export type BookPathsResolution = ActiveBookPaths | { kind: "empty" } | { kind: "conflict"; reason: string };

export const layout: ActiveBookPaths = Object.freeze({
  kind: "book",
  main: `${financeFolder}/main.beancount.md`,
  accounts: `${financeFolder}/accounts.beancount.md`,
  journal: `${financeFolder}/journal.beancount.md`,
  prices: `${financeFolder}/prices.beancount.md`,
  categories: `${financeFolder}/categories.beancount.md`,
});

export function bookPathsList({ main, accounts, journal, prices, categories }: ActiveBookPaths) {
  return [main, accounts, journal, prices, categories];
}

export const paths = Object.freeze(bookPathsList(layout));

export function resolveBookPaths(kind: (path: string) => "file" | "folder" | undefined): BookPathsResolution {
  const state = paths.map(kind);
  if (state.includes("folder")) return { kind: "conflict", reason: tf($ => $.book.folderAtBookPath) };
  if (state.every(value => !value)) return { kind: "empty" };
  if (state.includes(undefined)) return { kind: "conflict", reason: tf($ => $.book.missingFiles) };
  return layout;
}

export function bookPaths(files: Book): ActiveBookPaths {
  const resolution = resolveBookPaths(path => Object.prototype.hasOwnProperty.call(files, path) ? "file" : undefined);
  if (resolution.kind !== "book") throw Error(resolution.kind === "conflict" ? resolution.reason : tf($ => $.book.bookNotFound));
  return resolution;
}

export type DirectoryKind = "accounts" | "categories";

export type DirectoryEdit =
  | { kind: "add"; directory: DirectoryKind; account: string; name: string; date: string; currencies: string; investment?: boolean; appearance?: Appearance }
  | { kind: "rename"; account: string; name: string; expected: DirectoryMetadata; investment?: boolean; appearance?: Appearance }
  | { kind: "archive"; account: string; archived: boolean; expected: DirectoryMetadata };

export type DirectoryMetadata = Appearance & {
  label: string;
  opened: string | null;
  archived: boolean;
  investment?: boolean;
  declaration?: { path: string; line: number };
};

export const directoryRoots = {
  accounts: ["Assets", "Liabilities"],
  categories: ["Expenses", "Income"],
};

export function availableOn(account: { opened: string | null; closed: string | null; archived: boolean }, date: string) {
  return !account.archived && (!date || (!account.opened || account.opened <= date) && (!account.closed || date <= account.closed));
}

export function shiftDay(date: string, days: number) {
  const shifted = new Date(date);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  const iso = shifted.toISOString().split("T")[0];
  return iso.length === 10 ? iso : undefined;
}

export const reconciliationReasons = {
  opening: { label: "Начальный остаток", account: "Equity:Finance:Opening" },
  unaccounted: { label: "Неучтённое движение", account: "Equity:Finance:Unaccounted" },
  revaluation: { label: "Переоценка инвестиций", account: "Equity:Finance:Revaluation" },
} as const;
export type ReconciliationReason = keyof typeof reconciliationReasons;

export const canonicalOpening = "Equity:Opening-Balances";
export const openingAccounts = [canonicalOpening, reconciliationReasons.opening.account, "Equity:Opening"];
