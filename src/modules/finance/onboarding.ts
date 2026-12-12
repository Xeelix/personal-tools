import { tf } from "./locale";
import { categoriesPath, nestedBookFilePaths, paths, resolveBookPaths, type Book } from "./book";
const [main, accounts, journal, prices] = paths;
const folder = "Finance";

const starter: Book = {
  [main]: ['option "operating_currency" "USD"', ...paths.slice(1).map(path => 'include "' + path + '"'), ""].join("\n"),
  [accounts]: "",
  [journal]: "",
  [prices]: "",
};

interface SetupHost {
  kind(path: string): "file" | "folder" | undefined;
  read(path: string): Promise<string>;
  createFile(path: string, source: string, checkReady: () => void): Promise<void>;
  createFolder(path: string): Promise<void>;
  hasLegacyOperations(): boolean;
}

export function canCreateBook(host: Pick<SetupHost, "kind" | "hasLegacyOperations">) {
  return resolveBookPaths(host.kind).kind === "empty" && !host.hasLegacyOperations();
}

export async function createBook(host: SetupHost, validate: (files: Book) => void) {
  if (host.hasLegacyOperations()) throw Error(tf($ => $.onboarding.legacyOperationFiles));
  const initial = resolveBookPaths(host.kind);
  if (initial.kind === "book") return;
  if (initial.kind === "conflict") throw Error(initial.reason);
  const staged = new Set<string>();
  const checkReady = () => {
    if (nestedBookFilePaths.some(path => host.kind(path)))
      throw Error(tf($ => $.book.multipleLocations));
    if (host.kind(categoriesPath))
      throw Error(tf($ => $.onboarding.categoriesFileAppeared));
    if (host.hasLegacyOperations())
      throw Error(tf($ => $.onboarding.legacyOperationFiles));
    for (const path of paths) {
      const kind = host.kind(path);
      if (kind === "folder") throw Error(tf($ => $.onboarding.folderAtPath, { path }));
      if (staged.has(path) && !kind) throw Error(tf($ => $.onboarding.fileDisappeared, { path }));
      if (!staged.has(path) && kind) throw Error(tf($ => $.onboarding.fileAtPath, { path }));
    }
  };

  validate(starter);
  checkReady();
  const kind = host.kind(folder);
  if (kind === "file") throw Error(tf($ => $.onboarding.fileAtPath, { path: folder }));
  if (!kind) {
    try { await host.createFolder(folder); }
    catch (error) { if (host.kind(folder) !== "folder") throw error; }
  }
  for (const path of [accounts, journal, prices]) {
    checkReady();
    await host.createFile(path, starter[path], checkReady);
    staged.add(path);
  }

  checkReady();
  const files = { ...starter };
  for (const path of staged) files[path] = await host.read(path);
  checkReady();
  validate(files);
  await host.createFile(main, starter[main], checkReady);
  staged.add(main);
  checkReady();
}
