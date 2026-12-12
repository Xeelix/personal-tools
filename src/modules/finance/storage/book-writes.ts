import { tf } from "../locale";
import type { Book } from "../domain/book";

type Update = (current: string) => string;
type Validate = (current: Book) => void;

interface WriteHost {
  read(): Promise<Book>;
  matchesPaths?(files: Book): boolean;
  process(path: string, update: Update): Promise<string>;
}

function dependenciesMatch(before: Book, after: Book, target: string) {
  return Object.keys({ ...before, ...after }).every(path =>
    path === target || before[path] === after[path]);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export class BookWriteConflict extends Error {
  constructor(
    message: string,
    readonly committed = false,
    readonly target: "confirmed" | "changed" | "unknown" = "unknown",
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class BookWrites {
  private queue = Promise.resolve();
  private revision = 0;

  constructor(private readonly host: WriteHost) {}

  changed() {
    ++this.revision;
  }

  run<T>(write: () => Promise<T>): Promise<T> {
    const task = this.queue.then(write);
    this.queue = task.then(() => {}, () => {});
    return task;
  }

  async process(files: Book, path: string, update: Update, validate: Validate): Promise<string> {
    const changed = new BookWriteConflict(tf($ => $.book.changedDuringSave));
    for (let attempt = 0; attempt < 3; ++attempt) {
      const revision = this.revision;
      const latest = await this.host.read();
      if (revision !== this.revision) continue;
      if (!(path in files) || !(path in latest) ||
          Object.keys(files).some(key => !(key in latest)) || Object.keys(latest).some(key => !(key in files)))
        throw new BookWriteConflict(tf($ => $.book.bookFilePathsChanged));
      if (!dependenciesMatch(files, latest, path)) {
        try {
          validate(latest);
        } catch (error) {
          throw new BookWriteConflict(tf($ => $.book.relatedFilesChanged, { detail: errorMessage(error) }), false, "unknown", { cause: error });
        }
      }
      let result: string;
      let proposed: string | undefined;
      let processError: unknown;
      try {
        result = await this.host.process(path, current => {
          if (this.host.matchesPaths && !this.host.matchesPaths(latest))
            throw new BookWriteConflict(tf($ => $.book.bookFilePathsChangedBeforeSaving));
          if (revision !== this.revision) throw changed;
          proposed = update(current);
          return proposed;
        });
      } catch (error) {
        if (error === changed) continue;
        const observed = proposed === undefined ? undefined : await this.host.read().catch(() => undefined);
        if (!observed || observed[path] !== proposed || proposed === undefined) throw error;
        result = proposed;
        processError = error;
      }
      let target: BookWriteConflict["target"] = "unknown";
      try {
        const after = await this.host.read();
        target = after[path] === result ? "confirmed" : "changed";
        if (target === "changed") throw Error(tf($ => $.book.targetChangedAgain));
        if (!dependenciesMatch(latest, after, path)) validate(after);
      } catch (error) {
        throw new BookWriteConflict(tf($ => $.book.savedNeedsReview, { detail: errorMessage(error) }), true, target);
      }
      if (processError !== undefined)
        throw new BookWriteConflict(tf($ => $.book.savedVaultError, { detail: errorMessage(processError) }), true, "confirmed");
      return result;
    }
    throw changed;
  }
}
