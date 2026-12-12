import { tf } from "../locale";
import { setIcon } from "obsidian";
import { quickReportRange, type DateRange } from "../domain/report-period";

type Draft = DateRange & { endEdited: boolean; error?: string; month?: string };
export interface OverviewSelection {
  month?: string;
  custom?: DateRange;
  draft?: Draft;
}

export function renderOverviewRange(parent: HTMLElement, id: string, selection: OverviewSelection, repaint: () => void, currentDay: () => string) {
  const anchor = parent.createDiv({ cls: "finance-range-anchor" });
  const trigger = anchor.createEl("button", { cls: "finance-control finance-home-range", type: "button",
    attr: { "aria-controls": id, "data-range-control": "toggle" } });
  const caption = trigger.createSpan({ attr: { "aria-live": "polite" } });
  setIcon(trigger.createSpan({ cls: "finance-action-icon", attr: { "aria-hidden": "true" } }), "chevron-down");
  const popup = anchor.createDiv({ cls: "finance-popup finance-overview-period", attr: { id } });
  popup.createEl("h3", { text: tf($ => $.dashboard.period.title) });
  const modes = popup.createDiv({ cls: "finance-range-actions finance-display-period" });
  const shortcuts = popup.createDiv({ cls: "finance-range-actions" });
  const months = popup.createDiv();
  const manual = popup.createEl("details");
  manual.createEl("summary", { text: tf($ => $.dashboard.period.customDates), cls: "finance-control finance-range-manual", attr: { "data-range-control": "manual" } });
  const form = manual.createEl("form", { cls: "finance-range-panel", attr: { "aria-label": tf($ => $.dashboard.period.customRangeLabel) } });
  form.noValidate = true; // Report errors as text, including on mobile.
  const field = (title: string, key: keyof DateRange) => {
    return form.createEl("label", { text: title }).createEl("input", {
      type: "date", attr: { name: key, "data-range-control": key, required: "" },
    });
  };
  const from = field(tf($ => $.dashboard.period.fromDate), "from");
  const through = field(tf($ => $.dashboard.period.throughDate), "through");
  const actions = form.createDiv({ cls: "finance-range-actions" });
  actions.createEl("button", { text: tf($ => $.actions.apply), type: "submit", cls: "finance-control finance-control-apply", attr: { "data-range-control": "apply" } });
  const status = form.createDiv({ attr: { role: "status" } });
  const cancel = popup.createEl("button", { text: tf($ => $.actions.cancel), type: "button", cls: "finance-control", attr: { "data-range-control": "cancel" } });
  let paintMonth: (() => void) | undefined;
  const sync = () => {
    const draft = selection.draft;
    popup.hidden = !draft;
    if (!draft) manual.open = false;
    trigger.setAttribute("aria-expanded", String(!!draft));
    if (draft) {
      from.value = draft.from;
      through.value = draft.through;
      status.setText(draft.error ?? "");
    }
    paintMonth?.();
  };
  let trackingDocument: Document | undefined;
  const suspend = () => {
    trackingDocument?.removeEventListener("pointerdown", outsidePress, true);
    trackingDocument = undefined;
  };
  function outsidePress(event: PointerEvent) {
    const path = event.composedPath();
    if (!anchor.isConnected || anchor.ownerDocument !== trackingDocument) { suspend(); return; }
    if (path.includes(anchor)) return;
    const dashboard = anchor.closest(".finance-dashboard");
    // Do not dismiss an editor parked in another leaf just because it shares the window.
    if (anchor.contains(anchor.ownerDocument.activeElement) || (dashboard && path.includes(dashboard))) dismiss(false);
  }
  const trackOutside = () => {
    if (!selection.draft || !anchor.isConnected || trackingDocument === anchor.ownerDocument) return;
    suspend();
    trackingDocument = anchor.ownerDocument;
    trackingDocument.addEventListener("pointerdown", outsidePress, true);
  };
  const dismiss = (restoreFocus: boolean) => {
    suspend();
    selection.draft = undefined;
    sync();
    if (restoreFocus) trigger.focus({ preventScroll: true });
  };
  const close = () => dismiss(true);
  const commit = (range: DateRange) => {
    selection.custom = range;
    close();
    repaint();
  };
  trigger.onclick = () => {
    if (selection.draft) return close();
    selection.draft = { ...(selection.custom ?? { from: "", through: "" }), endEdited: !!selection.custom };
    sync();
    trackOutside();
    (modes.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? modes.querySelector("button"))?.focus({ preventScroll: true });
  };
  cancel.onclick = close;
  let tabbing = false;
  const stopTabbing = () => { tabbing = false; };
  anchor.addEventListener("focusout", event => {
    // Only actual keyboard navigation dismisses on blur. Native picker internals can report
    // a null destination, and a repaint can move focus without leaving the editor by choice.
    if (tabbing && selection.draft && event.relatedTarget && !anchor.contains(event.relatedTarget as Node)) dismiss(false);
    stopTabbing();
  });
  anchor.onkeydown = event => {
    if (!selection.draft || event.isComposing || event.defaultPrevented) return;
    if (event.key === "Tab") {
      tabbing = true;
      anchor.ownerDocument.defaultView?.setTimeout(stopTabbing, 0);
      return;
    }
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  form.oninput = event => {
    const draft = selection.draft;
    if (!draft) return;
    if (event.target === through) draft.endEdited = true;
    if (event.target === from && !draft.endEdited) through.value = from.value;
    Object.assign(draft, { from: from.value, through: through.value, error: undefined });
    status.empty();
  };
  form.onsubmit = event => {
    event.preventDefault();
    const draft = selection.draft;
    if (!draft) return;
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    const error = ![from, through].every(input => input.validity.valid && iso.test(input.value))
      ? tf($ => $.dashboard.period.invalidDates)
      : from.value > through.value ? tf($ => $.dashboard.period.reversedRange) : undefined;
    if (error) { draft.error = error; status.setText(error); return; }
    commit({ from: from.value, through: through.value });
  };
  for (const [title, preset] of [[tf($ => $.dashboard.period.today), "today"], [tf($ => $.dashboard.period.yesterday), "yesterday"],
    [tf($ => $.dashboard.period.last2Days), "twoDays"], [tf($ => $.dashboard.period.last7Days), "sevenDays"]] as const) {
    shortcuts.createEl("button", { text: title, type: "button", cls: "finance-control", attr: { "data-range-control": preset } }).onclick =
      () => commit(quickReportRange(currentDay(), preset));
  }
  sync();
  const paint = (label: string, fullLabel: string) => {
    if (caption.textContent !== label) caption.setText(label);
    trigger.setAttribute("aria-label", tf($ => $.dashboard.period.choose, { period: fullLabel }));
    if (!selection.draft && !popup.hidden) sync();
    trackOutside();
  };
  return { anchor, trigger, modes, months, paint, close, suspend, setMonthPainter: (paint: () => void) => { paintMonth = paint; } };
}
