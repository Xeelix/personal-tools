import { tf } from "./locale";
import type { DraftEntry } from "./ledger";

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
export type Review = { kind: "review"; rows: Row[]; source: string; proposed?: string; legacy?: boolean };
export type InputState = { kind: "draft"; rows: Row[]; restored?: boolean } |
  { kind: "saved"; rows: Row[]; receipt: Receipt } | Review;

type LocalStorage = {
  loadLocalStorage(key: string): unknown;
  saveLocalStorage(key: string, value: unknown): void;
};
const key = "personal-tools:operation-draft-v2";
const legacyKey = "personal-tools:operation-draft-v1";
const rowFields = ["id", "kind", "date", "account", "source", "target", "amount", "currency",
  "received", "receivedCurrency", "narration"] as const;
const isDigest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const isSavedLength = (value?: number) => value === undefined || Number.isSafeInteger(value) && value > 0;
const isRows = (value: unknown): value is Row[] => Array.isArray(value) && value.every(row =>
  typeof row?.touched === "boolean" && row.entry &&
  rowFields.every(field => typeof row.entry[field] === "string") &&
  /^[a-f0-9]{32}$/.test(row.entry.id) &&
  (row.entry.reason === undefined || ["opening", "unaccounted", "revaluation"].includes(row.entry.reason)) &&
  ["Расход", "Доход", "Возврат", "Перевод", "Обмен", "Сверка"].includes(row.entry.kind)) &&
  new Set(value.map(row => row.entry.id)).size === value.length;
const isReceipt = (value: Receipt | undefined, rows: Row[]) => Array.isArray(value?.lines) &&
  value.lines.length > 0 && value.lines.length === rows.filter(row => row.touched).length &&
  value.lines.every(line => Number.isSafeInteger(line) && line > 0);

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
    const value = this.storage.loadLocalStorage(key) as Stored | null;
    if (value == null) return null;
    if (isRows(value.rows)) {
      if (value.kind !== "draft" && value.path !== undefined && (typeof value.path !== "string" || !value.path))
        throw Error(tf($ => $.entry.recovery.corruptDraft));
      if (value.kind === "draft") return value;
      if (value.kind === "saved" && isReceipt(value.receipt, value.rows) &&
          isDigest(value.after) && isSavedLength(value.afterLength) &&
          (value.proposed === undefined || typeof value.proposed === "string" && value.proposed.length > 0)) return value;
      if (value.kind === "pending" && isReceipt(value.receipt, value.rows) &&
          isDigest(value.before) && isDigest(value.after) && value.before !== value.after && isSavedLength(value.afterLength) &&
          typeof value.proposed === "string" && value.proposed) return value;
    }
    throw Error(tf($ => $.entry.recovery.corruptDraft));
  }

  private write(state: Stored | null, storageKey = key) {
    try {
      this.storage.saveLocalStorage(storageKey, state);
      if (JSON.stringify(this.storage.loadLocalStorage(storageKey) ?? null) !== JSON.stringify(state)) throw Error();
    } catch {
      throw Error(tf($ => $.entry.recovery.draftStateSaveFailed));
    }
  }

  private clearDraft() {
    if (this.storage.loadLocalStorage(legacyKey) != null) this.write(null, legacyKey);
    this.write(null);
    this.unsavedDraft = undefined;
  }

  async recover(): Promise<InputState> {
    // A newly opened form waits for the previous form's receipt check to settle.
    if (this.acknowledging) await this.acknowledging.catch(() => {});
    const stored = this.stored();
    if (this.unsavedDraft && (!stored || stored.kind === "draft"))
      return { kind: "draft", rows: this.unsavedDraft };
    if (!stored) {
      const legacy = this.storage.loadLocalStorage(legacyKey);
      if (legacy == null) return { kind: "draft", rows: [] };
      if (!isRows(legacy)) throw Error(tf($ => $.entry.recovery.corruptOldDraft));
      if (!legacy.some(row => row.touched)) return { kind: "draft", rows: [] };
      return { kind: "review", rows: legacy, legacy: true, source: await this.read() };
    }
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
    if (stored?.kind === "draft") return;
    if (!stored) {
      const legacy = this.storage.loadLocalStorage(legacyKey);
      if (legacy == null || isRows(legacy) && !legacy.some(row => row.touched)) return;
    }
    throw Error(tf($ => $.entry.recovery.previousSaveUnverified));
  }

  async resolve(review: Review, keep: boolean): Promise<InputState> {
    const current = await this.recover();
    if (current.kind !== "review" || current.source !== review.source ||
        JSON.stringify(current.rows) !== JSON.stringify(review.rows)) return current;
    const rows = keep ? current.rows : [];
    if (rows.length) {
      this.write({ kind: "draft", rows });
      if (current.legacy) this.write(null, legacyKey);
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
