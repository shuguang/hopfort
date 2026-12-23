/**
 * 无限级分类树 O(N) 内存组装与扁平化工具（配合后端邻接表 parent_id + 物化路径 path_ids）。
 */

export interface FlatTreeInput {
  id: string;
  parent_id: string | null;
}

export interface TreeNode<T extends FlatTreeInput> {
  item: T;
  depth: number;
  children: TreeNode<T>[];
}

/** O(N) 将扁平节点列表组装为无限级树 */
export function buildTree<T extends FlatTreeInput>(items: T[]): TreeNode<T>[] {
  const nodeMap = new Map<string, TreeNode<T>>();
  for (const item of items) {
    nodeMap.set(item.id, { item, depth: 0, children: [] });
  }

  const roots: TreeNode<T>[] = [];
  for (const item of items) {
    const node = nodeMap.get(item.id)!;
    if (item.parent_id && nodeMap.has(item.parent_id) && item.parent_id !== item.id) {
      nodeMap.get(item.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const assignDepth = (nodes: TreeNode<T>[], depth: number) => {
    for (const n of nodes) {
      n.depth = depth;
      assignDepth(n.children, depth + 1);
    }
  };
  assignDepth(roots, 0);

  return roots;
}

/** 深度优先将树拍平，保留 depth 供下拉框层级缩进展示 */
export function flattenTree<T extends FlatTreeInput>(
  roots: TreeNode<T>[],
): Array<{ item: T; depth: number; hasChildren: boolean }> {
  const out: Array<{ item: T; depth: number; hasChildren: boolean }> = [];
  const walk = (nodes: TreeNode<T>[]) => {
    for (const n of nodes) {
      out.push({ item: n.item, depth: n.depth, hasChildren: n.children.length > 0 });
      walk(n.children);
    }
  };
  walk(roots);
  return out;
}

/** 计算节点自身及所有子孙节点 ID 集合（用于点击父节点筛选整棵子树） */
export function collectSubtreeIds<T extends FlatTreeInput>(
  items: T[],
  targetId: string,
): Set<string> {
  const roots = buildTree(items);
  const result = new Set<string>();

  const collect = (node: TreeNode<T>) => {
    result.add(node.item.id);
    for (const child of node.children) collect(child);
  };

  const find = (nodes: TreeNode<T>[]): boolean => {
    for (const n of nodes) {
      if (n.item.id === targetId) {
        collect(n);
        return true;
      }
      if (find(n.children)) return true;
    }
    return false;
  };
  find(roots);
  return result;
}

