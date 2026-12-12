import type { Plugin } from "obsidian";
import { Finance } from "./finance";

export function registerFinance(plugin: Plugin, dashboardPath: () => string): Finance {
  const finance = new Finance(plugin, dashboardPath);
  finance.register();
  return finance;
}
