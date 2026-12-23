export interface RdpGlobalConfig {
  show_remote_cursor: boolean;
  enable_wallpaper: boolean;
  enable_theming: boolean;
  enable_font_smoothing: boolean;
  enable_full_window_drag: boolean;
  enable_desktop_composition: boolean;
  enable_menu_animations: boolean;
  disable_bitmap_caching: boolean;
  disable_offscreen_caching: boolean;
  disable_glyph_caching: boolean;
  color_depth: number;
  security: string;
  ignore_cert: boolean;
  disable_audio: boolean;
}

export interface RdpAssetOverride {
  security?: string;
  ignore_cert?: boolean;
  domain?: string;
  color_depth?: number;
  enable_font_smoothing?: boolean;
  enable_wallpaper?: boolean;
  disable_audio?: boolean;
  console?: boolean;
}

export const DEFAULT_RDP_GLOBAL_CONFIG: RdpGlobalConfig = {
  show_remote_cursor: true,
  enable_wallpaper: false,
  enable_theming: false,
  enable_font_smoothing: true,
  enable_full_window_drag: false,
  enable_desktop_composition: false,
  enable_menu_animations: false,
  disable_bitmap_caching: false,
  disable_offscreen_caching: false,
  disable_glyph_caching: false,
  color_depth: 24,
  security: 'any',
  ignore_cert: true,
  disable_audio: false,
};

export const INHERIT_VALUE = '__INHERIT__';

export const RDP_SECURITY_OPTIONS = [
  { value: 'any', label: '自动协商 (any)' },
  { value: 'nla', label: 'NLA 网络级认证 (nla)' },
  { value: 'tls', label: 'TLS 加密 (tls)' },
  { value: 'rdp', label: '标准 RDP (rdp)' },
];

export const RDP_SECURITY_OVERRIDE_OPTIONS = [
  { value: INHERIT_VALUE, label: '跟随全局设置' },
  ...RDP_SECURITY_OPTIONS,
];

export const RDP_COLOR_DEPTH_OPTIONS = [
  { value: '16', label: '16 位高彩' },
  { value: '24', label: '24 位真彩（推荐）' },
  { value: '32', label: '32 位真彩' },
];

export const RDP_COLOR_DEPTH_OVERRIDE_OPTIONS = [
  { value: INHERIT_VALUE, label: '跟随全局设置' },
  ...RDP_COLOR_DEPTH_OPTIONS,
];

export interface VncAssetOptions {
  color_depth?: number;
  cursor?: string;
  swap_red_blue?: boolean;
  read_only?: boolean;
}

export interface TelnetAssetOptions {
  username_regex?: string;
  password_regex?: string;
  color_scheme?: string;
  font_size?: number;
}

export const VNC_CURSOR_OPTIONS = [
  { value: 'remote', label: '远端光标（默认）' },
  { value: 'local', label: '本地光标' },
];

export const TELNET_COLOR_SCHEME_OPTIONS = [
  { value: 'gray-black', label: '灰字黑底（默认）' },
  { value: 'white-black', label: '白字黑底' },
  { value: 'green-black', label: '绿字黑底（复古终端）' },
  { value: 'black-white', label: '黑字白底' },
];

export const RDP_TRISTATE_OPTIONS = [
  { value: INHERIT_VALUE, label: '跟随全局设置' },
  { value: 'true', label: '强制启用' },
  { value: 'false', label: '强制禁用' },
];

export interface RdpKeyComboPreset {
  id: string;
  label: string;
  hint: string;
  keysyms: number[];
}

const KEYSYM = {
  CTRL_L: 0xffe3,
  SHIFT_L: 0xffe1,
  ALT_L: 0xffe9,
  SUPER_L: 0xffeb,
  DELETE: 0xffff,
  ESCAPE: 0xff1b,
  TAB: 0xff09,
  F4: 0xffc1,
  R: 0x0072,
  E: 0x0065,
  D: 0x0064,
  L: 0x006c,
} as const;

/** Windows 远程桌面标准组合键（X11 Keysym 编码） */
export const RDP_KEY_COMBOS: RdpKeyComboPreset[] = [
  {
    id: 'ctrl-alt-del',
    label: 'Ctrl + Alt + Del',
    hint: '安全选项 / 解锁',
    keysyms: [KEYSYM.CTRL_L, KEYSYM.ALT_L, KEYSYM.DELETE],
  },
  {
    id: 'ctrl-shift-esc',
    label: 'Ctrl + Shift + Esc',
    hint: '任务管理器',
    keysyms: [KEYSYM.CTRL_L, KEYSYM.SHIFT_L, KEYSYM.ESCAPE],
  },
  { id: 'win', label: 'Win', hint: '开始菜单', keysyms: [KEYSYM.SUPER_L] },
  { id: 'win-r', label: 'Win + R', hint: '运行窗口', keysyms: [KEYSYM.SUPER_L, KEYSYM.R] },
  { id: 'win-e', label: 'Win + E', hint: '文件资源管理器', keysyms: [KEYSYM.SUPER_L, KEYSYM.E] },
  { id: 'win-d', label: 'Win + D', hint: '显示桌面', keysyms: [KEYSYM.SUPER_L, KEYSYM.D] },
  { id: 'win-l', label: 'Win + L', hint: '锁定屏幕', keysyms: [KEYSYM.SUPER_L, KEYSYM.L] },
  { id: 'alt-tab', label: 'Alt + Tab', hint: '切换窗口', keysyms: [KEYSYM.ALT_L, KEYSYM.TAB] },
  { id: 'alt-f4', label: 'Alt + F4', hint: '关闭当前窗口', keysyms: [KEYSYM.ALT_L, KEYSYM.F4] },
];

