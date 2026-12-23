import { Check, Copy, ExternalLink, Scale, ShieldCheck } from 'lucide-react';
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
import { toast } from '@/shared/stores/toast.store';

interface AboutSpecRow {
  label: string;
  value: string;
  href?: string;
}

export function AboutSystemPanel({ compact = false }: { compact?: boolean }) {
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const [copied, setCopied] = React.useState(false);

  const officialCopyright = formatOfficialCopyrightText();
  const version = publicSettings.app_version || '0.1.0';
  const license = publicSettings.app_license || 'Apache-2.0';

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

  return (
    <div className={compact ? 'space-y-5' : 'max-w-3xl space-y-6'}>
      {/* 品牌与版本概览 */}
      <section className="space-y-3 border-b border-[hsl(var(--border)/0.75)] pb-5">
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

          <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyDiag()}>
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? '已复制' : '复制版本信息'}
          </Button>
        </div>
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
