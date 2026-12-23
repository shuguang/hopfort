import { ShieldCheck } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AppDialog } from '@/shared/components/AppDialog';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { useStepupStore } from '@/shared/stores/stepup.store';
import { formatApiError } from '@/shared/utils/error';

/**
 * 全局敏感操作 OTP 二次验证弹窗（类似 GitHub Sudo Mode，验证一次 10 分钟内免重复输码）。
 */
export function MfaStepupDialog() {
  const open = useStepupStore((s) => s.open);
  const completeStepup = useStepupStore((s) => s.completeStepup);
  const cancelStepup = useStepupStore((s) => s.cancelStepup);

  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setCode('');
      setError(undefined);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setError('请输入 6 位 OTP 动态码或 8 位应急恢复码');
      return;
    }
    setError(undefined);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ stepup_token: string; expires_in_secs: number }>(
        '/auth/mfa/stepup',
        {
          method: 'POST',
          body: JSON.stringify({ code: trimmed }),
        },
      );
      completeStepup(res.stepup_token, res.expires_in_secs);
    } catch (err) {
      setCode('');
      setError(formatApiError(err, '动态验证码不正确'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) cancelStepup();
      }}
      title="敏感操作安全验证"
      description="您已开启 OTP 动态口令保护，执行敏感修改前需校验一次动态码（通过后 10 分钟内免重复验证）"
    >
      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
        <FormFieldRow
          id="stepup-otp-code"
          label="OTP 动态码 / 应急恢复码"
          required
          error={error}
        >
          <Input
            id="stepup-otp-code"
            autoFocus
            autoComplete="one-time-code"
            maxLength={12}
            invalid={Boolean(error)}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              if (error) setError(undefined);
            }}
            placeholder="输入 6 位动态码或 XXXX-XXXX"
            className="font-mono tracking-[0.15em]"
          />
        </FormFieldRow>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={cancelStepup} disabled={submitting}>
            取消
          </Button>
          <Button type="submit" disabled={submitting}>
            <ShieldCheck className="h-4 w-4" />
            {submitting ? '校验中...' : '确认验证'}
          </Button>
        </div>
      </form>
    </AppDialog>
  );
}

