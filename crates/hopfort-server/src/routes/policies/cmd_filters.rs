//! 命令过滤规则组、命令规则条目 CRUD 与实时演练沙箱。

use axum::Json;
use axum::extract::{Path, State};
use gateway_ssh::{CmdFilterEngine, CmdRuleSpec};
use hopfort_types::{
    AppError, CMD_ACL_FALLBACK_PRIORITY, CmdAction, CmdGroupScopeMode, DEFAULT_CMD_ACL_PRIORITY,
    DEFAULT_CMD_BLOCK_HINT, MatchMode, PERM_POLICY_ACCESS_READ, PERM_POLICY_CMD_FILTER_CREATE,
    PERM_POLICY_CMD_FILTER_DELETE, PERM_POLICY_CMD_FILTER_READ, PERM_POLICY_CMD_FILTER_UPDATE,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::policy_eval::evaluate_session_access;
use crate::routes::sessions::load_cmd_filter_for_context;
use crate::state::AppState;

#[derive(Debug, Serialize, ToSchema)]
pub struct CmdRuleGroupItem {
    pub id: Uuid,
    pub rule_group_name: String,
    pub description: Option<String>,
    pub scope_mode: String,
    pub is_enabled: bool,
    pub rule_count: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateCmdRuleGroupRequest {
    pub rule_group_name: String,
    pub description: Option<String>,
    pub scope_mode: Option<CmdGroupScopeMode>,
    pub is_enabled: Option<bool>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateCmdRuleGroupRequest {
    pub rule_group_name: Option<String>,
    pub description: Option<String>,
    pub scope_mode: Option<CmdGroupScopeMode>,
    pub is_enabled: Option<bool>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CmdRuleItem {
    pub id: Uuid,
    pub group_id: Uuid,
    pub match_mode: String,
    pub pattern: String,
    pub cmd_action: String,
    pub hint_message: String,
    pub ignore_case: bool,
    pub remark: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateCmdRuleRequest {
    pub match_mode: MatchMode,
    /// 支持单条或多行批量录入（按换行符拆分）
    pub pattern: String,
    pub cmd_action: CmdAction,
    pub hint_message: Option<String>,
    pub ignore_case: Option<bool>,
    pub remark: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateCmdRuleRequest {
    pub cmd_action: Option<CmdAction>,
    pub ignore_case: Option<bool>,
    pub hint_message: Option<String>,
    pub remark: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DryRunCmdRequest {
    pub command: String,
    /// 可选：指定仅测试某个规则组；留空则按当前所有已启用的全局红线规则组演练
    pub group_id: Option<Uuid>,
    /// 可选情境演练参数：指定用户 + 主机 + 账号，按真实优先级分级管控引擎模拟裁决
    pub user_id: Option<Uuid>,
    pub asset_id: Option<Uuid>,
    pub account_name: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DryRunCmdResponse {
    pub action: CmdAction,
    pub matched_rule_id: Option<Uuid>,
    pub matched_pattern: Option<String>,
    pub matched_segment: Option<String>,
    pub hint_message: Option<String>,
    pub matched_acl_name: Option<String>,
    pub matched_priority: Option<i32>,
    pub evaluated_rule_count: usize,
}

#[utoipa::path(get, path = "/api/v1/policies/cmd-groups", responses((status = 200, body = [CmdRuleGroupItem])))]
pub async fn list_cmd_groups(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<CmdRuleGroupItem>>> {
    user.require_any_perm(&[PERM_POLICY_CMD_FILTER_READ, PERM_POLICY_ACCESS_READ])?;
    let rows: Vec<(Uuid, String, Option<String>, String, bool, i64)> = sqlx::query_as(
        r#"
        SELECT g.id, g.rule_group_name, g.description, g.scope_mode, g.is_enabled,
               (SELECT COUNT(*) FROM tb_pol_cmd_rules r WHERE r.group_id = g.id) AS rule_count
        FROM tb_pol_cmd_rule_groups g
        ORDER BY (CASE WHEN g.scope_mode = 'GLOBAL' THEN 0 ELSE 1 END), g.rule_group_name ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| CmdRuleGroupItem {
                id: r.0,
                rule_group_name: r.1,
                description: r.2,
                scope_mode: r.3,
                is_enabled: r.4,
                rule_count: r.5,
            })
            .collect(),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/policies/cmd-groups",
    request_body = CreateCmdRuleGroupRequest,
    responses((status = 200, body = CmdRuleGroupItem))
)]
pub async fn create_cmd_group(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateCmdRuleGroupRequest>,
) -> ApiResult<Json<CmdRuleGroupItem>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_CREATE)?;
    let name = req.rule_group_name.trim();
    if name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "规则组名称不能为空".to_owned(),
        )));
    }
    let scope_mode = match req.scope_mode.unwrap_or(CmdGroupScopeMode::Policy) {
        CmdGroupScopeMode::Global => "GLOBAL",
        CmdGroupScopeMode::Policy => "POLICY",
    };
    let is_enabled = req.is_enabled.unwrap_or(true);
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO tb_pol_cmd_rule_groups (id, rule_group_name, description, scope_mode, is_enabled) VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(id)
    .bind(name)
    .bind(req.description.as_deref())
    .bind(scope_mode)
    .bind(is_enabled)
    .execute(&state.pool)
    .await?;

    let item = CmdRuleGroupItem {
        id,
        rule_group_name: name.to_owned(),
        description: req.description,
        scope_mode: scope_mode.to_owned(),
        is_enabled,
        rule_count: 0,
    };
    record_change_log(
        &state.pool,
        &user,
        "CMD_GROUP_CREATE",
        "CMD_RULE_GROUP",
        Some(id.to_string()),
        None,
        serde_json::to_value(&item).ok(),
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(item))
}

pub async fn update_cmd_group(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateCmdRuleGroupRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_UPDATE)?;
    let existing: Option<(String, Option<String>, String, bool)> = sqlx::query_as(
        "SELECT rule_group_name, description, scope_mode, is_enabled FROM tb_pol_cmd_rule_groups WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((cur_name, cur_desc, cur_scope, cur_enabled)) = existing else {
        return Err(ApiError(AppError::NotFound("命令规则组不存在".to_owned())));
    };

    let next_name = req
        .rule_group_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&cur_name);
    let next_desc = req.description.or(cur_desc);
    let next_scope = match req.scope_mode {
        Some(CmdGroupScopeMode::Global) => "GLOBAL",
        Some(CmdGroupScopeMode::Policy) => "POLICY",
        None => cur_scope.as_str(),
    };
    let next_enabled = req.is_enabled.unwrap_or(cur_enabled);

    sqlx::query(
        "UPDATE tb_pol_cmd_rule_groups SET rule_group_name = $1, description = $2, scope_mode = $3, is_enabled = $4 WHERE id = $5",
    )
    .bind(next_name)
    .bind(next_desc.as_deref())
    .bind(next_scope)
    .bind(next_enabled)
    .bind(id)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "CMD_GROUP_UPDATE",
        "CMD_RULE_GROUP",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({
            "rule_group_name": next_name,
            "scope_mode": next_scope,
            "is_enabled": next_enabled,
        })),
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/policies/cmd-groups/{id}", responses((status = 200)))]
pub async fn delete_cmd_group(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_DELETE)?;
    let mut tx = state.pool.begin().await?;
    let (pol_refs,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_pol_access_policies WHERE $1 = ANY(cmd_rule_group_ids)",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let (acl_refs,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_pol_cmd_acls WHERE $1 = ANY(cmd_rule_group_ids)",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if pol_refs > 0 || acl_refs > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该命令规则组仍被 {pol_refs} 条访问授权策略和 {acl_refs} 条分级命令策略引用，请先解除关联后再删除"
        ))));
    }
    let affected = sqlx::query("DELETE FROM tb_pol_cmd_rule_groups WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("命令规则组不存在".to_owned())));
    }
    sqlx::query("DELETE FROM tb_pol_cmd_rules WHERE group_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    record_change_log(
        &state.pool,
        &user,
        "CMD_GROUP_DELETE",
        "CMD_RULE_GROUP",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    state.bump_cmd_filter_version();
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(get, path = "/api/v1/policies/cmd-groups/{id}/rules", responses((status = 200, body = [CmdRuleItem])))]
pub async fn list_cmd_rules(
    State(state): State<AppState>,
    user: AuthUser,
    Path(group_id): Path<Uuid>,
) -> ApiResult<Json<Vec<CmdRuleItem>>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_READ)?;
    type CmdRuleRow = (Uuid, Uuid, String, String, String, String, bool, Option<String>);
    let rows: Vec<CmdRuleRow> =
        sqlx::query_as(
            "SELECT id, group_id, match_mode, pattern, cmd_action, hint_message, ignore_case, remark FROM tb_pol_cmd_rules WHERE group_id = $1 ORDER BY id ASC",
        )
        .bind(group_id)
        .fetch_all(&state.pool)
        .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| CmdRuleItem {
                id: r.0,
                group_id: r.1,
                match_mode: r.2,
                pattern: r.3,
                cmd_action: r.4,
                hint_message: r.5,
                ignore_case: r.6,
                remark: r.7,
            })
            .collect(),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/policies/cmd-groups/{id}/rules",
    request_body = CreateCmdRuleRequest,
    responses((status = 200, body = [CmdRuleItem]))
)]
pub async fn create_cmd_rule(
    State(state): State<AppState>,
    user: AuthUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<CreateCmdRuleRequest>,
) -> ApiResult<Json<Vec<CmdRuleItem>>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_CREATE)?;
    let group_exists: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM tb_pol_cmd_rule_groups WHERE id = $1")
            .bind(group_id)
            .fetch_optional(&state.pool)
            .await?;
    if group_exists.is_none() {
        return Err(ApiError(AppError::NotFound(
            "目标命令规则组不存在或已被删除".to_owned(),
        )));
    }
    let lines: Vec<String> = req
        .pattern
        .replace("\r\n", "\n")
        .split('\n')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .collect();
    if lines.is_empty() {
        return Err(ApiError(AppError::Validation(
            "匹配表达式不能为空".to_owned(),
        )));
    }
    let mode_str = match req.match_mode {
        MatchMode::Regex => "REGEX",
        MatchMode::Prefix => "PREFIX",
        MatchMode::Exact => "EXACT",
    };
    let action_str = cmd_action_to_str(req.cmd_action);
    let ignore_case = req.ignore_case.unwrap_or(true);
    let hint_message = req
        .hint_message
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_CMD_BLOCK_HINT.to_owned());
    let remark = req
        .remark
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());

    // 入库前先用真实引擎预编译校验正则合法性，避免非法正则导致运行时失败
    let specs: Vec<CmdRuleSpec> = lines
        .iter()
        .map(|pat| CmdRuleSpec {
            id: Uuid::now_v7(),
            match_mode: req.match_mode,
            pattern: pat.clone(),
            cmd_action: req.cmd_action,
            hint_message: hint_message.clone(),
            ignore_case,
            priority: DEFAULT_CMD_ACL_PRIORITY,
            acl_name: None,
        })
        .collect();
    CmdFilterEngine::compile(&specs)
        .map_err(|e| ApiError(AppError::Validation(format!("正则语法错误: {e}"))))?;

    let mut tx = state.pool.begin().await?;
    let mut created = Vec::with_capacity(specs.len());
    for spec in specs {
        sqlx::query(
            "INSERT INTO tb_pol_cmd_rules (id, group_id, match_mode, pattern, cmd_action, hint_message, ignore_case, remark) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(spec.id)
        .bind(group_id)
        .bind(mode_str)
        .bind(&spec.pattern)
        .bind(action_str)
        .bind(&hint_message)
        .bind(ignore_case)
        .bind(remark.as_deref())
        .execute(&mut *tx)
        .await?;

        created.push(CmdRuleItem {
            id: spec.id,
            group_id,
            match_mode: mode_str.to_owned(),
            pattern: spec.pattern,
            cmd_action: action_str.to_owned(),
            hint_message: hint_message.clone(),
            ignore_case,
            remark: remark.clone(),
        });
    }
    tx.commit().await?;
    state.bump_cmd_filter_version();
    record_change_log(
        &state.pool,
        &user,
        "CMD_RULE_CREATE",
        "CMD_RULE",
        Some(group_id.to_string()),
        None,
        Some(serde_json::json!({ "count": created.len() })),
    )
    .await;

    Ok(Json(created))
}

