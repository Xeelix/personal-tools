import { setIcon } from "obsidian";
import { tf } from "../locale";
import type { AccountInfo, HistoryFilter } from "../domain/book-snapshot";
import { periodStart, quickReportRange, type QuickPeriod } from "../domain/report-period";
import { renderAccountChoice } from "./account-choice";

export function icon(parent: HTMLElement, name: string) {
  setIcon(parent.createSpan({ cls: "finance-history-icon", attr: { "aria-hidden": "true" } }), name);
}

export function action(parent: HTMLElement, label: string, iconName?: string, ariaLabel = label) {
  const button = parent.createEl("button", { cls: "finance-control finance-history-action finance-silent-label",
    attr: { type: "button", ...(ariaLabel !== label ? { "aria-label": ariaLabel } : {}) } });
  button.createSpan({ text: label });
  if (iconName) icon(button, iconName);
  return button;
}

export function renderPeriod(panel: HTMLElement, filter: HistoryFilter, today: string,
  commit: (filter: HistoryFilter, showPeriodSummary?: boolean) => void, close: () => void, draft: string[]) {
  const form = panel.createEl("form", { cls: "finance-history-fields" });
  const field = (text: string, value?: string) => {
    const label = form.createEl("label", { text });
    const input = label.createEl("input", { type: "date" });
    input.value = value ?? "";
    return input;
  };
  const from = field(tf($ => $.history.fromDate), draft[0] ?? filter.from);
  const through = field(tf($ => $.history.throughDateInclusive), draft[1] ?? filter.through);
  const sync = () => {
    through.min = from.value;
    from.max = through.value;
  };
  form.oninput = sync;
  sync();
  form.createEl("button", { text: tf($ => $.actions.apply), attr: { type: "submit" }, cls: "finance-control finance-control-apply" });
  action(form, tf($ => $.actions.cancel)).onclick = close;
  form.onsubmit = event => {
    event.preventDefault();
    commit({ ...filter, from: from.value || undefined, through: through.value || undefined }, Boolean(from.value || through.value));
  };
  const presets = panel.createDiv({ cls: "finance-history-controls" });
  const preset = (text: string, range: Pick<HistoryFilter, "from" | "through">) => {
    presets.createEl("button", { text, attr: { type: "button" }, cls: "finance-control" }).onclick = () => commit({ ...filter, ...range });
  };
  const quick: [QuickPeriod, string][] = [["today", tf($ => $.history.today)], ["yesterday", tf($ => $.history.yesterday)],
    ["twoDays", tf($ => $.history.last2Days)], ["sevenDays", tf($ => $.history.last7Days)]];
  for (const [key, text] of quick) preset(text, quickReportRange(today, key));
  preset(tf($ => $.history.thisWeek), { from: periodStart(today, "week"), through: today });
  preset(tf($ => $.history.thisMonth), { from: periodStart(today, "month"), through: today });
  preset(tf($ => $.history.allTime), { from: undefined, through: undefined });
}

export function renderAccountChoices(panel: HTMLElement, key: "account" | "category", accounts: AccountInfo[], current: string | undefined,
  commit: (name?: string) => void, close: () => void, focus: boolean) {
  const title = key === "account" ? tf($ => $.history.searchAccounts) : tf($ => $.history.searchCategories);
  renderAccountChoice(panel, accounts, title, item => commit(item.account), close, current, focus);
  if (current) panel.createEl("button", { cls: "finance-control", type: "button",
    text: key === "account" ? tf($ => $.history.allAccounts) : tf($ => $.history.allCategories) }).onclick = () => commit();
}
