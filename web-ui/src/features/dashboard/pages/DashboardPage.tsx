import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowUpRight,
  Eye,
  Flame,
  Play,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  Users,
} from 'lucide-react';
import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { apiRequest } from '@/api/client';
import {
  OpsActivityTrendChart,
  ProtocolChannelCard,
  type DailyTrendPoint,
  type NamedCount,
} from '@/features/dashboard/components/DashboardCharts';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { PageHeader } from '@/shared/components/PageHeader';
import { CMD_ACTION_LABELS, LOGIN_EVENT_LABELS } from '@/shared/constants/labels';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasAnyPerm, useHasPerm } from '@/shared/hooks/usePermission';
import { cn } from '@/shared/utils/cn';
import { formatDateTime } from '@/shared/utils/format';
import { buildReplayUrl } from '@/shared/utils/sessionWindow';

interface DashboardOverviewResp {
  days: number;
  generated_at: string;
  kpi: {
    total_assets: number;
    online_assets: number;
    linux_assets: number;
    windows_assets: number;
    active_sessions: number;
    active_protocol_counts: Record<string, number>;
    today_sessions: number;
    yesterday_sessions: number;
    today_logins: number;
    yesterday_logins: number;
    period_sessions: number;
    today_cmd_blocks: number;
    today_login_fails: number;
    active_users: number;
    mfa_bound_users: number;
  };
  daily_trend: DailyTrendPoint[];
  protocol_distribution: NamedCount[];
  channel_distribution: NamedCount[];
  top_assets: Array<{
    asset_id: string;
    asset_name: string;
    asset_address: string;
    os_type: string;
    session_count: number;
  }>;
  top_users: Array<{
    user_id: string;
    username: string;
    display_name: string;
    session_count: number;
    command_count: number;
  }>;
  recent_security_events: Array<{
    id: string;
    kind: 'CMD_BLOCK' | 'CMD_ALERT' | 'LOGIN_FAIL' | string;
    action: string;
    username: string;
    target: string;
    detail: string;
    created_at: string;
  }>;
  recent_sessions: Array<{
    id: string;
    session_code: string;
    username: string;
    asset_name: string;
    protocol: string;
    entry_channel: string;
    started_at: string;
    ended_at: string | null;
    is_active: boolean;
    has_recording: boolean;
  }>;
}

const DAY_OPTIONS = [
  { label: '近 7 天', value: 7 },
  { label: '近 14 天', value: 14 },
  { label: '近 30 天', value: 30 },
] as const;

function formatDelta(today: number, yesterday: number): string {
  const diff = today - yesterday;
  if (diff === 0) return '与昨日持平';
  return diff > 0 ? `较昨日 +${diff}` : `较昨日 ${diff}`;
}

