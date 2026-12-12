export function pad(n: number) { return String(n).padStart(2, "0"); }

export function fmt(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

export function addDays(d: Date, n: number) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

export function toDate(s: string) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }

export function weekStartOf(d: Date, weekStart: number) {
  return addDays(d, -((d.getDay() - weekStart + 7) % 7));
}

// A week spanning two months belongs to the month containing its middle day.
export function weekMonthKey(ws: Date) { return monthKey(addDays(ws, 3)); }

export function monthKey(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
