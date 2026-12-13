import { tf } from "../../locale";
import { setIcon, setTooltip } from "obsidian";
import type { EditorState, Text } from "@codemirror/state";
import {
  closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext,
  SearchQuery, selectMatches, setSearchQuery,
} from "@codemirror/search";
import { runScopeHandlers, type Command, type EditorView, type Panel } from "@codemirror/view";

type Match = { from: number; to: number };

function samePattern(left: SearchQuery, right: SearchQuery) {
  return left.search === right.search && left.caseSensitive === right.caseSensitive &&
    left.regexp === right.regexp && left.wholeWord === right.wholeWord &&
    left.literal === right.literal && left.test === right.test;
}

export function createLedgerSearchPanel(view: EditorView): Panel {
  const dom = view.dom.doc.adoptNode(createDiv({ cls: "finance-editor-search" }));
  const queryControls = dom.createDiv({ cls: "finance-search-query" });
  const search = queryControls.createEl("input", {
    type: "text",
    placeholder: tf($ => $.editor.search.find),
    attr: { name: "search", "main-field": "true", "aria-label": tf($ => $.editor.search.find) },
  });
  const count = queryControls.createSpan({ cls: "finance-search-count", attr: { role: "status" } });

  function button(parent: HTMLElement, name: string, label: string, run: Command, icon?: string) {
    const button = parent.createEl("button", { type: "button", attr: { name } });
    if (icon) {
      button.addClass("clickable-icon");
      button.setAttribute("aria-label", label);
      setTooltip(button, label);
      setIcon(button, icon);
    } else button.setText(label);
    button.addEventListener("click", () => run(view));
  }

  function option(name: string, label: string) {
    const container = dom.createEl("label");
    const input = container.createEl("input", { type: "checkbox", attr: { name } });
    container.append(label);
    input.addEventListener("change", () => commit(true));
    return input;
  }

  button(dom, "next", tf($ => $.editor.search.nextMatch), findNext, "arrow-down");
  button(dom, "prev", tf($ => $.editor.search.previousMatch), findPrevious, "arrow-up");
  button(dom, "select", tf($ => $.editor.search.selectAll), selectMatches);
  const caseSensitive = option("case", tf($ => $.editor.search.matchCase));
  const regexp = option("re", tf($ => $.editor.search.regularExpression));
  const wholeWord = option("word", tf($ => $.editor.search.wholeWords));
  button(dom, "close", tf($ => $.editor.search.closeSearch), closeSearchPanel, "x");

  let replace: HTMLInputElement | undefined;
  if (!view.state.readOnly) {
    const details = dom.createEl("details", { cls: "finance-search-replace" });
    const summary = details.createEl("summary", { text: tf($ => $.editor.search.replaceMode), attr: { tabindex: "0" } });
    summary.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      summary.click();
    });
    const controls = details.createDiv({ cls: "finance-actions" });
    replace = controls.createEl("input", {
      type: "text", placeholder: tf($ => $.editor.search.replaceWith), attr: { name: "replace", "aria-label": tf($ => $.editor.search.replaceWith) },
    });
    replace.addEventListener("input", event => { if (!event.isComposing) commit(); });
    replace.addEventListener("change", () => commit());
    button(controls, "replace", tf($ => $.editor.search.replaceNext), replaceNext);
    button(controls, "replaceAll", tf($ => $.editor.search.replaceAll), replaceAll);
  }

  let lastQuery = getSearchQuery(view.state);
  let matchedQuery: SearchQuery | undefined;
  let matchedDoc: Text | undefined;
  let matches: Match[] = [];

  function scan(state: EditorState, query: SearchQuery) {
    if (state.doc === matchedDoc && matchedQuery && samePattern(query, matchedQuery)) return;
    matchedDoc = state.doc;
    matchedQuery = query;
    matches = [];
    if (!query.valid) return;
    const cursor = query.getCursor(state);
    for (let match = cursor.next(); !match.done; match = cursor.next()) matches.push(match.value);
  }

  function matchIndex(position: number) {
    let from = 0;
    let to = matches.length;
    while (from < to) {
      const middle = Math.floor((from + to) / 2);
      if (matches[middle].from < position) from = middle + 1;
      else to = middle;
    }
    return from;
  }

  function commit(pickMatch = false) {
    const { state } = view;
    const query = new SearchQuery({
      search: search.value,
      caseSensitive: caseSensitive.checked,
      regexp: regexp.checked,
      wholeWord: wholeWord.checked,
      replace: replace?.value ?? lastQuery.replace,
      literal: lastQuery.literal,
      test: lastQuery.test,
    });
    if (query.eq(lastQuery)) return;
    const effects = setSearchQuery.of(query);
    if (pickMatch && query.valid) {
      scan(state, query);
      const match = matches[matchIndex(state.selection.main.from)] ?? matches[0];
      if (match) {
        view.dispatch({ effects, selection: { anchor: match.from, head: match.to }, scrollIntoView: true });
        return;
      }
    }
    view.dispatch({ effects });
  }

  function updateCount(state: EditorState) {
    scan(state, lastQuery);
    const { from, to } = state.selection.main;
    const index = matchIndex(from);
    const match = matches[index];
    let text = "";
    if (lastQuery.search) {
      if (!lastQuery.valid) text = tf($ => $.editor.search.invalidSearchQuery);
      else if (!matches.length) text = tf($ => $.editor.search.noMatches);
      else text = tf($ => $.editor.search.position, { current: match?.from === from && match.to === to ? index + 1 : "—", total: matches.length });
    }
    if (count.textContent !== text) count.setText(text);
  }

  function updateFields(query: SearchQuery) {
    if (search.value !== query.search) search.value = query.search;
    if (replace && replace.value !== query.replace) replace.value = query.replace;
    caseSensitive.checked = query.caseSensitive;
    regexp.checked = query.regexp;
    wholeWord.checked = query.wholeWord;
  }

  search.addEventListener("input", (event) => {
    if (!event.isComposing) commit(true);
  });
  let confirmed: EventTarget | null = null;
  let confirmedAt = -Infinity;
  dom.addEventListener("compositionend", event => {
    confirmed = event.target;
    confirmedAt = event.timeStamp;
    commit(confirmed === search);
  });
  search.addEventListener("change", () => commit());
  dom.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.key === "Process") return;
    // WebKit may send the confirming Enter after compositionend with isComposing=false.
    if (event.key === "Enter" && event.target === confirmed && event.timeStamp - confirmedAt < 30) {
      confirmed = null;
      event.preventDefault();
      return;
    }
    if (runScopeHandlers(view, event, "search-panel")) {
      event.preventDefault();
      return;
    }
    if (event.key !== "Enter") return;
    if (event.target === search) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(view);
    } else if (event.target === replace) {
      event.preventDefault();
      replaceNext(view);
    }
  });

  updateFields(lastQuery);
  updateCount(view.state);
  return {
    dom,
    top: true,
    mount() { search.select(); },
    update({ state, docChanged, selectionSet }) {
      const query = getSearchQuery(state);
      if (lastQuery !== query) {
        lastQuery = query;
        updateFields(query);
      } else if (!docChanged && !selectionSet) return;
      updateCount(state);
    },
  };
}
