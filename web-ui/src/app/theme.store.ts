import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark';
export type SidebarStyle = 'dark' | 'light';
export type ThemePreset =
  | 'sentinel'
  | 'graphite'
  | 'emerald'
  | 'indigo'
  | 'eyecare'
  | 'nord'
  | 'amber'
  | 'sand'
  | 'glass'
  | 'crimson';
export type UiDensity = 'comfortable' | 'compact';

export interface ThemePresetMeta {
  id: ThemePreset;
  label: string;
  desc: string;
  primarySwatch: string;
  railSwatch: string;
  surfaceSwatch: string;
}

/** 精选 5 套面向运维与安全控制台的克制主题预设（含护眼低蓝光青纸配色） */
export const THEME_PRESETS: readonly ThemePresetMeta[] = [
  {
    id: 'sentinel',
    label: '步哨蓝',
    desc: '经典企业蓝 · 稳重耐看',
    primarySwatch: '#2865ee',
    railSwatch: '#101c32',
    surfaceSwatch: '#ffffff',
  },
  {
    id: 'graphite',
    label: '极客石墨',
    desc: '高对比单色 · 工程极简',
    primarySwatch: '#18181b',
    railSwatch: '#111114',
    surfaceSwatch: '#ffffff',
  },
  {
    id: 'emerald',
    label: '终端翡翠',
    desc: '暗墨青绿 · 终端气质',
    primarySwatch: '#0d9468',
    railSwatch: '#0d1e19',
    surfaceSwatch: '#ffffff',
  },
  {
    id: 'indigo',
    label: '现代靛紫',
    desc: '云平台靛紫 · 柔和舒展',
    primarySwatch: '#4f46e5',
    railSwatch: '#141530',
    surfaceSwatch: '#ffffff',
  },
  {
    id: 'eyecare',
    label: '护眼青纸',
    desc: '暖灰绿 · 斑马纹护眼',
    primarySwatch: '#2f7d5b',
    railSwatch: '#1a2621',
    surfaceSwatch: '#f3f6ee',
  },
  {
    id: 'nord',
    label: '北欧极光',
    desc: '冰灰蓝 · 雾面冷护眼',
    primarySwatch: '#4c7ea3',
    railSwatch: '#242933',
    surfaceSwatch: '#f3f6fa',
  },
  {
    id: 'amber',
    label: '琥珀工控',
    desc: '锐直角 · 工业监控台',
    primarySwatch: '#d97706',
    railSwatch: '#171513',
    surfaceSwatch: '#fafaf9',
  },
  {
    id: 'sand',
    label: '暖沙米纸',
    desc: '暖米白 · 柔和文档风',
    primarySwatch: '#b4532a',
    railSwatch: '#231f1c',
    surfaceSwatch: '#faf7f2',
  },
  {
    id: 'glass',
    label: '清透磨砂',
    desc: '毛玻璃 · 现代悬浮感',
    primarySwatch: '#0284c7',
    railSwatch: '#0f1b2d',
    surfaceSwatch: '#f1f6fb',
  },
  {
    id: 'crimson',
    label: '绯红暗调',
    desc: '酒红绯调 · 红队安全风',
    primarySwatch: '#be185d',
    railSwatch: '#1c1218',
    surfaceSwatch: '#fdfafb',
  },
] as const;

const VALID_PRESETS = new Set<ThemePreset>(THEME_PRESETS.map((p) => p.id));

const THEME_STORAGE_KEY = 'hopfort_theme_mode';
const CONSOLE_THEME_STORAGE_KEY = 'hopfort_console_theme_mode';
const SIDEBAR_STYLE_STORAGE_KEY = 'hopfort_sidebar_style';
const THEME_PRESET_STORAGE_KEY = 'hopfort_theme_preset';
const UI_DENSITY_STORAGE_KEY = 'hopfort_ui_density';

function applyTheme(mode: ThemeMode) {
  document.documentElement.classList.toggle('dark', mode === 'dark');
  window.localStorage.setItem(THEME_STORAGE_KEY, mode);
}

function applySidebarStyle(style: SidebarStyle) {
  document.documentElement.classList.toggle('rail-light', style === 'light');
  window.localStorage.setItem(SIDEBAR_STYLE_STORAGE_KEY, style);
}

function applyPreset(preset: ThemePreset) {
  document.documentElement.dataset.themePreset = preset;
  window.localStorage.setItem(THEME_PRESET_STORAGE_KEY, preset);
}

function applyDensity(density: UiDensity) {
  document.documentElement.dataset.density = density;
  window.localStorage.setItem(UI_DENSITY_STORAGE_KEY, density);
}

const initialTheme: ThemeMode =
  typeof window !== 'undefined' && window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark'
    ? 'dark'
    : 'light';

/** Web 运维台默认采用深色沉浸外观（业界标准），独立记忆、不与后台管理端互相影响 */
const initialConsoleTheme: ThemeMode =
  typeof window !== 'undefined' &&
  window.localStorage.getItem(CONSOLE_THEME_STORAGE_KEY) === 'light'
    ? 'light'
    : 'dark';

const initialSidebarStyle: SidebarStyle =
  typeof window !== 'undefined' && window.localStorage.getItem(SIDEBAR_STYLE_STORAGE_KEY) === 'light'
    ? 'light'
    : 'dark';

const storedPreset =
  typeof window !== 'undefined' ? window.localStorage.getItem(THEME_PRESET_STORAGE_KEY) : null;
const initialPreset: ThemePreset =
  storedPreset && VALID_PRESETS.has(storedPreset as ThemePreset)
    ? (storedPreset as ThemePreset)
    : 'sentinel';

const initialDensity: UiDensity =
  typeof window !== 'undefined' && window.localStorage.getItem(UI_DENSITY_STORAGE_KEY) === 'compact'
    ? 'compact'
    : 'comfortable';

if (typeof document !== 'undefined') {
  applyTheme(initialTheme);
  applySidebarStyle(initialSidebarStyle);
  applyPreset(initialPreset);
  applyDensity(initialDensity);
}

interface ThemeState {
  mode: ThemeMode;
  consoleMode: ThemeMode;
  sidebarStyle: SidebarStyle;
  preset: ThemePreset;
  density: UiDensity;
  setMode: (mode: ThemeMode) => void;
  setConsoleMode: (mode: ThemeMode) => void;
  setSidebarStyle: (style: SidebarStyle) => void;
  setPreset: (preset: ThemePreset) => void;
  setDensity: (density: UiDensity) => void;
  resetAppearance: () => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: initialTheme,
  consoleMode: initialConsoleTheme,
  sidebarStyle: initialSidebarStyle,
  preset: initialPreset,
  density: initialDensity,
  setMode: (mode) => {
    applyTheme(mode);
    set({ mode });
  },
  setConsoleMode: (consoleMode) => {
    window.localStorage.setItem(CONSOLE_THEME_STORAGE_KEY, consoleMode);
    set({ consoleMode });
  },
  setSidebarStyle: (sidebarStyle) => {
    applySidebarStyle(sidebarStyle);
    set({ sidebarStyle });
  },
  setPreset: (preset) => {
    applyPreset(preset);
    set({ preset });
  },
  setDensity: (density) => {
    applyDensity(density);
    set({ density });
  },
  resetAppearance: () => {
    applyTheme('light');
    applySidebarStyle('dark');
    applyPreset('sentinel');
    applyDensity('comfortable');
    set({
      mode: 'light',
      sidebarStyle: 'dark',
      preset: 'sentinel',
      density: 'comfortable',
    });
  },
}));
