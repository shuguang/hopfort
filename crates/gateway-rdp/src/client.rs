//! guacd 异步客户端（生产模式走 Unix Domain Socket；macOS 本地调试支持 tcp://127.0.0.1:port）与沙箱网盘。

use std::fs;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::task::{Context, Poll};

use hopfort_types::{RdpEffectiveOptions, TelnetAssetOptions, VncAssetOptions};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio::net::{TcpStream, UnixStream};

use crate::RdpGatewayError;
use crate::protocol::{GuacParser, encode_instruction};

#[derive(Debug, Clone)]
pub struct RdpConnectParams {
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub width: u16,
    pub height: u16,
    pub dpi: u16,
    pub enable_drive: bool,
    pub drive_path: Option<String>,
    pub options: RdpEffectiveOptions,
}

#[derive(Debug, Clone)]
pub struct VncConnectParams {
    pub hostname: String,
    pub port: u16,
    pub password: String,
    pub width: u16,
    pub height: u16,
    pub dpi: u16,
    pub options: VncAssetOptions,
}

#[derive(Debug, Clone)]
pub struct TelnetConnectParams {
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub width: u16,
    pub height: u16,
    pub dpi: u16,
    pub options: TelnetAssetOptions,
}

/// 统一封装 UDS（生产零 TCP 标准）与本地回环 TCP（macOS Podman VM 本地调试）。
pub enum GuacStream {
    Unix(UnixStream),
    Tcp(TcpStream),
}

impl AsyncRead for GuacStream {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Unix(s) => Pin::new(s).poll_read(cx, buf),
            Self::Tcp(s) => Pin::new(s).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for GuacStream {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        match self.get_mut() {
            Self::Unix(s) => Pin::new(s).poll_write(cx, buf),
            Self::Tcp(s) => Pin::new(s).poll_write(cx, buf),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Unix(s) => Pin::new(s).poll_flush(cx),
            Self::Tcp(s) => Pin::new(s).poll_flush(cx),
        }
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Unix(s) => Pin::new(s).poll_shutdown(cx),
            Self::Tcp(s) => Pin::new(s).poll_shutdown(cx),
        }
    }
}

/// 按会话隔离的 RDP 虚拟网盘临时目录，Drop 时自动清理。
#[derive(Debug)]
pub struct RdpSandboxDrive {
    path: PathBuf,
}

impl RdpSandboxDrive {
    pub fn create(base_dir: &Path, session_id: &str) -> Result<Self, RdpGatewayError> {
        let path = base_dir.join(session_id);
        fs::create_dir_all(&path)?;
        Ok(Self { path })
    }

    pub fn path_str(&self) -> String {
        self.path.to_string_lossy().into_owned()
    }
}

impl Drop for RdpSandboxDrive {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

/// 连接 `guacd`（UDS 路径或 `tcp://127.0.0.1:port`）并完成标准 RDP 协议握手。
pub async fn connect_guacd_uds(
    endpoint: &Path,
    params: &RdpConnectParams,
) -> Result<GuacStream, RdpGatewayError> {
    let (mut stream, arg_names) =
        open_guac_stream_and_select(endpoint, "rdp", params.width, params.height, params.dpi)
            .await?;

    let w = params.width.max(640).to_string();
    let h = params.height.max(480).to_string();
    let dpi = params.dpi.max(96).to_string();

    let effective_drive_path = params
        .drive_path
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty() && *p != "/");
    let drive_enabled = params.enable_drive && effective_drive_path.is_some();

