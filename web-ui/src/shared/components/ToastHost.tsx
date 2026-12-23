import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

import { useToastStore } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';

const TONE_STYLES = {
  success: {
    ring: 'border-emerald-500/25 dark:border-emerald-400/25',
    badge: 'bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-400',
    accent: 'bg-emerald-500',
    title: '操作成功',
  },
  error: {
    ring: 'border-rose-500/25 dark:border-rose-400/25',
    badge: 'bg-rose-500/12 text-rose-600 dark:bg-rose-400/15 dark:text-rose-400',
    accent: 'bg-rose-500',
    title: '提示',
  },
  info: {
    ring: 'border-[hsl(var(--primary)/0.25)]',
    badge: 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]',
    accent: 'bg-[hsl(var(--primary))]',
    title: '通知',
  },
} as const;

export function ToastHost() {
  const items = useToastStore((s) => s.items);
  const dismiss = useToastStore((s) => s.dismiss);

  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-5 z-[100] flex flex-col items-center gap-2.5 px-4"
    >
      {items.map((item) => {
        const style = TONE_STYLES[item.tone];
        return (
          <div
            key={item.id}
            role="status"
            className={cn(
              'pointer-events-auto relative flex w-full max-w-[480px] items-center gap-3 overflow-hidden rounded-xl border bg-[hsl(var(--background)/0.94)] py-3 pl-4 pr-3 text-[hsl(var(--foreground))] shadow-[0_14px_38px_-10px_rgba(15,23,42,0.18),0_4px_12px_-4px_rgba(15,23,42,0.08)] backdrop-blur-md transition-all duration-200 dark:shadow-[0_18px_42px_-10px_rgba(0,0,0,0.55)]',
              style.ring,
            )}
          >
            <span
              aria-hidden="true"
              className={cn('absolute inset-y-0 left-0 w-1', style.accent)}
            />
            <div
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
                style.badge,
              )}
            >
              {item.tone === 'success' ? (
                <CheckCircle2 className="h-[18px] w-[18px]" />
              ) : item.tone === 'error' ? (
                <AlertCircle className="h-[18px] w-[18px]" />
              ) : (
                <Info className="h-[18px] w-[18px]" />
              )}
            </div>
            <div className="min-w-0 flex-1 text-[13.5px] font-medium leading-relaxed text-[hsl(var(--foreground))]">
              {item.message}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="关闭提示"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
