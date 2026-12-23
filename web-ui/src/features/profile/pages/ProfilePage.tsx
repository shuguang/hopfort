import { Fingerprint, KeyRound, Monitor, ShieldCheck, Terminal, UserRound } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/auth.store';
import { AccountPanel, type ProfileSectionKey } from '@/features/profile/components/AccountPanel';
import { LoginSessionsPanel } from '@/features/profile/components/LoginSessionsPanel';
import { MfaPanel } from '@/features/profile/components/MfaPanel';
import { PasskeysPanel } from '@/features/profile/components/PasskeysPanel';
import { PasswordPanel } from '@/features/profile/components/PasswordPanel';
import { SshKeysPanel } from '@/features/profile/components/SshKeysPanel';
import { PAGE_STYLES } from '@/shared/constants/page-styles';
import { cn } from '@/shared/utils/cn';

interface ProfileNavDef {
  key: ProfileSectionKey;
  label: string;
  subtitle: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PROFILE_NAV_GROUPS: Array<{ title: string; items: ProfileNavDef[] }> = [
  {
    title: '账号信息',
    items: [
      {
        key: 'account',
        label: '基本资料',
        subtitle: '账号身份与安全状态概览',
        description: '查看当前登录身份、角色权限与账号安全防护状态',
        icon: UserRound,
      },
      {
        key: 'password',
        label: '登录密码',
        subtitle: '修改密码与强度校验',
        description: '定期更新高强度登录密码，修改后所有旧登录态会自动失效',
        icon: KeyRound,
      },
    ],
  },
  {
    title: '安全认证',
    items: [
      {
        key: 'mfa',
        label: 'OTP 动态口令',
        subtitle: 'TOTP 扫码绑定与应急恢复码',
        description: '绑定手机验证器动态口令、管理一次性应急恢复码或安全停用 OTP',
        icon: ShieldCheck,
      },
      {
        key: 'passkeys',
        label: 'Passkey 密钥',
        subtitle: 'Touch ID / Windows Hello 免密登录',
        description: '绑定本机指纹、面容或硬件安全密钥（WebAuthn / FIDO2），支持一键免密安全登录',
        icon: Fingerprint,
      },
      {
        key: 'sessions',
        label: '登录会话与设备',
        subtitle: '查看在线设备并远程下线',
        description: '实时管理您当前的全部 Web 浏览器登录会话，支持单设备强制下线',
        icon: Monitor,
      },
      {
        key: 'ssh_keys',
        label: 'SSH 公钥与直连',
        subtitle: ':2222 原生客户端免密配置',
        description: '管理个人 OpenSSH 公钥，免密接入 HopFort :2222 原生 SSH 网关',
        icon: Terminal,
      },
    ],
  },
];

const ALL_PROFILE_SECTIONS = PROFILE_NAV_GROUPS.flatMap((g) => g.items);

function parseProfileTab(raw: string | null): ProfileSectionKey {
  if (
    raw === 'password' ||
    raw === 'mfa' ||
    raw === 'passkeys' ||
    raw === 'sessions' ||
    raw === 'ssh_keys'
  ) {
    return raw;
  }
  return 'account';
}

export function ProfilePage() {
  const user = useAuthStore((s) => s.user);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const [searchParams, setSearchParams] = useSearchParams();
  const activeKey = parseProfileTab(searchParams.get('tab'));

  const activeMeta =
    ALL_PROFILE_SECTIONS.find((s) => s.key === activeKey) ?? ALL_PROFILE_SECTIONS[0]!;

  const handleSelectTab = (tab: ProfileSectionKey) => {
    setSearchParams({ tab }, { replace: true });
  };

  if (!user) return null;

  return (
    <div className="flex h-full min-h-0 gap-7">
      {/* 中栏：参照系统设置页的宽裕无框垂直导轨 */}
      <nav
        aria-label="个人中心导航"
        className="flex w-60 shrink-0 flex-col overflow-y-auto border-r border-[hsl(var(--border))] pr-5"
      >
        <div className="pb-4 pt-1">
          <h1 className={PAGE_STYLES.title}>个人中心</h1>
          <p className={PAGE_STYLES.description}>账号资料、密码与多因素安全设置</p>
        </div>

        <div className="space-y-5 pt-1">
          {PROFILE_NAV_GROUPS.map((group) => (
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
                    onClick={() => handleSelectTab(item.key)}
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
                        {item.key === 'mfa' && !user.totp_enabled ? (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                            data-tooltip="建议启用多因素认证"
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

      {/* 右栏：固定顶栏 + 独立滚动内容区 */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[hsl(var(--border))] pb-4">
          <div className="min-w-0">
            <h2 className={PAGE_STYLES.sectionTitle}>{activeMeta.label}</h2>
            <p className={PAGE_STYLES.description}>{activeMeta.description}</p>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto py-6 pl-1 pr-2">
          {activeKey === 'account' ? (
            <AccountPanel user={user} onNavigateTab={handleSelectTab} />
          ) : activeKey === 'password' ? (
            <PasswordPanel user={user} />
          ) : activeKey === 'mfa' ? (
            <MfaPanel user={user} onRefreshUser={bootstrap} />
          ) : activeKey === 'passkeys' ? (
            <PasskeysPanel />
          ) : activeKey === 'sessions' ? (
            <LoginSessionsPanel />
          ) : (
            <SshKeysPanel user={user} onRefreshUser={bootstrap} />
          )}
        </div>
      </section>
    </div>
  );
}

