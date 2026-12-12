import type { DateStr, Habit, RoutineInfo, RoutineOpts } from "../../domain/types";
import { dayName, th } from "../../locale";
import { addDays, fmt } from "../../domain/dates";
import { makeColorDot, stopEditorGrab } from "../controls";
import { routineAsHabit, routineDay, routineStats } from "../../domain/routines";
import { compactGrid } from "./compact";
import { weekCellsOf } from "./today";

type Stats = ReturnType<typeof routineStats>;

const md = (ds: DateStr) => [ds.slice(5, 7), ds.slice(8, 10)];

export function routineGridBody(card: HTMLElement, r: RoutineInfo, kids: Habit[], st: Stats, o: RoutineOpts) {
  const n = kids.length;
  const todayStr = fmt(o.today);
  compactGrid(card, routineAsHabit(r, st.entries), {
    ...o,
    cellLabel: (ds: DateStr) => {
      const { done, total } = routineDay(kids, ds, todayStr);
      const [m, d] = md(ds);
      return total ? th($ => $.routine.dateProgress, { month: m, day: d, done, total }) : th($ => $.record.dateStatus, { month: m, day: d, status: th($ => $.record.notLogged) });
    },
  });
  const rs = fmt(o.rangeStart), re = fmt(o.rangeEnd);
  let fullDays = 0;
  for (const ds of st.full) if (ds >= rs && ds <= re) fullDays++;
  const foot = card.createDiv({ cls: "hg-rfoot" });
  const lg = foot.createDiv({ cls: "hg-rlegend" });
  lg.createSpan({ text: `0/${n}` });
  for (const lv of [0, 34, 56, 100]) lg.createSpan({ cls: "hg-rlv" }).style.setProperty("--hg-level", `${lv}%`);
  lg.createSpan({ text: `${n}/${n}` });
  lg.createSpan({ cls: "hg-rnote", text: th($ => $.routine.shadeHint) });
  foot.createSpan({ cls: "hg-rtotal", text: th($ => $.routine.rangeDone, { range: o.rangeText ?? "", count: fullDays }) });
}

export function renderRoutineCard(parent: HTMLElement, r: RoutineInfo, kids: Habit[], o: RoutineOpts) {
  const { today, weekStart } = o;
  const todayStr = fmt(today);
  const n = kids.length;
  const st = routineStats(kids, today);
  const allDone = st.todayTotal > 0 && st.todayDone >= st.todayTotal;
  const card = parent.createDiv({ cls: "hg-card hg-compact is-measure hg-routine" });
  if (o.color) card.style.setProperty("--hg-on", o.color);

  const head = card.createDiv({ cls: "hg-head hg-head-open" });
  const title = head.createDiv({ cls: "hg-title" });
  const dot = title.createSpan({ cls: "hg-dot" + (allDone ? " is-done" : "") });
  makeColorDot(dot, o);
  title.createSpan({ cls: "hg-name", text: r.name });
  title.createSpan({ cls: "hg-rtag", text: th($ => $.routine.summary, { count: n }) });
  const right = head.createDiv({ cls: "hg-headright" });
  if (st.todayTotal) right.createSpan({ cls: "hg-goal" + (allDone ? " is-done" : ""), text: th($ => $.routine.todayProgress, { done: st.todayDone, total: st.todayTotal }) });
  if (o.onMore) {
    const more = right.createSpan({ cls: "hg-more hg-more-lg", text: "⋯" });
    more.setAttr("aria-label", th($ => $.ui.more));
    more.addEventListener("click", (evt: MouseEvent) => { evt.stopPropagation(); void o.onMore?.(evt); });
    stopEditorGrab(more);
  }
  right.createSpan({ cls: "hg-chev", text: "›" });
  head.setAttr("aria-label", th($ => $.habit.open, { name: r.name }));
  head.addEventListener("click", () => { void o.onOpen?.(); });
  stopEditorGrab(head);

  if (!n) {
    card.createDiv({ cls: "hg-rempty", text: th($ => $.routine.emptyHint) });
  } else {
    routineGridBody(card, r, kids, st, o);
    card.createDiv({ cls: "hg-rsep" });
    const bar = card.createDiv({ cls: "hg-rkbar" });
    const fold = bar.createDiv({ cls: "hg-rkfold", text: `${th($ => $.routine.habitsHeading, { count: n })} ${o.folded ? "▾" : "▴"}` });
    fold.setAttr("aria-label", o.folded ? th($ => $.ui.expand) : th($ => $.ui.collapse));
    fold.addEventListener("click", () => { void o.onFold?.(!o.folded); });
    stopEditorGrab(fold);
    if (!o.folded) {
      const days = [6, 5, 4, 3, 2, 1, 0].map((i) => addDays(today, -i));
      const dh = bar.createDiv({ cls: "hg-rkdays" });
      for (const d of days) dh.createSpan({ cls: "hg-rkday" + (fmt(d) === todayStr ? " is-today" : ""), text: dayName(d.getDay()) });
      dh.createSpan({ cls: "hg-rkcount" });
      const list = card.createDiv({ cls: "hg-rklist" });
      for (const h of kids) {
        const row = list.createDiv({ cls: "hg-rkrow" });
        const name = row.createDiv({ cls: "hg-rkname" });
        name.createSpan({ cls: "hg-rkdot" });
        name.createSpan({ text: h.name });
        name.setAttr("aria-label", th($ => $.habit.open, { name: h.name }));
        name.addEventListener("click", () => o.onKid(h));
        stopEditorGrab(name);
        const cellsEl = row.createDiv({ cls: "hg-rkcells" });
        const cells = weekCellsOf(h, days, todayStr, weekStart);
        for (const c of cells) {
          const el = cellsEl.createDiv({ cls: `hg-rkcell is-${c.state}` + (c.ds === todayStr ? " is-todaycell" : "") });
          el.setAttr("aria-label", `${h.name} · ${c.ds}`);
          if (c.state !== "future" && c.state !== "off") { el.addClass("is-clickable"); el.addEventListener("click", () => { void o.onCell(h, c.ds); }); }
          stopEditorGrab(el);
        }
        cellsEl.createSpan({ cls: "hg-rkcount", text: `${cells.filter((c) => c.state === "on").length}/7` });
      }
    }
  }
  if (o.onAdd) {
    const add = card.createDiv({ cls: "hg-radd", text: th($ => $.routine.addHabit) });
    add.setAttr("aria-label", th($ => $.routine.addToThis));
    add.addEventListener("click", () => { void o.onAdd?.(); });
    stopEditorGrab(add);
  }
  return card;
}
