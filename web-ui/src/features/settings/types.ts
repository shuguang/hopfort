import type { ConsoleOpenMode } from '@/shared/hooks/usePublicSettings';
import type { RdpGlobalConfig } from '@/shared/constants/rdp';
import type { SshGlobalConfig } from '@/shared/constants/ssh';

export interface SiteConfig {
  site_name: string;
  copyright: string;
  session_idle_timeout_secs: number;
  password_min_len: number;
  password_require_complex: boolean;
  password_max_age_days: number;
  password_expiry_warn_days: number;
  mfa_force_global: boolean;
  mfa_stepup_enabled: boolean;
  max_login_fails: number;
  lock_duration_mins: number;
  login_session_ttl_hours: number;
  login_idle_timeout_mins: number;
  max_login_sessions_per_user: number;
  login_session_kick_oldest: boolean;
  console_open_mode: ConsoleOpenMode;
  login_style: string;
  asset_probe_interval_mins: number;
}

export interface StorageConfig {
  recording_dir: string;
  retention_days: number;
  audit_log_retention_days: number;
}

export interface WatermarkConfig {
  enabled: boolean;
  show_username: boolean;
  show_client_ip: boolean;
  show_timestamp: boolean;
  show_session_code: boolean;
}

export interface BackupScheduleConfig {
  enabled: boolean;
  interval_hours: number;
  retention_count: number;
  include_audit_logs: boolean;
}

export interface SshGatewayConfig {
  enabled: boolean;
  disable_password_auth: boolean;
  login_banner: string;
  allow_port_forwarding: boolean;
  forward_allowed_targets: string;
}

export interface BackupFileItem {
  filename: string;
  trigger_kind: 'MANUAL' | 'AUTO' | 'PRE_RESTORE' | string;
  size_bytes: number;
  created_at: string;
  include_audit_logs: boolean;
  table_count: number;
  total_rows: number;
  sha256_short: string;
}

export interface SmtpConfigView {
  enabled: boolean;
  host: string;
  port: number;
  security: string;
  username: string;
  has_password: boolean;
  from_email: string;
  from_name: string;
  global_recipients: string;
}

export interface NotifyTemplateItem {
  id: string;
  template_code: string;
  locale: string;
  template_name: string;
  category: string;
  channel_type: string;
  subject_tpl: string;
  body_tpl: string;
  content_format: string;
  available_vars: Array<{ var: string; label: string }>;
  extra_recipients: string;
  recipient_mode: string;
  is_enabled: boolean;
  is_builtin: boolean;
  updated_at: string;
}

export interface SettingsMap {
  site_config?: Partial<SiteConfig>;
  storage_config?: Partial<StorageConfig>;
  watermark_config?: Partial<WatermarkConfig>;
  backup_config?: Partial<BackupScheduleConfig>;
  rdp_config?: Partial<RdpGlobalConfig>;
  ssh_config?: Partial<SshGlobalConfig>;
  ssh_gateway_config?: Partial<SshGatewayConfig>;
}

export type SettingsSectionKey =
  | 'general'
  | 'security'
  | 'watermark'
  | 'notify'
  | 'ssh_gateway'
  | 'ssh'
  | 'rdp'
  | 'storage'
  | 'tasks'
  | 'backup'
  | 'about';

export interface ScheduledTaskItem {
  id: string;
  name: string;
  description: string;
  category: 'RETENTION' | 'VAULT' | 'SECURITY' | string;
  interval_secs: number;
  status: 'IDLE' | 'RUNNING' | 'OK' | 'FAILED' | string;
  last_run_at: string | null;
  last_duration_ms: number | null;
  last_summary: string | null;
  last_error: string | null;
  next_run_at: string | null;
  run_count: number;
}

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  site_name: 'HopFort',
  copyright: '',
  session_idle_timeout_secs: 1800,
  password_min_len: 8,
  password_require_complex: false,
  password_max_age_days: 0,
  password_expiry_warn_days: 7,
  mfa_force_global: false,
  mfa_stepup_enabled: true,
  max_login_fails: 5,
  lock_duration_mins: 15,
  login_session_ttl_hours: 8,
  login_idle_timeout_mins: 0,
  max_login_sessions_per_user: 0,
  login_session_kick_oldest: true,
  console_open_mode: 'WORKSPACE',
  login_style: 'T',
  asset_probe_interval_mins: 15,
};

export const DEFAULT_STORAGE_CONFIG: StorageConfig = {
  recording_dir: './data/recordings',
  retention_days: 180,
  audit_log_retention_days: 180,
};

export const DEFAULT_WATERMARK_CONFIG: WatermarkConfig = {
  enabled: true,
  show_username: true,
  show_client_ip: true,
  show_timestamp: true,
  show_session_code: true,
};

export const DEFAULT_BACKUP_CONFIG: BackupScheduleConfig = {
  enabled: false,
  interval_hours: 24,
  retention_count: 7,
  include_audit_logs: false,
};

export const DEFAULT_SSH_GATEWAY_CONFIG: SshGatewayConfig = {
  enabled: true,
  disable_password_auth: false,
  login_banner: '',
  allow_port_forwarding: false,
  forward_allowed_targets: '127.0.0.1:*',
};
