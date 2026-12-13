import { tf } from "../locale";
import { baseFolder, financeFolder } from "../../../core/paths";
import { layout, paths, resolveBookPaths, type Book } from "../domain/book";

const { main } = layout;
const children = paths.slice(1);
const starter: Book = {
  ...Object.fromEntries(children.map(path => [path, ""])),
  [main]: ['option "operating_currency" "USD"', ...children.map(path => `include "${path.slice(financeFolder.length + 1)}"`), ""].join("\n"),
};

interface SetupHost {
  kind(path: string): "file" | "folder" | undefined;
  read(path: string): Promise<string>;
  createFile(path: string, source: string, checkReady: () => void): Promise<void>;
  createFolder(path: string): Promise<void>;
}

export function canCreateBook(host: Pick<SetupHost, "kind">) {
  return resolveBookPaths(host.kind).kind === "empty";
}

export async function createBook(host: SetupHost, validate: (files: Book) => void) {
  const initial = resolveBookPaths(path => host.kind(path));
  if (initial.kind === "book") return;
  if (initial.kind === "conflict") throw Error(initial.reason);
  const staged = new Set<string>();
  const checkReady = () => {
    for (const path of paths) {
      const kind = host.kind(path);
      if (kind === "folder") throw Error(tf($ => $.onboarding.folderAtPath, { path }));
      if (staged.has(path) && !kind) throw Error(tf($ => $.onboarding.fileDisappeared, { path }));
      if (!staged.has(path) && kind) throw Error(tf($ => $.onboarding.fileAtPath, { path }));
    }
  };

  validate(starter);
  checkReady();
  for (const folder of [baseFolder, financeFolder]) {
    const kind = host.kind(folder);
    if (kind === "file") throw Error(tf($ => $.onboarding.fileAtPath, { path: folder }));
    if (!kind) {
      try { await host.createFolder(folder); }
      catch (error) { if (host.kind(folder) !== "folder") throw error; }
    }
  }
  for (const path of children) {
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
