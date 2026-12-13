import { PRESET_COLORS } from "../domain/constants";
import { th } from "../locale";
import { keyboardAnchor } from "./controls";

export class ColorMenu {
  close?: () => void;

  open(evt: MouseEvent, current: string, apply: (color: string) => Promise<void>) {
    const anchor = keyboardAnchor(evt);
    const win = anchor?.ownerDocument.defaultView ?? evt.view ?? activeWindow;
    const doc = win.document;
    this.close?.();
    const pop = doc.body.createDiv({ cls: "hg-pop" });
    const close = () => {
      pop.remove();
      doc.removeEventListener("mousedown", outside, true);
      doc.removeEventListener("keydown", key, true);
      win.removeEventListener("pagehide", close);
      this.close = undefined;
    };
    const outside = (event: MouseEvent) => { if (!event.composedPath().includes(pop)) close(); };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      anchor?.focus();
    };
    this.close = close;
    win.addEventListener("pagehide", close);
    doc.addEventListener("mousedown", outside, true);
    doc.addEventListener("keydown", key, true);
    for (const [label, color] of [["default", ""], ...PRESET_COLORS] as const) {
      const on = current === color;
      const row = pop.createEl("button", { cls: "hg-pop-row" + (on ? " is-on" : ""), attr: { type: "button", "aria-pressed": String(on) } });
      row.createSpan({ cls: "hg-pop-sw" }).style.background = color || "var(--interactive-accent)";
      row.createSpan({ cls: "hg-pop-name", text: th($ => $.colors[label]) });
      if (on) row.createSpan({ cls: "hg-pop-check", text: "✓" });
      row.addEventListener("click", () => { close(); void apply(color); });
    }
    const label = pop.createEl("label", { cls: "hg-pop-row", text: th($ => $.colors.custom) });
    const input = label.createEl("input", { type: "color", attr: { "aria-label": th($ => $.colors.custom) } });
    if (/^#[a-f0-9]{6}$/i.test(current)) input.value = current;
    input.addEventListener("change", () => { close(); void apply(input.value); });
    const rect = anchor?.getBoundingClientRect();
    const x = rect?.left ?? (evt.clientX || 80);
    const y = rect?.bottom ?? (evt.clientY || 80);
    pop.style.left = `${Math.max(8, Math.min(x, win.innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(y + 8, win.innerHeight - pop.offsetHeight - 8))}px`;
    if (anchor) (pop.querySelector<HTMLButtonElement>("button.is-on") ?? input).focus();
  }
}
