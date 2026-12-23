//! 分级命令管控 ACL（按优先级、用户/用户组/部门、主机/资产分组、账号名、覆盖动作精细化控制）。

use axum::Json;
use axum::extract::{Path, Query, State};
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, CMD_ACL_ACTION_INHERIT, CMD_ACL_MAX_PRIORITY, CMD_ACL_MIN_PRIORITY,
    DEFAULT_CMD_ACL_PRIORITY, PERM_POLICY_CMD_FILTER_CREATE, PERM_POLICY_CMD_FILTER_DELETE,
    PERM_POLICY_CMD_FILTER_READ, PERM_POLICY_CMD_FILTER_UPDATE,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::routes::pagination::{
    PageResponse, PageSearchQuery, build_like_pattern, normalize_page,
};
use crate::state::AppState;

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct CmdAclItem {
    pub id: Uuid,
    pub acl_name: String,
    pub priority: i32,
    pub is_enabled: bool,
    pub subject_mode: String,
    pub subject_user_ids: Vec<Uuid>,
    pub subject_group_ids: Vec<Uuid>,
    pub subject_dept_ids: Vec<Uuid>,
    pub target_mode: String,
    pub target_asset_ids: Vec<Uuid>,
    pub target_asset_group_ids: Vec<Uuid>,
    pub account_mode: String,
    pub allowed_account_names: Vec<String>,
    pub cmd_rule_group_ids: Vec<Uuid>,
    pub override_action: String,
    pub remark: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpsertCmdAclRequest {
    pub acl_name: String,
    pub priority: Option<i32>,
    pub is_enabled: Option<bool>,
    pub subject_mode: Option<String>,
    pub subject_user_ids: Option<Vec<Uuid>>,
    pub subject_group_ids: Option<Vec<Uuid>>,
    pub subject_dept_ids: Option<Vec<Uuid>>,
    pub target_mode: Option<String>,
    pub target_asset_ids: Option<Vec<Uuid>>,
    pub target_asset_group_ids: Option<Vec<Uuid>>,
    pub account_mode: Option<String>,
    pub allowed_account_names: Option<Vec<String>>,
    pub cmd_rule_group_ids: Vec<Uuid>,
    pub override_action: Option<String>,
    pub remark: Option<String>,
}

struct NormalizedCmdAclInput {
    acl_name: String,
    priority: i32,
    is_enabled: bool,
    subject_mode: &'static str,
    subject_user_ids: Vec<Uuid>,
    subject_group_ids: Vec<Uuid>,
    subject_dept_ids: Vec<Uuid>,
    target_mode: &'static str,
    target_asset_ids: Vec<Uuid>,
    target_asset_group_ids: Vec<Uuid>,
    account_mode: &'static str,
    allowed_account_names: Vec<String>,
    cmd_rule_group_ids: Vec<Uuid>,
    override_action: &'static str,
    remark: Option<String>,
}

fn validate_cmd_override_action(raw: Option<&str>) -> Result<&'static str, String> {
    match raw
        .unwrap_or(CMD_ACL_ACTION_INHERIT)
        .trim()
        .to_ascii_uppercase()
        .as_str()
    {
        CMD_ACL_ACTION_INHERIT => Ok(CMD_ACL_ACTION_INHERIT),
        "ALLOW" => Ok("ALLOW"),
        "ALERT" => Ok("ALERT"),
        "CONFIRM" => Ok("CONFIRM"),
        "REJECT" => Ok("REJECT"),
        "TERMINATE" => Ok("TERMINATE"),
        other => Err(format!("不支持的命令处置动作: {other}")),
    }
}

