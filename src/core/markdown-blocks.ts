import type { MarkdownRenderChild, Plugin } from "obsidian";

// A note can outlive the plugin. Release each block on whichever unloads first.
export function registerBlocks(plugin: Plugin, language: string,
  create: (root: HTMLElement, source: string) => MarkdownRenderChild) {
  const blocks = new Set<MarkdownRenderChild>();
  let disposed = false;
  plugin.register(() => {
    disposed = true;
    for (const block of blocks) block.unload();
    blocks.clear();
  });
  plugin.registerMarkdownCodeBlockProcessor(language, (source, root, ctx) => {
    if (disposed) return;
    const block = create(root, source);
    blocks.add(block);
    block.register(() => blocks.delete(block));
    ctx.addChild(block);
  });
}
