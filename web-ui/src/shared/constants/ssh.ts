export type SshCursorStyle = 'block' | 'underline' | 'bar';

export interface SshGlobalConfig {
  theme_id: string;
  font_family: string;
  font_size: number;
  line_height: number;
  cursor_style: SshCursorStyle;
  cursor_blink: boolean;
  scrollback: number;
  minimum_contrast_ratio: number;
  copy_on_select: boolean;
  right_click_paste: boolean;
  scroll_on_user_input: boolean;
  mac_option_is_meta: boolean;
  mac_option_click_forces_selection: boolean;
}

export const DEFAULT_SSH_GLOBAL_CONFIG: SshGlobalConfig = {
  theme_id: 'tokyo-night',
  font_family: "'JetBrains Mono', Menlo, Monaco, Consolas, monospace",
  font_size: 14,
  line_height: 1.15,
  cursor_style: 'block',
  cursor_blink: true,
  scrollback: 5000,
  minimum_contrast_ratio: 1,
  copy_on_select: true,
  right_click_paste: true,
  scroll_on_user_input: true,
  mac_option_is_meta: false,
  mac_option_click_forces_selection: true,
};

export const SSH_FONT_FAMILY_OPTIONS = [
  {
    value: "'JetBrains Mono', Menlo, Monaco, Consolas, monospace",
    label: 'JetBrains Mono（推荐）',
  },
  { value: "Menlo, Monaco, 'Courier New', monospace", label: 'Menlo / Monaco (macOS)' },
  { value: "'Fira Code', Menlo, Consolas, monospace", label: 'Fira Code' },
  { value: "Consolas, 'Courier New', monospace", label: 'Consolas (Windows)' },
  { value: 'monospace', label: '系统默认等宽字体' },
];

export const SSH_LINE_HEIGHT_OPTIONS = [
  { value: '1', label: '1.0（紧凑）' },
  { value: '1.15', label: '1.15（推荐）' },
  { value: '1.25', label: '1.25（舒展）' },
  { value: '1.4', label: '1.40（宽松）' },
];

export const SSH_CURSOR_STYLE_OPTIONS = [
  { value: 'block', label: '方块 (Block)' },
  { value: 'underline', label: '下划线 (Underline)' },
  { value: 'bar', label: '竖线 (Bar)' },
];

export const SSH_SCROLLBACK_OPTIONS = [
  { value: '1000', label: '1,000 行' },
  { value: '3000', label: '3,000 行' },
  { value: '5000', label: '5,000 行（推荐）' },
  { value: '10000', label: '10,000 行' },
];

export const SSH_CONTRAST_RATIO_OPTIONS = [
  { value: '1', label: '关闭（保留原主题色）' },
  { value: '4.5', label: '4.5（WCAG AA 清晰保护）' },
  { value: '7', label: '7.0（WCAG AAA 高对比度）' },
];

