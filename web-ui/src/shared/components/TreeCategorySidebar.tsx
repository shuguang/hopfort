import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  GripVertical,
  PanelLeftClose,
  Plus,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import * as React from 'react';
import { createPortal } from 'react-dom';

import { TREE_SIDEBAR } from '@/shared/constants/defaults';
import { cn } from '@/shared/utils/cn';
import { buildTree, type FlatTreeInput, type TreeNode } from '@/shared/utils/tree';

export interface CategoryTreeItem extends FlatTreeInput {
  label: string;
  count: number;
}

export interface TreeCategorySidebarProps<T extends CategoryTreeItem> {
  items: T[];
  title?: string;
  allLabel: string;
  allCount: number;
  selectedId: string;
  onSelect: (id: string) => void;
  onAddRoot?: () => void;
  onManage?: () => void;
  onCollapse?: () => void;
  onAddChild?: (parent: T) => void;
  onDelete?: (item: T) => void;
  addChildTitle?: string;
  deleteTitle?: string;
  searchable?: boolean;
  /** 启用右侧拖拽调整宽度，并按此键持久化到 localStorage */
  resizableKey?: string;
  className?: string;
}

/**
 * 商业级无限级可折叠分类目录树侧边栏（自带标题栏、树内搜索、独立滚动与折叠开关，适配数十级分组）。
 */
