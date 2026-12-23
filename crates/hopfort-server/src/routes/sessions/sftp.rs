//! Web SFTP 文件管理接口（目录列表、上传/下载、新建目录、重命名、删除与传输审计）。

use std::net::{IpAddr, SocketAddr};

use axum::Json;
use axum::extract::{ConnectInfo, Multipart, Path, Query, State};
use axum::http::{HeaderMap, header};
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use gateway_ssh::{SftpFileHasher, SftpGuard, connect_ssh_client};
use hopfort_types::{AppError, TransferDir};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use utoipa::ToSchema;
use uuid::Uuid;

use super::cmd_loader::resolve_ssh_target;
use crate::auth::{AuthUser, extract_client_ip};
use crate::error::{ApiError, ApiResult};
use crate::policy_eval::evaluate_session_access;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct SftpPathQuery {
    pub account: String,
    pub path: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SftpMkdirRequest {
    pub account: String,
    pub path: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SftpRenameRequest {
    pub account: String,
    pub old_path: String,
    pub new_path: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SftpEntryItem {
    pub file_name: String,
    pub is_dir: bool,
    pub size: u64,
}


async fn open_sftp_session(
    state: &AppState,
    user: &AuthUser,
    client_ip: IpAddr,
    asset_id: Uuid,
    account: &str,
) -> ApiResult<(SftpSession, SftpGuard, Uuid)> {
    user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    let grant = evaluate_session_access(&state.pool, user.user_id, asset_id, account)
        .await?
        .ok_or_else(|| ApiError(AppError::PolicyDenied("无权访问该资产 SFTP".to_owned())))?;
    let (asset_name, target_cfg) = resolve_ssh_target(state, asset_id, account).await?;

    let handle = connect_ssh_client(&target_cfg)
        .await
        .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;
    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;

    let sess_id = Uuid::now_v7();
    let short_hex = &sess_id.simple().to_string()[24..32].to_uppercase();
    let sess_code = format!("F-{}-{short_hex}", Utc::now().format("%Y%m%d"));
    let _ = sqlx::query(
        r#"
        INSERT INTO tb_aud_sessions (
            id, session_code, user_id, username, client_ip, entry_channel, protocol,
            asset_id, asset_name, asset_address, account_name, started_at, ended_at, close_reason
        ) VALUES ($1, $2, $3, $4, $5::inet, 'WEB_CONSOLE', 'SFTP', $6, $7, $8, $9, NOW(), NOW(), 'NORMAL')
        "#,
    )
    .bind(sess_id)
    .bind(&sess_code)
    .bind(user.user_id)
    .bind(&user.username)
    .bind(client_ip.to_string())
    .bind(asset_id)
    .bind(&asset_name)
    .bind(&target_cfg.host)
    .bind(account)
    .execute(&state.pool)
    .await;

    Ok((sftp, SftpGuard::new(grant.capabilities), sess_id))
}

async fn record_file_transfer(
    pool: &sqlx::PgPool,
    session_id: Uuid,
    dir: TransferDir,
    file_path: &str,
    file_size: u64,
    sha256_hex: Option<String>,
    allowed: bool,
) {
    let dir_str = match dir {
        TransferDir::Upload => "UPLOAD",
        TransferDir::Download => "DOWNLOAD",
        TransferDir::Delete => "DELETE",
        TransferDir::Rename => "RENAME",
    };
    let _ = sqlx::query(
        "INSERT INTO tb_aud_file_transfers (id, session_id, transfer_dir, file_path, file_size, sha256_hex, allowed) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::now_v7())
    .bind(session_id)
    .bind(dir_str)
    .bind(file_path)
    .bind(file_size as i64)
    .bind(sha256_hex)
    .bind(allowed)
    .execute(pool)
    .await;
}

pub async fn sftp_list_dir(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(asset_id): Path<Uuid>,
    Query(q): Query<SftpPathQuery>,
) -> ApiResult<Json<Vec<SftpEntryItem>>> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    let (sftp, guard, _) =
        open_sftp_session(&state, &user, client_ip, asset_id, &q.account).await?;
    if guard.check_action(TransferDir::Download).is_err()
        && guard.check_action(TransferDir::Upload).is_err()
        && guard.check_action(TransferDir::Delete).is_err()
    {
        return Err(ApiError(AppError::PolicyDenied(
            "当前授权策略未开放任何 SFTP 文件访问能力".to_owned(),
        )));
    }
    let entries = sftp
        .read_dir(&q.path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("读取目录失败: {e}"))))?;

    let mut list: Vec<SftpEntryItem> = entries
        .into_iter()
        .map(|e| {
            let meta = e.metadata();
            SftpEntryItem {
                file_name: e.file_name(),
                is_dir: meta.is_dir(),
                size: meta.size.unwrap_or(0),
            }
        })
        .collect();
    list.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.file_name.cmp(&b.file_name)));
    Ok(Json(list))
}

