//! 凭据保险箱 CRUD 与引用查询（双层信封加密存储，永不返回明文）。

use axum::extract::{Path, Query, State};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use gateway_ssh::{extract_ssh_public_key, generate_ssh_keypair};
use hopfort_types::{
    AppError, CredType, PERM_ASSET_HOST_CREATE, PERM_ASSET_HOST_UPDATE, PERM_VAULT_CRED_CREATE,
    PERM_VAULT_CRED_DELETE, PERM_VAULT_CRED_READ, PERM_VAULT_CRED_UPDATE, SSH_KEY_ALG_ED25519,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::routes::pagination::{PageResponse, build_like_pattern, normalize_page};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/vault/credentials",
            get(list_credentials).post(create_credential),
        )
        .route("/vault/credentials/page", get(list_credentials_page))
        .route(
            "/vault/credentials/{id}",
            put(update_credential).delete(delete_credential),
        )
        .route("/vault/credentials/{id}/status", patch(toggle_credential_status))
        .route("/vault/credentials/{id}/refs", get(list_credential_refs))
        .route("/vault/ssh-keygen", post(generate_ssh_key))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CredentialItem {
    pub id: Uuid,
    pub cred_name: String,
    pub login_username: String,
    pub cred_type: String,
    pub public_key: Option<String>,
    pub remark: String,
    pub is_enabled: bool,
    pub ref_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ToggleCredentialStatusRequest {
    pub is_enabled: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SshKeygenRequest {
    pub algorithm: Option<String>,
    pub comment: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SshKeygenResponse {
    pub algorithm: String,
    pub private_key: String,
    pub public_key: String,
    pub fingerprint: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateCredentialRequest {
    pub cred_name: String,
    pub login_username: Option<String>,
    pub cred_type: CredType,
    pub secret_value: String,
    pub passphrase: Option<String>,
    pub remark: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateCredentialRequest {
    pub cred_name: String,
    pub login_username: Option<String>,
    pub secret_value: Option<String>,
    pub passphrase: Option<String>,
    pub remark: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CredentialRefItem {
    pub account_id: Uuid,
    pub asset_id: Uuid,
    pub asset_name: String,
    pub asset_address: String,
    pub os_type: String,
    pub account_name: String,
}

#[derive(Serialize)]
struct VaultPayload<'a> {
    secret: &'a str,
    passphrase: Option<&'a str>,
}

#[derive(Debug, Default, Deserialize)]
pub struct CredentialPageQuery {
    pub q: Option<String>,
    pub cred_type: Option<String>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

fn normalize_cred_type_filter(raw: Option<&str>) -> Result<Option<&'static str>, ApiError> {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if trimmed.eq_ignore_ascii_case("ALL") {
        return Ok(None);
    }
    if trimmed.eq_ignore_ascii_case("PASSWORD") {
        return Ok(Some("PASSWORD"));
    }
    if trimmed.eq_ignore_ascii_case("SSH_KEY") {
        return Ok(Some("SSH_KEY"));
    }
    Err(ApiError(AppError::Validation(format!(
        "不支持的凭据类型筛选：{trimmed}"
    ))))
}

#[utoipa::path(get, path = "/api/v1/vault/credentials/page", responses((status = 200, body = PageResponse<CredentialItem>)))]
pub async fn list_credentials_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<CredentialPageQuery>,
) -> ApiResult<Json<PageResponse<CredentialItem>>> {
    user.require_any_perm(&[
        PERM_VAULT_CRED_READ,
        PERM_ASSET_HOST_CREATE,
        PERM_ASSET_HOST_UPDATE,
    ])?;

    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let like = build_like_pattern(q.q.as_deref());
    let cred_type = normalize_cred_type_filter(q.cred_type.as_deref())?;

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM tb_vault_credentials c
        WHERE c.is_shared = TRUE
          AND ($1::TEXT IS NULL
               OR c.cred_name ILIKE $1 ESCAPE '\'
               OR c.login_username ILIKE $1 ESCAPE '\'
               OR c.remark ILIKE $1 ESCAPE '\'
               OR c.cred_type ILIKE $1 ESCAPE '\')
          AND ($2::TEXT IS NULL OR c.cred_type = $2)
        "#,
    )
    .bind(&like)
    .bind(cred_type)
    .fetch_one(&state.pool)
    .await?;

    type RawCred = (
        Uuid,
        String,
        String,
        String,
        Option<String>,
        String,
        bool,
        i64,
        DateTime<Utc>,
        DateTime<Utc>,
    );
    let rows: Vec<RawCred> = sqlx::query_as(
        r#"
        SELECT c.id, c.cred_name, c.login_username, c.cred_type, c.public_key, c.remark, c.is_enabled,
               (SELECT COUNT(*) FROM tb_asset_accounts a WHERE a.credential_id = c.id) AS ref_count,
               c.created_at, c.updated_at
        FROM tb_vault_credentials c
        WHERE c.is_shared = TRUE
          AND ($1::TEXT IS NULL
               OR c.cred_name ILIKE $1 ESCAPE '\'
               OR c.login_username ILIKE $1 ESCAPE '\'
               OR c.remark ILIKE $1 ESCAPE '\'
               OR c.cred_type ILIKE $1 ESCAPE '\')
          AND ($2::TEXT IS NULL OR c.cred_type = $2)
        ORDER BY c.created_at DESC
        LIMIT $3 OFFSET $4
        "#,
    )
    .bind(&like)
    .bind(cred_type)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    let items = rows
        .into_iter()
        .map(|r| CredentialItem {
            id: r.0,
            cred_name: r.1,
            login_username: r.2,
            cred_type: r.3,
            public_key: r.4,
            remark: r.5,
            is_enabled: r.6,
            ref_count: r.7,
            created_at: r.8,
            updated_at: r.9,
        })
        .collect();

    Ok(Json(PageResponse {
        items,
        total,
        page,
        page_size,
    }))
}

#[utoipa::path(get, path = "/api/v1/vault/credentials", responses((status = 200, body = [CredentialItem])))]
pub async fn list_credentials(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<CredentialItem>>> {
    user.require_any_perm(&[
        PERM_VAULT_CRED_READ,
        PERM_ASSET_HOST_CREATE,
        PERM_ASSET_HOST_UPDATE,
    ])?;
    type RawCred = (
        Uuid,
        String,
        String,
        String,
        Option<String>,
        String,
        bool,
        i64,
        DateTime<Utc>,
        DateTime<Utc>,
    );
    let rows: Vec<RawCred> = sqlx::query_as(
        r#"
        SELECT c.id, c.cred_name, c.login_username, c.cred_type, c.public_key, c.remark, c.is_enabled,
               (SELECT COUNT(*) FROM tb_asset_accounts a WHERE a.credential_id = c.id) AS ref_count,
               c.created_at, c.updated_at
        FROM tb_vault_credentials c
        WHERE c.is_shared = TRUE
        ORDER BY c.created_at DESC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| CredentialItem {
                id: r.0,
                cred_name: r.1,
                login_username: r.2,
                cred_type: r.3,
                public_key: r.4,
                remark: r.5,
                is_enabled: r.6,
                ref_count: r.7,
                created_at: r.8,
                updated_at: r.9,
            })
            .collect(),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/vault/ssh-keygen",
    request_body = SshKeygenRequest,
    responses((status = 200, body = SshKeygenResponse))
)]
pub async fn generate_ssh_key(
    user: AuthUser,
    Json(req): Json<SshKeygenRequest>,
) -> ApiResult<Json<SshKeygenResponse>> {
    user.require_any_perm(&[
        PERM_VAULT_CRED_CREATE,
        PERM_VAULT_CRED_UPDATE,
        PERM_ASSET_HOST_CREATE,
        PERM_ASSET_HOST_UPDATE,
    ])?;
    let algorithm = req
        .algorithm
        .unwrap_or_else(|| SSH_KEY_ALG_ED25519.to_owned());
    let comment = req.comment;

    let pair = tokio::task::spawn_blocking(move || {
        generate_ssh_keypair(&algorithm, comment.as_deref())
    })
    .await
    .map_err(|e| ApiError(AppError::Internal(format!("密钥生成任务异常: {e}"))))?
    .map_err(|e| ApiError(AppError::Validation(e.to_string())))?;

    Ok(Json(SshKeygenResponse {
        algorithm: pair.algorithm,
        private_key: pair.private_key,
        public_key: pair.public_key,
        fingerprint: pair.fingerprint,
    }))
}

#[utoipa::path(
    post,
    path = "/api/v1/vault/credentials",
    request_body = CreateCredentialRequest,
    responses((status = 200, body = CredentialItem))
)]
pub async fn create_credential(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateCredentialRequest>,
) -> ApiResult<Json<CredentialItem>> {
    user.require_perm(PERM_VAULT_CRED_CREATE)?;
    let cred_name = req.cred_name.trim();
    let login_username = req.login_username.as_deref().unwrap_or("").trim();
    let remark = req.remark.as_deref().unwrap_or("").trim();
    if cred_name.is_empty() || req.secret_value.is_empty() {
        return Err(ApiError(AppError::Validation(
            "凭据名称和密钥内容不能为空".to_owned(),
        )));
    }
    if remark.chars().count() > 500 {
        return Err(ApiError(AppError::Validation(
            "备注长度不能超过 500 个字符".to_owned(),
        )));
    }

    let (cred_type_str, public_key) = match req.cred_type {
        CredType::Password => ("PASSWORD", None),
        CredType::SshKey => {
            let pk = extract_ssh_public_key(&req.secret_value, req.passphrase.as_deref())
                .map_err(|e| ApiError(AppError::Validation(e.to_string())))?;
            ("SSH_KEY", Some(pk))
        }
    };

    let payload_bytes = serde_json::to_vec(&VaultPayload {
        secret: &req.secret_value,
        passphrase: req.passphrase.as_deref(),
    })
    .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;
    let envelope = state.cipher.encrypt(&payload_bytes)?;

    let id = Uuid::now_v7();
    let now = Utc::now();
    sqlx::query(
        r#"
        INSERT INTO tb_vault_credentials (
            id, cred_name, login_username, cred_type, public_key, remark, encrypted_dek, dek_nonce, ciphertext, payload_nonce, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
        "#,
    )
    .bind(id)
    .bind(cred_name)
    .bind(login_username)
    .bind(cred_type_str)
    .bind(public_key.as_deref())
    .bind(remark)
    .bind(&envelope.encrypted_dek)
    .bind(&envelope.dek_nonce)
    .bind(&envelope.ciphertext)
    .bind(&envelope.payload_nonce)
    .bind(now)
    .execute(&state.pool)
    .await?;

    let item = CredentialItem {
        id,
        cred_name: cred_name.to_owned(),
        login_username: login_username.to_owned(),
        cred_type: cred_type_str.to_owned(),
        public_key,
        remark: remark.to_owned(),
        is_enabled: true,
        ref_count: 0,
        created_at: now,
        updated_at: now,
    };
    record_change_log(
        &state.pool,
        &user,
        "CREDENTIAL_CREATE",
        "CREDENTIAL",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "cred_name": cred_name, "cred_type": cred_type_str })),
    )
    .await;
    Ok(Json(item))
}

