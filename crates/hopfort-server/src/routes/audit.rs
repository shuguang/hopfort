//! 五大审计台账查询、录像回放内容读取与 pg_trgm 全文检索接口。

use std::io::Read;
use std::path::PathBuf;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::http::HeaderValue;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use ipnetwork::IpNetwork;
use hopfort_types::{
    AppError, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, PERM_AUDIT_READ, PERM_AUDIT_REPLAY,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::AsyncWriteExt;
use tokio_util::io::ReaderStream;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::routes::pagination::{
    PageResponse, PageSearchQuery, build_like_pattern, normalize_page,
};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/audit/logins", get(list_login_logs))
        .route("/audit/changes", get(list_change_logs))
        .route("/audit/sessions", get(list_session_logs))
        .route("/audit/commands", get(list_command_logs))
        .route("/audit/file-transfers", get(list_file_transfer_logs))
        .route("/audit/export/{kind}", get(export_audit_csv))
        .route("/audit/sessions/{id}/recording", get(get_session_recording))
        .route("/audit/recordings/search", get(search_recordings))
}

#[derive(Debug, Default, Deserialize)]
pub struct SessionLogQuery {
    pub q: Option<String>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
    pub asset_name: Option<String>,
    pub username: Option<String>,
    pub protocol: Option<String>,
}

fn normalize_protocol_filter(raw: Option<&str>) -> Result<Option<&'static str>, ApiError> {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if trimmed.eq_ignore_ascii_case("ALL") {
        return Ok(None);
    }
    match trimmed.to_ascii_uppercase().as_str() {
        "SSH" => Ok(Some("SSH")),
        "SFTP" => Ok(Some("SFTP")),
        "RDP" => Ok(Some("RDP")),
        "VNC" => Ok(Some("VNC")),
        "TELNET" => Ok(Some("TELNET")),
        _ => Err(ApiError(AppError::Validation(format!(
            "不支持的协议类型筛选：{trimmed}"
        )))),
    }
}

