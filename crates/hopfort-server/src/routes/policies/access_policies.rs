//! 五元组访问授权策略 CRUD。

use axum::Json;
use axum::extract::{Path, Query, State};
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, EffectiveCapabilities, PERM_POLICY_ACCESS_CREATE, PERM_POLICY_ACCESS_DELETE,
    PERM_POLICY_ACCESS_READ, PERM_POLICY_ACCESS_UPDATE,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::routes::pagination::{
    PageResponse, build_like_pattern, normalize_page,
};
use crate::state::AppState;

#[derive(Debug, Serialize, ToSchema)]
pub struct AccessPolicyItem {
    pub id: Uuid,
    pub policy_name: String,
    pub subject_user_ids: Vec<Uuid>,
    pub subject_group_ids: Vec<Uuid>,
    pub subject_dept_ids: Vec<Uuid>,
    pub target_asset_ids: Vec<Uuid>,
    pub target_asset_group_ids: Vec<Uuid>,
    pub allowed_account_names: Vec<String>,
    pub capabilities: EffectiveCapabilities,
    pub cmd_rule_group_ids: Vec<Uuid>,
    pub valid_from: DateTime<Utc>,
    pub valid_until: Option<DateTime<Utc>>,
    pub is_enabled: bool,
    pub created_by: Uuid,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpsertAccessPolicyRequest {
    pub policy_name: String,
    pub subject_user_ids: Vec<Uuid>,
    pub subject_group_ids: Vec<Uuid>,
    pub subject_dept_ids: Vec<Uuid>,
    pub target_asset_ids: Vec<Uuid>,
    pub target_asset_group_ids: Vec<Uuid>,
    pub allowed_account_names: Vec<String>,
    pub capabilities: EffectiveCapabilities,
    pub cmd_rule_group_ids: Vec<Uuid>,
    pub valid_from: Option<DateTime<Utc>>,
    pub valid_until: Option<DateTime<Utc>>,
    pub is_enabled: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
pub struct AccessPoliciesPageQuery {
    pub q: Option<String>,
    pub enabled: Option<String>,
    pub user_id: Option<Uuid>,
    pub asset_id: Option<Uuid>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

pub async fn list_access_policies_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<AccessPoliciesPageQuery>,
) -> ApiResult<Json<PageResponse<AccessPolicyItem>>> {
    user.require_perm(PERM_POLICY_ACCESS_READ)?;
    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let like = build_like_pattern(q.q.as_deref());
    let enabled_filter: Option<bool> = match q.enabled.as_deref().map(str::trim) {
        Some("ENABLED" | "true") => Some(true),
        Some("DISABLED" | "false") => Some(false),
        _ => None,
    };

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM tb_pol_access_policies
        WHERE ($1::BOOLEAN IS NULL OR is_enabled = $1)
          AND ($2::TEXT IS NULL OR policy_name ILIKE $2 ESCAPE '\')
          AND ($3::UUID IS NULL OR $3 = ANY(subject_user_ids))
          AND ($4::UUID IS NULL OR $4 = ANY(target_asset_ids))
        "#,
    )
    .bind(enabled_filter)
    .bind(&like)
    .bind(q.user_id)
    .bind(q.asset_id)
    .fetch_one(&state.pool)
    .await?;

    type RawPol = (
        Uuid,
        String,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<String>,
        serde_json::Value,
        Vec<Uuid>,
        DateTime<Utc>,
        Option<DateTime<Utc>>,
        bool,
        Uuid,
        DateTime<Utc>,
    );

    let rows: Vec<RawPol> = sqlx::query_as(
        r#"
        SELECT id, policy_name, subject_user_ids, subject_group_ids, subject_dept_ids,
               target_asset_ids, target_asset_group_ids, allowed_account_names,
               capabilities, cmd_rule_group_ids, valid_from, valid_until, is_enabled,
               created_by, created_at
        FROM tb_pol_access_policies
        WHERE ($1::BOOLEAN IS NULL OR is_enabled = $1)
          AND ($2::TEXT IS NULL OR policy_name ILIKE $2 ESCAPE '\')
          AND ($3::UUID IS NULL OR $3 = ANY(subject_user_ids))
          AND ($4::UUID IS NULL OR $4 = ANY(target_asset_ids))
        ORDER BY created_at DESC
        LIMIT $5 OFFSET $6
        "#,
    )
    .bind(enabled_filter)
    .bind(&like)
    .bind(q.user_id)
    .bind(q.asset_id)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    let items = rows
        .into_iter()
        .map(|r| AccessPolicyItem {
            id: r.0,
            policy_name: r.1,
            subject_user_ids: r.2,
            subject_group_ids: r.3,
            subject_dept_ids: r.4,
            target_asset_ids: r.5,
            target_asset_group_ids: r.6,
            allowed_account_names: r.7,
            capabilities: serde_json::from_value(r.8).unwrap_or_default(),
            cmd_rule_group_ids: r.9,
            valid_from: r.10,
            valid_until: r.11,
            is_enabled: r.12,
            created_by: r.13,
            created_at: r.14,
        })
        .collect();

    Ok(Json(PageResponse {
        items,
        total,
        page,
        page_size,
    }))
}

#[utoipa::path(get, path = "/api/v1/policies/access", responses((status = 200, body = [AccessPolicyItem])))]
pub async fn list_access_policies(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<AccessPolicyItem>>> {
    user.require_perm(PERM_POLICY_ACCESS_READ)?;
    type RawPol = (
        Uuid,
        String,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<String>,
        serde_json::Value,
        Vec<Uuid>,
        DateTime<Utc>,
        Option<DateTime<Utc>>,
        bool,
        Uuid,
        DateTime<Utc>,
    );

    let rows: Vec<RawPol> = sqlx::query_as(
        r#"
        SELECT id, policy_name, subject_user_ids, subject_group_ids, subject_dept_ids,
               target_asset_ids, target_asset_group_ids, allowed_account_names,
               capabilities, cmd_rule_group_ids, valid_from, valid_until, is_enabled,
               created_by, created_at
        FROM tb_pol_access_policies
        ORDER BY created_at DESC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| AccessPolicyItem {
                id: r.0,
                policy_name: r.1,
                subject_user_ids: r.2,
                subject_group_ids: r.3,
                subject_dept_ids: r.4,
                target_asset_ids: r.5,
                target_asset_group_ids: r.6,
                allowed_account_names: r.7,
                capabilities: serde_json::from_value(r.8).unwrap_or_default(),
                cmd_rule_group_ids: r.9,
                valid_from: r.10,
                valid_until: r.11,
                is_enabled: r.12,
                created_by: r.13,
                created_at: r.14,
            })
            .collect(),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/policies/access",
    request_body = UpsertAccessPolicyRequest,
    responses((status = 200, body = AccessPolicyItem))
)]
pub async fn create_access_policy(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<UpsertAccessPolicyRequest>,
) -> ApiResult<Json<AccessPolicyItem>> {
    user.require_perm(PERM_POLICY_ACCESS_CREATE)?;
    let policy_name = req.policy_name.trim();
    if policy_name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "策略名称不能为空".to_owned(),
        )));
    }
    let id = Uuid::now_v7();
    let now = Utc::now();
    let valid_from = req.valid_from.unwrap_or(now);
    let is_enabled = req.is_enabled.unwrap_or(true);

    sqlx::query(
        r#"
        INSERT INTO tb_pol_access_policies (
            id, policy_name, subject_user_ids, subject_group_ids, subject_dept_ids,
            target_asset_ids, target_asset_group_ids, allowed_account_names,
            capabilities, cmd_rule_group_ids, valid_from, valid_until, is_enabled, created_by, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
        "#,
    )
    .bind(id)
    .bind(policy_name)
    .bind(&req.subject_user_ids)
    .bind(&req.subject_group_ids)
    .bind(&req.subject_dept_ids)
    .bind(&req.target_asset_ids)
    .bind(&req.target_asset_group_ids)
    .bind(&req.allowed_account_names)
    .bind(serde_json::to_value(&req.capabilities).unwrap_or_default())
    .bind(&req.cmd_rule_group_ids)
    .bind(valid_from)
    .bind(req.valid_until)
    .bind(is_enabled)
    .bind(user.user_id)
    .bind(now)
    .execute(&state.pool)
    .await?;

    let item = AccessPolicyItem {
        id,
        policy_name: policy_name.to_owned(),
        subject_user_ids: req.subject_user_ids,
        subject_group_ids: req.subject_group_ids,
        subject_dept_ids: req.subject_dept_ids,
        target_asset_ids: req.target_asset_ids,
        target_asset_group_ids: req.target_asset_group_ids,
        allowed_account_names: req.allowed_account_names,
        capabilities: req.capabilities,
        cmd_rule_group_ids: req.cmd_rule_group_ids,
        valid_from,
        valid_until: req.valid_until,
        is_enabled,
        created_by: user.user_id,
        created_at: now,
    };
    record_change_log(
        &state.pool,
        &user,
        "POLICY_CREATE",
        "ACCESS_POLICY",
        Some(id.to_string()),
        None,
        serde_json::to_value(&item).ok(),
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(item))
}

