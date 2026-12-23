//! 主机账号绑定 CRUD、主机内联认证配置与私有凭据孤儿回收。

use axum::Json;
use axum::extract::{Path, State};
use chrono::Utc;
use gateway_ssh::extract_ssh_public_key;
use hopfort_types::{
    AccountMode, AppError, PERM_ASSET_HOST_READ, PERM_ASSET_HOST_UPDATE,
};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Transaction};
use utoipa::ToSchema;
use uuid::Uuid;
use vault_crypto::EnvelopeCipher;

use super::AssetPrimaryAuthSummary;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

#[derive(Debug, Deserialize, ToSchema)]
pub struct InlineAssetAuth {
    /// "NONE" | "CREDENTIAL" | "PASSWORD" | "SSH_KEY"
    pub mode: String,
    pub account_name: Option<String>,
    pub credential_id: Option<Uuid>,
    pub secret_value: Option<String>,
    pub passphrase: Option<String>,
}

#[derive(Serialize)]
struct InlineVaultPayload<'a> {
    secret: &'a str,
    passphrase: Option<&'a str>,
}


#[derive(Debug, Serialize, ToSchema)]
pub struct AssetAccountItem {
    pub id: Uuid,
    pub asset_id: Uuid,
    pub account_name: String,
    pub account_mode: String,
    pub credential_id: Option<Uuid>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateAssetAccountRequest {
    pub account_name: String,
    pub account_mode: AccountMode,
    pub credential_id: Option<Uuid>,
}


#[utoipa::path(get, path = "/api/v1/assets/{id}/accounts", responses((status = 200, body = [AssetAccountItem])))]
pub async fn list_asset_accounts(
    State(state): State<AppState>,
    user: AuthUser,
    Path(asset_id): Path<Uuid>,
) -> ApiResult<Json<Vec<AssetAccountItem>>> {
    user.require_perm(PERM_ASSET_HOST_READ)?;
    let rows: Vec<(Uuid, Uuid, String, String, Option<Uuid>)> = sqlx::query_as(
        "SELECT id, asset_id, account_name, account_mode, credential_id FROM tb_asset_accounts WHERE asset_id = $1 ORDER BY account_name ASC",
    )
    .bind(asset_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| AssetAccountItem {
                id: r.0,
                asset_id: r.1,
                account_name: r.2,
                account_mode: r.3,
                credential_id: r.4,
            })
            .collect(),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/assets/{id}/accounts",
    request_body = CreateAssetAccountRequest,
    responses((status = 200, body = AssetAccountItem))
)]
pub async fn create_asset_account(
    State(state): State<AppState>,
    user: AuthUser,
    Path(asset_id): Path<Uuid>,
    Json(req): Json<CreateAssetAccountRequest>,
) -> ApiResult<Json<AssetAccountItem>> {
    user.require_perm(PERM_ASSET_HOST_UPDATE)?;
    let mode_str = match req.account_mode {
        AccountMode::Managed => "MANAGED",
        AccountMode::Manual => "MANUAL",
    };
    if req.account_mode == AccountMode::Managed && req.credential_id.is_none() {
        return Err(ApiError(AppError::Validation(
            "托管账号模式必须绑定凭据".to_owned(),
        )));
    }
    let mut tx = state.pool.begin().await?;
    let asset_exists: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM tb_assets WHERE id = $1 FOR SHARE")
            .bind(asset_id)
            .fetch_optional(&mut *tx)
            .await?;
    if asset_exists.is_none() {
        return Err(ApiError(AppError::NotFound(
            "目标资产不存在或已被删除".to_owned(),
        )));
    }
    if let Some(cid) = req.credential_id {
        let cred_exists: Option<(Uuid,)> =
            sqlx::query_as("SELECT id FROM tb_vault_credentials WHERE id = $1 FOR SHARE")
                .bind(cid)
                .fetch_optional(&mut *tx)
                .await?;
        if cred_exists.is_none() {
            return Err(ApiError(AppError::NotFound(
                "所选凭据不存在或已被删除".to_owned(),
            )));
        }
    }
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO tb_asset_accounts (id, asset_id, account_name, account_mode, credential_id) VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(id)
    .bind(asset_id)
    .bind(req.account_name.trim())
    .bind(mode_str)
    .bind(req.credential_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    crate::audit::record_change_log(
        &state.pool,
        &user,
        "ASSET_ACCOUNT_CREATE",
        "ASSET_ACCOUNT",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "asset_id": asset_id, "account_name": req.account_name.trim(), "account_mode": mode_str })),
    )
    .await;

    Ok(Json(AssetAccountItem {
        id,
        asset_id,
        account_name: req.account_name.trim().to_owned(),
        account_mode: mode_str.to_owned(),
        credential_id: req.credential_id,
    }))
}

