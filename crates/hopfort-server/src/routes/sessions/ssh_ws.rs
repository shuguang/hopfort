//! Web SSH 终端 WebSocket 桥接、高危命令实时拦截、二次确认与 asciicast 录像落盘。

use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, State};
use axum::http::HeaderMap;
use axum::response::Response;
use chrono::Utc;
use gateway_ssh::{
    CmdFilterEngine, SshTargetConfig, VtCommandTracker, connect_ssh_client, detect_zmodem,
    extract_pasted_lines,
};
use ipnetwork::IpNetwork;
use hopfort_types::CmdAction;
use russh::ChannelMsg;
use serde::Deserialize;
use storage_record::{AsciicastWriter, TextChunkAccumulator};
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};
use uuid::Uuid;

use super::cmd_loader::{
    load_cmd_filter_for_context, persist_text_chunk, record_command_audit,
    refresh_cmd_filter_if_stale, resolve_ssh_target,
};
use crate::auth::extract_client_ip;
use crate::error::{ApiError, ApiResult};
use crate::policy_eval::evaluate_session_access;
use crate::routes::settings::load_session_idle_timeout_secs;
use crate::state::{ActiveSessionHandle, AppState, WsTicketPurpose};

#[derive(Debug, Deserialize)]
pub struct WsSshQuery {
    pub ticket: String,
    pub cols: Option<u16>,
    pub rows: Option<u16>,
}


#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum WsClientEvent {
    Input { data: String },
    Resize { cols: u16, rows: u16 },
    Ping,
}


pub async fn ws_ssh_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Query(q): Query<WsSshQuery>,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    let entry = state
        .ws_tickets
        .consume(&q.ticket)
        .ok_or_else(|| ApiError(hopfort_types::AppError::Unauthorized("终端建连票据无效或已过期".to_owned())))?;
    let auth_user = entry.user;
    auth_user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    let (asset_id, account) = match entry.purpose {
        WsTicketPurpose::Ssh { asset_id, account } => (asset_id, account),
        _ => {
            return Err(ApiError(hopfort_types::AppError::Forbidden(
                "票据用途与 SSH 终端不匹配".to_owned(),
            )));
        }
    };
    let cols = q.cols.unwrap_or(120).clamp(20, 400);
    let rows = q.rows.unwrap_or(36).clamp(10, 200);
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);

    Ok(ws.on_upgrade(move |mut socket| async move {
        let grant =
            match evaluate_session_access(&state.pool, auth_user.user_id, asset_id, &account)
                .await
            {
                Ok(Some(g)) => g,
                Ok(None) => {
                    let _ = socket
                        .send(Message::Text(
                            format!(
                                "\r\n[HopFort] 无权连接该资产或目标账号 ({account})，请检查「访问授权」策略\r\n"
                            )
                            .into(),
                        ))
                        .await;
                    return;
                }
                Err(err) => {
                    let _ = socket
                        .send(Message::Text(
                            format!("\r\n[HopFort] 授权校验异常: {}\r\n", err.0).into(),
                        ))
                        .await;
                    return;
                }
            };

        if !grant.capabilities.ssh_shell {
            let _ = socket
                .send(Message::Text(
                    "\r\n[HopFort] 当前授权策略禁止 SSH 交互终端\r\n".into(),
                ))
                .await;
            return;
        }

        let (asset_name, target_cfg) = match resolve_ssh_target(&state, asset_id, &account).await
        {
            Ok(res) => res,
            Err(err) => {
                let _ = socket
                    .send(Message::Text(
                        format!(
                            "\r\n[HopFort] {}（请先在「资产管理 -> 账号」中为该主机绑定账号 {account} 与凭据）\r\n",
                            err.0
                        )
                        .into(),
                    ))
                    .await;
                return;
            }
        };

        let (filter_engine, _) = match load_cmd_filter_for_context(
            &state,
            auth_user.user_id,
            asset_id,
            &target_cfg.username,
            &grant.cmd_rule_group_ids,
        )
        .await
        {
            Ok(f) => f,
            Err(err) => {
                let _ = socket
                    .send(Message::Text(
                        format!("\r\n[HopFort] 加载命令过滤规则失败: {}\r\n", err.0).into(),
                    ))
                    .await;
                return;
            }
        };

        run_web_ssh_session(
            socket,
            state,
            auth_user.user_id,
            auth_user.username,
            client_ip,
            asset_id,
            asset_name,
            account,
            target_cfg,
            grant.capabilities,
            grant.hard_deadline,
            filter_engine,
            cols,
            rows,
        )
        .await;
    }))
}

