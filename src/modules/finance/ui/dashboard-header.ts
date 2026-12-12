import { tf } from "../locale";
import { setIcon } from "obsidian";

const sectionLabels = () => ({
  home: tf($ => $.dashboard.overview),
  history: tf($ => $.dashboard.history),
  accounts: tf($ => $.directory.accounts.title),
  categories: tf($ => $.directory.categories.title),
  rates: tf($ => $.dashboard.rates),
} as const);
export type FinanceSection = keyof ReturnType<typeof sectionLabels>;

export function renderDashboardHeader(root: HTMLElement, id: string, select: (section: FinanceSection) => void, addExpense: () => void) {
  const sections = sectionLabels();
  const names = Object.keys(sections) as FinanceSection[];
  const header = root.createEl("header", { cls: "finance-home-header" });
  const line = header.createDiv({ cls: "finance-header-line" });
  const title = line.createDiv({ cls: "finance-header-title" });
  title.createEl("h1", { text: tf($ => $.dashboard.myFinances), cls: "finance-wide-title" });
  const compact = title.createEl("h1", { cls: "finance-compact-title" });
  const toggle = compact.createEl("button", { cls: "finance-control finance-section-toggle", type: "button",
    attr: { "aria-controls": id + "-sections", "aria-expanded": "false" } });
  const caption = toggle.createSpan();
  setIcon(toggle.createSpan({ cls: "finance-action-icon", attr: { "aria-hidden": "true" } }), "chevron-down");
  const menu = title.createEl("nav", { cls: "finance-popup finance-section-menu", attr: { id: id + "-sections", "aria-label": tf($ => $.dashboard.financeSections) } });
  menu.hidden = true;
  const expense = line.createEl("button", { cls: "finance-control finance-quick-expense", type: "button" });
  expense.createSpan({ text: "+", attr: { "aria-hidden": "true" } });
  expense.appendText(" " + tf($ => $.kinds.expense));
  expense.onclick = addExpense;
  const tabs = header.createDiv({ cls: "finance-tabs", attr: { role: "tablist", "aria-label": tf($ => $.dashboard.financeSections) } });
  const wide = new Map<FinanceSection, HTMLButtonElement>();
  const narrow = new Map<FinanceSection, HTMLButtonElement>();
  let current: FinanceSection = "home";
  const focus = () => (compact.getClientRects().length ? toggle : wide.get(current))?.focus({ preventScroll: true });
  const setOpen = (open: boolean) => {
    menu.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };
  for (const name of names) {
    const tab = tabs.createEl("button", { cls: "finance-control finance-tab", text: sections[name], type: "button",
      attr: { id: id + "-" + name, role: "tab", "data-tab": name, "aria-controls": id + "-panel" } });
    tab.onclick = () => select(name);
    wide.set(name, tab);
    const item = menu.createEl("button", { cls: "finance-control", text: sections[name], type: "button", attr: { "data-section": name } });
    item.onclick = () => { setOpen(false); select(name); focus(); };
    narrow.set(name, item);
  }
  toggle.onclick = () => {
    const opening = Boolean(menu.hidden);
    setOpen(opening);
    if (opening) narrow.get(current)?.focus({ preventScroll: true });
  };
  title.onkeydown = event => {
    if (menu.hidden || event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    focus();
  };
  // Focus leaving the disclosure closes it without stealing focus from its new destination.
  title.addEventListener("focusout", event => {
    if (event.relatedTarget && !title.contains(event.relatedTarget as Node)) setOpen(false);
  });
  tabs.onkeydown = event => {
    const index = names.indexOf(current);
    const target = { ArrowLeft: (index + names.length - 1) % names.length,
      ArrowRight: (index + 1) % names.length, Home: 0, End: names.length - 1 }[event.key];
    if (target === undefined || event.isComposing) return;
    event.preventDefault();
    select(names[target]);
    focus();
  };
  let wasCompact = Boolean(compact.getClientRects().length);
  const resize = new ResizeObserver(() => {
    const isCompact = Boolean(compact.getClientRects().length);
    if (wasCompact === isCompact) return;
    const active = root.ownerDocument.activeElement;
    const restore = (isCompact ? tabs : compact).contains(active) || (!isCompact && menu.contains(active));
    wasCompact = isCompact;
    setOpen(false);
    if (restore) focus();
  });
  resize.observe(root);
  const paint = (name: FinanceSection) => {
    current = name;
    caption.setText(sections[name]);
    toggle.setAttribute("aria-label", tf($ => $.dashboard.chooseSection, { section: sections[name] }));
    for (const key of names) {
      const selected = name === key;
      wide.get(key)!.setAttribute("aria-selected", String(selected));
      wide.get(key)!.tabIndex = selected ? 0 : -1;
      if (selected) narrow.get(key)!.setAttribute("aria-current", "page");
      else narrow.get(key)!.removeAttribute("aria-current");
    }
    return sections[name];
  };
  return { expense, focus, paint, release: () => resize.disconnect() };
}
