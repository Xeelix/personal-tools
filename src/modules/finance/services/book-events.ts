import { Component, type Plugin } from "obsidian";
import { paths } from "../domain/book";

const affectsBook = (path: string) => paths.some(p => p === path || p.startsWith(path + "/"));

export function watchBook(plugin: Plugin, invalidate: () => void, refresh: () => void) {
  const { workspace, vault } = plugin.app;
  let timer: number | undefined;
  let pending = false;
  let disposed = false;
  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, 120);
  };
  const changed = (file: { path: string }, previousPath?: string) => {
    if (!affectsBook(file.path) && !(previousPath && affectsBook(previousPath))) return;
    invalidate();
    // Invalidate immediately, but coalesce initial events before repainting restored views.
    if (workspace.layoutReady) schedule();
    else pending = true;
  };
  plugin.register(() => { disposed = true; window.clearTimeout(timer); });
  plugin.registerEvent(vault.on("create", changed));
  plugin.registerEvent(vault.on("modify", changed));
  plugin.registerEvent(vault.on("delete", changed));
  plugin.registerEvent(vault.on("rename", changed));
  workspace.onLayoutReady(() => { if (pending && !disposed) schedule(); });
}

export function watchClock(plugin: Plugin, check: () => void) {
  const { workspace } = plugin.app;
  const windows = new Map<Window, Component>();
  const attach = (win: Window) => {
    if (windows.has(win)) return;
    const scope = plugin.addChild(new Component());
    windows.set(win, scope);
    const doc = win.document;
    scope.registerDomEvent(win, "focus", check);
    scope.registerDomEvent(doc, "visibilitychange", () => { if (!doc.hidden) check(); });
  };
  attach(window);
  workspace.iterateAllLeaves(leaf => attach(leaf.getContainer().win));
  plugin.registerEvent(workspace.on("window-open", (_, win) => attach(win)));
  plugin.registerEvent(workspace.on("window-close", (_, win) => {
    const scope = windows.get(win);
    if (scope) plugin.removeChild(scope);
    windows.delete(win);
  }));
  plugin.registerEvent(workspace.on("active-leaf-change", check));
  plugin.register(() => windows.clear());
  check();
}