#[derive(Debug, Default, Deserialize)]
pub struct CommandLogQuery {
    pub q: Option<String>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
    pub risk_only: Option<bool>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CommandLogPageResponse {
    pub items: Vec<CommandLogItem>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
    pub all_total: i64,
    pub risk_total: i64,
}

#[derive(Debug, Deserialize)]
pub struct SearchRecordingQuery {
    pub q: String,
    pub limit: Option<u32>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct LoginLogItem {
    pub id: Uuid,
    pub username: String,
    pub client_ip: String,
    pub event_type: String,
    pub detail: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ChangeLogItem {
    pub id: Uuid,
    pub operator_name: String,
    pub op_action: String,
    pub resource_type: String,
    pub resource_id: Option<String>,
    pub after_json: Option<Value>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SessionLogItem {
    pub id: Uuid,
    pub session_code: String,
    pub username: String,
    pub client_ip: String,
    pub entry_channel: String,
    pub protocol: String,
    pub asset_name: String,
    pub asset_address: String,
    pub account_name: String,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    pub bytes_tx: i64,
    pub bytes_rx: i64,
    pub recording_path: Option<String>,
    pub close_reason: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CommandLogItem {
    pub id: Uuid,
    pub session_id: Uuid,
    pub username: String,
    pub asset_name: String,
    pub account_name: String,
    pub command_text: String,
    pub cmd_action: String,
    pub offset_ms: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FileTransferLogItem {
    pub id: Uuid,
    pub session_id: Uuid,
    pub username: String,
    pub asset_name: String,
    pub account_name: String,
    pub transfer_dir: String,
    pub file_path: String,
    pub file_size: i64,
    pub sha256_hex: Option<String>,
    pub allowed: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RecordingSearchHit {
    pub session_id: Uuid,
    pub session_code: String,
    pub protocol: String,
    pub username: String,
    pub asset_name: String,
    pub offset_ms: i32,
    pub snippet: String,
    pub started_at: DateTime<Utc>,
}

fn clamp_limit(limit: Option<u32>) -> i64 {
    i64::from(
        limit
            .unwrap_or(DEFAULT_PAGE_SIZE * 5)
            .clamp(1, MAX_PAGE_SIZE),
    )
}

#[utoipa::path(get, path = "/api/v1/audit/logins", responses((status = 200, body = PageResponse<LoginLogItem>)))]
pub async fn list_login_logs(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PageSearchQuery>,
) -> ApiResult<Json<PageResponse<LoginLogItem>>> {
    user.require_perm(PERM_AUDIT_READ)?;
    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let pattern = build_like_pattern(q.q.as_deref());

    let (total,): (i64,) = sqlx::query_as(
        r#"
        SELECT COUNT(*)
        FROM tb_aud_login_logs
        WHERE (
            $1::text IS NULL
            OR username ILIKE $1 ESCAPE '\'
            OR host(client_ip) ILIKE $1 ESCAPE '\'
            OR event_type ILIKE $1 ESCAPE '\'
            OR COALESCE(detail, '') ILIKE $1 ESCAPE '\'
        )
        "#,
    )
    .bind(&pattern)
    .fetch_one(&state.pool)
    .await?;

    type Row = (
        Uuid,
        String,
        IpNetwork,
        String,
        Option<String>,
        DateTime<Utc>,
    );
    let rows: Vec<Row> = sqlx::query_as(
        r#"
        SELECT id, username, client_ip, event_type, detail, created_at
        FROM tb_aud_login_logs
        WHERE (
            $1::text IS NULL
            OR username ILIKE $1 ESCAPE '\'
            OR host(client_ip) ILIKE $1 ESCAPE '\'
            OR event_type ILIKE $1 ESCAPE '\'
            OR COALESCE(detail, '') ILIKE $1 ESCAPE '\'
        )
        ORDER BY created_at DESC
        LIMIT $2 OFFSET $3
        "#,
    )
    .bind(&pattern)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(PageResponse {
        items: rows
            .into_iter()
            .map(|r| LoginLogItem {
                id: r.0,
                username: r.1,
                client_ip: r.2.ip().to_string(),
                event_type: r.3,
                detail: r.4,
                created_at: r.5,
            })
            .collect(),
        total,
        page,
        page_size,
    }))
}

#[utoipa::path(get, path = "/api/v1/audit/changes", responses((status = 200, body = PageResponse<ChangeLogItem>)))]
pub async fn list_change_logs(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PageSearchQuery>,
) -> ApiResult<Json<PageResponse<ChangeLogItem>>> {
    user.require_perm(PERM_AUDIT_READ)?;
    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let pattern = build_like_pattern(q.q.as_deref());

    let (total,): (i64,) = sqlx::query_as(
        r#"
        SELECT COUNT(*)
        FROM tb_aud_change_logs
        WHERE (
            $1::text IS NULL
            OR operator_name ILIKE $1 ESCAPE '\'
            OR op_action ILIKE $1 ESCAPE '\'
            OR resource_type ILIKE $1 ESCAPE '\'
            OR COALESCE(resource_id, '') ILIKE $1 ESCAPE '\'
        )
        "#,
    )
    .bind(&pattern)
    .fetch_one(&state.pool)
    .await?;

    type Row = (
        Uuid,
        String,
        String,
        String,
        Option<String>,
        Option<Value>,
        DateTime<Utc>,
    );
    let rows: Vec<Row> = sqlx::query_as(
        r#"
        SELECT id, operator_name, op_action, resource_type, resource_id, after_json, created_at
        FROM tb_aud_change_logs
        WHERE (
            $1::text IS NULL
            OR operator_name ILIKE $1 ESCAPE '\'
            OR op_action ILIKE $1 ESCAPE '\'
            OR resource_type ILIKE $1 ESCAPE '\'
            OR COALESCE(resource_id, '') ILIKE $1 ESCAPE '\'
        )
        ORDER BY created_at DESC
        LIMIT $2 OFFSET $3
        "#,
    )
    .bind(&pattern)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(PageResponse {
        items: rows
            .into_iter()
            .map(|r| ChangeLogItem {
                id: r.0,
                operator_name: r.1,
                op_action: r.2,
                resource_type: r.3,
                resource_id: r.4,
                after_json: r.5,
                created_at: r.6,
            })
            .collect(),
        total,
        page,
        page_size,
    }))
}

#[utoipa::path(get, path = "/api/v1/audit/sessions", responses((status = 200, body = PageResponse<SessionLogItem>)))]
pub async fn list_session_logs(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<SessionLogQuery>,
) -> ApiResult<Json<PageResponse<SessionLogItem>>> {
    user.require_perm(PERM_AUDIT_READ)?;
    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let pattern = build_like_pattern(q.q.as_deref());
    let asset_filter = q
        .asset_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let user_filter = q
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let protocol_filter = normalize_protocol_filter(q.protocol.as_deref())?;

    let (total,): (i64,) = sqlx::query_as(
        r#"
        SELECT COUNT(*)
        FROM tb_aud_sessions
        WHERE (
            $1::text IS NULL
            OR session_code ILIKE $1 ESCAPE '\'
            OR username ILIKE $1 ESCAPE '\'
            OR host(client_ip) ILIKE $1 ESCAPE '\'
            OR asset_name ILIKE $1 ESCAPE '\'
            OR asset_address ILIKE $1 ESCAPE '\'
            OR account_name ILIKE $1 ESCAPE '\'
            OR protocol ILIKE $1 ESCAPE '\'
        )
        AND ($2::text IS NULL OR asset_name = $2)
        AND ($3::text IS NULL OR username = $3)
        AND ($4::text IS NULL OR UPPER(protocol) = $4)
        "#,
    )
    .bind(&pattern)
    .bind(asset_filter)
    .bind(user_filter)
    .bind(protocol_filter)
    .fetch_one(&state.pool)
    .await?;

    type Row = (
        Uuid,
        String,
        String,
        IpNetwork,
        String,
        String,
        String,
        String,
        String,
        DateTime<Utc>,
        Option<DateTime<Utc>>,
        i64,
        i64,
        Option<String>,
        Option<String>,
    );
    let rows: Vec<Row> = sqlx::query_as(
        r#"
        SELECT id, session_code, username, client_ip, entry_channel, protocol,
               asset_name, asset_address, account_name, started_at, ended_at,
               bytes_tx, bytes_rx, recording_path, close_reason
        FROM tb_aud_sessions
        WHERE (
            $1::text IS NULL
            OR session_code ILIKE $1 ESCAPE '\'
            OR username ILIKE $1 ESCAPE '\'
            OR host(client_ip) ILIKE $1 ESCAPE '\'
            OR asset_name ILIKE $1 ESCAPE '\'
            OR asset_address ILIKE $1 ESCAPE '\'
            OR account_name ILIKE $1 ESCAPE '\'
            OR protocol ILIKE $1 ESCAPE '\'
        )
        AND ($2::text IS NULL OR asset_name = $2)
        AND ($3::text IS NULL OR username = $3)
        AND ($4::text IS NULL OR UPPER(protocol) = $4)
        ORDER BY started_at DESC
        LIMIT $5 OFFSET $6
        "#,
    )
    .bind(&pattern)
    .bind(asset_filter)
    .bind(user_filter)
    .bind(protocol_filter)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(PageResponse {
        items: rows
            .into_iter()
            .map(|r| SessionLogItem {
                id: r.0,
                session_code: r.1,
                username: r.2,
                client_ip: r.3.ip().to_string(),
                entry_channel: r.4,
                protocol: r.5,
                asset_name: r.6,
                asset_address: r.7,
                account_name: r.8,
                started_at: r.9,
                ended_at: r.10,
                bytes_tx: r.11,
                bytes_rx: r.12,
                recording_path: r.13,
                close_reason: r.14,
            })
            .collect(),
        total,
        page,
        page_size,
    }))
}

#[utoipa::path(get, path = "/api/v1/audit/commands", responses((status = 200, body = CommandLogPageResponse)))]
pub async fn list_command_logs(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<CommandLogQuery>,
) -> ApiResult<Json<CommandLogPageResponse>> {
    user.require_perm(PERM_AUDIT_READ)?;
    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let pattern = build_like_pattern(q.q.as_deref());
    let risk_only = q.risk_only.unwrap_or(false);

    let (all_total, risk_total): (i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*),
            COUNT(*) FILTER (WHERE c.cmd_action <> 'ALLOW')
        FROM tb_aud_commands c
        LEFT JOIN tb_aud_sessions s ON s.id = c.session_id
        WHERE (
            $1::text IS NULL
            OR COALESCE(s.username, '') ILIKE $1 ESCAPE '\'
            OR COALESCE(s.asset_name, '') ILIKE $1 ESCAPE '\'
            OR COALESCE(s.account_name, '') ILIKE $1 ESCAPE '\'
            OR c.command_text ILIKE $1 ESCAPE '\'
            OR c.cmd_action ILIKE $1 ESCAPE '\'
        )
        "#,
    )
    .bind(&pattern)
    .fetch_one(&state.pool)
    .await?;

    let total = if risk_only { risk_total } else { all_total };

    type Row = (
        Uuid,
        Uuid,
        String,
        String,
        String,
        String,
        String,
        i32,
        DateTime<Utc>,
    );
    let rows: Vec<Row> = sqlx::query_as(
        r#"
        SELECT c.id, c.session_id,
               COALESCE(s.username, '-') AS username,
               COALESCE(s.asset_name, '-') AS asset_name,
               COALESCE(s.account_name, '-') AS account_name,
               c.command_text, c.cmd_action, c.offset_ms, c.created_at
        FROM tb_aud_commands c
        LEFT JOIN tb_aud_sessions s ON s.id = c.session_id
        WHERE (
            $1::text IS NULL
            OR COALESCE(s.username, '') ILIKE $1 ESCAPE '\'
            OR COALESCE(s.asset_name, '') ILIKE $1 ESCAPE '\'
            OR COALESCE(s.account_name, '') ILIKE $1 ESCAPE '\'
            OR c.command_text ILIKE $1 ESCAPE '\'
            OR c.cmd_action ILIKE $1 ESCAPE '\'
        )
        AND (NOT $2 OR c.cmd_action <> 'ALLOW')
        ORDER BY c.created_at DESC
        LIMIT $3 OFFSET $4
        "#,
    )
    .bind(&pattern)
    .bind(risk_only)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(CommandLogPageResponse {
        items: rows
            .into_iter()
            .map(|r| CommandLogItem {
                id: r.0,
                session_id: r.1,
                username: r.2,
                asset_name: r.3,
                account_name: r.4,
                command_text: r.5,
                cmd_action: r.6,
                offset_ms: r.7,
                created_at: r.8,
            })
            .collect(),
        total,
        page,
        page_size,
        all_total,
        risk_total,
    }))
}

#[utoipa::path(get, path = "/api/v1/audit/file-transfers", responses((status = 200, body = PageResponse<FileTransferLogItem>)))]
pub async fn list_file_transfer_logs(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PageSearchQuery>,
) -> ApiResult<Json<PageResponse<FileTransferLogItem>>> {
    user.require_perm(PERM_AUDIT_READ)?;
    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let pattern = build_like_pattern(q.q.as_deref());

    let (total,): (i64,) = sqlx::query_as(
        r#"
        SELECT COUNT(*)
        FROM tb_aud_file_transfers f
        LEFT JOIN tb_aud_sessions s ON s.id = f.session_id
        WHERE (
            $1::text IS NULL
            OR COALESCE(s.username, '') ILIKE $1 ESCAPE '\'
            OR COALESCE(s.asset_name, '') ILIKE $1 ESCAPE '\'
            OR COALESCE(s.account_name, '') ILIKE $1 ESCAPE '\'
            OR f.file_path ILIKE $1 ESCAPE '\'
            OR COALESCE(f.sha256_hex, '') ILIKE $1 ESCAPE '\'
            OR f.transfer_dir ILIKE $1 ESCAPE '\'
        )
        "#,
    )
    .bind(&pattern)
    .fetch_one(&state.pool)
    .await?;

    type Row = (
        Uuid,
        Uuid,
        String,
        String,
        String,
        String,
        String,
        i64,
        Option<String>,
        bool,
        DateTime<Utc>,
    );
    let rows: Vec<Row> = sqlx::query_as(
        r#"
        SELECT f.id, f.session_id,
               COALESCE(s.username, '-') AS username,
               COALESCE(s.asset_name, '-') AS asset_name,
               COALESCE(s.account_name, '-') AS account_name,
               f.transfer_dir, f.file_path, f.file_size, f.sha256_hex, f.allowed, f.created_at
        FROM tb_aud_file_transfers f
        LEFT JOIN tb_aud_sessions s ON s.id = f.session_id
        WHERE (
            $1::text IS NULL
            OR COALESCE(s.username, '') ILIKE $1 ESCAPE '\'
            OR COALESCE(s.asset_name, '') ILIKE $1 ESCAPE '\'
            OR COALESCE(s.account_name, '') ILIKE $1 ESCAPE '\'
            OR f.file_path ILIKE $1 ESCAPE '\'
            OR COALESCE(f.sha256_hex, '') ILIKE $1 ESCAPE '\'
            OR f.transfer_dir ILIKE $1 ESCAPE '\'
        )
        ORDER BY f.created_at DESC
        LIMIT $2 OFFSET $3
        "#,
    )
    .bind(&pattern)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(PageResponse {
        items: rows
            .into_iter()
            .map(|r| FileTransferLogItem {
                id: r.0,
                session_id: r.1,
                username: r.2,
                asset_name: r.3,
                account_name: r.4,
                transfer_dir: r.5,
                file_path: r.6,
                file_size: r.7,
                sha256_hex: r.8,
                allowed: r.9,
                created_at: r.10,
            })
            .collect(),
        total,
        page,
        page_size,
    }))
}

const RECORDING_STREAM_CHUNK_BYTES: usize = 64 * 1024;
const RECORDING_DUPLEX_BUFFER_BYTES: usize = 256 * 1024;

fn is_incomplete_zstd_eof(err: &std::io::Error) -> bool {
    err.kind() == std::io::ErrorKind::UnexpectedEof
        || err.to_string().to_lowercase().contains("incomplete frame")
}

#[utoipa::path(get, path = "/api/v1/audit/sessions/{id}/recording", responses((status = 200, body = String)))]
pub async fn get_session_recording(
    State(state): State<AppState>,
    user: AuthUser,
    Path(session_id): Path<Uuid>,
) -> ApiResult<Response> {
    user.require_perm(PERM_AUDIT_REPLAY)?;
    let row: Option<(Option<String>,)> =
        sqlx::query_as("SELECT recording_path FROM tb_aud_sessions WHERE id = $1")
            .bind(session_id)
            .fetch_optional(&state.pool)
            .await?;

    let Some((Some(rel_path),)) = row else {
        return Err(ApiError(AppError::NotFound(
            "该会话不存在录像文件".to_owned(),
        )));
    };
    let rel = PathBuf::from(&rel_path);
    if rel.is_absolute()
        || rel
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(ApiError(AppError::Forbidden("非法的录像文件路径".to_owned())));
    }
    let rec_dir = std::fs::canonicalize(&state.config.recording_dir)
        .map_err(|e| ApiError(AppError::Internal(format!("录像目录不可访问: {e}"))))?;
    let abs_path = std::fs::canonicalize(rec_dir.join(&rel))
        .map_err(|_| ApiError(AppError::NotFound("录像文件不存在".to_owned())))?;
    if !abs_path.starts_with(&rec_dir) {
        return Err(ApiError(AppError::Forbidden("非法的录像文件路径".to_owned())));
    }

