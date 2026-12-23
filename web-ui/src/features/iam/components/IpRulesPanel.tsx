import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Clock,
  FlaskConical,
  Globe,
  Pencil,
  Plus,
  Power,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { FIELD_ERROR_CLASS, Input } from '@/shared/components/Input';
import { PageTabs } from '@/shared/components/PageTabs';
import { DEFAULT_PAGE_SIZE } from '@/shared/constants/defaults';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useUrlTab } from '@/shared/hooks/useUrlTab';
import { TOGGLE_ENABLED_ACTION_CLASS } from '@/shared/constants/page-styles';
import { useCrudPerms } from '@/shared/hooks/usePermission';
import { useTableSelection } from '@/shared/hooks/useTableSelection';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { extractSelfLockoutWarning, formatApiError } from '@/shared/utils/error';
import { formatDateTime } from '@/shared/utils/format';

export interface IpRuleRecord {
  id: string;
  rule_type: 'ALLOW' | 'DENY';
  ip_pattern: string;
  is_enabled: boolean;
  expires_at: string | null;
  hit_count: number;
  last_hit_at: string | null;
  remark: string | null;
  created_at: string;
}

interface CheckResult {
  allowed: boolean;
  matched_rule_id: string | null;
  matched_rule_type: string | null;
  matched_pattern: string | null;
  detail: string;
}

const TTL_CREATE_OPTIONS = [
  { value: '0', label: '永久生效' },
  { value: '3600', label: '临时 1 小时' },
  { value: '21600', label: '临时 6 小时' },
  { value: '86400', label: '临时 24 小时（1 天）' },
  { value: '604800', label: '临时 7 天' },
  { value: '2592000', label: '临时 30 天' },
];

const TTL_EDIT_OPTIONS = [
  { value: 'KEEP', label: '保持原有效期不变' },
  ...TTL_CREATE_OPTIONS,
];

function classifyIpPattern(pattern: string): string {
  if (pattern.includes('-')) return 'IP 区间';
  if (pattern.includes('/')) return 'CIDR';
  if (pattern.includes('*')) return '通配符';
  return pattern.includes(':') ? 'IPv6' : '单 IP';
}

function isRuleExpired(item: IpRuleRecord): boolean {
  if (!item.expires_at) return false;
  return new Date(item.expires_at).getTime() <= Date.now();
}

export interface IpRulesPanelProps {
  renderHeader?: (actions: React.ReactNode) => React.ReactNode;
}

const IP_RULE_SUB_TABS = ['ALL', 'DENY', 'ALLOW', 'EXPIRED'] as const;

