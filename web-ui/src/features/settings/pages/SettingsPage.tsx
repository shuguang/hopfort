import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  DatabaseBackup,
  HardDrive,
  Info,
  Mail,
  Monitor,
  Network,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Stamp,
  Terminal,
} from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { apiRequest } from '@/api/client';
import { AboutSystemPanel } from '@/features/settings/components/AboutSystemPanel';
import { BackupSettingsPanel } from '@/features/settings/components/BackupSettingsPanel';
import {
  GeneralSettingsPanel,
  WatermarkSettingsPanel,
} from '@/features/settings/components/GeneralSettingPanels';
import { NotifySettingsPanel } from '@/features/settings/components/NotifySettingsPanel';
import { RdpSettingsPanel } from '@/features/settings/components/RdpSettingsPanel';
import { ScheduledTasksPanel } from '@/features/settings/components/ScheduledTasksPanel';
import { SecuritySettingsPanel } from '@/features/settings/components/SecuritySettingsPanel';
import { SshGatewaySettingsPanel } from '@/features/settings/components/SshGatewaySettingsPanel';
import { SshSettingsPanel } from '@/features/settings/components/SshSettingsPanel';
import { StorageSettingsPanel } from '@/features/settings/components/StorageSettingsPanel';
import {
  DEFAULT_BACKUP_CONFIG,
  DEFAULT_SITE_CONFIG,
  DEFAULT_SSH_GATEWAY_CONFIG,
  DEFAULT_STORAGE_CONFIG,
  DEFAULT_WATERMARK_CONFIG,
  type BackupScheduleConfig,
  type SettingsMap,
  type SettingsSectionKey,
  type SiteConfig,
  type SshGatewayConfig,
  type StorageConfig,
  type WatermarkConfig,
} from '@/features/settings/types';
import { Button } from '@/shared/components/Button';
import { PAGE_STYLES } from '@/shared/constants/page-styles';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { DEFAULT_RDP_GLOBAL_CONFIG, type RdpGlobalConfig } from '@/shared/constants/rdp';
import { DEFAULT_SSH_GLOBAL_CONFIG, type SshGlobalConfig } from '@/shared/constants/ssh';
import { useHasPerm } from '@/shared/hooks/usePermission';
import { notifyPublicSettingsUpdated } from '@/shared/hooks/usePublicSettings';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';

