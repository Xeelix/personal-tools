import { tf } from "./locale";
import { setIcon, type App, type TFile } from "obsidian";
import { Compartment, EditorState, Text, Transaction } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, isolateHistory } from "@codemirror/commands";
import { closeSearchPanel, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import {
  Decoration,
  EditorView,
  drawSelection,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import type { BeancountError } from "@rustledger/wasm";
import { bookPaths } from "./book";
import { BookWriteConflict } from "./book-writes";
import type { DraftSlot, EditorHost } from "./editor-entry";
import { createLedgerSearchPanel } from "./editor-search";
import { syntax, errorLines, setErrorLines } from "./editor-syntax";

let nextEditorLabel = 0;

function describe(error: BeancountError) {
  return [error.file, error.line && tf($ => $.editor.line, { line: error.line }), error.message].filter(Boolean).join(" · ");
}

export class EditorSession {
  private readonly editor: EditorView;
  private readonly status: HTMLElement;
  private readonly issues: HTMLElement;
  private readonly recover: HTMLButtonElement;
  private readonly hint: HTMLElement;
  private readonly label: HTMLSpanElement;
  private readonly lineEnding = new Compartment();
  private accountSource?: string;
  private accountInfo?: Map<string, string>;
  private hintEngine?: typeof import("./ledger");
  private base: string;
  private savedDocument?: Text;
  private revision = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private draftTimer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private writing?: { revision: number; task: Promise<void> };
  private draftOnDisk = true;
  private conflict = false;
  private unconfirmedSave?: string;

  constructor(
    private readonly app: App,
    parent: HTMLElement,
    private readonly file: TFile,
    source: string,
    private readonly slot: DraftSlot,
    private readonly host: EditorHost,
  ) {
    const draft = slot.draft;
    this.base = draft?.base ?? source;
    const root = parent.createDiv({ cls: "finance-ledger-editor" });
    const toolbar = root.createDiv({ cls: "finance-ledger-toolbar" });
    this.status = toolbar.createDiv({ cls: "finance-editor-status", attr: { role: "status" } });
    const controls = toolbar.createDiv({ cls: "finance-actions" });
    const format = controls.createEl("button", {
      cls: "clickable-icon finance-format-button",
      attr: { type: "button", "aria-label": tf($ => $.editor.formatBeancount) },
    });
    setIcon(format, "align-left");
    format.onclick = () => void this.format();
    this.recover = controls.createEl("button", { text: tf($ => $.editor.copyDraftAndReload), attr: { hidden: "" } });
    this.recover.onclick = () => void this.reload();
    this.issues = root.createDiv({ cls: "finance-ledger-issues" });
    const code = root.createDiv({ cls: "finance-ledger-code" });
    // Obsidian also uses aria-label as hover text.
    this.label = code.createSpan({
      text: file.name,
      attr: { id: `finance-editor-label-${++nextEditorLabel}`, hidden: "" },
    });
    this.hint = root.createDiv({ cls: "finance-source-hint", attr: { role: "status" } });
    this.editor = new EditorView({
      parent: code,
      state: EditorState.create({
        doc: draft?.text ?? source,
        extensions: [
          // Preserve the file's line endings on save.
          this.lineEnding.of(EditorState.lineSeparator.of(source.includes("\r\n") ? "\r\n" : "\n")),
          lineNumbers(), history(), drawSelection(), syntax, errorLines,
          search({ createPanel: createLedgerSearchPanel }),
          // CodeMirror performs its own substitution for the $ marker in these phrases.
          EditorState.phrases.of({
            "current match": tf($ => $.editor.currentMatch),
            "on line": tf($ => $.editor.onLine),
            "replaced match on line $": tf($ => $.editor.search.replacedLine, { line: "$" }),
            "replaced $ matches": tf($ => $.editor.search.replacedCount, { matches: "$" }),
          }),
          EditorView.domEventHandlers({
            mouseover: event => { this.tokenHint(event.target); },
            click: event => { this.hint.setText(this.tokenHint(event.target)); },
          }),
          EditorView.contentAttributes.of({ "aria-labelledby": this.label.id, spellcheck: "false" }),
          keymap.of([
            { key: "Mod-f", run: () => this.toggleSearch(), scope: "editor search-panel" },
            { key: "Enter", run: (view) => {
              view.dispatch(view.state.replaceSelection(view.state.lineBreak + /^\s*/.exec(view.state.doc.lineAt(view.state.selection.main.head).text)![0]));
              return true;
            } },
            { key: "Alt-Enter", run: view => {
              const { node, offset } = view.domAtPos(view.state.selection.main.head);
              const target = node.nodeType === 1 ? node.childNodes[offset] ?? node : node;
              const hint = this.tokenHint(target);
              this.hint.setText(hint);
              return Boolean(hint);
            } },
            ...searchKeymap, ...defaultKeymap, ...historyKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.selectionSet) this.hint.empty();
            if (update.docChanged) this.edited(true);
          }),
        ],
      }),
    });
    if (!draft || draft.text === this.base) this.savedDocument = this.editor.state.doc;
    if (draft && draft.base !== source) this.showConflict();
    else this.edited();
    this.editor.dom.ownerDocument.addEventListener("visibilitychange", this.onVisibility);
  }

  toggleSearch() {
    return closeSearchPanel(this.editor) || openSearchPanel(this.editor);
  }

  private tokenHint(target: EventTarget | null) {
    const node = target as Node | null;
    const element = node?.nodeType === 1 ? node as Element : node?.parentElement;
    const token = element?.closest<HTMLElement>("[data-finance-account], .finance-token-operator, .finance-token-review");
    if (!token) return "";
    const account = token.dataset.financeAccount;
    if (account && this.accountSource !== undefined && this.hintEngine) {
      this.accountInfo ??= this.hintEngine.accountDescriptions(this.accountSource);
      const description = this.accountInfo.get(account);
      if (description && description !== account) token.title = description;
      else token.removeAttribute("title");
    }
    return token.title;
  }

  private useAccountSource(source: string) {
    if (source !== this.accountSource) {
      this.accountSource = source;
      this.accountInfo = undefined;
    }
  }

  private text() { return this.editor.state.sliceDoc(); }

  private edited(changed = false) {
    if (changed) {
      this.issues.empty();
      clearTimeout(this.draftTimer);
      this.draftTimer = setTimeout(() => this.backup(), 200);
    }
    if (!this.conflict)
      this.status.setText(this.editor.state.doc === this.savedDocument ? tf($ => $.editor.saved) : tf($ => $.editor.autosaving));
    ++this.revision;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), 650);
  }

  private backup() {
    clearTimeout(this.draftTimer);
    const current = this.text();
    const text = current === this.base ? this.unconfirmedSave ?? current : current;
    this.draftOnDisk = this.slot.store(text === this.base ? undefined : { base: this.base, text });
    if (!this.draftOnDisk) this.status.setText(tf($ => $.editor.draftSaveFailed));
  }

  private onVisibility = () => {
    if (this.editor.dom.ownerDocument.hidden) this.backup();
  };

  private show(problems: BeancountError[]) {
    this.issues.empty();
    const lines = new Set<number>();
    for (const problem of problems) {
      if (!problem.line || problem.line > this.editor.state.doc.lines || (problem.file && problem.file !== this.file.path)) continue;
      lines.add(problem.line);
    }
    const marks = Array.from(lines, line => Decoration.line({ class: "finance-error-line" })
      .range(this.editor.state.doc.line(line).from));
    this.editor.dispatch({ effects: setErrorLines.of(Decoration.set(marks, true)) });
    for (const problem of problems.slice(0, 20)) {
      if (problem.line && (!problem.file || problem.file === this.file.path)) {
        const line = problem.line;
        this.issues.createEl("button", { text: describe(problem) }).onclick = () => this.revealLine(line);
      } else if (problem.file && problem.file !== this.file.path) {
        const path = problem.file;
        const line = problem.line ?? 1;
        this.issues.createEl("button", { text: describe(problem) }).onclick = () => void this.host.open(path, line);
      } else {
        this.issues.createDiv({ text: describe(problem) });
      }
    }
    if (problems.length > 20) this.issues.createDiv({ text: tf($ => $.editor.moreErrors, { count: (problems.length - 20) }) });
  }

  async format() {
    const before = this.text();
    try {
      const { formatSource } = await this.host.engine();
      if (this.closed || before !== this.text()) return;
      const { formatted, errors } = formatSource(before);
      if (errors.length) this.show(errors);
      else if (formatted !== null) {
        const output = formatted.replace(/\r?\n/g, this.editor.state.lineBreak);
        if (output !== before) {
          const state = this.editor.state;
          const cursor = state.selection.main.head;
          const line = state.doc.lineAt(cursor);
          const changes = state.changes({ from: 0, to: state.doc.length, insert: output });
          const formattedDoc = changes.apply(state.doc);
          const nextLine = formattedDoc.line(Math.min(line.number, formattedDoc.lines));
          this.editor.dispatch({
            changes,
            selection: { anchor: Math.min(nextLine.from + cursor - line.from, nextLine.to) },
            annotations: isolateHistory.of("full"),
          });
        }
      }
      this.editor.focus();
    } catch (error) {
      this.status.setText(String(error));
    }
  }

  async save() {
    if (this.closed) return;
    clearTimeout(this.timer);
    const revision = this.revision;
    if (this.writing) {
      const active = this.writing;
      await active.task;
      if (!this.closed && revision === this.revision && revision !== active.revision)
        await this.save();
      return;
    }
    const task = this.host.writes.run(() => this.write(revision));
    this.writing = { revision, task };
    try {
      await task;
    } finally {
      this.writing = undefined;
    }
  }

  private async write(revision: number) {
    if (this.closed || revision !== this.revision) return;
    const document = this.editor.state.doc;
    const text = this.text();
    const path = this.file.path;
    const obsolete = () => this.closed || revision !== this.revision || path !== this.file.path;
    try {
      const engine = await this.host.engine();
      const files = this.host.isBookPath(path) ? await this.host.read() : undefined;
      const selected = files ? bookPaths(files) : undefined;
      if (files && !(path in files)) throw Error(tf($ => $.editor.fileRemovedFromBook));
      if (obsolete()) return;
      if (files && files[path] !== this.base && files[path] !== text) this.showConflict();
      this.hintEngine = engine;
      const accountSource = !files || !selected || path === selected.accounts ? text : files[selected.accounts];
      const categorySource = !selected ? undefined : path === selected.categories ? text :
        files && engine.includesCategories(files[selected.main], selected) ? files[selected.categories] : undefined;
      this.useAccountSource(files && categorySource !== undefined ? accountSource + "\n" + categorySource : accountSource);
      const isUnlinkedCategory = Boolean(files && selected && path === selected.categories && !engine.includesCategories(files[selected.main], selected));
      const problems = files && !isUnlinkedCategory ? engine.diagnostics({ ...files, [path]: text }, path)
        : engine.standaloneDiagnostics(text);
      this.show(problems);
      if (this.conflict) return;
      if (problems.length) {
        if (text !== this.base) {
          this.backup();
          if (this.draftOnDisk) this.status.setText(tf($ => $.editor.draftSavedLocally));
        } else this.status.setText(tf($ => $.editor.validationFailed));
        return;
      }
      if (text !== this.base) {
        const update = (current: string) => {
          if (obsolete()) throw Error(tf($ => $.editor.contentOrPathChanged));
          if (current === text) return current;
          if (current !== this.base) {
            this.showConflict();
            throw Error(tf($ => $.editor.externalChangeError));
          }
          return text;
        };
        if (files) {
          await this.host.writes.process(files, path, update, latest => {
            const current = bookPaths(latest);
            const linked = path !== current.categories || engine.includesCategories(latest[current.main], current);
            const errors = linked ? engine.diagnostics({ ...latest, [path]: text }, path) : engine.standaloneDiagnostics(text);
            if (errors.length) {
              if (!obsolete()) this.show(errors);
              throw Error(describe(errors[0]));
            }
          });
        } else await this.app.vault.process(this.file, update);
        this.recordSave(text, document);
      }
      this.savedDocument = document;
      if (revision === this.revision) this.status.setText(tf($ => $.editor.saved));
    } catch (error) {
      if (error instanceof BookWriteConflict && error.committed) {
        if (error.target === "confirmed") {
          this.recordSave(text, document);
          if (!obsolete()) this.status.setText(error.message);
        } else {
          this.unconfirmedSave = text;
          this.backup();
          this.showConflict(error.message);
        }
        return;
      }
      if (obsolete()) return;
      if (text !== this.base) this.backup();
      if (this.conflict) this.showConflict();
      else if (error instanceof BookWriteConflict) this.status.setText(error.message);
      else this.status.setText(tf($ => $.editor.saveFailed, { detail: (error instanceof Error ? error.message : String(error)) }));
    }
  }

  private recordSave(text: string, document: Text) {
    this.base = text;
    this.unconfirmedSave = undefined;
    this.savedDocument = document;
    this.backup();
  }

  private showConflict(message: string = tf($ => $.editor.externalChangeTitle)) {
    this.conflict = true;
    this.recover.hidden = false;
    this.status.setText(message);
  }

  renamed() {
    this.label.setText(this.file.name);
    this.backup();
    this.edited();
  }

  private async reload() {
    const draft = this.text();
    try {
      const source = await this.app.vault.read(this.file);
      await this.issues.win.navigator.clipboard.writeText(draft);
      if (this.closed || draft !== this.text()) return;
      this.loadSource(source);
      this.status.setText(tf($ => $.editor.reloadedDraftCopied));
    } catch (error) {
      if (!this.closed) this.status.setText(String(error));
    }
  }

  private loadSource(source: string) {
    this.base = source;
    this.unconfirmedSave = undefined;
    this.conflict = false;
    this.recover.hidden = true;
    this.editor.dispatch({
      changes: { from: 0, to: this.editor.state.doc.length, insert: Text.of(source.split(/\r?\n/)) },
      effects: this.lineEnding.reconfigure(EditorState.lineSeparator.of(source.includes("\r\n") ? "\r\n" : "\n")),
      annotations: Transaction.addToHistory.of(false),
    });
    this.savedDocument = this.editor.state.doc;
    this.backup();
  }

  async revealSourceLine(line: number, expectedSource: string | undefined) {
    if (line === 1 && expectedSource === undefined) {
      this.revealLine(line);
      return;
    }
    const path = this.file.path;
    const source = await this.app.vault.adapter.read(path);
    if (this.closed || path !== this.file.path) return;
    if (expectedSource !== undefined && source !== expectedSource)
      throw Error(tf($ => $.editor.staleSource));
    const displayed = this.text();
    if (displayed !== source) {
      if (displayed !== this.base || this.writing) {
        if (source !== this.base) this.showConflict();
        throw Error(tf($ => $.editor.draftBlocksJump));
      }
      this.loadSource(source);
    }
    this.revealLine(line);
  }

  revealLine(line: number) {
    const from = this.editor.state.doc.line(Math.max(1, Math.min(line, this.editor.state.doc.lines))).from;
    this.editor.dispatch({
      selection: { anchor: from },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    this.editor.focus();
  }

  async finish() {
    if (this.closed) return;
    this.backup();
    if (this.text() !== this.base && !this.conflict) await this.save();
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.draftTimer);
    this.editor.dom.ownerDocument.removeEventListener("visibilitychange", this.onVisibility);
    this.slot.release();
    this.editor.destroy();
  }
}
