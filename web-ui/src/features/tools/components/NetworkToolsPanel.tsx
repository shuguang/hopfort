import { useMutation } from '@tanstack/react-query';
import { Download, Globe, Play, Radar, Square, Trash2 } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { downloadTextFile } from '@/shared/utils/download';

type PingMode = 'ICMP' | 'TCP';

interface PingProbeResp {
  seq: number;
  mode: string;
  host: string;
  port: number | null;
  resolved_ip: string | null;
  ok: boolean;
  latency_ms: number | null;
  ttl: number | null;
  error: string | null;
}

interface PingLogLine extends PingProbeResp {
  timestamp: string;
}

interface PortScanResp {
  host: string;
  resolved_ip: string | null;
  results: Array<{ port: number; open: boolean; latency_ms: number | null; service_hint: string }>;
}

interface DnsLookupResp {
  host: string;
  ipv4: string[];
  ipv6: string[];
  latency_ms: number;
}

const COMMON_PORTS = '22, 80, 443, 3306, 3389, 5432, 5900, 6379, 8080';
const MAX_PING_LOG_LINES = 200;

interface PingCumulativeStats {
  sent: number;
  received: number;
  sumLatency: number;
  min: number | null;
  max: number | null;
  resolvedIp: string | null;
}

const EMPTY_PING_STATS: PingCumulativeStats = {
  sent: 0,
  received: 0,
  sumLatency: 0,
  min: null,
  max: null,
  resolvedIp: null,
};

/**
 * 统一 Ping 连通性测试：支持 ICMP / TCP 双模式、逐帧实时流式响应、连续 Ping、随时停止与导出日志。
 */
