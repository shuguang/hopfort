//! Windows RDP WebSocket 代理路由（经 guacd UDS 隔离通信、指令流拦截、实时监看与 .guac 录像）。

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::Router;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::HeaderMap;
use axum::response::Response;
use axum::routing::get;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use chrono::Utc;
use gateway_rdp::{
    FlowDirection, GuacParser, RdpConnectParams, RdpInstructionFilter, RdpSandboxDrive,
    TelnetConnectParams, VncConnectParams, connect_guacd_telnet, connect_guacd_uds,
    connect_guacd_vnc, encode_instruction, join_guacd_readonly,
};
use ipnetwork::IpNetwork;
use hopfort_types::{
    AppError, AssetEndpoint, DEFAULT_RDP_DRIVE_DIR, DEFAULT_RDP_PORT, DEFAULT_TELNET_PORT,
    DEFAULT_VNC_PORT, PERM_SESSION_WATCH, ProtocolType, RdpEffectiveOptions, RdpGlobalConfig,
    SETTING_RDP_CONFIG, TelnetAssetOptions, VncAssetOptions,
};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use storage_record::GuacRecordWriter;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_util::sync::CancellationToken;
use tracing::{error, info};
use uuid::Uuid;
use vault_crypto::EncryptedEnvelope;

use crate::auth::extract_client_ip;
use crate::error::{ApiError, ApiResult};
use crate::policy_eval::evaluate_session_access;
use crate::routes::settings::load_session_idle_timeout_secs;
use crate::state::{ActiveSessionHandle, AppState, WsTicketPurpose};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/ws/rdp", get(ws_rdp_handler))
        .route("/ws/guac", get(ws_rdp_handler))
        .route("/ws/sessions/{id}/watch-rdp", get(ws_watch_rdp_handler))
}

#[derive(Debug, Clone)]
enum GuacProtocolConfig {
    Rdp(RdpEffectiveOptions),
    Vnc(VncAssetOptions),
    Telnet(TelnetAssetOptions),
}

impl GuacProtocolConfig {
    const fn protocol_name(&self) -> &'static str {
        match self {
            Self::Rdp(_) => "RDP",
            Self::Vnc(_) => "VNC",
            Self::Telnet(_) => "TELNET",
        }
    }

    const fn code_prefix(&self) -> &'static str {
        match self {
            Self::Rdp(_) => "R",
            Self::Vnc(_) => "V",
            Self::Telnet(_) => "T",
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct WsRdpWatchQuery {
    pub ticket: String,
    pub width: Option<u16>,
    pub height: Option<u16>,
    pub dpi: Option<u16>,
}

#[derive(Debug, Deserialize)]
pub struct WsRdpQuery {
    pub ticket: String,
    pub width: Option<u16>,
    pub height: Option<u16>,
    pub dpi: Option<u16>,
}

#[derive(Deserialize)]
struct DecryptedVaultPayload {
    secret: SecretString,
}

pub async fn ws_rdp_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Query(q): Query<WsRdpQuery>,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    let entry = state
        .ws_tickets
        .consume(&q.ticket)
        .ok_or_else(|| ApiError(AppError::Unauthorized("图形终端票据无效或已过期".to_owned())))?;
    let auth_user = entry.user;
    auth_user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    let (asset_id, account) = match entry.purpose {
        WsTicketPurpose::Rdp { asset_id, account } => (asset_id, account),
        _ => {
            return Err(ApiError(AppError::Forbidden(
                "票据用途与图形终端不匹配".to_owned(),
            )));
        }
    };
    let width = q.width.unwrap_or(1440).clamp(320, 4096);
    let height = q.height.unwrap_or(900).clamp(240, 2160);
    let dpi = q.dpi.unwrap_or(96).clamp(72, 300);
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);

    Ok(ws
        .protocols(["guacamole"])
        .on_upgrade(move |mut socket| async move {
            let grant = match evaluate_session_access(
                &state.pool,
                auth_user.user_id,
                asset_id,
                &account,
            )
            .await
            {
                Ok(Some(g)) => g,
                _ => {
                    let err_instr = gateway_rdp::encode_instruction(&[
                        "error",
                        &format!(
                            "无权连接图形资产或账号 ({account})，请检查访问授权策略"
                        ),
                        "769",
                    ]);
                    let _ = socket.send(Message::Text(err_instr.into())).await;
                    return;
                }
            };

            let (asset_name, resolved_account, hostname, port, password, rdp_options) =
                match resolve_rdp_target(&state, asset_id, &account).await {
                    Ok(v) => v,
                    Err(err) => {
                        let err_instr = gateway_rdp::encode_instruction(&[
                            "error",
                            &format!(
                                "{}（请先在「资产管理 -> 账号」绑定账号 {account} 与凭据）",
                                err.0
                            ),
                            "519",
                        ]);
                        let _ = socket.send(Message::Text(err_instr.into())).await;
                        return;
                    }
                };

            run_rdp_session(
                socket,
                state,
                auth_user.user_id,
                auth_user.username,
                client_ip,
                asset_id,
                asset_name,
                resolved_account,
                hostname,
                port,
                password,
                rdp_options,
                grant.capabilities,
                grant.hard_deadline,
                width,
                height,
                dpi,
            )
            .await;
        }))
}

