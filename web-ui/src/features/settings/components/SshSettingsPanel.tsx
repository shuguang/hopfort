import { Palette } from 'lucide-react';
import * as React from 'react';

import { AppSelect } from '@/shared/components/AppSelect';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { SettingSwitchRow } from '@/shared/components/Switch';
import {
  TerminalThemeMiniPreview,
  TerminalThemePickerModal,
} from '@/shared/components/TerminalThemePickerModal';
import {
  SSH_CONTRAST_RATIO_OPTIONS,
  SSH_CURSOR_STYLE_OPTIONS,
  SSH_FONT_FAMILY_OPTIONS,
  SSH_LINE_HEIGHT_OPTIONS,
  SSH_SCROLLBACK_OPTIONS,
  type SshCursorStyle,
  type SshGlobalConfig,
} from '@/shared/constants/ssh';
import {
  TERMINAL_FONT_SIZE_OPTIONS,
  TERMINAL_THEME_PRESETS,
} from '@/shared/constants/terminal-themes';

const SSH_TOGGLE_ITEMS: Array<{
  key: keyof SshGlobalConfig;
  label: string;
  hint: string;
}> = [
  { key: 'cursor_blink', label: '光标闪烁', hint: '输入光标周期性闪烁' },
  { key: 'copy_on_select', label: '选中即复制', hint: '划词选中终端文本自动写入剪贴板' },
  { key: 'right_click_paste', label: '右键快速粘贴', hint: '右键直接粘贴剪贴板文本（仿 Xshell）' },
  { key: 'scroll_on_user_input', label: '输入时自动滚回底部', hint: '键入字符自动回到当前命令行' },
  { key: 'mac_option_is_meta', label: 'Option 键作为 Meta', hint: '支持 Alt+B / Alt+F 等快捷键' },
  {
    key: 'mac_option_click_forces_selection',
    label: 'Option + 点击强制划选',
    hint: 'tmux / vim 鼠标模式下仍可划选复制',
  },
];

export function SshSettingsPanel({
  sshCfg,
  onChange,
  disabled,
}: {
  sshCfg: SshGlobalConfig;
  onChange: (next: SshGlobalConfig) => void;
  disabled: boolean;
}) {
  const [themePickerOpen, setThemePickerOpen] = React.useState(false);
  const activeThemePreset = React.useMemo(
    () =>
      TERMINAL_THEME_PRESETS.find((t) => t.id === sshCfg.theme_id) ?? TERMINAL_THEME_PRESETS[0]!,
    [sshCfg.theme_id],
  );

  return (
    <div className="max-w-4xl space-y-7">
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-sm font-semibold">主题与外观</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">新打开的终端立即生效</span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] p-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <TerminalThemeMiniPreview preset={activeThemePreset} className="w-52 shrink-0" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs text-[hsl(var(--muted-foreground))]">当前默认终端主题</p>
              <p className="truncate text-sm font-semibold">{activeThemePreset.label}</p>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                内置 {TERMINAL_THEME_PRESETS.length} 套深/浅色经典配色，点击可直观预览并切换
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => setThemePickerOpen(true)}
          >
            <Palette className="h-3.5 w-3.5" />
            浏览全部主题
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormFieldRow id="ssh-font-family" label="终端字体">
            <AppSelect
              value={sshCfg.font_family}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...sshCfg, font_family: v })}
              options={SSH_FONT_FAMILY_OPTIONS}
            />
          </FormFieldRow>
          <FormFieldRow id="ssh-font-size" label="默认字号">
            <AppSelect
              value={String(sshCfg.font_size)}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...sshCfg, font_size: Number(v) })}
              options={TERMINAL_FONT_SIZE_OPTIONS}
            />
          </FormFieldRow>
          <FormFieldRow id="ssh-line-height" label="行高倍数">
            <AppSelect
              value={String(sshCfg.line_height)}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...sshCfg, line_height: Number(v) })}
              options={SSH_LINE_HEIGHT_OPTIONS}
            />
          </FormFieldRow>
          <FormFieldRow id="ssh-cursor-style" label="光标形状">
            <AppSelect
              value={sshCfg.cursor_style}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...sshCfg, cursor_style: v as SshCursorStyle })}
              options={SSH_CURSOR_STYLE_OPTIONS}
            />
          </FormFieldRow>
          <FormFieldRow id="ssh-scrollback" label="历史回滚行数">
            <AppSelect
              value={String(sshCfg.scrollback)}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...sshCfg, scrollback: Number(v) })}
              options={SSH_SCROLLBACK_OPTIONS}
            />
          </FormFieldRow>
          <FormFieldRow id="ssh-contrast" label="最低对比度保护">
            <AppSelect
              value={String(sshCfg.minimum_contrast_ratio)}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...sshCfg, minimum_contrast_ratio: Number(v) })}
              options={SSH_CONTRAST_RATIO_OPTIONS}
            />
          </FormFieldRow>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline gap-2">
          <h3 className="text-sm font-semibold">交互习惯</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            对齐 Xshell / iTerm2 高频操作手感
          </span>
        </div>

        <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
          {SSH_TOGGLE_ITEMS.map((item) => (
            <SettingSwitchRow
              key={item.key}
              title={item.label}
              description={item.hint}
              checked={Boolean(sshCfg[item.key])}
              disabled={disabled}
              onCheckedChange={(v) => onChange({ ...sshCfg, [item.key]: v })}
            />
          ))}
        </div>
      </section>

      <TerminalThemePickerModal
        open={themePickerOpen}
        onOpenChange={setThemePickerOpen}
        value={sshCfg.theme_id}
        onSelect={(themeId) => onChange({ ...sshCfg, theme_id: themeId })}
      />
    </div>
  );
}

