import * as React from 'react';

import { LoginStyleSelector } from '@/features/settings/components/LoginStyleSelector';
import type { SiteConfig, WatermarkConfig } from '@/features/settings/types';
import { AppSelect } from '@/shared/components/AppSelect';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { SecurityWatermark } from '@/shared/components/SecurityWatermark';
import { SettingSwitchRow } from '@/shared/components/Switch';
import { DEFAULT_LOGIN_STYLE_ID } from '@/shared/constants/login-styles';
import { cn } from '@/shared/utils/cn';

const ASSET_PROBE_INTERVAL_OPTIONS = [
  { value: '0', label: '关闭自动巡检（仅手动探测）' },
  { value: '5', label: '每 5 分钟' },
  { value: '15', label: '每 15 分钟（推荐）' },
  { value: '30', label: '每 30 分钟' },
  { value: '60', label: '每 60 分钟' },
];

export function GeneralSettingsPanel({
  siteCfg,
  onSiteChange,
  disabled,
}: {
  siteCfg: SiteConfig;
  onSiteChange: (next: SiteConfig) => void;
  disabled: boolean;
}) {
  return (
    <div className="max-w-4xl space-y-7">
      {/* 1. 站点品牌信息 */}
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">站点品牌信息</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            同步登录页、侧边栏顶部、浏览器标签页与告警邮件抬头
          </span>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <FormFieldRow id="set-site-name" label="站点名称">
            <Input
              id="set-site-name"
              value={siteCfg.site_name}
              disabled={disabled}
              onChange={(e) => onSiteChange({ ...siteCfg, site_name: e.target.value })}
              placeholder="例如：HopFort"
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              展示在登录页标题、侧边栏顶部、浏览器标签页、动态水印与告警通知中。
            </p>
          </FormFieldRow>

          <FormFieldRow id="set-site-copyright" label="登录页底部版权">
            <Input
              id="set-site-copyright"
              value={siteCfg.copyright}
              disabled={disabled}
              onChange={(e) => onSiteChange({ ...siteCfg, copyright: e.target.value })}
              placeholder="留空则默认显示 © 2026 HopFort · 步哨"
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              展示在登录页底部，留空时使用默认版权文案。
            </p>
          </FormFieldRow>
        </div>

        <div className="space-y-2 pt-1">
          <div className="text-[13px] font-medium text-[hsl(var(--foreground))]">
            登录页默认风格
          </div>
          <LoginStyleSelector
            value={siteCfg.login_style || DEFAULT_LOGIN_STYLE_ID}
            disabled={disabled}
            onChange={(value) => onSiteChange({ ...siteCfg, login_style: value })}
          />
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            新访客打开登录页时默认展示的视觉风格；用户仍可在登录页右上角自行切换并记住个人偏好。
          </p>
        </div>
      </section>

      {/* 2. 运维台与资产健康巡检 */}
      <section className="space-y-4">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">运维台与资产健康巡检</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            控制默认运维窗口打开形态与后台资产连通性巡检频率
          </span>
        </div>

        <div className="space-y-2 pt-1">
          <div className="text-[13px] font-medium text-[hsl(var(--foreground))]">
            资产默认连接模式
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {(
              [
                {
                  value: 'WORKSPACE',
                  label: '多窗口运维台（默认）',
                  desc: '包含左侧主机树、顶部多标签切换、分屏与批量命令广播',
                },
                {
                  value: 'PURE',
                  label: '纯净独立窗口',
                  desc: '隐藏左侧主机树与顶部标签栏，全屏专注当前会话，仅保留右侧基础工具条',
                },
              ] as const
            ).map((opt) => {
              const active = siteCfg.console_open_mode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSiteChange({ ...siteCfg, console_open_mode: opt.value })}
                  className={cn(
                    'rounded-lg border px-3.5 py-2.5 text-left transition-colors disabled:opacity-50',
                    active
                      ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.08)]'
                      : 'border-[hsl(var(--border))] bg-[hsl(var(--background))] hover:border-[hsl(var(--muted-foreground)/0.5)]',
                  )}
                >
                  <div
                    className={cn(
                      'text-[13px] font-semibold',
                      active ? 'text-[hsl(var(--primary))]' : 'text-[hsl(var(--foreground))]',
                    )}
                  >
                    {opt.label}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[hsl(var(--muted-foreground))]">
                    {opt.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 pt-2">
          <div className="text-[13px] font-medium text-[hsl(var(--foreground))]">
            资产健康自动巡检周期
          </div>
          <div className="max-w-xs">
            <AppSelect
              value={String(siteCfg.asset_probe_interval_mins)}
              disabled={disabled}
              onValueChange={(v) =>
                onSiteChange({ ...siteCfg, asset_probe_interval_mins: Number(v) })
              }
              options={ASSET_PROBE_INTERVAL_OPTIONS}
            />
          </div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            按设定周期自动并发探测所有已启用资产的 TCP 端口连通性并更新状态，可在「系统定时任务」中随时手动触发。
          </p>
        </div>
      </section>
    </div>
  );
}

export function WatermarkSettingsPanel({
  watermarkCfg,
  siteName,
  onChange,
  disabled,
}: {
  watermarkCfg: WatermarkConfig;
  siteName: string;
  onChange: (next: WatermarkConfig) => void;
  disabled: boolean;
}) {
  const previewText = React.useMemo(() => {
    const parts: string[] = [];
    if (watermarkCfg.show_username) parts.push('admin');
    if (watermarkCfg.show_client_ip) parts.push('10.0.0.222');
    if (watermarkCfg.show_session_code) parts.push('S-01E5DEDB');
    if (watermarkCfg.show_timestamp) parts.push(new Date().toLocaleDateString());
    return parts.length > 0 ? parts.join(' · ') : siteName || 'HopFort';
  }, [watermarkCfg, siteName]);

  const fieldChecks: Array<{ key: keyof WatermarkConfig; label: string; desc: string }> = [
    { key: 'show_username', label: '显示用户名', desc: '标识当前操作人账号' },
    { key: 'show_client_ip', label: '显示来源 IP', desc: '记录运维终端出口地址' },
    { key: 'show_timestamp', label: '显示当前日期', desc: '标记截屏/拍照发生日期' },
    { key: 'show_session_code', label: '显示会话短码', desc: '快速反查对应审计录像' },
  ];

  return (
    <div className="max-w-4xl space-y-6">
      <SettingSwitchRow
        title="启用全局动态明水印"
        description="在 Web SSH 终端、SFTP、Web RDP 与录像回放页面叠加防拍照溯源水印"
        checked={watermarkCfg.enabled}
        disabled={disabled}
        onCheckedChange={(v) => onChange({ ...watermarkCfg, enabled: v })}
      />

      <div
        className={cn(
          'grid grid-cols-1 gap-x-8 sm:grid-cols-2',
          !watermarkCfg.enabled && 'pointer-events-none opacity-45',
        )}
      >
        {fieldChecks.map((item) => (
          <SettingSwitchRow
            key={item.key}
            title={item.label}
            description={item.desc}
            checked={watermarkCfg[item.key]}
            disabled={disabled || !watermarkCfg.enabled}
            onCheckedChange={(v) => onChange({ ...watermarkCfg, [item.key]: v })}
          />
        ))}
      </div>

      <div className="space-y-2">
        <div className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
          实时终端水印效果预览
        </div>
        <div className="relative h-48 overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[#141925] p-5 font-mono text-xs leading-6 text-slate-400">
          <div className="text-slate-500">Last login: Sun Dec 20 18:10:02 2026 from 10.0.0.222</div>
          <div className="text-slate-200">[root@appserver ~]# systemctl status nginx</div>
          <div className="text-emerald-400">● nginx.service - A high performance web server</div>
          <div className="text-slate-400">
            &nbsp;&nbsp;&nbsp;Active: active (running) since Sun 2026-12-20 08:00:12 CST
          </div>
          <SecurityWatermark text={previewText} enabled={watermarkCfg.enabled} />
        </div>
      </div>
    </div>
  );
}
