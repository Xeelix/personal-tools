import { setIcon } from "obsidian";
import { th } from "../locale";
import type { Cb } from "../domain/types";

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
  const more = right.createSpan({ cls: "hg-more", text: "⋯" });
  more.setAttr("aria-label", th($ => $.ui.more));
  more.addEventListener("click", (evt: MouseEvent) => { void opts.onMore?.(evt); });
  stopEditorGrab(more);
}

export function makeColorDot(dot: HTMLElement, opts: { onColor?: Cb<[MouseEvent]> }) {
  if (!opts.onColor) return;
  dot.addClass("is-clickable");
  dot.setAttr("aria-label", th($ => $.colors.change));
  dot.addEventListener("click", (evt: MouseEvent) => { evt.stopPropagation(); void opts.onColor?.(evt); });
  stopEditorGrab(dot);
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
    const moved = drag.moved;
    scroll.classList.remove("is-dragging");
    window.setTimeout(() => { if (drag && drag.moved === moved) drag = null; }, 0);
    if (!moved) drag = null;
  };
  scroll.addEventListener("pointerup", end);
  scroll.addEventListener("pointercancel", () => { drag = null; scroll.classList.remove("is-dragging"); });
  scroll.addEventListener("click", (e) => {
    if (drag && drag.moved) { e.stopPropagation(); e.preventDefault(); }
    drag = null;
  }, true);
}
