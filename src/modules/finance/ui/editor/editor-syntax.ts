import type en from "../../locales/en";
import { tf } from "../../locale";
import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

// Decorations describe the source as typed, including incomplete transactions.
const tokens = /(?<comment>;.*$)|(?<string>"(?:[^"\\]|\\.)*"?)|(?<date>\d{4}[-/]\d{2}[-/]\d{2}\b)|(?<account>[\p{Lu}][\p{L}\p{N}-]*(?::[\p{L}\p{N}][\p{L}\p{N}-]*)+)|(?<metadata>[a-z][\w-]*:(?=\s|$))|(?<keyword>\b(?:open|close|commodity|balance|pad|price|event|query|note|document|custom|txn|option|include|plugin|pushtag|poptag|pushmeta|popmeta)\b)|(?<tag>#[\p{L}\p{N}_./-]+)|(?<link>\^[\p{L}\p{N}_./-]+)|(?<operator>@@?|[{]{1,2}|[}]{1,2})|(?<flag>[*!])|(?<amount>[+-]?\d[\d,]*(?:\.\d+)?)|(?<currency>\b[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?\b)/gu;
const transaction = /^\d{4}[-/]\d{2}[-/]\d{2}\s+(?:[*!]|txn|[A-Z])(?=\s|$)/;
const descriptions: Partial<Record<string, keyof typeof en.editor.syntax>> = {
  "@": "unitPrice", "@@": "totalPrice",
  "{": "unitCost", "}": "unitCost",
  "{{": "totalCost", "}}": "totalCost",
  "!": "flagged",
};

function mark(kind: string, from: number, to: number, hint?: string, account?: string) {
  const attributes: Record<string, string> = {};
  if (hint) attributes.title = hint;
  if (account) attributes["data-finance-account"] = account;
  return Decoration.mark({ class: "finance-token-" + kind, attributes }).range(from, to);
}

function highlight(view: EditorView) {
  const marks: Range<Decoration>[] = [];
  let lastLine = 0;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      pos = line.to + 1;
      if (line.number <= lastLine) continue;
      lastLine = line.number;
      const header = transaction.exec(line.text);
      let firstString = true;
      for (const match of line.text.matchAll(tokens)) {
        const value = match[0];
        let kind = Object.keys(match.groups!).find(key => match.groups![key] !== undefined)!;
        const start = line.from + match.index;
        const end = start + value.length;
        if (kind === "account") {
          const split = start + value.lastIndexOf(":") + 1;
          marks.push(mark("account-prefix", start, split, undefined, value), mark("account", split, end, undefined, value));
          continue;
        }
        if (kind === "flag") {
          if (header?.[0].length !== match.index + 1 && !/^\s+$/.test(line.text.slice(0, match.index))) continue;
          kind = value === "!" ? "review" : "flag";
        } else if (kind === "string" && header) {
          const followedByString = /^\s*"/.test(line.text.slice(match.index + value.length));
          kind = firstString && followedByString ? "payee" : "narration";
          firstString = false;
        } else if (kind === "currency" && header?.[0].length === match.index + 1) {
          kind = "flag";
        }
        const description = descriptions[value];
        marks.push(mark(kind, start, end, description && tf($ => $.editor.syntax[description])));
      }
    }
  }
  return Decoration.set(marks);
}

export const syntax = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = highlight(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged) this.decorations = highlight(update.view);
  }
}, { decorations: plugin => plugin.decorations });

export const setErrorLines = StateEffect.define<DecorationSet>();
export const errorLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(current, transaction) {
    for (const effect of transaction.effects) if (effect.is(setErrorLines)) return effect.value;
    return transaction.docChanged ? Decoration.none : current;
  },
  provide: field => EditorView.decorations.from(field),
});
