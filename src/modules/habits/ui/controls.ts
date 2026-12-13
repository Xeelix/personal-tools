import { setIcon } from "obsidian";
import { th } from "../locale";
import type { CardOpts, Cb } from "../domain/types";

// Paint only this cell; the authoritative refresh recalculates streaks and weekly goals.
export function bindGridCheck(cell: HTMLElement, ds: string, toggle: CardOpts["onToggle"]) {
  if (!toggle) return;
  cell.addClass("is-clickable");
  cell.addEventListener("click", () => {
    if (cell.hasAttribute("aria-busy")) return;
    const on = cell.hasClass("is-on"), rest = cell.hasClass("is-rest");
    cell.setAttr("aria-busy", "true");
    cell.removeClass("is-rest");
    cell.toggleClass("is-on", !on);
    void toggle(ds, !on).then(saved => {
      if (saved) return;
      cell.toggleClass("is-on", on);
      cell.toggleClass("is-rest", rest);
      cell.removeAttribute("aria-busy");
    });
  });
}

export function iconifyNav(root: HTMLElement) {
  for (const b of root.querySelectorAll(".hg-yearbtn")) {
    const t = (b.textContent ?? "").trim();
    if (t !== "‹" && t !== "›") continue;
    (b as HTMLElement).empty();
    setIcon(b as HTMLElement, t === "‹" ? "chevron-left" : "chevron-right");
  }
}

export function addMoreButton(head: HTMLElement, opts: { onMore?: Cb<[MouseEvent]> }) {
  if (!opts.onMore) return;
  const right = head.createDiv({ cls: "hg-headright" });
  const kids = [...head.children].filter((c) => c !== right && !c.classList.contains("hg-title"));
  for (const k of kids) right.appendChild(k);
  cardButton(right, "hg-more", th($ => $.ui.more), opts.onMore, "⋯");
}

export function keyboardAnchor(evt: MouseEvent) {
  return evt.detail === 0 ? (evt.target as HTMLElement | null)?.closest("button") : null;
}

export function cardButton(parent: HTMLElement, cls: string, label: string, action: NonNullable<Cb<[MouseEvent]>>, text = "") {
  const button = parent.createEl("button", { cls, text, attr: { type: "button", "aria-label": label } });
  button.addEventListener("click", evt => {
    evt.stopPropagation();
    void action(evt);
  });
  stopEditorGrab(button);
}

export function makeColorDot(title: HTMLElement, done: boolean, onColor: Cb<[MouseEvent]>) {
  const cls = done ? "hg-dot is-done" : "hg-dot";
  if (onColor) cardButton(title, cls + " is-clickable", th($ => $.colors.change), onColor);
  else title.createSpan({ cls });
}

// Keep Live Preview clicks from reaching the editor and opening the code block.
export function stopEditorGrab(el: HTMLElement) {
  el.addEventListener("mousedown", (e: MouseEvent) => e.stopPropagation());
}

export function enableHorizontalScroll(scroll: HTMLElement) {
  scroll.addEventListener("wheel", (e) => {
    const max = scroll.scrollWidth - scroll.clientWidth;
    if (max <= 0 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    if ((e.deltaY < 0 && scroll.scrollLeft <= 0) || (e.deltaY > 0 && scroll.scrollLeft >= max - 1)) return;
    e.preventDefault();
    scroll.scrollLeft += e.deltaY;
  }, { passive: false });

  let drag: { x: number; left: number; moved: boolean; id: number } | null = null;
  scroll.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || scroll.scrollWidth <= scroll.clientWidth) return;
    drag = { x: e.clientX, left: scroll.scrollLeft, moved: false, id: e.pointerId };
  });
  scroll.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 4) {
      drag.moved = true;
      scroll.addClass("is-dragging");
      try { scroll.setPointerCapture(drag.id); } catch { /* pointer already released */ }
    }
    if (drag.moved) scroll.scrollLeft = drag.left - dx;
  });
  const end = () => {
    if (!drag) return;
    const ended = drag;
    scroll.classList.remove("is-dragging");
    if (!ended.moved) drag = null;
    else scroll.win.setTimeout(() => { if (drag === ended) drag = null; }, 0);
  };
  scroll.addEventListener("pointerup", end);
  scroll.addEventListener("pointercancel", () => { drag = null; scroll.classList.remove("is-dragging"); });
  scroll.addEventListener("click", (e) => {
    if (drag && drag.moved) { e.stopPropagation(); e.preventDefault(); }
    drag = null;
  }, true);
}