#[utoipa::path(
    put,
    path = "/api/v1/policies/access/{id}",
    request_body = UpsertAccessPolicyRequest,
    responses((status = 200))
)]
pub async fn update_access_policy(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpsertAccessPolicyRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_ACCESS_UPDATE)?;
    let affected = sqlx::query(
        r#"
        UPDATE tb_pol_access_policies
        SET policy_name = $1, subject_user_ids = $2, subject_group_ids = $3, subject_dept_ids = $4,
            target_asset_ids = $5, target_asset_group_ids = $6, allowed_account_names = $7,
            capabilities = $8, cmd_rule_group_ids = $9, valid_from = COALESCE($10, valid_from),
            valid_until = $11, is_enabled = COALESCE($12, is_enabled)
        WHERE id = $13
        "#,
    )
    .bind(req.policy_name.trim())
    .bind(&req.subject_user_ids)
    .bind(&req.subject_group_ids)
    .bind(&req.subject_dept_ids)
    .bind(&req.target_asset_ids)
    .bind(&req.target_asset_group_ids)
    .bind(&req.allowed_account_names)
    .bind(serde_json::to_value(&req.capabilities).unwrap_or_default())
    .bind(&req.cmd_rule_group_ids)
    .bind(req.valid_from)
    .bind(req.valid_until)
    .bind(req.is_enabled)
    .bind(id)
    .execute(&state.pool)
    .await?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("授权策略不存在".to_owned())));
    }
    record_change_log(
        &state.pool,
        &user,
        "POLICY_UPDATE",
        "ACCESS_POLICY",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "policy_name": req.policy_name })),
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/policies/access/{id}", responses((status = 200)))]
pub async fn delete_access_policy(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_ACCESS_DELETE)?;
    let affected = sqlx::query("DELETE FROM tb_pol_access_policies WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("授权策略不存在".to_owned())));
    }
    record_change_log(
        &state.pool,
        &user,
        "POLICY_DELETE",
        "ACCESS_POLICY",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(serde_json::json!({ "ok": true })))
}

