import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  FlaskConical,
  Globe,
  Link2,
  Plus,
  Power,
  Sparkles,
  Trash2,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { CmdAclPanel } from '@/features/policies/components/CmdAclPanel';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { FIELD_ERROR_CLASS, Input } from '@/shared/components/Input';
import { PageTabs } from '@/shared/components/PageTabs';
import { useUrlTab } from '@/shared/hooks/useUrlTab';
import { TOGGLE_ENABLED_ACTION_CLASS } from '@/shared/constants/page-styles';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';

type MatchMode = 'REGEX' | 'PREFIX' | 'EXACT';
type CmdAction = 'ALLOW' | 'ALERT' | 'CONFIRM' | 'REJECT' | 'TERMINATE';
type ScopeMode = 'GLOBAL' | 'POLICY';

interface CmdRuleGroupItem {
  id: string;
  rule_group_name: string;
  description: string | null;
  scope_mode: ScopeMode;
  is_enabled: boolean;
  rule_count: number;
}

interface CmdRuleItem {
  id: string;
  group_id: string;
  match_mode: MatchMode;
  pattern: string;
  cmd_action: CmdAction;
  hint_message: string;
  ignore_case: boolean;
  remark: string | null;
}

interface DryRunCmdResponse {
  action: CmdAction;
  matched_rule_id: string | null;
  matched_pattern: string | null;
  matched_segment: string | null;
  hint_message: string | null;
  evaluated_rule_count: number;
}

interface BaselineTemplateSummary {
  id: string;
  name: string;
  description: string;
  default_scope: ScopeMode;
  rule_count: number;
}

const MATCH_MODE_OPTIONS = [
  { value: 'REGEX', label: '正则表达式 (REGEX)' },
  { value: 'PREFIX', label: '前缀匹配 (PREFIX)' },
  { value: 'EXACT', label: '精确匹配 (EXACT)' },
];

const CMD_ACTION_OPTIONS: Array<{ value: CmdAction; label: string }> = [
  { value: 'ALLOW', label: '白名单 (ALLOW)' },
  { value: 'ALERT', label: '告警 (ALERT)' },
  { value: 'CONFIRM', label: '二次确认 (CONFIRM)' },
  { value: 'REJECT', label: '阻断 (REJECT)' },
  { value: 'TERMINATE', label: '阻断并踢线 (TERMINATE)' },
];

const SCOPE_MODE_OPTIONS = [
  { value: 'GLOBAL', label: '全局红线（全平台 SSH 自动兜底生效）' },
  { value: 'POLICY', label: '策略绑定（挂到指定授权策略后生效）' },
];

const ACTION_META: Record<
  CmdAction,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'primary' | 'neutral' }
> = {
  ALLOW: { label: '白名单放行', tone: 'success' },
  ALERT: { label: '告警放行', tone: 'primary' },
  CONFIRM: { label: '二次确认', tone: 'warning' },
  REJECT: { label: '阻断拦截', tone: 'danger' },
  TERMINATE: { label: '阻断并踢线', tone: 'danger' },
};

export interface CmdFilterPanelProps {
  renderHeader?: (actions: React.ReactNode) => React.ReactNode;
}

const CMD_FILTER_SUB_TABS = ['acls', 'groups'] as const;

