import { Input } from '@/shared/components/Input';
import { COMMON_LOGIN_USERNAMES } from '@/shared/constants/labels';
import { cn } from '@/shared/utils/cn';

export interface UsernameQuickInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  placeholder?: string;
  presets?: readonly string[];
}

/**
 * 登录用户名输入框：支持自由手输，同时在下方提供常见系统默认用户名快捷点选。
 */
export function UsernameQuickInput({
  id,
  value,
  onChange,
  invalid,
  placeholder = '如 root / ubuntu / Administrator',
  presets = COMMON_LOGIN_USERNAMES,
}: UsernameQuickInputProps) {
  return (
    <div className="space-y-1.5">
      <Input
        id={id}
        invalid={invalid}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">常用：</span>
        {presets.map((name) => {
          const active = value === name;
          return (
            <button
              key={name}
              type="button"
              onClick={() => onChange(name)}
              className={cn(
                'rounded px-1.5 py-0.5 font-mono text-[11px] transition-colors',
                active
                  ? 'bg-[hsl(var(--primary)/0.14)] font-medium text-[hsl(var(--primary))]'
                  : 'bg-[hsl(var(--muted)/0.75)] text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]',
              )}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

