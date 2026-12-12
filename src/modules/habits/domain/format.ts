import { UNIT_HOURS, WD_ORDER } from "./constants";
import { dayName, th, unitLabel } from "../locale";

export function daysLabel(days?: number[] | null) { return WD_ORDER.filter((d) => (days || []).includes(d)).map(dayName).join("·"); }

export function splitHM(h: number): [number, number] {
  const mins = Math.round(h * 60);
  return [Math.floor(mins / 60), mins % 60];
}

export function fmtDur(h: number) {
  const [H, M] = splitHM(h);
  if (!H && !M) return th($ => $.units.minutesDuration, { minutes: 0 });
  return [H ? th($ => $.units.hoursDuration, { hours: H }) : "", M ? th($ => $.units.minutesDuration, { minutes: M }) : ""].filter(Boolean).join(" ");
}

export function fmtDurShort(h: number) {
  const [H, M] = splitHM(h);
  const hLabel = H ? th($ => $.units.hoursShort, { hours: H }) : "";
  return hLabel + (M || !H ? th($ => $.units.minutesShort, { minutes: M }) : "");
}

export function fmtQty(v: number, unit: string) {
  if (unit === UNIT_HOURS) return fmtDur(v);
  const rounded = Math.round(v * 10) / 10;
  return [fmtNum(rounded), unitLabel(unit, rounded)].filter(Boolean).join(" ");
}

export function fmtQtyShort(v: number, unit: string) { return unit === UNIT_HOURS ? fmtDurShort(v) : fmtNum(Math.round(v * 10) / 10); }

export function fmtNum(n: number) { return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ""); }
