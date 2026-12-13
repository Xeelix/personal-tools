import { setIcon, setTooltip } from "obsidian";
import { accountRootLabel, tf } from "../locale";
import { appearanceOf, palette, type Appearance } from "../domain/appearance";
import { renderBadge } from "./appearance";

const groups = [
  ["credit-card", "wallet", "banknote", "landmark", "piggy-bank", "vault", "coins", "hand-coins", "chart-no-axes-combined", "receipt", "badge-dollar-sign", "circle-percent"],
  ["coffee", "shopping-basket", "utensils", "pizza", "croissant", "apple", "ice-cream-cone", "wine", "beer", "soup", "cake-slice", "sandwich"],
  ["house", "key-round", "sofa", "bed", "lamp", "plug", "droplets", "hammer", "washing-machine", "wifi", "paw-print", "flower-2"],
  ["tram-front", "bus", "car", "bike", "fuel", "plane", "train-front", "ship", "map-pin", "compass", "luggage", "footprints"],
  ["shopping-bag", "shopping-cart", "store", "gift", "shirt", "watch", "glasses", "package", "truck", "gem", "tag", "scissors"],
  ["briefcase-business", "laptop", "code", "monitor", "smartphone", "mail", "book-open", "graduation-cap", "pencil", "folder", "building-2", "cloud"],
  ["headphones", "music", "film", "tv", "gamepad-2", "camera", "palette", "ticket", "guitar", "tent", "trees", "sparkles"],
  ["heart", "heart-pulse", "pill", "stethoscope", "dumbbell", "activity", "baby", "users", "user", "shield-check", "star", "bookmark"],
];

export function styleEditor(fields: HTMLElement, path: () => string, name: HTMLInputElement,
  accounts: ReadonlyMap<string, Appearance>, open = false) {
  const original = accounts.get(path());
  const draft: Appearance = { icon: original?.icon, color: original?.color };
  const panel = fields.createDiv("finance-style");
  const preview = fields.createDiv("finance-preview");
  fields.prepend(preview);
  const face = preview.createSpan();
  const identity = preview.createDiv();
  const caption = identity.createDiv();
  const section = identity.createEl("small");
  const toggle = preview.createEl("button", { attr: { type: "button" }, text: tf($ => $.directory.chooseIcon) });
  const quick = panel.createDiv("finance-style-grid");
  const library = panel.createDiv("finance-icon-library");
  const search = library.createEl("input", { type: "search", placeholder: tf($ => $.directory.findIcon),
    attr: { "aria-label": tf($ => $.directory.findIcon) } });
  const filters = library.createDiv("finance-icon-filters");
  const grid = library.createDiv("finance-style-grid");
  const colorHeading = panel.createDiv("finance-color-heading");
  colorHeading.createSpan({ text: tf($ => $.directory.color) });
  const colors = panel.createDiv("finance-style-grid finance-palette");
  const reset = colorHeading.createEl("button", { attr: { type: "button" }, cls: "finance-style-reset", text: tf($ => $.directory.resetStyle) });
  const labels = tf($ => $.directory.iconLabels).split(";");
  const groupNames = tf($ => $.directory.iconGroups).split("|");
  const colorNames = tf($ => $.directory.colorNames).split("|");
  let group = -1;
  const paint = () => {
    const resolved = appearanceOf(path(), accounts, draft);
    reset.disabled = !draft.icon && !draft.color;
    section.setText(accountRootLabel(path().split(":")[0]));
    face.empty();
    renderBadge(face, resolved);
    caption.setText(name.value.trim() || tf($ => $.directory.preview));
    for (const button of panel.querySelectorAll<HTMLButtonElement>("[data-finance-icon]"))
      button.setAttribute("aria-pressed", String(button.dataset.financeIcon === draft.icon));
    for (const button of colors.querySelectorAll("button")) {
      const active = button.dataset.financeColor === draft.color;
      button.setAttribute("aria-pressed", String(active));
      button.empty();
      if (active) setIcon(button, "check");
    }
  };
  const addIcon = (parent: HTMLElement, icon: string, label: string) => {
    const button = parent.createEl("button", { attr: { type: "button", "aria-label": label, "data-finance-icon": icon } });
    setIcon(button, icon);
    if (!button.firstElementChild) { button.remove(); return; }
    setTooltip(button, label);
    button.onclick = () => { draft.icon = icon; paint(); };
  };
  const filter = () => {
    grid.empty();
    const term = search.value.trim().toLowerCase().replaceAll("ё", "е");
    groups.forEach((icons, index) => {
      if (group !== -1 && group !== index) return;
      const names = labels[index].split("|");
      icons.forEach((icon, position) => {
        const label = names[position];
        if (`${icon} ${label} ${groupNames[index]}`.toLowerCase().replaceAll("ё", "е").includes(term)) addIcon(grid, icon, label);
      });
    });
    if (!grid.childElementCount) grid.createEl("small", { text: tf($ => $.directory.emptyIcons) });
    grid.scrollTop = 0;
    [...filters.children].forEach((element, i) => element.setAttribute("aria-pressed", String(group === i - 1)));
    paint();
  };
  [tf($ => $.directory.allIcons), ...groupNames].forEach((text, i) => {
    filters.createEl("button", { attr: { type: "button" }, text }).onclick = () => { group = i - 1; search.value = ""; filter(); };
  });
  const shortcuts = /^(Assets|Liabilities)/.test(path()) ? groups[0].slice(0, 6) : ["coffee", "shopping-basket", "house", "tram-front", "heart", "tag"];
  for (const icon of shortcuts) {
    const index = groups.findIndex(items => items.includes(icon));
    addIcon(quick, icon, labels[index].split("|")[groups[index].indexOf(icon)]);
  }
  palette.forEach((color, i) => {
    const button = colors.createEl("button", { attr: { type: "button", "aria-label": colorNames[i], "data-finance-color": color, "data-color": color } });
    setTooltip(button, colorNames[i]);
    button.onclick = () => { draft.color = color; paint(); };
  });
  reset.onclick = () => { delete draft.icon; delete draft.color; paint(); };
  name.addEventListener("input", () => caption.setText(name.value.trim() || tf($ => $.directory.preview)));
  fields.addEventListener("change", paint);
  search.oninput = () => { group = -1; filter(); };
  const show = (expanded: boolean) => {
    toggle.setText(tf($ => expanded ? $.directory.hideIcons : $.directory.chooseIcon));
    toggle.setAttribute("aria-expanded", String(expanded));
    fields.toggleClass("is-picking-icon", expanded);
    quick.hidden = expanded;
    library.hidden = !expanded;
    if (expanded) filter();
    else paint();
  };
  toggle.onclick = () => {
    show(Boolean(library.hidden));
    if (!library.hidden) search.focus();
  };
  // Reveal the original controls before native validation tries to focus one.
  fields.addEventListener("invalid", () => { if (!library.hidden) show(false); }, true);
  if (open) { delete name.dataset.initialFocus; search.dataset.initialFocus = ""; }
  show(open);
  return () => original?.icon === draft.icon && original?.color === draft.color ? undefined : draft;
}