    // 先在阻塞线程池中打开并探测首个非空解压块，确认录像可读且非空后再返回 HTTP 200 流式响应；
    // 后续解压块通过 256 KiB 有界内存管道按需推送给客户端，长会话录像首屏 TTFB 毫秒级且内存占用恒定。
    let probe_path = abs_path.clone();
    let (mut decoder, first_chunk) = tokio::task::spawn_blocking(move || {
        let file = std::fs::File::open(&probe_path)
            .map_err(|_| AppError::NotFound("录像文件不存在".to_owned()))?;
        let mut decoder = zstd::stream::read::Decoder::new(file)
            .map_err(|e| AppError::Internal(format!("初始化录像解压器失败: {e}")))?;
        let mut buf = vec![0u8; RECORDING_STREAM_CHUNK_BYTES];
        match decoder.read(&mut buf) {
            Ok(0) => Err(AppError::NotFound("该会话尚无已落盘的录像画面".to_owned())),
            Ok(n) => {
                buf.truncate(n);
                Ok((decoder, buf))
            }
            Err(err) if is_incomplete_zstd_eof(&err) => Err(AppError::NotFound(
                "该会话尚无已落盘的录像画面（刚建立连接或服务重启中断）".to_owned(),
            )),
            Err(err) => Err(AppError::Internal(format!("读取录像失败: {err}"))),
        }
    })
    .await
    .map_err(|e| ApiError(AppError::Internal(format!("录像解压任务异常: {e}"))))?
    .map_err(ApiError)?;

