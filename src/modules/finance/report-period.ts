export type DateRange = { from: string; through: string };

export function localDate(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export type ReportPeriod = "week" | "month";

// today is the vault user's local calendar date. UTC arithmetic on that date
// avoids changes in day length across daylight-saving transitions.
export function periodStart(today: string, period: ReportPeriod): string {
  if (period === "month") return today.slice(0, 7) + "-01";
  const start = new Date(today + "T00:00:00Z");
  const daysSinceMonday = (start.getUTCDay() + 6) % 7;
  start.setUTCDate(start.getUTCDate() - daysSinceMonday);
  return start.toISOString().slice(0, 10);
}

export type QuickPeriod = "today" | "yesterday" | "twoDays" | "sevenDays";

export function quickReportRange(today: string, preset: QuickPeriod): DateRange {
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - { today: 0, yesterday: 1, twoDays: 1, sevenDays: 6 }[preset]);
  const from = start.toISOString().slice(0, 10);
  return { from, through: preset === "yesterday" ? from : today };
}

// month is a calendar month (YYYY-MM) no later than the month of today.
export function monthReportRange(today: string, month: string): { from: string; through: string } {
  const from = month + "-01";
  if (today.startsWith(month)) return { from, through: today };
  const end = new Date(from + "T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { from, through: end.toISOString().slice(0, 10) };
}