export function TreeCategorySidebar<T extends CategoryTreeItem>({
  items,
  title,
  allLabel,
  allCount,
  selectedId,
  onSelect,
  onAddRoot,
  onManage,
  onCollapse,
  onAddChild,
  onDelete,
  addChildTitle = '新建下级',
  deleteTitle = '删除',
  searchable = false,
  resizableKey,
  className,
}: TreeCategorySidebarProps<T>) {
  const roots = React.useMemo(() => buildTree(items), [items]);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set());
  const [keyword, setKeyword] = React.useState('');
  const [hoveredTip, setHoveredTip] = React.useState<{
    label: string;
    count: number;
    top: number;
    left: number;
  } | null>(null);
  const fullStorageKey = resizableKey ? `${TREE_SIDEBAR.STORAGE_KEY_PREFIX}${resizableKey}` : null;
  const [width, setWidth] = React.useState<number>(() => {
    if (!fullStorageKey || typeof window === 'undefined') return TREE_SIDEBAR.DEFAULT_WIDTH;
    const saved = Number(window.localStorage.getItem(fullStorageKey));
    if (saved >= TREE_SIDEBAR.MIN_WIDTH && saved <= TREE_SIDEBAR.MAX_WIDTH) {
      return saved;
    }
    return TREE_SIDEBAR.DEFAULT_WIDTH;
  });
  const [isResizing, setIsResizing] = React.useState(false);

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!fullStorageKey) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setIsResizing(true);
    setHoveredTip(null);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const next = Math.min(
        TREE_SIDEBAR.MAX_WIDTH,
        Math.max(TREE_SIDEBAR.MIN_WIDTH, Math.round(startWidth + (ev.clientX - startX))),
      );
      setWidth(next);
    };

    const onUp = (ev: PointerEvent) => {
      const finalWidth = Math.min(
        TREE_SIDEBAR.MAX_WIDTH,
        Math.max(TREE_SIDEBAR.MIN_WIDTH, Math.round(startWidth + (ev.clientX - startX))),
      );
      window.localStorage.setItem(fullStorageKey, String(finalWidth));
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetWidth = () => {
    if (!fullStorageKey) return;
    setWidth(TREE_SIDEBAR.DEFAULT_WIDTH);
    window.localStorage.removeItem(fullStorageKey);
  };

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 计算子树总计数（含所有后代节点）
  const subtreeCount = React.useCallback((node: TreeNode<T>): number => {
    return node.item.count + node.children.reduce((acc, c) => acc + subtreeCount(c), 0);
  }, []);

  // 按关键字递归过滤树节点（命中的节点及其祖先链路都会保留并自动展开）
  const filteredRoots = React.useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return roots;
    const filterTree = (nodes: TreeNode<T>[]): TreeNode<T>[] => {
      const out: TreeNode<T>[] = [];
      for (const n of nodes) {
        const matchedChildren = filterTree(n.children);
        if (n.item.label.toLowerCase().includes(q) || matchedChildren.length > 0) {
          out.push({ ...n, children: matchedChildren });
        }
      }
      return out;
    };
    return filterTree(roots);
  }, [roots, keyword]);

  const isSearching = keyword.trim().length > 0;

  const renderNode = (node: TreeNode<T>) => {
    const { item, depth, children } = node;
    const hasChildren = children.length > 0;
    const isCollapsed = !isSearching && collapsed.has(item.id);
    const isSelected = selectedId === item.id;
    const total = subtreeCount(node);

    return (
      <React.Fragment key={item.id}>
        <div
          className={cn(
            'group flex items-center gap-1 rounded-lg py-1.5 pr-2 text-sm transition-colors',
            isSelected
              ? 'bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
              : 'text-[hsl(var(--foreground))] hover:bg-[hsl(var(--background)/0.85)]',
          )}
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
        >
          <button
            type="button"
            onClick={() => hasChildren && toggleCollapse(item.id)}
            className={cn(
              'flex h-4 w-4 shrink-0 items-center justify-center rounded text-[hsl(var(--muted-foreground))]',
              hasChildren ? 'hover:bg-[hsl(var(--muted))]' : 'pointer-events-none opacity-0',
            )}
            aria-label={isCollapsed ? '展开' : '收起'}
          >
            {isCollapsed ? (
              <ChevronRight className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelect(item.id)}
            onMouseEnter={(e) => {
              const labelEl = e.currentTarget.querySelector<HTMLElement>('[data-tree-label]');
              if (labelEl && labelEl.scrollWidth > labelEl.clientWidth + 1) {
                const rect = e.currentTarget.getBoundingClientRect();
                setHoveredTip({
                  label: item.label,
                  count: total,
                  top: rect.top + rect.height / 2,
                  left: rect.right + 12,
                });
              }
            }}
            onMouseLeave={() => setHoveredTip(null)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            {hasChildren && !isCollapsed ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-75" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 opacity-75" />
            )}
            <span data-tree-label="" className="truncate">
              {item.label}
            </span>
          </button>

          <span className="shrink-0 tabular-nums text-[11px] text-[hsl(var(--muted-foreground))]">
            {total}
          </span>

          {onAddChild || onDelete ? (
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              {onAddChild ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddChild(item);
                  }}
                  className="rounded p-0.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--background))] hover:text-[hsl(var(--primary))]"
                  data-tooltip={addChildTitle}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              ) : null}
              {onDelete ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(item);
                  }}
                  className="rounded p-0.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--background))] hover:text-[hsl(var(--destructive))]"
                  data-tooltip={deleteTitle}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {hasChildren && !isCollapsed ? children.map((child) => renderNode(child)) : null}
      </React.Fragment>
    );
  };

  return (
    <aside
      style={fullStorageKey ? { width: `${width}px` } : undefined}
      className={cn(
        'relative flex min-h-0 flex-col rounded-xl border border-[hsl(var(--border)/0.85)] bg-[hsl(var(--muted)/0.38)] p-2.5',
        className,
      )}
    >
      {title || onAddRoot || onManage || onCollapse ? (
        <div className="mb-2 flex shrink-0 items-center justify-between gap-1 px-1.5 pt-0.5">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-[hsl(var(--foreground))]">
              {title ?? '分组目录'}
            </span>
            <span className="rounded bg-[hsl(var(--background))] px-1.5 py-0.5 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
              {items.length}
            </span>
          </div>
          <div className="flex items-center gap-0.5">
            {onAddRoot ? (
              <button
                type="button"
                onClick={onAddRoot}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--background))] hover:text-[hsl(var(--primary))]"
                data-tooltip="新建分组"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            ) : null}
            {onManage ? (
              <button
                type="button"
                onClick={onManage}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--background))] hover:text-[hsl(var(--foreground))]"
                data-tooltip="管理分组（重命名 / 层级维护）"
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
            {onCollapse ? (
              <button
                type="button"
                onClick={onCollapse}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--background))] hover:text-[hsl(var(--foreground))]"
                data-tooltip="收起分组栏"
              >
                <PanelLeftClose className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {searchable || items.length > 6 ? (
        <div className="relative mb-2 shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索分组..."
            className="h-9 w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] pl-9 pr-2.5 text-sm outline-none transition-colors focus:border-[hsl(var(--primary))]"
          />
        </div>
      ) : null}

      <div
        className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5"
        onScroll={() => hoveredTip && setHoveredTip(null)}
      >
        {!isSearching ? (
          <button
            type="button"
            onClick={() => onSelect('ALL')}
            className={cn(
              'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors',
              selectedId === 'ALL'
                ? 'bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
                : 'text-[hsl(var(--foreground))] hover:bg-[hsl(var(--background)/0.85)]',
            )}
          >
            <span>{allLabel}</span>
            <span className="tabular-nums text-[11px] text-[hsl(var(--muted-foreground))]">
              {allCount}
            </span>
          </button>
        ) : null}

        {filteredRoots.map((root) => renderNode(root))}

        {isSearching && filteredRoots.length === 0 ? (
          <div className="py-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
            无匹配分组
          </div>
        ) : null}
      </div>

      {fullStorageKey ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整分组栏宽度"
          onPointerDown={handleResizeStart}
          onDoubleClick={resetWidth}
          className="group/resize absolute -right-2.5 inset-y-2 z-20 flex w-4 cursor-col-resize items-center justify-center"
        >
          <div
            className={cn(
              'h-full w-[2px] rounded-full transition-colors',
              isResizing
                ? 'bg-[hsl(var(--primary))]'
                : 'bg-transparent group-hover/resize:bg-[hsl(var(--primary)/0.45)]',
            )}
          />
          <div
            className={cn(
              'pointer-events-none absolute flex h-8 w-4 items-center justify-center rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--muted-foreground))] shadow-xs transition-all',
              isResizing
                ? 'border-[hsl(var(--primary))] text-[hsl(var(--primary))] opacity-100'
                : 'opacity-70 group-hover/resize:border-[hsl(var(--primary)/0.6)] group-hover/resize:text-[hsl(var(--primary))] group-hover/resize:opacity-100',
            )}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </div>
          {!isResizing ? (
            <div className="pointer-events-none absolute left-full top-1/2 ml-1.5 -translate-y-1/2 whitespace-nowrap rounded-[var(--radius)] bg-[hsl(var(--foreground))] px-2 py-1 text-[11px] text-[hsl(var(--background))] opacity-0 shadow-md transition-opacity duration-150 group-hover/resize:opacity-100">
              拖动调节宽度 · 双击恢复默认
            </div>
          ) : null}
        </div>
      ) : null}

      {hoveredTip && typeof document !== 'undefined'
        ? createPortal(
            <div
              role="tooltip"
              style={{ top: hoveredTip.top, left: hoveredTip.left }}
              className="pointer-events-none fixed z-[80] max-w-[360px] -translate-y-1/2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--popover))] px-3 py-2 text-xs text-[hsl(var(--popover-foreground))] shadow-lg"
            >
              <div className="flex items-center gap-2">
                <span className="break-words font-medium leading-snug">{hoveredTip.label}</span>
                <span className="shrink-0 rounded bg-[hsl(var(--muted))] px-1.5 py-0.5 font-mono text-[10.5px] text-[hsl(var(--muted-foreground))]">
                  {hoveredTip.count}
                </span>
              </div>
            </div>,
            document.body,
          )
        : null}
    </aside>
  );
}
