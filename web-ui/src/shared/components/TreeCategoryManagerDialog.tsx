import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Copy, Folder, FolderPlus, GripVertical, Pencil, Plus, Trash2, X } from 'lucide-react';
import * as React from 'react';

import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { EmptyState } from '@/shared/components/EmptyState';
import { Input } from '@/shared/components/Input';
import { TableSearchBar } from '@/shared/components/TableSearchBar';
import { toast } from '@/shared/stores/toast.store';
import { suggestCloneName } from '@/shared/utils/clone';
import { cn } from '@/shared/utils/cn';
import { buildTree, type FlatTreeInput, flattenTree } from '@/shared/utils/tree';

export interface ManagedTreeCategoryItem extends FlatTreeInput {
  path_ids: string[];
  name: string;
  sort_order: number;
  item_count: number;
  child_count: number;
}

export interface TreeCategoryManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  entityLabel: string;
  countUnitLabel: string;
  placeholder: string;
  items: ManagedTreeCategoryItem[];
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  createPending: boolean;
  renamePending: boolean;
  deletePending: boolean;
  onCreate: (payload: { name: string; parentId: string | null }) => Promise<void>;
  onUpdate: (payload: { id: string; name: string; parentId: string | null }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onReorder: (orderedIds: string[]) => void;
}

interface SortableCategoryRowProps {
  item: ManagedTreeCategoryItem;
  depth: number;
  entityLabel: string;
  countUnitLabel: string;
  canDrag: boolean;
  dragDisabledReason?: string;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  isEditing: boolean;
  onStartEdit: (item: ManagedTreeCategoryItem) => void;
  onStartClone: (item: ManagedTreeCategoryItem) => void;
  onCreateChild: (parentId: string) => void;
  onDelete: (item: ManagedTreeCategoryItem) => void;
}

