//! 备份与恢复 REST API（列表、立即备份、下载、历史恢复、上传恢复与删除）。

use axum::extract::{DefaultBodyLimit, Multipart, Path, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderValue};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use hopfort_types::{AppError, PERM_SETTING_SYSTEM_READ, PERM_SETTING_SYSTEM_UPDATE};
use serde::Deserialize;
use utoipa::ToSchema;

use crate::audit::record_change_log;
use crate::auth::{AuthUser, require_mfa_stepup};
use crate::backup::{
    BackupFileInfo, RestoreResult, create_backup, delete_backup_file, list_backups,
    resolve_backup_file_path, restore_from_bytes, restore_from_file,
};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const MAX_UPLOAD_BACKUP_BYTES: usize = 256 * 1024 * 1024;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/backup/list", get(list_backup_files))
        .route("/backup/create", post(create_manual_backup))
        .route("/backup/{filename}/download", get(download_backup_file))
        .route("/backup/{filename}/restore", post(restore_backup_file))
        .route(
            "/backup/upload-restore",
            post(upload_and_restore_backup).layer(DefaultBodyLimit::max(MAX_UPLOAD_BACKUP_BYTES)),
        )
        .route("/backup/{filename}", delete(remove_backup_file))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateBackupRequest {
    #[serde(default)]
    pub include_audit_logs: bool,
}

#[utoipa::path(get, path = "/api/v1/backup/list", responses((status = 200, body = [BackupFileInfo])))]
pub async fn list_backup_files(user: AuthUser) -> ApiResult<Json<Vec<BackupFileInfo>>> {
    user.require_any_perm(&[PERM_SETTING_SYSTEM_READ, PERM_SETTING_SYSTEM_UPDATE])?;
    let items = list_backups().await?;
    Ok(Json(items))
}

#[utoipa::path(
    post,
    path = "/api/v1/backup/create",
    request_body = CreateBackupRequest,
    responses((status = 200, body = BackupFileInfo))
)]
pub async fn create_manual_backup(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateBackupRequest>,
) -> ApiResult<Json<BackupFileInfo>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    let info = create_backup(&state.pool, &state.cipher, "manual", req.include_audit_logs).await?;
    record_change_log(
        &state.pool,
        &user,
        "BACKUP_CREATE",
        "BACKUP",
        Some(info.filename.clone()),
        None,
        Some(serde_json::json!({
            "include_audit_logs": info.include_audit_logs,
            "table_count": info.table_count,
            "total_rows": info.total_rows,
            "size_bytes": info.size_bytes,
        })),
    )
    .await;
    Ok(Json(info))
}

#[utoipa::path(get, path = "/api/v1/backup/{filename}/download", responses((status = 200)))]
pub async fn download_backup_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(filename): Path<String>,
) -> ApiResult<Response> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;
    let path = resolve_backup_file_path(&filename)?;
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("读取备份文件失败: {e}"))))?;
    let safe_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("backup.hfbak");
    let mut resp = bytes.into_response();
    resp.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{safe_name}\"")) {
        resp.headers_mut().insert(CONTENT_DISPOSITION, cd);
    }
    Ok(resp)
}

#[utoipa::path(post, path = "/api/v1/backup/{filename}/restore", responses((status = 200, body = RestoreResult)))]
pub async fn restore_backup_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(filename): Path<String>,
) -> ApiResult<Json<RestoreResult>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;
    let res = restore_from_file(&state.pool, &state.cipher, &filename).await?;
    let restored_gw = crate::routes::settings::load_ssh_gateway_config(&state.pool).await;
    state
        .ssh_gateway
        .update_config(restored_gw, state.config.ssh_enabled);
    state.bump_cmd_filter_version();
    state
        .task_registry
        .notify_config_changed(crate::scheduler::TASK_ID_AUTO_BACKUP);
    state
        .task_registry
        .notify_config_changed(crate::scheduler::TASK_ID_ASSET_HEALTH_PROBE);
    record_change_log(
        &state.pool,
        &user,
        "BACKUP_RESTORE",
        "BACKUP",
        Some(filename),
        None,
        Some(serde_json::json!({
            "restored_tables": res.restored_tables,
            "restored_rows": res.restored_rows,
            "pre_restore_backup": res.pre_restore_backup,
        })),
    )
    .await;
    Ok(Json(res))
}

#[utoipa::path(post, path = "/api/v1/backup/upload-restore", responses((status = 200, body = RestoreResult)))]
pub async fn upload_and_restore_backup(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    mut multipart: Multipart,
) -> ApiResult<Json<RestoreResult>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;

    let uploaded = if let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError(AppError::Validation(format!("解析上传文件失败: {e}"))))?
    {
        let fname = field.file_name().unwrap_or("upload.hfbak").to_owned();
        let data = field
            .bytes()
            .await
            .map_err(|e| ApiError(AppError::Validation(format!("读取上传文件失败: {e}"))))?;
        if data.len() > MAX_UPLOAD_BACKUP_BYTES {
            return Err(ApiError(AppError::Validation(
                "备份文件超过 256 MiB 大小限制".to_owned(),
            )));
        }
        Some((fname, data.to_vec()))
    } else {
        None
    };

    let Some((fname, bytes)) = uploaded else {
        return Err(ApiError(AppError::Validation(
            "请选择需要恢复的 .hfbak 备份文件".to_owned(),
        )));
    };

    let res = restore_from_bytes(&state.pool, &state.cipher, &bytes).await?;
    let restored_gw = crate::routes::settings::load_ssh_gateway_config(&state.pool).await;
    state
        .ssh_gateway
        .update_config(restored_gw, state.config.ssh_enabled);
    state.bump_cmd_filter_version();
    state
        .task_registry
        .notify_config_changed(crate::scheduler::TASK_ID_AUTO_BACKUP);
    state
        .task_registry
        .notify_config_changed(crate::scheduler::TASK_ID_ASSET_HEALTH_PROBE);
    record_change_log(
        &state.pool,
        &user,
        "BACKUP_RESTORE",
        "BACKUP",
        Some(fname),
        None,
        Some(serde_json::json!({
            "restored_tables": res.restored_tables,
            "restored_rows": res.restored_rows,
            "pre_restore_backup": res.pre_restore_backup,
        })),
    )
    .await;
    Ok(Json(res))
}

#[utoipa::path(delete, path = "/api/v1/backup/{filename}", responses((status = 200)))]
pub async fn remove_backup_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(filename): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;
    delete_backup_file(&filename).await?;
    record_change_log(
        &state.pool,
        &user,
        "BACKUP_DELETE",
        "BACKUP",
        Some(filename),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}
