export const palette = ["violet", "blue", "mint", "gold", "orange", "rose", "gray"] as const;
export type Appearance = { icon?: string; color?: string };
export const validIcon = (value: string) => /^[a-z][a-z0-9-]{0,63}$/.test(value);
export const validColor = (value: string) => palette.some(token => token === value);

// Resolve each property independently, including when a parent has no declaration.
export function appearanceOf(path: string, accounts: ReadonlyMap<string, Appearance>, draft?: Appearance) {
  let icon: string | undefined;
  let color: string | undefined;
  for (let key = path; key && (!icon || !color); key = key.slice(0, Math.max(0, key.lastIndexOf(":")))) {
    const entry = key === path && draft ? draft : accounts.get(key);
    if (entry?.icon && validIcon(entry.icon)) icon ??= entry.icon;
    if (entry?.color && validColor(entry.color)) color ??= entry.color;
  }
  const root = path.split(":")[0];
  const defaults = root === "Assets" ? ["wallet", "violet"] : root === "Liabilities" ? ["credit-card", "rose"]
    : root === "Income" ? ["briefcase", "mint"] : root === "Expenses" ? ["tag", "orange"] : ["layers", "gray"];
  return { icon: icon ?? defaults[0], color: color ?? defaults[1] };
}
