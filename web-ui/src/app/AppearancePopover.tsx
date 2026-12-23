import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, Moon, Palette, RotateCcw, Sun } from 'lucide-react';

import {
  THEME_PRESETS,
  useThemeStore,
  type SidebarStyle,
  type ThemeMode,
  type UiDensity,
} from '@/app/theme.store';
import { Button } from '@/shared/components/Button';
import { cn } from '@/shared/utils/cn';

/** 顶栏外观偏好浮层：统一管理 5 套精选技术风配色（含护眼青纸）、明暗模式、侧边栏风格与排版密度 */
export function AppearancePopover() {
  const mode = useThemeStore((s) => s.mode);
  const setMode = useThemeStore((s) => s.setMode);
  const sidebarStyle = useThemeStore((s) => s.sidebarStyle);
  const setSidebarStyle = useThemeStore((s) => s.setSidebarStyle);
  const preset = useThemeStore((s) => s.preset);
  const setPreset = useThemeStore((s) => s.setPreset);
  const density = useThemeStore((s) => s.density);
  const setDensity = useThemeStore((s) => s.setDensity);
  const resetAppearance = useThemeStore((s) => s.resetAppearance);

  const activePreset = THEME_PRESETS.find((p) => p.id === preset) ?? THEME_PRESETS[0]!;
  const isDefault =
    mode === 'light' &&
    sidebarStyle === 'dark' &&
    preset === 'sentinel' &&
    density === 'comfortable';

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-9 gap-1.5 px-2.5 text-[13px] text-[hsl(var(--muted-foreground))]"
          data-tooltip="切换主题配色、侧边栏风格与界面密度"
        >
          <Palette className="h-4 w-4" />
          <span className="hidden md:inline">{activePreset.label}</span>
          <span
            className="h-2.5 w-2.5 rounded-full border border-black/15 dark:border-white/20"
            style={{ backgroundColor: activePreset.primarySwatch }}
          />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="bottom"
          align="end"
          sideOffset={8}
          className="z-50 w-[392px] rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--popover))] p-3.5 text-[hsl(var(--popover-foreground))] shadow-lg"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold text-[hsl(var(--foreground))]">外观偏好</span>
            {!isDefault ? (
              <button
                type="button"
                onClick={resetAppearance}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
              >
                <RotateCcw className="h-3 w-3" />
                恢复默认
              </button>
            ) : null}
          </div>

          {/* 1. 预设主题风格 */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
              主题风格
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {THEME_PRESETS.map((item) => {
                const selected = item.id === preset;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPreset(item.id)}
                    className={cn(
                      'flex w-full items-center justify-between gap-1.5 rounded-[var(--radius)] border px-2 py-2 text-left transition-colors',
                      selected
                        ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.07)]'
                        : 'border-[hsl(var(--border)/0.6)] hover:bg-[hsl(var(--muted)/0.75)]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {/* 双色缩略块：左半侧栏色 + 右半画布/主色 */}
                      <span className="relative flex h-6 w-7 shrink-0 overflow-hidden rounded border border-black/10 dark:border-white/15">
                        <span className="h-full w-2.5" style={{ backgroundColor: item.railSwatch }} />
                        <span
                          className="relative flex-1"
                          style={{ backgroundColor: item.surfaceSwatch }}
                        >
                          <span
                            className="absolute bottom-1 right-1 h-2 w-2 rounded-full"
                            style={{ backgroundColor: item.primarySwatch }}
                          />
                        </span>
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-[hsl(var(--foreground))]">
                          {item.label}
                        </div>
                        <div className="truncate text-[10.5px] text-[hsl(var(--muted-foreground))]">
                          {item.desc}
                        </div>
                      </div>
                    </div>
                    {selected ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary))]" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="my-3 h-px bg-[hsl(var(--border))]" />

          {/* 2. 明暗模式 + 侧边栏 + 密度 */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                明暗模式
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-[var(--radius)] bg-[hsl(var(--muted))] p-0.5">
                {(
                  [
                    { value: 'light', label: '浅色', Icon: Sun },
                    { value: 'dark', label: '深色', Icon: Moon },
                  ] as const
                ).map(({ value, label, Icon }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setMode(value as ThemeMode)}
                    className={cn(
                      'inline-flex items-center justify-center gap-1 rounded-[calc(var(--radius)-2px)] px-2.5 py-1 text-[11px] font-medium transition-colors',
                      mode === value
                        ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                        : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                    )}
                  >
                    <Icon className="h-3 w-3" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {mode === 'light' ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                  侧边栏风格
                </span>
                <div className="grid grid-cols-2 gap-1 rounded-[var(--radius)] bg-[hsl(var(--muted))] p-0.5">
                  {(
                    [
                      { value: 'dark', label: '深色侧栏' },
                      { value: 'light', label: '浅色侧栏' },
                    ] as const
                  ).map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setSidebarStyle(value as SidebarStyle)}
                      className={cn(
                        'rounded-[calc(var(--radius)-2px)] px-2.5 py-1 text-[11px] font-medium transition-colors',
                        sidebarStyle === value
                          ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                          : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                界面密度
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-[var(--radius)] bg-[hsl(var(--muted))] p-0.5">
                {(
                  [
                    { value: 'comfortable', label: '舒适' },
                    { value: 'compact', label: '紧凑' },
                  ] as const
                ).map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setDensity(value as UiDensity)}
                    className={cn(
                      'rounded-[calc(var(--radius)-2px)] px-2.5 py-1 text-[11px] font-medium transition-colors',
                      density === value
                        ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                        : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

