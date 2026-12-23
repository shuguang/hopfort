import * as React from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface DailyTrendPoint {
  date: string;
  sessions: number;
  logins: number;
  security_events: number;
}

export interface NamedCount {
  name: string;
  count: number;
}

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: 'hsl(var(--popover))',
  borderColor: 'hsl(var(--border))',
  borderRadius: '10px',
  fontSize: '12px',
  color: 'hsl(var(--popover-foreground))',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.14)',
  padding: '8px 12px',
};

const PROTOCOL_COLORS: Record<string, string> = {
  SSH: '#3b82f6',
  RDP: '#10b981',
  SFTP: '#8b5cf6',
  VNC: '#f59e0b',
  TELNET: '#64748b',
};

const CHANNEL_LABELS: Record<string, string> = {
  WEB_CONSOLE: 'Web 运维台',
  NATIVE_SSH: '原生 SSH (:2222)',
  NATIVE_SFTP: '原生 SFTP',
};

/**
 * 运维活跃趋势平滑渐变面积图（会话连接 / 登录成功 / 安全拦截与异常）
 */
export function OpsActivityTrendChart({
  data,
  days,
}: {
  data: DailyTrendPoint[];
  days: number;
}) {
  return (
    <section className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">近 {days} 天运维活跃趋势</h2>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            按日统计主机连接会话、登录认证人次与安全拦截/失败事件
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-[hsl(var(--muted-foreground))]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
            会话连接
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            成功登录
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
            安全拦截/失败
          </span>
        </div>
      </div>

      <div className="h-[248px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id="dashSessGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.32} />
                <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="dashLoginGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#10b981" stopOpacity={0.26} />
                <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="dashSecGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.26} />
                <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke="hsl(var(--border))"
              strokeOpacity={0.55}
            />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
              axisLine={false}
              tickLine={false}
              minTickGap={16}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              formatter={(value, name) => [
                `${Number(value ?? 0)} 次`,
                name === 'sessions'
                  ? '会话连接'
                  : name === 'logins'
                    ? '成功登录'
                    : '安全拦截/失败',
              ]}
            />
            <Area
              type="monotone"
              dataKey="sessions"
              stroke="#3b82f6"
              strokeWidth={2}
              fill="url(#dashSessGrad)"
            />
            <Area
              type="monotone"
              dataKey="logins"
              stroke="#10b981"
              strokeWidth={2}
              fill="url(#dashLoginGrad)"
            />
            <Area
              type="monotone"
              dataKey="security_events"
              stroke="#f43f5e"
              strokeWidth={1.75}
              fill="url(#dashSecGrad)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

/**
 * 访问协议分布圆环图 + 接入渠道构成条
 */
export function ProtocolChannelCard({
  protocols,
  channels,
  days,
}: {
  protocols: NamedCount[];
  channels: NamedCount[];
  days: number;
}) {
  const totalSessions = protocols.reduce((s, p) => s + p.count, 0);
  const totalChannels = channels.reduce((s, c) => s + c.count, 0);

  const pieData =
    totalSessions > 0
      ? protocols.map((p) => ({
          name: p.name,
          value: p.count,
          color: PROTOCOL_COLORS[p.name] ?? '#6366f1',
        }))
      : [{ name: '暂无会话', value: 1, color: '#cbd5e1' }];

  return (
    <section className="flex flex-col justify-between rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div>
        <h2 className="text-sm font-semibold">协议与接入方式分布</h2>
        <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
          近 {days} 天会话协议与接入渠道占比
        </p>
      </div>

      <div className="my-3 flex items-center gap-4">
        <div className="relative h-[148px] w-[148px] shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={46}
                outerRadius={66}
                paddingAngle={pieData.length > 1 ? 3 : 0}
                cornerRadius={5}
                stroke="none"
              >
                {pieData.map((entry, idx) => (
                  <Cell key={`${entry.name}-${idx}`} fill={entry.color} />
                ))}
              </Pie>
              {totalSessions > 0 ? (
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(v, n) => [`${Number(v ?? 0)} 次`, String(n ?? '')]}
                />
              ) : null}
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-mono text-xl font-bold tabular-nums">{totalSessions}</span>
            <span className="text-[11px] text-[hsl(var(--muted-foreground))]">总会话</span>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-2 text-xs">
          {totalSessions === 0 ? (
            <p className="text-[hsl(var(--muted-foreground))]">所选周期内暂无会话记录</p>
          ) : (
            protocols.map((p) => {
              const pct = Math.round((p.count / totalSessions) * 100);
              return (
                <div key={p.name} className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[hsl(var(--muted-foreground))]">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: PROTOCOL_COLORS[p.name] ?? '#6366f1' }}
                    />
                    {p.name}
                  </span>
                  <span className="font-mono font-medium tabular-nums">
                    {p.count}{' '}
                    <span className="text-[11px] text-[hsl(var(--muted-foreground))]">({pct}%)</span>
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 底部接入渠道构成 */}
      <div className="space-y-2 border-t border-[hsl(var(--border)/0.65)] pt-3 text-xs">
        <div className="flex items-center justify-between text-[11px] text-[hsl(var(--muted-foreground))]">
          <span>接入渠道</span>
          {totalChannels > 0 ? (
            <div className="flex flex-wrap gap-3">
              {channels.map((c) => (
                <span key={c.name} className="font-mono">
                  {CHANNEL_LABELS[c.name] ?? c.name} {Math.round((c.count / totalChannels) * 100)}%
                </span>
              ))}
            </div>
          ) : (
            <span>-</span>
          )}
        </div>
        {totalChannels > 0 ? (
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
            {channels.map((c, i) => (
              <div
                key={c.name}
                className={i === 0 ? 'h-full bg-blue-500' : 'h-full bg-violet-500'}
                style={{ width: `${(c.count / totalChannels) * 100}%` }}
              />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

