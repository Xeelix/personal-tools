import { collator } from "../locale";
export type DirectoryNode<T> = {
  path: string;
  segment: string;
  account?: T;
  children: DirectoryNode<T>[];
};

const order = collator({ numeric: true });

export function directoryTree<T extends { account: string }>(root: string, accounts: readonly T[]): DirectoryNode<T> {
  const tree: DirectoryNode<T> = { path: root, segment: root, children: [] };
  const nodes = new Map([[root, tree]]);
  for (const account of accounts) {
    const [group, ...segments] = account.account.split(":");
    if (group !== root) continue;
    let current = tree;
    for (const segment of segments) {
      const path = current.path + ":" + segment;
      let child = nodes.get(path);
      if (!child) {
        child = { path, segment, children: [] };
        nodes.set(path, child);
        current.children.push(child);
      }
      current = child;
    }
    current.account = account;
  }
  for (const node of nodes.values())
    node.children.sort((a, b) => order.compare(a.segment, b.segment) || a.path.localeCompare(b.path));
  return tree;
}
