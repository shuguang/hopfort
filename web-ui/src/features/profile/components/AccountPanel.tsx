import { ArrowRight, Fingerprint, KeyRound, Mail, Monitor, ShieldAlert, ShieldCheck, Terminal, UserRound } from 'lucide-react';

import type { UserProfile } from '@/features/auth/auth.api';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';

export type ProfileSectionKey = 'account' | 'password' | 'mfa' | 'passkeys' | 'sessions' | 'ssh_keys';

interface AccountPanelProps {
  user: UserProfile;
  onNavigateTab: (tab: ProfileSectionKey) => void;
}

export function AccountPanel({ user, onNavigateTab }: AccountPanelProps) {
  const initial = (user.display_name || user.username || 'U').slice(0, 1).toUpperCase();

  return (
    <div className="max-w-3xl space-y-8">
      {/* 身份概览 */}
      <div className="flex flex-wrap items-center gap-5 border-b border-[hsl(var(--border))] pb-6">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[hsl(var(--primary)/0.12)] text-2xl font-bold text-[hsl(var(--primary))]">
          {initial}
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-lg font-semibold text-[hsl(var(--foreground))]">
              {user.display_name || user.username}
            </h3>
            <Badge tone={user.role_code === 'ADMIN' ? 'primary' : 'neutral'}>
              {user.role_code}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <UserRound className="h-3.5 w-3.5" />@{user.username}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Mail className="h-3.5 w-3.5" />
              {user.email || '未配置邮箱'}
            </span>
          </div>
        </div>
      </div>

      {/* 安全状态清单 */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-[hsl(var(--foreground))]">账号安全概览</h3>
        <div className="divide-y divide-[hsl(var(--border))] border-y border-[hsl(var(--border))]">
          <div className="flex items-center justify-between gap-4 py-4">
            <div className="flex items-start gap-3">
              {user.totp_enabled ? (
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
              )}
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[hsl(var(--foreground))]">
                    多因素认证（TOTP 动态口令）
                  </span>
                  <Badge tone={user.totp_enabled ? 'success' : 'warning'}>
                    {user.totp_enabled ? '已启用' : '未启用'}
                  </Badge>
                </div>
                <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                  {user.totp_enabled
                    ? `已绑定验证器 App，当前剩余 ${user.recovery_codes_remaining} 组应急恢复码`
                    : '强烈建议开启，防止密码泄露导致堡垒机账号被冒用'}
                </p>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigateTab('mfa')}>
              {user.totp_enabled ? '管理' : '去绑定'}
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 py-4">
            <div className="flex items-start gap-3">
              <Fingerprint className="mt-0.5 h-5 w-5 shrink-0 text-[hsl(var(--primary))]" />
              <div>
                <div className="text-sm font-medium text-[hsl(var(--foreground))]">
                  Passkey 密钥（Touch ID / Windows Hello）
                </div>
                <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                  绑定本机指纹、面容或硬件安全密钥，支持一键免密安全登录（需通过 localhost 或 HTTPS 域名访问）
                </p>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigateTab('passkeys')}>
              管理密钥
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 py-4">
            <div className="flex items-start gap-3">
              <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-[hsl(var(--muted-foreground))]" />
              <div>
                <div className="text-sm font-medium text-[hsl(var(--foreground))]">登录密码</div>
                <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                  建议定期更换高强度密码，修改后所有旧登录态会自动失效
                </p>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigateTab('password')}>
              修改密码
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 py-4">
            <div className="flex items-start gap-3">
              <Monitor className="mt-0.5 h-5 w-5 shrink-0 text-[hsl(var(--muted-foreground))]" />
              <div>
                <div className="text-sm font-medium text-[hsl(var(--foreground))]">
                  登录会话与在线设备
                </div>
                <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                  查看当前所有活跃浏览器会话，支持随时强制下线陌生或闲置设备
                </p>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigateTab('sessions')}>
              查看设备
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 py-4">
            <div className="flex items-start gap-3">
              <Terminal className="mt-0.5 h-5 w-5 shrink-0 text-[hsl(var(--muted-foreground))]" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[hsl(var(--foreground))]">
                    个人 SSH 公钥（:2222 原生直连）
                  </span>
                  <Badge tone="neutral">已配置 {user.ssh_public_keys.length} 把</Badge>
                </div>
                <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                  配置后可通过本地 Terminal / iTerm2 / Xshell 免密连接 HopFort SSH 网关
                </p>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigateTab('ssh_keys')}>
              管理公钥
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

