//! 活跃会话管控（列表/强踢/实时监看）、主机监控 WebSocket 与子模块聚合（`ssh_ws` / `sftp` / `cmd_loader`）。

pub mod cmd_loader;
pub mod sftp;
pub mod ssh_ws;

pub(crate) use cmd_loader::{
    load_cmd_filter_for_context, persist_text_chunk, record_command_audit,
    refresh_cmd_filter_if_stale, resolve_ssh_target,
};
pub use sftp::*;
pub use ssh_ws::*;

use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use hopfort_types::{
    AppError, DEFAULT_WS_TICKET_TTL_SECS, PERM_SESSION_KILL, PERM_SESSION_READ,
    PERM_SESSION_WATCH, PERM_WORKBENCH_ACCESS,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::policy_eval::evaluate_session_access;
use crate::state::{ActiveSessionSummary, AppState, WsTicketPurpose};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/sessions/active", get(list_active_sessions))
        .route("/sessions/{id}/kill", post(kill_session))
        .route("/sessions/ws-ticket", post(issue_ws_ticket))
        .route("/ws/ssh", get(ws_ssh_handler))
        .route("/ws/sessions/{id}/watch", get(ws_watch_handler))
        .route("/ws/assets/{asset_id}/metrics", get(ws_asset_metrics_handler))
        .route("/sftp/{asset_id}/list", get(sftp_list_dir))
        .route(
            "/sftp/{asset_id}/upload",
            post(sftp_upload_file).layer(DefaultBodyLimit::max(512 * 1024 * 1024)),
        )
        .route("/sftp/{asset_id}/download", get(sftp_download_file))
        .route("/sftp/{asset_id}/mkdir", post(sftp_mkdir))
        .route("/sftp/{asset_id}/rename", post(sftp_rename))
        .route("/sftp/{asset_id}/remove", delete(sftp_remove))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct IssueWsTicketRequest {
    /// 目标 WebSocket 通道：SSH / RDP / METRICS / WATCH_SSH / WATCH_RDP
    pub channel: String,
    pub asset_id: Option<Uuid>,
    pub account: Option<String>,
    pub session_id: Option<Uuid>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct IssueWsTicketResponse {
    pub ticket: String,
    pub expires_in_secs: u64,
}

#[derive(Debug, Deserialize)]
pub struct WsWatchQuery {
    pub ticket: String,
}

#[derive(Debug, Deserialize)]
pub struct WsMetricsQuery {
    pub ticket: String,
}

/// 签发一次性短期 WebSocket 建连票据（30 秒过期、用完即焚、服务端绑定资产/账号或会话，杜绝 URL 泄露 JWT）。
#[utoipa::path(
    post,
    path = "/api/v1/sessions/ws-ticket",
    request_body = IssueWsTicketRequest,
    responses((status = 200, body = IssueWsTicketResponse))
)]
pub async fn issue_ws_ticket(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<IssueWsTicketRequest>,
) -> ApiResult<Json<IssueWsTicketResponse>> {
    let channel = req.channel.trim().to_ascii_uppercase();
    let purpose = match channel.as_str() {
        "SSH" | "RDP" | "METRICS" => {
            user.require_perm(PERM_WORKBENCH_ACCESS)?;
            let asset_id = req
                .asset_id
                .ok_or_else(|| ApiError(AppError::Validation("缺少目标资产 ID".to_owned())))?;
            let account = req
                .account
                .as_deref()
                .map(str::trim)
                .filter(|a| !a.is_empty() && *a != "*")
                .ok_or_else(|| ApiError(AppError::Validation("缺少有效的目标登录账号".to_owned())))?
                .to_owned();
            // 签发票据前即完成五元组权限预检，避免为无权用户签发无效票据
            let Some(_) =
                evaluate_session_access(&state.pool, user.user_id, asset_id, &account).await?
            else {
                return Err(ApiError(AppError::Forbidden(format!(
                    "无权连接该资产或目标账号 ({account})，请检查「访问授权」策略"
                ))));
            };
            match channel.as_str() {
                "SSH" => WsTicketPurpose::Ssh { asset_id, account },
                "RDP" => WsTicketPurpose::Rdp { asset_id, account },
                _ => WsTicketPurpose::Metrics { asset_id, account },
            }
        }
        "WATCH_SSH" | "WATCH_RDP" => {
            user.require_perm(PERM_SESSION_WATCH)?;
            let session_id = req
                .session_id
                .ok_or_else(|| ApiError(AppError::Validation("缺少目标会话 ID".to_owned())))?;
            if channel == "WATCH_SSH" {
                WsTicketPurpose::WatchSsh { session_id }
            } else {
                WsTicketPurpose::WatchRdp { session_id }
            }
        }
        _ => {
            return Err(ApiError(AppError::Validation(
                "不支持的 WebSocket 通道类型".to_owned(),
            )));
        }
    };

    let ticket = state.ws_tickets.issue(user, purpose);
    Ok(Json(IssueWsTicketResponse {
        ticket,
        expires_in_secs: DEFAULT_WS_TICKET_TTL_SECS,
    }))
}