#[allow(clippy::too_many_arguments)]
async fn run_rdp_session(
    mut socket: WebSocket,
    state: AppState,
    user_id: Uuid,
    username: String,
    client_ip: IpAddr,
    asset_id: Uuid,
    asset_name: String,
    account_name: String,
    hostname: String,
    port: u16,
    password: SecretString,
    proto_cfg: GuacProtocolConfig,
    caps: hopfort_types::EffectiveCapabilities,
    hard_deadline: Option<chrono::DateTime<Utc>>,
    width: u16,
    height: u16,
    dpi: u16,
) {
    let session_id = Uuid::now_v7();
    let short_hex = &session_id.simple().to_string()[24..32].to_uppercase();
    let proto_name = proto_cfg.protocol_name();
    let session_code = format!(
        "{}-{}-{short_hex}",
        proto_cfg.code_prefix(),
        Utc::now().format("%Y%m%d")
    );
    let started_at = Utc::now();

    let enable_drive = matches!(proto_cfg, GuacProtocolConfig::Rdp(_))
        && (caps.rdp_file_upload || caps.rdp_file_download);
    // guacd 的 create-drive-path 仅执行单级 mkdir，直接放在 /tmp/hopfort-rdp-<session_id> 下确保容器内无需预建父目录即可一次创建成功
    let drive_dir_name = format!("hopfort-rdp-{session_id}");
    let session_drive_path =
        enable_drive.then(|| format!("{DEFAULT_RDP_DRIVE_DIR}/{drive_dir_name}"));
    let _sandbox_drive = if enable_drive {
        RdpSandboxDrive::create(PathBuf::from(DEFAULT_RDP_DRIVE_DIR).as_path(), &drive_dir_name)
            .ok()
    } else {
        None
    };

    let guacd_sock = PathBuf::from(&state.config.guacd_sock);
    let stream_res = tokio::time::timeout(
        std::time::Duration::from_secs(hopfort_types::DEFAULT_CONNECT_TIMEOUT_SECS),
        async {
            match proto_cfg {
                GuacProtocolConfig::Rdp(options) => {
                    let params = RdpConnectParams {
                        hostname: hostname.clone(),
                        port,
                        username: account_name.clone(),
                        password: password.expose_secret().to_owned(),
                        width,
                        height,
                        dpi,
                        enable_drive,
                        drive_path: session_drive_path.clone(),
                        options,
                    };
                    connect_guacd_uds(&guacd_sock, &params).await
                }
                GuacProtocolConfig::Vnc(options) => {
                    let params = VncConnectParams {
                        hostname: hostname.clone(),
                        port,
                        password: password.expose_secret().to_owned(),
                        width,
                        height,
                        dpi,
                        options,
                    };
                    connect_guacd_vnc(&guacd_sock, &params).await
                }
                GuacProtocolConfig::Telnet(options) => {
                    let params = TelnetConnectParams {
                        hostname: hostname.clone(),
                        port,
                        username: account_name.clone(),
                        password: password.expose_secret().to_owned(),
                        width,
                        height,
                        dpi,
                        options,
                    };
                    connect_guacd_telnet(&guacd_sock, &params).await
                }
            }
        },
    )
    .await;

    let mut guac_stream = match stream_res {
        Ok(Ok(s)) => s,
        Ok(Err(err)) => {
            error!(error = %err, sock = %guacd_sock.display(), protocol = proto_name, "failed to connect guacd");
            let err_instr = gateway_rdp::encode_instruction(&[
                "error",
                &format!("连接 {proto_name} 远端服务失败: {err}"),
                "519",
            ]);
            let _ = socket.send(Message::Text(err_instr.into())).await;
            let _ = socket.send(Message::Close(None)).await;
            return;
        }
        Err(_) => {
            error!(sock = %guacd_sock.display(), protocol = proto_name, "guacd handshake timed out");
            let err_instr = gateway_rdp::encode_instruction(&[
                "error",
                &format!(
                    "连接 {proto_name} 网关超时（{} 秒未响应），请检查 guacd 服务状态",
                    hopfort_types::DEFAULT_CONNECT_TIMEOUT_SECS
                ),
                "519",
            ]);
            let _ = socket.send(Message::Text(err_instr.into())).await;
            let _ = socket.send(Message::Close(None)).await;
            return;
        }
    };

    let rel_rec_path = format!("{}/{session_id}.guac.zst", started_at.format("%Y/%m/%d"));
    let abs_rec_path = PathBuf::from(&state.config.recording_dir).join(&rel_rec_path);
    let mut recorder = GuacRecordWriter::create(&abs_rec_path).ok();
    let stored_rec_path = recorder.as_ref().map(|_| rel_rec_path.as_str());

    let _ = sqlx::query(
        r#"
        INSERT INTO tb_aud_sessions (
            id, session_code, user_id, username, client_ip, entry_channel, protocol,
            asset_id, asset_name, asset_address, account_name, started_at, recording_path
        ) VALUES ($1, $2, $3, $4, $5, 'WEB_CONSOLE', $6, $7, $8, $9, $10, $11, $12)
        "#,
    )
    .bind(session_id)
    .bind(&session_code)
    .bind(user_id)
    .bind(&username)
    .bind(IpNetwork::from(client_ip))
    .bind(proto_name)
    .bind(asset_id)
    .bind(&asset_name)
    .bind(&hostname)
    .bind(&account_name)
    .bind(started_at)
    .bind(stored_rec_path)
    .execute(&state.pool)
    .await;

    let cancel_token = CancellationToken::new();
    let watch_tx = ActiveSessionHandle::new_watch_channel();
    let bytes_tx = Arc::new(AtomicU64::new(0));
    let bytes_rx = Arc::new(AtomicU64::new(0));

    state.live_sessions.register(ActiveSessionHandle {
        session_id,
        session_code: session_code.clone(),
        user_id,
        username: username.clone(),
        client_ip: client_ip.to_string(),
        entry_channel: "WEB_CONSOLE".to_owned(),
        protocol: proto_name.to_owned(),
        asset_id,
        asset_name: asset_name.clone(),
        account_name: account_name.clone(),
        started_at,
        bytes_tx: Arc::clone(&bytes_tx),
        bytes_rx: Arc::clone(&bytes_rx),
        watch_tx: watch_tx.clone(),
        cancel_token: cancel_token.clone(),
    });

    if let Some(deadline) = hard_deadline {
        let token_clone = cancel_token.clone();
        let wait_ms = (deadline - Utc::now()).num_milliseconds().max(0) as u64;
        tokio::spawn(async move {
            tokio::select! {
                _ = tokio::time::sleep(std::time::Duration::from_millis(wait_ms)) => {
                    token_clone.cancel();
                }
                _ = token_clone.cancelled() => {}
            }
        });
    }

    let mut filter = RdpInstructionFilter::new(caps);
    let mut c2s_parser = GuacParser::default();
    let mut s2c_parser = GuacParser::default();
    let mut read_buf = [0u8; 8192];
    let mut close_reason = "NORMAL";
    let mut first_frame_received = false;
    let mut recording_started = false;
    let mut pending_init_instrs: Vec<String> = Vec::new();
    // 追踪服务端非画面流（文件下载、目录索引、剪贴板、管道），避免污染 .guac 录像与实时监看流
    let mut non_visual_server_streams: HashSet<String> = HashSet::new();
    // 追踪正在进行的 RDP 上传/下载流，落盘 tb_aud_file_transfers 审计台账
    let mut active_uploads: HashMap<String, RdpFileAuditStream> = HashMap::new();
    let mut active_downloads: HashMap<String, RdpFileAuditStream> = HashMap::new();

    let first_frame_timeout_secs = hopfort_types::DEFAULT_RDP_FIRST_FRAME_TIMEOUT_SECS;
    let first_frame_sleep =
        tokio::time::sleep(std::time::Duration::from_secs(first_frame_timeout_secs));
    tokio::pin!(first_frame_sleep);

    let idle_timeout_secs = load_session_idle_timeout_secs(&state.pool).await;
    let idle_sleep = tokio::time::sleep(std::time::Duration::from_secs(
        if idle_timeout_secs > 0 { idle_timeout_secs } else { 86_400 * 365 },
    ));
    tokio::pin!(idle_sleep);

    info!(session_code = %session_code, username = %username, asset = %asset_name, idle_timeout_secs, "web rdp session started");

    loop {
        tokio::select! {
            _ = cancel_token.cancelled() => {
                close_reason = "ADMIN_KILLED_OR_EXPIRED";
                break;
            }
            _ = &mut first_frame_sleep, if !first_frame_received => {
                close_reason = "CONNECT_TIMEOUT";
                let err_instr = encode_instruction(&[
                    "error",
                    &format!(
                        "连接目标主机超时（{first_frame_timeout_secs} 秒内未收到 {proto_name} 画面），请检查主机网络可达性、端口（{port}）及防火墙配置"
                    ),
                    "519",
                ]);
                let _ = socket.send(Message::Text(err_instr.into())).await;
                let _ = socket.send(Message::Close(None)).await;
                break;
            }
            _ = &mut idle_sleep, if idle_timeout_secs > 0 => {
                close_reason = "IDLE_TIMEOUT";
                let mins = idle_timeout_secs.div_ceil(60);
                let err_instr = encode_instruction(&[
                    "error",
                    &format!("会话已连续 {mins} 分钟无操作，已按安全策略自动断开"),
                    "520",
                ]);
                let _ = socket.send(Message::Text(err_instr.into())).await;
                break;
            }
            ws_msg = socket.recv() => {
                match ws_msg {
                    Some(Ok(Message::Text(text))) => {
                        c2s_parser.push_str(&text);
                        match c2s_parser.drain_instructions() {
                            Ok(instructions) => {
                                let mut write_failed = false;
                                for instr in instructions {
                                    if idle_timeout_secs > 0
                                        && matches!(
                                            instr.opcode.as_str(),
                                            "key" | "mouse" | "clipboard" | "file" | "put" | "get" | "blob"
                                        )
                                    {
                                        idle_sleep.as_mut().reset(
                                            tokio::time::Instant::now()
                                                + std::time::Duration::from_secs(idle_timeout_secs),
                                        );
                                    }
                                    if !filter.allow(FlowDirection::ClientToServer, &instr) {
                                        // 当策略拦截文件上传时，立即回发 ack 错误码并记录拦截审计，避免前端上传流无限等待
                                        let denied_upload = match instr.opcode.as_str() {
                                            "file" => instr.args.first().map(|s| {
                                                (s.as_str(), instr.args.get(2).map(String::as_str).unwrap_or(""))
                                            }),
                                            "put" => instr.args.get(1).map(|s| {
                                                (s.as_str(), instr.args.get(3).map(String::as_str).unwrap_or(""))
                                            }),
                                            _ => None,
                                        };
                                        if let Some((stream_id, path)) = denied_upload {
                                            record_rdp_file_transfer(
                                                &state.pool,
                                                session_id,
                                                "UPLOAD",
                                                path,
                                                0,
                                                None,
                                                false,
                                            )
                                            .await;
                                            let ack_instr = encode_instruction(&[
                                                "ack",
                                                stream_id,
                                                "当前授权策略禁止上传文件",
                                                "769",
                                            ]);
                                            let _ = socket.send(Message::Text(ack_instr.into())).await;
                                        }
                                        continue;
                                    }
                                    // 追踪已放行的 RDP 文件上传流（限制并发追踪数防内存滥用）
                                    match instr.opcode.as_str() {
                                        "file" => {
                                            if active_uploads.len() < MAX_TRACKED_GUAC_STREAMS
                                                && let (Some(sid), Some(path)) =
                                                    (instr.args.first(), instr.args.get(2))
                                            {
                                                active_uploads.insert(
                                                    sid.clone(),
                                                    RdpFileAuditStream::new(path.clone()),
                                                );
                                            }
                                        }
                                        "put" => {
                                            if active_uploads.len() < MAX_TRACKED_GUAC_STREAMS
                                                && let (Some(sid), Some(path)) =
                                                    (instr.args.get(1), instr.args.get(3))
                                            {
                                                active_uploads.insert(
                                                    sid.clone(),
                                                    RdpFileAuditStream::new(path.clone()),
                                                );
                                            }
                                        }
                                        "blob" => {
                                            if let (Some(sid), Some(b64)) =
                                                (instr.args.first(), instr.args.get(1))
                                                && let Some(st) = active_uploads.get_mut(sid)
                                            {
                                                st.push_base64(b64);
                                            }
                                        }
                                        "end" => {
                                            if let Some(sid) = instr.args.first()
                                                && let Some(st) = active_uploads.remove(sid)
                                            {
                                                let (path, size, sha) = st.finish();
                                                record_rdp_file_transfer(
                                                    &state.pool,
                                                    session_id,
                                                    "UPLOAD",
                                                    &path,
                                                    size,
                                                    Some(&sha),
                                                    true,
                                                )
                                                .await;
                                            }
                                        }
                                        _ => {}
                                    }
                                    let encoded = instr.encode();
                                    bytes_tx.fetch_add(encoded.len() as u64, Ordering::Relaxed);
                                    if guac_stream.write_all(encoded.as_bytes()).await.is_err() {
                                        write_failed = true;
                                        break;
                                    }
                                }
                                if write_failed || guac_stream.flush().await.is_err() {
                                    break;
                                }
                            }
                            Err(err) => {
                                tracing::warn!(error = %err, "c2s guac parse error, resetting buffer");
                                c2s_parser = GuacParser::default();
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(_)) => {
                        close_reason = "CLIENT_DISCONNECTED";
                        break;
                    }
                    _ => {}
                }
            }
            rd = guac_stream.read(&mut read_buf) => {
                match rd {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        s2c_parser.push_bytes(&read_buf[..n]);
                        match s2c_parser.drain_instructions() {
                            Ok(instructions) => {
                                let mut outbound = String::new();
                                for instr in instructions {
                                    // 捕获 guacd 分配的连接 ID（ready,$uuid），供只读监看原生加入
                                    if instr.opcode == "ready"
                                        && let Some(conn_id) = instr.args.first()
                                        && !conn_id.is_empty()
                                    {
                                        state
                                            .live_sessions
                                            .set_guac_connection_id(session_id, conn_id.clone());
                                    }
                                    if !filter.allow(FlowDirection::ServerToClient, &instr) {
                                    // 记录策略拦截的 RDP 文件下载尝试
                                    let denied_download = match instr.opcode.as_str() {
                                        "file" => instr.args.get(2).map(String::as_str),
                                        "body" => instr.args.get(3).map(String::as_str),
                                        _ => None,
                                    };
                                    if let Some(path) = denied_download {
                                        record_rdp_file_transfer(
                                            &state.pool,
                                            session_id,
                                            "DOWNLOAD",
                                            path,
                                            0,
                                            None,
                                            false,
                                        )
                                        .await;
                                    }
                                    continue;
                                }

                                // 判断该指令是否属于非画面流（文件传输/剪贴板/虚拟磁盘），避免写入录像与监看广播
                                let is_non_visual = match instr.opcode.as_str() {
                                    "filesystem" | "ack" => true,
                                    "clipboard" | "pipe" => {
                                        if non_visual_server_streams.len()
                                            < MAX_TRACKED_GUAC_STREAMS
                                            && let Some(sid) = instr.args.first()
                                        {
                                            non_visual_server_streams.insert(sid.clone());
                                        }
                                        true
                                    }
                                    "file" => {
                                        if let Some(sid) = instr.args.first() {
                                            if non_visual_server_streams.len()
                                                < MAX_TRACKED_GUAC_STREAMS
                                            {
                                                non_visual_server_streams.insert(sid.clone());
                                            }
                                            if active_downloads.len() < MAX_TRACKED_GUAC_STREAMS {
                                                let path = instr
                                                    .args
                                                    .get(2)
                                                    .cloned()
                                                    .unwrap_or_default();
                                                active_downloads.insert(
                                                    sid.clone(),
                                                    RdpFileAuditStream::new(path),
                                                );
                                            }
                                        }
                                        true
                                    }
                                    "body" => {
                                        if let Some(sid) = instr.args.get(1) {
                                            if non_visual_server_streams.len()
                                                < MAX_TRACKED_GUAC_STREAMS
                                            {
                                                non_visual_server_streams.insert(sid.clone());
                                            }
                                            let mime = instr
                                                .args
                                                .get(2)
                                                .map(String::as_str)
                                                .unwrap_or("");
                                            if mime != GUAC_STREAM_INDEX_MIMETYPE
                                                && active_downloads.len() < MAX_TRACKED_GUAC_STREAMS
                                            {
                                                let path = instr
                                                    .args
                                                    .get(3)
                                                    .cloned()
                                                    .unwrap_or_default();
                                                active_downloads.insert(
                                                    sid.clone(),
                                                    RdpFileAuditStream::new(path),
                                                );
                                            }
                                        }
                                        true
                                    }
                                    "blob" => {
                                        if let Some(sid) = instr.args.first() {
                                            if let (Some(b64), Some(st)) =
                                                (instr.args.get(1), active_downloads.get_mut(sid))
                                            {
                                                st.push_base64(b64);
                                            }
                                            non_visual_server_streams.contains(sid)
                                        } else {
                                            false
                                        }
                                    }
                                    "end" => {
                                        if let Some(sid) = instr.args.first() {
                                            if let Some(st) = active_downloads.remove(sid) {
                                                let (path, size, sha) = st.finish();
                                                record_rdp_file_transfer(
                                                    &state.pool,
                                                    session_id,
                                                    "DOWNLOAD",
                                                    &path,
                                                    size,
                                                    Some(&sha),
                                                    true,
                                                )
                                                .await;
                                            }
                                            non_visual_server_streams.remove(sid)
                                        } else {
                                            false
                                        }
                                    }
                                    _ => false,
                                };

                                    let encoded = instr.encode();
                                    if !is_non_visual {
                                        if !first_frame_received
                                            && is_visual_frame_opcode(&instr.opcode)
                                        {
                                            first_frame_received = true;
                                        }
                                        if let Some(rec) = recorder.as_mut() {
                                            if !recording_started {
                                                if is_visual_frame_opcode(&instr.opcode) {
                                                    recording_started = true;
                                                    for init_encoded in pending_init_instrs.drain(..) {
                                                        let _ = rec.write_instruction(
                                                            init_encoded.as_bytes(),
                                                        );
                                                    }
                                                    let _ = rec.write_instruction(encoded.as_bytes());
                                                } else if is_init_state_opcode(&instr.opcode)
                                                    && pending_init_instrs.len() < 64
                                                {
                                                    pending_init_instrs.push(encoded.clone());
                                                }
                                            } else {
                                                let _ = rec.write_instruction(encoded.as_bytes());
                                            }
                                        }
                                    }
                                    outbound.push_str(&encoded);
                                }
                                if !outbound.is_empty() {
                                    bytes_rx.fetch_add(outbound.len() as u64, Ordering::Relaxed);
                                    if socket.send(Message::Text(outbound.into())).await.is_err() {
                                        break;
                                    }
                                }
                            }
                            Err(err) => {
                                tracing::warn!(error = %err, "s2c guac parse error, resetting buffer");
                                s2c_parser = GuacParser::default();
                            }
                        }
                    }
                }
            }
        }
    }

    // 无论主会话是正常退出、超时还是被强踢，统一触发取消令牌，确保所有只读监看端立即断开并释放 guacd 连接
    cancel_token.cancel();

    if let Some(rec) = recorder {
        let _ = rec.finish();
    }
    state.live_sessions.remove(&session_id);
    let _ = sqlx::query(
        "UPDATE tb_aud_sessions SET ended_at = NOW(), bytes_tx = $1, bytes_rx = $2, close_reason = $3 WHERE id = $4",
    )
    .bind(bytes_tx.load(Ordering::Relaxed) as i64)
    .bind(bytes_rx.load(Ordering::Relaxed) as i64)
    .bind(close_reason)
    .bind(session_id)
    .execute(&state.pool)
    .await;
}

const GUAC_STREAM_INDEX_MIMETYPE: &str = "application/vnd.glyptodon.guacamole.stream-index+json";
const MAX_TRACKED_GUAC_STREAMS: usize = 256;
const MAX_AUDIT_FILE_PATH_CHARS: usize = 1024;

struct RdpFileAuditStream {
    path: String,
    size: u64,
    hasher: Sha256,
}

impl RdpFileAuditStream {
    fn new(path: String) -> Self {
        Self {
            path,
            size: 0,
            hasher: Sha256::new(),
        }
    }

    fn push_base64(&mut self, encoded: &str) {
        if let Ok(bytes) = BASE64_STANDARD.decode(encoded) {
            self.size = self.size.saturating_add(bytes.len() as u64);
            self.hasher.update(&bytes);
        }
    }

    fn finish(self) -> (String, u64, String) {
        let digest = hex::encode(self.hasher.finalize());
        (self.path, self.size, digest)
    }
}

fn sanitize_audit_file_path(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|&c| c != '\0' && !c.is_control())
        .take(MAX_AUDIT_FILE_PATH_CHARS)
        .collect();
    if cleaned.is_empty() {
        "/".to_owned()
    } else {
        cleaned
    }
}