    let port_str = params.port.to_string();
    let color_depth_str = params.options.color_depth.to_string();
    let mut connect_values: Vec<String> = Vec::with_capacity(arg_names.len() + 1);
    connect_values.push("connect".to_owned());
    for name in &arg_names {
        let val = match name.as_str() {
            v if v.starts_with("VERSION_") => v.to_owned(),
            "hostname" => params.hostname.clone(),
            "port" => port_str.clone(),
            "username" => params.username.clone(),
            "password" => params.password.clone(),
            "domain" => params.options.domain.clone().unwrap_or_default(),
            "width" => w.clone(),
            "height" => h.clone(),
            "dpi" => dpi.clone(),
            "color-depth" => color_depth_str.clone(),
            "security" => params.options.security.clone(),
            "ignore-cert" if params.options.ignore_cert => "true".to_owned(),
            "console" if params.options.console => "true".to_owned(),
            "disable-audio" if params.options.disable_audio => "true".to_owned(),
            "enable-wallpaper" if params.options.enable_wallpaper => "true".to_owned(),
            "enable-theming" if params.options.enable_theming => "true".to_owned(),
            "enable-font-smoothing" if params.options.enable_font_smoothing => "true".to_owned(),
            "enable-full-window-drag" if params.options.enable_full_window_drag => {
                "true".to_owned()
            }
            "enable-desktop-composition" if params.options.enable_desktop_composition => {
                "true".to_owned()
            }
            "enable-menu-animations" if params.options.enable_menu_animations => "true".to_owned(),
            "disable-bitmap-caching" if params.options.disable_bitmap_caching => "true".to_owned(),
            "disable-offscreen-caching" if params.options.disable_offscreen_caching => {
                "true".to_owned()
            }
            "disable-glyph-caching" if params.options.disable_glyph_caching => "true".to_owned(),
            "resize-method" => "display-update".to_owned(),
            "enable-drive" if drive_enabled => "true".to_owned(),
            "create-drive-path" if drive_enabled => "true".to_owned(),
            "drive-name" if drive_enabled => "HopFort".to_owned(),
            "drive-path" if drive_enabled => effective_drive_path.unwrap_or_default().to_owned(),
            _ => String::new(),
        };
        connect_values.push(val);
    }

    let refs: Vec<&str> = connect_values.iter().map(String::as_str).collect();
    stream
        .write_all(encode_instruction(&refs).as_bytes())
        .await?;
    stream.flush().await?;

    Ok(stream)
}

async fn open_guac_stream_and_select(
    endpoint: &Path,
    select_target: &str,
    width: u16,
    height: u16,
    dpi: u16,
) -> Result<(GuacStream, Vec<String>), RdpGatewayError> {
    let endpoint_str = endpoint.to_string_lossy();
    let mut stream = if let Some(addr) = endpoint_str.strip_prefix("tcp://") {
        GuacStream::Tcp(TcpStream::connect(addr).await?)
    } else {
        GuacStream::Unix(UnixStream::connect(endpoint).await?)
    };

    stream
        .write_all(encode_instruction(&["select", select_target]).as_bytes())
        .await?;

    let mut parser = GuacParser::default();
    let mut buf = [0u8; 4096];
    let arg_names = loop {
        let n = stream.read(&mut buf).await?;
        if n == 0 {
            return Err(RdpGatewayError::Protocol(format!(
                "guacd closed connection during {select_target} handshake"
            )));
        }
        parser.push_bytes(&buf[..n]);
        let mut found = None;
        for instr in parser.drain_instructions()? {
            if instr.opcode == "args" {
                found = Some(instr.args);
                break;
            }
            if instr.opcode == "error" {
                let msg = instr
                    .args
                    .first()
                    .cloned()
                    .unwrap_or_else(|| "guacd rejected select request".to_owned());
                return Err(RdpGatewayError::Protocol(msg));
            }
        }
        if let Some(names) = found {
            break names;
        }
    };

    let w = width.max(640).to_string();
    let h = height.max(480).to_string();
    let dpi_str = dpi.max(96).to_string();
    stream
        .write_all(encode_instruction(&["size", &w, &h, &dpi_str]).as_bytes())
        .await?;
    stream
        .write_all(encode_instruction(&["audio"]).as_bytes())
        .await?;
    stream
        .write_all(encode_instruction(&["video"]).as_bytes())
        .await?;
    stream
        .write_all(
            encode_instruction(&["image", "image/png", "image/jpeg", "image/webp"]).as_bytes(),
        )
        .await?;

    Ok((stream, arg_names))
}

