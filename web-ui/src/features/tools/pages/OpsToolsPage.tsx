import {
  Activity,
  Globe,
  KeyRound,
  Lock,
  Radar,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { SshKeygenTool, StrongPasswordTool } from '@/features/tools/components/CryptoToolsPanel';
import {
  DnsLookupTool,
  PortScanTool,
  TcpPingTool,
} from '@/features/tools/components/NetworkToolsPanel';
import { SshProbeTool, TlsInspectTool } from '@/features/tools/components/ProtocolProbePanel';
import { PAGE_STYLES } from '@/shared/constants/page-styles';
import { cn } from '@/shared/utils/cn';

type ToolKey =
  | 'tcp_ping'
  | 'port_scan'
  | 'dns_lookup'
  | 'ssh_probe'
  | 'tls_inspect'
  | 'ssh_keygen'
  | 'password_gen';

interface ToolNavDef {
  key: ToolKey;
  label: string;
  subtitle: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TOOL_NAV_GROUPS: Array<{ title: string; items: ToolNavDef[] }> = [
  {
    title: '网络与协议诊断',
    items: [
      {
        key: 'tcp_ping',
        label: 'Ping 连通性测试',
        subtitle: 'ICMP / TCP 逐帧实时与连续 Ping',
        description: '支持 ICMP Ping 与 TCP Ping 双模式，逐帧实时回显延迟与 TTL，支持连续探测与导出诊断日志',
        icon: Activity,
      },
      {
        key: 'port_scan',
        label: '常用端口快测',
        subtitle: '并发检测主机开放端口',
        description: '单次最多并发探测 20 个端口，快速确认 SSH / RDP / VNC / 数据库等服务开放状态',
        icon: Radar,
      },
      {
        key: 'dns_lookup',
        label: 'DNS 解析查询',
        subtitle: '服务端视角解析 IPv4 / IPv6',
        description: '从堡垒机服务端解析目标域名的 IPv4 / IPv6 记录与耗时，排查内网 DNS 配置问题',
        icon: Globe,
      },
      {
        key: 'ssh_probe',
        label: 'SSH 握手探测',
        subtitle: 'Banner、指纹与认证方式',
        description: '无需密码即可探测目标 SSH 版本 Banner、主机公钥 SHA256 指纹与允许的认证方式',
        icon: ShieldCheck,
      },
      {
        key: 'tls_inspect',
        label: 'TLS 证书检测',
        subtitle: '到期天数、SAN 与自签检查',
        description: '检查内网或公网 HTTPS / TLS 服务的证书有效期、签发者、SAN 域名与证书链状态',
        icon: Lock,
      },
    ],
  },
  {
    title: '安全与密钥工具',
    items: [
      {
        key: 'ssh_keygen',
        label: 'SSH 密钥生成器',
        subtitle: 'Ed25519 / RSA 密钥对生成',
        description: '服务端基于加密安全随机数实时生成 OpenSSH 密钥对，不在服务端落盘保存',
        icon: KeyRound,
      },
      {
        key: 'password_gen',
        label: '强密码生成器',
        subtitle: 'Shell 安全的随机高强度密码',
        description: '批量生成满足等保复杂度要求且避开 Shell 转义陷阱的高强度随机密码',
        icon: Sparkles,
      },
    ],
  },
];

const ALL_TOOLS = TOOL_NAV_GROUPS.flatMap((g) => g.items);

function parseToolFromUrl(raw: string | null): ToolKey {
  if (ALL_TOOLS.some((t) => t.key === raw)) {
    return raw as ToolKey;
  }
  return 'tcp_ping';
}

/**
 * 实用工具页：与「系统设置」保持一致的左中右三栏设计（总菜单 → 无框工具导轨 → 右侧独立工作区）。
 */
export function OpsToolsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeKey = parseToolFromUrl(searchParams.get('tool'));
  const activeMeta = ALL_TOOLS.find((t) => t.key === activeKey) ?? ALL_TOOLS[0]!;

  return (
    <div className="flex h-full min-h-0 gap-7">
      {/* 中栏：无框垂直工具导轨 */}
      <nav
        aria-label="实用工具导航"
        className="flex w-60 shrink-0 flex-col overflow-y-auto border-r border-[hsl(var(--border))] pr-5"
      >
        <div className="pb-4 pt-1">
          <h1 className={PAGE_STYLES.title}>
            实用工具
          </h1>
          <p className={PAGE_STYLES.description}>
            服务端网络诊断与安全工具箱
          </p>
        </div>

        <div className="space-y-5 pt-1">
          {TOOL_NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <div className="px-2.5 text-[11px] font-semibold tracking-wider text-[hsl(var(--muted-foreground))]">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = item.key === activeKey;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSearchParams({ tool: item.key }, { replace: true })}
                    className={cn(
                      'group relative flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors',
                      active
                        ? 'bg-[hsl(var(--primary)/0.08)] text-[hsl(var(--primary))]'
                        : 'text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted)/0.55)]',
                    )}
                  >
                    {active ? (
                      <span className="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-[hsl(var(--primary))]" />
                    ) : null}
                    <Icon
                      className={cn(
                        'mt-0.5 size-5 shrink-0',
                        active
                          ? 'text-[hsl(var(--primary))]'
                          : 'text-[hsl(var(--muted-foreground))] group-hover:text-[hsl(var(--foreground))]',
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className={cn(
                          'truncate text-sm',
                          active ? 'font-semibold' : 'font-medium',
                        )}
                      >
                        {item.label}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[hsl(var(--muted-foreground))]">
                        {item.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </nav>

      {/* 右栏：固定顶栏 + 独立工具工作区 */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-[hsl(var(--border))] pb-4">
          <h2 className={PAGE_STYLES.sectionTitle}>
            {activeMeta.label}
          </h2>
          <p className={PAGE_STYLES.description}>
            {activeMeta.description}
          </p>
        </div>

        <div
          className={cn(
            'min-h-0 flex-1 py-6 pl-1 pr-2',
            activeKey === 'password_gen' || activeKey === 'ssh_keygen' || activeKey === 'tcp_ping'
              ? 'flex flex-col overflow-hidden'
              : 'overflow-y-auto',
          )}
        >
          {activeKey === 'tcp_ping' ? (
            <TcpPingTool />
          ) : activeKey === 'port_scan' ? (
            <PortScanTool />
          ) : activeKey === 'dns_lookup' ? (
            <DnsLookupTool />
          ) : activeKey === 'ssh_probe' ? (
            <SshProbeTool />
          ) : activeKey === 'tls_inspect' ? (
            <TlsInspectTool />
          ) : activeKey === 'ssh_keygen' ? (
            <SshKeygenTool />
          ) : (
            <StrongPasswordTool />
          )}
        </div>
      </section>
    </div>
  );
}