function formatDurationShort(startIso: string, endIso: string | null): string {
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return '-';
  const secs = Math.floor((end - start) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ${secs % 60}s`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export function DashboardPage() {
  const navigate = useNavigate();
  const [days, setDays] = React.useState<number>(7);

  const canReadAssets = useHasPerm(PERMISSIONS.ASSET_HOST_READ);
  const canReadLiveSessions = useHasAnyPerm([
    PERMISSIONS.SESSION_LIVE_READ,
    PERMISSIONS.SESSION_LIVE_WATCH,
    PERMISSIONS.SESSION_LIVE_KILL,
  ]);
  const canWatchSession = useHasPerm(PERMISSIONS.SESSION_LIVE_WATCH);
  const canReadAudit = useHasPerm(PERMISSIONS.AUDIT_LOG_READ);
  const canReplay = useHasPerm(PERMISSIONS.AUDIT_RECORDING_REPLAY);
  const canReadAuditSessions = canReadAudit || canReplay;

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['dashboard', 'overview', days],
    queryFn: () => apiRequest<DashboardOverviewResp>(`/dashboard/overview?days=${days}`),
    refetchInterval: 30_000,
  });

  const kpi = data?.kpi;
  const onlinePct =
    kpi && kpi.total_assets > 0 ? Math.round((kpi.online_assets / kpi.total_assets) * 100) : 0;
  const mfaPct =
    kpi && kpi.active_users > 0 ? Math.round((kpi.mfa_bound_users / kpi.active_users) * 100) : 0;
  const totalTodaySec = (kpi?.today_cmd_blocks ?? 0) + (kpi?.today_login_fails ?? 0);
  const activeProtoSummary = Object.entries(kpi?.active_protocol_counts ?? {})
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');

  const maxAssetCount = data?.top_assets[0]?.session_count || 1;
  const maxUserCount = data?.top_users[0]?.session_count || 1;

  return (
    <div className="flex h-full min-h-0 flex-col gap-5 overflow-y-auto pr-1">
      <PageHeader
        title="运营概览"
        description="团队运维活跃趋势、协议分布、热门资产排行、安全合规与实时会话动态"
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex h-8 items-center rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-0.5">
              {DAY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDays(opt.value)}
                  className={cn(
                    'h-full rounded-[calc(var(--radius)-2px)] px-2.5 text-xs font-medium transition-colors',
                    days === opt.value
                      ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                      : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
              刷新
            </Button>
          </div>
        }
      />

      {isLoading || !data || !kpi ? (
        <p className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">
          正在加载运营概览数据...
        </p>
      ) : (
        <div className="space-y-5 pb-6">
          {/* 1. 顶部 4 张业务 KPI 卡片（仅当具备目标页面权限时启用点击下钻） */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <button
              type="button"
              disabled={!canReadAssets}
              onClick={() => canReadAssets && navigate('/assets')}
              className={cn(
                'group rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 text-left transition-colors',
                canReadAssets
                  ? 'cursor-pointer hover:border-[hsl(var(--primary)/0.5)]'
                  : 'cursor-default',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                  托管资产总数
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <Server className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span className="font-mono text-2xl font-bold tabular-nums">
                  {kpi.total_assets}
                </span>
                <Badge tone={onlinePct >= 80 ? 'success' : 'neutral'}>在线 {onlinePct}%</Badge>
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-[hsl(var(--muted-foreground))]">
                <span>
                  Linux {kpi.linux_assets} · Windows {kpi.windows_assets}
                </span>
                {canReadAssets ? (
                  <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                ) : null}
              </div>
            </button>

            <button
              type="button"
              disabled={!canReadLiveSessions}
              onClick={() => canReadLiveSessions && navigate('/sessions')}
              className={cn(
                'group rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 text-left transition-colors',
                canReadLiveSessions
                  ? 'cursor-pointer hover:border-[hsl(var(--primary)/0.5)]'
                  : 'cursor-default',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                  当前活跃会话
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <Radio className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2.5">
                <span className="font-mono text-2xl font-bold tabular-nums">
                  {kpi.active_sessions}
                </span>
                {kpi.active_sessions > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    实时在线
                  </span>
                ) : (
                  <span className="text-xs text-[hsl(var(--muted-foreground))]">当前空闲</span>
                )}
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-[hsl(var(--muted-foreground))]">
                <span className="truncate">{activeProtoSummary || '暂无实时连接'}</span>
                {canReadLiveSessions ? (
                  <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                ) : null}
              </div>
            </button>

            <button
              type="button"
              disabled={!canReadAuditSessions}
              onClick={() => canReadAuditSessions && navigate('/audit?tab=sessions')}
              className={cn(
                'group rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 text-left transition-colors',
                canReadAuditSessions
                  ? 'cursor-pointer hover:border-[hsl(var(--primary)/0.5)]'
                  : 'cursor-default',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                  今日登录 / 会话
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                  <Activity className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span className="font-mono text-2xl font-bold tabular-nums">
                  {kpi.today_logins}
                </span>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">
                  次登录 · {kpi.today_sessions} 路会话
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-[hsl(var(--muted-foreground))]">
                <span>
                  {formatDelta(kpi.today_logins, kpi.yesterday_logins)} · 近 {days} 日共{' '}
                  {kpi.period_sessions} 会话
                </span>
                {canReadAuditSessions ? (
                  <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                ) : null}
              </div>
            </button>

            <button
              type="button"
              disabled={!canReadAudit}
              onClick={() => canReadAudit && navigate('/audit?tab=commands')}
              className={cn(
                'group rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 text-left transition-colors',
                canReadAudit
                  ? 'cursor-pointer hover:border-[hsl(var(--primary)/0.5)]'
                  : 'cursor-default',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                  今日安全拦截与合规
                </span>
                <div
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-lg',
                    totalTodaySec > 0
                      ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                  )}
                >
                  <ShieldAlert className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span
                  className={cn(
                    'font-mono text-2xl font-bold tabular-nums',
                    totalTodaySec > 0 && 'text-rose-600 dark:text-rose-400',
                  )}
                >
                  {totalTodaySec}
                </span>
                <Badge tone={mfaPct >= 80 ? 'success' : mfaPct >= 40 ? 'warning' : 'neutral'}>
                  MFA {mfaPct}%
                </Badge>
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-[hsl(var(--muted-foreground))]">
                <span>
                  命令阻断 {kpi.today_cmd_blocks} · 登录失败 {kpi.today_login_fails}
                </span>
                {canReadAudit ? (
                  <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                ) : null}
              </div>
            </button>
          </div>

          {/* 2. 核心图表区：8:4 运维活跃趋势 + 协议与渠道分布 */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="xl:col-span-8">
              <OpsActivityTrendChart data={data.daily_trend} days={days} />
            </div>
            <div className="xl:col-span-4">
              <ProtocolChannelCard
                protocols={data.protocol_distribution}
                channels={data.channel_distribution}
                days={days}
              />
            </div>
          </div>

          {/* 3. Top 5 排行榜：热门访问资产 + 活跃运维人员 */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Flame className="h-4 w-4 text-amber-500" />
                  热门访问主机 Top 5
                </div>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">近 {days} 天</span>
              </div>

              {data.top_assets.length === 0 ? (
                <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                  所选周期内暂无主机访问记录
                </p>
              ) : (
                <div className="space-y-3">
                  {data.top_assets.map((item, idx) => (
                    <div key={item.asset_id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              'flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-semibold',
                              idx === 0
                                ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                                : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
                            )}
                          >
                            {idx + 1}
                          </span>
                          <span className="truncate font-medium">{item.asset_name}</span>
                          <span className="hidden truncate font-mono text-[11px] text-[hsl(var(--muted-foreground))] sm:inline">
                            {item.asset_address}
                          </span>
                          <Badge tone={item.os_type === 'LINUX' ? 'primary' : 'neutral'}>
                            {item.os_type === 'LINUX' ? 'Linux' : 'Windows'}
                          </Badge>
                        </div>
                        <span className="shrink-0 font-mono font-semibold tabular-nums">
                          {item.session_count} 次
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
                        <div
                          className="h-full rounded-full bg-blue-500/80 transition-all duration-300"
                          style={{ width: `${Math.max(6, (item.session_count / maxAssetCount) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Users className="h-4 w-4 text-emerald-500" />
                  活跃运维人员 Top 5
                </div>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">近 {days} 天</span>
              </div>

              {data.top_users.length === 0 ? (
                <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                  所选周期内暂无运维活动记录
                </p>
              ) : (
                <div className="space-y-3">
                  {data.top_users.map((u, idx) => (
                    <div key={u.user_id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                              idx === 0
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
                            )}
                          >
                            {(u.display_name || u.username).slice(0, 1).toUpperCase()}
                          </span>
                          <span className="truncate font-medium">{u.display_name}</span>
                          <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                            @{u.username}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[hsl(var(--muted-foreground))]">
                          <strong className="text-[hsl(var(--foreground))]">{u.session_count}</strong>{' '}
                          会话 · {u.command_count} 命令
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
                        <div
                          className="h-full rounded-full bg-emerald-500/80 transition-all duration-300"
                          style={{ width: `${Math.max(6, (u.session_count / maxUserCount) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* 4. 最近安全事件 + 最新运维会话（带直达监看/回放） */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">最近安全事件</h2>
                {canReadAudit ? (
                  <Link
                    to="/audit?tab=commands"
                    className="text-xs text-[hsl(var(--primary))] hover:underline"
                  >
                    查看审计日志 →
                  </Link>
                ) : null}
              </div>

              {data.recent_security_events.length === 0 ? (
                <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                  近期无高危命令拦截或异常登录事件
                </p>
              ) : (
                <div className="divide-y divide-[hsl(var(--border)/0.6)]">
                  {data.recent_security_events.map((ev) => {
                    const actionMeta =
                      ev.kind === 'LOGIN_FAIL'
                        ? (LOGIN_EVENT_LABELS[ev.action] ?? { label: ev.action, tone: 'danger' as const })
                        : (CMD_ACTION_LABELS[ev.action] ?? { label: ev.action, tone: 'warning' as const });
                    return (
                      <div key={ev.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={actionMeta.tone}>{actionMeta.label}</Badge>
                            <span className="font-mono font-medium">{ev.username}</span>
                            <span className="text-[hsl(var(--muted-foreground))]">→</span>
                            <span className="truncate font-mono text-[hsl(var(--muted-foreground))]">
                              {ev.target}
                            </span>
                          </div>
                          <p
                            className="truncate font-mono text-[11px] text-[hsl(var(--foreground)/0.8)]"
                            data-tooltip={ev.detail}
                          >
                            {ev.detail}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                          {formatDateTime(ev.created_at).slice(5, 16)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">最新运维会话</h2>
                {canReadAuditSessions ? (
                  <Link
                    to="/audit?tab=sessions"
                    className="text-xs text-[hsl(var(--primary))] hover:underline"
                  >
                    全部会话录像 →
                  </Link>
                ) : null}
              </div>

              {data.recent_sessions.length === 0 ? (
                <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                  暂无运维会话记录
                </p>
              ) : (
                <div className="divide-y divide-[hsl(var(--border)/0.6)]">
                  {data.recent_sessions.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              s.is_active ? 'bg-emerald-500' : 'bg-[hsl(var(--muted-foreground)/0.4)]',
                            )}
                          />
                          <span className="font-mono font-medium">{s.username}</span>
                          <span className="text-[hsl(var(--muted-foreground))]">→</span>
                          <span className="truncate font-semibold">{s.asset_name}</span>
                          <Badge tone={s.protocol === 'SSH' ? 'primary' : 'neutral'}>
                            {s.protocol}
                          </Badge>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                          {formatDateTime(s.started_at).slice(5, 16)} · 时长{' '}
                          {formatDurationShort(s.started_at, s.ended_at)}
                        </div>
                      </div>
                      <div className="shrink-0">
                        {s.is_active ? (
                          canWatchSession ? (
                            <Button
                              variant="soft"
                              onClick={() =>
                                navigate(
                                  `/watch?session_id=${encodeURIComponent(s.id)}&session_code=${encodeURIComponent(s.session_code)}&asset_name=${encodeURIComponent(s.asset_name)}&protocol=${encodeURIComponent(s.protocol)}`,
                                )
                              }
                            >
                              <Eye className="h-3.5 w-3.5" />
                              监看
                            </Button>
                          ) : (
                            <Badge tone="success">在线</Badge>
                          )
                        ) : s.has_recording && canReplay ? (
                          <Button
                            variant="soft"
                            onClick={() =>
                              window.open(
                                buildReplayUrl({
                                  sessionId: s.id,
                                  protocol: s.protocol === 'SSH' ? 'SSH' : 'RDP',
                                  assetName: s.asset_name,
                                  username: s.username,
                                  startedAt: s.started_at,
                                  endedAt: s.ended_at ?? undefined,
                                }),
                                '_blank',
                                'noopener,noreferrer',
                              )
                            }
                          >
                            <Play className="h-3.5 w-3.5" />
                            回放
                          </Button>
                        ) : (
                          <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                            已结束
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
