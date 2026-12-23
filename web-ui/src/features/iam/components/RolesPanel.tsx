import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CopyPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import {
  RolePermissionDialog,
  type RoleRecord,
} from '@/features/iam/components/RolePermissionDialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { ALL_PERMISSION_CODES } from '@/shared/constants/permissions';
import { useCrudPerms } from '@/shared/hooks/usePermission';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';

export type RoleItem = RoleRecord;

interface RolesPanelProps {
  onError: (msg: string | null) => void;
  renderHeader?: (actions: React.ReactNode) => React.ReactNode;
}

export function RolesPanel({ onError, renderHeader }: RolesPanelProps) {
  const queryClient = useQueryClient();
  const {
    canCreate: canCreateRole,
    canUpdate: canUpdateRole,
    canDelete: canDeleteRole,
  } = useCrudPerms('iam:role');

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingRole, setEditingRole] = React.useState<RoleItem | null>(null);
  const [cloneSource, setCloneSource] = React.useState<RoleItem | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<RoleItem | null>(null);

  const { data: roles = [], isLoading } = useQuery({
    queryKey: ['iam', 'roles'],
    queryFn: () => apiRequest<RoleItem[]>('/roles'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/roles/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onError(null);
      toast.success('自定义角色已删除');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['iam', 'roles'] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      onError(formatApiError(err, '删除角色失败'));
    },
  });

  const headerActions = canCreateRole ? (
    <Button
      onClick={() => {
        setEditingRole(null);
        setCloneSource(null);
        setDialogOpen(true);
      }}
    >
      <Plus className="h-3.5 w-3.5" />
      新建角色
    </Button>
  ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {renderHeader ? (
        renderHeader(headerActions)
      ) : (
        <div className="flex shrink-0 items-center justify-end gap-2">{headerActions}</div>
      )}

      {isLoading ? (
        <p className="py-8 text-sm text-[hsl(var(--muted-foreground))]">加载中...</p>
      ) : roles.length === 0 ? (
        <EmptyState title="暂无角色" />
      ) : (
        <DataTableShell fillHeight>
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead>
              <tr>
                <th className="px-4">角色名称</th>
                <th className="px-4">角色编码</th>
                <th className="px-4">类型</th>
                <th className="px-4">已授权权限点</th>
                <th className="px-4">绑定用户数</th>
                <th className="px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td className="px-4">
                    <div className="font-semibold text-[hsl(var(--foreground))]">{r.role_name}</div>
                    {r.description ? (
                      <div className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                        {r.description}
                      </div>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-4 font-mono text-[13px]">{r.role_code}</td>
                  <td className="whitespace-nowrap px-4">
                    <Badge tone={r.is_builtin ? 'primary' : 'neutral'}>
                      {r.is_builtin ? '系统内置' : '自定义'}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-4 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                    {r.role_code === 'ADMIN' ? ALL_PERMISSION_CODES.length : r.permissions.length} /{' '}
                    {ALL_PERMISSION_CODES.length} 项
                  </td>
                  <td className="whitespace-nowrap px-4 font-mono text-[13px] tabular-nums">
                    {r.bound_user_count}
                  </td>
                  <td className="whitespace-nowrap px-4 text-right">
                    {canCreateRole ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingRole(null);
                          setCloneSource(r);
                          setDialogOpen(true);
                        }}
                      >
                        <CopyPlus className="h-3.5 w-3.5" />
                        克隆
                      </Button>
                    ) : null}
                    <Button
                      variant="soft"
                      onClick={() => {
                        setCloneSource(null);
                        setEditingRole(r);
                        setDialogOpen(true);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {canUpdateRole ? '配置权限' : '查看权限'}
                    </Button>
                    {canDeleteRole && !r.is_builtin ? (
                      <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(r)}>
                        <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTableShell>
      )}

      <RolePermissionDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setEditingRole(null);
            setCloneSource(null);
          }
        }}
        editingRole={editingRole}
        cloneSource={cloneSource}
        canSubmit={editingRole ? canUpdateRole : canCreateRole}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除自定义角色"
        targetName={deleteTarget ? `${deleteTarget.role_name} (${deleteTarget.role_code})` : ''}
        impactSummary={
          deleteTarget && deleteTarget.bound_user_count > 0
            ? `当前有 ${deleteTarget.bound_user_count} 名用户绑定此角色，请先调整用户角色后再删除。`
            : undefined
        }
        confirmDisabled={Boolean(deleteTarget && deleteTarget.bound_user_count > 0)}
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />
    </div>
  );
}
