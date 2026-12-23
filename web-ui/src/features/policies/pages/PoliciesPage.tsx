import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Pencil, Plus, Trash2 } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { apiRequest } from '@/api/client';
import {
  AccessPolicyDialog,
  type AccessPolicyRecord,
  type PolicyAssetGroupOption,
  type PolicyAssetOption,
  type PolicyCmdGroupOption,
  type PolicyDeptOption,
  type PolicyGroupOption,
  type PolicyUserOption,
} from '@/features/policies/components/AccessPolicyDialog';
import { AccessPolicyPreviewDialog } from '@/features/policies/components/AccessPolicyPreviewDialog';
import { CmdFilterPanel } from '@/features/policies/components/CmdFilterPanel';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { Input } from '@/shared/components/Input';
import { PageHeader } from '@/shared/components/PageHeader';
import { PageHelpButton } from '@/shared/components/PageHelpButton';
import { DEFAULT_PAGE_SIZE } from '@/shared/constants/defaults';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useCrudPerms } from '@/shared/hooks/usePermission';
import { toast } from '@/shared/stores/toast.store';

type TabKey = 'access' | 'cmd_rules';

const POLICIES_SECTION_META: Record<TabKey, { title: string; description: string }> = {
  access: {
    title: '授权策略',
    description: '配置「谁 → 能访问哪些主机 → 使用什么账号 → 开放哪些操作权限」的访问通行证',
  },
  cmd_rules: {
    title: '命令过滤规则',
    description: '配置高危命令规则组（全局红线 / 策略绑定）、5 级处置动作、一键安全基线与实时演练沙箱',
  },
};