/// 连接 `guacd` 并完成标准 VNC 协议握手。
pub async fn connect_guacd_vnc(
    endpoint: &Path,
    params: &VncConnectParams,
) -> Result<GuacStream, RdpGatewayError> {
    let (mut stream, arg_names) =
        open_guac_stream_and_select(endpoint, "vnc", params.width, params.height, params.dpi)
            .await?;

    let port_str = params.port.to_string();
    let color_depth_str = params
        .options
        .color_depth
        .map(|v| v.to_string())
        .unwrap_or_default();
    let mut connect_values: Vec<String> = Vec::with_capacity(arg_names.len() + 1);
    connect_values.push("connect".to_owned());
    for name in &arg_names {
        let val = match name.as_str() {
            v if v.starts_with("VERSION_") => v.to_owned(),
            "hostname" => params.hostname.clone(),
            "port" => port_str.clone(),
            "password" => params.password.clone(),
            "color-depth" => color_depth_str.clone(),
            "cursor" => params.options.cursor.clone().unwrap_or_default(),
            "swap-red-blue" if params.options.swap_red_blue.unwrap_or(false) => "true".to_owned(),
            "read-only" if params.options.read_only.unwrap_or(false) => "true".to_owned(),
            _ => String::new(),
        };
        connect_values.push(val);
    }
    let refs: Vec<&str> = connect_values.iter().map(String::as_str).collect();
    stream
        .write_all(encode_instruction(&refs).as_bytes())
        .await?;
    stream.flush().await?;
    Ok(stream)
}

/// 连接 `guacd` 并完成标准 Telnet 协议握手。
pub async fn connect_guacd_telnet(
    endpoint: &Path,
    params: &TelnetConnectParams,
) -> Result<GuacStream, RdpGatewayError> {
    let (mut stream, arg_names) =
        open_guac_stream_and_select(endpoint, "telnet", params.width, params.height, params.dpi)
            .await?;

    let port_str = params.port.to_string();
    let font_size_str = params
        .options
        .font_size
        .map(|v| v.to_string())
        .unwrap_or_else(|| "14".to_owned());
    let mut connect_values: Vec<String> = Vec::with_capacity(arg_names.len() + 1);
    connect_values.push("connect".to_owned());
    for name in &arg_names {
        let val = match name.as_str() {
            v if v.starts_with("VERSION_") => v.to_owned(),
            "hostname" => params.hostname.clone(),
            "port" => port_str.clone(),
            "username" => params.username.clone(),
            "password" => params.password.clone(),
            "username-regex" => params.options.username_regex.clone().unwrap_or_default(),
            "password-regex" => params.options.password_regex.clone().unwrap_or_default(),
            "color-scheme" => params.options.color_scheme.clone().unwrap_or_default(),
            "font-size" => font_size_str.clone(),
            _ => String::new(),
        };
        connect_values.push(val);
    }
    let refs: Vec<&str> = connect_values.iter().map(String::as_str).collect();
    stream
        .write_all(encode_instruction(&refs).as_bytes())
        .await?;
    stream.flush().await?;
    Ok(stream)
}

/// 以只读模式加入已存在的 `guacd` 活跃连接（原生画面共享 / 实时监看）。
pub async fn join_guacd_readonly(
    endpoint: &Path,
    connection_id: &str,
    width: u16,
    height: u16,
    dpi: u16,
) -> Result<GuacStream, RdpGatewayError> {
    let (mut stream, arg_names) =
        open_guac_stream_and_select(endpoint, connection_id, width, height, dpi).await?;

    let mut connect_values: Vec<String> = Vec::with_capacity(arg_names.len() + 1);
    connect_values.push("connect".to_owned());
    for name in &arg_names {
        let val = match name.as_str() {
            v if v.starts_with("VERSION_") => v.to_owned(),
            "read-only" => "true".to_owned(),
            _ => String::new(),
        };
        connect_values.push(val);
    }
    let refs: Vec<&str> = connect_values.iter().map(String::as_str).collect();
    stream
        .write_all(encode_instruction(&refs).as_bytes())
        .await?;
    stream.flush().await?;

    Ok(stream)
}
