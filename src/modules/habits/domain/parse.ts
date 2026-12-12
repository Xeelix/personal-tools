import type { BlockOptions, ItemMap } from "./types";

export function splitItem(text: string) {
  const m = String(text).trim().match(/^(.*?)(?:\s+(\d.*))?$/) ?? [];
  return { name: (m[1] || "").trim(), amount: (m[2] || "").trim() };
}

// When since is specified (YYYY-MM-DD), suggest only items logged on or after that date.
export function knownItems(items: ItemMap | null | undefined, since?: string) {
  const count = new Map<string, number>(), last = new Map<string, string>(), lastUsed = new Map<string, string>();
  for (const ds of [...(items ?? new Map<string, string[]>()).keys()].sort()) {
    for (const raw of items?.get(ds) ?? []) {
      const { name, amount } = splitItem(raw);
      if (!name) continue;
      count.set(name, (count.get(name) || 0) + 1);
      lastUsed.set(name, ds);
      if (amount) last.set(name, amount);
    }
  }
  const names = [...count.keys()].filter((n) => !since || (lastUsed.get(n) ?? "") >= since).sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0));
  return { names, last };
}

export function parseBlock(source: string) {
  const opts: BlockOptions = {};
  for (const raw of source.split("\n")) {
    const m = raw.match(/^\s*([a-zA-Z]+)\s*:\s*(.+?)\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2];
    if (key === "habit") opts.habits = val.split(",").map((s) => s.trim()).filter(Boolean);
    else if (key === "weeks") { const n = Number(val); if (Number.isInteger(n) && n > 0 && n <= 520) opts.weeks = n; }
    else if (key === "year") { const v = val.toLowerCase(); if (v === "this") opts.year = "this"; else if (/^\d{4}$/.test(v) && Number(v) >= 100) opts.year = Number(v); }
    else if (key === "color") opts.color = val;
    else if (key === "folder") opts.folder = val;
    else if (key === "goal") opts.goal = parseInt(val, 10);
    else if (key === "view") { const v = val.toLowerCase(); if (v === "day" || v === "week" || v === "today") opts.view = v; }
  }
  return opts;
}
