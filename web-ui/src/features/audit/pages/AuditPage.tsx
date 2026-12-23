import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Play, Search } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { apiDownloadBlob, apiRequest, buildQueryString, type PageResponse } from '@/api/client';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { Input } from '@/shared/components/Input';
import { PageHeader } from '@/shared/components/PageHeader';
import { TableSearchBar } from '@/shared/components/TableSearchBar';
import { PAGINATION } from '@/shared/constants/defaults';
import {
  CHANGE_ACTION_LABELS,
  CMD_ACTION_LABELS,
  LOGIN_EVENT_LABELS,
  RESOURCE_TYPE_LABELS,
  SESSION_CLOSE_REASON_LABELS,
  TRANSFER_DIR_LABELS,
  translateLoginDetail,
} from '@/shared/constants/labels';
import { usePersistedPageSize } from '@/shared/hooks/usePagination';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';
import { formatBytes, formatDateTime, formatDuration } from '@/shared/utils/format';
import { buildReplayUrl, openSessionWindow } from '@/shared/utils/sessionWindow';

type AuditTab = 'sessions' | 'commands' | 'files' | 'logins' | 'changes' | 'search';

interface SessionLogItem {
  id: string;
  session_code: string;
  username: string;
  client_ip: string;
  protocol: string;
  asset_name: string;
  account_name: string;
  started_at: string;
  ended_at: string | null;
  close_reason: string | null;
  recording_path: string | null;
}

interface CommandLogItem {
  id: string;
  session_id: string;
  username: string;
  asset_name: string;
  account_name: string;
  command_text: string;
  cmd_action: string;
  offset_ms: number;
  created_at: string;
}

interface FileTransferLogItem {
  id: string;
  username: string;
  asset_name: string;
  account_name: string;
  transfer_dir: string;
  file_path: string;
  file_size: number;
  sha256_hex: string | null;
  allowed: boolean;
  created_at: string;
}

interface LoginLogItem {
  id: string;
  username: string;
  client_ip: string;
  event_type: string;
  detail: string | null;
  created_at: string;
}

interface ChangeLogItem {
  id: string;
  operator_name: string;
  op_action: string;
  resource_type: string;
  resource_id: string | null;
  created_at: string;
}

interface CommandLogPageResponse extends PageResponse<CommandLogItem> {
  all_total: number;
  risk_total: number;
}

interface RecordingSearchHit {
  session_id: string;
  session_code: string;
  protocol: string;
  username: string;
  asset_name: string;
  offset_ms: number;
  snippet: string;
  started_at: string;
}

const AUDIT_SECTION_META: Record<AuditTab, { title: string; description: string }> = {
  sessions: {
    title: '会话与录像',
    description: '查看历史运维会话记录，支持在线回放 SSH（asciinema）与 RDP / VNC / Telnet 录像',
  },
  commands: {
    title: '终端命令审计',
    description: '审计用户在 SSH 终端中执行的命令及高危拦截记录，支持一键跳点回放',
  },
  files: {
    title: '文件传输审计',
    description: '记录 SFTP 上传/下载/删除操作轨迹与文件 SHA-256 校验值',
  },
  logins: {
    title: '登录审计',
    description: '追踪全部账号的登录成功、密码错误、MFA 校验失败与退出事件',
  },
  changes: {
    title: '配置变更审计',
    description: '追踪资产、凭据、用户、角色、授权策略与系统设置的新增/修改/删除记录',
  },
  search: {
    title: '录像全文检索',
    description: '基于 PostgreSQL pg_trgm 对全部终端输出录像进行任意关键字模糊检索并直达跳点',
  },
};

const SESSION_PROTOCOL_OPTIONS = [
  { value: 'ALL', label: '全部协议' },
  { value: 'SSH', label: 'SSH' },
  { value: 'SFTP', label: 'SFTP' },
  { value: 'RDP', label: 'RDP' },
  { value: 'VNC', label: 'VNC' },
  { value: 'TELNET', label: 'Telnet' },
];