#[utoipa::path(get, path = "/api/v1/sessions/active", responses((status = 200, body = [ActiveSessionSummary])))]
pub async fn list_active_sessions(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<ActiveSessionSummary>>> {
    user.require_perm(PERM_SESSION_READ)?;
    Ok(Json(state.live_sessions.list_active()))
}

#[utoipa::path(post, path = "/api/v1/sessions/{id}/kill", responses((status = 200)))]
pub async fn kill_session(
    State(state): State<AppState>,
    user: AuthUser,
    Path(session_id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SESSION_KILL)?;
    let killed = state.live_sessions.kill_session(&session_id);
    if !killed {
        return Err(ApiError(AppError::NotFound(
            "活跃会话不存在或已结束".to_owned(),
        )));
    }
    record_change_log(
        &state.pool,
        &user,
        "SESSION_KILL",
        "SESSION",
        Some(session_id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn ws_watch_handler(
    State(state): State<AppState>,
    Path(session_id): Path<Uuid>,
    Query(q): Query<WsWatchQuery>,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    let entry = state
        .ws_tickets
        .consume(&q.ticket)
        .ok_or_else(|| ApiError(AppError::Unauthorized("监看票据无效或已过期".to_owned())))?;
    entry.user.require_perm(PERM_SESSION_WATCH)?;
    match entry.purpose {
        WsTicketPurpose::WatchSsh {
            session_id: ticket_sid,
        } if ticket_sid == session_id => {}
        _ => {
            return Err(ApiError(AppError::Forbidden(
                "监看票据与目标会话不匹配".to_owned(),
            )));
        }
    }

    let Some(mut rx) = state.live_sessions.subscribe_watch(&session_id) else {
        return Err(ApiError(AppError::NotFound(
            "活跃会话不存在或已结束".to_owned(),
        )));
    };
    let initial_size = state.live_sessions.get_ssh_size(&session_id);
    let sessions_ref = Arc::clone(&state.live_sessions);

    Ok(ws.on_upgrade(move |mut socket: WebSocket| async move {
        if let Some((cols, rows)) = initial_size {
            let init_msg = serde_json::json!({ "type": "resize", "cols": cols, "rows": rows });
            if socket
                .send(Message::Text(init_msg.to_string().into()))
                .await
                .is_err()
            {
                return;
            }
        }
        let mut last_size = initial_size;
        while let Ok(chunk) = rx.recv().await {
            if let Some(cur_size) = sessions_ref.get_ssh_size(&session_id)
                && last_size != Some(cur_size)
            {
                last_size = Some(cur_size);
                let resize_msg =
                    serde_json::json!({ "type": "resize", "cols": cur_size.0, "rows": cur_size.1 });
                if socket
                    .send(Message::Text(resize_msg.to_string().into()))
                    .await
                    .is_err()
                {
                    break;
                }
            }
            let text = String::from_utf8_lossy(&chunk).into_owned();
            let data_msg = serde_json::json!({ "type": "data", "data": text });
            if socket
                .send(Message::Text(data_msg.to_string().into()))
                .await
                .is_err()
            {
                break;
            }
        }
    }))
}


/// Linux 主机实时资源监控 WebSocket：同主机多窗口共享服务端唯一采集协程，全部关闭后自动释放。
pub async fn ws_asset_metrics_handler(
    State(state): State<AppState>,
    Path(asset_id): Path<Uuid>,
    Query(q): Query<WsMetricsQuery>,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    let entry = state
        .ws_tickets
        .consume(&q.ticket)
        .ok_or_else(|| ApiError(AppError::Unauthorized("监控票据无效或已过期".to_owned())))?;
    entry.user.require_perm(PERM_WORKBENCH_ACCESS)?;
    let account = match entry.purpose {
        WsTicketPurpose::Metrics {
            asset_id: ticket_asset_id,
            account,
        } if ticket_asset_id == asset_id => account,
        _ => {
            return Err(ApiError(AppError::Forbidden(
                "监控票据与目标资产不匹配".to_owned(),
            )));
        }
    };
    let Some(grant) =
        evaluate_session_access(&state.pool, entry.user.user_id, asset_id, &account).await?
    else {
        return Err(ApiError(AppError::Forbidden(
            "无权监控该主机资源".to_owned(),
        )));
    };
    if !grant.capabilities.ssh_shell {
        return Err(ApiError(AppError::PolicyDenied(
            "当前授权策略未开放 SSH Shell 能力，无法执行主机资源监控".to_owned(),
        )));
    }
    let (_asset_name, target) = resolve_ssh_target(&state, asset_id, &account).await?;

    let mut rx = state.asset_monitors.subscribe(asset_id, target);
    Ok(ws.on_upgrade(move |mut socket| async move {
        loop {
            tokio::select! {
                ws_msg = socket.recv() => {
                    match ws_msg {
                        Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                        _ => {}
                    }
                }
                snap = rx.recv() => {
                    match snap {
                        Ok(metric) => {
                            if let Ok(json) = serde_json::to_string(&metric)
                                && socket.send(Message::Text(json.into())).await.is_err()
                            {
                                break;
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    }))
}
