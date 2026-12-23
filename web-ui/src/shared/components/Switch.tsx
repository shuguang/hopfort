import * as React from 'react';

import { cn } from '@/shared/utils/cn';

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  className?: string;
}

/**
 * 标准滑动开关组件，替代原生 checkbox，保持全站统一视觉密度与无障碍语义。
 */
export function Switch({
  checked,
  onCheckedChange,
  disabled = false,
  id,
  'aria-label': ariaLabel,
  className,
}: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-[hsl(var(--primary))]' : 'bg-[hsl(var(--muted-foreground)/0.3)]',
        className,
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]',
        )}
      />
    </button>
  );
}

export interface SettingSwitchRowProps {
  title: string;
  description?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}

/**
 * 设置页标准扁平开关行（左侧标题+说明，右侧滑动开关）。
 */
export function SettingSwitchRow({
  title,
  description,
  checked,
  onCheckedChange,
  disabled = false,
}: SettingSwitchRowProps) {
  const id = React.useId();
  return (
    <div className="flex items-center justify-between gap-4 border-b border-[hsl(var(--border)/0.65)] py-2.5">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <div className="text-[13px] font-medium text-[hsl(var(--foreground))]">{title}</div>
        {description ? (
          <div className="mt-0.5 text-[11.5px] text-[hsl(var(--muted-foreground))]">
            {description}
          </div>
        ) : null}
      </label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-label={title}
      />
    </div>
  );
}

