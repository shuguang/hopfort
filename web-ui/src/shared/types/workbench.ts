export interface EffectiveCapabilities {
  ssh_shell: boolean;
  sftp_upload: boolean;
  sftp_download: boolean;
  sftp_delete_rename: boolean;
  max_transfer_file_bytes: number;
  ssh_port_forwarding: boolean;
  rdp_clipboard_up: boolean;
  rdp_clipboard_down: boolean;
  rdp_file_upload: boolean;
  rdp_file_download: boolean;
  rdp_readonly_input: boolean;
}

export interface UserAssetGrant {
  asset_id: string;
  group_id: string;
  asset_name: string;
  address: string;
  os_type: 'LINUX' | 'WINDOWS' | string;
  protocol: 'SSH' | 'RDP' | 'VNC' | 'TELNET' | string;
  icon?: string | null;
  allowed_accounts: string[];
  capabilities: EffectiveCapabilities;
  policy_names: string[];
  hard_deadline: string | null;
}

export interface WorkbenchAssetGroupNode {
  id: string;
  parent_id: string | null;
  path_ids: string[];
  group_name: string;
  sort_order: number;
}