export function TcpPingTool() {
  const [mode, setMode] = React.useState<PingMode>('ICMP');
  const [host, setHost] = React.useState('');
  const [port, setPort] = React.useState('22');
  const [count, setCount] = React.useState('4');
  const [continuous, setContinuous] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const [lines, setLines] = React.useState<PingLogLine[]>([]);
  const [cumStats, setCumStats] = React.useState<PingCumulativeStats>(EMPTY_PING_STATS);

  const stopRef = React.useRef(false);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    return () => {
      stopRef.current = true;
    };
  }, []);

  React.useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [lines.length]);

  const stopPing = React.useCallback(() => {
    stopRef.current = true;
  }, []);

  const startPing = React.useCallback(async () => {
    const trimmed = host.trim();
    if (!trimmed) {
      toast.error('请输入目标 IP 或域名');
      return;
    }
    const targetPort = Number(port) || 22;
    if (mode === 'TCP' && (targetPort < 1 || targetPort > 65535)) {
      toast.error('端口号必须在 1 ~ 65535 之间');
      return;
    }

    stopRef.current = false;
    setRunning(true);
    setLines([]);
    setCumStats(EMPTY_PING_STATS);

    const maxSeq = continuous ? Number.MAX_SAFE_INTEGER : Math.min(50, Math.max(1, Number(count) || 4));
    let seq = 1;

    try {
      while (!stopRef.current && seq <= maxSeq) {
        const res = await apiRequest<PingProbeResp>('/tools/ping-probe', {
          method: 'POST',
          body: JSON.stringify({
            mode,
            host: trimmed,
            port: mode === 'TCP' ? targetPort : undefined,
            seq,
            timeout_ms: 3000,
          }),
        });
        const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        const nextLine: PingLogLine = { ...res, timestamp: ts };
        setLines((prev) =>
          prev.length >= MAX_PING_LOG_LINES
            ? [...prev.slice(-(MAX_PING_LOG_LINES - 1)), nextLine]
            : [...prev, nextLine],
        );
        setCumStats((prev) => {
          const ok = res.ok && res.latency_ms !== null;
          const lat = res.latency_ms ?? 0;
          return {
            sent: prev.sent + 1,
            received: prev.received + (ok ? 1 : 0),
            sumLatency: prev.sumLatency + (ok ? lat : 0),
            min: ok ? (prev.min === null ? lat : Math.min(prev.min, lat)) : prev.min,
            max: ok ? (prev.max === null ? lat : Math.max(prev.max, lat)) : prev.max,
            resolvedIp: prev.resolvedIp ?? res.resolved_ip,
          };
        });
        seq += 1;

        if (!stopRef.current && seq <= maxSeq) {
          await new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 1000);
            const checker = window.setInterval(() => {
              if (stopRef.current) {
                window.clearTimeout(timer);
                window.clearInterval(checker);
                resolve();
              }
            }, 80);
            window.setTimeout(() => window.clearInterval(checker), 1050);
          });
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Ping 探测中断');
    } finally {
      setRunning(false);
    }
  }, [host, port, mode, continuous, count]);

  const stats = React.useMemo(() => {
    const { sent, received, sumLatency, min, max, resolvedIp } = cumStats;
    const lossPct = sent > 0 ? Math.round(((sent - received) / sent) * 1000) / 10 : 0;
    const avg = received > 0 ? Math.round((sumLatency / received) * 10) / 10 : null;
    return { sent, received, lossPct, min, avg, max, resolvedIp };
  }, [cumStats]);

  const handleExport = () => {
    if (lines.length === 0) return;
    const targetLabel =
      mode === 'TCP' ? `${host.trim()}:${Number(port) || 22}` : host.trim();
    const header = [
      `HopFort Ping 诊断报告 (${mode})`,
      `目标: ${targetLabel}${stats.resolvedIp ? ` (${stats.resolvedIp})` : ''}`,
      `统计: 已发 ${stats.sent} / 成功 ${stats.received} / 丢包 ${stats.lossPct}%${stats.avg !== null ? ` / min=${stats.min}ms avg=${stats.avg}ms max=${stats.max}ms` : ''}`,
      '------------------------------------------------------------',
    ];
    const body = lines.map((l) =>
      l.ok
        ? `[${l.timestamp}] #${l.seq} OK   ${l.resolved_ip ?? l.host}${l.port ? `:${l.port}` : ''}  time=${l.latency_ms}ms${l.ttl ? ` ttl=${l.ttl}` : ''}`
        : `[${l.timestamp}] #${l.seq} FAIL ${l.resolved_ip ?? l.host}${l.port ? `:${l.port}` : ''}  ${l.error ?? 'timeout'}`,
    );
    downloadTextFile(
      `hopfort-ping-${mode.toLowerCase()}-${host.trim() || 'result'}.txt`,
      [...header, ...body].join('\n'),
    );
  };

  return (
    <div className="flex h-full min-h-0 max-w-4xl flex-col gap-5">
      {/* 第一行：协议模式切换 */}
      <div className="flex shrink-0 items-center gap-3">
        <div className="inline-flex h-9 items-center rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-0.5">
          {(['ICMP', 'TCP'] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={running}
              onClick={() => setMode(m)}
              className={cn(
                'h-full rounded-[calc(var(--radius)-2px)] px-3.5 text-xs font-medium transition-colors disabled:opacity-50',
                mode === m
                  ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                  : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
              )}
            >
              {m} Ping
            </button>
          ))}
        </div>
        <span className="text-xs text-[hsl(var(--muted-foreground))]">
          {mode === 'ICMP'
            ? '发送 ICMP Echo 探测包并解析 TTL 与往返延迟'
            : '发起 TCP 三次握手探测指定端口可达性与延迟'}
        </span>
      </div>

      {/* 第二行：目标参数与操作 */}
      <div className="flex shrink-0 flex-wrap items-end gap-3">
        <div className="w-64 space-y-1.5">
          <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
            目标主机 / IP
          </label>
          <Input
            value={host}
            disabled={running}
            onChange={(e) => setHost(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !running && host.trim() && void startPing()}
            placeholder="例如 10.0.0.6 或 baidu.com"
            className="font-mono text-xs"
          />
        </div>

        {mode === 'TCP' ? (
          <div className="w-28 space-y-1.5">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              端口
            </label>
            <Input
              type="number"
              min={1}
              max={65535}
              disabled={running}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="22"
              className="font-mono text-xs"
            />
          </div>
        ) : null}

        {!continuous ? (
          <div className="w-24 space-y-1.5">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              次数
            </label>
            <Input
              type="number"
              min={1}
              max={50}
              disabled={running}
              value={count}
              onChange={(e) => setCount(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
        ) : null}

        <label className="inline-flex h-9 cursor-pointer select-none items-center gap-1.5 px-1 text-xs text-[hsl(var(--foreground))]">
          <input
            type="checkbox"
            checked={continuous}
            disabled={running}
            onChange={(e) => setContinuous(e.target.checked)}
            className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
          />
          连续 Ping
        </label>

        <div className="flex h-9 items-center">
          {running ? (
            <Button variant="destructive" onClick={stopPing}>
              <Square className="h-3.5 w-3.5" />
              停止
            </Button>
          ) : (
            <Button onClick={() => void startPing()} disabled={!host.trim()}>
              <Play className="h-3.5 w-3.5" />
              开始探测
            </Button>
          )}
        </div>
      </div>

      {/* 实时统计与操作条 */}
      {lines.length > 0 ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[hsl(var(--muted-foreground))]">
              <span className="font-semibold text-[hsl(var(--foreground))]">
                {mode} · {host.trim()}
                {mode === 'TCP' ? `:${Number(port) || 22}` : ''}
                {stats.resolvedIp ? ` (${stats.resolvedIp})` : ''}
              </span>
              <span>
                已发 {stats.sent} · 成功{' '}
                <strong className="text-emerald-600 dark:text-emerald-400">
                  {stats.received}
                </strong>{' '}
                · 丢包 {stats.lossPct}%
              </span>
              {stats.avg !== null ? (
                <span>
                  min {stats.min}ms / avg {stats.avg}ms / max {stats.max}ms
                </span>
              ) : null}
              {stats.sent > MAX_PING_LOG_LINES ? (
                <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                  （窗口仅保留最近 {MAX_PING_LOG_LINES} 条明细）
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" onClick={handleExport}>
                <Download className="h-3.5 w-3.5" />
                导出日志
              </Button>
              {!running ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setLines([]);
                    setCumStats(EMPTY_PING_STATS);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  清空
                </Button>
              ) : null}
            </div>
          </div>

          <div
            ref={listRef}
            className="min-h-0 flex-1 divide-y divide-[hsl(var(--border)/0.45)] overflow-y-auto px-4 py-1 font-mono text-xs"
          >
            {lines.map((l) => (
              <div key={`${l.seq}-${l.timestamp}`} className="flex items-center gap-3 py-1.5">
                <span className="w-16 shrink-0 text-[11px] text-[hsl(var(--muted-foreground))]">
                  {l.timestamp}
                </span>
                <span className="w-9 shrink-0 text-[hsl(var(--muted-foreground))]">#{l.seq}</span>
                <Badge tone={l.ok ? 'success' : 'danger'} className="shrink-0">
                  {l.ok ? '通' : '超时'}
                </Badge>
                <span className="min-w-0 flex-1 truncate">
                  {l.ok ? (
                    <>
                      来自 {l.resolved_ip ?? l.host}
                      {l.port ? `:${l.port}` : ''} 的响应 · 耗时{' '}
                      <strong className="text-[hsl(var(--foreground))]">{l.latency_ms} ms</strong>
                      {l.ttl ? (
                        <span className="ml-2 text-[hsl(var(--muted-foreground))]">
                          TTL={l.ttl}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-[hsl(var(--destructive))]">
                      {l.error ?? '目标不可达或请求超时'}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PortScanTool() {
  const [scanHost, setScanHost] = React.useState('');
  const [scanPortsText, setScanPortsText] = React.useState(COMMON_PORTS);
  const [scanRes, setScanRes] = React.useState<PortScanResp | null>(null);

  const portScanMut = useMutation({
    mutationFn: () => {
      const ports = scanPortsText
        .split(/[\s,，]+/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 65535);
      if (ports.length === 0) {
        throw new Error('请输入至少一个有效端口号（1 ~ 65535）');
      }
      return apiRequest<PortScanResp>('/tools/port-scan', {
        method: 'POST',
        body: JSON.stringify({ host: scanHost.trim(), ports }),
      });
    },
    onSuccess: (res) => setScanRes(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : '端口探测失败'),
  });

  const handleExportCsv = () => {
    if (!scanRes) return;
    const rows = [
      'host,resolved_ip,port,service,status,latency_ms',
      ...scanRes.results.map(
        (r) =>
          `${scanRes.host},${scanRes.resolved_ip ?? ''},${r.port},${r.service_hint},${r.open ? 'OPEN' : 'CLOSED'},${r.latency_ms ?? ''}`,
      ),
    ];
    downloadTextFile(
      `hopfort-portscan-${scanRes.host}.csv`,
      rows.join('\n'),
      'text/csv;charset=utf-8',
    );
  };

  return (
    <div className="max-w-4xl space-y-5">
      <div className="max-w-xl space-y-4">
        <div className="w-72 space-y-1.5">
          <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
            目标主机 / IP
          </label>
          <Input
            value={scanHost}
            onChange={(e) => setScanHost(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && scanHost.trim() && portScanMut.mutate()}
            placeholder="例如 10.0.0.6 或 app.busoft.cn"
            className="font-mono text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
            探测端口列表（逗号分隔，最多 20 个）
          </label>
          <Input
            value={scanPortsText}
            onChange={(e) => setScanPortsText(e.target.value)}
            placeholder="例如 22, 80, 443, 3306, 3389"
            className="font-mono text-xs"
          />
        </div>

        <div>
          <Button
            onClick={() => portScanMut.mutate()}
            disabled={!scanHost.trim() || portScanMut.isPending}
          >
            <Radar className="h-3.5 w-3.5" />
            {portScanMut.isPending ? '检测中...' : '并发检测'}
          </Button>
        </div>
      </div>

      {scanRes ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <span>
              目标 <span className="font-mono text-[hsl(var(--foreground))]">{scanRes.host}</span>
              {scanRes.resolved_ip ? ` (${scanRes.resolved_ip})` : ''} · 开放{' '}
              <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                {scanRes.results.filter((r) => r.open).length}
              </strong>{' '}
              / {scanRes.results.length} 个端口
            </span>
            <Button variant="outline" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5" />
              导出 CSV
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {scanRes.results.map((r) => (
              <div
                key={r.port}
                className="flex items-center justify-between gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2 font-mono text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold">{r.port}</span>
                  <span className="ml-1.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                    {r.service_hint}
                  </span>
                </div>
                <Badge tone={r.open ? 'success' : 'neutral'} className="shrink-0">
                  {r.open ? `${r.latency_ms} ms` : '关闭'}
                </Badge>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DnsLookupTool() {
  const [dnsHost, setDnsHost] = React.useState('');
  const [dnsRes, setDnsRes] = React.useState<DnsLookupResp | null>(null);

  const dnsMut = useMutation({
    mutationFn: () =>
      apiRequest<DnsLookupResp>('/tools/dns-lookup', {
        method: 'POST',
        body: JSON.stringify({ host: dnsHost.trim() }),
      }),
    onSuccess: (res) => setDnsRes(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : 'DNS 解析失败'),
  });

  return (
    <div className="max-w-4xl space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-80 space-y-1.5">
          <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
            目标域名
          </label>
          <Input
            value={dnsHost}
            onChange={(e) => setDnsHost(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && dnsHost.trim() && dnsMut.mutate()}
            placeholder="例如 github.com 或 db.internal"
            className="font-mono text-xs"
          />
        </div>
        <div className="flex h-9 items-center">
          <Button onClick={() => dnsMut.mutate()} disabled={!dnsHost.trim() || dnsMut.isPending}>
            <Globe className="h-3.5 w-3.5" />
            {dnsMut.isPending ? '解析中...' : '开始解析'}
          </Button>
        </div>
      </div>

      {dnsRes ? (
        <div className="space-y-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.22)] p-4 text-xs">
          <div className="text-[hsl(var(--muted-foreground))]">
            域名 <span className="font-mono text-[hsl(var(--foreground))]">{dnsRes.host}</span> ·
            解析耗时 <span className="font-mono">{dnsRes.latency_ms} ms</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-12 text-[hsl(var(--muted-foreground))]">IPv4</span>
            {dnsRes.ipv4.length === 0 ? (
              <span className="text-[hsl(var(--muted-foreground))]">无记录</span>
            ) : (
              dnsRes.ipv4.map((ip) => (
                <Badge key={ip} tone="primary" className="font-mono">
                  {ip}
                </Badge>
              ))
            )}
          </div>
          {dnsRes.ipv6.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-12 text-[hsl(var(--muted-foreground))]">IPv6</span>
              {dnsRes.ipv6.map((ip) => (
                <Badge key={ip} tone="neutral" className="font-mono">
                  {ip}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
