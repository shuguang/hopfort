import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, FlaskConical, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import type {
  PolicyAssetGroupOption,
  PolicyAssetOption,
  PolicyCmdGroupOption,
  PolicyDeptOption,
  PolicyGroupOption,
  PolicyUserOption,
} from '@/features/policies/components/AccessPolicyDialog';
import { CmdAclDialog, type CmdAclItem } from '@/features/policies/components/CmdAclDialog';
import { CmdAclPreviewDialog } from '@/features/policies/components/CmdAclPreviewDialog';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { Input } from '@/shared/components/Input';
import { TableSearchBar } from '@/shared/components/TableSearchBar';
import { DEFAULT_PAGE_SIZE } from '@/shared/constants/defaults';
import { CMD_ACL_OVERRIDE_LABELS, CMD_ACTION_LABELS } from '@/shared/constants/labels';
import { TOGGLE_ENABLED_ACTION_CLASS } from '@/shared/constants/page-styles';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { toast } from '@/shared/stores/toast.store';

interface ContextDryRunResp {
  action: 'ALLOW' | 'ALERT' | 'CONFIRM' | 'REJECT' | 'TERMINATE';
  matched_pattern: string | null;
  matched_segment: string | null;
  hint_message: string | null;
  matched_acl_name: string | null;
  matched_priority: number | null;
  evaluated_rule_count: number;
}

export interface CmdAclPanelProps {
  renderHeader?: (actions: React.ReactNode) => React.ReactNode;
  subTabsBar?: React.ReactNode;
}

