import { Check, Copy, KeyRound, RefreshCw, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react';
import * as React from 'react';

import { authApi, type TotpSetupResponse, type UserProfile } from '@/features/auth/auth.api';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { QrCodeBox } from '@/shared/components/QrCodeBox';
import { RecoveryCodesCard } from '@/shared/components/RecoveryCodesCard';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';

interface MfaPanelProps {
  user: UserProfile;
  onRefreshUser: () => Promise<void>;
}

export function MfaPanel({ user, onRefreshUser }: MfaPanelProps) {
  const [setupData, setSetupData] = React.useState<TotpSetupResponse | null>(null);
  const [startingSetup, setStartingSetup] = React.useState(false);
  const [confirmCode, setConfirmCode] = React.useState('');
  const [confirmError, setConfirmError] = React.useState<string | undefined>(undefined);
  const [confirming, setConfirming] = React.useState(false);
  const [copiedSecret, setCopiedSecret] = React.useState(false);

  // 新生成的 8 组一次性应急恢复码
  const [freshRecoveryCodes, setFreshRecoveryCodes] = React.useState<string[] | null>(null);

  // 已启用状态下的二级操作：重生成恢复码 / 停用 MFA
  const [activeAction, setActiveAction] = React.useState<'none' | 'regenerate' | 'disable'>('none');
  const [actionCode, setActionCode] = React.useState('');
  const [actionError, setActionError] = React.useState<string | undefined>(undefined);
  const [actionLoading, setActionLoading] = React.useState(false);

  const handleStartSetup = async () => {
    setStartingSetup(true);
    try {
      const res = await authApi.setupTotp();
      setSetupData(res);
      setConfirmCode('');
      setConfirmError(undefined);
    } catch (err) {
      toast.error(formatApiError(err, '初始化 TOTP 密钥失败'));
    } finally {
      setStartingSetup(false);
    }
  };

  const handleCopySecret = async () => {
    if (!setupData) return;
    try {
      await navigator.clipboard.writeText(setupData.secret_base32);
      setCopiedSecret(true);
      toast.success('Base32 密钥已复制');
      window.setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      toast.error('复制失败，请手动选中复制');
    }
  };

  const handleConfirmSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = confirmCode.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setConfirmError('请输入验证器 App 中显示的 6 位数字动态码');
      return;
    }
    setConfirmError(undefined);
    setConfirming(true);
    try {
      const res = await authApi.confirmTotp(cleaned);
      setSetupData(null);
      setConfirmCode('');
      setFreshRecoveryCodes(res.recovery_codes);
      await onRefreshUser();
      toast.success('TOTP 多因素认证已启用，请妥善保存应急恢复码');
    } catch (err) {
      const msg = formatApiError(err, '校验动态码失败');
      setConfirmError(msg);
    } finally {
      setConfirming(false);
    }
  };

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = actionCode.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setActionError('请输入当前 6 位动态验证码');
      return;
    }
    setActionError(undefined);
    setActionLoading(true);
    try {
      const res = await authApi.regenerateRecoveryCodes(cleaned);
      setFreshRecoveryCodes(res.recovery_codes);
      setActiveAction('none');
      setActionCode('');
      await onRefreshUser();
      toast.success('已重新生成 8 组应急恢复码，旧恢复码已作废');
    } catch (err) {
      setActionError(formatApiError(err, '验证失败'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = actionCode.trim();
    if (!cleaned) {
      setActionError('请输入 6 位动态码或 8 位应急恢复码');
      return;
    }
    setActionError(undefined);
    setActionLoading(true);
    try {
      await authApi.disableTotp(cleaned);
      setActiveAction('none');
      setActionCode('');
      setFreshRecoveryCodes(null);
      await onRefreshUser();
      toast.success('已停用 TOTP 多因素认证');
    } catch (err) {
      setActionError(formatApiError(err, '验证失败，无法停用'));
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      {/* 一次性应急恢复码提示卡 */}
      {freshRecoveryCodes ? (
        <RecoveryCodesCard
          codes={freshRecoveryCodes}
          username={user.username}
          onDismiss={() => setFreshRecoveryCodes(null)}
        />
      ) : null}

      {/* 状态一：未启用且未开始向导 */}
      {!user.totp_enabled && !setupData ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[hsl(var(--border))] pb-6">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]">
                <Smartphone className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-[hsl(var(--foreground))]">
                    TOTP 动态口令认证
                  </h3>
                  <Badge tone="neutral">未启用</Badge>
                </div>
                <p className="max-w-xl text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
                  基于 RFC 6238 标准时间同步一次性密码。开启后，登录 Web 控制台或命中强制 MFA
                  策略时需额外输入手机验证器生成的 6 位动态码，同时会为您签发 8 组一次性应急恢复码。
                </p>
              </div>
            </div>
            <Button disabled={startingSetup} onClick={() => void handleStartSetup()}>
              <ShieldCheck className="h-4 w-4" />
              {startingSetup ? '正在生成...' : '开始绑定 TOTP'}
            </Button>
          </div>

          <div className="space-y-2 text-xs text-[hsl(var(--muted-foreground))]">
            <p className="font-medium text-[hsl(var(--foreground))]">支持的主流验证器 App：</p>
            <p>
              Google Authenticator · Microsoft Authenticator · 1Password · Authy · Apple iOS
              内置「密码」· 腾讯身份验证器
            </p>
          </div>
        </div>
      ) : null}

      {/* 状态二：正在扫码绑定向导 */}
      {!user.totp_enabled && setupData ? (
        <div className="grid gap-8 md:grid-cols-[auto_1fr]">
          {/* 左列：离线二维码 + 手动 Base32 密钥 */}
          <div className="flex flex-col items-center gap-3">
            <QrCodeBox value={setupData.otpauth_url} size={196} />
            <div className="w-full max-w-[224px] space-y-1.5 text-center">
              <div className="text-[11px] text-[hsl(var(--muted-foreground))]">
                无法扫码？可手动输入密钥：
              </div>
              <button
                type="button"
                onClick={() => void handleCopySecret()}
                className="inline-flex w-full items-center justify-between gap-1.5 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-2.5 py-1.5 font-mono text-[11px] text-[hsl(var(--foreground))] transition-colors hover:bg-[hsl(var(--muted))]"
              >
                <span className="truncate">{setupData.secret_base32}</span>
                {copiedSecret ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" />
                )}
              </button>
            </div>
          </div>

          {/* 右列：三步引导 + 6 位动态码确认 */}
          <form onSubmit={(e) => void handleConfirmSetup(e)} noValidate className="space-y-5">
            <ol className="space-y-3 text-sm">
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary)/0.12)] text-xs font-semibold text-[hsl(var(--primary))]">
                  1
                </span>
                <div>
                  <div className="font-medium text-[hsl(var(--foreground))]">打开验证器 App</div>
                  <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                    在手机上打开 Google Authenticator、Microsoft Authenticator、1Password 或 iOS
                    密码。
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary)/0.12)] text-xs font-semibold text-[hsl(var(--primary))]">
                  2
                </span>
                <div>
                  <div className="font-medium text-[hsl(var(--foreground))]">扫描左侧二维码</div>
                  <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                    添加成功后，验证器每 30 秒会自动刷新一组 6 位动态数字。
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary)/0.12)] text-xs font-semibold text-[hsl(var(--primary))]">
                  3
                </span>
                <div>
                  <div className="font-medium text-[hsl(var(--foreground))]">输入 6 位动态码完成校验</div>
                  <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                    校验通过后将自动启用 MFA 并生成 8 组一次性应急恢复码。
                  </p>
                </div>
              </li>
            </ol>

            <div className="max-w-xs pt-1">
              <FormFieldRow id="mfa-confirm-code" label="6 位动态验证码" required error={confirmError}>
                <Input
                  id="mfa-confirm-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  invalid={Boolean(confirmError)}
                  value={confirmCode}
                  onChange={(e) => {
                    setConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (confirmError) setConfirmError(undefined);
                  }}
                  placeholder="例如 123456"
                  className="font-mono tracking-[0.25em]"
                />
              </FormFieldRow>
            </div>

            <div className="flex items-center gap-2.5">
              <Button type="submit" disabled={confirming}>
                <ShieldCheck className="h-4 w-4" />
                {confirming ? '校验中...' : '确认启用'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={confirming}
                onClick={() => {
                  setSetupData(null);
                  setConfirmCode('');
                  setConfirmError(undefined);
                }}
              >
                取消
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* 状态三：已启用 MFA */}
      {user.totp_enabled ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[hsl(var(--border))] pb-6">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-[hsl(var(--foreground))]">
                    TOTP 动态口令已启用
                  </h3>
                  <Badge tone="success">已保护</Badge>
                </div>
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  登录 Web 控制台时将校验 6 位动态口令；若手机遗失可使用应急恢复码或联系管理员重置。
                </p>
              </div>
            </div>
          </div>

          {/* 应急恢复码管理行 */}
          <div className="divide-y divide-[hsl(var(--border))] border-b border-[hsl(var(--border))]">
            <div className="space-y-4 pb-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
                  <div>
                    <div className="flex items-center gap-2 text-sm font-medium text-[hsl(var(--foreground))]">
                      <span>应急恢复码</span>
                      <Badge tone={user.recovery_codes_remaining <= 2 ? 'warning' : 'neutral'}>
                        剩余 {user.recovery_codes_remaining} / 8 组
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                      每组恢复码仅可使用一次。如遗失或剩余不足，可验证当前动态码后重新生成（旧恢复码立即作废）。
                    </p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setActiveAction((prev) => (prev === 'regenerate' ? 'none' : 'regenerate'));
                    setActionCode('');
                    setActionError(undefined);
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新生成
                </Button>
              </div>

              {activeAction === 'regenerate' ? (
                <form
                  onSubmit={(e) => void handleRegenerateCodes(e)}
                  noValidate
                  className="ml-7 max-w-sm space-y-3 rounded-lg bg-[hsl(var(--muted)/0.4)] p-4"
                >
                  <FormFieldRow
                    id="mfa-regen-code"
                    label="验证当前 6 位动态码"
                    required
                    error={actionError}
                  >
                    <Input
                      id="mfa-regen-code"
                      inputMode="numeric"
                      maxLength={6}
                      invalid={Boolean(actionError)}
                      value={actionCode}
                      onChange={(e) => {
                        setActionCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                        if (actionError) setActionError(undefined);
                      }}
                      placeholder="输入 6 位动态码"
                      className="font-mono tracking-[0.2em]"
                    />
                  </FormFieldRow>
                  <div className="flex items-center gap-2">
                    <Button type="submit" size="sm" disabled={actionLoading}>
                      {actionLoading ? '生成中...' : '确认重新生成'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setActiveAction('none');
                        setActionCode('');
                        setActionError(undefined);
                      }}
                    >
                      取消
                    </Button>
                  </div>
                </form>
              ) : null}
            </div>

            {/* 停用 MFA 行 */}
            <div className="space-y-4 py-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldOff className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--destructive))]" />
                  <div>
                    <div className="text-sm font-medium text-[hsl(var(--foreground))]">
                      停用多因素认证
                    </div>
                    <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                      停用后将清除已绑定的密钥与所有剩余恢复码，仅凭密码即可登录（若系统已启用全局强制 MFA，将禁止自行停用）。
                    </p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-[hsl(var(--destructive))] hover:bg-[hsl(var(--destructive)/0.08)]"
                  onClick={() => {
                    setActiveAction((prev) => (prev === 'disable' ? 'none' : 'disable'));
                    setActionCode('');
                    setActionError(undefined);
                  }}
                >
                  停用 MFA
                </Button>
              </div>

              {activeAction === 'disable' ? (
                <form
                  onSubmit={(e) => void handleDisableMfa(e)}
                  noValidate
                  className="ml-7 max-w-sm space-y-3 rounded-lg border border-[hsl(var(--destructive)/0.25)] bg-[hsl(var(--destructive)/0.04)] p-4"
                >
                  <FormFieldRow
                    id="mfa-disable-code"
                    label="输入 6 位动态码或应急恢复码以确认停用"
                    required
                    error={actionError}
                  >
                    <Input
                      id="mfa-disable-code"
                      maxLength={12}
                      invalid={Boolean(actionError)}
                      value={actionCode}
                      onChange={(e) => {
                        setActionCode(e.target.value);
                        if (actionError) setActionError(undefined);
                      }}
                      placeholder="6 位动态码 或 XXXX-XXXX"
                      className="font-mono"
                    />
                  </FormFieldRow>
                  <div className="flex items-center gap-2">
                    <Button
                      type="submit"
                      variant="destructive"
                      size="sm"
                      disabled={actionLoading}
                    >
                      {actionLoading ? '处理中...' : '确认停用 MFA'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setActiveAction('none');
                        setActionCode('');
                        setActionError(undefined);
                      }}
                    >
                      取消
                    </Button>
                  </div>
                </form>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

