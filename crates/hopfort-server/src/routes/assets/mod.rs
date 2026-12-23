//! 主机资产 CRUD、批量操作与子模块聚合（`groups` / `accounts` / `import`）。

pub mod accounts;
pub mod groups;
pub mod import;

pub use accounts::*;
pub use groups::*;
pub use import::*;

use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, AssetEndpoint, DEFAULT_RDP_PORT, DEFAULT_SFTP_PORT, DEFAULT_SSH_PORT, OsType,
    PERM_ASSET_HOST_CREATE, PERM_ASSET_HOST_DELETE, PERM_ASSET_HOST_READ, PERM_ASSET_HOST_UPDATE,
    PERM_POLICY_ACCESS_READ, PERM_POLICY_CMD_FILTER_READ, PERM_POLICY_INSPECT_READ,
    ProtocolType,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::routes::pagination::{build_like_pattern, normalize_page};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/asset-groups",
            get(list_asset_groups).post(create_asset_group),
        )
        .route("/asset-groups/reorder", put(reorder_asset_groups))
        .route(
            "/asset-groups/{id}",
            put(update_asset_group).delete(delete_asset_group),
        )
        .route("/assets", get(list_assets).post(create_asset))
        .route("/assets/page", get(list_assets_page))
        .route("/assets/reorder", put(reorder_assets))
        .route("/assets/export-csv", get(export_assets_csv))
        .route("/assets/import-csv", post(import_assets_csv))
        .route("/assets/batch-group", put(batch_change_group))
        .route("/assets/batch-tags", put(batch_update_tags))
        .route("/assets/{id}", put(update_asset).delete(delete_asset))
        .route("/assets/{id}/status", patch(toggle_asset_status))
        .route("/assets/{id}/test", post(test_asset_connectivity))
        .route(
            "/assets/{id}/accounts",
            get(list_asset_accounts).post(create_asset_account),
        )
        .route("/asset-accounts/{id}", delete(delete_asset_account))
}


#[derive(Debug, Serialize, ToSchema)]
pub struct AssetPrimaryAuthSummary {
    pub account_id: Uuid,
    pub account_name: String,
    /// "CREDENTIAL" | "PASSWORD" | "SSH_KEY" | "MANUAL"
    pub auth_mode: String,
    pub credential_id: Option<Uuid>,
    pub cred_name: Option<String>,
}


