import { Modal } from "obsidian";
import type { App } from "obsidian";
import { th } from "../../locale";

export interface ItemsModalOptions {
  title: string;
  known: string[];
  lastAmount: Map<string, string>;
  selected: { name: string; amount: string }[];
  hasRecord: boolean;
  onSubmit: (items: string[]) => void | Promise<void>;
  onClear: () => void | Promise<void>;
  onHide?: (name: string, done: () => void) => void;
}

export class ItemsModal extends Modal {
  private o: ItemsModalOptions;
  constructor(app: App, o: ItemsModalOptions) {
    super(app);
    this.o = o;
  }
  onOpen() {
    const { contentEl } = this;
    const { title, known, lastAmount, selected, hasRecord, onSubmit, onClear, onHide } = this.o;
    contentEl.addClass("hg-nh");
    this.titleEl.setText(title);
    contentEl.createEl("p", { cls: "hg-modal-desc", text: th($ => $.items.selectHint) });
    const on = new Map<string, string>(selected.map((s) => [s.name, s.amount]));
    const names = [...new Set([...known, ...on.keys()])];
    const box = contentEl.createDiv({ cls: "hg-items-pick" });
    const draw = () => {
      box.empty();
      for (const name of names) {
        const row = box.createDiv({ cls: "hg-items-row" });
        const chip = row.createEl("button", { cls: "hg-nh-chip" + (on.has(name) ? " is-on" : ""), text: name });
        chip.addEventListener("click", () => {
          if (on.has(name)) on.delete(name); else on.set(name, "");
          draw();
        });
        if (!on.has(name) && onHide) {
          const x = row.createEl("button", { cls: "hg-items-x", text: "×" });
          x.setAttr("aria-label", th($ => $.items.removeSuggestion));
          x.addEventListener("click", () => onHide(name, () => { names.splice(names.indexOf(name), 1); draw(); }));
        }
        if (on.has(name)) {
          const amt = row.createEl("input", { type: "text", cls: "hg-modal-input hg-items-amt", attr: { placeholder: lastAmount.get(name) || th($ => $.items.amountExample) } });
          amt.value = on.get(name) ?? "";
          amt.addEventListener("input", () => on.set(name, amt.value));
        }
      }
    };
    draw();
    const row = contentEl.createDiv({ cls: "hg-modal-row" });
    const input = row.createEl("input", { type: "text", cls: "hg-modal-input", attr: { placeholder: th($ => $.items.nameExample) } });
    const add = () => {
      const v = input.value.trim().replace(/[,，、]/g, " ");
      if (!v) return;
      if (!names.includes(v)) names.push(v);
      if (!on.has(v)) on.set(v, "");
      input.value = "";
      draw();
    };
    row.createEl("button", { text: th($ => $.ui.add) }).addEventListener("click", add);
    const submit = () => {
      add();
      const items = [...on].map(([n, a]) => {
        const amount = a.trim().replace(/[,，、]/g, " ");
        return amount ? `${n} ${amount}` : n;
      });
      this.close();
      void onSubmit(items);
    };
    // WebKit can dispatch compositionend just before the confirming Enter.
    let compositionEnd = -Infinity;
    input.addEventListener("compositionend", event => { compositionEnd = event.timeStamp; });
    input.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.isComposing || e.timeStamp - compositionEnd < 30) return;
      e.preventDefault();
      if (input.value.trim()) add(); else submit();
    });
    const btns = contentEl.createDiv({ cls: "hg-modal-btns" });
    if (hasRecord) btns.createEl("button", { cls: "mod-warning", text: th($ => $.record.deleteDay) }).addEventListener("click", () => { this.close(); void onClear(); });
    btns.createEl("button", { text: th($ => $.ui.cancel) }).addEventListener("click", () => this.close());
    btns.createEl("button", { cls: "mod-cta", text: th($ => $.ui.save) }).addEventListener("click", submit);
    input.focus();
  }
  onClose() { this.contentEl.empty(); }
}