export function AuditPage() {
  const [searchParams] = useSearchParams();
  const urlTab = searchParams.get('tab');
  const tab: AuditTab =
    urlTab === 'commands' ||
      urlTab === 'files' ||
      urlTab === 'logins' ||
      urlTab === 'changes' ||
      urlTab === 'search'
      ? urlTab
      : 'sessions';
  const [searchText, setSearchText] = React.useState('');
  const [submittedSearch, setSubmittedSearch] = React.useState('');
  const [sessionProtocol, setSessionProtocol] = React.useState<string>('ALL');
  const [cmdRiskFilter, setCmdRiskFilter] = React.useState<'all' | 'risk'>('all');
  const [tableSearch, setTableSearch] = React.useState('');
  const [submittedTableSearch, setSubmittedTableSearch] = React.useState('');
  const [page, setPage] = React.useState<number>(PAGINATION.DEFAULT_PAGE);
  const [pageSize, setPageSize] = usePersistedPageSize();

  const trimmedSearch = submittedTableSearch.trim();

  React.useEffect(() => {
    setTableSearch('');
    setSubmittedTableSearch('');
    setSessionProtocol('ALL');
    setPage(PAGINATION.DEFAULT_PAGE);
  }, [tab]);

  const handleSubmitTableSearch = (nextVal: string) => {
    setSubmittedTableSearch(nextVal.trim());
    setPage(PAGINATION.DEFAULT_PAGE);
  };

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    setPage(PAGINATION.DEFAULT_PAGE);
  };

  const { data: sessionsRes } = useQuery({
    queryKey: ['audit', 'sessions', trimmedSearch, sessionProtocol, page, pageSize],
    enabled: tab === 'sessions',
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiRequest<PageResponse<SessionLogItem>>(
        `/audit/sessions${buildQueryString({
          q: trimmedSearch,
          protocol: sessionProtocol === 'ALL' ? undefined : sessionProtocol,
          page,
          page_size: pageSize,
        })}`,
      ),
  });
  const { data: commandsRes } = useQuery({
    queryKey: ['audit', 'commands', trimmedSearch, cmdRiskFilter, page, pageSize],
    enabled: tab === 'commands',
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiRequest<CommandLogPageResponse>(
        `/audit/commands${buildQueryString({
          q: trimmedSearch,
          risk_only: cmdRiskFilter === 'risk' ? true : undefined,
          page,
          page_size: pageSize,
        })}`,
      ),
  });
  const { data: filesRes } = useQuery({
    queryKey: ['audit', 'files', trimmedSearch, page, pageSize],
    enabled: tab === 'files',
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiRequest<PageResponse<FileTransferLogItem>>(
        `/audit/file-transfers${buildQueryString({ q: trimmedSearch, page, page_size: pageSize })}`,
      ),
  });
  const { data: loginsRes } = useQuery({
    queryKey: ['audit', 'logins', trimmedSearch, page, pageSize],
    enabled: tab === 'logins',
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiRequest<PageResponse<LoginLogItem>>(
        `/audit/logins${buildQueryString({ q: trimmedSearch, page, page_size: pageSize })}`,
      ),
  });
  const { data: changesRes } = useQuery({
    queryKey: ['audit', 'changes', trimmedSearch, page, pageSize],
    enabled: tab === 'changes',
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiRequest<PageResponse<ChangeLogItem>>(
        `/audit/changes${buildQueryString({ q: trimmedSearch, page, page_size: pageSize })}`,
      ),
  });
  const { data: hits = [] } = useQuery({
    queryKey: ['audit', 'search', submittedSearch],
    enabled: tab === 'search' && submittedSearch.length > 0,
    queryFn: () =>
      apiRequest<RecordingSearchHit[]>(
        `/audit/recordings/search?q=${encodeURIComponent(submittedSearch)}`,
      ),
  });

  const sessions = sessionsRes?.items ?? [];
  const sessionsTotal = sessionsRes?.total ?? 0;
  const commands = commandsRes?.items ?? [];
  const commandsTotal = commandsRes?.total ?? 0;
  const allCmdCount = commandsRes?.all_total ?? 0;
  const riskCmdCount = commandsRes?.risk_total ?? 0;
  const files = filesRes?.items ?? [];
  const filesTotal = filesRes?.total ?? 0;
  const logins = loginsRes?.items ?? [];
  const loginsTotal = loginsRes?.total ?? 0;
  const changes = changesRes?.items ?? [];
  const changesTotal = changesRes?.total ?? 0;

  const sectionMeta = AUDIT_SECTION_META[tab];
  const [exportingCsv, setExportingCsv] = React.useState(false);

  const handleExportCsv = async () => {
    const kindMap: Partial<Record<AuditTab, string>> = {
      sessions: 'sessions',
      commands: 'commands',
      files: 'transfers',
      logins: 'logins',
      changes: 'changes',
    };
    const kind = kindMap[tab];
    if (!kind) return;
    setExportingCsv(true);
    try {
      const blob = await apiDownloadBlob(
        `/audit/export/${kind}${buildQueryString({
          q: trimmedSearch,
          protocol:
            kind === 'sessions' && sessionProtocol !== 'ALL' ? sessionProtocol : undefined,
          risk_only: kind === 'commands' && cmdRiskFilter === 'risk' ? 'true' : undefined,
        })}`,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hopfort-${kind}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('审计报表已导出为 CSV');
    } catch (err) {
      toast.error(formatApiError(err, '导出审计 CSV 失败'));
    } finally {
      setExportingCsv(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader
        title={sectionMeta.title}
        description={sectionMeta.description}
        actions={
          tab !== 'search' ? (
            <Button
              variant="outline"
              size="sm"
              disabled={exportingCsv}
              onClick={() => void handleExportCsv()}
              data-tooltip="按当前搜索筛选条件一键导出 CSV 审计报表（最多 10,000 条）"
            >
              <Download className="h-3.5 w-3.5" />
              {exportingCsv ? '导出中...' : '导出 CSV'}
            </Button>
          ) : null
        }
      />

      {tab === 'sessions' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <TableSearchBar
            value={tableSearch}
            onChange={setTableSearch}
            onSearch={handleSubmitTableSearch}
            placeholder="搜索会话短码、用户、来源 IP、资产或账号..."
            extra={
              <AppSelect
                value={sessionProtocol}
                onValueChange={(next) => {
                  setSessionProtocol(next);
                  setPage(PAGINATION.DEFAULT_PAGE);
                }}
                options={SESSION_PROTOCOL_OPTIONS}
                className="w-[140px]"
              />
            }
          />
          {sessions.length === 0 ? (
            <EmptyState
              title={
                trimmedSearch || sessionProtocol !== 'ALL'
                  ? '未找到匹配的会话记录'
                  : '暂无历史会话记录'
              }
            />
          ) : (
            <DataTableShell
            fillHeight
            footer={
              <DataPagination
                page={page}
                pageSize={pageSize}
                total={sessionsTotal}
                totalPages={Math.max(1, Math.ceil(sessionsTotal / pageSize))}
                onPageChange={setPage}
                onPageSizeChange={handlePageSizeChange}
              />
            }
          >
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="px-4 py-2.5 font-medium">会话短码</th>
                  <th className="px-4 py-2.5 font-medium">用户 / 来源 IP</th>
                  <th className="px-4 py-2.5 font-medium">资产 / 账号</th>
                  <th className="px-4 py-2.5 font-medium">协议</th>
                  <th className="px-4 py-2.5 font-medium">开始时间</th>
                  <th className="px-4 py-2.5 font-medium">会话时长</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5 text-right font-medium">录像</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {sessions.map((s) => {
                  const statusMeta = s.close_reason
                    ? (SESSION_CLOSE_REASON_LABELS[s.close_reason] ?? {
                        label: s.close_reason,
                        tone: 'neutral' as const,
                      })
                    : { label: '进行中', tone: 'success' as const };
                  return (
                    <tr key={s.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                      <td className="px-4 py-2.5 font-mono text-[13px]">{s.session_code}</td>
                      <td className="px-4 py-2.5">
                        <span className="font-semibold">{s.username}</span>
                        <span className="ml-1.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                          {s.client_ip}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-semibold">{s.asset_name}</span>
                        <span className="ml-1.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                          ({s.account_name})
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge tone="primary">{s.protocol}</Badge>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                        {formatDateTime(s.started_at)}
                      </td>
                      <td className="px-4 py-2.5 text-[13px] tabular-nums text-[hsl(var(--muted-foreground))]">
                        {formatDuration(s.started_at, s.ended_at)}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {s.recording_path ? (
                          <Button
                            variant="soft"
                            onClick={() =>
                              openSessionWindow(
                                buildReplayUrl({
                                  sessionId: s.id,
                                  sessionCode: s.session_code,
                                  protocol: s.protocol === 'SSH' ? 'SSH' : 'RDP',
                                  username: s.username,
                                  assetName: s.asset_name,
                                  accountName: s.account_name,
                                  startedAt: s.started_at,
                                  endedAt: s.ended_at,
                                }),
                              )
                            }
                          >
                            <Play className="h-3.5 w-3.5" />
                            回放
                          </Button>
                        ) : (
                          <span className="text-xs text-[hsl(var(--muted-foreground))]">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </DataTableShell>
          )}
        </div>
      ) : tab === 'commands' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <TableSearchBar
            value={tableSearch}
            onChange={setTableSearch}
            onSearch={handleSubmitTableSearch}
            placeholder="搜索用户、资产、账号或命令内容..."
            extra={
              <div className="inline-flex w-fit shrink-0 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setCmdRiskFilter('all');
                    setPage(PAGINATION.DEFAULT_PAGE);
                  }}
                  className={
                    cmdRiskFilter === 'all'
                      ? 'rounded bg-[hsl(var(--background))] px-2.5 py-1 font-medium text-[hsl(var(--foreground))] shadow-xs'
                      : 'rounded px-2.5 py-1 text-[hsl(var(--muted-foreground))]'
                  }
                >
                  全部命令 ({allCmdCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCmdRiskFilter('risk');
                    setPage(PAGINATION.DEFAULT_PAGE);
                  }}
                  className={
                    cmdRiskFilter === 'risk'
                      ? 'rounded bg-[hsl(var(--background))] px-2.5 py-1 font-medium text-[hsl(var(--destructive))] shadow-xs'
                      : 'rounded px-2.5 py-1 text-[hsl(var(--muted-foreground))]'
                  }
                >
                  高危告警与拦截 ({riskCmdCount})
                </button>
              </div>
            }
          />
          {commands.length === 0 ? (
            <EmptyState
              title={
                trimmedSearch
                  ? '未找到匹配的命令审计记录'
                  : cmdRiskFilter === 'risk'
                    ? '暂无高危命令告警或拦截记录'
                    : '暂无命令审计记录'
              }
            />
          ) : (
            <DataTableShell
              fillHeight
              footer={
                <DataPagination
                  page={page}
                  pageSize={pageSize}
                  total={commandsTotal}
                  totalPages={Math.max(1, Math.ceil(commandsTotal / pageSize))}
                  onPageChange={setPage}
                  onPageSizeChange={handlePageSizeChange}
                />
              }
            >
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                    <th className="px-4 py-2.5 font-medium">执行时间</th>
                    <th className="px-4 py-2.5 font-medium">用户</th>
                    <th className="px-4 py-2.5 font-medium">资产 / 账号</th>
                    <th className="px-4 py-2.5 font-medium">命令内容</th>
                    <th className="px-4 py-2.5 font-medium">处置动作</th>
                    <th className="px-4 py-2.5 font-medium">录像偏移</th>
                    <th className="px-4 py-2.5 text-right font-medium">录像定位</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[hsl(var(--border))]">
                  {commands.map((c) => {
                    const meta = CMD_ACTION_LABELS[c.cmd_action] ?? {
                      label: c.cmd_action,
                      tone: 'neutral' as const,
                    };
                    return (
                      <tr key={c.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                        <td className="px-4 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                          {formatDateTime(c.created_at)}
                        </td>
                        <td className="px-4 py-2.5 font-semibold">{c.username}</td>
                        <td className="px-4 py-2.5 text-[13px]">
                          <span>{c.asset_name}</span>
                          <span className="ml-1 font-mono text-[hsl(var(--muted-foreground))]">
                            ({c.account_name})
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[13px]">{c.command_text}</td>
                        <td className="px-4 py-2.5">
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                          {Math.round(c.offset_ms / 1000)} 秒
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <Button
                            variant="soft"
                            onClick={() =>
                              openSessionWindow(
                                buildReplayUrl({
                                  sessionId: c.session_id,
                                  protocol: 'SSH',
                                  username: c.username,
                                  assetName: c.asset_name,
                                  accountName: c.account_name,
                                  startedAt: c.created_at,
                                  seekMs: c.offset_ms,
                                }),
                              )
                            }
                          >
                            跳点回放
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DataTableShell>
          )}
        </div>
      ) : tab === 'files' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <TableSearchBar
            value={tableSearch}
            onChange={setTableSearch}
            onSearch={handleSubmitTableSearch}
            placeholder="搜索用户、资产、文件路径或 SHA-256..."
          />
          {files.length === 0 ? (
            <EmptyState title={trimmedSearch ? '未找到匹配的文件传输记录' : '暂无文件传输记录'} />
          ) : (
            <DataTableShell
            fillHeight
            footer={
              <DataPagination
                page={page}
                pageSize={pageSize}
                total={filesTotal}
                totalPages={Math.max(1, Math.ceil(filesTotal / pageSize))}
                onPageChange={setPage}
                onPageSizeChange={handlePageSizeChange}
              />
            }
          >
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="px-4 py-2.5 font-medium">操作时间</th>
                  <th className="px-4 py-2.5 font-medium">用户</th>
                  <th className="px-4 py-2.5 font-medium">资产 / 账号</th>
                  <th className="px-4 py-2.5 font-medium">操作方向</th>
                  <th className="px-4 py-2.5 font-medium">文件路径</th>
                  <th className="px-4 py-2.5 font-medium">文件大小</th>
                  <th className="px-4 py-2.5 font-medium">SHA-256</th>
                  <th className="px-4 py-2.5 font-medium">结果</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {files.map((f) => (
                  <tr key={f.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                    <td className="px-4 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                      {formatDateTime(f.created_at)}
                    </td>
                    <td className="px-4 py-2.5 font-semibold">{f.username}</td>
                    <td className="px-4 py-2.5 text-[13px]">
                      <span>{f.asset_name}</span>
                      <span className="ml-1 font-mono text-[hsl(var(--muted-foreground))]">
                        ({f.account_name})
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={f.transfer_dir === 'DELETE' ? 'warning' : 'neutral'}>
                        {TRANSFER_DIR_LABELS[f.transfer_dir] ?? f.transfer_dir}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[13px]">{f.file_path}</td>
                    <td className="px-4 py-2.5 font-mono text-[13px] tabular-nums text-[hsl(var(--muted-foreground))]">
                      {f.transfer_dir === 'DELETE' || f.transfer_dir === 'RENAME'
                        ? '-'
                        : formatBytes(f.file_size)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                      {f.sha256_hex ? f.sha256_hex.slice(0, 12) : '-'}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={f.allowed ? 'success' : 'danger'}>
                        {f.allowed ? '放行' : '拦截'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTableShell>
          )}
        </div>
      ) : tab === 'logins' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <TableSearchBar
            value={tableSearch}
            onChange={setTableSearch}
            onSearch={handleSubmitTableSearch}
            placeholder="搜索用户名、来源 IP、事件类型或详情..."
          />
          {logins.length === 0 ? (
            <EmptyState title={trimmedSearch ? '未找到匹配的登录审计记录' : '暂无登录审计记录'} />
          ) : (
            <DataTableShell
            fillHeight
            footer={
              <DataPagination
                page={page}
                pageSize={pageSize}
                total={loginsTotal}
                totalPages={Math.max(1, Math.ceil(loginsTotal / pageSize))}
                onPageChange={setPage}
                onPageSizeChange={handlePageSizeChange}
              />
            }
          >
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="px-4 py-2.5 font-medium">时间</th>
                  <th className="px-4 py-2.5 font-medium">用户名</th>
                  <th className="px-4 py-2.5 font-medium">来源 IP</th>
                  <th className="px-4 py-2.5 font-medium">事件</th>
                  <th className="px-4 py-2.5 font-medium">详情说明</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {logins.map((l) => {
                  const meta = LOGIN_EVENT_LABELS[l.event_type] ?? {
                    label: l.event_type,
                    tone: 'neutral' as const,
                  };
                  return (
                    <tr key={l.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                      <td className="px-4 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                        {formatDateTime(l.created_at)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[13px] font-semibold">{l.username}</td>
                      <td className="px-4 py-2.5 font-mono text-[13px]">{l.client_ip}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-[13px] text-[hsl(var(--muted-foreground))]">
                        {translateLoginDetail(l.detail)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </DataTableShell>
          )}
        </div>
      ) : tab === 'changes' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <TableSearchBar
            value={tableSearch}
            onChange={setTableSearch}
            onSearch={handleSubmitTableSearch}
            placeholder="搜索操作人、变更动作、资源类型或资源 ID..."
          />
          {changes.length === 0 ? (
            <EmptyState title={trimmedSearch ? '未找到匹配的配置变更记录' : '暂无配置变更记录'} />
          ) : (
            <DataTableShell
            fillHeight
            footer={
              <DataPagination
                page={page}
                pageSize={pageSize}
                total={changesTotal}
                totalPages={Math.max(1, Math.ceil(changesTotal / pageSize))}
                onPageChange={setPage}
                onPageSizeChange={handlePageSizeChange}
              />
            }
          >
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="px-4 py-2.5 font-medium">变更时间</th>
                  <th className="px-4 py-2.5 font-medium">操作人</th>
                  <th className="px-4 py-2.5 font-medium">变更动作</th>
                  <th className="px-4 py-2.5 font-medium">资源类型</th>
                  <th className="px-4 py-2.5 font-medium">资源 ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {changes.map((c) => (
                  <tr key={c.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                    <td className="px-4 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                      {formatDateTime(c.created_at)}
                    </td>
                    <td className="px-4 py-2.5 font-semibold">{c.operator_name}</td>
                    <td className="px-4 py-2.5 text-[13px]">
                      {CHANGE_ACTION_LABELS[c.op_action] ?? c.op_action}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone="neutral">
                        {RESOURCE_TYPE_LABELS[c.resource_type] ?? c.resource_type}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                      {c.resource_id ?? '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTableShell>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex max-w-lg gap-2">
            <Input
              id="audit-recording-search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && setSubmittedSearch(searchText.trim())}
              placeholder="输入任意终端输出关键字（如 OutOfMemoryError / rm -rf）..."
            />
            <Button size="lg" onClick={() => setSubmittedSearch(searchText.trim())}>
              <Search className="h-4 w-4" />
              检索
            </Button>
          </div>
          {hits.length === 0 ? (
            <EmptyState title="暂无匹配结果" description="支持基于 pg_trgm 的任意中英文子串模糊检索" />
          ) : (
            <ul className="divide-y divide-[hsl(var(--border))] text-sm">
              {hits.map((h, i) => (
                <li
                  key={`${h.session_id}-${h.offset_ms}-${i}`}
                  className="flex items-start justify-between gap-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {h.session_code} · {h.username} @ {h.asset_name}（偏移{' '}
                      {Math.round(h.offset_ms / 1000)}s）
                    </p>
                    <pre className="mt-1 truncate font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                      {h.snippet}
                    </pre>
                  </div>
                  <Button
                    variant="soft"
                    onClick={() =>
                      openSessionWindow(
                        buildReplayUrl({
                          sessionId: h.session_id,
                          protocol: h.protocol === 'SSH' ? 'SSH' : 'RDP',
                          username: h.username,
                          assetName: h.asset_name,
                          startedAt: h.started_at,
                          seekMs: h.offset_ms,
                        }),
                      )
                    }
                  >
                    <Play className="h-3.5 w-3.5" />
                    跳点回放
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