#[derive(Debug, Serialize, ToSchema)]
pub struct AssetItem {
    pub id: Uuid,
    pub group_id: Uuid,
    pub os_type: String,
    pub asset_name: String,
    pub address: String,
    pub endpoints: Vec<AssetEndpoint>,
    pub tags: HashMap<String, String>,
    pub health_status: String,
    pub last_checked_at: Option<DateTime<Utc>>,
    pub is_enabled: bool,
    pub sort_order: i32,
    pub bound_account_names: Vec<String>,
    pub primary_auth: Option<AssetPrimaryAuthSummary>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpsertAssetRequest {
    pub group_id: Uuid,
    pub os_type: OsType,
    pub asset_name: String,
    pub address: String,
    pub endpoints: Vec<AssetEndpoint>,
    pub tags: Option<HashMap<String, String>>,
    pub is_enabled: Option<bool>,
    pub default_auth: Option<InlineAssetAuth>,
}


#[derive(Debug, Deserialize, ToSchema)]
pub struct BatchGroupRequest {
    pub asset_ids: Vec<Uuid>,
    pub group_id: Uuid,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct BatchTagsRequest {
    pub asset_ids: Vec<Uuid>,
    pub tags: HashMap<String, String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReorderAssetsRequest {
    /// 按最新展示顺序排列的资产 ID 列表
    pub ordered_ids: Vec<Uuid>,
    /// 分页场景下的起始序号偏移（默认 0）
    #[serde(default)]
    pub offset: i32,
}

#[derive(Debug, Default, Deserialize)]
pub struct AssetsPageQuery {
    pub q: Option<String>,
    pub group_id: Option<Uuid>,
    /// ALL | ONLINE | OFFLINE | DISABLED | UNAUTH
    pub status: Option<String>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssetStatusCounts {
    pub all: i64,
    pub online: i64,
    pub offline: i64,
    pub disabled: i64,
    pub unauthorized: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssetsPageResponse {
    pub items: Vec<AssetItem>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
    pub status_counts: AssetStatusCounts,
}

type RawAssetRow = (
    Uuid,
    Uuid,
    String,
    String,
    String,
    serde_json::Value,
    serde_json::Value,
    String,
    Option<DateTime<Utc>>,
    bool,
    i32,
    Vec<String>,
    DateTime<Utc>,
);

async fn hydrate_asset_items(
    pool: &sqlx::PgPool,
    rows: Vec<RawAssetRow>,
) -> ApiResult<Vec<AssetItem>> {
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let asset_ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    type PrimaryAuthRow = (
        Uuid,
        Uuid,
        String,
        String,
        Option<Uuid>,
        Option<String>,
        Option<String>,
        Option<bool>,
    );
    let auth_rows: Vec<PrimaryAuthRow> = sqlx::query_as(
        r#"
        SELECT DISTINCT ON (aa.asset_id)
               aa.asset_id, aa.id, aa.account_name, aa.account_mode, aa.credential_id,
               c.cred_type, c.cred_name, c.is_shared
        FROM tb_asset_accounts aa
        LEFT JOIN tb_vault_credentials c ON c.id = aa.credential_id
        WHERE aa.asset_id = ANY($1)
        ORDER BY aa.asset_id, aa.id ASC
        "#,
    )
    .bind(&asset_ids)
    .fetch_all(pool)
    .await?;

    let mut primary_auth_map: HashMap<Uuid, AssetPrimaryAuthSummary> = HashMap::new();
    for (asset_id, account_id, account_name, account_mode, cred_id, cred_type, cred_name, is_shared) in
        auth_rows
    {
        let (auth_mode, exposed_cred_id, exposed_cred_name) = if account_mode != "MANAGED" {
            ("MANUAL".to_owned(), None, None)
        } else if is_shared == Some(false) {
            (
                cred_type.unwrap_or_else(|| "PASSWORD".to_owned()),
                None,
                None,
            )
        } else {
            ("CREDENTIAL".to_owned(), cred_id, cred_name)
        };
        primary_auth_map.insert(
            asset_id,
            AssetPrimaryAuthSummary {
                account_id,
                account_name,
                auth_mode,
                credential_id: exposed_cred_id,
                cred_name: exposed_cred_name,
            },
        );
    }

    Ok(rows
        .into_iter()
        .map(|r| AssetItem {
            id: r.0,
            group_id: r.1,
            os_type: r.2,
            asset_name: r.3,
            address: r.4,
            endpoints: serde_json::from_value(r.5).unwrap_or_default(),
            tags: serde_json::from_value(r.6).unwrap_or_default(),
            health_status: r.7,
            last_checked_at: r.8,
            is_enabled: r.9,
            sort_order: r.10,
            bound_account_names: r.11,
            primary_auth: primary_auth_map.remove(&r.0),
            created_at: r.12,
        })
        .collect())
}

#[utoipa::path(get, path = "/api/v1/assets/page", responses((status = 200, body = AssetsPageResponse)))]
pub async fn list_assets_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<AssetsPageQuery>,
) -> ApiResult<Json<AssetsPageResponse>> {
    user.require_any_perm(&[
        PERM_ASSET_HOST_READ,
        PERM_POLICY_ACCESS_READ,
        PERM_POLICY_CMD_FILTER_READ,
        PERM_POLICY_INSPECT_READ,
    ])?;

    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let like = build_like_pattern(q.q.as_deref());
    let status = q
        .status
        .as_deref()
        .map(str::trim)
        .unwrap_or("ALL")
        .to_uppercase();

    let (all_cnt, online_cnt, offline_cnt, disabled_cnt, unauth_cnt): (i64, i64, i64, i64, i64) =
        sqlx::query_as(
            r#"
            SELECT
                COUNT(*)::BIGINT,
                COUNT(*) FILTER (WHERE a.is_enabled AND a.health_status = 'ONLINE')::BIGINT,
                COUNT(*) FILTER (WHERE a.is_enabled AND a.health_status = 'OFFLINE')::BIGINT,
                COUNT(*) FILTER (WHERE NOT a.is_enabled)::BIGINT,
                COUNT(*) FILTER (WHERE NOT EXISTS (
                    SELECT 1 FROM tb_pol_access_policies p
                    WHERE p.is_enabled = TRUE
                      AND (
                          a.id = ANY(p.target_asset_ids)
                          OR EXISTS (
                              SELECT 1 FROM tb_asset_groups g
                              WHERE g.id = a.group_id AND g.path_ids && p.target_asset_group_ids
                          )
                      )
                ))::BIGINT
            FROM tb_assets a
            "#,
        )
        .fetch_one(&state.pool)
        .await?;

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM tb_assets a
        WHERE ($1::UUID IS NULL OR a.group_id IN (
                  SELECT id FROM tb_asset_groups WHERE $1 = ANY(path_ids)
              ))
          AND ($2::TEXT IS NULL
               OR a.asset_name ILIKE $2 ESCAPE '\'
               OR a.address ILIKE $2 ESCAPE '\'
               OR a.os_type ILIKE $2 ESCAPE '\'
               OR COALESCE(a.tags->>'alias', '') ILIKE $2 ESCAPE '\')
          AND (
              $3 = 'ALL'
              OR ($3 = 'ONLINE' AND a.is_enabled AND a.health_status = 'ONLINE')
              OR ($3 = 'OFFLINE' AND a.is_enabled AND a.health_status = 'OFFLINE')
              OR ($3 = 'DISABLED' AND NOT a.is_enabled)
              OR ($3 = 'UNAUTH' AND NOT EXISTS (
                  SELECT 1 FROM tb_pol_access_policies p
                  WHERE p.is_enabled = TRUE
                    AND (
                        a.id = ANY(p.target_asset_ids)
                        OR EXISTS (
                            SELECT 1 FROM tb_asset_groups g
                            WHERE g.id = a.group_id AND g.path_ids && p.target_asset_group_ids
                        )
                    )
              ))
          )
        "#,
    )
    .bind(q.group_id)
    .bind(&like)
    .bind(&status)
    .fetch_one(&state.pool)
    .await?;

    let rows: Vec<RawAssetRow> = sqlx::query_as(
        r#"
        SELECT a.id, a.group_id, a.os_type, a.asset_name, a.address, a.endpoints, a.tags,
               a.health_status, a.last_checked_at, a.is_enabled, a.sort_order,
               COALESCE(
                   ARRAY(
                       SELECT DISTINCT aa.account_name
                       FROM tb_asset_accounts aa
                       WHERE aa.asset_id = a.id
                       ORDER BY aa.account_name ASC
                   ),
                   '{}'::TEXT[]
               ) AS bound_account_names,
               a.created_at
        FROM tb_assets a
        WHERE ($1::UUID IS NULL OR a.group_id IN (
                  SELECT id FROM tb_asset_groups WHERE $1 = ANY(path_ids)
              ))
          AND ($2::TEXT IS NULL
               OR a.asset_name ILIKE $2 ESCAPE '\'
               OR a.address ILIKE $2 ESCAPE '\'
               OR a.os_type ILIKE $2 ESCAPE '\'
               OR COALESCE(a.tags->>'alias', '') ILIKE $2 ESCAPE '\')
          AND (
              $3 = 'ALL'
              OR ($3 = 'ONLINE' AND a.is_enabled AND a.health_status = 'ONLINE')
              OR ($3 = 'OFFLINE' AND a.is_enabled AND a.health_status = 'OFFLINE')
              OR ($3 = 'DISABLED' AND NOT a.is_enabled)
              OR ($3 = 'UNAUTH' AND NOT EXISTS (
                  SELECT 1 FROM tb_pol_access_policies p
                  WHERE p.is_enabled = TRUE
                    AND (
                        a.id = ANY(p.target_asset_ids)
                        OR EXISTS (
                            SELECT 1 FROM tb_asset_groups g
                            WHERE g.id = a.group_id AND g.path_ids && p.target_asset_group_ids
                        )
                    )
              ))
          )
        ORDER BY a.sort_order ASC, a.created_at DESC
        LIMIT $4 OFFSET $5
        "#,
    )
    .bind(q.group_id)
    .bind(&like)
    .bind(&status)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    let items = hydrate_asset_items(&state.pool, rows).await?;
    Ok(Json(AssetsPageResponse {
        items,
        total,
        page,
        page_size,
        status_counts: AssetStatusCounts {
            all: all_cnt,
            online: online_cnt,
            offline: offline_cnt,
            disabled: disabled_cnt,
            unauthorized: unauth_cnt,
        },
    }))
}

#[utoipa::path(get, path = "/api/v1/assets", responses((status = 200, body = [AssetItem])))]
pub async fn list_assets(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<AssetItem>>> {
    user.require_any_perm(&[
        PERM_ASSET_HOST_READ,
        PERM_POLICY_ACCESS_READ,
        PERM_POLICY_CMD_FILTER_READ,
        PERM_POLICY_INSPECT_READ,
    ])?;

    let rows: Vec<RawAssetRow> = sqlx::query_as(
        r#"
        SELECT a.id, a.group_id, a.os_type, a.asset_name, a.address, a.endpoints, a.tags,
               a.health_status, a.last_checked_at, a.is_enabled, a.sort_order,
               COALESCE(
                   ARRAY(
                       SELECT DISTINCT aa.account_name
                       FROM tb_asset_accounts aa
                       WHERE aa.asset_id = a.id
                       ORDER BY aa.account_name ASC
                   ),
                   '{}'::TEXT[]
               ) AS bound_account_names,
               a.created_at
        FROM tb_assets a
        ORDER BY a.sort_order ASC, a.created_at DESC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let items = hydrate_asset_items(&state.pool, rows).await?;
    Ok(Json(items))
}

#[utoipa::path(
    post,
    path = "/api/v1/assets",
    request_body = UpsertAssetRequest,
    responses((status = 200, body = AssetItem))
)]
pub async fn create_asset(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<UpsertAssetRequest>,
) -> ApiResult<Json<AssetItem>> {
    user.require_perm(PERM_ASSET_HOST_CREATE)?;
    let asset_name = req.asset_name.trim();
    let address = req.address.trim();
    if asset_name.is_empty() || address.is_empty() {
        return Err(ApiError(AppError::Validation(
            "资产名称和主机地址不能为空".to_owned(),
        )));
    }

    let os_str = match req.os_type {
        OsType::Linux => "LINUX",
        OsType::Windows => "WINDOWS",
    };
    let endpoints = if req.endpoints.is_empty() {
        default_endpoints(req.os_type)
    } else {
        req.endpoints
    };
    let tags = req.tags.unwrap_or_default();
    let is_enabled = req.is_enabled.unwrap_or(true);
    let id = Uuid::now_v7();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    // 新建资产默认置顶显示（比当前最小排序权重小 10），拖拽重排时会自动归整
    let next_sort_order: i32 =
        sqlx::query_scalar("SELECT COALESCE(MIN(sort_order), 10) - 10 FROM tb_assets")
            .fetch_one(&mut *tx)
            .await?;
    let group_exists: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM tb_asset_groups WHERE id = $1 FOR SHARE")
            .bind(req.group_id)
            .fetch_optional(&mut *tx)
            .await?;
    if group_exists.is_none() {
        return Err(ApiError(AppError::NotFound(
            "目标资产分组不存在或已被删除".to_owned(),
        )));
    }
    sqlx::query(
        r#"
        INSERT INTO tb_assets (
            id, group_id, os_type, asset_name, address, endpoints, tags, is_enabled, sort_order, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
        "#,
    )
    .bind(id)
    .bind(req.group_id)
    .bind(os_str)
    .bind(asset_name)
    .bind(address)
    .bind(serde_json::to_value(&endpoints).unwrap_or_default())
    .bind(serde_json::to_value(&tags).unwrap_or_default())
    .bind(is_enabled)
    .bind(next_sort_order)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let mut bound_account_names = Vec::new();
    let mut primary_auth = None;
    if let Some(auth) = req.default_auth.as_ref()
        && let Some(summary) =
            apply_inline_asset_auth(&mut tx, &state.cipher, id, asset_name, auth, false).await?
    {
        bound_account_names.push(summary.account_name.clone());
        primary_auth = Some(summary);
    }
    tx.commit().await?;

    let item = AssetItem {
        id,
        group_id: req.group_id,
        os_type: os_str.to_owned(),
        asset_name: asset_name.to_owned(),
        address: address.to_owned(),
        endpoints,
        tags,
        health_status: "UNKNOWN".to_owned(),
        last_checked_at: None,
        is_enabled,
        sort_order: next_sort_order,
        bound_account_names,
        primary_auth,
        created_at: now,
    };
    record_change_log(
        &state.pool,
        &user,
        "ASSET_CREATE",
        "ASSET",
        Some(id.to_string()),
        None,
        serde_json::to_value(&item).ok(),
    )
    .await;
    Ok(Json(item))
}

#[utoipa::path(
    put,
    path = "/api/v1/assets/{id}",
    request_body = UpsertAssetRequest,
    responses((status = 200))
)]
pub async fn update_asset(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpsertAssetRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_HOST_UPDATE)?;
    let os_str = match req.os_type {
        OsType::Linux => "LINUX",
        OsType::Windows => "WINDOWS",
    };
    let mut tx = state.pool.begin().await?;
    let group_exists: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM tb_asset_groups WHERE id = $1 FOR SHARE")
            .bind(req.group_id)
            .fetch_optional(&mut *tx)
            .await?;
    if group_exists.is_none() {
        return Err(ApiError(AppError::NotFound(
            "目标资产分组不存在或已被删除".to_owned(),
        )));
    }
    let affected = sqlx::query(
        r#"
        UPDATE tb_assets
        SET group_id = $1, os_type = $2, asset_name = $3, address = $4,
            endpoints = $5, tags = $6, is_enabled = COALESCE($7, is_enabled), updated_at = NOW()
        WHERE id = $8
        "#,
    )
    .bind(req.group_id)
    .bind(os_str)
    .bind(req.asset_name.trim())
    .bind(req.address.trim())
    .bind(serde_json::to_value(&req.endpoints).unwrap_or_default())
    .bind(serde_json::to_value(req.tags.unwrap_or_default()).unwrap_or_default())
    .bind(req.is_enabled)
    .bind(id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("主机资产不存在".to_owned())));
    }
    if let Some(auth) = req.default_auth.as_ref() {
        apply_inline_asset_auth(&mut tx, &state.cipher, id, req.asset_name.trim(), auth, true)
            .await?;
    }
    tx.commit().await?;
    record_change_log(
        &state.pool,
        &user,
        "ASSET_UPDATE",
        "ASSET",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "asset_name": req.asset_name, "address": req.address })),
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ToggleAssetStatusRequest {
    pub is_enabled: bool,
}

