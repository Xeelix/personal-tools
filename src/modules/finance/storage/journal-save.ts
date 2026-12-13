import { tf } from "../locale";
import { isList, isRecord } from "../../../core/values";
import type { DraftEntry } from "../domain/ledger";

export type Row = { entry: DraftEntry; touched: boolean };
export type Receipt = { lines: number[] };
type Pending = {
  kind: "pending";
  rows: Row[];
  before: string;
  after: string;
  afterLength?: number;
  receipt: Receipt;
  proposed: string;
  path?: string;
};
type Saved = { kind: "saved"; rows: Row[]; receipt: Receipt; after: string; afterLength?: number; proposed?: string; path?: string };
type Stored = { kind: "draft"; rows: Row[] } | Pending | Saved;
export type Review = { kind: "review"; rows: Row[]; source: string; proposed?: string };
export type InputState = { kind: "draft"; rows: Row[]; restored?: boolean } |
  { kind: "saved"; rows: Row[]; receipt: Receipt } | Review;

type LocalStorage = {
  loadLocalStorage(key: string): unknown;
  saveLocalStorage(key: string, value: unknown): void;
};
const key = "personal-tools:operation-draft-v2";
const rowFields = ["id", "kind", "date", "account", "source", "target", "amount", "currency",
  "received", "receivedCurrency", "narration"] as const;
const isDigest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const positiveInteger = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
function isRow(row: unknown): row is Row {
  if (!isRecord(row) || typeof row.touched !== "boolean" || !isRecord(row.entry)) return false;
  const { entry } = row;
  return rowFields.every(field => typeof entry[field] === "string") &&
    typeof entry.id === "string" && /^[a-f0-9]{32}$/.test(entry.id) &&
    (entry.reason === undefined || entry.reason === "opening") && typeof entry.kind === "string" &&
    ["Расход", "Доход", "Возврат", "Перевод", "Обмен", "Сверка"].includes(entry.kind);
}
const isReceipt = (value: unknown, rows: Row[]) => isRecord(value) && isList(value.lines) &&
  value.lines.length > 0 && value.lines.length === rows.filter(row => row.touched).length &&
  value.lines.every(positiveInteger);

function isStored(value: unknown): value is Stored {
  if (!isRecord(value) || !isList(value.rows) || !value.rows.every(isRow) ||
      new Set(value.rows.map(row => row.entry.id)).size !== value.rows.length) return false;
  if (value.kind === "draft") return true;
  if (value.path !== undefined && (typeof value.path !== "string" || !value.path)) return false;
  if (!isReceipt(value.receipt, value.rows) || !isDigest(value.after) ||
      (value.afterLength !== undefined && !positiveInteger(value.afterLength))) return false;
  const proposed = typeof value.proposed === "string" && value.proposed.length > 0;
  if (value.kind === "saved") return value.proposed === undefined || proposed;
  return value.kind === "pending" && proposed && isDigest(value.before) && value.before !== value.after;
}

async function digest(source: string) {
  const bytes = new TextEncoder().encode(source);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    byte => byte.toString(16).padStart(2, "0")).join("");
}

async function matchesSaved(source: string, current: string, saved: { after: string; afterLength?: number }) {
  if (current === saved.after) return true;
  const length = saved.afterLength;
  return length !== undefined && length < source.length && source[length - 1] === "\n" &&
    await digest(source.slice(0, length)) === saved.after;
}

export class JournalOutcomeError extends Error {
  constructor() { super(tf($ => $.entry.recovery.reopenToVerify)); }
}

export class JournalSave {
  private unsavedDraft?: Row[];
  private readonly confirmedReceipts = new WeakMap<Receipt, Saved>();
  private acknowledging?: Promise<boolean>;

  constructor(
    private readonly storage: LocalStorage,
    private readonly read: () => Promise<string>,
    private readonly currentPath?: () => string,
  ) {}

  private stored(): Stored | null {
    const value = this.storage.loadLocalStorage(key);
    if (value == null) return null;
    if (isStored(value)) return value;
    throw Error(tf($ => $.entry.recovery.corruptDraft));
  }

  private write(state: Stored | null) {
    try {
      this.storage.saveLocalStorage(key, state);
      if (JSON.stringify(this.storage.loadLocalStorage(key) ?? null) !== JSON.stringify(state)) throw Error();
    } catch {
      throw Error(tf($ => $.entry.recovery.draftStateSaveFailed));
    }
  }

  private clearDraft() {
    this.write(null);
    this.unsavedDraft = undefined;
  }

