import { fmt } from "../../domain/dates";

export const gridKey = (name: string, start: Date, end: Date) => JSON.stringify([name, fmt(start), fmt(end)]);

export function markDateFocus(cell: HTMLElement, date: string, selected?: string) {
  if (date === selected) {
    cell.classList.add("is-date-focus");
    cell.dataset.focusDay = date;
  }
}

export function positionDateFocus(scroll: HTMLElement, previous?: number) {
  if (previous !== undefined) scroll.scrollLeft = previous;
  const selected = scroll.querySelector<HTMLElement>("[data-focus-day]");
  if (!selected || !scroll.clientWidth) return false;
  const viewport = scroll.getBoundingClientRect(), cell = selected.getBoundingClientRect();
  const start = viewport.left + 4, end = viewport.left + scroll.clientWidth - 4;
  if (cell.left < start) scroll.scrollLeft -= start - cell.left;
  else if (cell.right > end) scroll.scrollLeft += cell.right - end;
  return true;
}
