import { DEFAULT_PORTS } from '@/shared/constants/defaults';
import type {
  RdpAssetOverride,
  TelnetAssetOptions,
  VncAssetOptions,
} from '@/shared/constants/rdp';

export interface AssetGroupItem {
  id: string;
  parent_id: string | null;
  path_ids: string[];
  group_name: string;
  sort_order: number;
  asset_count: number;
  child_count: number;
}

export interface AssetEndpoint {
  protocol: 'SSH' | 'SFTP' | 'RDP' | 'VNC' | 'TELNET';
  port: number;
  rdp_options?: RdpAssetOverride;
  vnc_options?: VncAssetOptions;
  telnet_options?: TelnetAssetOptions;
}

export interface AssetPrimaryAuthSummary {
  account_id: string;
  account_name: string;
  auth_mode: 'CREDENTIAL' | 'PASSWORD' | 'SSH_KEY' | 'MANUAL';
  credential_id: string | null;
  cred_name: string | null;
}

export interface AssetItem {
  id: string;
  group_id: string;
  os_type: 'LINUX' | 'WINDOWS';
  asset_name: string;
  address: string;
  endpoints: AssetEndpoint[];
  tags: Record<string, string>;
  health_status: string;
  is_enabled: boolean;
  sort_order?: number;
  primary_auth?: AssetPrimaryAuthSummary | null;
}

export interface ConnectivityTestResult {
  asset_id: string;
  health_status: string;
  detail: string;
}

export interface AssetAccountItem {
  id: string;
  asset_id: string;
  account_name: string;
  account_mode: 'MANAGED' | 'MANUAL';
  credential_id: string | null;
}

export interface CredentialOptionItem {
  id: string;
  cred_name: string;
  login_username?: string;
  cred_type: string;
}

export type AssetProtocol = 'SSH' | 'RDP' | 'VNC' | 'TELNET';

export const ACCOUNT_MODE_OPTIONS = [
  { value: 'MANAGED', label: '托管代填 (MANAGED)' },
  { value: 'MANUAL', label: '手工输入 (MANUAL)' },
];

export const PROTOCOL_TABS = [
  { value: 'SSH', label: 'SSH / SFTP', defaultPort: DEFAULT_PORTS.SSH },
  { value: 'RDP', label: 'RDP', defaultPort: DEFAULT_PORTS.RDP },
  { value: 'VNC', label: 'VNC', defaultPort: DEFAULT_PORTS.VNC },
  { value: 'TELNET', label: 'Telnet', defaultPort: DEFAULT_PORTS.TELNET },
] as const;