    let (mut writer, reader) = tokio::io::duplex(RECORDING_DUPLEX_BUFFER_BYTES);
    let rt_handle = tokio::runtime::Handle::current();
    tokio::task::spawn_blocking(move || {
        if rt_handle.block_on(writer.write_all(&first_chunk)).is_err() {
            return;
        }
        let mut buf = vec![0u8; RECORDING_STREAM_CHUNK_BYTES];
        loop {
            match decoder.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if rt_handle.block_on(writer.write_all(&buf[..n])).is_err() {
                        return;
                    }
                }
                Err(err) if is_incomplete_zstd_eof(&err) => break,
                Err(err) => {
                    tracing::warn!(error = %err, "流式解压会话录像中断");
                    break;
                }
            }
        }
        let _ = rt_handle.block_on(writer.shutdown());
    });

    let body = Body::from_stream(ReaderStream::with_capacity(
        reader,
        RECORDING_STREAM_CHUNK_BYTES,
    ));
    let mut resp = body.into_response();
    resp.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    resp.headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(resp)
}

#[utoipa::path(get, path = "/api/v1/audit/recordings/search", responses((status = 200, body = [RecordingSearchHit])))]
pub async fn search_recordings(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<SearchRecordingQuery>,
) -> ApiResult<Json<Vec<RecordingSearchHit>>> {
    user.require_perm(PERM_AUDIT_REPLAY)?;
    let keyword = q.q.trim();
    if keyword.is_empty() {
        return Ok(Json(Vec::new()));
    }
    let Some(pattern) = build_like_pattern(Some(keyword)) else {
        return Ok(Json(Vec::new()));
    };
    type Row = (Uuid, String, String, String, String, i32, String, DateTime<Utc>);
    let rows: Vec<Row> = sqlx::query_as(
        r#"
        SELECT s.id, s.session_code, s.protocol, s.username, s.asset_name, c.offset_ms, c.clean_text, s.started_at
        FROM tb_aud_recording_text_chunks c
        JOIN tb_aud_sessions s ON s.id = c.session_id
        WHERE c.clean_text ILIKE $1 ESCAPE '\'
        ORDER BY s.started_at DESC, c.offset_ms ASC
        LIMIT $2
        "#,
    )
    .bind(pattern)
    .bind(clamp_limit(q.limit))
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| RecordingSearchHit {
                session_id: r.0,
                session_code: r.1,
                protocol: r.2,
                username: r.3,
                asset_name: r.4,
                offset_ms: r.5,
                snippet: r.6.chars().take(180).collect(),
                started_at: r.7,
            })
            .collect(),
    ))
}

