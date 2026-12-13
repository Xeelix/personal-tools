import { pad } from "./domain/dates";
import { i18n } from "../../core/i18n";
import { UNIT_HOURS, UNIT_MINUTES, UNIT_PAGES } from "./domain/constants";
import en from "./locales/en";
import ru from "./locales/ru";

declare module "../../core/i18n" {
  interface PersonalToolsResources {
    habits: typeof en;
  }
}

i18n.addResourceBundle("en", "habits", en);
i18n.addResourceBundle("ru", "habits", ru);

export const th = i18n.getFixedT(null, "habits");

export function dateParts(date: Date) {
  return { month: pad(date.getMonth() + 1), day: pad(date.getDate()) };
}

const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;

export function dayName(day: number) { return th($ => $.weekdays[weekdays[day]]); }
export function monthName(month: number) { return th($ => $.months[months[month - 1]]); }

export function dateLabel(date: Date, style: "short" | "weekday" | "full" = "short") {
  const { month, day } = dateParts(date);
  if (style === "full") return th($ => $.calendar.dateFull, { year: date.getFullYear(), month, day, weekday: dayName(date.getDay()) });
  if (style === "weekday") return th($ => $.calendar.dateWeekday, { month, day, weekday: dayName(date.getDay()) });
  return th($ => $.calendar.dateShort, { month, day });
}

export function weekRangeLabel(start: Date, end: Date) {
  const crossesYear = start.getFullYear() !== end.getFullYear();
  const endpoint = (date: Date) => dateLabel(date) + (crossesYear ? `.${date.getFullYear()}` : "");
  return th($ => $.calendar.weekRange, { start: endpoint(start), end: endpoint(end) });
}

export function monthlyAmountGoal(month: string, goal: string, count: number) {
  return count ? th($ => $.goals.monthDailyWeekly, { month, goal, count }) : th($ => $.goals.monthDaily, { month, goal });
}

// Built-in units have stable English storage values. Custom units are displayed verbatim.
export function unitLabel(unit: string, value?: number) {
  if (unit === UNIT_HOURS) return th($ => $.units.hours);
  if (unit === UNIT_MINUTES) return th($ => $.units.minutes);
  if (unit === UNIT_PAGES) return th($ => $.units.pageLabel, { count: value ?? 2 });
  if (unit === "km") return th($ => $.units.kilometers);
  return unit;
}

export function trackerRange(start: Date, end: Date, currentYear: number) {
  const same = start.getMonth() === end.getMonth();
  const locale = i18n.language.startsWith("ru") ? "ru" : "en-GB";
  const label = (day: Date, month: boolean, year: boolean) => day.toLocaleDateString(locale, {
    day: "numeric", month: month ? (same ? "long" : "short") : undefined, year: year ? "numeric" : undefined,
  }).replace(/ г\.$/, "").replace(".", "");
  const cross = start.getFullYear() !== end.getFullYear();
  return label(start, !same, cross) + (same ? "–" : " – ") + label(end, true, cross || end.getFullYear() !== currentYear);
}