#[utoipa::path(
    patch,
    path = "/api/v1/assets/{id}/status",
    request_body = ToggleAssetStatusRequest,
    responses((status = 200))
)]
pub async fn toggle_asset_status(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<ToggleAssetStatusRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_HOST_UPDATE)?;
    let row: Option<(String,)> = sqlx::query_as(
        "UPDATE tb_assets SET is_enabled = $1, updated_at = NOW() WHERE id = $2 RETURNING asset_name",
    )
    .bind(req.is_enabled)
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;

    let Some((asset_name,)) = row else {
        return Err(ApiError(AppError::NotFound("主机资产不存在".to_owned())));
    };

    record_change_log(
        &state.pool,
        &user,
        if req.is_enabled {
            "ASSET_ENABLE"
        } else {
            "ASSET_DISABLE"
        },
        "ASSET",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "asset_name": asset_name, "is_enabled": req.is_enabled })),
    )
    .await;

    Ok(Json(serde_json::json!({
        "ok": true,
        "is_enabled": req.is_enabled,
    })))
}

#[utoipa::path(delete, path = "/api/v1/assets/{id}", responses((status = 200)))]
pub async fn delete_asset(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_HOST_DELETE)?;
    let mut tx = state.pool.begin().await?;
    let linked_cred_ids: Vec<Uuid> = sqlx::query_as::<_, (Uuid,)>(
        "SELECT DISTINCT credential_id FROM tb_asset_accounts WHERE asset_id = $1 AND credential_id IS NOT NULL",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|(cid,)| cid)
    .collect();

    let affected = sqlx::query("DELETE FROM tb_assets WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("主机资产不存在".to_owned())));
    }
    sqlx::query("DELETE FROM tb_asset_accounts WHERE asset_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tb_user_favorites WHERE asset_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    // 自动清理仅归属该主机的专属内联凭据（is_shared = FALSE），公共凭据保留不动
    cleanup_orphan_private_credentials(&mut tx, &linked_cred_ids).await?;
    tx.commit().await?;

    record_change_log(
        &state.pool,
        &user,
        "ASSET_DELETE",
        "ASSET",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(
    put,
    path = "/api/v1/assets/batch-group",
    request_body = BatchGroupRequest,
    responses((status = 200))
)]
pub async fn batch_change_group(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<BatchGroupRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_HOST_UPDATE)?;
    if req.asset_ids.is_empty() {
        return Err(ApiError(AppError::Validation(
            "请至少选择一台需要移动的资产".to_owned(),
        )));
    }
    if req.asset_ids.len() > hopfort_types::MAX_BATCH_ASSET_IDS {
        return Err(ApiError(AppError::Validation(format!(
            "单次批量移动最多支持 {} 台资产",
            hopfort_types::MAX_BATCH_ASSET_IDS
        ))));
    }
    let mut tx = state.pool.begin().await?;
    let group_row: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT id, group_name FROM tb_asset_groups WHERE id = $1 FOR SHARE",
    )
    .bind(req.group_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((_, group_name)) = group_row else {
        return Err(ApiError(AppError::NotFound(
            "目标资产分组不存在或已被删除".to_owned(),
        )));
    };
    let affected = sqlx::query(
        "UPDATE tb_assets SET group_id = $1, updated_at = NOW() WHERE id = ANY($2) AND group_id <> $1",
    )
    .bind(req.group_id)
    .bind(&req.asset_ids)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    tx.commit().await?;
    if affected > 0 {
        record_change_log(
            &state.pool,
            &user,
            "ASSET_BATCH_GROUP",
            "ASSET",
            Some(req.group_id.to_string()),
            None,
            Some(serde_json::json!({
                "target_group_id": req.group_id,
                "target_group_name": group_name,
                "requested": req.asset_ids.len(),
                "updated": affected,
            })),
        )
        .await;
    }
    Ok(Json(serde_json::json!({
        "updated": affected,
        "group_name": group_name,
    })))
}

