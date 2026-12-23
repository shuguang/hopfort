import { Activity, Cpu, HardDrive, Loader2, MemoryStick, Network, Users, X } from 'lucide-react';
import * as React from 'react';

import { issueWsTicket } from '@/api/ws-ticket';
import { Button } from '@/shared/components/Button';
import { API_BASE_PATH } from '@/shared/constants/defaults';

interface HostMetricsSnapshot {
  timestamp_ms: number;
  rtt_ms: number;
  cpu_usage_pct: number;
  load_1: number;
  load_5: number;
  load_15: number;
  mem_total_bytes: number;
  mem_used_bytes: number;
  mem_usage_pct: number;
  disk_total_bytes: number;
  disk_used_bytes: number;
  disk_usage_pct: number;
  net_rx_bytes_per_sec: number;
  net_tx_bytes_per_sec: number;
  uptime_secs: number;
  subscribers: number;
  error: string | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function formatUptime(secs: number): string {
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}天 ${hours}小时`;
  if (hours > 0) return `${hours}小时 ${mins}分`;
  return `${mins}分钟`;
}

function usageColor(pct: number): string {
  if (pct >= 85) return 'bg-rose-500';
  if (pct >= 65) return 'bg-amber-500';
  return 'bg-emerald-500';
}

export interface HostMonitorCardProps {
  assetId: string;
  assetName: string;
  account: string;
  onClose: () => void;
}

/**
 * 悬浮式 Linux 实时资源监控卡片（同主机多窗口共享服务端唯一采集协程，关闭即释放）。
 */
export function HostMonitorCard({ assetId, assetName, account, onClose }: HostMonitorCardProps) {
  const [metrics, setMetrics] = React.useState<HostMetricsSnapshot | null>(null);
  const [connError, setConnError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

    void issueWsTicket({ channel: 'METRICS', asset_id: assetId, account })
      .then((ticket) => {
        if (cancelled) return;
        const url = `${wsProto}//${window.location.host}${API_BASE_PATH}/ws/assets/${assetId}/metrics?ticket=${encodeURIComponent(ticket)}`;
        const socket = new WebSocket(url);
        ws = socket;

        socket.onmessage = (ev) => {
          if (typeof ev.data !== 'string') return;
          try {
            const parsed = JSON.parse(ev.data) as HostMetricsSnapshot;
            if (parsed.error) {
              setConnError(parsed.error);
            } else {
              setConnError(null);
              setMetrics(parsed);
            }
          } catch {
            // ignore malformed packet
          }
        };
        socket.onerror = () => setConnError('监控通道连接失败');
        socket.onclose = () => {
          // 仅在尚未收到数据时提示
        };
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setConnError(err instanceof Error ? err.message : '申请监控票据失败');
      });

    return () => {
      cancelled = true;
      ws?.close();
    };
  }, [assetId, account]);

  return (
    <div className="absolute right-3 top-3 z-30 w-72 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background)/0.96)] p-3 text-xs shadow-lg backdrop-blur-md">
      <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-[hsl(var(--border))] pb-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Activity className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary))]" />
          <span className="truncate font-semibold">{assetName} 实时监控</span>
        </div>
        <Button variant="ghost" size="icon" className="h-5 w-5" onClick={onClose} data-tooltip="收起监控">
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {connError ? (
        <p className="py-3 text-center text-[hsl(var(--destructive))]">{connError}</p>
      ) : !metrics ? (
        <div className="flex items-center justify-center gap-2 py-5 text-[hsl(var(--muted-foreground))]">
          <Loader2 className="h-4 w-4 animate-spin text-[hsl(var(--primary))]" />
          <span>正在接入共享采集流...</span>
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* 顶部 RTT & 共享采集徽标 */}
          <div className="flex items-center justify-between text-[11px] text-[hsl(var(--muted-foreground))]">
            <span>
              延迟{' '}
              <strong
                className={
                  metrics.rtt_ms < 80
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : metrics.rtt_ms < 200
                      ? 'text-amber-600'
                      : 'text-rose-500'
                }
              >
                {metrics.rtt_ms} ms
              </strong>
            </span>
            <span className="inline-flex items-center gap-1" data-tooltip="同主机多窗口复用同一采集协程">
              <Users className="h-3 w-3" />
              共享采集 ({Math.max(1, metrics.subscribers)})
            </span>
          </div>

          {/* CPU */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-medium">
                <Cpu className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                CPU
              </span>
              <span className="font-mono tabular-nums">{metrics.cpu_usage_pct.toFixed(1)}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
              <div
                className={`h-full transition-all ${usageColor(metrics.cpu_usage_pct)}`}
                style={{ width: `${Math.min(100, metrics.cpu_usage_pct)}%` }}
              />
            </div>
            <p className="font-mono text-[10px] text-[hsl(var(--muted-foreground))]">
              Load: {metrics.load_1.toFixed(2)} / {metrics.load_5.toFixed(2)} /{' '}
              {metrics.load_15.toFixed(2)}
            </p>
          </div>

          {/* 内存 */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-medium">
                <MemoryStick className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                内存
              </span>
              <span className="font-mono tabular-nums">{metrics.mem_usage_pct.toFixed(1)}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
              <div
                className={`h-full transition-all ${usageColor(metrics.mem_usage_pct)}`}
                style={{ width: `${Math.min(100, metrics.mem_usage_pct)}%` }}
              />
            </div>
            <p className="font-mono text-[10px] text-[hsl(var(--muted-foreground))]">
              {formatBytes(metrics.mem_used_bytes)} / {formatBytes(metrics.mem_total_bytes)}
            </p>
          </div>

          {/* 根分区磁盘 */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-medium">
                <HardDrive className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                根分区 (/)
              </span>
              <span className="font-mono tabular-nums">{metrics.disk_usage_pct.toFixed(1)}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
              <div
                className={`h-full transition-all ${usageColor(metrics.disk_usage_pct)}`}
                style={{ width: `${Math.min(100, metrics.disk_usage_pct)}%` }}
              />
            </div>
            <p className="font-mono text-[10px] text-[hsl(var(--muted-foreground))]">
              {formatBytes(metrics.disk_used_bytes)} / {formatBytes(metrics.disk_total_bytes)}
            </p>
          </div>

          {/* 网卡速率与运行时间 */}
          <div className="flex items-center justify-between border-t border-[hsl(var(--border))] pt-2 font-mono text-[10px] text-[hsl(var(--muted-foreground))]">
            <span className="inline-flex items-center gap-1">
              <Network className="h-3 w-3" />
              ↓{formatBytes(metrics.net_rx_bytes_per_sec)}/s ↑
              {formatBytes(metrics.net_tx_bytes_per_sec)}/s
            </span>
            <span>运行 {formatUptime(metrics.uptime_secs)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