export function CmdFilterPanel({ renderHeader }: CmdFilterPanelProps) {
  const queryClient = useQueryClient();
  const [subTab, setSubTab] = useUrlTab(CMD_FILTER_SUB_TABS, 'acls', 'sub');

  const [selectedGroupId, setSelectedGroupId] = React.useState<string>('');
  const [createGroupOpen, setCreateGroupOpen] = React.useState(false);
  const [groupName, setGroupName] = React.useState('');
  const [groupDesc, setGroupDesc] = React.useState('');
  const [groupScope, setGroupScope] = React.useState<ScopeMode>('GLOBAL');
  const [groupNameError, setGroupNameError] = React.useState<string | undefined>(undefined);
  const [deleteGroupTarget, setDeleteGroupTarget] = React.useState<CmdRuleGroupItem | null>(null);

  // 批量添加规则弹窗
  const [addRuleOpen, setAddRuleOpen] = React.useState(false);
  const [ruleMode, setRuleMode] = React.useState<MatchMode>('REGEX');
  const [ruleAction, setRuleAction] = React.useState<CmdAction>('REJECT');
  const [rulePatternText, setRulePatternText] = React.useState('');
  const [rulePatternError, setRulePatternError] = React.useState<string | undefined>(undefined);
  const [ruleIgnoreCase, setRuleIgnoreCase] = React.useState(true);
  const [ruleHint, setRuleHint] = React.useState('该高危命令已被安全策略拦截');
  const [ruleRemark, setRuleRemark] = React.useState('');

  // 基线模板导入弹窗
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [selectedTemplateIds, setSelectedTemplateIds] = React.useState<string[]>([
    'disk_destroy',
    'system_power',
    'privilege_remote_exec',
  ]);

  // 实时命令演练沙箱
  const [deleteRuleTarget, setDeleteRuleTarget] = React.useState<CmdRuleItem | null>(null);
  const [testCmd, setTestCmd] = React.useState('');
  const [sandboxOpen, setSandboxOpen] = React.useState(false);
  const [testScope, setTestScope] = React.useState<'group' | 'global'>('group');
  const [dryRunResult, setDryRunResult] = React.useState<DryRunCmdResponse | null>(null);

  const { data: cmdGroups = [] } = useQuery({
    queryKey: ['policies', 'cmd-groups'],
    queryFn: () => apiRequest<CmdRuleGroupItem[]>('/policies/cmd-groups'),
  });

  React.useEffect(() => {
    if (cmdGroups.length > 0 && !cmdGroups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(cmdGroups[0]!.id);
    } else if (cmdGroups.length === 0) {
      setSelectedGroupId('');
    }
  }, [cmdGroups, selectedGroupId]);

  const selectedGroup = React.useMemo(
    () => cmdGroups.find((g) => g.id === selectedGroupId) ?? null,
    [cmdGroups, selectedGroupId],
  );

  const { data: cmdRules = [] } = useQuery({
    queryKey: ['policies', 'cmd-rules', selectedGroupId],
    enabled: Boolean(selectedGroupId),
    queryFn: () => apiRequest<CmdRuleItem[]>(`/policies/cmd-groups/${selectedGroupId}/rules`),
  });

  const { data: templates = [] } = useQuery({
    queryKey: ['policies', 'cmd-templates'],
    enabled: templateOpen,
    queryFn: () => apiRequest<BaselineTemplateSummary[]>('/policies/cmd-templates'),
  });

  const createGroupMut = useMutation({
    mutationFn: () =>
      apiRequest<CmdRuleGroupItem>('/policies/cmd-groups', {
        method: 'POST',
        body: JSON.stringify({
          rule_group_name: groupName.trim(),
          description: groupDesc.trim() || null,
          scope_mode: groupScope,
          is_enabled: true,
        }),
      }),
    onSuccess: (created) => {
      toast.success('命令规则组已创建');
      setGroupName('');
      setGroupDesc('');
      setGroupNameError(undefined);
      setCreateGroupOpen(false);
      setSelectedGroupId(created.id);
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '创建规则组失败'),
  });

  const updateGroupMut = useMutation({
    mutationFn: (payload: {
      id: string;
      scope_mode?: ScopeMode;
      is_enabled?: boolean;
    }) =>
      apiRequest(`/policies/cmd-groups/${payload.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          scope_mode: payload.scope_mode,
          is_enabled: payload.is_enabled,
        }),
      }),
    onSuccess: () => {
      toast.success('规则组状态已更新');
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新规则组失败'),
  });

  const deleteGroupMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/policies/cmd-groups/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('规则组已删除');
      setDeleteGroupTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除规则组失败'),
  });

  const createRuleMut = useMutation({
    mutationFn: () =>
      apiRequest<CmdRuleItem[]>(`/policies/cmd-groups/${selectedGroupId}/rules`, {
        method: 'POST',
        body: JSON.stringify({
          match_mode: ruleMode,
          pattern: rulePatternText,
          cmd_action: ruleAction,
          hint_message: ruleHint.trim(),
          ignore_case: ruleIgnoreCase,
          remark: ruleRemark.trim() || null,
        }),
      }),
    onSuccess: (created) => {
      toast.success(`已添加 ${created.length} 条命令过滤规则`);
      setRulePatternText('');
      setRuleRemark('');
      setRulePatternError(undefined);
      setAddRuleOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-rules', selectedGroupId] });
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '添加规则失败'),
  });

  const updateRuleMut = useMutation({
    mutationFn: (payload: { id: string; cmd_action?: CmdAction; ignore_case?: boolean }) =>
      apiRequest(`/policies/cmd-rules/${payload.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          cmd_action: payload.cmd_action,
          ignore_case: payload.ignore_case,
        }),
      }),
    onSuccess: () => {
      toast.success('规则已更新');
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-rules', selectedGroupId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新规则失败'),
  });

  const deleteRuleMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/policies/cmd-rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('规则已删除');
      setDeleteRuleTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-rules', selectedGroupId] });
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除规则失败'),
  });

  const importTemplatesMut = useMutation({
    mutationFn: () =>
      apiRequest<{ imported_groups: number; imported_rules: number }>(
        '/policies/cmd-templates/import',
        {
          method: 'POST',
          body: JSON.stringify({ template_ids: selectedTemplateIds }),
        },
      ),
    onSuccess: (res) => {
      toast.success(`已导入 ${res.imported_groups} 个基线规则组（共 ${res.imported_rules} 条规则）`);
      setTemplateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '导入基线模板失败'),
  });

  const dryRunMut = useMutation({
    mutationFn: () =>
      apiRequest<DryRunCmdResponse>('/policies/cmd-rules/dry-run', {
        method: 'POST',
        body: JSON.stringify({
          command: testCmd,
          group_id: testScope === 'group' && selectedGroupId ? selectedGroupId : null,
        }),
      }),
    onSuccess: (res) => setDryRunResult(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : '命令演练失败'),
  });

  const subTabsBar = (
    <PageTabs
      value={subTab}
      onChange={setSubTab}
      items={[
        { key: 'acls', label: '分级策略' },
        { key: 'groups', label: '命令库', count: cmdGroups.length },
      ]}
    />
  );

  const groupsHeaderActions = (
    <>
      <Button variant="outline" onClick={() => setTemplateOpen(true)}>
        <Sparkles className="h-3.5 w-3.5" />
        一键导入安全基线
      </Button>
      <Button
        onClick={() => {
          setGroupName('');
          setGroupDesc('');
          setGroupScope('GLOBAL');
          setGroupNameError(undefined);
          setCreateGroupOpen(true);
        }}
      >
        <Plus className="h-3.5 w-3.5" />
        新建规则组
      </Button>
    </>
  );

  if (subTab === 'acls') {
    return <CmdAclPanel renderHeader={renderHeader} subTabsBar={subTabsBar} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {renderHeader ? renderHeader(groupsHeaderActions) : null}
      {subTabsBar}

      {cmdGroups.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <EmptyState
            title="尚未配置高危命令过滤规则组"
            description="推荐一键导入内置安全基线，3 秒完成磁盘毁灭、关机断网、提权与远程脚本防护"
          />
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setTemplateOpen(true)}>
              <Sparkles className="h-4 w-4" />
              一键导入安全基线
            </Button>
            <Button
              onClick={() => {
                setGroupName('');
                setGroupDesc('');
                setGroupScope('GLOBAL');
                setGroupNameError(undefined);
                setCreateGroupOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              新建规则组
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-5">
          {/* 左侧规则组面板（与资产分组 / 组织部门完全一致的浅灰圆角面板） */}
          <aside className="flex min-h-0 w-64 shrink-0 flex-col rounded-xl border border-[hsl(var(--border)/0.85)] bg-[hsl(var(--muted)/0.38)] p-2.5">
            <div className="mb-2 flex shrink-0 items-center justify-between gap-1 px-1.5 pt-0.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] font-semibold text-[hsl(var(--foreground))]">
                  规则组
                </span>
                <span className="rounded bg-[hsl(var(--background))] px-1.5 py-0.5 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                  {cmdGroups.length}
                </span>
              </div>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setTemplateOpen(true)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--background))] hover:text-[hsl(var(--primary))]"
                  data-tooltip="一键导入安全基线"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGroupName('');
                    setGroupDesc('');
                    setGroupScope('GLOBAL');
                    setGroupNameError(undefined);
                    setCreateGroupOpen(true);
                  }}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--background))] hover:text-[hsl(var(--primary))]"
                  data-tooltip="新建规则组"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {cmdGroups.map((g) => {
                const active = g.id === selectedGroupId;
                return (
                  <div
                    key={g.id}
                    onClick={() => {
                      setSelectedGroupId(g.id);
                      setDryRunResult(null);
                    }}
                    className={cn(
                      'group cursor-pointer rounded-lg border px-2.5 py-2 transition-colors',
                      active
                        ? 'border-[hsl(var(--primary)/0.35)] bg-[hsl(var(--background))] shadow-2xs'
                        : 'border-transparent hover:bg-[hsl(var(--background)/0.75)]',
                    )}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              g.is_enabled ? 'bg-emerald-500' : 'bg-slate-400',
                            )}
                          />
                          <span
                            className={cn(
                              'truncate text-[13px]',
                              active
                                ? 'font-semibold text-[hsl(var(--primary))]'
                                : 'font-medium text-[hsl(var(--foreground))]',
                            )}
                            data-tooltip={g.rule_group_name}
                          >
                            {g.rule_group_name}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5">
                          {g.scope_mode === 'GLOBAL' ? (
                            <Badge tone="danger">全局红线</Badge>
                          ) : (
                            <Badge tone="neutral">策略绑定</Badge>
                          )}
                          <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                            {g.rule_count} 条规则
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteGroupTarget(g);
                        }}
                        className="rounded p-1 text-[hsl(var(--muted-foreground))] opacity-0 transition-opacity hover:text-[hsl(var(--destructive))] group-hover:opacity-100"
                        data-tooltip="删除规则组"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* 右侧规则明细（头部冻结 + 演练沙箱按需展开 + 表体独立滚动） */}
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            {selectedGroup ? (
              <>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-[15px] font-semibold">
                        {selectedGroup.rule_group_name}
                      </h2>
                      <Badge tone={selectedGroup.is_enabled ? 'success' : 'neutral'}>
                        {selectedGroup.is_enabled ? '已启用' : '已停用'}
                      </Badge>
                    </div>
                    {selectedGroup.description ? (
                      <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                        {selectedGroup.description}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => setSandboxOpen(true)}>
                      <FlaskConical className="h-3.5 w-3.5" />
                      演练沙箱
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        updateGroupMut.mutate({
                          id: selectedGroup.id,
                          scope_mode: selectedGroup.scope_mode === 'GLOBAL' ? 'POLICY' : 'GLOBAL',
                        })
                      }
                      data-tooltip="切换全局红线与策略绑定模式"
                    >
                      {selectedGroup.scope_mode === 'GLOBAL' ? (
                        <>
                          <Globe className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                          切换为策略绑定
                        </>
                      ) : (
                        <>
                          <Link2 className="h-3.5 w-3.5" />
                          设为全局红线
                        </>
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={
                        selectedGroup.is_enabled
                          ? TOGGLE_ENABLED_ACTION_CLASS.DISABLE
                          : TOGGLE_ENABLED_ACTION_CLASS.ENABLE
                      }
                      onClick={() =>
                        updateGroupMut.mutate({
                          id: selectedGroup.id,
                          is_enabled: !selectedGroup.is_enabled,
                        })
                      }
                    >
                      <Power className="h-3.5 w-3.5" />
                      {selectedGroup.is_enabled ? '停用' : '启用'}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRulePatternText('');
                        setRuleRemark('');
                        setRulePatternError(undefined);
                        setAddRuleOpen(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加规则
                    </Button>
                  </div>
                </div>

                {/* 命令演练沙箱弹窗 */}
                <AppDialog
                  open={sandboxOpen}
                  onOpenChange={setSandboxOpen}
                  title="命令演练沙箱"
                  description={`使用真实解析引擎试跑检测 · 当前演练对象：${testScope === 'group' ? selectedGroup.rule_group_name : '全部已启用全局红线'}`}
                  size="MD"
                  closeOnOutsideClick
                  footer={
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => setSandboxOpen(false)}>
                        关闭
                      </Button>
                      <Button
                        onClick={() => dryRunMut.mutate()}
                        disabled={!testCmd.trim() || dryRunMut.isPending}
                      >
                        {dryRunMut.isPending ? '检测中...' : '试跑检测'}
                      </Button>
                    </div>
                  }
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                        演练范围
                      </span>
                      <div className="inline-flex rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setTestScope('group');
                            setDryRunResult(null);
                          }}
                          className={cn(
                            'rounded px-2.5 py-1 font-medium transition-colors',
                            testScope === 'group'
                              ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-2xs'
                              : 'text-[hsl(var(--muted-foreground))]',
                          )}
                        >
                          仅测当前组
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTestScope('global');
                            setDryRunResult(null);
                          }}
                          className={cn(
                            'rounded px-2.5 py-1 font-medium transition-colors',
                            testScope === 'global'
                              ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-2xs'
                              : 'text-[hsl(var(--muted-foreground))]',
                          )}
                        >
                          全部全局红线
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                        待测命令
                      </label>
                      <Input
                        value={testCmd}
                        onChange={(e) => setTestCmd(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && testCmd.trim()) dryRunMut.mutate();
                        }}
                        placeholder="输入待测命令（如 sudo /bin/rm -rf / 或 ls && reboot），按回车试跑..."
                        className="h-9 font-mono text-xs"
                        autoFocus
                      />
                    </div>

                    {dryRunResult ? (
                      <div className="space-y-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] p-3.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[hsl(var(--muted-foreground))]">判决结果：</span>
                          <Badge tone={ACTION_META[dryRunResult.action].tone}>
                            {ACTION_META[dryRunResult.action].label} ({dryRunResult.action})
                          </Badge>
                        </div>
                        {dryRunResult.matched_segment ? (
                          <div className="text-[hsl(var(--muted-foreground))]">
                            命中片段：
                            <code className="rounded bg-[hsl(var(--background))] px-1.5 py-0.5 font-mono text-[hsl(var(--foreground))]">
                              {dryRunResult.matched_segment}
                            </code>
                          </div>
                        ) : null}
                        {dryRunResult.matched_pattern ? (
                          <div className="text-[hsl(var(--muted-foreground))]">
                            命中表达式：
                            <code className="rounded bg-[hsl(var(--background))] px-1.5 py-0.5 font-mono text-[hsl(var(--foreground))]">
                              {dryRunResult.matched_pattern}
                            </code>
                          </div>
                        ) : null}
                        {dryRunResult.hint_message ? (
                          <div className="text-[hsl(var(--muted-foreground))]">
                            终端回显：{dryRunResult.hint_message}
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            已检测 {dryRunResult.evaluated_rule_count} 条规则，未触发拦截
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                </AppDialog>

                {cmdRules.length === 0 ? (
                  <EmptyState
                    title="当前规则组暂无明细"
                    description="点击右上角「添加规则」支持一次粘贴多行命令或正则"
                  />
                ) : (
                  <DataTableShell fillHeight>
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                          <th className="px-4 py-2.5 font-medium">模式</th>
                          <th className="px-4 py-2.5 font-medium">匹配表达式 / 命令</th>
                          <th className="px-4 py-2.5 font-medium">处置动作</th>
                          <th className="px-4 py-2.5 font-medium">备注 / 提示语</th>
                          <th className="px-4 py-2.5 text-right font-medium">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[hsl(var(--border))]">
                        {cmdRules.map((r) => (
                          <tr key={r.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                            <td className="px-4 py-2.5 align-top">
                              <div className="flex flex-col gap-1">
                                <Badge tone="neutral">{r.match_mode}</Badge>
                                {r.ignore_case ? (
                                  <span className="text-[10px] text-[hsl(var(--muted-foreground))]">
                                    忽略大小写
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="max-w-xs px-4 py-2.5 align-top font-mono text-[13px] break-all">
                              {r.pattern}
                            </td>
                            <td className="w-48 px-4 py-2.5 align-top">
                              <AppSelect
                                value={r.cmd_action}
                                onValueChange={(v) =>
                                  updateRuleMut.mutate({
                                    id: r.id,
                                    cmd_action: v as CmdAction,
                                  })
                                }
                                options={CMD_ACTION_OPTIONS}
                                className="h-7 text-xs"
                              />
                            </td>
                            <td className="px-4 py-2.5 align-top text-xs">
                              {r.remark ? <p className="font-semibold">{r.remark}</p> : null}
                              <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                                {r.hint_message}
                              </p>
                            </td>
                            <td className="px-4 py-2.5 text-right align-top">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                data-tooltip="删除此规则"
                                onClick={() => setDeleteRuleTarget(r)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </DataTableShell>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* 新建规则组弹窗 */}
      <AppDialog
        open={createGroupOpen}
        onOpenChange={(open) => {
          setCreateGroupOpen(open);
          if (!open) setGroupNameError(undefined);
        }}
        title="新建命令过滤规则组"
        size="SM"
      >
        <div className="space-y-4">
          <FormFieldRow id="cg-name" label="规则组名称" required error={groupNameError}>
            <Input
              id="cg-name"
              invalid={Boolean(groupNameError)}
              value={groupName}
              onChange={(e) => {
                setGroupName(e.target.value);
                if (groupNameError) setGroupNameError(undefined);
              }}
              placeholder="例如 生产核心库高危防护"
            />
          </FormFieldRow>
          <FormFieldRow id="cg-scope" label="生效范围" required>
            <AppSelect
              value={groupScope}
              onValueChange={(v) => setGroupScope(v === 'GLOBAL' ? 'GLOBAL' : 'POLICY')}
              options={SCOPE_MODE_OPTIONS}
            />
          </FormFieldRow>
          <FormFieldRow id="cg-desc" label="备注说明">
            <Input
              id="cg-desc"
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
              placeholder="简要说明适用场景"
            />
          </FormFieldRow>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateGroupOpen(false)}>
              取消
            </Button>
            <Button
              disabled={createGroupMut.isPending}
              onClick={() => {
                if (!groupName.trim()) {
                  setGroupNameError('请输入规则组名称');
                  return;
                }
                setGroupNameError(undefined);
                createGroupMut.mutate();
              }}
            >
              创建
            </Button>
          </div>
        </div>
      </AppDialog>

      {/* 批量添加命令规则弹窗 */}
      <AppDialog
        open={addRuleOpen}
        onOpenChange={(open) => {
          setAddRuleOpen(open);
          if (!open) setRulePatternError(undefined);
        }}
        title={`批量添加命令规则 · ${selectedGroup?.rule_group_name ?? ''}`}
        description="支持一次粘贴多行，每行将生成一条独立过滤规则；白名单 (ALLOW) 优先级高于阻断规则"
        size="MD"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormFieldRow id="r-mode" label="匹配模式" required>
              <AppSelect
                value={ruleMode}
                onValueChange={(v) => setRuleMode(v as MatchMode)}
                options={MATCH_MODE_OPTIONS}
              />
            </FormFieldRow>
            <FormFieldRow id="r-action" label="处置动作" required>
              <AppSelect
                value={ruleAction}
                onValueChange={(v) => setRuleAction(v as CmdAction)}
                options={CMD_ACTION_OPTIONS}
              />
            </FormFieldRow>
          </div>

          <FormFieldRow
            id="r-pattern"
            label="命令规则（每行一条表达式或命令前缀）"
            required
            error={rulePatternError}
          >
            <textarea
              id="r-pattern"
              rows={5}
              value={rulePatternText}
              onChange={(e) => {
                setRulePatternText(e.target.value);
                if (rulePatternError) setRulePatternError(undefined);
              }}
              placeholder={
                ruleMode === 'REGEX'
                  ? '例如：\n^rm\\s+-rf\\s+/$\n^mkfs(\\.[a-z0-9]+)?\\b'
                  : '例如：\nrm -rf /tmp/\nreboot\nshutdown'
              }
              className={cn(
                'w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent p-2.5 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))]',
                rulePatternError && FIELD_ERROR_CLASS,
              )}
            />
          </FormFieldRow>

          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={ruleIgnoreCase}
              onChange={(e) => setRuleIgnoreCase(e.target.checked)}
              className="accent-[hsl(var(--primary))]"
            />
            忽略大小写（推荐开启，防止大小写绕过）
          </label>

          <div className="grid grid-cols-2 gap-3">
            <FormFieldRow id="r-hint" label="终端拦截/确认提示语">
              <Input
                id="r-hint"
                value={ruleHint}
                onChange={(e) => setRuleHint(e.target.value)}
              />
            </FormFieldRow>
            <FormFieldRow id="r-remark" label="备注">
              <Input
                id="r-remark"
                value={ruleRemark}
                onChange={(e) => setRuleRemark(e.target.value)}
                placeholder="如 防止误删核心目录"
              />
            </FormFieldRow>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAddRuleOpen(false)}>
              取消
            </Button>
            <Button
              disabled={createRuleMut.isPending}
              onClick={() => {
                if (!rulePatternText.trim()) {
                  setRulePatternError('请输入至少一条命令规则');
                  return;
                }
                setRulePatternError(undefined);
                createRuleMut.mutate();
              }}
            >
              {createRuleMut.isPending ? '保存中...' : '保存规则'}
            </Button>
          </div>
        </div>
      </AppDialog>

      {/* 一键导入安全基线模板弹窗 */}
      <AppDialog
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        title="一键导入高危命令安全基线"
        description="勾选需要启用的行业标准防护包，已存在的同名规则组将自动跳过不重复创建"
        size="MD"
      >
        <div className="space-y-3">
          {templates.map((tpl) => {
            const checked = selectedTemplateIds.includes(tpl.id);
            return (
              <label
                key={tpl.id}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-[var(--radius)] border p-3 transition-colors',
                  checked
                    ? 'border-[hsl(var(--primary)/0.5)] bg-[hsl(var(--primary)/0.05)]'
                    : 'border-[hsl(var(--border))] hover:bg-[hsl(var(--muted)/0.4)]',
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    setSelectedTemplateIds((prev) =>
                      e.target.checked ? [...prev, tpl.id] : prev.filter((id) => id !== tpl.id),
                    )
                  }
                  className="mt-0.5 accent-[hsl(var(--primary))]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{tpl.name}</span>
                    <Badge tone={tpl.default_scope === 'GLOBAL' ? 'danger' : 'neutral'}>
                      {tpl.default_scope === 'GLOBAL' ? '默认全局红线' : '默认策略绑定'}
                    </Badge>
                    <span className="text-xs text-[hsl(var(--muted-foreground))]">
                      {tpl.rule_count} 条规则
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                    {tpl.description}
                  </p>
                </div>
              </label>
            );
          })}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setTemplateOpen(false)}>
              取消
            </Button>
            <Button
              disabled={selectedTemplateIds.length === 0 || importTemplatesMut.isPending}
              onClick={() => importTemplatesMut.mutate()}
            >
              {importTemplatesMut.isPending ? '导入中...' : '立即导入'}
            </Button>
          </div>
        </div>
      </AppDialog>

      <ConfirmDeleteDialog
        open={Boolean(deleteGroupTarget)}
        onOpenChange={(open) => !open && setDeleteGroupTarget(null)}
        title="删除命令过滤规则组"
        targetName={deleteGroupTarget?.rule_group_name ?? ''}
        impactSummary={
          deleteGroupTarget && deleteGroupTarget.rule_count > 0
            ? `将同时删除该规则组下的 ${deleteGroupTarget.rule_count} 条命令过滤规则。`
            : undefined
        }
        loading={deleteGroupMut.isPending}
        onConfirm={() => deleteGroupTarget && deleteGroupMut.mutate(deleteGroupTarget.id)}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteRuleTarget)}
        onOpenChange={(open) => !open && setDeleteRuleTarget(null)}
        title="删除命令过滤规则"
        targetName={deleteRuleTarget?.pattern ?? ''}
        impactSummary="删除后该匹配规则将立即失效，无法撤销。"
        loading={deleteRuleMut.isPending}
        onConfirm={() => deleteRuleTarget && deleteRuleMut.mutate(deleteRuleTarget.id)}
      />
    </div>
  );
}

