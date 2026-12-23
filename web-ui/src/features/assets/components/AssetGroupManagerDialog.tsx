import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import type { AssetGroupItem } from '@/features/assets/types';
import {
  type ManagedTreeCategoryItem,
  TreeCategoryManagerDialog,
} from '@/shared/components/TreeCategoryManagerDialog';
import { toast } from '@/shared/stores/toast.store';

export interface AssetGroupManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: AssetGroupItem[];
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onDeletedGroup?: (groupId: string) => void;
}

/**
 * 资产分组管理弹窗（复用通用 TreeCategoryManagerDialog）。
 */
export function AssetGroupManagerDialog({
  open,
  onOpenChange,
  groups,
  canCreate,
  canUpdate,
  canDelete,
  onDeletedGroup,
}: AssetGroupManagerDialogProps) {
  const queryClient = useQueryClient();

  const items = React.useMemo<ManagedTreeCategoryItem[]>(
    () =>
      groups.map((g) => ({
        id: g.id,
        parent_id: g.parent_id,
        path_ids: g.path_ids,
        name: g.group_name,
        sort_order: g.sort_order,
        item_count: g.asset_count,
        child_count: g.child_count,
      })),
    [groups],
  );

  const createMutation = useMutation({
    mutationFn: ({ name, parentId }: { name: string; parentId: string | null }) =>
      apiRequest('/asset-groups', {
        method: 'POST',
        body: JSON.stringify({ group_name: name, parent_id: parentId }),
      }),
    onSuccess: () => {
      toast.success('资产分组已创建');
      void queryClient.invalidateQueries({ queryKey: ['asset-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '创建分组失败'),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      name,
      parentId,
    }: {
      id: string;
      name: string;
      parentId: string | null;
    }) =>
      apiRequest(`/asset-groups/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          group_name: name,
          parent_id: parentId,
          move_to_root: parentId === null,
        }),
      }),
    onSuccess: () => {
      toast.success('资产分组已更新');
      void queryClient.invalidateQueries({ queryKey: ['asset-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新分组失败'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/asset-groups/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      onDeletedGroup?.(id);
      toast.success('资产分组已删除');
      void queryClient.invalidateQueries({ queryKey: ['asset-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除分组失败'),
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) =>
      apiRequest('/asset-groups/reorder', {
        method: 'PUT',
        body: JSON.stringify({ ordered_ids: orderedIds }),
      }),
    onMutate: async (orderedIds) => {
      await queryClient.cancelQueries({ queryKey: ['asset-groups'] });
      const prev = queryClient.getQueryData<AssetGroupItem[]>(['asset-groups']);
      if (prev) {
        const orderMap = new Map(orderedIds.map((id, idx) => [id, (idx + 1) * 10]));
        const next = prev
          .map((g) => (orderMap.has(g.id) ? { ...g, sort_order: orderMap.get(g.id)! } : g))
          .sort((a, b) => a.sort_order - b.sort_order);
        queryClient.setQueryData<AssetGroupItem[]>(['asset-groups'], next);
      }
      return { prev };
    },
    onError: (err, _ids, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['asset-groups'], ctx.prev);
      toast.error(err instanceof Error ? err.message : '保存分组排序失败');
    },
    onSuccess: () => {
      toast.success('分组排序已保存');
      void queryClient.invalidateQueries({ queryKey: ['asset-groups'] });
    },
  });

  return (
    <TreeCategoryManagerDialog
      open={open}
      onOpenChange={onOpenChange}
      title="资产分组管理"
      entityLabel="分组"
      countUnitLabel="台主机"
      placeholder="例如：华东生产集群"
      items={items}
      canCreate={canCreate}
      canUpdate={canUpdate}
      canDelete={canDelete}
      createPending={createMutation.isPending}
      renamePending={updateMutation.isPending}
      deletePending={deleteMutation.isPending}
      onCreate={async (payload) => {
        await createMutation.mutateAsync(payload);
      }}
      onUpdate={async (payload) => {
        await updateMutation.mutateAsync(payload);
      }}
      onDelete={async (id) => {
        await deleteMutation.mutateAsync(id);
      }}
      onReorder={(ids) => reorderMutation.mutate(ids)}
    />
  );
}