async fn record_rdp_file_transfer(
    pool: &sqlx::PgPool,
    session_id: Uuid,
    direction: &str,
    file_path: &str,
    file_size: u64,
    sha256_hex: Option<&str>,
    allowed: bool,
) {
    let safe_path = sanitize_audit_file_path(file_path);
    let _ = sqlx::query(
        "INSERT INTO tb_aud_file_transfers (id, session_id, transfer_dir, file_path, file_size, sha256_hex, allowed) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::now_v7())
    .bind(session_id)
    .bind(direction)
    .bind(&safe_path)
    .bind(file_size as i64)
    .bind(sha256_hex)
    .bind(allowed)
    .execute(pool)
    .await;
}

fn is_visual_frame_opcode(opcode: &str) -> bool {
    matches!(
        opcode,
        "img" | "rect" | "copy" | "transfer" | "png" | "jpeg" | "webp"
    )
}

fn is_init_state_opcode(opcode: &str) -> bool {
    matches!(opcode, "size" | "name" | "cursor" | "move" | "dispose")
}

async fn resolve_rdp_target(
    state: &AppState,
    asset_id: Uuid,
    account_name: &str,
) -> ApiResult<(
    String,
    String,
    String,
    u16,
    SecretString,
    GuacProtocolConfig,
)> {
    let asset_row: Option<(String, String, serde_json::Value)> =
        sqlx::query_as("SELECT asset_name, address, endpoints FROM tb_assets WHERE id = $1")
            .bind(asset_id)
            .fetch_optional(&state.pool)
            .await?;
    let Some((asset_name, address, endpoints_json)) = asset_row else {
        return Err(ApiError(AppError::NotFound("目标资产不存在".to_owned())));
    };
    let endpoints: Vec<AssetEndpoint> = serde_json::from_value(endpoints_json).unwrap_or_default();

    let (port, proto_cfg) =
        if let Some(vnc_ep) = endpoints.iter().find(|e| e.protocol == ProtocolType::Vnc) {
            (
                vnc_ep.port,
                GuacProtocolConfig::Vnc(vnc_ep.vnc_options.clone().unwrap_or_default()),
            )
        } else if let Some(telnet_ep) = endpoints
            .iter()
            .find(|e| e.protocol == ProtocolType::Telnet)
        {
            (
                telnet_ep.port,
                GuacProtocolConfig::Telnet(telnet_ep.telnet_options.clone().unwrap_or_default()),
            )
        } else {
            let rdp_ep = endpoints.iter().find(|e| e.protocol == ProtocolType::Rdp);
            let port = rdp_ep.map(|e| e.port).unwrap_or(DEFAULT_RDP_PORT);
            let global_cfg: RdpGlobalConfig = sqlx::query_scalar::<_, serde_json::Value>(
                "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
            )
            .bind(SETTING_RDP_CONFIG)
            .fetch_optional(&state.pool)
            .await?
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
            let effective_options =
                global_cfg.merge_override(rdp_ep.and_then(|e| e.rdp_options.as_ref()));
            (port, GuacProtocolConfig::Rdp(effective_options))
        };

    let default_port = match &proto_cfg {
        GuacProtocolConfig::Rdp(_) => DEFAULT_RDP_PORT,
        GuacProtocolConfig::Vnc(_) => DEFAULT_VNC_PORT,
        GuacProtocolConfig::Telnet(_) => DEFAULT_TELNET_PORT,
    };
    let port = if port == 0 { default_port } else { port };

    let acc_row: Option<(String, String, Option<Uuid>)> = if account_name.trim().is_empty()
        || account_name.trim() == "*"
    {
        sqlx::query_as(
            "SELECT account_name, account_mode, credential_id FROM tb_asset_accounts WHERE asset_id = $1 ORDER BY account_name ASC LIMIT 1",
        )
        .bind(asset_id)
        .fetch_optional(&state.pool)
        .await?
    } else {
        sqlx::query_as(
            "SELECT account_name, account_mode, credential_id FROM tb_asset_accounts WHERE asset_id = $1 AND account_name = $2",
        )
        .bind(asset_id)
        .bind(account_name)
        .fetch_optional(&state.pool)
        .await?
    };

    let (resolved_account, secret) = match acc_row {
        Some((resolved_name, mode, Some(cred_id))) if mode == "MANAGED" => {
            type RawCred = (bool, Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>);
            let cred_row: Option<RawCred> = sqlx::query_as(
                "SELECT is_enabled, encrypted_dek, dek_nonce, ciphertext, payload_nonce FROM tb_vault_credentials WHERE id = $1",
            )
            .bind(cred_id)
            .fetch_optional(&state.pool)
            .await?;
            let Some((is_enabled, encrypted_dek, dek_nonce, ciphertext, payload_nonce)) = cred_row
            else {
                return Err(ApiError(AppError::NotFound("关联凭据不存在".to_owned())));
            };
            if !is_enabled {
                return Err(ApiError(AppError::Forbidden(
                    "该托管凭据已停用，请联系管理员启用或更换凭据".to_owned(),
                )));
            }
            let decrypted = state.cipher.decrypt(&EncryptedEnvelope {
                encrypted_dek,
                dek_nonce,
                ciphertext,
                payload_nonce,
            })?;
            let payload: DecryptedVaultPayload = serde_json::from_slice(&decrypted)
                .map_err(|_| ApiError(AppError::Internal("凭据载荷损坏".to_owned())))?;
            (resolved_name, payload.secret)
        }
        _ if matches!(
            proto_cfg,
            GuacProtocolConfig::Vnc(_) | GuacProtocolConfig::Telnet(_)
        ) =>
        {
            // VNC 无密码模式或 Telnet 交互登录允许空密码直接建立连接
            (account_name.to_owned(), SecretString::from(String::new()))
        }
        Some((_, mode, _)) if mode != "MANAGED" => {
            return Err(ApiError(AppError::Validation(
                "当前仅托管账号支持自动代填".to_owned(),
            )));
        }
        _ => {
            return Err(ApiError(AppError::NotFound(
                "目标资产未绑定托管账号".to_owned(),
            )));
        }
    };

    Ok((asset_name, resolved_account, address, port, secret, proto_cfg))
}

/// 图形会话（RDP / VNC / Telnet）实时只读监看：
/// 基于 guacd 原生 connection_id 只读加入机制（`select,<conn_id>;` + `read-only=true`），
/// 由 guacd 直接下发最新完整桌面帧并实时同步增量更新，无内存缓冲上限且不干扰主会话。
pub async fn ws_watch_rdp_handler(
    State(state): State<AppState>,
    Path(session_id): Path<Uuid>,
    Query(q): Query<WsRdpWatchQuery>,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    let entry = state
        .ws_tickets
        .consume(&q.ticket)
        .ok_or_else(|| ApiError(AppError::Unauthorized("图形监看票据无效或已过期".to_owned())))?;
    entry.user.require_perm(PERM_SESSION_WATCH)?;
    match entry.purpose {
        WsTicketPurpose::WatchRdp {
            session_id: ticket_sid,
        } if ticket_sid == session_id => {}
        _ => {
            return Err(ApiError(AppError::Forbidden(
                "图形监看票据与目标会话不匹配".to_owned(),
            )));
        }
    }

    let Some(conn_id) = state.live_sessions.get_guac_connection_id(&session_id) else {
        return Err(ApiError(AppError::NotFound(
            "目标图形会话不存在、已结束或尚未就绪".to_owned(),
        )));
    };
    let Some(session_cancel) = state.live_sessions.get_session_cancel_token(&session_id) else {
        return Err(ApiError(AppError::NotFound(
            "目标图形会话不存在或已结束".to_owned(),
        )));
    };
    let width = q.width.unwrap_or(1440).clamp(320, 4096);
    let height = q.height.unwrap_or(900).clamp(240, 2160);
    let dpi = q.dpi.unwrap_or(96).clamp(72, 300);

    Ok(ws
        .protocols(["guacamole"])
        .on_upgrade(move |mut socket| async move {
            let guacd_sock = PathBuf::from(&state.config.guacd_sock);
            let stream_res = tokio::time::timeout(
                std::time::Duration::from_secs(hopfort_types::DEFAULT_CONNECT_TIMEOUT_SECS),
                join_guacd_readonly(&guacd_sock, &conn_id, width, height, dpi),
            )
            .await;

            let mut guac_stream = match stream_res {
                Ok(Ok(s)) => s,
                Ok(Err(err)) => {
                    error!(error = %err, session_id = %session_id, "failed to join guacd session for readonly watch");
                    let err_instr = encode_instruction(&[
                        "error",
                        "实时监看连接失败或原会话已结束",
                        "519",
                    ]);
                    let _ = socket.send(Message::Text(err_instr.into())).await;
                    let _ = socket.send(Message::Close(None)).await;
                    return;
                }
                Err(_) => {
                    error!(session_id = %session_id, "guacd readonly join timed out");
                    let err_instr = encode_instruction(&[
                        "error",
                        "连接图形监看网关超时，请稍后重试",
                        "519",
                    ]);
                    let _ = socket.send(Message::Text(err_instr.into())).await;
                    let _ = socket.send(Message::Close(None)).await;
                    return;
                }
            };

            let mut c2s_parser = GuacParser::default();
            let mut s2c_parser = GuacParser::default();
            let mut read_buf = [0u8; 8192];
            // 屏蔽剪贴板、文件传输等非画面下行流，确保只读监看仅展示画面
            let mut non_visual_streams: HashSet<String> = HashSet::new();

            loop {
                tokio::select! {
                    _ = session_cancel.cancelled() => {
                        let _ = socket.send(Message::Close(None)).await;
                        break;
                    }
                    ws_msg = socket.recv() => {
                        match ws_msg {
                            Some(Ok(Message::Text(text))) => {
                                c2s_parser.push_str(&text);
                                match c2s_parser.drain_instructions() {
                                    Ok(instructions) => {
                                        let mut write_failed = false;
                                        for instr in instructions {
                                            // 只读监看仅放行 sync / nop 心跳，拦截一切键鼠、缩放与剪贴板输入
                                            if !matches!(instr.opcode.as_str(), "sync" | "nop") {
                                                continue;
                                            }
                                            let encoded = instr.encode();
                                            if guac_stream.write_all(encoded.as_bytes()).await.is_err() {
                                                write_failed = true;
                                                break;
                                            }
                                        }
                                        if write_failed || guac_stream.flush().await.is_err() {
                                            break;
                                        }
                                    }
                                    Err(_) => {
                                        c2s_parser = GuacParser::default();
                                    }
                                }
                            }
                            Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                            _ => {}
                        }
                    }
                    rd = guac_stream.read(&mut read_buf) => {
                        match rd {
                            Ok(0) | Err(_) => {
                                let _ = socket.send(Message::Close(None)).await;
                                break;
                            }
                            Ok(n) => {
                                s2c_parser.push_bytes(&read_buf[..n]);
                                match s2c_parser.drain_instructions() {
                                    Ok(instructions) => {
                                        let mut outbound = String::new();
                                        for instr in instructions {
                                            let skip = match instr.opcode.as_str() {
                                                "filesystem" | "ack" => true,
                                                "clipboard" | "pipe" | "file" => {
                                                    if non_visual_streams.len() < MAX_TRACKED_GUAC_STREAMS
                                                        && let Some(sid) = instr.args.first()
                                                    {
                                                        non_visual_streams.insert(sid.clone());
                                                    }
                                                    true
                                                }
                                                "body" => {
                                                    if non_visual_streams.len() < MAX_TRACKED_GUAC_STREAMS
                                                        && let Some(sid) = instr.args.get(1)
                                                    {
                                                        non_visual_streams.insert(sid.clone());
                                                    }
                                                    true
                                                }
                                                "blob" => instr
                                                    .args
                                                    .first()
                                                    .map(|sid| non_visual_streams.contains(sid))
                                                    .unwrap_or(false),
                                                "end" => instr
                                                    .args
                                                    .first()
                                                    .map(|sid| non_visual_streams.remove(sid))
                                                    .unwrap_or(false),
                                                _ => false,
                                            };
                                            if !skip {
                                                outbound.push_str(&instr.encode());
                                            }
                                        }
                                        if !outbound.is_empty()
                                            && socket.send(Message::Text(outbound.into())).await.is_err()
                                        {
                                            break;
                                        }
                                    }
                                    Err(err) => {
                                        tracing::warn!(error = %err, "watch s2c guac parse error, resetting buffer");
                                        s2c_parser = GuacParser::default();
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }))
}