fn normalize_cmd_acl_request(
    req: UpsertCmdAclRequest,
    require_scoped_non_empty: bool,
) -> Result<NormalizedCmdAclInput, ApiError> {
    let acl_name = req.acl_name.trim().to_owned();
    if acl_name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "请输入分级管控策略名称".to_owned(),
        )));
    }
    if req.cmd_rule_group_ids.is_empty() {
        return Err(ApiError(AppError::Validation(
            "请至少关联 1 个命令库（命令组）".to_owned(),
        )));
    }
    let priority = req
        .priority
        .unwrap_or(DEFAULT_CMD_ACL_PRIORITY)
        .clamp(CMD_ACL_MIN_PRIORITY, CMD_ACL_MAX_PRIORITY);
    let is_enabled = req.is_enabled.unwrap_or(true);
    let subject_mode = match req.subject_mode.as_deref().map(str::trim) {
        None | Some("") | Some("ALL") => "ALL",
        Some("SCOPED") => "SCOPED",
        Some(other) => {
            return Err(ApiError(AppError::Validation(format!(
                "无效的用户范围模式: {other}（仅支持 ALL 或 SCOPED）"
            ))));
        }
    };
    let subject_user_ids = req.subject_user_ids.unwrap_or_default();
    let subject_group_ids = req.subject_group_ids.unwrap_or_default();
    let subject_dept_ids = req.subject_dept_ids.unwrap_or_default();
    if require_scoped_non_empty
        && subject_mode == "SCOPED"
        && subject_user_ids.is_empty()
        && subject_group_ids.is_empty()
        && subject_dept_ids.is_empty()
    {
        return Err(ApiError(AppError::Validation(
            "按指定用户控制时，请至少选择 1 个用户、用户组或部门".to_owned(),
        )));
    }
    let target_mode = match req.target_mode.as_deref().map(str::trim) {
        None | Some("") | Some("ALL") => "ALL",
        Some("SCOPED") => "SCOPED",
        Some(other) => {
            return Err(ApiError(AppError::Validation(format!(
                "无效的资产范围模式: {other}（仅支持 ALL 或 SCOPED）"
            ))));
        }
    };
    let target_asset_ids = req.target_asset_ids.unwrap_or_default();
    let target_asset_group_ids = req.target_asset_group_ids.unwrap_or_default();
    if require_scoped_non_empty
        && target_mode == "SCOPED"
        && target_asset_ids.is_empty()
        && target_asset_group_ids.is_empty()
    {
        return Err(ApiError(AppError::Validation(
            "按指定主机控制时，请至少选择 1 台主机资产或资产分组".to_owned(),
        )));
    }
    let account_mode = match req.account_mode.as_deref().map(str::trim) {
        None | Some("") | Some("ALL") => "ALL",
        Some("SPECIFIC") => "SPECIFIC",
        Some(other) => {
            return Err(ApiError(AppError::Validation(format!(
                "无效的账号范围模式: {other}（仅支持 ALL 或 SPECIFIC）"
            ))));
        }
    };
    let allowed_account_names: Vec<String> = req
        .allowed_account_names
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .collect();
    if require_scoped_non_empty && account_mode == "SPECIFIC" && allowed_account_names.is_empty() {
        return Err(ApiError(AppError::Validation(
            "按指定账号控制时，请至少填写 1 个账号名".to_owned(),
        )));
    }
    let override_action = validate_cmd_override_action(req.override_action.as_deref())
        .map_err(|e| ApiError(AppError::Validation(e)))?;
    let remark = req
        .remark
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    Ok(NormalizedCmdAclInput {
        acl_name,
        priority,
        is_enabled,
        subject_mode,
        subject_user_ids,
        subject_group_ids,
        subject_dept_ids,
        target_mode,
        target_asset_ids,
        target_asset_group_ids,
        account_mode,
        allowed_account_names,
        cmd_rule_group_ids: req.cmd_rule_group_ids,
        override_action,
        remark,
    })
}

pub async fn list_cmd_acls_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PageSearchQuery>,
) -> ApiResult<Json<PageResponse<CmdAclItem>>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_READ)?;
    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let like = build_like_pattern(q.q.as_deref());

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM tb_pol_cmd_acls
        WHERE ($1::TEXT IS NULL
               OR acl_name ILIKE $1 ESCAPE '\'
               OR COALESCE(remark, '') ILIKE $1 ESCAPE '\')
        "#,
    )
    .bind(&like)
    .fetch_one(&state.pool)
    .await?;

    let items: Vec<CmdAclItem> = sqlx::query_as(
        r#"
        SELECT id, acl_name, priority, is_enabled,
               subject_mode, subject_user_ids, subject_group_ids, subject_dept_ids,
               target_mode, target_asset_ids, target_asset_group_ids,
               account_mode, allowed_account_names, cmd_rule_group_ids, override_action,
               remark, created_at, updated_at
        FROM tb_pol_cmd_acls
        WHERE ($1::TEXT IS NULL
               OR acl_name ILIKE $1 ESCAPE '\'
               OR COALESCE(remark, '') ILIKE $1 ESCAPE '\')
        ORDER BY priority ASC, created_at ASC
        LIMIT $2 OFFSET $3
        "#,
    )
    .bind(&like)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(PageResponse {
        items,
        total,
        page,
        page_size,
    }))
}

pub async fn list_cmd_acls(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<CmdAclItem>>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_READ)?;
    let rows: Vec<CmdAclItem> = sqlx::query_as(
        r#"
        SELECT id, acl_name, priority, is_enabled,
               subject_mode, subject_user_ids, subject_group_ids, subject_dept_ids,
               target_mode, target_asset_ids, target_asset_group_ids,
               account_mode, allowed_account_names, cmd_rule_group_ids, override_action,
               remark, created_at, updated_at
        FROM tb_pol_cmd_acls
        ORDER BY priority ASC, created_at ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(rows))
}

