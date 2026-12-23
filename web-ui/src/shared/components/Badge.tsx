import * as React from 'react';

import { cn } from '@/shared/utils/cn';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'primary';
}

const TONE_CLASS: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]',
  primary: 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]',
  success: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
  warning: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
  danger: 'bg-[hsl(var(--destructive)/0.12)] text-[hsl(var(--destructive))]',
};

export function Badge({ tone = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-[var(--radius)] px-2.5 py-0.5 text-xs font-medium',
        TONE_CLASS[tone],
        className,
      )}
      {...props}
    />
  );
}