#[derive(Debug, Default, Deserialize)]
pub struct AuditExportQuery {
    pub q: Option<String>,
    pub risk_only: Option<bool>,
    pub protocol: Option<String>,
}

fn escape_audit_csv_cell(raw: &str) -> String {
    let trimmed = raw.trim_start_matches(' ');
    let neutralized = if raw.starts_with(['=', '+', '-', '@', '\t', '\r'])
        || trimmed.starts_with(['=', '+', '-', '@', '\t', '\r'])
    {
        format!("'{raw}")
    } else {
        raw.to_owned()
    };
    if neutralized.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", neutralized.replace('"', "\"\""))
    } else {
        neutralized
    }
}

fn push_csv_row(buf: &mut String, cells: &[String]) {
    for (idx, cell) in cells.iter().enumerate() {
        if idx > 0 {
            buf.push(',');
        }
        buf.push_str(&escape_audit_csv_cell(cell));
    }
    buf.push_str("\r\n");
}

/// 一键导出五大审计台账为 UTF-8 BOM CSV 文件（含防公式注入，支持按关键字筛选，单次上限 10,000 条）。
pub async fn export_audit_csv(
    State(state): State<AppState>,
    user: AuthUser,
    Path(kind): Path<String>,
    Query(q): Query<AuditExportQuery>,
) -> ApiResult<Response> {
    user.require_perm(PERM_AUDIT_READ)?;
    let pattern = build_like_pattern(q.q.as_deref());
    let limit: i64 = 10_000;
    let mut csv = String::from("\u{feff}");

    let file_prefix = match kind.as_str() {
        "logins" => {
            push_csv_row(
                &mut csv,
                &[
                    "时间".to_owned(),
                    "用户名".to_owned(),
                    "来源 IP".to_owned(),
                    "事件类型".to_owned(),
                    "详情".to_owned(),
                    "客户端 UA".to_owned(),
                ],
            );
            type Row = (DateTime<Utc>, String, IpNetwork, String, Option<String>, Option<String>);
            let rows: Vec<Row> = sqlx::query_as(
                r#"
                SELECT created_at, username, client_ip, event_type, detail, user_agent
                FROM tb_aud_login_logs
                WHERE ($1::text IS NULL OR username ILIKE $1 ESCAPE '\' OR host(client_ip) ILIKE $1 ESCAPE '\' OR event_type ILIKE $1 ESCAPE '\' OR COALESCE(detail, '') ILIKE $1 ESCAPE '\')
                ORDER BY created_at DESC
                LIMIT $2
                "#,
            )
            .bind(pattern.as_deref())
            .bind(limit)
            .fetch_all(&state.pool)
            .await?;
            for r in rows {
                push_csv_row(
                    &mut csv,
                    &[
                        r.0.to_rfc3339(),
                        r.1,
                        r.2.ip().to_string(),
                        r.3,
                        r.4.unwrap_or_default(),
                        r.5.unwrap_or_default(),
                    ],
                );
            }
            "hopfort-login-logs"
        }
        "changes" => {
            push_csv_row(
                &mut csv,
                &[
                    "时间".to_owned(),
                    "操作人".to_owned(),
                    "动作类型".to_owned(),
                    "资源类型".to_owned(),
                    "资源标识".to_owned(),
                ],
            );
            type Row = (DateTime<Utc>, String, String, String, Option<String>);
            let rows: Vec<Row> = sqlx::query_as(
                r#"
                SELECT created_at, operator_name, op_action, resource_type, resource_id
                FROM tb_aud_change_logs
                WHERE ($1::text IS NULL OR operator_name ILIKE $1 ESCAPE '\' OR op_action ILIKE $1 ESCAPE '\' OR resource_type ILIKE $1 ESCAPE '\' OR COALESCE(resource_id, '') ILIKE $1 ESCAPE '\')
                ORDER BY created_at DESC
                LIMIT $2
                "#,
            )
            .bind(pattern.as_deref())
            .bind(limit)
            .fetch_all(&state.pool)
            .await?;
            for r in rows {
                push_csv_row(
                    &mut csv,
                    &[r.0.to_rfc3339(), r.1, r.2, r.3, r.4.unwrap_or_default()],
                );
            }
            "hopfort-change-logs"
        }
        "sessions" => {
            let protocol_filter = normalize_protocol_filter(q.protocol.as_deref())?;
            push_csv_row(
                &mut csv,
                &[
                    "会话编号".to_owned(),
                    "用户".to_owned(),
                    "来源 IP".to_owned(),
                    "接入渠道".to_owned(),
                    "协议".to_owned(),
                    "资产名称".to_owned(),
                    "资产地址".to_owned(),
                    "登录账号".to_owned(),
                    "开始时间".to_owned(),
                    "结束时间".to_owned(),
                    "结束原因".to_owned(),
                ],
            );
            type Row = (
                String,
                String,
                IpNetwork,
                String,
                String,
                String,
                String,
                String,
                DateTime<Utc>,
                Option<DateTime<Utc>>,
                Option<String>,
            );
            let rows: Vec<Row> = sqlx::query_as(
                r#"
                SELECT session_code, username, client_ip, entry_channel, protocol,
                       asset_name, asset_address, account_name, started_at, ended_at, close_reason
                FROM tb_aud_sessions
                WHERE ($1::text IS NULL OR session_code ILIKE $1 ESCAPE '\' OR username ILIKE $1 ESCAPE '\' OR asset_name ILIKE $1 ESCAPE '\' OR asset_address ILIKE $1 ESCAPE '\' OR account_name ILIKE $1 ESCAPE '\' OR protocol ILIKE $1 ESCAPE '\' OR entry_channel ILIKE $1 ESCAPE '\')
                  AND ($2::text IS NULL OR UPPER(protocol) = $2)
                ORDER BY started_at DESC, id DESC
                LIMIT $3
                "#,
            )
            .bind(pattern.as_deref())
            .bind(protocol_filter)
            .bind(limit)
            .fetch_all(&state.pool)
            .await?;
            for r in rows {
                push_csv_row(
                    &mut csv,
                    &[
                        r.0,
                        r.1,
                        r.2.ip().to_string(),
                        r.3,
                        r.4,
                        r.5,
                        r.6,
                        r.7,
                        r.8.to_rfc3339(),
                        r.9.map(|t| t.to_rfc3339()).unwrap_or_default(),
                        r.10.unwrap_or_default(),
                    ],
                );
            }
            "hopfort-sessions"
        }
        "commands" => {
            push_csv_row(
                &mut csv,
                &[
                    "时间".to_owned(),
                    "会话编号".to_owned(),
                    "用户".to_owned(),
                    "目标资产".to_owned(),
                    "处置动作".to_owned(),
                    "命令原文".to_owned(),
                ],
            );
            let risk_only = q.risk_only.unwrap_or(false);
            type Row = (DateTime<Utc>, String, String, String, String, String);
            let rows: Vec<Row> = sqlx::query_as(
                r#"
                SELECT c.created_at,
                       COALESCE(s.session_code, '-') AS session_code,
                       COALESCE(s.username, '-') AS username,
                       COALESCE(s.asset_name, '-') AS asset_name,
                       c.cmd_action, c.command_text
                FROM tb_aud_commands c
                LEFT JOIN tb_aud_sessions s ON s.id = c.session_id
                WHERE (
                    $1::text IS NULL
                    OR c.command_text ILIKE $1 ESCAPE '\'
                    OR c.cmd_action ILIKE $1 ESCAPE '\'
                    OR COALESCE(s.username, '') ILIKE $1 ESCAPE '\'
                    OR COALESCE(s.asset_name, '') ILIKE $1 ESCAPE '\'
                    OR COALESCE(s.account_name, '') ILIKE $1 ESCAPE '\'
                    OR COALESCE(s.session_code, '') ILIKE $1 ESCAPE '\'
                )
                AND (NOT $2 OR c.cmd_action <> 'ALLOW')
                ORDER BY c.created_at DESC, c.id DESC
                LIMIT $3
                "#,
            )
            .bind(pattern.as_deref())
            .bind(risk_only)
            .bind(limit)
            .fetch_all(&state.pool)
            .await?;
            for r in rows {
                push_csv_row(&mut csv, &[r.0.to_rfc3339(), r.1, r.2, r.3, r.4, r.5]);
            }
            "hopfort-commands"
        }
        "transfers" => {
            push_csv_row(
                &mut csv,
                &[
                    "时间".to_owned(),
                    "会话编号".to_owned(),
                    "用户".to_owned(),
                    "目标资产".to_owned(),
                    "方向".to_owned(),
                    "文件路径".to_owned(),
                    "文件大小(B)".to_owned(),
                    "状态".to_owned(),
                ],
            );
            type Row = (DateTime<Utc>, String, String, String, String, String, i64, bool);
            let rows: Vec<Row> = sqlx::query_as(
                r#"
                SELECT f.created_at,
                       COALESCE(s.session_code, '-') AS session_code,
                       COALESCE(s.username, '-') AS username,
                       COALESCE(s.asset_name, '-') AS asset_name,
                       f.transfer_dir, f.file_path, f.file_size, f.allowed
                FROM tb_aud_file_transfers f
                LEFT JOIN tb_aud_sessions s ON s.id = f.session_id
                WHERE (
                    $1::text IS NULL
                    OR f.file_path ILIKE $1 ESCAPE '\'
                    OR f.transfer_dir ILIKE $1 ESCAPE '\'
                    OR COALESCE(s.username, '') ILIKE $1 ESCAPE '\'
                    OR COALESCE(s.asset_name, '') ILIKE $1 ESCAPE '\'
                    OR COALESCE(s.session_code, '') ILIKE $1 ESCAPE '\'
                )
                ORDER BY f.created_at DESC, f.id DESC
                LIMIT $2
                "#,
            )
            .bind(pattern.as_deref())
            .bind(limit)
            .fetch_all(&state.pool)
            .await?;
            for r in rows {
                push_csv_row(
                    &mut csv,
                    &[
                        r.0.to_rfc3339(),
                        r.1,
                        r.2,
                        r.3,
                        r.4,
                        r.5,
                        r.6.to_string(),
                        if r.7 { "放行".to_owned() } else { "拦截".to_owned() },
                    ],
                );
            }
            "hopfort-file-transfers"
        }
        _ => {
            return Err(ApiError(AppError::Validation(
                "不支持的审计导出类型".to_owned(),
            )));
        }
    };

    let filename = format!("{file_prefix}-{}.csv", Utc::now().format("%Y%m%d-%H%M%S"));
    let mut resp = csv.into_bytes().into_response();
    resp.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("text/csv; charset=utf-8"),
    );
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        resp.headers_mut().insert(CONTENT_DISPOSITION, cd);
    }
    Ok(resp)
}
