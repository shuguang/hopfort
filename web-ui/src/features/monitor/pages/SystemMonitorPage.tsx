import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';

import { apiRequest } from '@/api/client';
import {
  AuditTablesBarChart,
  DonutStatCard,
  NetworkThroughputChart,
  ResourceTrendChart,
  type ResourceSamplePoint,
} from '@/features/monitor/components/MonitorCharts';
import type { ScheduledTaskItem } from '@/features/settings/types';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { PageHeader } from '@/shared/components/PageHeader';
import { cn } from '@/shared/utils/cn';
import { formatBytes, formatDateTime } from '@/shared/utils/format';

interface SystemMonitorResp {
  collected_at: string;
  overall_status: 'OK' | 'WARN' | 'ERROR' | string;
  cpu: {
    brand: string;
    logical_cores: number;
    usage_percent: number;
    load_1m: number;
    load_5m: number;
    load_15m: number;
  };
  memory: {
    total_bytes: number;
    used_bytes: number;
    available_bytes: number;
    usage_percent: number;
    swap_total_bytes: number;
    swap_used_bytes: number;
  };
  network: {
    rx_bytes_per_sec: number;
    tx_bytes_per_sec: number;
    active_sessions_rx_bytes: number;
    active_sessions_tx_bytes: number;
  };
  storage: {
    recording_dir: string;
    mount_point: string;
    disk_total_bytes: number;
    disk_used_bytes: number;
    disk_available_bytes: number;
    disk_usage_percent: number;
    recordings_bytes: number;
    recordings_file_count: number;
    recordings_7d_bytes: number;
    estimated_days_left: number | null;
    recording_retention_days: number;
    audit_log_retention_days: number;
  };
  service: {
    version: string;
    started_at: string;
    uptime_secs: number;
    process_memory_bytes: number;
    os_name: string;
    hostname: string;
  };
  access: {
    active_sessions: number;
    protocol_counts: Record<string, number>;
    today_login_ok: number;
    today_login_fail: number;
  };
  security: {
    active_users: number;
    mfa_bound_users: number;
    locked_users: number;
    disabled_users: number;
    today_cmd_blocked: number;
    today_cmd_alert_confirm: number;
    ip_deny_rules: number;
    ip_allow_rules: number;
    ip_rule_total_hits: number;
  };
  vault_assets: {
    total_assets: number;
    online_assets: number;
    offline_assets: number;
    unknown_assets: number;
    total_credentials: number;
  };
  db_pool: {
    total_connections: number;
    active_connections: number;
    idle_connections: number;
    database_size_bytes: number;
    sessions_count: number;
    commands_count: number;
    login_logs_count: number;
    file_transfers_count: number;
    text_chunks_count: number;
  };
  health_checks: Array<{
    id: string;
    name: string;
    status: 'OK' | 'WARN' | 'ERROR' | string;
    detail: string;
    latency_ms: number | null;
  }>;
  tasks: ScheduledTaskItem[];
  alerts: Array<{
    level: 'WARN' | 'ERROR' | string;
    title: string;
    message: string;
  }>;
}

const MAX_HISTORY_POINTS = 24;

const REFRESH_PRESETS = [
  { label: '关闭自动刷新', secs: 0 },
  { label: '5 秒', secs: 5 },
  { label: '10 秒', secs: 10 },
  { label: '30 秒', secs: 30 },
  { label: '1 分钟', secs: 60 },
  { label: '5 分钟', secs: 300 },
] as const;

function formatIntervalShort(secs: number): string {
  if (secs <= 0) return '已关闭';
  if (secs % 60 === 0) return `${secs / 60}m`;
  return `${secs}s`;
}

