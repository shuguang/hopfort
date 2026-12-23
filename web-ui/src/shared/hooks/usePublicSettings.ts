import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { SETTINGS_SYNC } from '@/shared/constants/defaults';

export interface WatermarkPublicConfig {
  enabled: boolean;
  show_username: boolean;
  show_client_ip: boolean;
  show_timestamp: boolean;
  show_session_code: boolean;
}

export type ConsoleOpenMode = 'WORKSPACE' | 'PURE';

export interface PublicSettingsResponse {
  site_name: string;
  copyright: string;
  app_version: string;
  app_license: string;
  password_min_len: number;
  password_require_complex: boolean;
  console_open_mode: ConsoleOpenMode;
  login_style: string;
  native_ssh_enabled: boolean;
  native_ssh_env_enabled: boolean;
  native_ssh_addr: string;
  native_ssh_host_fingerprint: string;
  native_ssh_disable_password_auth: boolean;
  client_ip: string;
  watermark_config: WatermarkPublicConfig;
}

function readCachedConsoleOpenMode(): ConsoleOpenMode {
  try {
    const raw = window.localStorage.getItem(SETTINGS_SYNC.CONSOLE_MODE_STORAGE_KEY);
    if (raw === 'PURE' || raw === 'WORKSPACE') return raw;
  } catch {
    // 忽略存储受限异常
  }
  return 'WORKSPACE';
}

function writeCachedConsoleOpenMode(mode: ConsoleOpenMode): void {
  try {
    window.localStorage.setItem(SETTINGS_SYNC.CONSOLE_MODE_STORAGE_KEY, mode);
  } catch {
    // 忽略存储受限异常
  }
}

export const DEFAULT_PUBLIC_SETTINGS: PublicSettingsResponse = {
  site_name: 'HopFort',
  copyright: '',
  app_version: '0.1.0',
  app_license: 'Apache-2.0',
  password_min_len: 8,
  password_require_complex: false,
  console_open_mode: 'WORKSPACE',
  login_style: 'T',
  native_ssh_enabled: true,
  native_ssh_env_enabled: true,
  native_ssh_addr: '0.0.0.0:2222',
  native_ssh_host_fingerprint: '',
  native_ssh_disable_password_auth: false,
  client_ip: '',
  watermark_config: {
    enabled: true,
    show_username: true,
    show_client_ip: true,
    show_timestamp: true,
    show_session_code: true,
  },
};

/** 登录页底部版权文案（优先使用自定义配置，留空时使用默认版权） */
export function formatCopyrightText(settings: PublicSettingsResponse): string {
  const custom = settings.copyright?.trim();
  if (custom) return custom;
  const year = new Date().getFullYear();
  const site = settings.site_name?.trim() || 'HopFort';
  return `© ${year} ${site} · 步哨`;
}

/** 控制台默认产品版权文案 */
export function formatOfficialCopyrightText(): string {
  const year = new Date().getFullYear();
  return `© ${year} HopFort · 步哨`;
}

/** 通知同源的所有浏览器标签页立即刷新公开系统配置（支持即时生效） */
export function notifyPublicSettingsUpdated(consoleOpenMode?: ConsoleOpenMode): void {
  if (consoleOpenMode) {
    writeCachedConsoleOpenMode(consoleOpenMode);
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(SETTINGS_SYNC.BROADCAST_CHANNEL);
      ch.postMessage({ type: 'settings_updated', ts: Date.now() });
      ch.close();
    } catch {
      // 忽略不支持 BroadcastChannel 的环境
    }
  }
}

export function usePublicSettings() {
  const queryClient = useQueryClient();

  React.useEffect(() => {
    const invalidate = () => {
      void queryClient.invalidateQueries({ queryKey: ['settings', 'public'], refetchType: 'all' });
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(SETTINGS_SYNC.BROADCAST_CHANNEL);
        channel.onmessage = invalidate;
      } catch {
        channel = null;
      }
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === SETTINGS_SYNC.CONSOLE_MODE_STORAGE_KEY) {
        invalidate();
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      channel?.close();
      window.removeEventListener('storage', onStorage);
    };
  }, [queryClient]);

  return useQuery({
    queryKey: ['settings', 'public'],
    queryFn: async () => {
      const res = await apiRequest<PublicSettingsResponse>('/settings/public');
      writeCachedConsoleOpenMode(res.console_open_mode);
      return res;
    },
    staleTime: 60_000,
    placeholderData: () => ({
      ...DEFAULT_PUBLIC_SETTINGS,
      console_open_mode: readCachedConsoleOpenMode(),
    }),
  });
}

export function buildWatermarkText(
  config: WatermarkPublicConfig,
  ctx: {
    username?: string;
    assetName?: string;
    clientIp?: string;
    sessionCode?: string;
    siteName?: string;
  },
): string {
  const parts: string[] = [];
  if (config.show_username && ctx.username) parts.push(ctx.username);
  if (ctx.assetName) parts.push(ctx.assetName);
  if (config.show_client_ip && ctx.clientIp) parts.push(ctx.clientIp);
  if (config.show_session_code && ctx.sessionCode) parts.push(ctx.sessionCode);
  if (config.show_timestamp) parts.push(new Date().toLocaleDateString());
  if (parts.length === 0) return ctx.siteName || 'HopFort';
  return parts.join(' · ');
}