function SortableCategoryRow({
  item,
  depth,
  entityLabel,
  countUnitLabel,
  canDrag,
  dragDisabledReason,
  canCreate,
  canUpdate,
  canDelete,
  isEditing,
  onStartEdit,
  onStartClone,
  onCreateChild,
  onDelete,
}: SortableCategoryRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !canDrag,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    paddingLeft: `${10 + depth * 20}px`,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'group flex items-center justify-between gap-2.5 py-2 pr-3 text-sm transition-colors hover:bg-[hsl(var(--muted)/0.35)]',
        isEditing && 'bg-[hsl(var(--primary)/0.06)]',
        isDragging &&
          'relative z-20 rounded-lg bg-[hsl(var(--background))] shadow-md ring-1 ring-[hsl(var(--primary)/0.35)]',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button"
          {...(canDrag ? attributes : {})}
          {...(canDrag ? listeners : {})}
          disabled={!canDrag}
          data-tooltip={
            canDrag
              ? `按住上下拖拽调整同级${entityLabel}排序`
              : (dragDisabledReason ?? '无排序权限')
          }
          aria-label="拖拽排序"
          className={cn(
            'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors',
            canDrag
              ? 'cursor-grab text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--foreground))] active:cursor-grabbing'
              : 'cursor-not-allowed text-[hsl(var(--muted-foreground)/0.35)]',
          )}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>

        <Folder className="h-4 w-4 shrink-0 text-[hsl(var(--primary)/0.8)]" />
        <span className="truncate font-medium" data-tooltip={item.name}>
          {item.name}
        </span>
        <span className="shrink-0 rounded bg-[hsl(var(--muted))] px-1.5 py-0.5 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
          {item.item_count} {countUnitLabel}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {canCreate ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            onClick={() => onCreateChild(item.id)}
            data-tooltip={`新建子${entityLabel}`}
          >
            <Plus className="h-3.5 w-3.5" />
            子{entityLabel}
          </Button>
        ) : null}
        {canCreate ? (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            onClick={() => onStartClone(item)}
            data-tooltip={`复制${entityLabel}`}
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
        ) : null}
        {canUpdate ? (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            onClick={() => onStartEdit(item)}
            data-tooltip={`编辑名称或调整上级${entityLabel}`}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        ) : null}
        {canDelete ? (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--destructive))]"
            onClick={() => onDelete(item)}
            data-tooltip={`删除${entityLabel}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 通用树形分类管理弹窗（资产分组 / 组织部门共用）：支持同级手柄拖拽排序、新建顶级/子节点、原地重命名与二次确认删除。
 */
export function TreeCategoryManagerDialog({
  open,
  onOpenChange,
  title,
  entityLabel,
  countUnitLabel,
  placeholder,
  items,
  canCreate,
  canUpdate,
  canDelete,
  createPending,
  renamePending,
  deletePending,
  onCreate,
  onUpdate,
  onDelete,
  onReorder,
}: TreeCategoryManagerDialogProps) {
  const [formMode, setFormMode] = React.useState<'closed' | 'create' | 'clone' | 'edit'>('closed');
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [cloneSourceName, setCloneSourceName] = React.useState<string | null>(null);
  const [formName, setFormName] = React.useState('');
  const [formParentId, setFormParentId] = React.useState('__ROOT__');
  const [formError, setFormError] = React.useState<string | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = React.useState<ManagedTreeCategoryItem | null>(null);
  const [searchQuery, setSearchQuery] = React.useState('');

  const flatItems = React.useMemo(() => flattenTree(buildTree(items)), [items]);

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isSearching = normalizedSearch.length > 0;

  const { visibleFlatItems, matchedCount } = React.useMemo(() => {
    if (!normalizedSearch) {
      return { visibleFlatItems: flatItems, matchedCount: flatItems.length };
    }
    const matchedIds = new Set<string>();
    const visibleIds = new Set<string>();
    for (const { item } of flatItems) {
      if (item.name.toLowerCase().includes(normalizedSearch)) {
        matchedIds.add(item.id);
        visibleIds.add(item.id);
        for (const ancestorId of item.path_ids) {
          visibleIds.add(ancestorId);
        }
      }
    }
    return {
      visibleFlatItems: flatItems.filter(({ item }) => visibleIds.has(item.id)),
      matchedCount: matchedIds.size,
    };
  }, [flatItems, normalizedSearch]);

  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // 编辑时自动排除自身及全部后代节点，防止选择非法环路父节点
  const parentOptions = React.useMemo(
    () => [
      { value: '__ROOT__', label: `顶级${entityLabel}（根节点）` },
      ...flatItems
        .filter(({ item }) => {
          if (formMode !== 'edit' || !editingId) return true;
          return item.id !== editingId && !item.path_ids.includes(editingId);
        })
        .map(({ item, depth }) => ({
          value: item.id,
          label: `${depth > 0 ? `${'　'.repeat(depth)}└─ ` : ''}${item.name}`,
        })),
    ],
    [flatItems, entityLabel, formMode, editingId],
  );

  const handleDragEnd = (event: DragEndEvent) => {
    if (!canUpdate) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeItem = items.find((g) => g.id === active.id);
    const overItem = items.find((g) => g.id === over.id);
    if (!activeItem || !overItem) return;
    if (activeItem.parent_id !== overItem.parent_id) {
      toast.error(`仅支持同一层级内的${entityLabel}拖拽排序`);
      return;
    }
    const siblings = flatItems
      .map((f) => f.item)
      .filter((g) => g.parent_id === activeItem.parent_id);
    const oldIdx = siblings.findIndex((g) => g.id === activeItem.id);
    const newIdx = siblings.findIndex((g) => g.id === overItem.id);
    if (oldIdx < 0 || newIdx < 0) return;
    const reordered = arrayMove(siblings, oldIdx, newIdx);
    onReorder(reordered.map((g) => g.id));
  };

  const openCreateChild = (parentId: string) => {
    setEditingId(null);
    setCloneSourceName(null);
    setFormParentId(parentId);
    setFormName('');
    setFormError(undefined);
    setFormMode('create');
  };

  const openCloneItem = (item: ManagedTreeCategoryItem) => {
    setEditingId(null);
    setCloneSourceName(item.name);
    setFormParentId(item.parent_id ?? '__ROOT__');
    setFormName(suggestCloneName(item.name));
    setFormError(undefined);
    setFormMode('clone');
  };

  const openEditItem = (item: ManagedTreeCategoryItem) => {
    setEditingId(item.id);
    setCloneSourceName(null);
    setFormParentId(item.parent_id ?? '__ROOT__');
    setFormName(item.name);
    setFormError(undefined);
    setFormMode('edit');
  };

  const closeForm = () => {
    setFormMode('closed');
    setEditingId(null);
    setCloneSourceName(null);
    setFormError(undefined);
  };

  const handleFormSubmit = async (keepCloning = false) => {
    const trimmed = formName.trim();
    if (!trimmed) {
      setFormError(`请输入${entityLabel}名称`);
      return;
    }
    setFormError(undefined);
    const parentId = formParentId === '__ROOT__' ? null : formParentId;
    try {
      if (formMode === 'edit' && editingId) {
        await onUpdate({ id: editingId, name: trimmed, parentId });
      } else {
        await onCreate({ name: trimmed, parentId });
      }
      if (keepCloning && formMode === 'clone') {
        setCloneSourceName(trimmed);
        setFormName(suggestCloneName(trimmed));
        return;
      }
      setFormName('');
      setFormParentId('__ROOT__');
      closeForm();
    } catch {
      // 错误提示由调用方 mutation 统一 Toast
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    try {
      await onDelete(deleteTarget.id);
      setDeleteTarget(null);
    } catch {
      // 错误提示由调用方 mutation 统一 Toast
    }
  };

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          if (!next) {
            closeForm();
            setSearchQuery('');
          }
        }}
        title={title}
        description={`按住左侧手柄图标可对同级${entityLabel}上下拖拽排序，点击编辑可修改名称或变更上级${entityLabel}`}
        size="LG"
        footer={
          <div className="flex w-full items-center justify-between">
            <span className="text-xs text-[hsl(var(--muted-foreground))]">
              {isSearching
                ? `匹配 ${matchedCount} 个 / 共 ${items.length} 个${entityLabel}`
                : `共 ${items.length} 个${entityLabel}`}
            </span>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              关闭
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {formMode !== 'closed' ? (
            <div className="rounded-xl border border-[hsl(var(--primary)/0.3)] bg-[hsl(var(--primary)/0.03)] p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-[hsl(var(--foreground))]">
                  {formMode === 'edit'
                    ? `编辑${entityLabel}（支持变更上级归属）`
                    : formMode === 'clone' && cloneSourceName
                      ? `复制${entityLabel}（基于「${cloneSourceName}」）`
                      : `新建${entityLabel}`}
                </span>
                <button
                  type="button"
                  onClick={closeForm}
                  className="rounded p-0.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--accent))]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[hsl(var(--muted-foreground))]">
                    上级{entityLabel}
                  </label>
                  <AppSelect
                    value={formParentId}
                    onValueChange={setFormParentId}
                    options={parentOptions}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[hsl(var(--muted-foreground))]">
                    {entityLabel}名称
                  </label>
                  <Input
                    value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      if (formError) setFormError(undefined);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleFormSubmit();
                    }}
                    placeholder={placeholder}
                    invalid={Boolean(formError)}
                    autoFocus
                  />
                  {formError ? (
                    <p className="mt-1 text-xs text-[hsl(var(--destructive))]">{formError}</p>
                  ) : null}
                </div>
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={closeForm}>
                  取消
                </Button>
                {formMode === 'clone' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={createPending}
                    onClick={() => void handleFormSubmit(true)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    保存并继续复制
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  disabled={formMode === 'edit' ? renamePending : createPending}
                  onClick={() => void handleFormSubmit(false)}
                >
                  {formMode === 'edit' ? '保存修改' : '确认新建'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <TableSearchBar
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder={`搜索${entityLabel}名称...`}
                className="max-w-xs"
              />
              {canCreate ? (
                <Button size="sm" onClick={() => openCreateChild('__ROOT__')}>
                  <FolderPlus className="h-3.5 w-3.5" />
                  新建顶级{entityLabel}
                </Button>
              ) : null}
            </div>
          )}

          {flatItems.length === 0 ? (
            <EmptyState
              title={`暂无${entityLabel}`}
              description={`点击上方按钮新建第一个${entityLabel}`}
            />
          ) : visibleFlatItems.length === 0 ? (
            <EmptyState
              title={`未找到匹配的${entityLabel}`}
              description="请尝试更换关键词或清空搜索条件"
            />
          ) : (
            <div className="max-h-[360px] overflow-y-auto rounded-xl border border-[hsl(var(--border))]">
              <DndContext
                sensors={dndSensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={visibleFlatItems.map((f) => f.item.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="divide-y divide-[hsl(var(--border)/0.6)]">
                    {visibleFlatItems.map(({ item, depth }) => (
                      <SortableCategoryRow
                        key={item.id}
                        item={item}
                        depth={depth}
                        entityLabel={entityLabel}
                        countUnitLabel={countUnitLabel}
                        canDrag={canUpdate && !isSearching}
                        dragDisabledReason={isSearching ? '搜索筛选时暂不支持拖拽排序' : undefined}
                        canCreate={canCreate}
                        canUpdate={canUpdate}
                        canDelete={canDelete}
                        isEditing={formMode === 'edit' && editingId === item.id}
                        onStartEdit={openEditItem}
                        onStartClone={openCloneItem}
                        onCreateChild={openCreateChild}
                        onDelete={setDeleteTarget}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </div>
          )}
        </div>
      </AppDialog>

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(v) => {
          if (!v) setDeleteTarget(null);
        }}
        title={`确认删除${entityLabel}`}
        targetName={deleteTarget?.name ?? ''}
        impactSummary={
          deleteTarget && (deleteTarget.item_count > 0 || deleteTarget.child_count > 0)
            ? `该${entityLabel}下仍有 ${[
                deleteTarget.item_count > 0 ? `${deleteTarget.item_count} ${countUnitLabel}` : null,
                deleteTarget.child_count > 0
                  ? `${deleteTarget.child_count} 个子${entityLabel}`
                  : null,
              ]
                .filter(Boolean)
                .join('、')}，请先移出或清空后再删除。`
            : undefined
        }
        confirmDisabled={Boolean(
          deleteTarget && (deleteTarget.item_count > 0 || deleteTarget.child_count > 0),
        )}
        loading={deletePending}
        onConfirm={() => void handleDeleteConfirm()}
      />
    </>
  );
}