function formatUptime(secs: number): string {
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

export function SystemMonitorPage() {
  const [refreshSecs, setRefreshSecs] = React.useState<number>(10);
  const [countdown, setCountdown] = React.useState<number>(10);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [customInput, setCustomInput] = React.useState('15');
  const [samples, setSamples] = React.useState<ResourceSamplePoint[]>([]);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['system', 'monitor'],
    queryFn: () => apiRequest<SystemMonitorResp>('/system/monitor'),
  });

  // 倒计时与实际采集完全同步
  React.useEffect(() => {
    if (refreshSecs <= 0) {
      setCountdown(0);
      return;
    }
    setCountdown(refreshSecs);
    const timer = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          void refetch();
          return refreshSecs;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [refreshSecs, refetch]);

  const handleManualRefresh = () => {
    if (refreshSecs > 0) setCountdown(refreshSecs);
    void refetch();
  };

  const applyCustomInterval = () => {
    const parsed = Math.min(3600, Math.max(3, Math.floor(Number(customInput) || 10)));
    setCustomInput(String(parsed));
    setRefreshSecs(parsed);
    setMenuOpen(false);
  };

  React.useEffect(() => {
    if (!data) return;
    const nextPt: ResourceSamplePoint = {
      time: formatClockTime(data.collected_at),
      cpu: data.cpu.usage_percent,
      memory: data.memory.usage_percent,
      rxKbps: Math.round((data.network.rx_bytes_per_sec / 1024) * 10) / 10,
      txKbps: Math.round((data.network.tx_bytes_per_sec / 1024) * 10) / 10,
    };
    setSamples((prev) => {
      if (prev.length === 0) {
        return [{ ...nextPt, time: '初始' }, nextPt];
      }
      if (prev[prev.length - 1]?.time === nextPt.time) {
        return prev;
      }
      return [...prev.slice(-(MAX_HISTORY_POINTS - 1)), nextPt];
    });
  }, [data]);

  const statusMeta =
    data?.overall_status === 'ERROR'
      ? { dot: 'bg-rose-500', ring: 'bg-rose-500/20', text: '存在组件异常', tone: 'danger' as const }
      : data?.overall_status === 'WARN'
        ? { dot: 'bg-amber-500', ring: 'bg-amber-500/20', text: '存在告警项', tone: 'warning' as const }
        : { dot: 'bg-emerald-500', ring: 'bg-emerald-500/20', text: '全部核心组件健康', tone: 'success' as const };

  const onlineRate =
    data && data.vault_assets.total_assets > 0
      ? Math.round((data.vault_assets.online_assets / data.vault_assets.total_assets) * 100)
      : 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-5 overflow-y-auto pr-1">
      <PageHeader
        title="系统监控"
        description="实时观测堡垒机宿主机资源负载、网关带宽、录像存储续航、资产在线率、数据库连接池与核心组件探活"
        actions={
          <div className="flex items-center gap-2">
            <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenu.Trigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    'tabular-nums',
                    refreshSecs > 0 && 'border-emerald-500/40 bg-emerald-500/8',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      refreshSecs > 0 ? 'bg-emerald-500' : 'bg-[hsl(var(--muted-foreground))]',
                    )}
                  />
                  {refreshSecs > 0 ? (
                    <span>
                      每 {formatIntervalShort(refreshSecs)} ·{' '}
                      <strong className="font-mono">{countdown}s</strong> 后刷新
                    </span>
                  ) : (
                    <span>自动刷新：已关闭</span>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={6}
                  className="z-50 w-52 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--popover))] p-1.5 text-xs shadow-lg"
                >
                  <div className="px-2 py-1 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                    自动刷新频率
                  </div>
                  {REFRESH_PRESETS.map((opt) => {
                    const selected = refreshSecs === opt.secs;
                    return (
                      <DropdownMenu.Item
                        key={opt.secs}
                        onSelect={() => setRefreshSecs(opt.secs)}
                        className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 outline-none hover:bg-[hsl(var(--muted))] focus:bg-[hsl(var(--muted))]"
                      >
                        <span className={selected ? 'font-semibold text-[hsl(var(--primary))]' : ''}>
                          {opt.label}
                        </span>
                        {selected ? (
                          <Check className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
                        ) : null}
                      </DropdownMenu.Item>
                    );
                  })}
                  <DropdownMenu.Separator className="my-1.5 h-px bg-[hsl(var(--border))]" />
                  <div
                    className="space-y-1.5 px-2 py-1"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <div className="text-[11px] text-[hsl(var(--muted-foreground))]">
                      自定义间隔（3 ~ 3600 秒）
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min={3}
                        max={3600}
                        value={customInput}
                        onChange={(e) => setCustomInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') applyCustomInterval();
                        }}
                        className="h-7 font-mono text-xs"
                      />
                      <Button size="sm" onClick={applyCustomInterval} className="shrink-0">
                        应用
                      </Button>
                    </div>
                  </div>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>

            <Button
              variant="outline"
              onClick={handleManualRefresh}
              disabled={isFetching}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
              立即采集
            </Button>
          </div>
        }
      />

      {isLoading || !data ? (
        <p className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">
          正在采集运行与安全态势指标...
        </p>
      ) : (
        <div className="space-y-5 pb-6">
          {/* 1. 顶部全局健康状态条 */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-5 py-3.5">
            <div className="flex items-center gap-3">
              <span
                className={cn(
                  'relative flex h-3 w-3 items-center justify-center rounded-full',
                  statusMeta.ring,
                )}
              >
                <span className={cn('h-2 w-2 rounded-full', statusMeta.dot)} />
              </span>
              <span className="text-sm font-semibold">{statusMeta.text}</span>
              <Badge tone={statusMeta.tone}>HopFort v{data.service.version}</Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
              <span>
                节点{' '}
                <strong className="font-mono text-[hsl(var(--foreground))]">
                  {data.service.hostname}
                </strong>
              </span>
              <span>
                IP 防线{' '}
                <strong className="font-mono text-[hsl(var(--foreground))]">
                  {data.security.ip_deny_rules + data.security.ip_allow_rules}
                </strong>{' '}
                条（命中 {data.security.ip_rule_total_hits}）
              </span>
              <span>
                运行时长{' '}
                <span className="font-mono text-[hsl(var(--foreground))]">
                  {formatUptime(data.service.uptime_secs)}
                </span>
              </span>
              <span>
                进程 RSS{' '}
                <span className="font-mono text-[hsl(var(--foreground))]">
                  {formatBytes(data.service.process_memory_bytes)}
                </span>
              </span>
              <span className="font-mono">{formatDateTime(data.collected_at)}</span>
            </div>
          </div>

          {/* 告警置顶条 */}
          {data.alerts.length > 0 ? (
            <div className="space-y-2">
              {data.alerts.map((al, idx) => (
                <div
                  key={`${al.title}-${idx}`}
                  className={cn(
                    'flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs',
                    al.level === 'ERROR'
                      ? 'border-rose-500/30 bg-rose-500/8 text-rose-700 dark:text-rose-300'
                      : 'border-amber-500/30 bg-amber-500/8 text-amber-700 dark:text-amber-300',
                  )}
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <span className="font-semibold">{al.title}：</span>
                    <span>{al.message}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {/* 2. 核心实时曲线区：CPU/内存趋势 + 网关吞吐趋势 */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <ResourceTrendChart
              data={samples}
              currentCpu={data.cpu.usage_percent}
              currentMem={data.memory.usage_percent}
              cpuSubtitle={`${data.cpu.brand} (${data.cpu.logical_cores} 核 · Load ${data.cpu.load_1m})`}
              memSubtitle={`内存 ${formatBytes(data.memory.used_bytes)} / ${formatBytes(data.memory.total_bytes)}`}
            />
            <NetworkThroughputChart
              data={samples}
              rxBps={data.network.rx_bytes_per_sec}
              txBps={data.network.tx_bytes_per_sec}
              activeSessionsRx={data.network.active_sessions_rx_bytes}
              activeSessionsTx={data.network.active_sessions_tx_bytes}
            />
          </div>

          {/* 3. 两组平台健康圆环图：托管资产在线状态 / 录像存储续航 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <DonutStatCard
              title="托管资产在线状态"
              badge={
                <Badge tone="neutral">
                  托管凭据 {data.vault_assets.total_credentials}
                </Badge>
              }
              centerValue={`${onlineRate}%`}
              centerLabel="在线率"
              slices={[
                { name: '在线主机', value: data.vault_assets.online_assets, color: '#10b981' },
                { name: '离线主机', value: data.vault_assets.offline_assets, color: '#f43f5e' },
                { name: '尚未检测', value: data.vault_assets.unknown_assets, color: '#94a3b8' },
              ]}
              footerNote={`资产总数 ${data.vault_assets.total_assets} 台 · 托管凭据 ${data.vault_assets.total_credentials} 项`}
            />

            <DonutStatCard
              title="录像存储与容量续航"
              badge={
                <Badge tone={data.storage.disk_usage_percent >= 85 ? 'warning' : 'primary'}>
                  {data.storage.recordings_file_count} 录像
                </Badge>
              }
              centerValue={`${data.storage.disk_usage_percent.toFixed(0)}%`}
              centerLabel="磁盘已用"
              slices={[
                {
                  name: '录像文件',
                  value: data.storage.recordings_bytes,
                  color: '#3b82f6',
                  displayValue: formatBytes(data.storage.recordings_bytes),
                },
                {
                  name: '同卷其他占用',
                  value: Math.max(0, data.storage.disk_used_bytes - data.storage.recordings_bytes),
                  color: '#94a3b8',
                  displayValue: formatBytes(
                    Math.max(0, data.storage.disk_used_bytes - data.storage.recordings_bytes),
                  ),
                },
                {
                  name: '剩余可用',
                  value: data.storage.disk_available_bytes,
                  color: '#10b981',
                  displayValue: formatBytes(data.storage.disk_available_bytes),
                },
              ]}
              footerNote={`保留策略：录像 ${data.storage.recording_retention_days === 0 ? '永久' : `${data.storage.recording_retention_days}天`} / 日志 ${data.storage.audit_log_retention_days === 0 ? '永久' : `${data.storage.audit_log_retention_days}天`}${data.storage.estimated_days_left !== null ? ` · 预计可录 ${data.storage.estimated_days_left > 999 ? '999+' : data.storage.estimated_days_left} 天` : ''}`}
            />
          </div>

          {/* 4. 底部三栏：审计库容柱状图 + 核心组件健康 + 定时任务摘要 */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="xl:col-span-5">
              <AuditTablesBarChart
                dbSizeBytes={data.db_pool.database_size_bytes}
                poolActive={data.db_pool.active_connections}
                poolIdle={data.db_pool.idle_connections}
                poolTotal={data.db_pool.total_connections}
                rows={[
                  { name: '历史会话', count: data.db_pool.sessions_count, color: '#3b82f6' },
                  { name: '命令审计', count: data.db_pool.commands_count, color: '#6366f1' },
                  { name: '登录日志', count: data.db_pool.login_logs_count, color: '#10b981' },
                  { name: '文件传输', count: data.db_pool.file_transfers_count, color: '#f59e0b' },
                  { name: '检索分片', count: data.db_pool.text_chunks_count, color: '#8b5cf6' },
                ]}
              />
            </div>

            <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 xl:col-span-3">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <Activity className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                核心组件探活
              </div>
              <div className="divide-y divide-[hsl(var(--border)/0.6)]">
                {data.health_checks.map((hc) => (
                  <div key={hc.id} className="flex items-start justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium">{hc.name}</div>
                      <div className="mt-0.5 truncate text-[11px] text-[hsl(var(--muted-foreground))]" data-tooltip={hc.detail}>
                        {hc.detail}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {hc.latency_ms !== null ? (
                        <span className="font-mono text-[10.5px] text-[hsl(var(--muted-foreground))]">
                          {hc.latency_ms}ms
                        </span>
                      ) : null}
                      <Badge
                        tone={
                          hc.status === 'OK'
                            ? 'success'
                            : hc.status === 'WARN'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {hc.status === 'OK' ? '正常' : hc.status === 'WARN' ? '告警' : '异常'}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 xl:col-span-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Clock className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                  内置定时任务
                </div>
                <Link
                  to="/settings?tab=tasks"
                  className="inline-flex items-center gap-1 text-xs text-[hsl(var(--primary))] hover:underline"
                >
                  管理
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
              <div className="divide-y divide-[hsl(var(--border)/0.6)]">
                {data.tasks.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{t.name}</div>
                      <div className="truncate text-[11px] text-[hsl(var(--muted-foreground))]" data-tooltip={t.last_error ?? t.last_summary ?? ''}>
                        {t.last_error ? `异常: ${t.last_error}` : (t.last_summary ?? '待执行')}
                      </div>
                    </div>
                    <Badge
                      tone={
                        t.status === 'OK'
                          ? 'success'
                          : t.status === 'FAILED'
                            ? 'danger'
                            : t.status === 'RUNNING'
                              ? 'primary'
                              : 'neutral'
                      }
                    >
                      {t.status === 'OK'
                        ? '正常'
                        : t.status === 'FAILED'
                          ? '异常'
                          : t.status === 'RUNNING'
                            ? '运行中'
                            : '待执行'}
                    </Badge>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