export function PoliciesPage() {
  const queryClient = useQueryClient();
  const {
    canCreate: canCreatePolicy,
    canUpdate: canUpdatePolicy,
    canDelete: canDeletePolicy,
  } = useCrudPerms('policy:access');
  const [searchParams] = useSearchParams();
  const urlTab = searchParams.get('tab');
  const tab: TabKey = urlTab === 'cmd_rules' ? 'cmd_rules' : 'access';
  const [polOpen, setPolOpen] = React.useState(false);
  const [editingPolicy, setEditingPolicy] = React.useState<AccessPolicyRecord | null>(null);
  const [previewPolicy, setPreviewPolicy] = React.useState<AccessPolicyRecord | null>(null);
  const [deletePolTarget, setDeletePolTarget] = React.useState<AccessPolicyRecord | null>(null);

  const [filterUserId, setFilterUserId] = React.useState('__ALL__');
  const [filterAssetId, setFilterAssetId] = React.useState('__ALL__');
  const [policyKeyword, setPolicyKeyword] = React.useState('');
  const debouncedKeyword = useDebouncedValue(policyKeyword, 250);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);

  const { data: policiesPageData } = useQuery({
    queryKey: [
      'policies',
      'access',
      'page',
      {
        page,
        pageSize,
        q: debouncedKeyword.trim(),
        userId: filterUserId,
        assetId: filterAssetId,
      },
    ],
    enabled: tab === 'access',
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      if (debouncedKeyword.trim()) qs.set('q', debouncedKeyword.trim());
      if (filterUserId !== '__ALL__') qs.set('user_id', filterUserId);
      if (filterAssetId !== '__ALL__') qs.set('asset_id', filterAssetId);
      return apiRequest<{
        items: AccessPolicyRecord[];
        total: number;
        page: number;
        page_size: number;
      }>(`/policies/access/page?${qs.toString()}`);
    },
  });
  const pagedPolicies = policiesPageData?.items ?? [];
  const totalPolicies = policiesPageData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalPolicies / pageSize));

  React.useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const { data: cmdGroups = [] } = useQuery({
    queryKey: ['policies', 'cmd-groups'],
    queryFn: () => apiRequest<PolicyCmdGroupOption[]>('/policies/cmd-groups'),
  });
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

  const userOptions = React.useMemo(
    () => users.map((u) => ({ value: u.id, label: u.username })),
    [users],
  );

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

  const userFilterOptions = React.useMemo(
    () => [{ value: '__ALL__', label: '全部用户' }, ...userOptions],
    [userOptions],
  );
  const assetFilterOptions = React.useMemo(
    () => [
      { value: '__ALL__', label: '全部主机资产' },
      ...assets.map((a) => ({ value: a.id, label: a.asset_name })),
    ],
    [assets],
  );

  const deletePolMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/policies/access/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('授权策略已删除');
      setDeletePolTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['policies', 'access'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除策略失败'),
  });

  const sectionMeta = POLICIES_SECTION_META[tab];

  const cmdHelpButton = (
    <PageHelpButton
      title="命令过滤与分级管控说明"
      summary="按优先级裁决高危命令处置动作，所有在线 SSH 会话毫秒级热生效"
      sections={[
        {
          title: '优先级裁决机制',
          items: [
            '分级策略支持 P1 ~ P100 优先级（数值越小越优先），命中首条即停止评估。',
            '命令库中的「全局红线」默认以 P80 兜底生效；配置 P1 ~ P79 的分级策略可为高权限组或测试机豁免放行或降级二次确认。',
          ],
        },
        {
          title: '5 级处置动作',
          items: [
            '放行（ALLOW）/ 告警（ALERT）/ 二次确认（CONFIRM）/ 拒绝（REJECT）/ 强踢会话（TERMINATE）。',
          ],
        },
        {
          title: '防绕过解析引擎',
          items: [
            '自动按 ;、&&、||、| 拆分复合命令并逐段匹配，自动剥离 sudo 与绝对路径前缀，支持多行粘贴整段原子预检。',
          ],
        },
      ]}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {tab !== 'cmd_rules' ? (
        <PageHeader
          title={sectionMeta.title}
          description={sectionMeta.description}
          actions={
            tab === 'access' && canCreatePolicy ? (
              <Button
                onClick={() => {
                  setEditingPolicy(null);
                  setPolOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                新建访问授权
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {tab === 'access' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Input
              value={policyKeyword}
              onChange={(e) => {
                setPolicyKeyword(e.target.value);
                setPage(1);
              }}
              placeholder="搜索授权名称..."
              className="h-9 max-w-xs text-sm"
            />
            <div className="w-44">
              <AppSelect
                value={filterUserId}
                onValueChange={(v) => {
                  setFilterUserId(v);
                  setPage(1);
                }}
                options={userFilterOptions}
              />
            </div>
            <div className="w-48">
              <AppSelect
                value={filterAssetId}
                onValueChange={(v) => {
                  setFilterAssetId(v);
                  setPage(1);
                }}
                options={assetFilterOptions}
              />
            </div>
          </div>
          {pagedPolicies.length === 0 ? (
            <EmptyState
              title="暂无匹配的授权策略"
              description="默认拒绝所有资产访问，可点击右上角「新建访问授权」"
            />
          ) : (
            <DataTableShell
              fillHeight
              footer={
                <DataPagination
                  page={page}
                  pageSize={pageSize}
                  total={totalPolicies}
                  totalPages={totalPages}
                  onPageChange={setPage}
                  onPageSizeChange={(nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                  }}
                />
              }
            >
              <table className="w-full min-w-[1020px] table-fixed text-left text-sm">
                <thead>
                  <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                    <th className="w-[19%] px-4 py-2.5 font-medium">授权名称</th>
                    <th className="w-[15%] px-3 py-2.5 font-medium">授权对象</th>
                    <th className="px-3 py-2.5 font-medium">目标主机</th>
                    <th className="w-[11%] px-3 py-2.5 font-medium">允许账号</th>
                    <th className="w-[14%] px-3 py-2.5 font-medium">命令管控</th>
                    <th className="w-[78px] px-3 py-2.5 font-medium">状态</th>
                    <th className="hf-sticky-col hf-sticky-right-edge right-0 w-[164px] px-3 py-2.5 text-right font-medium">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[hsl(var(--border))]">
                  {pagedPolicies.map((p) => {
                    const subjectTags: string[] = [
                      ...p.subject_dept_ids.map((id) => `部门:${deptNameMap.get(id) ?? '未知'}`),
                      ...p.subject_group_ids.map((id) => `组:${groupNameMap.get(id) ?? '未知'}`),
                      ...p.subject_user_ids.map((id) => userNameMap.get(id) ?? '未知用户'),
                    ];
                    const targetTags: string[] = [
                      ...p.target_asset_group_ids.map(
                        (id) => `分组:${assetGroupNameMap.get(id) ?? '未知'}`,
                      ),
                      ...p.target_asset_ids.map((id) => assetNameMap.get(id) ?? '未知资产'),
                    ];
                    const cmdTags: string[] = p.cmd_rule_group_ids.map(
                      (id) => cmdGroupNameMap.get(id) ?? '规则组',
                    );
                    const isAllAccounts =
                      p.allowed_account_names.length === 0 ||
                      p.allowed_account_names.includes('*');
                    return (
                      <tr key={p.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                        <td className="break-words px-4 py-2.5 font-semibold leading-snug">
                          {p.policy_name}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {subjectTags.slice(0, 2).map((tag, idx) => (
                              <Badge
                                key={`${tag}-${idx}`}
                                tone="neutral"
                                className="max-w-full whitespace-normal break-words text-left leading-snug"
                              >
                                {tag}
                              </Badge>
                            ))}
                            {subjectTags.length > 2 ? (
                              <Badge tone="neutral">+{subjectTags.length - 2}</Badge>
                            ) : null}
                            {subjectTags.length === 0 ? (
                              <span className="text-xs text-[hsl(var(--muted-foreground))]">-</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {targetTags.slice(0, 4).map((tag, idx) => (
                              <Badge
                                key={`${tag}-${idx}`}
                                tone="primary"
                                className="max-w-full whitespace-normal break-words text-left leading-snug"
                              >
                                {tag}
                              </Badge>
                            ))}
                            {targetTags.length > 4 ? (
                              <button
                                type="button"
                                onClick={() => setPreviewPolicy(p)}
                                data-tooltip="点击预览全部目标主机与策略详情"
                                className="inline-flex cursor-pointer items-center rounded-full bg-[hsl(var(--primary)/0.14)] px-2 py-0.5 text-xs font-semibold text-[hsl(var(--primary))] transition-colors hover:bg-[hsl(var(--primary)/0.24)]"
                              >
                                +{targetTags.length - 4}
                              </button>
                            ) : null}
                            {targetTags.length === 0 ? (
                              <span className="text-xs text-[hsl(var(--muted-foreground))]">-</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="break-words px-3 py-2.5 leading-snug">
                          {isAllAccounts ? (
                            <Badge tone="success">全部已绑定账号</Badge>
                          ) : (
                            <span className="font-mono text-[13px]">
                              {p.allowed_account_names.join(', ')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {cmdTags.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {cmdTags.slice(0, 1).map((tag, idx) => (
                                <Badge
                                  key={`${tag}-${idx}`}
                                  tone="warning"
                                  className="max-w-full whitespace-normal break-words text-left leading-snug"
                                >
                                  {tag}
                                </Badge>
                              ))}
                              {cmdTags.length > 1 ? (
                                <Badge tone="warning">+{cmdTags.length - 1}</Badge>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-xs text-[hsl(var(--muted-foreground))]">
                              仅全局红线
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <Badge tone={p.is_enabled ? 'success' : 'neutral'}>
                            {p.is_enabled ? '已启用' : '已停用'}
                          </Badge>
                        </td>
                        <td className="hf-sticky-col hf-sticky-right-edge right-0 whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-0.5">
                            <Button
                              variant="soft"
                              size="sm"
                              onClick={() => setPreviewPolicy(p)}
                            >
                              <Eye className="h-3.5 w-3.5" />
                              预览
                            </Button>
                            {canUpdatePolicy ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditingPolicy(p);
                                  setPolOpen(true);
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                编辑
                              </Button>
                            ) : null}
                            {canDeletePolicy ? (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setDeletePolTarget(p)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DataTableShell>
          )}
        </div>
      ) : (
        <CmdFilterPanel
          renderHeader={(actions) => (
            <PageHeader
              title={sectionMeta.title}
              description={sectionMeta.description}
              help={cmdHelpButton}
              actions={actions}
            />
          )}
        />
      )}

      <AccessPolicyDialog
        open={polOpen}
        onOpenChange={(open) => {
          setPolOpen(open);
          if (!open) setEditingPolicy(null);
        }}
        editingPolicy={editingPolicy}
        users={users}
        userGroups={userGroups}
        depts={depts}
        assets={assets}
        assetGroups={assetGroups}
        cmdGroups={cmdGroups}
      />

      <AccessPolicyPreviewDialog
        policy={previewPolicy}
        onOpenChange={(open) => !open && setPreviewPolicy(null)}
        deptNameMap={deptNameMap}
        groupNameMap={groupNameMap}
        userNameMap={userNameMap}
        assetGroupNameMap={assetGroupNameMap}
        assetNameMap={assetNameMap}
        cmdGroupNameMap={cmdGroupNameMap}
        onEdit={
          canUpdatePolicy
            ? (p) => {
                setEditingPolicy(p);
                setPolOpen(true);
              }
            : undefined
        }
      />

      <ConfirmDeleteDialog
        open={Boolean(deletePolTarget)}
        onOpenChange={(open) => !open && setDeletePolTarget(null)}
        title="删除授权策略"
        targetName={deletePolTarget?.policy_name ?? ''}
        loading={deletePolMut.isPending}
        onConfirm={() => deletePolTarget && deletePolMut.mutate(deletePolTarget.id)}
      />
    </div>
  );
}
