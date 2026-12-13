import { accountRootLabel, collator, tf } from "../locale";
import { appearanceOf, type Appearance } from "../domain/appearance";
import { renderBadge } from "./appearance";
import { prepareFuzzySearch, setIcon } from "obsidian";
import type { AccountInfo } from "../domain/book-snapshot";

const order = collator({ numeric: true });
const pageSize = 40;

export function renderAccountChoice(parent: HTMLElement, choices: readonly AccountInfo[], title: string,
  onChoose: (item: AccountInfo) => void, onClose: () => void, current?: string, focus = true, icons?: ReadonlyMap<string, Appearance>) {
  const panel = parent.createDiv({ cls: "finance-account-picker" });
  const bar = panel.createDiv({ cls: "finance-picker-bar" });
  const search = bar.createEl("input", { type: "search", cls: "finance-silent-label", placeholder: title, attr: { "aria-label": title } });
  bar.createEl("button", { type: "button", text: tf($ => $.actions.close), cls: "finance-quiet" }).onclick = onClose;
  const options = panel.createDiv({ cls: "finance-picker-options" });
  const navigation = panel.createDiv({ cls: "finance-picker-pages" });
  const grouped = choices.some(item => item.investment);
  const items = choices.map(item => {
    const parts = item.account.split(":");
    const path = [accountRootLabel(parts[0]), ...parts.slice(1)].join(" › ");
    const detail = [path, item.currencies.join(", "), item.archived ? tf($ => $.directory.archived) : ""].filter(Boolean).join(" · ");
    return { item, detail, text: [item.label, item.account, detail, item.investment ? tf($ => $.directory.investments) : ""].join(" ") };
  }).sort((a, b) => Number(a.item.investment) - Number(b.item.investment) || order.compare(a.item.account, b.item.account));
  let matches = items;
  let offset = 0;
  const paint = () => {
    options.empty();
    navigation.empty();
    let investment: boolean | undefined;
    for (const { item, detail } of matches.slice(offset, offset + pageSize)) {
      if (grouped && investment !== item.investment) {
        investment = item.investment;
        options.createDiv({ cls: "finance-picker-group", text: investment ? tf($ => $.directory.investments) : tf($ => $.picker.regularAccounts),
          attr: { "data-account-group": investment ? "investment" : "ordinary" } });
      }
      const row = options.createEl("button", { type: "button", cls: "finance-picker-option",
        attr: { "data-account": item.account, "aria-pressed": String(current === item.account) } });
      if (icons) renderBadge(row, appearanceOf(item.account, icons));
      const description = row.createSpan();
      description.createSpan({ text: item.label });
      description.createEl("small", { text: detail });
      if (current === item.account) setIcon(row.createSpan({ cls: "finance-choice-check" }), "check");
      row.onclick = () => onChoose(item);
    }
    if (!matches.length) options.createEl("p", { text: choices.length ? tf($ => $.picker.noMatches) : tf($ => $.picker.noOptions), attr: { role: "status" } });
    if (matches.length <= pageSize) return;
    const page = (text: string, target: number) => {
      const button = navigation.createEl("button", { type: "button", text, cls: "finance-quiet" });
      button.onclick = () => {
        offset = target;
        paint();
        options.querySelector("button")?.focus();
      };
    };
    if (offset > 0) page(tf($ => $.actions.back), offset - pageSize);
    navigation.createSpan({ text: tf($ => $.picker.pageRange, { first: offset + 1, last: Math.min(offset + pageSize, matches.length), total: matches.length }) });
    if (offset + pageSize < matches.length) page(tf($ => $.actions.next), offset + pageSize);
  };
  search.oninput = () => {
    const query = search.value.trim();
    const score = prepareFuzzySearch(query);
    matches = query ? items.flatMap(option => {
      const result = score(option.text);
      return result ? [{ option, score: result.score }] : [];
    }).sort((a, b) => Number(a.option.item.investment) - Number(b.option.item.investment) || b.score - a.score)
      .map(match => match.option) : items;
    offset = 0;
    paint();
  };
  panel.onkeydown = event => {
    if (event.isComposing) return;
    const buttons = Array.from(options.querySelectorAll("button"));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (event.key === "Escape") onClose();
    else if (event.target === search && event.key === "Enter") buttons[0]?.click();
    else if (event.key === "ArrowDown") buttons[Math.min(index + 1, buttons.length - 1)]?.focus();
    else if (event.key === "ArrowUp" && index >= 0) (buttons[index - 1] ?? search).focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  paint();
  if (focus) search.focus();
  return panel;
}