#[utoipa::path(delete, path = "/api/v1/asset-accounts/{id}", responses((status = 200)))]
pub async fn delete_asset_account(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_HOST_UPDATE)?;
    let mut tx = state.pool.begin().await?;
    let linked: Option<(Option<Uuid>,)> =
        sqlx::query_as("SELECT credential_id FROM tb_asset_accounts WHERE id = $1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    let Some((cred_id_opt,)) = linked else {
        return Err(ApiError(AppError::NotFound(
            "资产账号绑定不存在".to_owned(),
        )));
    };
    sqlx::query("DELETE FROM tb_asset_accounts WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    if let Some(cid) = cred_id_opt {
        cleanup_orphan_private_credentials(&mut tx, &[cid]).await?;
    }
    tx.commit().await?;

    crate::audit::record_change_log(
        &state.pool,
        &user,
        "ASSET_ACCOUNT_DELETE",
        "ASSET_ACCOUNT",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// 清理不再被任何主机账号引用的主机专属内联凭据（严格限定 is_shared = FALSE，绝不误删公共凭据）。
pub(super) async fn cleanup_orphan_private_credentials(
    tx: &mut Transaction<'_, Postgres>,
    cred_ids: &[Uuid],
) -> ApiResult<()> {
    for &cid in cred_ids {
        sqlx::query(
            r#"
            DELETE FROM tb_vault_credentials
            WHERE id = $1
              AND is_shared = FALSE
              AND NOT EXISTS (
                  SELECT 1 FROM tb_asset_accounts WHERE credential_id = $1
              )
            "#,
        )
        .bind(cid)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// 在新建或编辑主机事务内同步主登录账号与认证凭据（支持复用公共凭据或主机专属密码/私钥）。
pub(super) async fn apply_inline_asset_auth(
    tx: &mut Transaction<'_, Postgres>,
    cipher: &EnvelopeCipher,
    asset_id: Uuid,
    asset_name: &str,
    auth: &InlineAssetAuth,
    is_update: bool,
) -> ApiResult<Option<AssetPrimaryAuthSummary>> {
    let mode = auth.mode.trim().to_ascii_uppercase();
    if mode.is_empty() || mode == "NONE" {
        return Ok(None);
    }

    // 编辑模式下定位现有主账号（按插入顺序第一条）
    let existing_primary: Option<(Uuid, Option<Uuid>)> = if is_update {
        sqlx::query_as(
            "SELECT id, credential_id FROM tb_asset_accounts WHERE asset_id = $1 ORDER BY id ASC LIMIT 1",
        )
        .bind(asset_id)
        .fetch_optional(&mut **tx)
        .await?
    } else {
        None
    };
    let old_cred_id = existing_primary.and_then(|(_, cid)| cid);

    match mode.as_str() {
        "CREDENTIAL" => {
            let Some(cred_id) = auth.credential_id else {
                return Err(ApiError(AppError::Validation(
                    "请选择要绑定的托管凭据".to_owned(),
                )));
            };
            let cred_row: Option<(String, String)> = sqlx::query_as(
                "SELECT cred_name, login_username FROM tb_vault_credentials WHERE id = $1",
            )
            .bind(cred_id)
            .fetch_optional(&mut **tx)
            .await?;
            let Some((cred_name, cred_default_username)) = cred_row else {
                return Err(ApiError(AppError::Validation(
                    "所选托管凭据不存在或已被删除".to_owned(),
                )));
            };
            let resolved_account = auth
                .account_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(cred_default_username.trim());
            if resolved_account.is_empty() {
                return Err(ApiError(AppError::Validation(
                    "该凭据未设置默认登录用户名，请填写目标机登录用户名".to_owned(),
                )));
            }

            let account_id = if let Some((existing_acc_id, _)) = existing_primary {
                sqlx::query(
                    "UPDATE tb_asset_accounts SET account_name = $1, account_mode = 'MANAGED', credential_id = $2 WHERE id = $3",
                )
                .bind(resolved_account)
                .bind(cred_id)
                .bind(existing_acc_id)
                .execute(&mut **tx)
                .await?;
                existing_acc_id
            } else {
                let new_acc_id = Uuid::now_v7();
                sqlx::query(
                    "INSERT INTO tb_asset_accounts (id, asset_id, account_name, account_mode, credential_id) VALUES ($1, $2, $3, 'MANAGED', $4)",
                )
                .bind(new_acc_id)
                .bind(asset_id)
                .bind(resolved_account)
                .bind(cred_id)
                .execute(&mut **tx)
                .await?;
                new_acc_id
            };

            if let Some(old_cid) = old_cred_id
                && old_cid != cred_id
            {
                cleanup_orphan_private_credentials(tx, &[old_cid]).await?;
            }

            Ok(Some(AssetPrimaryAuthSummary {
                account_id,
                account_name: resolved_account.to_owned(),
                auth_mode: "CREDENTIAL".to_owned(),
                credential_id: Some(cred_id),
                cred_name: Some(cred_name),
            }))
        }
        "PASSWORD" | "SSH_KEY" => {
            let account_name = auth.account_name.as_deref().unwrap_or("").trim();
            if account_name.is_empty() {
                return Err(ApiError(AppError::Validation(
                    "请填写目标机登录用户名".to_owned(),
                )));
            }
            let secret_opt = auth.secret_value.as_deref().filter(|s| !s.is_empty());
            let passphrase_opt = auth
                .passphrase
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());

            // 编辑时若未重填密码/私钥，且当前主账号已是同类型的专属凭据，则保留原密文仅更新用户名
            if secret_opt.is_none() {
                if let (Some((existing_acc_id, Some(old_cid))), true) =
                    (existing_primary, is_update)
                {
                    let existing_priv: Option<(String, bool)> = sqlx::query_as(
                        "SELECT cred_type, is_shared FROM tb_vault_credentials WHERE id = $1",
                    )
                    .bind(old_cid)
                    .fetch_optional(&mut **tx)
                    .await?;
                    if let Some((old_type, false)) = existing_priv
                        && old_type == mode
                    {
                        sqlx::query(
                            "UPDATE tb_asset_accounts SET account_name = $1 WHERE id = $2",
                        )
                        .bind(account_name)
                        .bind(existing_acc_id)
                        .execute(&mut **tx)
                        .await?;
                        sqlx::query(
                            "UPDATE tb_vault_credentials SET login_username = $1, cred_name = $2, updated_at = NOW() WHERE id = $3",
                        )
                        .bind(account_name)
                        .bind(format!("{asset_name} ({account_name})"))
                        .bind(old_cid)
                        .execute(&mut **tx)
                        .await?;
                        return Ok(Some(AssetPrimaryAuthSummary {
                            account_id: existing_acc_id,
                            account_name: account_name.to_owned(),
                            auth_mode: mode,
                            credential_id: None,
                            cred_name: None,
                        }));
                    }
                }
                return Err(ApiError(AppError::Validation(if mode == "SSH_KEY" {
                    "请粘贴或导入 SSH 私钥内容".to_owned()
                } else {
                    "请输入登录密码".to_owned()
                })));
            }

            let secret = secret_opt.unwrap_or("");
            let public_key = if mode == "SSH_KEY" {
                let pk = extract_ssh_public_key(secret, passphrase_opt)
                    .map_err(|e| ApiError(AppError::Validation(e.to_string())))?;
                Some(pk)
            } else {
                None
            };

            let payload_bytes = serde_json::to_vec(&InlineVaultPayload {
                secret,
                passphrase: passphrase_opt,
            })
            .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;
            let envelope = cipher.encrypt(&payload_bytes)?;

            let new_cred_id = Uuid::now_v7();
            let now = Utc::now();
            sqlx::query(
                r#"
                INSERT INTO tb_vault_credentials (
                    id, cred_name, login_username, cred_type, public_key, is_shared,
                    encrypted_dek, dek_nonce, ciphertext, payload_nonce, created_at, updated_at
                ) VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7, $8, $9, $10, $10)
                "#,
            )
            .bind(new_cred_id)
            .bind(format!("{asset_name} ({account_name})"))
            .bind(account_name)
            .bind(&mode)
            .bind(public_key.as_deref())
            .bind(&envelope.encrypted_dek)
            .bind(&envelope.dek_nonce)
            .bind(&envelope.ciphertext)
            .bind(&envelope.payload_nonce)
            .bind(now)
            .execute(&mut **tx)
            .await?;

            let account_id = if let Some((existing_acc_id, _)) = existing_primary {
                sqlx::query(
                    "UPDATE tb_asset_accounts SET account_name = $1, account_mode = 'MANAGED', credential_id = $2 WHERE id = $3",
                )
                .bind(account_name)
                .bind(new_cred_id)
                .bind(existing_acc_id)
                .execute(&mut **tx)
                .await?;
                existing_acc_id
            } else {
                let new_acc_id = Uuid::now_v7();
                sqlx::query(
                    "INSERT INTO tb_asset_accounts (id, asset_id, account_name, account_mode, credential_id) VALUES ($1, $2, $3, 'MANAGED', $4)",
                )
                .bind(new_acc_id)
                .bind(asset_id)
                .bind(account_name)
                .bind(new_cred_id)
                .execute(&mut **tx)
                .await?;
                new_acc_id
            };

            if let Some(old_cid) = old_cred_id {
                cleanup_orphan_private_credentials(tx, &[old_cid]).await?;
            }

            Ok(Some(AssetPrimaryAuthSummary {
                account_id,
                account_name: account_name.to_owned(),
                auth_mode: mode,
                credential_id: None,
                cred_name: None,
            }))
        }
        other => Err(ApiError(AppError::Validation(format!(
            "不支持的认证方式: {other}"
        )))),
    }
}

