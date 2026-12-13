import { Ledger, ParsedLedger, validateWithHost } from "@rustledger/wasm";
import { isList, isRecord } from "../../../core/values";
import { tf } from "../locale";
import { bookPaths, bookPathsList, type Book } from "./book";

// Keep WASM handles local; the returned diagnostics and directives are plain data.
export function withSource<T>(source: string, read: (parsed: ParsedLedger) => T): T {
  const parsed = new ParsedLedger(source);
  try { return read(parsed); }
  finally { parsed.free(); }
}

export function openBook(files: Book) {
  const selected = bookPaths(files);
  const { main } = selected;
  const required = bookPathsList(selected).slice(1);
  const seen = new Set<string>();
  // Empty children distinguish direct includes from transitive dependencies.
  const result: unknown = validateWithHost({
    readFile(path: string) {
      if (path === main) return files[main];
      if (!required.includes(path)) return null;
      seen.add(path);
      return "";
    },
  }, main);
  if (!isRecord(result) || !isList(result.errors) || !result.errors.every(isRecord))
    throw Error(tf($ => $.book.query.emptyResult));
  const errors = result.errors;
  const missing = required.find(path => !seen.has(path) || errors.some(error => error.code === "E0004" && error.file === path));
  if (missing) throw Error(tf($ => $.book.requiredInclude, {
    path: missing.slice(main.lastIndexOf("/") + 1),
  }));
  return Ledger.fromFiles(files, main);
}

export function assertValid(ledger: Ledger) {
  if (!ledger.isValid()) throw Error(ledger.getErrors().map(error => error.message).join("\n"));
}