  async recover(): Promise<InputState> {
    // A newly opened form waits for the previous form's receipt check to settle.
    if (this.acknowledging) await this.acknowledging.catch(() => {});
    const stored = this.stored();
    if (this.unsavedDraft && (!stored || stored.kind === "draft"))
      return { kind: "draft", rows: this.unsavedDraft };
    if (!stored) return { kind: "draft", rows: [] };
    if (stored.kind === "draft") return stored;
    const path = this.currentPath?.();
    const source = await this.read();
    if (path !== this.currentPath?.()) throw Error(tf($ => $.entry.recovery.journalPathChangedDuringRestore));
    if (stored.path !== undefined && stored.path !== path)
      return { kind: "review", rows: stored.rows, source, proposed: stored.proposed };
    const current = await digest(source);
    if (await matchesSaved(source, current, stored)) {
      if (stored.kind === "saved") return this.confirmReceipt(stored);
      const { rows, after, afterLength, receipt, proposed, path } = stored;
      const saved: Saved = { kind: "saved", rows, after, afterLength, receipt, proposed, ...(path !== undefined && { path }) };
      this.write(saved);
      return this.confirmReceipt(saved);
    }
    if (stored.kind === "saved")
      return { kind: "review", rows: stored.rows, source, proposed: stored.proposed };
    if (current === stored.before) {
      this.write({ kind: "draft", rows: stored.rows });
      return { kind: "draft", rows: stored.rows, restored: true };
    }
    return { kind: "review", rows: stored.rows, source, proposed: stored.proposed };
  }

  private confirmReceipt(saved: Saved): InputState {
    this.confirmedReceipts.set(saved.receipt, saved);
    return { kind: "saved", rows: saved.rows, receipt: saved.receipt };
  }

  private stillSaved(saved: Saved) {
    return JSON.stringify(this.stored()) === JSON.stringify(saved);
  }

  private async confirmedSource(saved: Saved) {
    const path = this.currentPath?.();
    if (saved.path !== undefined && saved.path !== path) return;
    const source = await this.read();
    if (!await matchesSaved(source, await digest(source), saved)) return;
    // Sync can replace the journal while its fingerprint is being computed.
    if (await this.read() === source && this.currentPath?.() === path && this.stillSaved(saved)) return source;
    return undefined;
  }

  async sourceForReceipt(receipt: Receipt, line: number) {
    const saved = this.confirmedReceipts.get(receipt);
    if (!saved?.receipt.lines.includes(line) || !this.stillSaved(saved)) return;
    return this.confirmedSource(saved);
  }

  storeDraft(rows: Row[]) {
    this.requireDraft();
    try {
      if (rows.length) this.write({ kind: "draft", rows });
      else this.clearDraft();
      this.unsavedDraft = undefined;
    } catch (error) {
      this.unsavedDraft = rows;
      throw error;
    }
  }

  private requireDraft() {
    const stored = this.stored();
    if (!stored || stored.kind === "draft") return;
    throw Error(tf($ => $.entry.recovery.previousSaveUnverified));
  }

  async resolve(review: Review, keep: boolean): Promise<InputState> {
    const current = await this.recover();
    if (current.kind !== "review" || current.source !== review.source ||
        JSON.stringify(current.rows) !== JSON.stringify(review.rows)) return current;
    const rows = keep ? current.rows : [];
    if (rows.length) {
      this.write({ kind: "draft", rows });
    } else this.clearDraft();
    return { kind: "draft", rows };
  }

  async acknowledge(receipt: Receipt): Promise<boolean> {
    if (this.acknowledging) return this.acknowledging;
    const saved = this.confirmedReceipts.get(receipt);
    if (!saved || !this.stillSaved(saved)) return false;
    const request = this.confirmedSource(saved).then(source => {
      if (source === undefined || !this.stillSaved(saved)) return false;
      this.clearDraft();
      return true;
    }).finally(() => { this.acknowledging = undefined; });
    this.acknowledging = request;
    return request;
  }

  async append(
    rows: Row[],
    edit: { before: string; after: string; lines: number[] },
    process: (update: (prior: string) => string) => Promise<string>,
  ): Promise<InputState> {
    this.requireDraft();
    const path = this.currentPath?.();
    const [before, after] = await Promise.all([digest(edit.before), digest(edit.after)]);
    if (this.currentPath?.() !== path) throw Error(tf($ => $.entry.recovery.journalPathChangedBeforeSave));
    this.requireDraft();
    this.write({
      kind: "pending", rows, before, after, afterLength: edit.after.length,
      receipt: { lines: edit.lines }, proposed: edit.after.slice(edit.before.length), ...(path !== undefined && { path }),
    });
    this.unsavedDraft = undefined;
    try {
      await process(prior => {
        if (prior !== edit.before) throw Error(tf($ => $.entry.recovery.journalChangedBeforeSave));
        return edit.after;
      });
    } catch {
      // A write can succeed before the vault call reports an error. Read the journal to determine the outcome.
    }
    try { return await this.recover(); }
    catch { throw new JournalOutcomeError(); }
  }

}
