import { Check, Search } from 'lucide-react';
import * as React from 'react';

import { AppDialog } from '@/shared/components/AppDialog';
import { Input } from '@/shared/components/Input';
import {
  TERMINAL_THEME_PRESETS,
  type TerminalThemePreset,
} from '@/shared/constants/terminal-themes';
import { cn } from '@/shared/utils/cn';

function isLightHex(hex?: string): boolean {
  if (!hex || !hex.startsWith('#')) return false;
  const clean = hex.slice(1);
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  // ITU-R BT.601 相对亮度
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  return luma > 155;
}

/** 单张终端主题迷你预览块（可同时用于设置页触发卡片与弹窗网格） */
export function TerminalThemeMiniPreview({
  preset,
  className,
}: {
  preset: TerminalThemePreset;
  className?: string;
}) {
  const bg = preset.theme.background ?? '#1a1b26';
  const fg = preset.theme.foreground ?? '#c0caf5';
  const green = preset.theme.green ?? '#9ece6a';
  const blue = preset.theme.blue ?? '#7aa2f7';
  const cyan = preset.theme.cyan ?? '#7dcfff';
  const magenta = preset.theme.magenta ?? '#bb9af7';

  return (
    <div
      className={cn(
        'rounded-[var(--radius)] px-3 py-2.5 font-mono text-[11px] leading-[1.55] select-none',
        className,
      )}
      style={{ backgroundColor: bg, color: fg }}
    >
      <div className="truncate">
        <span style={{ color: green }}>ops@hopfort</span>
        <span>$ ls -la</span>
      </div>
      <div className="truncate">
        <span style={{ color: cyan }}>drwxr-xr-x</span> <span>1 root </span>
        <span style={{ color: blue }}>boot</span>
      </div>
      <div className="truncate">
        <span style={{ color: cyan }}>drwxr-xr-x</span> <span>1 root </span>
        <span style={{ color: magenta }}>data</span>
      </div>
      <div className="truncate">
        <span style={{ color: cyan }}>drwxr-xr-x</span> <span>1 root </span>
        <span style={{ color: blue }}>etc</span>
      </div>
    </div>
  );
}

export interface TerminalThemePickerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: string;
  onSelect: (themeId: string) => void;
}

export function TerminalThemePickerModal({
  open,
  onOpenChange,
  value,
  onSelect,
}: TerminalThemePickerModalProps) {
  const [keyword, setKeyword] = React.useState('');
  const [toneFilter, setToneFilter] = React.useState<'all' | 'dark' | 'light'>('all');

  const filtered = React.useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return TERMINAL_THEME_PRESETS.filter((preset) => {
      if (q && !preset.label.toLowerCase().includes(q) && !preset.id.toLowerCase().includes(q)) {
        return false;
      }
      if (toneFilter === 'light') return isLightHex(preset.theme.background);
      if (toneFilter === 'dark') return !isLightHex(preset.theme.background);
      return true;
    });
  }, [keyword, toneFilter]);

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`终端主题样式（共 ${TERMINAL_THEME_PRESETS.length} 套）`}
      description="点击任意卡片即可实时切换终端配色效果"
      size="XL"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[hsl(var(--muted-foreground))]" />
            <Input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索主题名称（如 Dracula、Nord、Gruvbox...）"
              className="pl-8"
            />
          </div>
          <div className="inline-flex rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-0.5 text-xs">
            {(
              [
                ['all', `全部 (${TERMINAL_THEME_PRESETS.length})`],
                ['dark', '深色系'],
                ['light', '浅色系'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setToneFilter(key)}
                className={cn(
                  'rounded-[calc(var(--radius)-2px)] px-2.5 py-1 font-medium transition-colors',
                  toneFilter === key
                    ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                    : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid max-h-[62vh] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-4">
          {filtered.map((preset) => {
            const active = preset.id === value;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onSelect(preset.id);
                  onOpenChange(false);
                }}
                className={cn(
                  'group flex flex-col gap-2 rounded-[var(--radius)] border p-2.5 text-left transition-all',
                  active
                    ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.06)] ring-1 ring-[hsl(var(--primary))]'
                    : 'border-[hsl(var(--border))] hover:border-[hsl(var(--foreground)/0.35)] hover:bg-[hsl(var(--muted)/0.35)]',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                        active
                          ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]'
                          : 'border-[hsl(var(--border))]',
                      )}
                    >
                      {active ? <Check className="h-2.5 w-2.5" /> : null}
                    </span>
                    <span className="truncate text-xs font-medium">{preset.label}</span>
                  </div>
                </div>
                <TerminalThemeMiniPreview preset={preset} />
              </button>
            );
          })}
          {filtered.length === 0 ? (
            <p className="col-span-full py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
              未找到匹配的终端主题
            </p>
          ) : null}
        </div>
      </div>
    </AppDialog>
  );
}