interface NavSectionDef {
  key: SettingsSectionKey;
  label: string;
  subtitle: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SETTINGS_NAV_GROUPS: Array<{ title: string; items: NavSectionDef[] }> = [
  {
    title: '常规与通知',
    items: [
      {
        key: 'general',
        label: '站点与工作台',
        subtitle: '站点名称、版权、运维台与巡检',
        description: '配置平台站点品牌文案、资产默认连接窗口形态与健康自动巡检周期',
        icon: SlidersHorizontal,
      },
      {
        key: 'notify',
        label: '邮件通知',
        subtitle: 'SMTP 发信、告警范围与通知模板',
        description: '配置 SMTP 邮件服务器、勾选安全与运维告警事件范围，并自定义 HTML/文本通知模板',
        icon: Mail,
      },
    ],
  },
  {
    title: '安全策略',
    items: [
      {
        key: 'security',
        label: '认证与登录安全',
        subtitle: '密码、OTP、防爆破与会话超时',
        description: '配置密码强度与有效期、全局 OTP 强制认证、防爆破锁定、Web 会话并发与资产空闲断开',
        icon: ShieldCheck,
      },
      {
        key: 'watermark',
        label: '全局安全水印',
        subtitle: '防拍照溯源水印与实时预览',
        description: '控制 Web 终端、SFTP、Web RDP 与录像回放页的动态明水印开关与字段',
        icon: Stamp,
      },
    ],
  },
  {
    title: '终端与网关',
    items: [
      {
        key: 'ssh_gateway',
        label: '原生 SSH 网关',
        subtitle: ':2222 开关、认证、横幅与端口转发',
        description: '管理原生 SSH / SFTP 网关（:2222）启停、主机密钥指纹、仅公钥认证、合规横幅与端口转发白名单',
        icon: Network,
      },
      {
        key: 'ssh',
        label: 'Web SSH 终端',
        subtitle: '主题配色、字体、缓冲与交互手感',
        description: '配置全站默认 Web 终端配色、字体、行高、光标与交互行为（新开终端实时生效）',
        icon: Terminal,
      },
      {
        key: 'rdp',
        label: 'RDP 远程桌面',
        subtitle: '画质预设、性能与排障开关',
        description: '配置全站默认 Windows RDP 画质、性能与安全参数（单台主机可按需覆盖）',
        icon: Monitor,
      },
    ],
  },
  {
    title: '存储与运维',
    items: [
      {
        key: 'storage',
        label: '录像与日志留存',
        subtitle: '存储目录与自动清理保留天数',
        description: '查看本地录像存储目录，并设置会话录像文件与审计操作日志的自动清理周期',
        icon: HardDrive,
      },
      {
        key: 'tasks',
        label: '系统定时任务',
        subtitle: '内置清理、巡检与自动备份状态',
        description: '实时查看服务端进程内运行的定时清理、健康巡检与自动备份任务，支持按需手动立即触发',
        icon: Clock,
      },
      {
        key: 'backup',
        label: '备份与恢复',
        subtitle: '加密快照、定时自动备份与恢复',
        description: '管理定时自动备份策略、手动生成加密逻辑快照，或从历史/本地 .hfbak 归档原子恢复',
        icon: DatabaseBackup,
      },
    ],
  },
  {
    title: '系统信息',
    items: [
      {
        key: 'about',
        label: '关于系统',
        subtitle: '版本、开源协议与版权声明',
        description: '查看当前部署版本、核心支持协议、安全架构与开源许可说明',
        icon: Info,
      },
    ],
  },
];

const ALL_SECTIONS = SETTINGS_NAV_GROUPS.flatMap((g) => g.items);

function parseSectionFromUrl(raw: string | null): SettingsSectionKey {
  if (
    raw === 'security' ||
    raw === 'watermark' ||
    raw === 'notify' ||
    raw === 'ssh_gateway' ||
    raw === 'ssh' ||
    raw === 'rdp' ||
    raw === 'storage' ||
    raw === 'tasks' ||
    raw === 'backup' ||
    raw === 'about'
  ) {
    return raw;
  }
  return 'general';
}

function normalizeSiteConfigPayload(cfg: SiteConfig) {
  return {
    site_name: cfg.site_name.trim() || DEFAULT_SITE_CONFIG.site_name,
    copyright: cfg.copyright.trim(),
    session_idle_timeout_secs: Math.max(0, Number(cfg.session_idle_timeout_secs) || 0),
    password_min_len: Math.min(64, Math.max(8, Number(cfg.password_min_len) || 8)),
    password_require_complex: cfg.password_require_complex,
    password_max_age_days: Math.min(3650, Math.max(0, Number(cfg.password_max_age_days) || 0)),
    password_expiry_warn_days: Math.min(
      90,
      Math.max(1, Number(cfg.password_expiry_warn_days) || 7),
    ),
    mfa_force_global: cfg.mfa_force_global,
    mfa_stepup_enabled: cfg.mfa_stepup_enabled,
    max_login_fails: Math.min(50, Math.max(0, Number(cfg.max_login_fails) || 0)),
    lock_duration_mins: Math.min(1440, Math.max(1, Number(cfg.lock_duration_mins) || 15)),
    login_session_ttl_hours: Math.min(720, Math.max(1, Number(cfg.login_session_ttl_hours) || 8)),
    login_idle_timeout_mins: Math.min(1440, Math.max(0, Number(cfg.login_idle_timeout_mins) || 0)),
    max_login_sessions_per_user: Math.min(
      50,
      Math.max(0, Number(cfg.max_login_sessions_per_user) || 0),
    ),
    login_session_kick_oldest: cfg.login_session_kick_oldest,
    console_open_mode: cfg.console_open_mode,
    login_style: cfg.login_style || DEFAULT_SITE_CONFIG.login_style,
    asset_probe_interval_mins: Math.max(0, Number(cfg.asset_probe_interval_mins) || 0),
  };
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const canUpdateSettings = useHasPerm(PERMISSIONS.SETTING_SYSTEM_UPDATE);
  const [searchParams, setSearchParams] = useSearchParams();
  const activeKey = parseSectionFromUrl(searchParams.get('tab'));

  const { data } = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiRequest<SettingsMap>('/settings'),
  });

  const serverSite = React.useMemo<SiteConfig>(
    () => ({ ...DEFAULT_SITE_CONFIG, ...data?.site_config }),
    [data?.site_config],
  );
  const serverStorage = React.useMemo<StorageConfig>(
    () => ({ ...DEFAULT_STORAGE_CONFIG, ...data?.storage_config }),
    [data?.storage_config],
  );
  const serverWatermark = React.useMemo<WatermarkConfig>(
    () => ({ ...DEFAULT_WATERMARK_CONFIG, ...data?.watermark_config }),
    [data?.watermark_config],
  );
  const serverBackup = React.useMemo<BackupScheduleConfig>(
    () => ({ ...DEFAULT_BACKUP_CONFIG, ...data?.backup_config }),
    [data?.backup_config],
  );
  const serverSsh = React.useMemo<SshGlobalConfig>(
    () => ({ ...DEFAULT_SSH_GLOBAL_CONFIG, ...data?.ssh_config }),
    [data?.ssh_config],
  );
  const serverSshGateway = React.useMemo<SshGatewayConfig>(
    () => ({ ...DEFAULT_SSH_GATEWAY_CONFIG, ...data?.ssh_gateway_config }),
    [data?.ssh_gateway_config],
  );
  const serverRdp = React.useMemo<RdpGlobalConfig>(
    () => ({ ...DEFAULT_RDP_GLOBAL_CONFIG, ...data?.rdp_config }),
    [data?.rdp_config],
  );

  const [siteCfg, setSiteCfg] = React.useState<SiteConfig>(DEFAULT_SITE_CONFIG);
  const [storageCfg, setStorageCfg] = React.useState<StorageConfig>(DEFAULT_STORAGE_CONFIG);
  const [watermarkCfg, setWatermarkCfg] = React.useState<WatermarkConfig>(DEFAULT_WATERMARK_CONFIG);
  const [backupCfg, setBackupCfg] = React.useState<BackupScheduleConfig>(DEFAULT_BACKUP_CONFIG);
  const [sshCfg, setSshCfg] = React.useState<SshGlobalConfig>(DEFAULT_SSH_GLOBAL_CONFIG);
  const [sshGwCfg, setSshGwCfg] = React.useState<SshGatewayConfig>(DEFAULT_SSH_GATEWAY_CONFIG);
  const [rdpCfg, setRdpCfg] = React.useState<RdpGlobalConfig>(DEFAULT_RDP_GLOBAL_CONFIG);

  React.useEffect(() => {
    setSiteCfg(serverSite);
  }, [serverSite]);
  React.useEffect(() => {
    setStorageCfg(serverStorage);
  }, [serverStorage]);
  React.useEffect(() => {
    setWatermarkCfg(serverWatermark);
  }, [serverWatermark]);
  React.useEffect(() => {
    setBackupCfg(serverBackup);
  }, [serverBackup]);
  React.useEffect(() => {
    setSshCfg(serverSsh);
  }, [serverSsh]);
  React.useEffect(() => {
    setSshGwCfg(serverSshGateway);
  }, [serverSshGateway]);
  React.useEffect(() => {
    setRdpCfg(serverRdp);
  }, [serverRdp]);

  const isGeneralDirty =
    siteCfg.site_name !== serverSite.site_name ||
    siteCfg.copyright !== serverSite.copyright ||
    siteCfg.console_open_mode !== serverSite.console_open_mode ||
    siteCfg.login_style !== serverSite.login_style ||
    siteCfg.asset_probe_interval_mins !== serverSite.asset_probe_interval_mins;

  const isSecurityDirty =
    siteCfg.password_min_len !== serverSite.password_min_len ||
    siteCfg.password_require_complex !== serverSite.password_require_complex ||
    siteCfg.password_max_age_days !== serverSite.password_max_age_days ||
    siteCfg.password_expiry_warn_days !== serverSite.password_expiry_warn_days ||
    siteCfg.mfa_force_global !== serverSite.mfa_force_global ||
    siteCfg.mfa_stepup_enabled !== serverSite.mfa_stepup_enabled ||
    siteCfg.max_login_fails !== serverSite.max_login_fails ||
    siteCfg.lock_duration_mins !== serverSite.lock_duration_mins ||
    siteCfg.login_session_ttl_hours !== serverSite.login_session_ttl_hours ||
    siteCfg.login_idle_timeout_mins !== serverSite.login_idle_timeout_mins ||
    siteCfg.max_login_sessions_per_user !== serverSite.max_login_sessions_per_user ||
    siteCfg.login_session_kick_oldest !== serverSite.login_session_kick_oldest ||
    siteCfg.session_idle_timeout_secs !== serverSite.session_idle_timeout_secs;

  const dirtyMap: Record<SettingsSectionKey, boolean> = {
    general: isGeneralDirty,
    security: isSecurityDirty,
    watermark: JSON.stringify(watermarkCfg) !== JSON.stringify(serverWatermark),
    notify: false,
    ssh_gateway: JSON.stringify(sshGwCfg) !== JSON.stringify(serverSshGateway),
    ssh: JSON.stringify(sshCfg) !== JSON.stringify(serverSsh),
    rdp: JSON.stringify(rdpCfg) !== JSON.stringify(serverRdp),
    storage:
      storageCfg.retention_days !== serverStorage.retention_days ||
      storageCfg.audit_log_retention_days !== serverStorage.audit_log_retention_days,
    tasks: false,
    backup: JSON.stringify(backupCfg) !== JSON.stringify(serverBackup),
    about: false,
  };

  const isActiveDirty = dirtyMap[activeKey];
  const activeMeta = ALL_SECTIONS.find((s) => s.key === activeKey) ?? ALL_SECTIONS[0]!;

  const saveMut = useMutation({
    mutationFn: async (section: SettingsSectionKey) => {
      if (section === 'general') {
        const merged: SiteConfig = {
          ...serverSite,
          site_name: siteCfg.site_name,
          copyright: siteCfg.copyright,
          console_open_mode: siteCfg.console_open_mode,
          login_style: siteCfg.login_style,
          asset_probe_interval_mins: siteCfg.asset_probe_interval_mins,
        };
        await apiRequest('/settings/site_config', {
          method: 'PUT',
          body: JSON.stringify({ value_json: normalizeSiteConfigPayload(merged) }),
        });
      } else if (section === 'security') {
        const merged: SiteConfig = {
          ...serverSite,
          password_min_len: siteCfg.password_min_len,
          password_require_complex: siteCfg.password_require_complex,
          password_max_age_days: siteCfg.password_max_age_days,
          password_expiry_warn_days: siteCfg.password_expiry_warn_days,
          mfa_force_global: siteCfg.mfa_force_global,
          mfa_stepup_enabled: siteCfg.mfa_stepup_enabled,
          max_login_fails: siteCfg.max_login_fails,
          lock_duration_mins: siteCfg.lock_duration_mins,
          login_session_ttl_hours: siteCfg.login_session_ttl_hours,
          login_idle_timeout_mins: siteCfg.login_idle_timeout_mins,
          max_login_sessions_per_user: siteCfg.max_login_sessions_per_user,
          login_session_kick_oldest: siteCfg.login_session_kick_oldest,
          session_idle_timeout_secs: siteCfg.session_idle_timeout_secs,
        };
        await apiRequest('/settings/site_config', {
          method: 'PUT',
          body: JSON.stringify({ value_json: normalizeSiteConfigPayload(merged) }),
        });
      } else if (section === 'storage') {
        await apiRequest('/settings/storage_config', {
          method: 'PUT',
          body: JSON.stringify({
            value_json: {
              recording_dir: storageCfg.recording_dir,
              retention_days: Math.max(0, Number(storageCfg.retention_days) || 0),
              audit_log_retention_days: Math.max(
                0,
                Number(storageCfg.audit_log_retention_days) || 0,
              ),
            },
          }),
        });
      } else if (section === 'watermark') {
        await apiRequest('/settings/watermark_config', {
          method: 'PUT',
          body: JSON.stringify({ value_json: watermarkCfg }),
        });
      } else if (section === 'backup') {
        await apiRequest('/settings/backup_config', {
          method: 'PUT',
          body: JSON.stringify({
            value_json: {
              enabled: backupCfg.enabled,
              interval_hours: Math.min(168, Math.max(1, Number(backupCfg.interval_hours) || 24)),
              retention_count: Math.min(90, Math.max(1, Number(backupCfg.retention_count) || 7)),
              include_audit_logs: backupCfg.include_audit_logs,
            },
          }),
        });
      } else if (section === 'ssh_gateway') {
        await apiRequest('/settings/ssh_gateway_config', {
          method: 'PUT',
          body: JSON.stringify({
            value_json: {
              enabled: sshGwCfg.enabled,
              disable_password_auth: sshGwCfg.disable_password_auth,
              login_banner: sshGwCfg.login_banner.trimEnd(),
              allow_port_forwarding: sshGwCfg.allow_port_forwarding,
              forward_allowed_targets: sshGwCfg.forward_allowed_targets.trim(),
            },
          }),
        });
      } else if (section === 'ssh') {
        await apiRequest('/settings/ssh_config', {
          method: 'PUT',
          body: JSON.stringify({ value_json: sshCfg }),
        });
      } else {
        await apiRequest('/settings/rdp_config', {
          method: 'PUT',
          body: JSON.stringify({ value_json: rdpCfg }),
        });
      }
    },
    onSuccess: (_res, section) => {
      const label = ALL_SECTIONS.find((s) => s.key === section)?.label ?? '配置';
      toast.success(`「${label}」已保存并立即生效`);
      void queryClient.invalidateQueries({ queryKey: ['settings'], refetchType: 'all' });
      notifyPublicSettingsUpdated(section === 'general' ? siteCfg.console_open_mode : undefined);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存配置失败'),
  });

  const handleResetActive = () => {
    if (activeKey === 'general') {
      setSiteCfg((prev) => ({
        ...prev,
        site_name: DEFAULT_SITE_CONFIG.site_name,
        copyright: DEFAULT_SITE_CONFIG.copyright,
        console_open_mode: DEFAULT_SITE_CONFIG.console_open_mode,
        login_style: DEFAULT_SITE_CONFIG.login_style,
        asset_probe_interval_mins: DEFAULT_SITE_CONFIG.asset_probe_interval_mins,
      }));
    } else if (activeKey === 'security') {
      setSiteCfg((prev) => ({
        ...prev,
        password_min_len: DEFAULT_SITE_CONFIG.password_min_len,
        password_require_complex: DEFAULT_SITE_CONFIG.password_require_complex,
        password_max_age_days: DEFAULT_SITE_CONFIG.password_max_age_days,
        password_expiry_warn_days: DEFAULT_SITE_CONFIG.password_expiry_warn_days,
        mfa_force_global: DEFAULT_SITE_CONFIG.mfa_force_global,
        mfa_stepup_enabled: DEFAULT_SITE_CONFIG.mfa_stepup_enabled,
        max_login_fails: DEFAULT_SITE_CONFIG.max_login_fails,
        lock_duration_mins: DEFAULT_SITE_CONFIG.lock_duration_mins,
        login_session_ttl_hours: DEFAULT_SITE_CONFIG.login_session_ttl_hours,
        login_idle_timeout_mins: DEFAULT_SITE_CONFIG.login_idle_timeout_mins,
        max_login_sessions_per_user: DEFAULT_SITE_CONFIG.max_login_sessions_per_user,
        login_session_kick_oldest: DEFAULT_SITE_CONFIG.login_session_kick_oldest,
        session_idle_timeout_secs: DEFAULT_SITE_CONFIG.session_idle_timeout_secs,
      }));
    } else if (activeKey === 'storage') {
      setStorageCfg((prev) => ({
        ...prev,
        retention_days: DEFAULT_STORAGE_CONFIG.retention_days,
        audit_log_retention_days: DEFAULT_STORAGE_CONFIG.audit_log_retention_days,
      }));
    } else if (activeKey === 'watermark') {
      setWatermarkCfg(DEFAULT_WATERMARK_CONFIG);
    } else if (activeKey === 'backup') {
      setBackupCfg(DEFAULT_BACKUP_CONFIG);
    } else if (activeKey === 'ssh_gateway') {
      setSshGwCfg(DEFAULT_SSH_GATEWAY_CONFIG);
    } else if (activeKey === 'ssh') {
      setSshCfg(DEFAULT_SSH_GLOBAL_CONFIG);
    } else {
      setRdpCfg(DEFAULT_RDP_GLOBAL_CONFIG);
    }
    toast.success('已填充推荐默认值，点击右上角「保存配置」生效');
  };

  return (
    <div className="flex h-full min-h-0 gap-7">
      {/* 中栏：宽裕舒展的无框垂直导轨（带双行摘要与左侧主色选中条，彻底区别于资产分组树） */}
      <nav
        aria-label="系统设置导航"
        className="flex w-60 shrink-0 flex-col overflow-y-auto border-r border-[hsl(var(--border))] pr-5"
      >
        <div className="pb-4 pt-1">
          <h1 className={PAGE_STYLES.title}>系统设置</h1>
          <p className={PAGE_STYLES.description}>平台全局安全基线与协议默认值</p>
        </div>

        <div className="space-y-5 pt-1">
          {SETTINGS_NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <div className="px-2.5 text-[11px] font-semibold tracking-wider text-[hsl(var(--muted-foreground))]">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = item.key === activeKey;
                const dirty = dirtyMap[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSearchParams({ tab: item.key }, { replace: true })}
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
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={cn(
                            'truncate text-sm',
                            active ? 'font-semibold' : 'font-medium',
                          )}
                        >
                          {item.label}
                        </span>
                        {dirty ? (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                            data-tooltip="有未保存修改"
                          />
                        ) : null}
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

      {/* 右栏：固定顶栏 + 独立滚动配置区 */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[hsl(var(--border))] pb-4">
          <div className="min-w-0">
            <h2 className={PAGE_STYLES.sectionTitle}>{activeMeta.label}</h2>
            <p className={PAGE_STYLES.description}>{activeMeta.description}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {isActiveDirty ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                有未保存修改
              </span>
            ) : null}
            {canUpdateSettings &&
            activeKey !== 'tasks' &&
            activeKey !== 'notify' &&
            activeKey !== 'about' ? (
              <>
                <Button variant="outline" onClick={handleResetActive} disabled={saveMut.isPending}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  恢复默认
                </Button>
                <Button
                  onClick={() => saveMut.mutate(activeKey)}
                  disabled={!isActiveDirty || saveMut.isPending}
                >
                  <Save className="h-3.5 w-3.5" />
                  {saveMut.isPending ? '保存中...' : '保存配置'}
                </Button>
              </>
            ) : null}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto py-6 pl-1 pr-2">
          {activeKey === 'general' ? (
            <GeneralSettingsPanel
              siteCfg={siteCfg}
              onSiteChange={setSiteCfg}
              disabled={!canUpdateSettings}
            />
          ) : activeKey === 'security' ? (
            <SecuritySettingsPanel
              siteCfg={siteCfg}
              onSiteChange={setSiteCfg}
              disabled={!canUpdateSettings}
            />
          ) : activeKey === 'watermark' ? (
            <WatermarkSettingsPanel
              watermarkCfg={watermarkCfg}
              siteName={siteCfg.site_name}
              onChange={setWatermarkCfg}
              disabled={!canUpdateSettings}
            />
          ) : activeKey === 'notify' ? (
            <NotifySettingsPanel disabled={!canUpdateSettings} />
          ) : activeKey === 'ssh_gateway' ? (
            <SshGatewaySettingsPanel
              gwCfg={sshGwCfg}
              onChange={setSshGwCfg}
              disabled={!canUpdateSettings}
            />
          ) : activeKey === 'ssh' ? (
            <SshSettingsPanel
              sshCfg={sshCfg}
              onChange={setSshCfg}
              disabled={!canUpdateSettings}
            />
          ) : activeKey === 'rdp' ? (
            <RdpSettingsPanel
              rdpCfg={rdpCfg}
              onChange={setRdpCfg}
              disabled={!canUpdateSettings}
            />
          ) : activeKey === 'storage' ? (
            <StorageSettingsPanel
              storageCfg={storageCfg}
              onStorageChange={setStorageCfg}
              disabled={!canUpdateSettings}
            />
          ) : activeKey === 'tasks' ? (
            <ScheduledTasksPanel canTrigger={canUpdateSettings} />
          ) : activeKey === 'backup' ? (
            <BackupSettingsPanel
              backupCfg={backupCfg}
              onChange={setBackupCfg}
              disabled={!canUpdateSettings}
            />
          ) : (
            <AboutSystemPanel />
          )}
        </div>
      </section>
    </div>
  );
}
