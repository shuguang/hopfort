import {
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Info,
  RefreshCw,
  Scale,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/shared/components/Badge';
import { BrandMark } from '@/shared/components/BrandMark';
import { Button } from '@/shared/components/Button';
import {
  APP_BRAND_CN,
  APP_GITHUB_URL,
  APP_NAME,
  APP_TAGLINE,
  APP_WEBSITE_URL,
} from '@/shared/constants/defaults';
import {
  DEFAULT_PUBLIC_SETTINGS,
  formatOfficialCopyrightText,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import { useVersionCheck } from '@/shared/hooks/useVersionCheck';
import { toast } from '@/shared/stores/toast.store';

interface AboutSpecRow {
  label: string;
  value: string;
  href?: string;
}

function formatCheckedTime(iso: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

export function AboutSystemPanel({ compact = false }: { compact?: boolean }) {
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const { data: versionInfo, isLoading: versionLoading, checkingForce, checkNow } = useVersionCheck();
  const [copied, setCopied] = React.useState(false);
  const [copiedUpgrade, setCopiedUpgrade] = React.useState(false);

  const officialCopyright = formatOfficialCopyrightText();
  const version = publicSettings.app_version || '0.1.0';
  const license = publicSettings.app_license || 'Apache-2.0';
  const isChecking = versionLoading || checkingForce;

  const specs: AboutSpecRow[] = [
    { label: '官方网站', value: APP_WEBSITE_URL, href: APP_WEBSITE_URL },
    { label: '开源仓库', value: APP_GITHUB_URL, href: APP_GITHUB_URL },
    {
      label: '支持协议',
      value: 'SSH / SFTP / RDP / VNC / Telnet · 原生 SSH 直连（:2222）',
    },
    {
      label: '安全基线',
      value: 'AES-256-GCM 凭据加密 · Passkey / TOTP 双因素 · 动态防拍水印 · 全链路录像与指令审计',
    },
    {
      label: '后端架构',
      value: 'Rust（Axum + Tokio + SQLx）单二进制 · PostgreSQL 16+',
    },
    {
      label: '前端架构',
      value: 'React + TypeScript + Tailwind CSS + xterm.js + Guacamole',
    },
  ];

  const handleCopyDiag = async () => {
    const info = [
      `Product: ${APP_NAME} · ${APP_BRAND_CN}`,
      `Version: v${version}`,
      `License: ${license}`,
      `Website: ${APP_WEBSITE_URL}`,
      `GitHub: ${APP_GITHUB_URL}`,
      `Copyright: ${officialCopyright}`,
      `User-Agent: ${navigator.userAgent}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(info);
      setCopied(true);
      toast.success('已复制版本与环境诊断信息');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('复制失败，请手动复制');
    }
  };

  const handleCheckUpdate = async () => {
    try {
      const res = await checkNow();
      if (res.check_status === 'UNAVAILABLE') {
        toast.info('暂无法连接到更新服务器，可稍后再试或手动查看开源仓库');
      } else if (res.has_update && res.latest_version) {
        toast.success(`发现新版本 v${res.latest_version}`);
      } else {
        toast.success(`当前已是最新版本 v${res.current_version}`);
      }
    } catch {
      toast.error('检查更新请求失败');
    }
  };

  const handleCopyUpgradeCmd = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedUpgrade(true);
      toast.success('已复制升级命令');
      window.setTimeout(() => setCopiedUpgrade(false), 1800);
    } catch {
      toast.error('复制失败，请手动复制');
    }
  };

  return (
    <div className={compact ? 'space-y-5' : 'max-w-3xl space-y-6'}>
      {/* 品牌与版本概览 */}
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.75)] pb-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[hsl(var(--primary)/0.08)]">
              <BrandMark className="h-8 w-8" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold tracking-tight text-[hsl(var(--foreground))]">
                  {APP_NAME}
                  <span className="mx-1.5 font-normal text-[hsl(var(--muted-foreground)/0.5)]">·</span>
                  <span>{APP_BRAND_CN}</span>
                </h3>
                <Badge tone="primary">v{version}</Badge>
                <Badge tone="neutral">{license}</Badge>
              </div>
              <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                {APP_TAGLINE} · 面向现代基础设施的高性能开源运维安全审计平台
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isChecking}
              onClick={() => void handleCheckUpdate()}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              {isChecking ? '检查中' : '检查更新'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyDiag()}>
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '已复制' : '复制版本信息'}
            </Button>
          </div>
        </div>

        {/* 版本更新检测状态条（扁平融入，无框套框） */}
        {versionInfo ? (
          versionInfo.has_update && versionInfo.latest_version ? (
            <div className="rounded-lg border border-[hsl(var(--primary)/0.25)] bg-[hsl(var(--primary)/0.06)] px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ArrowUpCircle className="h-4 w-4 shrink-0 text-[hsl(var(--primary))]" />
                  <span className="text-xs font-semibold text-[hsl(var(--foreground))]">
                    发现新版本 v{versionInfo.latest_version}
                  </span>
                  {versionInfo.published_at ? (
                    <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                      发布于 {versionInfo.published_at.slice(0, 10)}
                    </span>
                  ) : null}
                </div>
                <a
                  href={versionInfo.release_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[hsl(var(--primary))] hover:underline"
                >
                  <span>查看发布说明</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              {versionInfo.release_notes ? (
                <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
                  {versionInfo.release_notes}
                </p>
              ) : null}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[hsl(var(--primary)/0.14)] pt-2.5">
                <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary))]" />
                  <span>一键升级命令：</span>
                  <code className="rounded bg-[hsl(var(--background))] px-2 py-0.5 font-mono text-[11px] text-[hsl(var(--foreground))]">
                    {versionInfo.upgrade_cmd}
                  </code>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => void handleCopyUpgradeCmd(versionInfo.upgrade_cmd)}
                >
                  {copiedUpgrade ? (
                    <Check className="h-3 w-3 text-emerald-600" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedUpgrade ? '已复制' : '复制命令'}
                </Button>
              </div>
            </div>
          ) : versionInfo.check_status === 'OK' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[hsl(var(--muted)/0.45)] px-3.5 py-2 text-xs">
              <div className="flex items-center gap-2 text-[hsl(var(--foreground))]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>
                  当前已是最新版本 <span className="font-mono font-medium">v{versionInfo.current_version}</span>
                </span>
              </div>
              {versionInfo.checked_at ? (
                <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                  上次检查 {formatCheckedTime(versionInfo.checked_at)}
                </span>
              ) : null}
            </div>
          ) : versionInfo.check_status === 'UNAVAILABLE' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[hsl(var(--muted)/0.4)] px-3.5 py-2 text-xs text-[hsl(var(--muted-foreground))]">
              <div className="flex items-center gap-2">
                <Info className="h-3.5 w-3.5 shrink-0" />
                <span>{versionInfo.message || '暂未获取到最新版本信息'}</span>
              </div>
              <a
                href={versionInfo.release_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[hsl(var(--primary))] hover:underline"
              >
                <span>Releases</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ) : null
        ) : null}
      </section>

      {/* 系统规格与能力清单 */}
      <section className="space-y-3 border-b border-[hsl(var(--border)/0.75)] pb-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
          <ShieldCheck className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
          系统规格与核心能力
        </div>
        <dl className="divide-y divide-[hsl(var(--border)/0.65)] text-sm">
          {specs.map((row) => (
            <div
              key={row.label}
              className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[120px_1fr] sm:gap-4"
            >
              <dt className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                {row.label}
              </dt>
              <dd className="break-words text-xs leading-relaxed text-[hsl(var(--foreground))]">
                {row.href ? (
                  <a
                    href={row.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[hsl(var(--primary))] hover:underline"
                  >
                    <span>{row.value}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  row.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* 开源协议与版权声明 */}
      <section className="space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
          <Scale className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
          开源许可与版权声明
        </div>
        <p className="text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
          本系统基于 <strong className="font-medium text-[hsl(var(--foreground))]">{license}</strong>{' '}
          开源协议发布，支持自由部署、审计与二次开发。
        </p>
        <p className="pt-1 text-xs font-medium text-[hsl(var(--foreground))]">
          {officialCopyright}
        </p>
      </section>
    </div>
  );
}
