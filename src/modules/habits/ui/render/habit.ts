import { renderAnnual } from "./annual";
import type { CardOpts } from "../../domain/types";
import { monthName, th } from "../../locale";
import { addDays, toDate, weekStartOf } from "../../domain/dates";
import { computeStats, computeWeeklyStats, freqOfWeek } from "../../domain/stats";
import { addMoreButton, makeColorDot, stopEditorGrab } from "../controls";
import { renderChallenge } from "./challenge";
import { renderMeasured } from "./measured";
import { renderWeekTop } from "./weekTop";
import { modeTabs, renderPeriodView } from "./periodView";

export function renderHabit(parent: HTMLElement, name: string, set: Set<string>, opts: CardOpts): HTMLElement {
  if (opts.period && !opts.measure) return renderChallenge(parent, name, set, opts);
  if (opts.measure) return renderMeasured(parent, name, opts.entries || new Map<string, number>(), opts);
  const today = opts.today || new Date();
  const weekStart = opts.weekStart ?? 1;
  const firstRecord = set.size ? [...set].sort()[0] : null;
  const year = opts.range === "year" ? (opts.year || today.getFullYear()) : null;
  const freqOf = (ws: Date) => freqOfWeek(opts.freqs, ws);
  const goal = freqOf(weekStartOf(today, weekStart));
  const wst = goal ? computeWeeklyStats(set, today, freqOf, weekStart) : null;
  const dst = goal ? null : computeStats(set, today);
  const st = wst ?? dst!;


  const card = parent.createDiv({ cls: "hg-card" });
  if (opts.color) card.style.setProperty("--hg-on", opts.color);

  const head = card.createDiv({ cls: "hg-head" });
  const title = head.createDiv({ cls: "hg-title" });
  makeColorDot(title, st.doneToday, opts.onColor);
  title.createSpan({ cls: "hg-name", text: name });
  const chip = head.createSpan({
    cls: "hg-goal" + (goal && wst?.weekDone ? " is-done" : "") + (opts.onGoals ? " is-clickable" : ""),
    text: goal ? th($ => $.goals.monthWeekly, { month: monthName(today.getMonth() + 1), count: goal }) + (wst?.weekDone ? " ✓" : "") : th($ => $.goals.daily),
  });
  if (opts.onGoals) {
    chip.setAttr("aria-label", th($ => $.goals.setMonthly));
    chip.addEventListener("click", () => { void opts.onGoals?.(today.getFullYear()); });
    stopEditorGrab(chip);
  }
  addMoreButton(head, opts);

  const stats = card.createDiv({ cls: "hg-stats" });
  const stat = (value: number | string, unit: string, label: string, accent?: boolean) => {
    const box = stats.createDiv({ cls: "hg-stat" + (accent ? " is-accent" : "") });
    const v = box.createDiv({ cls: "hg-stat-value" });
    v.createSpan({ text: String(value) });
    v.createSpan({ cls: "hg-stat-unit", text: unit });
    box.createDiv({ cls: "hg-stat-label", text: label });
  };
  if (wst) {
    stat(wst.current, th($ => $.units.weeks), th($ => $.stats.weeklyStreak), wst.current > 0);
    stat(wst.longest, th($ => $.units.weeks), th($ => $.stats.bestWeeklyStreak));
    stat(wst.thisCount, `/${goal}`, th($ => $.calendar.thisWeek), wst.weekDone);
    stat(wst.total, th($ => $.units.times), th($ => $.stats.overall));
  } else if (dst) {
    stat(dst.current, th($ => $.units.days), th($ => $.stats.streak), dst.current > 0);
    stat(dst.longest, th($ => $.units.days), th($ => $.stats.bestStreak));
    stat(dst.monthDone, `/${dst.monthDays}`, th($ => $.calendar.thisMonth));
    stat(dst.total, th($ => $.units.times), th($ => $.stats.overall));
  }

  renderWeekTop(card, {
    ...opts, kind: "check", today, weekStart, freqOf,
    value: (ds: string) => (set.has(ds) ? 1 : 0),
    hit: (ds: string) => set.has(ds),
    onTap: opts.onToggle ? (ds: string) => opts.onToggle?.(ds, !set.has(ds)) : null,
  });

  if (year && opts.mode === "month") {
    renderPeriodView(card, {
      ...opts, kind: "check", today, weekStart, freqOf,
      value: (ds: string) => (set.has(ds) ? 1 : 0),
      hit: (ds: string) => set.has(ds),
      onCell: opts.onSelect ? (ds: string) => opts.onSelect?.(ds) : opts.onToggle ? (ds: string) => opts.onToggle?.(ds, !set.has(ds)) : null,
    });
    return card;
  }

  if (year) {
    const bar = card.createDiv({ cls: "hg-yearbar" });
    const nav = bar.createDiv({ cls: "hg-yearnav" });
    const btn = (label: string, aria: string, target: number, enabled: boolean) => {
      const b = nav.createEl("button", { cls: "hg-yearbtn", text: label });
      b.setAttr("aria-label", aria);
      stopEditorGrab(b);
      if (!enabled) b.addClass("is-disabled");
      else if (opts.onYear) b.addEventListener("click", () => { void opts.onYear?.(target); });
    };
    if (!opts.yearFixed) btn("‹", th($ => $.calendar.previousYear), year - 1, true);
    nav.createSpan({ cls: "hg-year", text: `${year}` });
    if (!opts.yearFixed) {
      const isNow = year >= today.getFullYear();
      btn("›", th($ => $.calendar.nextYear), year + 1, !isNow);
      const back = nav.createSpan({ cls: "hg-yearbtn hg-thisyear" + (isNow ? " is-ghost" : ""), text: th($ => $.calendar.thisYear) });
      if (!isNow) back.addEventListener("click", () => { void opts.onYear?.(today.getFullYear()); });
      stopEditorGrab(back);
    }
    const prefix = `${year}-`;
    let yearCount = 0;
    for (const d of set) if (d.startsWith(prefix)) yearCount++;
    const right = bar.createDiv({ cls: "hg-barright" });
    right.createSpan({ cls: "hg-yearsum", text: th($ => $.stats.yearCount, { year, count: yearCount }) });
    if (opts.onMode) modeTabs(right, "year", opts.onMode);
  }

  let start: Date;
  let end: Date;
  if (year) {
    start = new Date(year, 0, 1);
    end = new Date(year, 11, 31);
  } else {
    start = addDays(weekStartOf(today, weekStart), -(Math.max(4, opts.weeks || 20) - 1) * 7);
    if (opts.range === "all" && firstRecord && toDate(firstRecord) < start) start = weekStartOf(toDate(firstRecord), weekStart);
    end = today;
  }
  renderAnnual(card, start, end, set, opts);
  return card;
}
