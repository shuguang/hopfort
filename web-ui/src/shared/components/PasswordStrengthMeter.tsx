import { Check, Circle } from 'lucide-react';

import { cn } from '@/shared/utils/cn';
import { evaluatePasswordStrength } from '@/shared/utils/passwordStrength';

export interface PasswordStrengthMeterProps {
  password: string;
  minLen: number;
  requireComplex: boolean;
  username?: string;
  className?: string;
}

const BAR_TONE_CLASS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-[hsl(var(--muted))]',
  1: 'bg-rose-500',
  2: 'bg-amber-500',
  3: 'bg-blue-500',
  4: 'bg-emerald-500',
};

const LABEL_TONE_CLASS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'text-[hsl(var(--muted-foreground))]',
  1: 'text-rose-500',
  2: 'text-amber-600 dark:text-amber-400',
  3: 'text-blue-600 dark:text-blue-400',
  4: 'text-emerald-600 dark:text-emerald-400',
};

/**
 * 实时密码强度条（4 段色条 + 强度等级 + 算法合规打勾状态）。
 */
export function PasswordStrengthMeter({
  password,
  minLen,
  requireComplex,
  username,
  className,
}: PasswordStrengthMeterProps) {
  const res = evaluatePasswordStrength(password, { minLen, requireComplex }, '密码', username);
  if (!password) return null;

  const activeTone = BAR_TONE_CLASS[res.score];
  const labelTone = LABEL_TONE_CLASS[res.score];

  return (
    <div className={cn('mt-2 space-y-1.5', className)}>
      <div className="flex items-center gap-2">
        <div className="grid flex-1 grid-cols-4 gap-1">
          {[1, 2, 3, 4].map((level) => (
            <span
              key={level}
              className={cn(
                'h-1 rounded-full transition-colors',
                res.score >= level ? activeTone : 'bg-[hsl(var(--muted))]',
              )}
            />
          ))}
        </div>
        <span className={cn('w-7 text-right text-[11px] font-medium', labelTone)}>
          {res.label}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[hsl(var(--muted-foreground))]">
        <span
          className={cn(
            'inline-flex items-center gap-1',
            res.meetsLength ? 'text-emerald-600 dark:text-emerald-400' : '',
          )}
        >
          {res.meetsLength ? <Check className="h-3 w-3" /> : <Circle className="h-2.5 w-2.5" />}
          至少 {minLen} 位
        </span>
        {requireComplex ? (
          <>
            <span
              className={cn(
                'inline-flex items-center gap-1',
                res.meetsCharKinds ? 'text-emerald-600 dark:text-emerald-400' : '',
              )}
            >
              {res.meetsCharKinds ? (
                <Check className="h-3 w-3" />
              ) : (
                <Circle className="h-2.5 w-2.5" />
              )}
              大小写/数字/符号 ≥ 3 种
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1',
                res.noUsername && res.noWeakSequence
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : '',
              )}
            >
              {res.noUsername && res.noWeakSequence ? (
                <Check className="h-3 w-3" />
              ) : (
                <Circle className="h-2.5 w-2.5" />
              )}
              不含用户名与连续顺子
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}