export function IpRulesPanel({ renderHeader }: IpRulesPanelProps) {
  const queryClient = useQueryClient();
  const { canCreate, canUpdate, canDelete } = useCrudPerms('iam:ip_rule');

  const [filterTab, setFilterTab] = useUrlTab(IP_RULE_SUB_TABS, 'ALL', 'sub');
  const [keyword, setKeyword] = React.useState('');
  const debouncedKeyword = useDebouncedValue(keyword, 250);
  const [pageNum, setPageNum] = React.useState(1);
  const [pageSize, setPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);

  // 新增/编辑弹窗状态
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingRule, setEditingRule] = React.useState<IpRuleRecord | null>(null);
  const [ruleType, setRuleType] = React.useState<'ALLOW' | 'DENY'>('DENY');
  const [patternsText, setPatternsText] = React.useState('');
  const [ttlOption, setTtlOption] = React.useState('0');
  const [isEnabled, setIsEnabled] = React.useState(true);
  const [remark, setRemark] = React.useState('');
  const [patternError, setPatternError] = React.useState<string | undefined>(undefined);
  const [lockoutWarnMsg, setLockoutWarnMsg] = React.useState<string | null>(null);

  // 删除状态
  const [deleteTarget, setDeleteTarget] = React.useState<IpRuleRecord | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = React.useState(false);

  // 在线模拟检测
  const [checkOpen, setCheckOpen] = React.useState(false);
  const [checkIp, setCheckIp] = React.useState('');
  const [checkResult, setCheckResult] = React.useState<CheckResult | null>(null);

  const { data: rulesPageData, isLoading } = useQuery({
    queryKey: [
      'ip-rules',
      'page',
      { page: pageNum, pageSize, filter: filterTab, q: debouncedKeyword.trim() },
    ],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(pageNum),
        page_size: String(pageSize),
        filter: filterTab,
      });
      if (debouncedKeyword.trim()) qs.set('q', debouncedKeyword.trim());
      return apiRequest<{
        items: IpRuleRecord[];
        total: number;
        page: number;
        page_size: number;
        counts: {
          all: number;
          deny: number;
          allow: number;
          expired: number;
        };
      }>(`/ip-rules/page?${qs.toString()}`);
    },
  });
  const rules = React.useMemo(() => rulesPageData?.items ?? [], [rulesPageData]);
  const totalRules = rulesPageData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalRules / pageSize));
  const counts = rulesPageData?.counts ?? { all: 0, deny: 0, allow: 0, expired: 0 };

  React.useEffect(() => {
    if (pageNum > totalPages) setPageNum(totalPages);
  }, [pageNum, totalPages]);

  const { data: clientIpResp } = useQuery({
    queryKey: ['ip-rules', 'client-ip'],
    queryFn: () => apiRequest<{ client_ip: string }>('/ip-rules/client-ip'),
  });
  const currentClientIp = clientIpResp?.client_ip ?? '';

  React.useEffect(() => {
    if (!checkIp && currentClientIp) {
      setCheckIp(currentClientIp);
    }
  }, [currentClientIp, checkIp]);

  const {
    selectedIds,
    allPageSelected,
    toggleOne: toggleSelectOne,
    toggleAllPage: toggleSelectAllPage,
    removeId: removeSelectedId,
    clear: clearSelection,
  } = useTableSelection(React.useMemo(() => rules.map((r) => r.id), [rules]));

  const saveMut = useMutation({
    mutationFn: async (confirmSelfLockout: boolean) => {
      if (editingRule) {
        const ttlSec = ttlOption === 'KEEP' ? null : Number(ttlOption) || 0;
        return apiRequest<IpRuleRecord>(`/ip-rules/${editingRule.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            rule_type: ruleType,
            ip_pattern: patternsText.trim(),
            is_enabled: isEnabled,
            ttl_seconds: ttlSec,
            remark: remark.trim() || null,
            confirm_self_lockout: confirmSelfLockout,
          }),
        });
      }
      const pieces = patternsText
        .split(/[\n\r,;，；]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      return apiRequest<{ created_count: number; skipped_duplicates: number }>('/ip-rules', {
        method: 'POST',
        body: JSON.stringify({
          rule_type: ruleType,
          ip_patterns: pieces,
          ttl_seconds: Number(ttlOption) || 0,
          is_enabled: isEnabled,
          remark: remark.trim() || null,
          confirm_self_lockout: confirmSelfLockout,
        }),
      });
    },
    onSuccess: (res) => {
      setLockoutWarnMsg(null);
      setDialogOpen(false);
      setEditingRule(null);
      if ('created_count' in res) {
        const dupNote =
          res.skipped_duplicates > 0 ? `（跳过 ${res.skipped_duplicates} 条重复规则）` : '';
        toast.success(`已新增 ${res.created_count} 条 IP 规则${dupNote}`);
      } else {
        toast.success('IP 规则已更新');
      }
      void queryClient.invalidateQueries({ queryKey: ['ip-rules'] });
    },
    onError: (err) => {
      const warn = extractSelfLockoutWarning(err);
      if (warn) {
        setLockoutWarnMsg(warn);
        return;
      }
      const msg = formatApiError(err, '保存 IP 规则失败');
      if (msg.includes('重复') || msg.includes('已存在') || msg.includes('格式') || msg.includes('无效')) {
        setPatternError(msg);
        return;
      }
      toast.error(msg);
    },
  });

  const toggleEnabledMut = useMutation({
    mutationFn: (r: IpRuleRecord) =>
      apiRequest(`/ip-rules/${r.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          rule_type: r.rule_type,
          ip_pattern: r.ip_pattern,
          is_enabled: !r.is_enabled,
          ttl_seconds: null,
          remark: r.remark,
          confirm_self_lockout: false,
        }),
      }),
    onSuccess: () => {
      toast.success('规则状态已更新');
      void queryClient.invalidateQueries({ queryKey: ['ip-rules'] });
    },
    onError: (err) => {
      toast.error(formatApiError(err, '更新状态失败'));
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/ip-rules/${id}`, { method: 'DELETE' }),
    onSuccess: (_res, id) => {
      toast.success('IP 规则已删除');
      setDeleteTarget(null);
      removeSelectedId(id);
      void queryClient.invalidateQueries({ queryKey: ['ip-rules'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  });

  const batchDeleteMut = useMutation({
    mutationFn: (ids: string[]) =>
      apiRequest<{ deleted: number }>('/ip-rules/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }),
    onSuccess: (res) => {
      toast.success(`已批量删除 ${res.deleted} 条 IP 规则`);
      setBatchDeleteOpen(false);
      clearSelection();
      void queryClient.invalidateQueries({ queryKey: ['ip-rules'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '批量删除失败'),
  });

  const checkMut = useMutation({
    mutationFn: () =>
      apiRequest<CheckResult>('/ip-rules/check', {
        method: 'POST',
        body: JSON.stringify({ client_ip: checkIp.trim() }),
      }),
    onSuccess: (res) => setCheckResult(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : '模拟检测失败'),
  });

  const handleOpenCreate = () => {
    setEditingRule(null);
    setRuleType('DENY');
    setPatternsText('');
    setTtlOption('0');
    setIsEnabled(true);
    setRemark('');
    setPatternError(undefined);
    setLockoutWarnMsg(null);
    setDialogOpen(true);
  };

  const handleOpenEdit = (r: IpRuleRecord) => {
    setEditingRule(r);
    setRuleType(r.rule_type);
    setPatternsText(r.ip_pattern);
    setTtlOption('KEEP');
    setIsEnabled(r.is_enabled);
    setRemark(r.remark ?? '');
    setPatternError(undefined);
    setLockoutWarnMsg(null);
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    const pieces = editingRule
      ? [patternsText.trim()].filter(Boolean)
      : patternsText
          .split(/[\n\r,;，；]+/)
          .map((s) => s.trim())
          .filter(Boolean);

    if (pieces.length === 0) {
      setPatternError('请输入至少一条 IP、CIDR、区间或通配符表达式');
      return;
    }

    // 校验是否与同类型下已有规则重复（编辑时排除自身）
    const existingSet = new Set(
      rules
        .filter((r) => r.rule_type === ruleType && r.id !== editingRule?.id)
        .map((r) => r.ip_pattern.trim().toLowerCase()),
    );
    const duplicated = Array.from(
      new Set(pieces.filter((p) => existingSet.has(p.toLowerCase()))),
    );
    if (duplicated.length > 0) {
      const typeLabel = ruleType === 'DENY' ? '黑名单' : '白名单';
      setPatternError(
        duplicated.length === 1
          ? `该规则已在${typeLabel}中存在：${duplicated[0]}，请勿重复添加`
          : `以下规则已在${typeLabel}中存在，请移除后再保存：${duplicated.join('、')}`,
      );
      return;
    }

    setPatternError(undefined);
    saveMut.mutate(false);
  };

  const headerActions = (
    <>
      <Button variant="outline" onClick={() => setCheckOpen(true)}>
        <FlaskConical className="h-3.5 w-3.5" />
        在线模拟检测
      </Button>
      {canCreate ? (
        <Button onClick={handleOpenCreate}>
          <Plus className="h-3.5 w-3.5" />
          新增 IP 规则
        </Button>
      ) : null}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {renderHeader ? (
        renderHeader(headerActions)
      ) : (
        <div className="flex shrink-0 items-center justify-end gap-2">{headerActions}</div>
      )}

      <PageTabs
        value={filterTab}
        onChange={(next) => {
          setFilterTab(next);
          setPageNum(1);
        }}
        items={[
          { key: 'ALL', label: '全部', count: counts.all },
          { key: 'DENY', label: '黑名单', count: counts.deny },
          { key: 'ALLOW', label: '白名单', count: counts.allow },
          { key: 'EXPIRED', label: '已过期', count: counts.expired },
        ]}
      />

      {/* 在线模拟检测弹窗 */}
      <AppDialog
        open={checkOpen}
        onOpenChange={setCheckOpen}
        title="IP 黑白名单模拟检测"
        description="输入任意 IPv4 / IPv6 地址，模拟当前全局外层网关黑白名单的实时裁决结果"
        size="MD"
        closeOnOutsideClick
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCheckOpen(false)}>
              关闭
            </Button>
            <Button
              disabled={!checkIp.trim() || checkMut.isPending}
              onClick={() => checkMut.mutate()}
            >
              {checkMut.isPending ? '检测中...' : '运行模拟检测'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              待检测客户端 IP 地址
            </label>
            <Input
              value={checkIp}
              onChange={(e) => setCheckIp(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && checkIp.trim()) checkMut.mutate();
              }}
              placeholder="输入要检测的客户端 IPv4 / IPv6 地址，例如 10.0.0.1"
              className="h-9 font-mono text-[13px]"
              autoFocus
            />
          </div>
          {checkResult ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-3.5 py-3 text-sm">
              <span className="text-xs text-[hsl(var(--muted-foreground))]">检测结果：</span>
              <Badge tone={checkResult.allowed ? 'success' : 'danger'}>
                {checkResult.allowed ? '外层放行' : '外层拦截'}
              </Badge>
              <span className="text-xs text-[hsl(var(--foreground))]">{checkResult.detail}</span>
            </div>
          ) : null}
        </div>
      </AppDialog>

      {/* 搜索栏 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
          <Input
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setPageNum(1);
            }}
            placeholder="搜索 IP 表达式或备注..."
            className="h-9 pl-9 text-sm"
          />
        </div>
        <div className="flex items-center gap-2">
          {canDelete && selectedIds.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              className="border-[hsl(var(--destructive)/0.4)] text-[hsl(var(--destructive))] hover:bg-[hsl(var(--destructive)/0.08)]"
              onClick={() => setBatchDeleteOpen(true)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              批量删除 ({selectedIds.length})
            </Button>
          ) : null}
          {currentClientIp ? (
            <Badge tone="neutral" className="font-mono">
              <Globe className="mr-1 inline h-3 w-3" />
              出口 IP: {currentClientIp}
            </Badge>
          ) : null}
        </div>
      </div>

      {isLoading ? (
        <p className="py-8 text-xs text-[hsl(var(--muted-foreground))]">加载中...</p>
      ) : rules.length === 0 ? (
        <EmptyState
          title="暂无匹配的 IP 黑白名单规则"
          description="支持单 IP、CIDR 网段、IP 起止区间与 IPv4 通配符（如 192.168.1.*），支持批量粘贴录入与临时封禁有效期"
        />
      ) : (
        <DataTableShell
          fillHeight
          footer={
            <DataPagination
              page={pageNum}
              pageSize={pageSize}
              total={totalRules}
              totalPages={totalPages}
              onPageChange={setPageNum}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPageNum(1);
              }}
            />
          }
        >
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                <th className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectAllPage}
                    data-tooltip="全选/反选当前页"
                    className="accent-[hsl(var(--primary))]"
                  />
                </th>
                <th className="px-4 py-2.5 font-medium">类型</th>
                <th className="px-4 py-2.5 font-medium">IP / 网段表达式</th>
                <th className="px-4 py-2.5 font-medium">有效期</th>
                <th className="px-4 py-2.5 font-medium">命中统计</th>
                <th className="px-4 py-2.5 font-medium">状态</th>
                <th className="px-4 py-2.5 font-medium">备注</th>
                <th className="px-4 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[hsl(var(--border))]">
              {rules.map((r) => {
                const expired = isRuleExpired(r);
                const checked = selectedIds.includes(r.id);
                return (
                  <tr
                    key={r.id}
                    className={cn(
                      'hover:bg-[hsl(var(--muted)/0.35)]',
                      checked && 'bg-[hsl(var(--primary)/0.04)]',
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelectOne(r.id)}
                        className="accent-[hsl(var(--primary))]"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={r.rule_type === 'DENY' ? 'danger' : 'success'}>
                        {r.rule_type === 'DENY' ? '黑名单' : '白名单'}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code className="break-all font-mono text-[13px] font-semibold">
                          {r.ip_pattern}
                        </code>
                        <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">
                          {classifyIpPattern(r.ip_pattern)}
                        </Badge>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-[13px]">
                      {!r.expires_at ? (
                        <span className="text-[hsl(var(--muted-foreground))]">永久生效</span>
                      ) : expired ? (
                        <Badge tone="neutral">已过期</Badge>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-600">
                          <Clock className="h-3 w-3" />
                          至 {formatDateTime(r.expires_at)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[13px] tabular-nums">
                      <p>{r.hit_count} 次</p>
                      {r.last_hit_at ? (
                        <p className="text-[10px] text-[hsl(var(--muted-foreground))]">
                          最近: {formatDateTime(r.last_hit_at)}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={r.is_enabled && !expired ? 'success' : 'neutral'}>
                        {expired ? '已过期' : r.is_enabled ? '已启用' : '已停用'}
                      </Badge>
                    </td>
                    <td className="max-w-xs px-4 py-2.5 text-[13px] text-[hsl(var(--muted-foreground))]">
                      <span className="whitespace-pre-wrap break-all">{r.remark || '-'}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        {canUpdate ? (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              className={
                                r.is_enabled
                                  ? TOGGLE_ENABLED_ACTION_CLASS.DISABLE
                                  : TOGGLE_ENABLED_ACTION_CLASS.ENABLE
                              }
                              onClick={() => toggleEnabledMut.mutate(r)}
                            >
                              <Power className="h-3.5 w-3.5" />
                              {r.is_enabled ? '停用' : '启用'}
                            </Button>
                            <Button variant="soft" size="sm" onClick={() => handleOpenEdit(r)}>
                              <Pencil className="h-3.5 w-3.5" />
                              编辑
                            </Button>
                          </>
                        ) : null}
                        {canDelete ? (
                          <Button variant="ghost" size="icon" onClick={() => setDeleteTarget(r)}>
                            <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                          </Button>
                        ) : null}
                      </div>
                      {!canUpdate && !canDelete ? (
                        <span className="text-xs text-[hsl(var(--muted-foreground))]">只读</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </DataTableShell>
      )}

      {/* 新增 / 编辑 IP 规则标准三段式弹窗 */}
      <AppDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setEditingRule(null);
            setPatternError(undefined);
            setLockoutWarnMsg(null);
          }
        }}
        title={editingRule ? '编辑 IP 黑白名单规则' : '新增 IP 黑白名单规则'}
        description="支持单 IP、CIDR 网段、IP 起止区间、IPv4 通配符（192.168.1.*）；新增时支持多行批量粘贴并自动防自锁检测"
        size="MD"
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button type="button" onClick={handleSubmit} disabled={saveMut.isPending}>
              {saveMut.isPending ? '保存中...' : '保存规则'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* 规则类型切换 */}
          <div className="flex items-center gap-2 text-xs">
            <span className="shrink-0 font-medium">规则类型</span>
            <div className="inline-flex rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] p-0.5">
              <button
                type="button"
                onClick={() => setRuleType('DENY')}
                className={cn(
                  'flex items-center gap-1.5 rounded-[calc(var(--radius)-2px)] px-3 py-1 font-medium transition-colors',
                  ruleType === 'DENY'
                    ? 'bg-[hsl(var(--background))] text-[hsl(var(--destructive))] shadow-xs'
                    : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                )}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                黑名单（拒绝访问）
              </button>
              <button
                type="button"
                onClick={() => setRuleType('ALLOW')}
                className={cn(
                  'flex items-center gap-1.5 rounded-[calc(var(--radius)-2px)] px-3 py-1 font-medium transition-colors',
                  ruleType === 'ALLOW'
                    ? 'bg-[hsl(var(--background))] text-emerald-600 shadow-xs'
                    : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                )}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                白名单（允许访问）
              </button>
            </div>
          </div>

          {/* IP 输入区 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="ip-patterns-input" className="text-xs font-medium">
                {editingRule ? 'IP 匹配表达式' : 'IP / 网段表达式（支持换行或逗号批量粘贴）'}{' '}
                <span className="text-[hsl(var(--destructive))]">*</span>
              </label>
              {currentClientIp ? (
                <button
                  type="button"
                  onClick={() => {
                    setPatternError(undefined);
                    if (editingRule) {
                      setPatternsText(currentClientIp);
                    } else {
                      setPatternsText((prev) =>
                        prev.trim() ? `${prev.trim()}\n${currentClientIp}` : currentClientIp,
                      );
                    }
                  }}
                  className="text-[11px] font-medium text-[hsl(var(--primary))] hover:underline"
                >
                  + 填入当前出口 IP ({currentClientIp})
                </button>
              ) : null}
            </div>
            {editingRule ? (
              <Input
                id="ip-patterns-input"
                invalid={Boolean(patternError)}
                value={patternsText}
                onChange={(e) => {
                  setPatternsText(e.target.value);
                  if (patternError) setPatternError(undefined);
                }}
                className="font-mono text-xs"
                placeholder="例如 203.0.113.5 或 10.0.0.0/8"
              />
            ) : (
              <textarea
                id="ip-patterns-input"
                rows={4}
                value={patternsText}
                onChange={(e) => {
                  setPatternsText(e.target.value);
                  if (patternError) setPatternError(undefined);
                }}
                placeholder={
                  '每行一条或用逗号分隔，支持以下全部格式：\n203.0.113.5\n10.0.0.0/8\n192.168.1.10-192.168.1.50\n192.168.1.*'
                }
                className={cn(
                  'w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-[hsl(var(--primary))] focus:ring-2 focus:ring-[hsl(var(--primary)/0.15)]',
                  patternError && FIELD_ERROR_CLASS,
                )}
              />
            )}
            {patternError ? (
              <p className="text-xs text-[hsl(var(--destructive))]">{patternError}</p>
            ) : (
              <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                支持单 IPv4/IPv6、CIDR 网段（`10.0.0.0/8`）、起止区间（`192.168.1.10-192.168.1.50`）与 IPv4 通配符（`192.168.1.*`）
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <FormFieldRow id="ip-ttl" label="有效期（支持应急临时封禁）">
              <AppSelect
                value={ttlOption}
                onValueChange={setTtlOption}
                options={editingRule ? TTL_EDIT_OPTIONS : TTL_CREATE_OPTIONS}
              />
            </FormFieldRow>
            <FormFieldRow id="ip-remark-v2" label="备注说明">
              <Input
                id="ip-remark-v2"
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="例如：暴力破解应急封禁 / 总部办公网"
              />
            </FormFieldRow>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
              className="accent-[hsl(var(--primary))]"
            />
            立即启用该规则
          </label>
        </div>
      </AppDialog>

      {/* 防自锁二次确认弹窗 */}
      <AppDialog
        open={Boolean(lockoutWarnMsg)}
        onOpenChange={(open) => !open && setLockoutWarnMsg(null)}
        title="高危警告：防自锁拦截"
        size="SM"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setLockoutWarnMsg(null)}>
              返回修改
            </Button>
            <Button
              variant="destructive"
              disabled={saveMut.isPending}
              onClick={() => saveMut.mutate(true)}
            >
              我已确认风险，仍要保存
            </Button>
          </div>
        }
      >
        <div className="flex items-start gap-2.5 text-xs">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <p className="leading-relaxed text-[hsl(var(--foreground))]">{lockoutWarnMsg}</p>
        </div>
      </AppDialog>

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除 IP 规则"
        targetName={deleteTarget?.ip_pattern ?? ''}
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />

      <ConfirmDeleteDialog
        open={batchDeleteOpen}
        onOpenChange={setBatchDeleteOpen}
        title="批量删除 IP 规则"
        targetName={`已选中的 ${selectedIds.length} 条 IP 规则`}
        impactSummary="删除后将立即生效，不再参与网关层来源 IP 放行或拦截。"
        loading={batchDeleteMut.isPending}
        onConfirm={() => batchDeleteMut.mutate(selectedIds)}
      />
    </div>
  );
}

