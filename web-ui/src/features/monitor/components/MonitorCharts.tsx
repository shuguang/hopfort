import * as React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { formatBytes } from '@/shared/utils/format';

export interface ResourceSamplePoint {
  time: string;
  cpu: number;
  memory: number;
  rxKbps: number;
  txKbps: number;
}

const TOOLTIP_CONTENT_STYLE: React.CSSProperties = {
  backgroundColor: 'hsl(var(--popover))',
  borderColor: 'hsl(var(--border))',
  borderRadius: '10px',
  fontSize: '12px',
  color: 'hsl(var(--popover-foreground))',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.14)',
  padding: '8px 12px',
};

/**
 * 1. CPU & 内存双曲线平滑面积图（支持实时采样点滚动更新）
 */
export function ResourceTrendChart({
  data,
  currentCpu,
  currentMem,
  cpuSubtitle,
  memSubtitle,
}: {
  data: ResourceSamplePoint[];
  currentCpu: number;
  currentMem: number;
  cpuSubtitle: string;
  memSubtitle: string;
}) {
  return (
    <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">CPU 与内存实时负载趋势</h2>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            {cpuSubtitle} · {memSubtitle}
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
            <span className="text-[hsl(var(--muted-foreground))]">CPU</span>
            <span className="font-mono font-semibold tabular-nums">{currentCpu.toFixed(1)}%</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            <span className="text-[hsl(var(--muted-foreground))]">内存</span>
            <span className="font-mono font-semibold tabular-nums">{currentMem.toFixed(1)}%</span>
          </div>
        </div>
      </div>

      <div className="h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id="hopfortCpuGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.32} />
                <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="hopfortMemGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke="hsl(var(--border))"
              strokeOpacity={0.6}
            />
            <XAxis
              dataKey="time"
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
              axisLine={false}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              domain={[0, 100]}
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => `${v}%`}
            />
            <Tooltip
              contentStyle={TOOLTIP_CONTENT_STYLE}
              formatter={(value, name) => [
                `${Number(value ?? 0).toFixed(1)}%`,
                name === 'cpu' ? 'CPU 使用率' : '内存使用率',
              ]}
            />
            <Area
              type="monotone"
              dataKey="cpu"
              stroke="#3b82f6"
              strokeWidth={2}
              fill="url(#hopfortCpuGrad)"
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="memory"
              stroke="#10b981"
              strokeWidth={2}
              fill="url(#hopfortMemGrad)"
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

/**
 * 2. 网关实时网络吞吐双曲线面积图（KB/s）
 */
