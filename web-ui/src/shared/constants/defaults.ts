/**
 * 全局领域与界面常量，严禁在业务组件中散落魔法值。
 */
export const DEFAULT_PORTS = {
  SSH: 22,
  SFTP: 22,
  RDP: 3389,
  VNC: 5900,
  TELNET: 23,
  NATIVE_SSH_GATEWAY: 2222,
} as const;

export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_PAGE_SIZE: 10,
  MAX_PAGE_SIZE: 200,
  PAGE_SIZE_OPTIONS: [10, 20, 50, 100] as const,
  PAGE_SIZE_STORAGE_KEY: 'hopfort_table_page_size',
} as const;

export const DEFAULT_PAGE_SIZE = PAGINATION.DEFAULT_PAGE_SIZE;

export const TIMEOUT_MS = {
  API_REQUEST: 15_000,
  CONNECTIVITY_TEST: 10_000,
  SESSION_CONNECT: 25_000,
  RECORDING_CHUNK_WINDOW: 10_000,
} as const;

export const DIALOG_WIDTH_CLASS = {
  SM: 'max-w-[480px]',
  MD: 'max-w-[680px]',
  LG: 'max-w-[920px]',
  XL: 'max-w-[1120px]',
} as const;

export const ACCESS_SIDEBAR = {
  DEFAULT_WIDTH: 256,
  MIN_WIDTH: 180,
  MAX_WIDTH: 480,
  STORAGE_KEY: 'hopfort_access_sidebar_width',
} as const;

export const TREE_SIDEBAR = {
  DEFAULT_WIDTH: 240,
  MIN_WIDTH: 180,
  MAX_WIDTH: 460,
  STORAGE_KEY_PREFIX: 'hopfort_tree_sidebar_width_',
} as const;

export const TOOLTIP_CONFIG = {
  OPEN_DELAY_MS: 150,
  SKIP_DELAY_MS: 300,
  OFFSET_PX: 8,
  VIEWPORT_PADDING_PX: 10,
} as const;

export const SETTINGS_SYNC = {
  BROADCAST_CHANNEL: 'hopfort_settings_sync',
  CONSOLE_MODE_STORAGE_KEY: 'hopfort_console_open_mode',
} as const;

export const API_BASE_PATH = '/api/v1';

export const APP_NAME = 'HopFort';
export const APP_BRAND_CN = '步哨';
export const APP_TAGLINE = '运维安全堡垒机';
export const APP_SUBTITLE = `${APP_BRAND_CN} · ${APP_TAGLINE}`;
export const APP_WEBSITE_URL = 'https://hopfort.busoft.cn';
export const APP_GITHUB_URL = 'https://github.com/shuguang/hopfort';