#[allow(clippy::too_many_arguments)]
async fn run_web_ssh_session(
    mut socket: WebSocket,
    state: AppState,
    user_id: Uuid,
    username: String,
    client_ip: IpAddr,
    asset_id: Uuid,
    asset_name: String,
    account_name: String,
    target_cfg: SshTargetConfig,
    caps: hopfort_types::EffectiveCapabilities,
    hard_deadline: Option<chrono::DateTime<Utc>>,
    mut filter_engine: CmdFilterEngine,
    cols: u16,
    rows: u16,
) {
    let session_id = Uuid::now_v7();
    let short_hex = &session_id.simple().to_string()[24..32].to_uppercase();
    let session_code = format!("S-{}-{short_hex}", Utc::now().format("%Y%m%d"));
    let started_at = Utc::now();

    let rel_rec_path = format!("{}/{session_id}.cast.zst", started_at.format("%Y/%m/%d"));
    let abs_rec_path = PathBuf::from(&state.config.recording_dir).join(&rel_rec_path);

    let ssh_handle = match tokio::time::timeout(
        std::time::Duration::from_secs(hopfort_types::DEFAULT_CONNECT_TIMEOUT_SECS),
        connect_ssh_client(&target_cfg),
    )
    .await
    {
        Ok(Ok(h)) => h,
        Ok(Err(err)) => {
            let _ = socket
                .send(Message::Text(
                    format!("\r\n[HopFort] 连接目标主机失败: {err}\r\n").into(),
                ))
                .await;
            return;
        }
        Err(_) => {
            let _ = socket
                .send(Message::Text(
                    format!(
                        "\r\n[HopFort] 连接目标主机超时（{} 秒未响应），请检查主机网络可达性与 SSH 端口\r\n",
                        hopfort_types::DEFAULT_CONNECT_TIMEOUT_SECS
                    )
                    .into(),
                ))
                .await;
            return;
        }
    };

    let mut channel = match ssh_handle.channel_open_session().await {
        Ok(ch) => ch,
        Err(err) => {
            let _ = socket
                .send(Message::Text(
                    format!("\r\n[HopFort] 打开 SSH 通道失败: {err}\r\n").into(),
                ))
                .await;
            return;
        }
    };

    if let Err(err) = channel
        .request_pty(
            false,
            "xterm-256color",
            u32::from(cols),
            u32::from(rows),
            0,
            0,
            &[],
        )
        .await
    {
        let _ = socket
            .send(Message::Text(
                format!("\r\n[HopFort] 请求 PTY 失败: {err}\r\n").into(),
            ))
            .await;
        return;
    }
    if let Err(err) = channel.request_shell(false).await {
        let _ = socket
            .send(Message::Text(
                format!("\r\n[HopFort] 启动 Shell 失败: {err}\r\n").into(),
            ))
            .await;
        return;
    }
    state.live_sessions.set_ssh_size(session_id, cols, rows);

    let mut recorder = AsciicastWriter::create(&abs_rec_path, cols, rows, &asset_name).ok();
    let stored_rec_path = recorder.as_ref().map(|_| rel_rec_path.as_str());

    let _ = sqlx::query(
        r#"
        INSERT INTO tb_aud_sessions (
            id, session_code, user_id, username, client_ip, entry_channel, protocol,
            asset_id, asset_name, asset_address, account_name, started_at, recording_path
        ) VALUES ($1, $2, $3, $4, $5, 'WEB_CONSOLE', 'SSH', $6, $7, $8, $9, $10, $11)
        "#,
    )
    .bind(session_id)
    .bind(&session_code)
    .bind(user_id)
    .bind(&username)
    .bind(IpNetwork::from(client_ip))
    .bind(asset_id)
    .bind(&asset_name)
    .bind(&target_cfg.host)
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
        protocol: "SSH".to_owned(),
        asset_id,
        asset_name: asset_name.clone(),
        account_name: account_name.clone(),
        started_at,
        bytes_tx: Arc::clone(&bytes_tx),
        bytes_rx: Arc::clone(&bytes_rx),
        watch_tx: watch_tx.clone(),
        cancel_token: cancel_token.clone(),
    });

    // 若策略或账号存在硬截止时间，挂载精确到期踢线任务（会话提前结束时立即释放定时器）
    if let Some(deadline) = hard_deadline {
        let token_clone = cancel_token.clone();
        let wait_secs = (deadline - Utc::now()).num_milliseconds().max(0) as u64;
        tokio::spawn(async move {
            tokio::select! {
                _ = tokio::time::sleep(std::time::Duration::from_millis(wait_secs)) => {
                    token_clone.cancel();
                }
                _ = token_clone.cancelled() => {}
            }
        });
    }

    let mut chunk_acc = TextChunkAccumulator::default();
    let mut vt_tracker = VtCommandTracker::new(rows, cols);
    let mut raw_input_buf = String::new();
    let mut loaded_cmd_version = state.current_cmd_filter_version();
    let mut pending_confirm: Option<(String, String)> = None;
    let mut close_reason = "NORMAL";

    let idle_timeout_secs = load_session_idle_timeout_secs(&state.pool).await;
    let idle_sleep = tokio::time::sleep(std::time::Duration::from_secs(
        if idle_timeout_secs > 0 { idle_timeout_secs } else { 86_400 * 365 },
    ));
    tokio::pin!(idle_sleep);

    info!(session_code = %session_code, username = %username, asset = %asset_name, idle_timeout_secs, "web ssh session started");

    loop {
        tokio::select! {
            _ = cancel_token.cancelled() => {
                close_reason = "ADMIN_KILLED_OR_EXPIRED";
                let _ = socket.send(Message::Text("\r\n[HopFort] 会话已被管理员终止或授权已到期\r\n".into())).await;
                break;
            }
            _ = &mut idle_sleep, if idle_timeout_secs > 0 => {
                close_reason = "IDLE_TIMEOUT";
                let mins = idle_timeout_secs.div_ceil(60);
                let _ = socket
                    .send(Message::Text(
                        format!("\r\n\x1b[33m[HopFort] 会话已连续 {mins} 分钟无操作，已按安全策略自动断开\x1b[0m\r\n")
                            .into(),
                    ))
                    .await;
                break;
            }
            ws_msg = socket.recv() => {
                match ws_msg {
                    Some(Ok(Message::Text(text))) => {
                        if let Ok(evt) = serde_json::from_str::<WsClientEvent>(&text) {
                            match evt {
                                WsClientEvent::Ping => {}
                                WsClientEvent::Resize { cols: c, rows: r } => {
                                    let c = c.clamp(20, 400);
                                    let r = r.clamp(10, 200);
                                    vt_tracker.resize(r, c);
                                    state.live_sessions.set_ssh_size(session_id, c, r);
                                    let _ = channel.window_change(u32::from(c), u32::from(r), 0, 0).await;
                                }
                                WsClientEvent::Input { data } => {
                                    if idle_timeout_secs > 0 {
                                        idle_sleep.as_mut().reset(
                                            tokio::time::Instant::now()
                                                + std::time::Duration::from_secs(idle_timeout_secs),
                                        );
                                    }
                                    // 0. 若当前处于高危命令二次确认状态，接管键盘输入（输入 YES 回车放行，其他取消）
                                    if let Some((pending_raw, mut buf)) = pending_confirm.take() {
                                        if data.contains('\x03') || data.contains('\x1b') {
                                            let _ = socket
                                                .send(Message::Text(
                                                    "\r\n\x1b[33m[HopFort] 已取消执行高危命令\x1b[0m\r\n"
                                                        .into(),
                                                ))
                                                .await;
                                            let _ = channel.data(&[0x03][..]).await;
                                            continue;
                                        }
                                        if data.contains('\r') || data.contains('\n') {
                                            if buf.trim().eq_ignore_ascii_case("yes") {
                                                let _ = socket
                                                    .send(Message::Text(
                                                        "\r\n\x1b[32m[HopFort] 已确认，继续执行...\x1b[0m\r\n"
                                                            .into(),
                                                    ))
                                                    .await;
                                                let raw = pending_raw.as_bytes();
                                                bytes_tx.fetch_add(raw.len() as u64, Ordering::Relaxed);
                                                if channel.data(raw).await.is_err() {
                                                    break;
                                                }
                                            } else {
                                                let _ = socket
                                                    .send(Message::Text(
                                                        "\r\n\x1b[33m[HopFort] 未输入 yes，已取消执行\x1b[0m\r\n"
                                                            .into(),
                                                    ))
                                                    .await;
                                                let _ = channel.data(&[0x03][..]).await;
                                            }
                                            continue;
                                        }
                                        let mut echo = String::new();
                                        for ch in data.chars() {
                                            if ch == '\x7f' || ch == '\x08' {
                                                if buf.pop().is_some() {
                                                    echo.push_str("\x08 \x08");
                                                }
                                            } else if ch.is_ascii_graphic() && buf.len() < 16 {
                                                buf.push(ch);
                                                echo.push(ch);
                                            }
                                        }
                                        if !echo.is_empty() {
                                            let _ = socket.send(Message::Text(echo.into())).await;
                                        }
                                        pending_confirm = Some((pending_raw, buf));
                                        continue;
                                    }

                                    // 1. 多行粘贴整段原子预检：任一行命中阻断/踢线/二次确认即整段拦截，避免半残执行
                                    if data.contains('\n') || data.contains("\x1b[200~") {
                                        refresh_cmd_filter_if_stale(
                                            &state,
                                            user_id,
                                            asset_id,
                                            &account_name,
                                            &mut loaded_cmd_version,
                                            &mut filter_engine,
                                        )
                                        .await;
                                        let lines = extract_pasted_lines(&data);
                                        let batch_verdict = filter_engine.evaluate_batch(&lines);
                                        let offset_ms =
                                            recorder.as_ref().map(|r| r.elapsed_ms() as i32).unwrap_or(0);
                                        for line in &lines {
                                            let v = filter_engine.evaluate(line);
                                            record_command_audit(&state, session_id, line, &v, offset_ms).await;
                                        }
                                        match batch_verdict.action {
                                            CmdAction::Terminate => {
                                                let hint = batch_verdict.hint_message.unwrap_or_default();
                                                let _ = socket
                                                    .send(Message::Text(
                                                        format!("\r\n\x1b[1;31m[HopFort 高危阻断并踢线]\x1b[0m {hint}\r\n")
                                                            .into(),
                                                    ))
                                                    .await;
                                                close_reason = "HIGH_RISK_TERMINATED";
                                                cancel_token.cancel();
                                                continue;
                                            }
                                            CmdAction::Reject | CmdAction::Confirm => {
                                                let hint = batch_verdict.hint_message.unwrap_or_default();
                                                let seg = batch_verdict.matched_segment.unwrap_or_default();
                                                let _ = socket
                                                    .send(Message::Text(
                                                        format!("\r\n\x1b[1;31m[HopFort 粘贴拦截]\x1b[0m 检测到高危片段「{seg}」已拦截整段粘贴：{hint}\r\n")
                                                            .into(),
                                                    ))
                                                    .await;
                                                let _ = channel.data(&[0x03][..]).await;
                                                continue;
                                            }
                                            CmdAction::Alert | CmdAction::Allow => {}
                                        }
                                    } else if data.contains('\r') || data.contains('\n') {
                                        if vt_tracker.is_alternate_screen() {
                                            raw_input_buf.clear();
                                        } else {
                                        // 2. 双引擎互补拦截：合并 vt100 屏幕还原命令（防 Tab/退格）与本地输入缓冲（防快捷命令单包直发与 stty -echo 关回显绕过）
                                        let mut candidates: Vec<String> = Vec::new();
                                        let vt_cmd = vt_tracker.current_command();
                                        if !vt_cmd.is_empty() {
                                            candidates.push(vt_cmd);
                                        }
                                        for part in data.split(['\r', '\n']) {
                                            push_terminal_input_chars(&mut raw_input_buf, part);
                                            let trimmed = raw_input_buf.trim().to_owned();
                                            raw_input_buf.clear();
                                            if !trimmed.is_empty() && !candidates.iter().any(|c| c == &trimmed) {
                                                candidates.push(trimmed);
                                            }
                                        }
                                        if !candidates.is_empty() {
                                            refresh_cmd_filter_if_stale(
                                                &state,
                                                user_id,
                                                asset_id,
                                                &account_name,
                                                &mut loaded_cmd_version,
                                                &mut filter_engine,
                                            )
                                            .await;
                                            let mut strictest = None;
                                            let mut strictest_rank: i32 = -1;
                                            for cmd in &candidates {
                                                let v = filter_engine.evaluate(cmd);
                                                let rank = match v.action {
                                                    CmdAction::Terminate => 4,
                                                    CmdAction::Reject => 3,
                                                    CmdAction::Confirm => 2,
                                                    CmdAction::Alert => 1,
                                                    CmdAction::Allow => 0,
                                                };
                                                if rank > strictest_rank {
                                                    strictest_rank = rank;
                                                    strictest = Some((cmd.clone(), v));
                                                }
                                            }
                                            if let Some((cmd, verdict)) = strictest {
                                                let offset_ms = recorder.as_ref().map(|r| r.elapsed_ms() as i32).unwrap_or(0);
                                                record_command_audit(&state, session_id, &cmd, &verdict, offset_ms).await;
                                                match verdict.action {
                                                    CmdAction::Terminate => {
                                                        let hint = verdict.hint_message.unwrap_or_default();
                                                        let _ = socket
                                                            .send(Message::Text(
                                                                format!("\r\n\x1b[1;31m[HopFort 高危阻断并踢线]\x1b[0m {hint}\r\n")
                                                                    .into(),
                                                            ))
                                                            .await;
                                                        close_reason = "HIGH_RISK_TERMINATED";
                                                        cancel_token.cancel();
                                                        continue;
                                                    }
                                                    CmdAction::Reject => {
                                                        let hint = verdict.hint_message.unwrap_or_default();
                                                        let _ = socket
                                                            .send(Message::Text(
                                                                format!("\r\n\x1b[1;31m[HopFort 安全拦截]\x1b[0m {hint}\r\n")
                                                                    .into(),
                                                            ))
                                                            .await;
                                                        let _ = channel.data(&[0x03][..]).await;
                                                        continue;
                                                    }
                                                    CmdAction::Confirm => {
                                                        let hint = verdict.hint_message.unwrap_or_default();
                                                        let _ = socket
                                                            .send(Message::Text(
                                                                format!(
                                                                    "\r\n\x1b[1;33m[HopFort 高危二次确认]\x1b[0m {hint}\r\n确认继续执行请输入 \x1b[1;32myes\x1b[0m（不区分大小写）后回车，其他内容取消: "
                                                                )
                                                                .into(),
                                                            ))
                                                            .await;
                                                        pending_confirm = Some((data, String::new()));
                                                        continue;
                                                    }
                                                    CmdAction::Alert | CmdAction::Allow => {}
                                                }
                                            }
                                        }
                                        }
                                    } else if vt_tracker.is_alternate_screen() {
                                        raw_input_buf.clear();
                                    } else {
                                        push_terminal_input_chars(&mut raw_input_buf, &data);
                                    }

                                    let raw = data.as_bytes();
                                    bytes_tx.fetch_add(raw.len() as u64, Ordering::Relaxed);
                                    if channel.data(raw).await.is_err() {
                                        break;
                                    }
                                }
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
            ssh_msg = channel.wait() => {
                match ssh_msg {
                    Some(ChannelMsg::Data { data }) => {
                        let slice = data.as_ref();
                        // ZMODEM 嗅探拦截
                        if let Some(dir) = detect_zmodem(slice)
                            && let Some(cancel_seq) = gateway_ssh::zmodem::zmodem_cancel_if_blocked(dir, &caps)
                        {
                            warn!(session_code = %session_code, ?dir, "zmodem transfer blocked");
                            let _ = channel.data(cancel_seq).await;
                            let _ = socket.send(Message::Text("\r\n[HopFort] 当前策略禁止 ZMODEM 文件传输\r\n".into())).await;
                            continue;
                        }

                        bytes_rx.fetch_add(slice.len() as u64, Ordering::Relaxed);
                        vt_tracker.process_output(slice);
                        let _ = watch_tx.send(slice.to_vec());

                        let text = String::from_utf8_lossy(slice);
                        if let Some(rec) = recorder.as_mut()
                            && let Ok(offset_ms) = rec.write_output(&text)
                            && let Some(chunk) = chunk_acc.push(offset_ms, &text)
                        {
                            persist_text_chunk(&state.pool, session_id, chunk.offset_ms, &chunk.clean_text).await;
                        }

                        if socket.send(Message::Text(text.into_owned().into())).await.is_err() {
                            break;
                        }
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                    _ => {}
                }
            }
        }
    }

    if let Some(chunk) = chunk_acc.flush() {
        persist_text_chunk(&state.pool, session_id, chunk.offset_ms, &chunk.clean_text).await;
    }
    if let Some(rec) = recorder
        && let Err(err) = rec.finish()
    {
        error!(error = %err, session_code = %session_code, "failed to finish asciicast recording");
    }

    cancel_token.cancel();
    state.live_sessions.remove(&session_id);
    let _ = sqlx::query(
        r#"
        UPDATE tb_aud_sessions
        SET ended_at = NOW(), bytes_tx = $1, bytes_rx = $2, close_reason = $3
        WHERE id = $4
        "#,
    )
    .bind(bytes_tx.load(Ordering::Relaxed) as i64)
    .bind(bytes_rx.load(Ordering::Relaxed) as i64)
    .bind(close_reason)
    .bind(session_id)
    .execute(&state.pool)
    .await;
}

/// 将 Web 终端键盘输入追加到本地输入缓冲，自动跳过 ANSI CSI/SS3 转义序列（如方向键 `\x1b[A`），
/// 正确处理退格（`\x7f`/`\x08`）和行清空（Ctrl+C `\x03` / Ctrl+U `\x15`）。
fn push_terminal_input_chars(buf: &mut String, input: &str) {
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\x1b' => {
                // 跳过 CSI (`\x1b[...<final>`) 或 SS3 (`\x1bO<char>`) 转义序列
                match chars.peek().copied() {
                    Some('[') => {
                        chars.next();
                        for c in chars.by_ref() {
                            if ('@'..='~').contains(&c) {
                                break;
                            }
                        }
                    }
                    Some('O') => {
                        chars.next();
                        let _ = chars.next();
                    }
                    _ => {}
                }
            }
            '\x7f' | '\x08' => {
                buf.pop();
            }
            '\x03' | '\x15' => {
                buf.clear();
            }
            c if !c.is_control() && buf.len() < 4096 => {
                buf.push(c);
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::push_terminal_input_chars;

    #[test]
    fn terminal_input_buffer_skips_escape_sequences_and_handles_edits() {
        let mut buf = String::new();
        push_terminal_input_chars(&mut buf, "rm -rx\x7ff /\x1b[A\x1b[D");
        assert_eq!(buf, "rm -rf /");
        push_terminal_input_chars(&mut buf, "\x03ls -la");
        assert_eq!(buf, "ls -la");
    }
}