pub async fn sftp_upload_file(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(asset_id): Path<Uuid>,
    Query(q): Query<SftpPathQuery>,
    mut multipart: Multipart,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    let (sftp, guard, sess_id) =
        open_sftp_session(&state, &user, client_ip, asset_id, &q.account).await?;
    if let Err(err) = guard.check_action(TransferDir::Upload) {
        record_file_transfer(
            &state.pool,
            sess_id,
            TransferDir::Upload,
            &q.path,
            0,
            None,
            false,
        )
        .await;
        return Err(ApiError(AppError::PolicyDenied(err.to_string())));
    }

    let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError(AppError::Validation(e.to_string())))?
    else {
        return Err(ApiError(AppError::Validation(
            "缺少上传文件字段".to_owned(),
        )));
    };

    let bytes = field
        .bytes()
        .await
        .map_err(|e| ApiError(AppError::Validation(e.to_string())))?;

    let mut hasher = SftpFileHasher::default();
    let total = hasher.update(&bytes);
    if let Err(err) = guard.check_size(total) {
        record_file_transfer(
            &state.pool,
            sess_id,
            TransferDir::Upload,
            &q.path,
            total,
            None,
            false,
        )
        .await;
        return Err(ApiError(AppError::PolicyDenied(err.to_string())));
    }
    let (size, sha256) = hasher.finalize();

    let mut remote = sftp
        .create(&q.path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("创建远端文件失败: {e}"))))?;
    remote
        .write_all(&bytes)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("写入远端文件失败: {e}"))))?;
    remote
        .shutdown()
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("关闭远端文件失败: {e}"))))?;

    record_file_transfer(
        &state.pool,
        sess_id,
        TransferDir::Upload,
        &q.path,
        size,
        Some(sha256.clone()),
        true,
    )
    .await;
    Ok(Json(
        serde_json::json!({ "ok": true, "size": size, "sha256": sha256 }),
    ))
}

pub async fn sftp_download_file(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(asset_id): Path<Uuid>,
    Query(q): Query<SftpPathQuery>,
) -> ApiResult<Response> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    let (sftp, guard, sess_id) =
        open_sftp_session(&state, &user, client_ip, asset_id, &q.account).await?;
    if let Err(err) = guard.check_action(TransferDir::Download) {
        record_file_transfer(
            &state.pool,
            sess_id,
            TransferDir::Download,
            &q.path,
            0,
            None,
            false,
        )
        .await;
        return Err(ApiError(AppError::PolicyDenied(err.to_string())));
    }

    // 先读取远端元数据，拒绝非普通文件并提前拦截超大文件，防止 /dev/zero 或大文件导致 OOM
    if let Ok(meta) = sftp.metadata(&q.path).await {
        if !meta.is_regular() {
            return Err(ApiError(AppError::Validation(
                "仅支持下载普通文件，禁止下载目录或设备文件".to_owned(),
            )));
        }
        if let Some(declared_size) = meta.size
            && let Err(err) = guard.check_size(declared_size)
        {
            record_file_transfer(
                &state.pool,
                sess_id,
                TransferDir::Download,
                &q.path,
                declared_size,
                None,
                false,
            )
            .await;
            return Err(ApiError(AppError::PolicyDenied(err.to_string())));
        }
    }

    let mut remote = sftp
        .open(&q.path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("打开远端文件失败: {e}"))))?;
    let mut data = Vec::new();
    let mut hasher = SftpFileHasher::default();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = remote
            .read(&mut buf)
            .await
            .map_err(|e| ApiError(AppError::Internal(format!("读取远端文件失败: {e}"))))?;
        if n == 0 {
            break;
        }
        let total = hasher.update(&buf[..n]);
        if let Err(err) = guard.check_size(total) {
            record_file_transfer(
                &state.pool,
                sess_id,
                TransferDir::Download,
                &q.path,
                total,
                None,
                false,
            )
            .await;
            return Err(ApiError(AppError::PolicyDenied(err.to_string())));
        }
        data.extend_from_slice(&buf[..n]);
    }
    let (size, sha256) = hasher.finalize();

    record_file_transfer(
        &state.pool,
        sess_id,
        TransferDir::Download,
        &q.path,
        size,
        Some(sha256),
        true,
    )
    .await;

    let content_disposition = build_content_disposition(&q.path);
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream".to_owned()),
            (header::CONTENT_DISPOSITION, content_disposition),
        ],
        data,
    )
        .into_response())
}

