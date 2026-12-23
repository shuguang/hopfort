//! 跨 crate 共享的数据结构。

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::constants::{
    DEFAULT_MAX_TRANSFER_FILE_BYTES, DEFAULT_RDP_COLOR_DEPTH, DEFAULT_RDP_SECURITY,
};
use crate::enums::ProtocolType;

/// 全局 RDP 默认参数（持久化于 `tb_sys_settings.setting_key = 'rdp_config'`）。
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct RdpGlobalConfig {
    pub show_remote_cursor: bool,
    pub enable_wallpaper: bool,
    pub enable_theming: bool,
    pub enable_font_smoothing: bool,
    pub enable_full_window_drag: bool,
    pub enable_desktop_composition: bool,
    pub enable_menu_animations: bool,
    pub disable_bitmap_caching: bool,
    pub disable_offscreen_caching: bool,
    pub disable_glyph_caching: bool,
    pub color_depth: u8,
    pub security: String,
    pub ignore_cert: bool,
    pub disable_audio: bool,
}

impl Default for RdpGlobalConfig {
    fn default() -> Self {
        Self {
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
            color_depth: DEFAULT_RDP_COLOR_DEPTH,
            security: DEFAULT_RDP_SECURITY.to_owned(),
            ignore_cert: true,
            disable_audio: false,
        }
    }
}

/// 单台 Windows 资产的 RDP 覆盖参数（`None` 表示继承全局设置）。
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct RdpAssetOverride {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub security: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ignore_cert: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_depth: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_font_smoothing: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_wallpaper: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disable_audio: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub console: Option<bool>,
}

/// 合并全局默认与单机覆盖后最终下发给 `guacd` 的有效 RDP 参数。
#[derive(Debug, Clone)]
pub struct RdpEffectiveOptions {
    pub enable_wallpaper: bool,
    pub enable_theming: bool,
    pub enable_font_smoothing: bool,
    pub enable_full_window_drag: bool,
    pub enable_desktop_composition: bool,
    pub enable_menu_animations: bool,
    pub disable_bitmap_caching: bool,
    pub disable_offscreen_caching: bool,
    pub disable_glyph_caching: bool,
    pub color_depth: u8,
    pub security: String,
    pub ignore_cert: bool,
    pub disable_audio: bool,
    pub domain: Option<String>,
    pub console: bool,
}

impl RdpGlobalConfig {
    /// 按「全局默认 → 单机覆盖」合并出最终 RDP 握手参数。
    pub fn merge_override(&self, ov: Option<&RdpAssetOverride>) -> RdpEffectiveOptions {
        let domain = ov
            .and_then(|o| o.domain.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let security = ov
            .and_then(|o| o.security.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&self.security)
            .to_owned();
        RdpEffectiveOptions {
            enable_wallpaper: ov
                .and_then(|o| o.enable_wallpaper)
                .unwrap_or(self.enable_wallpaper),
            enable_theming: self.enable_theming,
            enable_font_smoothing: ov
                .and_then(|o| o.enable_font_smoothing)
                .unwrap_or(self.enable_font_smoothing),
            enable_full_window_drag: self.enable_full_window_drag,
            enable_desktop_composition: self.enable_desktop_composition,
            enable_menu_animations: self.enable_menu_animations,
            disable_bitmap_caching: self.disable_bitmap_caching,
            disable_offscreen_caching: self.disable_offscreen_caching,
            disable_glyph_caching: self.disable_glyph_caching,
            color_depth: ov.and_then(|o| o.color_depth).unwrap_or(self.color_depth),
            security,
            ignore_cert: ov.and_then(|o| o.ignore_cert).unwrap_or(self.ignore_cert),
            disable_audio: ov
                .and_then(|o| o.disable_audio)
                .unwrap_or(self.disable_audio),
            domain,
            console: ov.and_then(|o| o.console).unwrap_or(false),
        }
    }
}

/// 单台 VNC 资产的协议配置参数。
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct VncAssetOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_depth: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub swap_red_blue: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_only: Option<bool>,
}

/// 单台 Telnet 资产的协议配置参数。
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct TelnetAssetOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username_regex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password_regex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_scheme: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct AssetEndpoint {
    pub protocol: ProtocolType,
    pub port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rdp_options: Option<RdpAssetOverride>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vnc_options: Option<VncAssetOptions>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub telnet_options: Option<TelnetAssetOptions>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct EffectiveCapabilities {
    // SSH / SFTP 细粒度开关
    pub ssh_shell: bool,
    pub sftp_upload: bool,
    pub sftp_download: bool,
    pub sftp_delete_rename: bool,
    pub max_transfer_file_bytes: u64,
    pub ssh_port_forwarding: bool,
    // RDP 细粒度开关
    pub rdp_clipboard_up: bool,
    pub rdp_clipboard_down: bool,
    pub rdp_file_upload: bool,
    pub rdp_file_download: bool,
    pub rdp_readonly_input: bool,
}

impl Default for EffectiveCapabilities {
    fn default() -> Self {
        Self {
            ssh_shell: true,
            sftp_upload: false,
            sftp_download: false,
            sftp_delete_rename: false,
            max_transfer_file_bytes: DEFAULT_MAX_TRANSFER_FILE_BYTES,
            ssh_port_forwarding: false,
            rdp_clipboard_up: false,
            rdp_clipboard_down: false,
            rdp_file_upload: false,
            rdp_file_download: false,
            rdp_readonly_input: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct PageResult<T> {
    pub items: Vec<T>,
    pub total: u64,
    pub page: u32,
    pub page_size: u32,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rdp_merge_override_respects_global_and_asset_precedence() {
        let global = RdpGlobalConfig {
            enable_wallpaper: false,
            enable_font_smoothing: true,
            color_depth: 24,
            security: "any".to_owned(),
            ..Default::default()
        };

        let inherited = global.merge_override(None);
        assert!(!inherited.enable_wallpaper);
        assert!(inherited.enable_font_smoothing);
        assert_eq!(inherited.color_depth, 24);
        assert_eq!(inherited.security, "any");
        assert!(inherited.domain.is_none());

        let ov = RdpAssetOverride {
            security: Some("nla".to_owned()),
            domain: Some(" CORP ".to_owned()),
            color_depth: Some(32),
            enable_wallpaper: Some(true),
            console: Some(true),
            ..Default::default()
        };
        let merged = global.merge_override(Some(&ov));
        assert_eq!(merged.security, "nla");
        assert_eq!(merged.domain.as_deref(), Some("CORP"));
        assert_eq!(merged.color_depth, 32);
        assert!(merged.enable_wallpaper);
        assert!(merged.enable_font_smoothing);
        assert!(merged.console);
    }
}
