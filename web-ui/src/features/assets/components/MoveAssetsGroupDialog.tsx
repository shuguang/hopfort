import { Check, ChevronDown, ChevronRight, Folder, FolderInput, Search } from 'lucide-react';
import * as React from 'react';

import type { AssetGroupItem } from '@/features/assets/types';
import { AppDialog } from '@/shared/components/AppDialog';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { cn } from '@/shared/utils/cn';

interface MoveAssetsGroupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedCount: number;
  groups: AssetGroupItem[];
  groupPathLabelMap: Map<string, string>;
  initialGroupId?: string | null;
  submitting: boolean;
  onConfirm: (targetGroupId: string) => void;
}

interface GroupTreeNode {
  item: AssetGroupItem;
  children: GroupTreeNode[];
}

function buildGroupTree(groups: AssetGroupItem[]): GroupTreeNode[] {
  const byId = new Map<string, GroupTreeNode>();
  const sorted = [...groups].sort(
    (a, b) => a.sort_order - b.sort_order || a.group_name.localeCompare(b.group_name, 'zh-CN'),
  );
  for (const item of sorted) {
    byId.set(item.id, { item, children: [] });
  }
  const roots: GroupTreeNode[] = [];
  for (const item of sorted) {
    const node = byId.get(item.id);
    if (!node) continue;
    const parent = item.parent_id ? byId.get(item.parent_id) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function MoveAssetsGroupDialog({
  open,
  onOpenChange,
  selectedCount,
  groups,
  groupPathLabelMap,
  initialGroupId,
  submitting,
  onConfirm,
}: MoveAssetsGroupDialogProps) {
  const [keyword, setKeyword] = React.useState('');
  const [targetGroupId, setTargetGroupId] = React.useState<string>('');
  const [collapsedIds, setCollapsedIds] = React.useState<Set<string>>(new Set());
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      setKeyword('');
      setCollapsedIds(new Set());
      setTargetGroupId(
        initialGroupId && initialGroupId !== 'ALL'
          ? initialGroupId
          : (groups[0]?.id ?? ''),
      );
    }
    wasOpenRef.current = open;
  }, [open, initialGroupId, groups]);

  const tree = React.useMemo(() => buildGroupTree(groups), [groups]);
  const kw = keyword.trim().toLowerCase();

  const filteredFlat = React.useMemo(() => {
    if (!kw) return [];
    return groups.filter((g) => {
      const fullPath = (groupPathLabelMap.get(g.id) ?? g.group_name).toLowerCase();
      return g.group_name.toLowerCase().includes(kw) || fullPath.includes(kw);
    });
  }, [groups, groupPathLabelMap, kw]);

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNodes = (nodes: GroupTreeNode[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      const { item, children } = node;
      const hasChildren = children.length > 0;
      const isCollapsed = collapsedIds.has(item.id);
      const isSelected = targetGroupId === item.id;

      return (
        <div key={item.id}>
          <div
            role="button"
            tabIndex={0}
            onClick={() => setTargetGroupId(item.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setTargetGroupId(item.id);
              }
            }}
            style={{ paddingLeft: `${depth * 18 + 10}px` }}
            className={cn(
              'flex items-center justify-between gap-2 rounded-md py-2 pr-3 text-xs transition-colors',
              isSelected
                ? 'bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
                : 'text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted)/0.6)]',
            )}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleCollapse(item.id);
                  }}
                  aria-label={isCollapsed ? '展开分组' : '折叠分组'}
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-[hsl(var(--muted))]"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                  )}
                </button>
              ) : (
                <span className="inline-block w-4 shrink-0" />
              )}
              <Folder className="h-3.5 w-3.5 shrink-0 opacity-75" />
              <span className="truncate">{item.group_name}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                {item.asset_count}
              </span>
              {isSelected ? <Check className="h-3.5 w-3.5 text-[hsl(var(--primary))]" /> : null}
            </div>
          </div>
          {hasChildren && !isCollapsed ? renderNodes(children, depth + 1) : null}
        </div>
      );
    });

  const selectedPathLabel = targetGroupId
    ? (groupPathLabelMap.get(targetGroupId) ?? '')
    : '';

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="移动资产到分组"
      description={`将已选的 ${selectedCount} 台资产统一归入以下目标分组`}
      size="MD"
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索目标分组名称或路径..."
            className="pl-8 text-xs"
          />
        </div>

        <div className="max-h-72 overflow-y-auto rounded-lg border border-[hsl(var(--border))] p-1.5">
          {kw ? (
            filteredFlat.length === 0 ? (
              <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                未找到匹配的分组
              </p>
            ) : (
              filteredFlat.map((g) => {
                const isSelected = targetGroupId === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setTargetGroupId(g.id)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors',
                      isSelected
                        ? 'bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
                        : 'text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted)/0.6)]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Folder className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span className="truncate">
                        {groupPathLabelMap.get(g.id) ?? g.group_name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                        {g.asset_count}
                      </span>
                      {isSelected ? (
                        <Check className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
                      ) : null}
                    </div>
                  </button>
                );
              })
            )
          ) : (
            renderNodes(tree, 0)
          )}
        </div>

        {selectedPathLabel ? (
          <div className="flex items-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))]">
            <FolderInput className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary))]" />
            <span>目标路径：</span>
            <span className="truncate font-medium text-[hsl(var(--foreground))]">
              {selectedPathLabel}
            </span>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-[hsl(var(--border))] pt-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!targetGroupId || submitting}
            onClick={() => onConfirm(targetGroupId)}
          >
            {submitting ? '移动中...' : `确认移动 (${selectedCount})`}
          </Button>
        </div>
      </div>
    </AppDialog>
  );
}