pub async fn create_cmd_acl(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<UpsertCmdAclRequest>,
) -> ApiResult<Json<CmdAclItem>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_CREATE)?;
    let input = normalize_cmd_acl_request(req, true)?;

    let id = Uuid::now_v7();
    let now = Utc::now();

    sqlx::query(
        r#"
        INSERT INTO tb_pol_cmd_acls (
            id, acl_name, priority, is_enabled,
            subject_mode, subject_user_ids, subject_group_ids, subject_dept_ids,
            target_mode, target_asset_ids, target_asset_group_ids,
            account_mode, allowed_account_names, cmd_rule_group_ids, override_action,
            remark, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)
        "#,
    )
    .bind(id)
    .bind(&input.acl_name)
    .bind(input.priority)
    .bind(input.is_enabled)
    .bind(input.subject_mode)
    .bind(&input.subject_user_ids)
    .bind(&input.subject_group_ids)
    .bind(&input.subject_dept_ids)
    .bind(input.target_mode)
    .bind(&input.target_asset_ids)
    .bind(&input.target_asset_group_ids)
    .bind(input.account_mode)
    .bind(&input.allowed_account_names)
    .bind(&input.cmd_rule_group_ids)
    .bind(input.override_action)
    .bind(input.remark.as_deref())
    .bind(now)
    .execute(&state.pool)
    .await?;

    let item = CmdAclItem {
        id,
        acl_name: input.acl_name,
        priority: input.priority,
        is_enabled: input.is_enabled,
        subject_mode: input.subject_mode.to_owned(),
        subject_user_ids: input.subject_user_ids,
        subject_group_ids: input.subject_group_ids,
        subject_dept_ids: input.subject_dept_ids,
        target_mode: input.target_mode.to_owned(),
        target_asset_ids: input.target_asset_ids,
        target_asset_group_ids: input.target_asset_group_ids,
        account_mode: input.account_mode.to_owned(),
        allowed_account_names: input.allowed_account_names,
        cmd_rule_group_ids: input.cmd_rule_group_ids,
        override_action: input.override_action.to_owned(),
        remark: input.remark,
        created_at: now,
        updated_at: now,
    };

    record_change_log(
        &state.pool,
        &user,
        "CMD_ACL_CREATE",
        "CMD_ACL",
        Some(id.to_string()),
        None,
        serde_json::to_value(&item).ok(),
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(item))
}

pub async fn update_cmd_acl(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpsertCmdAclRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_UPDATE)?;
    let input = normalize_cmd_acl_request(req, false)?;

    let affected = sqlx::query(
        r#"
        UPDATE tb_pol_cmd_acls
        SET acl_name = $1, priority = $2, is_enabled = $3,
            subject_mode = $4, subject_user_ids = $5, subject_group_ids = $6, subject_dept_ids = $7,
            target_mode = $8, target_asset_ids = $9, target_asset_group_ids = $10,
            account_mode = $11, allowed_account_names = $12, cmd_rule_group_ids = $13,
            override_action = $14, remark = $15, updated_at = NOW()
        WHERE id = $16
        "#,
    )
    .bind(&input.acl_name)
    .bind(input.priority)
    .bind(input.is_enabled)
    .bind(input.subject_mode)
    .bind(&input.subject_user_ids)
    .bind(&input.subject_group_ids)
    .bind(&input.subject_dept_ids)
    .bind(input.target_mode)
    .bind(&input.target_asset_ids)
    .bind(&input.target_asset_group_ids)
    .bind(input.account_mode)
    .bind(&input.allowed_account_names)
    .bind(&input.cmd_rule_group_ids)
    .bind(input.override_action)
    .bind(input.remark.as_deref())
    .bind(id)
    .execute(&state.pool)
    .await?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("分级管控策略不存在".to_owned())));
    }

    record_change_log(
        &state.pool,
        &user,
        "CMD_ACL_UPDATE",
        "CMD_ACL",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({
            "acl_name": input.acl_name,
            "priority": input.priority,
            "override_action": input.override_action,
            "is_enabled": input.is_enabled,
        })),
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn delete_cmd_acl(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_DELETE)?;
    let affected = sqlx::query("DELETE FROM tb_pol_cmd_acls WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("分级管控策略不存在".to_owned())));
    }
    record_change_log(
        &state.pool,
        &user,
        "CMD_ACL_DELETE",
        "CMD_ACL",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(serde_json::json!({ "ok": true })))
}