pub async fn update_cmd_rule(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateCmdRuleRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_UPDATE)?;
    let existing: Option<(String, bool, String, Option<String>)> = sqlx::query_as(
        "SELECT cmd_action, ignore_case, hint_message, remark FROM tb_pol_cmd_rules WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((cur_action, cur_ic, cur_hint, cur_remark)) = existing else {
        return Err(ApiError(AppError::NotFound(
            "命令过滤规则不存在".to_owned(),
        )));
    };

    let next_action = req
        .cmd_action
        .map(cmd_action_to_str)
        .unwrap_or(cur_action.as_str());
    let next_ic = req.ignore_case.unwrap_or(cur_ic);
    let next_hint = req
        .hint_message
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(cur_hint);
    let next_remark = req.remark.or(cur_remark);

    sqlx::query(
        "UPDATE tb_pol_cmd_rules SET cmd_action = $1, ignore_case = $2, hint_message = $3, remark = $4 WHERE id = $5",
    )
    .bind(next_action)
    .bind(next_ic)
    .bind(&next_hint)
    .bind(next_remark.as_deref())
    .bind(id)
    .execute(&state.pool)
    .await?;
    state.bump_cmd_filter_version();
    record_change_log(
        &state.pool,
        &user,
        "CMD_RULE_UPDATE",
        "CMD_RULE",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "cmd_action": next_action })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/policies/cmd-rules/{id}", responses((status = 200)))]