#[utoipa::path(
    put,
    path = "/api/v1/vault/credentials/{id}",
    request_body = UpdateCredentialRequest,
    responses((status = 200))
)]
pub async fn update_credential(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateCredentialRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_VAULT_CRED_UPDATE)?;
    let cred_name = req.cred_name.trim();
    let login_username = req.login_username.as_deref().unwrap_or("").trim();
    let remark = req.remark.as_deref().unwrap_or("").trim();
    if cred_name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "凭据名称不能为空".to_owned(),
        )));
    }
    if remark.chars().count() > 500 {
        return Err(ApiError(AppError::Validation(
            "备注长度不能超过 500 个字符".to_owned(),
        )));
    }

    let existing: Option<(String,)> = sqlx::query_as(
        "SELECT cred_type FROM tb_vault_credentials WHERE id = $1 AND is_shared = TRUE",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((cred_type,)) = existing else {
        return Err(ApiError(AppError::NotFound("凭据不存在".to_owned())));
    };

    if let Some(secret) = req.secret_value.as_deref().filter(|s| !s.is_empty()) {
        let public_key = if cred_type == "SSH_KEY" {
            let pk = extract_ssh_public_key(secret, req.passphrase.as_deref())
                .map_err(|e| ApiError(AppError::Validation(e.to_string())))?;
            Some(pk)
        } else {
            None
        };
        let payload_bytes = serde_json::to_vec(&VaultPayload {
            secret,
            passphrase: req.passphrase.as_deref(),
        })
        .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;
        let envelope = state.cipher.encrypt(&payload_bytes)?;
        sqlx::query(
            r#"
            UPDATE tb_vault_credentials
            SET cred_name = $1, login_username = $2, remark = $3, public_key = $4, encrypted_dek = $5,
                dek_nonce = $6, ciphertext = $7, payload_nonce = $8, updated_at = NOW()
            WHERE id = $9
            "#,
        )
        .bind(cred_name)
        .bind(login_username)
        .bind(remark)
        .bind(public_key.as_deref())
        .bind(&envelope.encrypted_dek)
        .bind(&envelope.dek_nonce)
        .bind(&envelope.ciphertext)
        .bind(&envelope.payload_nonce)
        .bind(id)
        .execute(&state.pool)
        .await?;
    } else {
        sqlx::query(
            "UPDATE tb_vault_credentials SET cred_name = $1, login_username = $2, remark = $3, updated_at = NOW() WHERE id = $4",
        )
        .bind(cred_name)
        .bind(login_username)
        .bind(remark)
        .bind(id)
        .execute(&state.pool)
        .await?;
    }

    record_change_log(
        &state.pool,
        &user,
        "CREDENTIAL_UPDATE",
        "CREDENTIAL",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "cred_name": cred_name })),
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(
    patch,
    path = "/api/v1/vault/credentials/{id}/status",
    request_body = ToggleCredentialStatusRequest,
    responses((status = 200))
)]
pub async fn toggle_credential_status(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<ToggleCredentialStatusRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_VAULT_CRED_UPDATE)?;
    let row: Option<(String,)> = sqlx::query_as(
        "UPDATE tb_vault_credentials SET is_enabled = $1, updated_at = NOW() WHERE id = $2 AND is_shared = TRUE RETURNING cred_name",
    )
    .bind(req.is_enabled)
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((cred_name,)) = row else {
        return Err(ApiError(AppError::NotFound("凭据不存在".to_owned())));
    };
    record_change_log(
        &state.pool,
        &user,
        if req.is_enabled {
            "CREDENTIAL_ENABLE"
        } else {
            "CREDENTIAL_DISABLE"
        },
        "CREDENTIAL",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "cred_name": cred_name, "is_enabled": req.is_enabled })),
    )
    .await;
    Ok(Json(serde_json::json!({
        "ok": true,
        "is_enabled": req.is_enabled,
    })))
}