#[utoipa::path(
    put,
    path = "/api/v1/assets/batch-tags",
    request_body = BatchTagsRequest,
    responses((status = 200))
)]
pub async fn batch_update_tags(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<BatchTagsRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_HOST_UPDATE)?;
    let tags_json = serde_json::to_value(&req.tags).unwrap_or_default();
    let affected = sqlx::query(
        "UPDATE tb_assets SET tags = tags || $1::jsonb, updated_at = NOW() WHERE id = ANY($2)",
    )
    .bind(tags_json)
    .bind(&req.asset_ids)
    .execute(&state.pool)
    .await?
    .rows_affected();
    record_change_log(
        &state.pool,
        &user,
        "ASSET_BATCH_TAGS",
        "ASSET",
        None,
        None,
        Some(serde_json::json!({ "updated": affected })),
    )
    .await;
    Ok(Json(serde_json::json!({ "updated": affected })))
}


pub(super) fn default_endpoints(os_type: OsType) -> Vec<AssetEndpoint> {
    match os_type {
        OsType::Linux => vec![
            AssetEndpoint {
                protocol: ProtocolType::Ssh,
                port: DEFAULT_SSH_PORT,
                rdp_options: None,
                vnc_options: None,
                telnet_options: None,
            },
            AssetEndpoint {
                protocol: ProtocolType::Sftp,
                port: DEFAULT_SFTP_PORT,
                rdp_options: None,
                vnc_options: None,
                telnet_options: None,
            },
        ],
        OsType::Windows => vec![AssetEndpoint {
            protocol: ProtocolType::Rdp,
            port: DEFAULT_RDP_PORT,
            rdp_options: None,
            vnc_options: None,
            telnet_options: None,
        }],
    }
}

#[utoipa::path(
    put,
    path = "/api/v1/assets/reorder",
    request_body = ReorderAssetsRequest,
    responses((status = 200))
)]
pub async fn reorder_assets(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<ReorderAssetsRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_HOST_UPDATE)?;
    if req.ordered_ids.is_empty() {
        return Ok(Json(serde_json::json!({ "updated": 0 })));
    }

    let base_offset = req.offset.max(0);
    let mut tx = state.pool.begin().await?;
    let mut updated: u64 = 0;
    for (idx, asset_id) in req.ordered_ids.iter().enumerate() {
        let weight = (base_offset + (idx as i32) + 1) * 10;
        updated += sqlx::query("UPDATE tb_assets SET sort_order = $1, updated_at = NOW() WHERE id = $2")
            .bind(weight)
            .bind(asset_id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    }
    tx.commit().await?;

    record_change_log(
        &state.pool,
        &user,
        "ASSET_REORDER",
        "ASSET",
        None,
        None,
        Some(serde_json::json!({ "count": updated })),
    )
    .await;

    Ok(Json(serde_json::json!({ "updated": updated })))
}
