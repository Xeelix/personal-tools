import { setIcon } from "obsidian";
import { appearanceOf, type Appearance } from "../domain/appearance";
import type { HistorySummary } from "../domain/history";

export function renderBadge(parent: HTMLElement, { icon, color }: Required<Appearance>) {
  const badge = parent.createSpan({ cls: "finance-badge", attr: { "aria-hidden": "true", "data-icon": icon, "data-color": color } });
  setIcon(badge, icon);
  if (!badge.firstElementChild) setIcon(badge, "tag");
}

export function operationBadge(parent: HTMLElement, summary: HistorySummary, accounts: ReadonlyMap<string, Appearance>) {
  if ("categories" in summary && summary.categories.length === 1)
    return renderBadge(parent, appearanceOf(summary.categories[0].account, accounts));
  const icon = { transfer: "arrow-right-left", exchange: "repeat", reconciliation: "scale", other: "layers",
    expense: "tags", income: "tags", refund: "undo-2" }[summary.kind];
  renderBadge(parent, { icon, color: "gray" });
}