pub async fn delete_cmd_rule(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_DELETE)?;
    let affected = sqlx::query("DELETE FROM tb_pol_cmd_rules WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound(
            "命令过滤规则不存在".to_owned(),
        )));
    }
    state.bump_cmd_filter_version();
    record_change_log(
        &state.pool,
        &user,
        "CMD_RULE_DELETE",
        "CMD_RULE",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// 实时命令演练沙箱：支持单规则组测试、全局红线测试，以及「用户 + 主机 + 账号」真实情境分级裁决。
pub async fn dry_run_cmd_rules(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<DryRunCmdRequest>,
) -> ApiResult<Json<DryRunCmdResponse>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_READ)?;

    let (engine, count) = if let (Some(uid), Some(aid)) = (req.user_id, req.asset_id) {
        let acc = req.account_name.as_deref().unwrap_or("*").trim();
        let policy_group_ids = match evaluate_session_access(&state.pool, uid, aid, acc).await {
            Ok(Some(grant)) => grant.cmd_rule_group_ids,
            _ => Vec::new(),
        };
        load_cmd_filter_for_context(&state, uid, aid, acc, &policy_group_ids).await?
    } else {
        let rows: Vec<(Uuid, String, String, String, String, bool)> = if let Some(gid) = req.group_id
        {
            sqlx::query_as(
                "SELECT id, match_mode, pattern, cmd_action, hint_message, ignore_case FROM tb_pol_cmd_rules WHERE group_id = $1",
            )
            .bind(gid)
            .fetch_all(&state.pool)
            .await?
        } else {
            sqlx::query_as(
                r#"
                SELECT r.id, r.match_mode, r.pattern, r.cmd_action, r.hint_message, r.ignore_case
                FROM tb_pol_cmd_rules r
                JOIN tb_pol_cmd_rule_groups g ON g.id = r.group_id
                WHERE g.is_enabled = TRUE AND g.scope_mode = 'GLOBAL'
                "#,
            )
            .fetch_all(&state.pool)
            .await?
        };

        let specs: Vec<CmdRuleSpec> = rows
            .into_iter()
            .map(|(id, mode, pattern, action, hint, ignore_case)| CmdRuleSpec {
                id,
                match_mode: match mode.as_str() {
                    "PREFIX" => MatchMode::Prefix,
                    "EXACT" => MatchMode::Exact,
                    _ => MatchMode::Regex,
                },
                pattern,
                cmd_action: parse_cmd_action(&action),
                hint_message: hint,
                ignore_case,
                priority: CMD_ACL_FALLBACK_PRIORITY,
                acl_name: None,
            })
            .collect();
        let c = specs.len();
        let eng = CmdFilterEngine::compile(&specs)
            .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;
        (eng, c)
    };

    let verdict = if req.command.contains('\n') {
        let lines = gateway_ssh::extract_pasted_lines(&req.command);
        engine.evaluate_batch(&lines)
    } else {
        engine.evaluate(&req.command)
    };

    Ok(Json(DryRunCmdResponse {
        action: verdict.action,
        matched_rule_id: verdict.matched_rule_id,
        matched_pattern: verdict.matched_pattern,
        matched_segment: verdict.matched_segment,
        hint_message: verdict.hint_message,
        matched_acl_name: verdict.matched_acl_name,
        matched_priority: verdict.matched_priority,
        evaluated_rule_count: count,
    }))
}

fn cmd_action_to_str(action: CmdAction) -> &'static str {
    match action {
        CmdAction::Allow => "ALLOW",
        CmdAction::Alert => "ALERT",
        CmdAction::Confirm => "CONFIRM",
        CmdAction::Reject => "REJECT",
        CmdAction::Terminate => "TERMINATE",
    }
}

fn parse_cmd_action(raw: &str) -> CmdAction {
    match raw {
        "ALLOW" => CmdAction::Allow,
        "ALERT" => CmdAction::Alert,
        "CONFIRM" => CmdAction::Confirm,
        "TERMINATE" => CmdAction::Terminate,
        _ => CmdAction::Reject,
    }
}

