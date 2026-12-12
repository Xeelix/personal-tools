import { tf } from "../locale";
import { monthReportRange, periodStart, type DateRange, type ReportPeriod } from "./report-period";

const views = ["overview", "net-worth", "expenses", "history", "accounts", "cash-flow"] as const;
type WidgetPeriod = ReportPeriod | `${number}-${number}`;

export interface WidgetOptions {
  view: typeof views[number];
  period: WidgetPeriod;
  limit: number;
  compact: boolean;
}

/** The block accepts four scalar options, one `key: value` per line. */
export function parseFinanceWidget(source: string): WidgetOptions {
  const options: WidgetOptions = { view: "overview", period: "month", limit: 5, compact: true };
  const seen = new Set<string>();
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    if (!raw.trim()) continue;
    const match = /^\s*([a-z][\w-]*)\s*:\s*(.*?)\s*$/.exec(raw);
    if (!match) throw Error(tf($ => $.widget.invalidLine, { line: index + 1 }));
    const [, key, value] = match;
    if (seen.has(key)) throw Error(tf($ => $.widget.duplicateOption, { key }));
    seen.add(key);
    switch (key) {
      case "view": {
        const view = views.find(candidate => candidate === value);
        if (!view) throw Error(tf($ => $.widget.invalidView, { views: views.join(", ") }));
        options.view = view;
        break;
      }
      case "period":
        if (value === "week" || value === "month") options.period = value;
        else if (/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)) options.period = value as WidgetPeriod;
        else throw Error(tf($ => $.widget.invalidPeriod));
        break;
      case "limit":
        if (!/^(?:[1-9]\d?|100)$/.test(value)) throw Error(tf($ => $.widget.invalidLimit));
        options.limit = Number(value);
        break;
      case "compact":
        if (value !== "true" && value !== "false") throw Error(tf($ => $.widget.invalidCompact));
        options.compact = value === "true";
        break;
      default:
        throw Error(tf($ => $.widget.unknownOption, { key }));
    }
  }
  return options;
}

export function widgetRange(period: WidgetPeriod, today: string): DateRange {
  if (period === "week" || period === "month") return { from: periodStart(today, period), through: today };
  if (period > today.slice(0, 7)) throw Error(tf($ => $.widget.futurePeriod, { period }));
  return monthReportRange(today, period);
}
