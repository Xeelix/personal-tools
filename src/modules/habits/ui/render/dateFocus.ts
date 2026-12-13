import { fmt } from "../../domain/dates";

export const gridKey = (name: string, start: Date, end: Date) => JSON.stringify([name, fmt(start), fmt(end)]);

export function layoutCalendar(scroll: HTMLElement, position: "today" | "start" | "end" | "today-or-end", previous?: number) {
  scroll.win.requestAnimationFrame(() => {
    if (!scroll.isConnected) return;
    scroll.toggleClass("is-overflow", scroll.scrollWidth > scroll.clientWidth + 1);
    if (positionDateFocus(scroll, previous) || previous !== undefined) return;
    const today = scroll.querySelector(".is-today")?.parentElement;
    if (position === "start") scroll.scrollLeft = 0;
    else if (position === "end" || (!today && position === "today-or-end")) scroll.scrollLeft = scroll.scrollWidth;
    else scroll.scrollLeft = today ? Math.max(0, today.offsetLeft - scroll.clientWidth + 40) : 0;
  });
}

export function markDateFocus(cell: HTMLElement, date: string, selected?: string) {
  if (date === selected) {
    cell.classList.add("is-date-focus");
    cell.dataset.focusDay = date;
  }
}

function positionDateFocus(scroll: HTMLElement, previous?: number) {
  if (previous !== undefined) scroll.scrollLeft = previous;
  const selected = scroll.querySelector<HTMLElement>("[data-focus-day]");
  if (!selected || !scroll.clientWidth) return false;
  const viewport = scroll.getBoundingClientRect(), cell = selected.getBoundingClientRect();
  const start = viewport.left + 4, end = viewport.left + scroll.clientWidth - 4;
  if (cell.left < start) scroll.scrollLeft -= start - cell.left;
  else if (cell.right > end) scroll.scrollLeft += cell.right - end;
  return true;
}
