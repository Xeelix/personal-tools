import { getLanguage, i18n, type Language } from "../../core/i18n";
import en from "./locales/en";
import ru from "./locales/ru";

declare module "../../core/i18n" {
  interface PersonalToolsResources {
    finance: typeof en;
  }
}

i18n.addResourceBundle("en", "finance", en);
i18n.addResourceBundle("ru", "finance", ru);

export const tf = i18n.getFixedT(null, "finance");

const accountRoots = {
  Assets: "assets",
  Liabilities: "liabilities",
  Equity: "equity",
  Income: "income",
  Expenses: "expenses",
} as const;

export function accountRootLabel(root: string) {
  const key = Object.hasOwn(accountRoots, root) ? accountRoots[root as keyof typeof accountRoots] : undefined;
  return key ? tf($ => $.directory.roots[key]) : root;
}

const reasonKeys = {
  "Начальный остаток": "opening",
  "Неучтённое движение": "unaccounted",
  "Переоценка инвестиций": "revaluation",
} as const;

export function reconciliationLabel(label: keyof typeof reasonKeys) {
  return tf($ => $.reconciliation[reasonKeys[label]]);
}

const locale = { ru: "ru", en: "en-US" } as const;

function localized<T>(create: (locale: string) => T) {
  const cache: Partial<Record<Language, T>> = {};
  return () => {
    const language = getLanguage();
    return cache[language] ??= create(locale[language]);
  };
}

export function dateFormat(options: Intl.DateTimeFormatOptions) {
  const current = localized(locale => new Intl.DateTimeFormat(locale, options));
  return {
    format: (date: Date) => current().format(date),
    formatRange: (start: Date, end: Date) => current().formatRange(start, end),
  };
}

export function numberFormat(options?: Intl.NumberFormatOptions) {
  const current = localized(locale => new Intl.NumberFormat(locale, options));
  return { format: (value: number | bigint) => current().format(value) };
}

export function collator(options: Intl.CollatorOptions) {
  const current = localized(locale => new Intl.Collator(locale, options));
  return { compare: (a: string, b: string) => current().compare(a, b) };
}

export const decimalSeparator = () => getLanguage() === "en" ? "." : ",";
export const groupSeparator = () => getLanguage() === "en" ? "," : "\u00a0";
