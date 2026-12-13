import { tf } from "../locale";
import { type App, Modal, setIcon } from "obsidian";
import { quickReportRange, type DateRange } from "../domain/report-period";

type Draft = { endEdited: boolean; month?: string };
export interface OverviewSelection {
  month?: string;
  custom?: DateRange;
  draft?: Draft;
}

export function renderOverviewRange(app: App, parent: HTMLElement, id: string, selection: OverviewSelection, repaint: () => void, currentDay: () => string) {
  const anchor = parent.createDiv({ cls: "finance-range-anchor" });
  const trigger = anchor.createEl("button", { cls: "finance-control finance-home-range", type: "button",
    attr: { "aria-controls": id, "aria-haspopup": "dialog", "data-range-control": "toggle" } });
  const caption = trigger.createSpan({ attr: { "aria-live": "polite" } });
  setIcon(trigger.createSpan({ cls: "finance-action-icon", attr: { "aria-hidden": "true" } }), "chevron-down");
  const popup = createDiv({ cls: "finance-overview-period", attr: { id } });
  const modes = parent.createDiv({ cls: "finance-display-period" });
  const shortcuts = popup.createDiv({ cls: "finance-range-actions" });
  const months = popup.createDiv();
  const form = popup.createEl("form", { cls: "finance-range-panel", attr: { "aria-label": tf($ => $.dashboard.period.customRangeLabel) } });
  form.noValidate = true; // Report errors as text, including on mobile.
  const field = (title: string, key: keyof DateRange) => {
    return form.createEl("label", { text: title }).createEl("input", {
      type: "date", attr: { name: key, "data-range-control": key, required: "" },
    });
  };
  const from = field(tf($ => $.dashboard.period.fromDate), "from");
  const through = field(tf($ => $.dashboard.period.throughDate), "through");
  const status = form.createDiv({ attr: { role: "status" } });
  const actions = form.createDiv({ cls: "finance-range-actions" });
  const cancel = actions.createEl("button", { text: tf($ => $.actions.cancel), attr: { type: "button", "data-range-control": "cancel" } });
  actions.createEl("button", { text: tf($ => $.actions.apply), cls: "mod-cta", attr: { type: "submit", "data-range-control": "apply" } });
  let paintMonth: (() => void) | undefined;
  let dialog: Modal | undefined;
  let activeRange: DateRange;
  const open = () => {
    if (dialog || !selection.draft) return;
    const modal = new Modal(app);
    dialog = modal;
    modal.modalEl.addClass("finance-range-modal");
    modal.setTitle(tf($ => $.dashboard.period.title));
    modal.contentEl.append(popup);
    modal.onClose = () => {
      popup.remove();
      if (dialog !== modal) return; // Parked during a tab switch or read error.
      dialog = undefined;
      selection.draft = undefined;
      trigger.setAttribute("aria-expanded", "false");
      trigger.focus({ preventScroll: true });
    };
    trigger.setAttribute("aria-expanded", "true");
    trigger.focus({ preventScroll: true });
    modal.open();
    shortcuts.querySelector("button")?.focus({ preventScroll: true });
  };
  const suspend = () => {
    const parked = dialog;
    dialog = undefined;
    parked?.close();
    trigger.setAttribute("aria-expanded", "false");
  };
  const close = () => {
    if (dialog) dialog.close();
    else selection.draft = undefined;
  };
  const commit = (range: DateRange) => {
    selection.custom = range;
    close();
    repaint();
  };
  trigger.onclick = () => {
    if (dialog) return close();
    if (selection.draft) return open();
    selection.draft = { endEdited: !!selection.custom };
    from.value = activeRange.from;
    through.value = activeRange.through;
    status.empty();
    paintMonth?.();
    open();
  };
  cancel.onclick = close;
  form.oninput = event => {
    const draft = selection.draft;
    if (!draft) return;
    if (event.target === through) draft.endEdited = true;
    if (event.target === from && !draft.endEdited) through.value = from.value;
    status.empty();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!selection.draft) return;
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    const error = ![from, through].every(input => input.validity.valid && iso.test(input.value))
      ? tf($ => $.dashboard.period.invalidDates)
      : from.value > through.value ? tf($ => $.dashboard.period.reversedRange) : undefined;
    if (error) { status.setText(error); return; }
    commit({ from: from.value, through: through.value });
  };
  for (const [title, preset] of [[tf($ => $.dashboard.period.today), "today"], [tf($ => $.dashboard.period.yesterday), "yesterday"],
    [tf($ => $.dashboard.period.last2Days), "twoDays"], [tf($ => $.dashboard.period.last7Days), "sevenDays"]] as const) {
    shortcuts.createEl("button", { text: title, attr: { type: "button", "data-range-control": preset } }).onclick =
      () => commit(quickReportRange(currentDay(), preset));
  }
  trigger.setAttribute("aria-expanded", "false");
  const paint = (range: DateRange, label: string, fullLabel: string) => {
    activeRange = range;
    if (caption.textContent !== label) caption.setText(label);
    trigger.setAttribute("aria-label", tf($ => $.dashboard.period.choose, { period: fullLabel }));
  };
  return { anchor, popup, open, trigger, modes, months, paint, close, suspend, setMonthPainter: (paint: () => void) => { paintMonth = paint; } };
}