export function CmdAclPanel({ renderHeader, subTabsBar }: CmdAclPanelProps) {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingAcl, setEditingAcl] = React.useState<CmdAclItem | null>(null);
  const [previewAcl, setPreviewAcl] = React.useState<CmdAclItem | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<CmdAclItem | null>(null);

  // 情境演练沙箱
  const [sandboxOpen, setSandboxOpen] = React.useState(false);
  const [simUserId, setSimUserId] = React.useState('');
  const [simAssetId, setSimAssetId] = React.useState('');
  const [simAccount, setSimAccount] = React.useState('root');
  const [simCommand, setSimCommand] = React.useState('sudo reboot');
  const [simResult, setSimResult] = React.useState<ContextDryRunResp | null>(null);

  const [searchKeyword, setSearchKeyword] = React.useState('');
  const debouncedSearch = useDebouncedValue(searchKeyword, 250);
  const [pageNum, setPageNum] = React.useState(1);
  const [pageSize, setPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);

  const { data: aclsPageData, isLoading } = useQuery({
    queryKey: [
      'policies',
      'cmd-acls',
      'page',
      { page: pageNum, pageSize, q: debouncedSearch.trim() },
    ],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(pageNum),
        page_size: String(pageSize),
      });
      if (debouncedSearch.trim()) qs.set('q', debouncedSearch.trim());
      return apiRequest<{
        items: CmdAclItem[];
        total: number;
        page: number;
        page_size: number;
      }>(`/policies/cmd-acls/page?${qs.toString()}`);
    },
  });
  const acls = aclsPageData?.items ?? [];
  const totalAcls = aclsPageData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalAcls / pageSize));

  React.useEffect(() => {
    if (pageNum > totalPages) setPageNum(totalPages);
  }, [pageNum, totalPages]);
  const { data: users = [] } = useQuery({
    queryKey: ['iam', 'users'],
    queryFn: () => apiRequest<PolicyUserOption[]>('/iam/users'),
  });
  const { data: userGroups = [] } = useQuery({
    queryKey: ['iam', 'groups'],
    queryFn: () => apiRequest<PolicyGroupOption[]>('/iam/groups'),
  });
  const { data: depts = [] } = useQuery({
    queryKey: ['iam', 'depts'],
    queryFn: () => apiRequest<PolicyDeptOption[]>('/iam/depts'),
  });
  const { data: assets = [] } = useQuery({
    queryKey: ['assets'],
    queryFn: () => apiRequest<PolicyAssetOption[]>('/assets'),
  });
  const { data: assetGroups = [] } = useQuery({
    queryKey: ['asset-groups'],
    queryFn: () => apiRequest<PolicyAssetGroupOption[]>('/asset-groups'),
  });
  const { data: cmdGroups = [] } = useQuery({
    queryKey: ['policies', 'cmd-groups'],
    queryFn: () => apiRequest<PolicyCmdGroupOption[]>('/policies/cmd-groups'),
  });

  React.useEffect(() => {
    if (!simUserId && users[0]) setSimUserId(users[0].id);
  }, [users, simUserId]);

  React.useEffect(() => {
    if (!simAssetId && assets[0]) setSimAssetId(assets[0].id);
  }, [assets, simAssetId]);

  const userNameMap = React.useMemo(() => new Map(users.map((u) => [u.id, u.username])), [users]);
  const groupNameMap = React.useMemo(
    () => new Map(userGroups.map((g) => [g.id, g.group_name])),
    [userGroups],
  );
  const deptNameMap = React.useMemo(() => new Map(depts.map((d) => [d.id, d.dept_name])), [depts]);
  const assetNameMap = React.useMemo(
    () => new Map(assets.map((a) => [a.id, a.asset_name])),
    [assets],
  );
  const assetGroupNameMap = React.useMemo(
    () => new Map(assetGroups.map((g) => [g.id, g.group_name])),
    [assetGroups],
  );
  const cmdGroupNameMap = React.useMemo(
    () => new Map(cmdGroups.map((c) => [c.id, c.rule_group_name])),
    [cmdGroups],
  );

  const toggleEnabledMut = useMutation({
    mutationFn: (acl: CmdAclItem) =>
      apiRequest(`/policies/cmd-acls/${acl.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          acl_name: acl.acl_name,
          priority: acl.priority,
          is_enabled: !acl.is_enabled,
          subject_mode: acl.subject_mode,
          subject_user_ids: acl.subject_user_ids,
          subject_group_ids: acl.subject_group_ids,
          subject_dept_ids: acl.subject_dept_ids,
          target_mode: acl.target_mode,
          target_asset_ids: acl.target_asset_ids,
          target_asset_group_ids: acl.target_asset_group_ids,
          account_mode: acl.account_mode,
          allowed_account_names: acl.allowed_account_names,
          cmd_rule_group_ids: acl.cmd_rule_group_ids,
          override_action: acl.override_action,
          remark: acl.remark,
        }),
      }),
    onSuccess: () => {
      toast.success('策略状态已更新（已实时热生效）');
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-acls'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新状态失败'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/policies/cmd-acls/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('分级命令策略已删除（已实时热生效）');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-acls'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  });

  const dryRunMut = useMutation({
    mutationFn: () =>
      apiRequest<ContextDryRunResp>('/policies/cmd-rules/dry-run', {
        method: 'POST',
        body: JSON.stringify({
          command: simCommand,
          user_id: simUserId || null,
          asset_id: simAssetId || null,
          account_name: simAccount.trim() || 'root',
        }),
      }),
    onSuccess: (res) => setSimResult(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : '情境演练失败'),
  });

  const headerActions = (
    <>
      <Button variant="outline" onClick={() => setSandboxOpen(true)}>
        <FlaskConical className="h-3.5 w-3.5" />
        情境演练沙箱
      </Button>
      <Button
        onClick={() => {
          setEditingAcl(null);
          setDialogOpen(true);
        }}
      >
        <Plus className="h-3.5 w-3.5" />
        新建分级策略
      </Button>
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {renderHeader ? (
        renderHeader(headerActions)
      ) : (
        <div className="flex shrink-0 items-center justify-end gap-2">{headerActions}</div>
      )}
      {subTabsBar}

      {/* 情境演练沙箱弹窗 */}
      <AppDialog
        open={sandboxOpen}
        onOpenChange={setSandboxOpen}
        title="分级命令情境演练"
        description="模拟指定用户在目标主机执行命令时的真实优先级裁决结果（P1~P100 与 P80 全局红线联合评估）"
        size="MD"
        closeOnOutsideClick
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setSandboxOpen(false)}>
              关闭
            </Button>
            <Button
              disabled={!simUserId || !simAssetId || !simCommand.trim() || dryRunMut.isPending}
              onClick={() => dryRunMut.mutate()}
            >
              {dryRunMut.isPending ? '推演中...' : '模拟裁决'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                模拟用户
              </label>
              <AppSelect
                value={simUserId}
                onValueChange={setSimUserId}
                options={users.map((u) => ({ value: u.id, label: u.username }))}
                placeholder="选择用户"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                模拟主机
              </label>
              <AppSelect
                value={simAssetId}
                onValueChange={setSimAssetId}
                options={assets.map((a) => ({ value: a.id, label: a.asset_name }))}
                placeholder="选择主机"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                登录账号
              </label>
              <Input
                value={simAccount}
                onChange={(e) => setSimAccount(e.target.value)}
                className="h-9 font-mono text-xs"
                placeholder="root"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              测试命令
            </label>
            <Input
              value={simCommand}
              onChange={(e) => setSimCommand(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && simUserId && simAssetId && simCommand.trim()) {
                  dryRunMut.mutate();
                }
              }}
              className="h-9 font-mono text-xs"
              placeholder="例如 sudo reboot 或 rm -rf /tmp/a"
            />
          </div>

          {simResult ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-3.5 py-3 text-xs">
              <span className="text-[hsl(var(--muted-foreground))]">裁决动作：</span>
              <Badge tone={CMD_ACTION_LABELS[simResult.action]?.tone ?? 'neutral'}>
                {CMD_ACTION_LABELS[simResult.action]?.label ?? simResult.action}
              </Badge>
              {simResult.matched_acl_name ? (
                <span>
                  命中{' '}
                  <span className="font-mono font-semibold">
                    P{simResult.matched_priority ?? 80}
                  </span>{' '}
                  「{simResult.matched_acl_name}」
                </span>
              ) : (
                <span className="text-[hsl(var(--muted-foreground))]">
                  未命中任何拦截规则（共评估 {simResult.evaluated_rule_count} 条规则）
                </span>
              )}
              {simResult.matched_segment ? (
                <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                  · 命中片段: {simResult.matched_segment}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </AppDialog>

      <TableSearchBar
        value={searchKeyword}
        onChange={(v) => {
          setSearchKeyword(v);
          setPageNum(1);
        }}
        placeholder="搜索策略名称或备注..."
      />

      {isLoading ? (
        <p className="py-8 text-xs text-[hsl(var(--muted-foreground))]">加载中...</p>
      ) : acls.length === 0 ? (
        <EmptyState
          title={searchKeyword.trim() ? '未找到匹配的命令过滤策略' : '尚未配置分级命令策略'}
          description={
            searchKeyword.trim()
              ? '请尝试更换关键词或清空搜索条件'
              : '当前所有用户均按命令库中的全局红线（默认兜底 P80）执行；可点击右上角「新建分级策略」为高权限组/测试机配置更高优先级（如 P10）的放行或二次确认降级'
          }
        />
      ) : (
        <DataTableShell
          fillHeight
          footer={
            <DataPagination
              page={pageNum}
              pageSize={pageSize}
              total={totalAcls}
              totalPages={totalPages}
              onPageChange={setPageNum}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPageNum(1);
              }}
            />
          }
        >
          <table className="w-full min-w-[1208px] table-fixed text-left text-sm">
            <thead>
              <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                <th className="hf-sticky-col left-0 w-16 px-3 py-2.5 font-medium">优先级</th>
                <th className="hf-sticky-col hf-sticky-left-edge left-16 w-[220px] px-3 py-2.5 font-medium">
                  策略名称
                </th>
                <th className="w-[190px] px-3 py-2.5 font-medium">适用用户</th>
                <th className="w-[230px] px-3 py-2.5 font-medium">适用主机 / 账号</th>
                <th className="w-[164px] px-3 py-2.5 font-medium">关联命令库</th>
                <th className="w-[96px] px-3 py-2.5 font-medium">处置动作</th>
                <th className="w-[82px] px-3 py-2.5 font-medium">状态</th>
                <th className="hf-sticky-col hf-sticky-right-edge right-0 w-[224px] px-3 py-2.5 text-right font-medium">
                  操作
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[hsl(var(--border))]">
              {acls.map((acl) => {
                const subTags =
                  acl.subject_mode === 'ALL'
                    ? ['全部用户']
                    : [
                        ...acl.subject_dept_ids.map((id) => `部门:${deptNameMap.get(id) ?? '未知'}`),
                        ...acl.subject_group_ids.map((id) => `组:${groupNameMap.get(id) ?? '未知'}`),
                        ...acl.subject_user_ids.map((id) => userNameMap.get(id) ?? '未知'),
                      ];
                const tgtTags =
                  acl.target_mode === 'ALL'
                    ? ['全部主机']
                    : [
                        ...acl.target_asset_group_ids.map(
                          (id) => `分组:${assetGroupNameMap.get(id) ?? '未知'}`,
                        ),
                        ...acl.target_asset_ids.map((id) => assetNameMap.get(id) ?? '未知'),
                      ];
                const actMeta = CMD_ACL_OVERRIDE_LABELS[acl.override_action] ?? {
                  label: acl.override_action,
                  tone: 'neutral' as const,
                };
                return (
                  <tr key={acl.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                    <td className="hf-sticky-col left-0 w-16 px-3 py-2.5 font-mono text-[13px] font-semibold text-[hsl(var(--muted-foreground))]">
                      P{acl.priority}
                    </td>
                    <td className="hf-sticky-col hf-sticky-left-edge left-16 w-[220px] px-3 py-2.5">
                      <p className="break-words font-semibold leading-snug">{acl.acl_name}</p>
                      {acl.remark ? (
                        <p className="mt-0.5 line-clamp-2 break-words text-[11px] text-[hsl(var(--muted-foreground))]">
                          {acl.remark}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {subTags.slice(0, 2).map((t) => (
                          <span
                            key={t}
                            data-tooltip={t}
                            className="inline-block max-w-full break-words rounded-md bg-[hsl(var(--muted))] px-2 py-0.5 text-[11.5px] font-medium leading-snug text-[hsl(var(--foreground)/0.85)]"
                          >
                            {t}
                          </span>
                        ))}
                        {subTags.length > 2 ? (
                          <button
                            type="button"
                            onClick={() => setPreviewAcl(acl)}
                            className="inline-flex items-center rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px] font-semibold text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted)/0.8)] hover:text-[hsl(var(--foreground))]"
                          >
                            +{subTags.length - 2}
                          </button>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[13px]">
                      <div className="flex flex-wrap gap-1">
                        {tgtTags.slice(0, 2).map((t) => (
                          <span
                            key={t}
                            data-tooltip={t}
                            className="inline-block max-w-full break-words rounded-md bg-[hsl(var(--primary)/0.1)] px-2 py-0.5 text-[11.5px] font-medium leading-snug text-[hsl(var(--primary))]"
                          >
                            {t}
                          </span>
                        ))}
                        {tgtTags.length > 2 ? (
                          <button
                            type="button"
                            onClick={() => setPreviewAcl(acl)}
                            className="inline-flex items-center rounded-full bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 text-[11px] font-semibold text-[hsl(var(--primary))] transition-colors hover:bg-[hsl(var(--primary)/0.2)]"
                          >
                            +{tgtTags.length - 2}
                          </button>
                        ) : null}
                      </div>
                      <p className="mt-1 break-words font-mono text-[11px] leading-snug text-[hsl(var(--muted-foreground))]">
                        账号:{' '}
                        {acl.account_mode === 'ALL'
                          ? '全部'
                          : acl.allowed_account_names.join(', ')}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {acl.cmd_rule_group_ids.slice(0, 2).map((gid) => {
                          const gname = cmdGroupNameMap.get(gid) ?? '命令组';
                          return (
                            <span
                              key={gid}
                              data-tooltip={gname}
                              className="inline-block max-w-full break-words rounded-md bg-[hsl(var(--muted))] px-2 py-0.5 text-[11.5px] font-medium leading-snug text-[hsl(var(--foreground)/0.85)]"
                            >
                              {gname}
                            </span>
                          );
                        })}
                        {acl.cmd_rule_group_ids.length > 2 ? (
                          <button
                            type="button"
                            onClick={() => setPreviewAcl(acl)}
                            className="inline-flex items-center rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px] font-semibold text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted)/0.8)] hover:text-[hsl(var(--foreground))]"
                          >
                            +{acl.cmd_rule_group_ids.length - 2}
                          </button>
                        ) : null}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Badge tone={actMeta.tone}>{actMeta.label}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Badge tone={acl.is_enabled ? 'success' : 'neutral'}>
                        {acl.is_enabled ? '已启用' : '已停用'}
                      </Badge>
                    </td>
                    <td className="hf-sticky-col hf-sticky-right-edge right-0 whitespace-nowrap px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        <Button variant="soft" size="sm" onClick={() => setPreviewAcl(acl)}>
                          <Eye className="h-3.5 w-3.5" />
                          预览
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className={
                            acl.is_enabled
                              ? TOGGLE_ENABLED_ACTION_CLASS.DISABLE
                              : TOGGLE_ENABLED_ACTION_CLASS.ENABLE
                          }
                          onClick={() => toggleEnabledMut.mutate(acl)}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {acl.is_enabled ? '停用' : '启用'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingAcl(acl);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          编辑
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => setDeleteTarget(acl)}>
                          <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </DataTableShell>
      )}

      <CmdAclDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditingAcl(null);
        }}
        editingAcl={editingAcl}
        users={users}
        userGroups={userGroups}
        depts={depts}
        assets={assets}
        assetGroups={assetGroups}
        cmdGroups={cmdGroups}
      />

      <CmdAclPreviewDialog
        acl={previewAcl}
        onOpenChange={(open) => !open && setPreviewAcl(null)}
        deptNameMap={deptNameMap}
        groupNameMap={groupNameMap}
        userNameMap={userNameMap}
        assetGroupNameMap={assetGroupNameMap}
        assetNameMap={assetNameMap}
        cmdGroupNameMap={cmdGroupNameMap}
        onEdit={(acl) => {
          setEditingAcl(acl);
          setDialogOpen(true);
        }}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除分级命令策略"
        targetName={deleteTarget?.acl_name ?? ''}
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />
    </div>
  );
}