pub async fn sftp_mkdir(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(asset_id): Path<Uuid>,
    Json(req): Json<SftpMkdirRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    let (sftp, guard, _) =
        open_sftp_session(&state, &user, client_ip, asset_id, &req.account).await?;
    guard
        .check_action(TransferDir::Upload)
        .map_err(|e| ApiError(AppError::PolicyDenied(e.to_string())))?;
    sftp.create_dir(&req.path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("新建目录失败: {e}"))))?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn sftp_rename(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(asset_id): Path<Uuid>,
    Json(req): Json<SftpRenameRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    let (sftp, guard, sess_id) =
        open_sftp_session(&state, &user, client_ip, asset_id, &req.account).await?;
    if let Err(err) = guard.check_action(TransferDir::Rename) {
        record_file_transfer(
            &state.pool,
            sess_id,
            TransferDir::Rename,
            &req.old_path,
            0,
            None,
            false,
        )
        .await;
        return Err(ApiError(AppError::PolicyDenied(err.to_string())));
    }
    sftp.rename(&req.old_path, &req.new_path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("重命名失败: {e}"))))?;
    record_file_transfer(
        &state.pool,
        sess_id,
        TransferDir::Rename,
        &req.new_path,
        0,
        None,
        true,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn sftp_remove(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(asset_id): Path<Uuid>,
    Query(q): Query<SftpPathQuery>,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    let (sftp, guard, sess_id) =
        open_sftp_session(&state, &user, client_ip, asset_id, &q.account).await?;
    if let Err(err) = guard.check_action(TransferDir::Delete) {
        record_file_transfer(
            &state.pool,
            sess_id,
            TransferDir::Delete,
            &q.path,
            0,
            None,
            false,
        )
        .await;
        return Err(ApiError(AppError::PolicyDenied(err.to_string())));
    }
    sftp.remove_file(&q.path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("删除文件失败: {e}"))))?;
    record_file_transfer(
        &state.pool,
        sess_id,
        TransferDir::Delete,
        &q.path,
        0,
        None,
        true,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

const DEFAULT_DOWNLOAD_FILENAME: &str = "download.bin";

/// 净化远端文件名，剥离路径分隔符、控制字符及引号/分号，防范响应头注入。
fn sanitize_download_filename(raw_path: &str) -> String {
    let base = raw_path.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '"' | '\\' | '/' | ';'))
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        DEFAULT_DOWNLOAD_FILENAME.to_owned()
    } else {
        trimmed.to_owned()
    }
}

/// 按 RFC 5987 对 UTF-8 文件名进行百分号编码（用于 `filename*=UTF-8''...`）。
fn rfc5987_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        let is_attr_char = byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'!' | b'#'
                    | b'$'
                    | b'&'
                    | b'+'
                    | b'-'
                    | b'.'
                    | b'^'
                    | b'_'
                    | b'`'
                    | b'|'
                    | b'~'
            );
        if is_attr_char {
            out.push(byte as char);
        } else {
            use std::fmt::Write;
            let _ = write!(&mut out, "%{byte:02X}");
        }
    }
    out
}

/// 生成符合 RFC 6266 / RFC 5987 的安全 `Content-Disposition` 响应头值。
fn build_content_disposition(raw_path: &str) -> String {
    let clean = sanitize_download_filename(raw_path);
    if clean.is_ascii() {
        return format!("attachment; filename=\"{clean}\"");
    }
    let ascii_fallback: String = clean
        .chars()
        .map(|c| if c.is_ascii_graphic() { c } else { '_' })
        .collect();
    let fallback = if ascii_fallback.chars().all(|c| c == '_') {
        DEFAULT_DOWNLOAD_FILENAME.to_owned()
    } else {
        ascii_fallback
    };
    let encoded = rfc5987_encode(&clean);
    format!("attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_strips_header_injection_and_path_traversal() {
        assert_eq!(
            sanitize_download_filename("/var/log/app.log"),
            "app.log"
        );
        assert_eq!(
            sanitize_download_filename("/tmp/evil\"\r\nX-Injected: 1;filename=pwn.exe"),
            "evilX-Injected: 1filename=pwn.exe"
        );
        assert_eq!(
            sanitize_download_filename(".."),
            DEFAULT_DOWNLOAD_FILENAME
        );
        assert_eq!(
            sanitize_download_filename("///"),
            DEFAULT_DOWNLOAD_FILENAME
        );
    }

    #[test]
    fn content_disposition_supports_ascii_and_utf8_safely() {
        let ascii = build_content_disposition("/etc/nginx.conf");
        assert_eq!(ascii, "attachment; filename=\"nginx.conf\"");

        let utf8 = build_content_disposition("/data/审计报表.csv");
        assert!(utf8.starts_with("attachment; filename=\""));
        assert!(utf8.contains("; filename*=UTF-8''"));
        assert!(utf8.is_ascii());
    }
}


