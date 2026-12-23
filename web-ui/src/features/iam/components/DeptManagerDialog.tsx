import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import {
  type ManagedTreeCategoryItem,
  TreeCategoryManagerDialog,
} from '@/shared/components/TreeCategoryManagerDialog';
import { toast } from '@/shared/stores/toast.store';

export interface DeptManagerItem {
  id: string;
  parent_id: string | null;
  path_ids: string[];
  dept_name: string;
  sort_order: number;
  user_count: number;
  child_count: number;
}

export interface DeptManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  depts: DeptManagerItem[];
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onDeletedDept?: (deptId: string) => void;
}

/**
 * 组织部门管理弹窗（与「资产分组管理」共用同一套 TreeCategoryManagerDialog 交互与拖拽排序）。
 */
export function DeptManagerDialog({
  open,
  onOpenChange,
  depts,
  canCreate,
  canUpdate,
  canDelete,
  onDeletedDept,
}: DeptManagerDialogProps) {
  const queryClient = useQueryClient();

  const items = React.useMemo<ManagedTreeCategoryItem[]>(
    () =>
      depts.map((d) => ({
        id: d.id,
        parent_id: d.parent_id,
        path_ids: d.path_ids,
        name: d.dept_name,
        sort_order: d.sort_order,
        item_count: d.user_count,
        child_count: d.child_count,
      })),
    [depts],
  );

  const createMutation = useMutation({
    mutationFn: ({ name, parentId }: { name: string; parentId: string | null }) =>
      apiRequest('/iam/depts', {
        method: 'POST',
        body: JSON.stringify({ dept_name: name, parent_id: parentId }),
      }),
    onSuccess: () => {
      toast.success('部门已创建');
      void queryClient.invalidateQueries({ queryKey: ['iam', 'depts'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '创建部门失败'),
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
      apiRequest(`/iam/depts/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          dept_name: name,
          parent_id: parentId,
          move_to_root: parentId === null,
        }),
      }),
    onSuccess: () => {
      toast.success('部门信息已更新');
      void queryClient.invalidateQueries({ queryKey: ['iam', 'depts'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新部门失败'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/iam/depts/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      onDeletedDept?.(id);
      toast.success('部门已删除');
      void queryClient.invalidateQueries({ queryKey: ['iam', 'depts'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除部门失败'),
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) =>
      apiRequest('/iam/depts/reorder', {
        method: 'PUT',
        body: JSON.stringify({ ordered_ids: orderedIds }),
      }),
    onMutate: async (orderedIds) => {
      await queryClient.cancelQueries({ queryKey: ['iam', 'depts'] });
      const prev = queryClient.getQueryData<DeptManagerItem[]>(['iam', 'depts']);
      if (prev) {
        const orderMap = new Map(orderedIds.map((id, idx) => [id, (idx + 1) * 10]));
        const next = prev
          .map((d) => (orderMap.has(d.id) ? { ...d, sort_order: orderMap.get(d.id)! } : d))
          .sort((a, b) => a.sort_order - b.sort_order);
        queryClient.setQueryData<DeptManagerItem[]>(['iam', 'depts'], next);
      }
      return { prev };
    },
    onError: (err, _ids, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['iam', 'depts'], ctx.prev);
      toast.error(err instanceof Error ? err.message : '保存部门排序失败');
    },
    onSuccess: () => {
      toast.success('部门排序已保存');
      void queryClient.invalidateQueries({ queryKey: ['iam', 'depts'] });
    },
  });

  return (
    <TreeCategoryManagerDialog
      open={open}
      onOpenChange={onOpenChange}
      title="组织部门管理"
      entityLabel="部门"
      countUnitLabel="名用户"
      placeholder="例如：运维安全部"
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
