import { AppSelect } from '@/shared/components/AppSelect';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { SettingSwitchRow } from '@/shared/components/Switch';
import {
  RDP_COLOR_DEPTH_OPTIONS,
  RDP_SECURITY_OPTIONS,
  type RdpGlobalConfig,
} from '@/shared/constants/rdp';
import { cn } from '@/shared/utils/cn';

interface RdpPreset {
  id: 'balanced' | 'hd' | 'fast';
  label: string;
  desc: string;
  patch: Partial<RdpGlobalConfig>;
}

const RDP_PRESETS: RdpPreset[] = [
  {
    id: 'balanced',
    label: '均衡推荐',
    desc: '清晰文字 + 低延迟（24 位色）',
    patch: {
      color_depth: 24,
      show_remote_cursor: true,
      enable_font_smoothing: true,
      enable_wallpaper: false,
      enable_theming: true,
      enable_full_window_drag: false,
      enable_desktop_composition: false,
      enable_menu_animations: false,
    },
  },
  {
    id: 'hd',
    label: '清晰画质',
    desc: '壁纸 + 主题 + 32 位真彩',
    patch: {
      color_depth: 32,
      show_remote_cursor: true,
      enable_font_smoothing: true,
      enable_wallpaper: true,
      enable_theming: true,
      enable_full_window_drag: true,
      enable_desktop_composition: true,
      enable_menu_animations: true,
    },
  },
  {
    id: 'fast',
    label: '低带宽流畅',
    desc: '关闭视觉特效 + 16 位色',
    patch: {
      color_depth: 16,
      show_remote_cursor: true,
      enable_font_smoothing: false,
      enable_wallpaper: false,
      enable_theming: false,
      enable_full_window_drag: false,
      enable_desktop_composition: false,
      enable_menu_animations: false,
    },
  },
];

const VISUAL_TOGGLES: Array<{ key: keyof RdpGlobalConfig; label: string; hint: string }> = [
  { key: 'show_remote_cursor', label: '显示远端鼠标指针', hint: '渲染远端 Windows 光标形状' },
  { key: 'enable_font_smoothing', label: '启用字体平滑', hint: '开启 ClearType 提升文字清晰度' },
  { key: 'enable_wallpaper', label: '启用桌面壁纸', hint: '关闭可节省约 20% 画面流量' },
  { key: 'enable_theming', label: '启用窗口主题', hint: '保留 Windows 标准视觉样式' },
  { key: 'enable_full_window_drag', label: '拖动时显示窗口内容', hint: '广域网高延迟环境建议关闭' },
  { key: 'enable_desktop_composition', label: '启用桌面合成', hint: '窗口透明与阴影效果（高带宽）' },
  { key: 'enable_menu_animations', label: '启用菜单动画', hint: '窗口与菜单淡入淡出动画' },
];

const DEBUG_TOGGLES: Array<{ key: keyof RdpGlobalConfig; label: string; hint: string }> = [
  { key: 'disable_bitmap_caching', label: '禁用位图缓存', hint: '仅在排查花屏或残影时开启' },
  { key: 'disable_offscreen_caching', label: '禁用离屏缓存', hint: '仅在排查图形渲染异常时开启' },
  { key: 'disable_glyph_caching', label: '禁用字形缓存', hint: '仅在排查老旧系统乱码时开启' },
];

function isPresetMatched(cfg: RdpGlobalConfig, preset: RdpPreset): boolean {
  return Object.entries(preset.patch).every(
    ([k, v]) => cfg[k as keyof RdpGlobalConfig] === v,
  );
}

export function RdpSettingsPanel({
  rdpCfg,
  onChange,
  disabled,
}: {
  rdpCfg: RdpGlobalConfig;
  onChange: (next: RdpGlobalConfig) => void;
  disabled: boolean;
}) {
  return (
    <div className="max-w-4xl space-y-7">
      <section className="space-y-3 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-sm font-semibold">一键场景预设</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            按网络带宽套用推荐组合，也可在下方逐项微调
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {RDP_PRESETS.map((p) => {
            const active = isPresetMatched(rdpCfg, p);
            return (
              <button
                key={p.id}
                type="button"
                disabled={disabled}
                onClick={() => onChange({ ...rdpCfg, ...p.patch })}
                className={cn(
                  'rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-50',
                  active
                    ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.08)]'
                    : 'border-[hsl(var(--border))] bg-[hsl(var(--background))] hover:border-[hsl(var(--muted-foreground)/0.5)]',
                )}
              >
                <div
                  className={cn(
                    'text-[13px] font-semibold',
                    active ? 'text-[hsl(var(--primary))]' : 'text-[hsl(var(--foreground))]',
                  )}
                >
                  {p.label}
                </div>
                <div className="mt-0.5 text-[11.5px] text-[hsl(var(--muted-foreground))]">
                  {p.desc}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-3 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <h3 className="text-sm font-semibold">连接安全与画质</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormFieldRow id="rdp-security" label="默认安全模式">
            <AppSelect
              value={rdpCfg.security}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...rdpCfg, security: v })}
              options={RDP_SECURITY_OPTIONS}
            />
          </FormFieldRow>
          <FormFieldRow id="rdp-color-depth" label="默认色彩深度">
            <AppSelect
              value={String(rdpCfg.color_depth)}
              disabled={disabled}
              onValueChange={(v) => onChange({ ...rdpCfg, color_depth: Number(v) })}
              options={RDP_COLOR_DEPTH_OPTIONS}
            />
          </FormFieldRow>
        </div>
        <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
          <SettingSwitchRow
            title="忽略自签名证书校验"
            description="内网 Windows 主机多为自签名证书，建议保持开启"
            checked={rdpCfg.ignore_cert}
            disabled={disabled}
            onCheckedChange={(v) => onChange({ ...rdpCfg, ignore_cert: v })}
          />
          <SettingSwitchRow
            title="禁用远端音频输出"
            description="关闭 Windows 音频回传以降低带宽占用"
            checked={rdpCfg.disable_audio}
            disabled={disabled}
            onCheckedChange={(v) => onChange({ ...rdpCfg, disable_audio: v })}
          />
        </div>
      </section>

      <section className="space-y-3 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-sm font-semibold">桌面视觉体验</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            单台主机可在资产编辑中按需覆盖
          </span>
        </div>
        <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
          {VISUAL_TOGGLES.map((item) => (
            <SettingSwitchRow
              key={item.key}
              title={item.label}
              description={item.hint}
              checked={Boolean(rdpCfg[item.key])}
              disabled={disabled}
              onCheckedChange={(v) => onChange({ ...rdpCfg, [item.key]: v })}
            />
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">高级排障选项</h3>
          <span className="rounded bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
            平时请全部关闭
          </span>
        </div>
        <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
          {DEBUG_TOGGLES.map((item) => (
            <SettingSwitchRow
              key={item.key}
              title={item.label}
              description={item.hint}
              checked={Boolean(rdpCfg[item.key])}
              disabled={disabled}
              onCheckedChange={(v) => onChange({ ...rdpCfg, [item.key]: v })}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

