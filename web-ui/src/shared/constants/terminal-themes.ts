import type { ITheme } from '@xterm/xterm';
import xtermThemes from 'xterm-theme';

export interface TerminalThemePreset {
  id: string;
  label: string;
  theme: ITheme;
}

/** 精选置顶常用主题（保持历史 ID 兼容） */
const CURATED_THEME_PRESETS: TerminalThemePreset[] = [
  {
    id: 'tokyo-night',
    label: 'Tokyo Night',
    theme: {
      background: '#1a1b26',
      foreground: '#c0caf5',
      cursor: '#c0caf5',
      selectionBackground: '#33467c',
      black: '#15161e',
      red: '#f7768e',
      green: '#9ece6a',
      yellow: '#e0af68',
      blue: '#7aa2f7',
      magenta: '#bb9af7',
      cyan: '#7dcfff',
      white: '#a9b1d6',
    },
  },
  {
    id: 'dracula',
    label: 'Dracula',
    theme: {
      background: '#282a36',
      foreground: '#f8f8f2',
      cursor: '#f8f8f2',
      selectionBackground: '#44475a',
      black: '#21222c',
      red: '#ff5555',
      green: '#50fa7b',
      yellow: '#f1fa8c',
      blue: '#bd93f9',
      magenta: '#ff79c6',
      cyan: '#8be9fd',
      white: '#f8f8f2',
    },
  },
  {
    id: 'one-dark',
    label: 'One Dark',
    theme: {
      background: '#282c34',
      foreground: '#abb2bf',
      cursor: '#528bff',
      selectionBackground: '#3e4451',
      black: '#282c34',
      red: '#e06c75',
      green: '#98c379',
      yellow: '#e5c07b',
      blue: '#61afef',
      magenta: '#c678dd',
      cyan: '#56b6c2',
      white: '#abb2bf',
    },
  },
  {
    id: 'monokai',
    label: 'Monokai Pro',
    theme: {
      background: '#2d2a2e',
      foreground: '#fcfcfa',
      cursor: '#fcfcfa',
      selectionBackground: '#5b595c',
      black: '#403e41',
      red: '#ff6188',
      green: '#a9dc76',
      yellow: '#ffd866',
      blue: '#fc9867',
      magenta: '#ab9df2',
      cyan: '#78dce8',
      white: '#fcfcfa',
    },
  },
  {
    id: 'github-dark',
    label: 'GitHub Dark',
    theme: {
      background: '#0d1117',
      foreground: '#c9d1d9',
      cursor: '#58a6ff',
      selectionBackground: '#264f78',
      black: '#484f58',
      red: '#ff7b72',
      green: '#3fb950',
      yellow: '#d29922',
      blue: '#58a6ff',
      magenta: '#bc8cff',
      cyan: '#39c5cf',
      white: '#b1bac4',
    },
  },
  {
    id: 'solarized-dark',
    label: 'Solarized Dark',
    theme: {
      background: '#002b36',
      foreground: '#839496',
      cursor: '#93a1a1',
      selectionBackground: '#073642',
      black: '#073642',
      red: '#dc322f',
      green: '#859900',
      yellow: '#b58900',
      blue: '#268bd2',
      magenta: '#d33682',
      cyan: '#2aa198',
      white: '#eee8d5',
    },
  },
  {
    id: 'solarized-light',
    label: 'Solarized Light',
    theme: {
      background: '#fdf6e3',
      foreground: '#586e75',
      cursor: '#657b83',
      selectionBackground: '#eee8d5',
      black: '#073642',
      red: '#dc322f',
      green: '#859900',
      yellow: '#b58900',
      blue: '#268bd2',
      magenta: '#d33682',
      cyan: '#2aa198',
      white: '#eee8d5',
    },
  },
];

function formatThemeLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

const curatedKeys = new Set(
  CURATED_THEME_PRESETS.map((t) => t.label.toLowerCase().replace(/[^a-z0-9]/g, '')),
);

/** 引入业界标准 xterm-theme 全部 156 套 iTerm2 终端配色方案 */
const ITERM2_THEME_PRESETS: TerminalThemePreset[] = Object.entries(xtermThemes)
  .filter(([key, val]) => {
    if (key === 'default' || !val || typeof val !== 'object') return false;
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    return !curatedKeys.has(normalized);
  })
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([key, theme]) => ({
    id: `iterm-${key}`,
    label: formatThemeLabel(key),
    theme,
  }));

export const TERMINAL_THEME_PRESETS: TerminalThemePreset[] = [
  ...CURATED_THEME_PRESETS,
  ...ITERM2_THEME_PRESETS,
];

export const TERMINAL_FONT_SIZE_OPTIONS = [
  { value: '12', label: '12px' },
  { value: '13', label: '13px' },
  { value: '14', label: '14px' },
  { value: '15', label: '15px' },
  { value: '16', label: '16px' },
  { value: '18', label: '18px' },
];

export const TERMINAL_PREF_KEYS = {
  THEME: 'hopfort_terminal_theme',
  FONT_SIZE: 'hopfort_terminal_font_size',
} as const;