export function NetworkThroughputChart({
  data,
  rxBps,
  txBps,
  activeSessionsRx,
  activeSessionsTx,
}: {
  data: ResourceSamplePoint[];
  rxBps: number;
  txBps: number;
  activeSessionsRx: number;
  activeSessionsTx: number;
}) {
  return (
    <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">网关实时网络吞吐</h2>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            活跃会话累计：下行 {formatBytes(activeSessionsRx)} · 上行{' '}
            {formatBytes(activeSessionsTx)}
          </p>
        </div>
        <div className="flex items-center gap-4 font-mono text-xs">
          <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />↓ {formatBytes(rxBps)}/s
          </span>
          <span className="inline-flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400">
            <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" />↑ {formatBytes(txBps)}/s
          </span>
        </div>
      </div>

      <div className="h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
            <defs>
              <linearGradient id="hopfortRxGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="hopfortTxGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke="hsl(var(--border))"
              strokeOpacity={0.6}
            />
            <XAxis
              dataKey="time"
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
              axisLine={false}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => (v >= 1024 ? `${(v / 1024).toFixed(1)}M` : `${v}K`)}
            />
            <Tooltip
              contentStyle={TOOLTIP_CONTENT_STYLE}
              formatter={(value, name) => [
                `${Number(value ?? 0).toFixed(1)} KB/s`,
                name === 'rxKbps' ? '下行速率 (RX)' : '上行速率 (TX)',
              ]}
            />
            <Area
              type="monotone"
              dataKey="rxKbps"
              stroke="#10b981"
              strokeWidth={2}
              fill="url(#hopfortRxGrad)"
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="txKbps"
              stroke="#6366f1"
              strokeWidth={2}
              fill="url(#hopfortTxGrad)"
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

export interface DonutSlice {
  name: string;
  value: number;
  color: string;
  displayValue?: string;
}

/**
 * 3. 现代圆环指标卡片（居中 KPI + 悬停 Tooltip + 清晰图例与补充指标）
 */
export function DonutStatCard({
  title,
  badge,
  centerValue,
  centerLabel,
  slices,
  footerNote,
}: {
  title: string;
  badge?: React.ReactNode;
  centerValue: string;
  centerLabel: string;
  slices: DonutSlice[];
  footerNote?: string;
}) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const chartData =
    total > 0 ? slices.filter((s) => s.value > 0) : [{ name: '暂无数据', value: 1, color: '#94a3b8' }];

  return (
    <section className="flex flex-col justify-between rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {badge}
      </div>

      <div className="flex items-center gap-4">
        <div className="relative h-[126px] w-[126px] shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={chartData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={40}
                outerRadius={56}
                paddingAngle={chartData.length > 1 ? 3 : 0}
                cornerRadius={5}
                stroke="none"
                isAnimationActive={false}
              >
                {chartData.map((entry, idx) => (
                  <Cell key={`${entry.name}-${idx}`} fill={entry.color} />
                ))}
              </Pie>
              {total > 0 ? (
                <Tooltip
                  contentStyle={TOOLTIP_CONTENT_STYLE}
                  formatter={(_v, _n, item) => {
                    const p = item?.payload as DonutSlice | undefined;
                    return [p?.displayValue ?? String(p?.value ?? 0), p?.name ?? ''];
                  }}
                />
              ) : null}
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-mono text-base font-bold tabular-nums">{centerValue}</span>
            <span className="text-[10.5px] text-[hsl(var(--muted-foreground))]">{centerLabel}</span>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-2 text-xs">
          {slices.map((s) => (
            <div key={s.name} className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[hsl(var(--muted-foreground))]">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                <span className="truncate">{s.name}</span>
              </span>
              <span className="shrink-0 font-mono font-medium tabular-nums">
                {s.displayValue ?? s.value.toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </div>

      {footerNote ? (
        <div className="mt-3.5 border-t border-[hsl(var(--border)/0.6)] pt-2.5 text-[11px] text-[hsl(var(--muted-foreground))]">
          {footerNote}
        </div>
      ) : null}
    </section>
  );
}

/**
 * 4. 审计数据量水平柱状图
 */
export function AuditTablesBarChart({
  rows,
  dbSizeBytes,
  poolActive,
  poolIdle,
  poolTotal,
}: {
  rows: Array<{ name: string; count: number; color: string }>;
  dbSizeBytes: number;
  poolActive: number;
  poolIdle: number;
  poolTotal: number;
}) {
  return (
    <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">审计数据库规模与连接池</h3>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            PostgreSQL 物理库容 <span className="font-mono font-medium text-[hsl(var(--foreground))]">{formatBytes(dbSizeBytes)}</span> ·
            连接池 {poolActive} 活跃 / {poolIdle} 空闲（共 {poolTotal}）
          </p>
        </div>
      </div>

      <div className="h-[195px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 0 }}>
            <CartesianGrid
              strokeDasharray="3 3"
              horizontal={false}
              stroke="hsl(var(--border))"
              strokeOpacity={0.55}
            />
            <XAxis
              type="number"
              allowDecimals={false}
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={74}
              tick={{ fontSize: 11.5, fill: 'hsl(var(--foreground))' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: 'hsl(var(--muted)/0.35)' }}
              contentStyle={TOOLTIP_CONTENT_STYLE}
              formatter={(value) => [`${Number(value ?? 0).toLocaleString()} 条`, '记录数']}
            />
            <Bar dataKey="count" radius={[0, 6, 6, 0]} barSize={16} isAnimationActive={false}>
              {rows.map((entry) => (
                <Cell key={entry.name} fill={entry.color} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

