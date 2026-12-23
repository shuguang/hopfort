import { ArrowLeft, ArrowRight, Check, Copy, Fingerprint, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import * as React from 'react';
import { useNavigate } from 'react-router-dom';

import { ApiError } from '@/api/client';
import { authApi, type UserProfile } from '@/features/auth/auth.api';
import { LoginMotion } from '@/features/auth/components/LoginMotion';
import { LoginStylePicker } from '@/features/auth/components/LoginStylePicker';
import { useAuthStore } from '@/features/auth/auth.store';
import { BrandMark } from '@/shared/components/BrandMark';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { PasswordStrengthMeter } from '@/shared/components/PasswordStrengthMeter';
import { QrCodeBox } from '@/shared/components/QrCodeBox';
import { RecoveryCodesCard } from '@/shared/components/RecoveryCodesCard';
import { APP_BRAND_CN, APP_NAME, APP_TAGLINE } from '@/shared/constants/defaults';
import { LOGIN_STYLE_KEY, resolveLoginStyle } from '@/shared/constants/login-styles';
import {
  DEFAULT_PUBLIC_SETTINGS,
  formatCopyrightText,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import { toast } from '@/shared/stores/toast.store';
import { evaluatePasswordStrength } from '@/shared/utils/passwordStrength';
import {
  buildLocalhostEquivalentUrl,
  isLoopbackIpHost,
  isPasskeyBrowserSupported,
  runPasskeyAuthentication,
} from '@/shared/utils/webauthn';

import './login.css';

interface PendingMfaEnroll {
  ticket: string;
  secretBase32: string;
  otpauthUrl: string;
}

interface PendingPwdReset {
  ticket: string;
  reason: string;
}

interface EnrolledSession {
  user: UserProfile;
  recoveryCodes: string[];
}

function useLoginStyle(serverDefaultStyleId: string) {
  const [userPickedId, setUserPickedId] = React.useState<string | null>(() => {
    try {
      return window.localStorage.getItem(LOGIN_STYLE_KEY);
    } catch {
      return null;
    }
  });

  const style = React.useMemo(
    () => resolveLoginStyle(userPickedId, serverDefaultStyleId),
    [userPickedId, serverDefaultStyleId],
  );

  function selectStyle(id: string) {
    const next = resolveLoginStyle(id, serverDefaultStyleId);
    setUserPickedId(next.id);
    try {
      window.localStorage.setItem(LOGIN_STYLE_KEY, next.id);
    } catch {
      // 浏览器禁用存储时仍可在当前页面切换。
    }
  }

  return { style, selectStyle };
}

export function LoginPage() {
  const navigate = useNavigate();
  const setUser = useAuthStore((s) => s.setUser);
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const { style, selectStyle } = useLoginStyle(publicSettings.login_style);
  const siteName = publicSettings.site_name || APP_NAME;

  React.useEffect(() => {
    document.title = `登录 - ${siteName}`;
  }, [siteName]);

  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [totpCode, setTotpCode] = React.useState('');
  const [needTotp, setNeedTotp] = React.useState(false);
  const [pendingEnroll, setPendingEnroll] = React.useState<PendingMfaEnroll | null>(null);
  const [enrollCode, setEnrollCode] = React.useState('');
  const [enrollError, setEnrollError] = React.useState<string | undefined>(undefined);
  const [enrolledSession, setEnrolledSession] = React.useState<EnrolledSession | null>(null);
  const [pendingPwdReset, setPendingPwdReset] = React.useState<PendingPwdReset | null>(null);
  const [resetNewPwd, setResetNewPwd] = React.useState('');
  const [resetConfirmPwd, setResetConfirmPwd] = React.useState('');
  const [resetPwdErrors, setResetPwdErrors] = React.useState<{
    newPwd?: string;
    confirmPwd?: string;
  }>({});
  const [copiedSecret, setCopiedSecret] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<{
    username?: string;
    password?: string;
    totpCode?: string;
  }>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [passkeyLoading, setPasskeyLoading] = React.useState(false);

  const handlePasskeyLogin = async () => {
    if (isLoopbackIpHost()) {
      window.location.href = buildLocalhostEquivalentUrl();
      return;
    }
    if (!isPasskeyBrowserSupported()) {
      toast.error('当前浏览器不支持 Passkey 登录');
      return;
    }
    setPasskeyLoading(true);
    try {
      const startRes = await authApi.startPasskeyLogin(username.trim() || undefined);
      const credential = await runPasskeyAuthentication(startRes.options);
      const res = await authApi.finishPasskeyLogin(startRes.challenge_id, credential);
      if (res.user) {
        setUser(res.user);
        navigate('/workbench', { replace: true });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        toast.error('已取消或超时未完成设备指纹/面容验证');
      } else if (err instanceof Error) {
        toast.error(err.message);
      } else {
        toast.error('Passkey 登录失败，请重试');
      }
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: { username?: string; password?: string; totpCode?: string } = {};
    if (!username.trim()) errs.username = '请输入登录用户名';
    if (!password) errs.password = '请输入登录密码';
    if (needTotp && !totpCode.trim()) errs.totpCode = '请输入 6 位动态码或 8 位应急恢复码';
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await authApi.login({
        username: username.trim(),
        password,
        totp_code: needTotp ? totpCode.trim() : undefined,
      });
      if (res.mfa_enroll_required && res.enroll_ticket && res.otpauth_url && res.secret_base32) {
        setPendingEnroll({
          ticket: res.enroll_ticket,
          secretBase32: res.secret_base32,
          otpauthUrl: res.otpauth_url,
        });
        setEnrollCode('');
        setEnrollError(undefined);
        return;
      }
      if (res.password_change_required && res.pwd_reset_ticket) {
        setPendingPwdReset({
          ticket: res.pwd_reset_ticket,
          reason: res.password_change_reason || '您的登录密码已过期，请设置新密码后继续登录',
        });
        setResetNewPwd('');
        setResetConfirmPwd('');
        setResetPwdErrors({});
        return;
      }
      if (res.user) {
        setUser(res.user);
        navigate('/workbench', { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'MFA_REQUIRED') {
          setNeedTotp(true);
          setFieldErrors({ totpCode: '请输入验证器 6 位动态码，或使用 8 位应急恢复码' });
          return;
        }
        if (err.code === 'INVALID_MFA_CODE') {
          setNeedTotp(true);
          setFieldErrors({ totpCode: err.message || '动态验证码或应急恢复码不正确' });
          return;
        }
        if (err.code === 'UNAUTHORIZED') {
          setFieldErrors({ password: err.message || '用户名或密码错误' });
          return;
        }
        if (
          err.code === 'ACCOUNT_LOCKED' ||
          err.code === 'ACCOUNT_DISABLED' ||
          err.code === 'ACCOUNT_EXPIRED'
        ) {
          setFieldErrors({ username: err.message });
          return;
        }
        toast.error(err.message);
      } else if (err instanceof Error) {
        toast.error(err.message);
      } else {
        toast.error('登录失败，请稍后重试');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEnroll) return;
    const cleaned = enrollCode.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setEnrollError('请输入验证器 App 中显示的 6 位数字动态码');
      return;
    }
    setEnrollError(undefined);
    setSubmitting(true);
    try {
      const res = await authApi.completeMfaEnroll(pendingEnroll.ticket, cleaned);
      setPendingEnroll(null);
      setEnrolledSession({
        user: res.user,
        recoveryCodes: res.recovery_codes,
      });
      toast.success('MFA 绑定成功，请保存应急恢复码后进入系统');
    } catch (err) {
      if (err instanceof Error) {
        setEnrollError(err.message);
      } else {
        setEnrollError('绑定失败，请重试');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompletePwdReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPwdReset) return;
    const minLen = publicSettings.password_min_len || 8;
    const requireComplex = publicSettings.password_require_complex;
    const errs: { newPwd?: string; confirmPwd?: string } = {};
    const check = evaluatePasswordStrength(
      resetNewPwd,
      { minLen, requireComplex },
      '新密码',
      username.trim(),
    );
    if (!resetNewPwd) {
      errs.newPwd = '请输入新密码';
    } else if (!check.valid) {
      errs.newPwd = check.errorMessage;
    }
    if (!resetConfirmPwd) {
      errs.confirmPwd = '请再次输入新密码以确认';
    } else if (resetNewPwd && resetConfirmPwd !== resetNewPwd) {
      errs.confirmPwd = '两次输入的新密码不一致';
    }
    if (Object.keys(errs).length > 0) {
      setResetPwdErrors(errs);
      return;
    }
    setResetPwdErrors({});
    setSubmitting(true);
    try {
      const res = await authApi.completeExpiredPasswordReset(
        pendingPwdReset.ticket,
        resetNewPwd,
      );
      if (res.user) {
        toast.success('密码已更新并登录成功');
        setUser(res.user);
        navigate('/workbench', { replace: true });
      }
    } catch (err) {
      if (err instanceof Error) {
        setResetPwdErrors({ newPwd: err.message });
      } else {
        setResetPwdErrors({ newPwd: '密码更新失败，请重试' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopySecret = async () => {
    if (!pendingEnroll) return;
    try {
      await navigator.clipboard.writeText(pendingEnroll.secretBase32);
      setCopiedSecret(true);
      toast.success('Base32 密钥已复制');
      window.setTimeout(() => setCopiedSecret(false), 1800);
    } catch {
      toast.error('复制失败');
    }
  };

  const brand = (
    <div className="login-brand">
      <BrandMark />
      <span data-tooltip={siteName}>{siteName}</span>
      <strong>{APP_BRAND_CN}</strong>
    </div>
  );

  return (
    <main className="login-scene" data-style={style.id} data-layout={style.layout}>
      <LoginMotion styleId={style.id} />
      <LoginStylePicker value={style.id} onChange={selectStyle} />
      <div className="login-content">
        <div className="login-intro">
          {brand}
          <div className="login-summary">
            <p>{APP_TAGLINE}</p>
            <span>统一资产访问、权限管理与会话审计</span>
          </div>
        </div>

        {enrolledSession ? (
          <div className="w-[min(440px,90%)] space-y-4 rounded-xl bg-white/95 p-6 text-slate-900 shadow-lg backdrop-blur-sm">
            <div className="flex items-center gap-2 text-base font-semibold">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              多因素认证绑定完成
            </div>
            <RecoveryCodesCard
              codes={enrolledSession.recoveryCodes}
              username={enrolledSession.user.username}
              compact
              dismissLabel="我已妥善保存，进入系统"
              onDismiss={() => {
                setUser(enrolledSession.user);
                navigate('/workbench', { replace: true });
              }}
            />
          </div>
        ) : pendingEnroll ? (
          <form onSubmit={(e) => void handleCompleteEnroll(e)} noValidate>
            <div className="login-title">
              <BrandMark />
              <h1>首次绑定多因素认证</h1>
              <p>安全策略要求开启 TOTP 动态口令，请用手机验证器扫码完成绑定</p>
            </div>

            <div className="flex flex-col items-center gap-2.5">
              <QrCodeBox value={pendingEnroll.otpauthUrl} size={172} />
              <button
                type="button"
                onClick={() => void handleCopySecret()}
                className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[hsl(var(--border))] bg-white/90 px-2.5 py-1 font-mono text-[11px] text-slate-700 hover:bg-slate-50"
              >
                <span className="truncate">{pendingEnroll.secretBase32}</span>
                {copiedSecret ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                )}
              </button>
            </div>

            <FormFieldRow
              id="login-enroll-code"
              label="6 位动态验证码"
              required
              error={enrollError}
            >
              <Input
                id="login-enroll-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                invalid={Boolean(enrollError)}
                value={enrollCode}
                onChange={(e) => {
                  setEnrollCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                  if (enrollError) setEnrollError(undefined);
                }}
                placeholder="输入验证器显示的 6 位数字"
                className="font-mono tracking-[0.22em]"
              />
            </FormFieldRow>

            <Button type="submit" className="login-submit" disabled={submitting}>
              {submitting ? '校验中...' : '绑定并登录'}
              <ArrowRight aria-hidden="true" />
            </Button>

            <button
              type="button"
              onClick={() => {
                setPendingEnroll(null);
                setEnrollCode('');
                setEnrollError(undefined);
              }}
              className="inline-flex items-center justify-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回账号密码登录
            </button>
          </form>
        ) : pendingPwdReset ? (
          <form onSubmit={(e) => void handleCompletePwdReset(e)} noValidate>
            <div className="login-title">
              <BrandMark />
              <h1>设置新的登录密码</h1>
              <p>{pendingPwdReset.reason}</p>
            </div>

            <FormFieldRow
              id="login-reset-new-pwd"
              label="新密码"
              required
              error={resetPwdErrors.newPwd}
            >
              <div className="login-field">
                <LockKeyhole aria-hidden="true" />
                <Input
                  id="login-reset-new-pwd"
                  type="password"
                  autoComplete="new-password"
                  invalid={Boolean(resetPwdErrors.newPwd)}
                  value={resetNewPwd}
                  onChange={(e) => {
                    setResetNewPwd(e.target.value);
                    if (resetPwdErrors.newPwd) {
                      setResetPwdErrors((p) => ({ ...p, newPwd: undefined }));
                    }
                  }}
                  placeholder={`至少 ${publicSettings.password_min_len || 8} 位`}
                />
              </div>
              <PasswordStrengthMeter
                password={resetNewPwd}
                minLen={publicSettings.password_min_len || 8}
                requireComplex={publicSettings.password_require_complex}
                username={username.trim()}
              />
            </FormFieldRow>

            <FormFieldRow
              id="login-reset-confirm-pwd"
              label="确认新密码"
              required
              error={resetPwdErrors.confirmPwd}
            >
              <div className="login-field">
                <LockKeyhole aria-hidden="true" />
                <Input
                  id="login-reset-confirm-pwd"
                  type="password"
                  autoComplete="new-password"
                  invalid={Boolean(resetPwdErrors.confirmPwd)}
                  value={resetConfirmPwd}
                  onChange={(e) => {
                    setResetConfirmPwd(e.target.value);
                    if (resetPwdErrors.confirmPwd) {
                      setResetPwdErrors((p) => ({ ...p, confirmPwd: undefined }));
                    }
                  }}
                  placeholder="再次输入新密码"
                />
              </div>
            </FormFieldRow>

            <Button type="submit" className="login-submit" disabled={submitting}>
              {submitting ? '更新中...' : '保存新密码并登录'}
              <ArrowRight aria-hidden="true" />
            </Button>

            <button
              type="button"
              onClick={() => {
                setPendingPwdReset(null);
                setResetNewPwd('');
                setResetConfirmPwd('');
                setResetPwdErrors({});
              }}
              className="inline-flex items-center justify-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回账号密码登录
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} noValidate>
            <div className="login-title">
              <BrandMark />
              <h1>{style.heading ?? `${siteName} ${APP_BRAND_CN}`}</h1>
              <p>
                {style.layout === 'card' || style.layout === 'panel'
                  ? '使用你的运维账号登录'
                  : APP_TAGLINE}
              </p>
            </div>
            <FormFieldRow id="login-username" label="用户名" required error={fieldErrors.username}>
              <div className="login-field">
                <UserRound aria-hidden="true" />
                <Input
                  id="login-username"
                  autoComplete="username"
                  invalid={Boolean(fieldErrors.username)}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (fieldErrors.username) {
                      setFieldErrors((prev) => ({ ...prev, username: undefined }));
                    }
                  }}
                  placeholder="输入登录用户名"
                />
              </div>
            </FormFieldRow>

            <FormFieldRow id="login-password" label="密码" required error={fieldErrors.password}>
              <div className="login-field">
                <LockKeyhole aria-hidden="true" />
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  invalid={Boolean(fieldErrors.password)}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((prev) => ({ ...prev, password: undefined }));
                    }
                  }}
                  placeholder="输入登录密码"
                />
              </div>
            </FormFieldRow>

            {needTotp ? (
              <FormFieldRow
                id="login-totp"
                label="TOTP 动态码 / 应急恢复码"
                required
                error={fieldErrors.totpCode}
              >
                <Input
                  id="login-totp"
                  autoComplete="one-time-code"
                  maxLength={12}
                  invalid={Boolean(fieldErrors.totpCode)}
                  value={totpCode}
                  onChange={(e) => {
                    setTotpCode(e.target.value);
                    if (fieldErrors.totpCode) {
                      setFieldErrors((prev) => ({ ...prev, totpCode: undefined }));
                    }
                  }}
                  placeholder="6 位动态码或 8 位恢复码（XXXX-XXXX）"
                  className="font-mono"
                />
              </FormFieldRow>
            ) : null}

            <Button type="submit" className="login-submit" disabled={submitting || passkeyLoading}>
              {submitting ? '登录中...' : '登录'}
              <ArrowRight aria-hidden="true" />
            </Button>

            {isPasskeyBrowserSupported() ? (
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full justify-center gap-2 text-sm font-medium"
                disabled={submitting || passkeyLoading}
                onClick={() => void handlePasskeyLogin()}
              >
                <Fingerprint className="h-4 w-4 text-[hsl(var(--primary))]" />
                {passkeyLoading
                  ? '请在设备上验证指纹/面容...'
                  : isLoopbackIpHost()
                    ? '切换至 localhost 使用 Passkey 登录'
                    : '使用 Passkey 登录（指纹 / 面容）'}
              </Button>
            ) : null}
          </form>
        )}
      </div>
      <footer>
        {publicSettings.copyright?.trim()
          ? `${publicSettings.copyright.trim()} · 仅限授权用户访问`
          : `${formatCopyrightText(publicSettings)} · 仅限授权用户访问`}
      </footer>
    </main>
  );
}
