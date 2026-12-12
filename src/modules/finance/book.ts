import { tf } from "./locale";
export const paths = [
  "main.beancount.md",
  "Finance/accounts.beancount.md",
  "Finance/journal.beancount.md",
  "Finance/prices.beancount.md",
] as const;
export const categoriesPath = "Finance/categories.beancount.md";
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

export const legacyBookPaths: ActiveBookPaths = Object.freeze({
  kind: "book", main: paths[0], accounts: paths[1], journal: paths[2], prices: paths[3], categories: categoriesPath,
});
const nestedFolder = "personal-tools/finance";
const nestedBookPaths: ActiveBookPaths = Object.freeze({
  kind: "book",
  main: `${nestedFolder}/main.beancount.md`,
  accounts: `${nestedFolder}/accounts.beancount.md`,
  journal: `${nestedFolder}/journal.beancount.md`,
  prices: `${nestedFolder}/prices.beancount.md`,
  categories: `${nestedFolder}/categories.beancount.md`,
});

export function bookPathsList({ main, accounts, journal, prices, categories }: ActiveBookPaths) {
  return [main, accounts, journal, prices, categories];
}

export function requiredBookPaths(selected: ActiveBookPaths) {
  const paths = bookPathsList(selected);
  return selected.main === legacyBookPaths.main ? paths.slice(0, -1) : paths;
}

export const nestedBookFilePaths: readonly string[] = Object.freeze(bookPathsList(nestedBookPaths));
export const bookFilePaths: readonly string[] = Object.freeze([...bookPathsList(legacyBookPaths), ...nestedBookFilePaths]);

// A partial book or a folder at a reserved path must never permit setup or writes.
export function resolveBookPaths(kind: (path: string) => "file" | "folder" | undefined): BookPathsResolution {
  const state = new Map(bookFilePaths.map(path => [path, kind(path)]));
  if ([...state.values()].some(value => value === "folder")) return { kind: "conflict", reason: tf($ => $.book.folderAtBookPath) };
  const hasLegacy = bookPathsList(legacyBookPaths).some(path => state.get(path));
  const hasNested = nestedBookFilePaths.some(path => state.get(path));
  if (hasLegacy && hasNested) return { kind: "conflict", reason: tf($ => $.book.multipleLocations) };
  if (!hasLegacy && !hasNested) return { kind: "empty" };
  const selected = hasLegacy ? legacyBookPaths : nestedBookPaths;
  if (requiredBookPaths(selected).some(path => state.get(path) !== "file"))
    return { kind: "conflict", reason: tf($ => $.book.missingFiles) };
  return selected;
}

export function bookPaths(files: Book): ActiveBookPaths {
  const resolution = resolveBookPaths(path => Object.prototype.hasOwnProperty.call(files, path) ? "file" : undefined);
  if (resolution.kind !== "book") throw Error(resolution.kind === "conflict" ? resolution.reason : tf($ => $.book.bookNotFound));
  return resolution;
}

export type DirectoryKind = "accounts" | "categories";
export type DirectoryEdit =
  | { kind: "add"; directory: DirectoryKind; account: string; name: string; date: string; currencies: string; investment?: boolean }
  | { kind: "rename"; account: string; name: string; expected: DirectoryMetadata; investment?: boolean }
  | { kind: "archive"; account: string; archived: boolean; expected: DirectoryMetadata };

export type DirectoryMetadata = {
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

// Historical Sheets imports and older journal entries use these three counterparties.
export const reconciliationReasons = {
  opening: { label: "Начальный остаток", account: "Equity:Finance:Opening" },
  unaccounted: { label: "Неучтённое движение", account: "Equity:Finance:Unaccounted" },
  revaluation: { label: "Переоценка инвестиций", account: "Equity:Finance:Revaluation" },
} as const;
export type ReconciliationReason = keyof typeof reconciliationReasons;

export const canonicalOpening = "Equity:Opening-Balances";
export const openingAccounts = [canonicalOpening, reconciliationReasons.opening.account, "Equity:Opening"];
