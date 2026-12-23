import { Eye, EyeOff } from 'lucide-react';
import * as React from 'react';

import { cn } from '@/shared/utils/cn';

/** 表单字段校验失败时的统一红色边框高亮样式 */
export const FIELD_ERROR_CLASS =
  'border-[hsl(var(--destructive))] focus-visible:border-[hsl(var(--destructive))] focus-visible:ring-[hsl(var(--destructive))]';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  /** 显式关闭密码框右侧明文切换小眼睛 */
  hidePasswordToggle?: boolean;
}

const TEXT_TOOLTIP_TYPES = new Set([undefined, 'text', 'search', 'url', 'email', 'tel']);

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, invalid, type, hidePasswordToggle = false, disabled, ...props }, ref) => {
    const [revealed, setRevealed] = React.useState(false);
    const isPassword = type === 'password' && !hidePasswordToggle;
    const effectiveType = isPassword ? (revealed ? 'text' : 'password') : type;
    const allowOverflowTooltip = !isPassword && TEXT_TOOLTIP_TYPES.has(type);

    const inputEl = (
      <input
        ref={ref}
        type={effectiveType}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        data-tooltip={allowOverflowTooltip ? '' : undefined}
        data-tooltip-truncate={allowOverflowTooltip ? '1' : undefined}
        data-tooltip-hover-only={allowOverflowTooltip ? '1' : undefined}
        className={cn(
          'flex h-9 w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent px-3 py-1 text-sm transition-colors placeholder:text-[hsl(var(--muted-foreground))] focus-visible:border-[hsl(var(--primary))] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[hsl(var(--primary))] disabled:cursor-not-allowed disabled:opacity-50',
          isPassword && 'pr-9',
          invalid && FIELD_ERROR_CLASS,
          className,
        )}
        {...props}
      />
    );

    if (!isPassword) return inputEl;

    return (
      <div className="relative w-full">
        {inputEl}
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          onClick={() => setRevealed((v) => !v)}
          aria-label={revealed ? '隐藏密码' : '显示密码'}
          data-tooltip={revealed ? '隐藏密码' : '显示密码'}
          className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-[hsl(var(--muted-foreground))] transition-colors hover:text-[hsl(var(--foreground))] disabled:pointer-events-none disabled:opacity-40"
        >
          {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      </div>
    );
  },
);
Input.displayName = 'Input';