#[utoipa::path(delete, path = "/api/v1/vault/credentials/{id}", responses((status = 200)))]
pub async fn delete_credential(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_VAULT_CRED_DELETE)?;
    let (ref_cnt,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM tb_asset_accounts WHERE credential_id = $1")
            .bind(id)
            .fetch_one(&state.pool)
            .await?;
    if ref_cnt > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该凭据正被 {ref_cnt} 个资产账号引用，请先解除绑定"
        ))));
    }

    let affected =
        sqlx::query("DELETE FROM tb_vault_credentials WHERE id = $1 AND is_shared = TRUE")
            .bind(id)
            .execute(&state.pool)
            .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("凭据不存在".to_owned())));
    }

    record_change_log(
        &state.pool,
        &user,
        "CREDENTIAL_DELETE",
        "CREDENTIAL",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(get, path = "/api/v1/vault/credentials/{id}/refs", responses((status = 200, body = [CredentialRefItem])))]
pub async fn list_credential_refs(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<Vec<CredentialRefItem>>> {
    user.require_perm(PERM_VAULT_CRED_READ)?;
    let rows: Vec<(Uuid, Uuid, String, String, String, String)> = sqlx::query_as(
        r#"
        SELECT aa.id, aa.asset_id, a.asset_name, a.address, a.os_type, aa.account_name
        FROM tb_asset_accounts aa
        JOIN tb_assets a ON a.id = aa.asset_id
        WHERE aa.credential_id = $1
        ORDER BY a.sort_order ASC, a.asset_name ASC, aa.account_name ASC
        "#,
    )
    .bind(id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| CredentialRefItem {
                account_id: r.0,
                asset_id: r.1,
                asset_name: r.2,
                asset_address: r.3,
                os_type: r.4,
                account_name: r.5,
            })
            .collect(),
    ))
}
