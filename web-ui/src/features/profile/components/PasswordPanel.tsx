import { Save } from 'lucide-react';
import * as React from 'react';
import { useNavigate } from 'react-router-dom';

import { AUTH_TOKEN_STORAGE_KEY } from '@/api/client';
import { authApi, type UserProfile } from '@/features/auth/auth.api';
import { useAuthStore } from '@/features/auth/auth.store';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { PasswordStrengthMeter } from '@/shared/components/PasswordStrengthMeter';
import { DEFAULT_PUBLIC_SETTINGS, usePublicSettings } from '@/shared/hooks/usePublicSettings';
import { useStepupStore } from '@/shared/stores/stepup.store';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';
import { evaluatePasswordStrength } from '@/shared/utils/passwordStrength';

interface PasswordPanelProps {
  user: UserProfile;
}

export function PasswordPanel({ user }: PasswordPanelProps) {
  const navigate = useNavigate();
  const setUser = useAuthStore((s) => s.setUser);
  const clearStepup = useStepupStore((s) => s.clearStepup);
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const pwdMinLen = publicSettings.password_min_len || 8;
  const pwdRequireComplex = publicSettings.password_require_complex;

  const [oldPwd, setOldPwd] = React.useState('');
  const [newPwd, setNewPwd] = React.useState('');
  const [confirmPwd, setConfirmPwd] = React.useState('');
  const [errors, setErrors] = React.useState<{
    oldPwd?: string;
    newPwd?: string;
    confirmPwd?: string;
  }>({});
  const [saving, setSaving] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrs: { oldPwd?: string; newPwd?: string; confirmPwd?: string } = {};
    if (!oldPwd) {
      nextErrs.oldPwd = '请输入当前登录密码';
    }
    const check = evaluatePasswordStrength(
      newPwd,
      { minLen: pwdMinLen, requireComplex: pwdRequireComplex },
      '新密码',
      user.username,
    );
    if (!newPwd) {
      nextErrs.newPwd = '请输入新密码';
    } else if (!check.valid) {
      nextErrs.newPwd = check.errorMessage;
    }
    if (!confirmPwd) {
      nextErrs.confirmPwd = '请再次输入新密码以确认';
    } else if (newPwd && confirmPwd !== newPwd) {
      nextErrs.confirmPwd = '两次输入的新密码不一致';
    }
    if (Object.keys(nextErrs).length > 0) {
      setErrors(nextErrs);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      await authApi.changePassword(oldPwd, newPwd);
      setOldPwd('');
      setNewPwd('');
      setConfirmPwd('');
      clearStepup();
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      setUser(null);
      toast.success('登录密码已更新，请使用新密码重新登录');
      navigate('/login', { replace: true });
    } catch (err) {
      const msg = formatApiError(err, '修改密码失败');
      if (msg.includes('原密码')) {
        setErrors({ oldPwd: msg });
      } else if (msg.includes('密码')) {
        setErrors({ newPwd: msg });
      } else {
        toast.error(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="max-w-lg space-y-5">
      <FormFieldRow id="profile-old-pwd" label="当前密码" required error={errors.oldPwd}>
        <Input
          id="profile-old-pwd"
          type="password"
          autoComplete="current-password"
          invalid={Boolean(errors.oldPwd)}
          value={oldPwd}
          onChange={(e) => {
            setOldPwd(e.target.value);
            if (errors.oldPwd) setErrors((p) => ({ ...p, oldPwd: undefined }));
          }}
          placeholder="输入当前登录密码"
        />
      </FormFieldRow>

      <FormFieldRow id="profile-new-pwd" label="新密码" required error={errors.newPwd}>
        <Input
          id="profile-new-pwd"
          type="password"
          autoComplete="new-password"
          invalid={Boolean(errors.newPwd)}
          value={newPwd}
          onChange={(e) => {
            setNewPwd(e.target.value);
            if (errors.newPwd) setErrors((p) => ({ ...p, newPwd: undefined }));
          }}
          placeholder={`至少 ${pwdMinLen} 位${pwdRequireComplex ? '，需包含多种字符' : ''}`}
        />
        <PasswordStrengthMeter
          password={newPwd}
          minLen={pwdMinLen}
          requireComplex={pwdRequireComplex}
          username={user.username}
        />
      </FormFieldRow>

      <FormFieldRow id="profile-confirm-pwd" label="确认新密码" required error={errors.confirmPwd}>
        <Input
          id="profile-confirm-pwd"
          type="password"
          autoComplete="new-password"
          invalid={Boolean(errors.confirmPwd)}
          value={confirmPwd}
          onChange={(e) => {
            setConfirmPwd(e.target.value);
            if (errors.confirmPwd) setErrors((p) => ({ ...p, confirmPwd: undefined }));
          }}
          placeholder="再次输入新密码"
        />
      </FormFieldRow>

      <div className="pt-2">
        <Button type="submit" disabled={saving}>
          <Save className="h-3.5 w-3.5" />
          {saving ? '更新中...' : '更新密码'}
        </Button>
      </div>
    </form>
  );
}

