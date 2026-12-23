//! 全局外层网关 IP 黑白名单路由（支持单 IP、CIDR、IP 区间、通配符段、批量粘贴、临时封禁 TTL、防自锁与模拟检测）。

use std::collections::HashSet;
use std::net::{IpAddr, SocketAddr};
use std::str::FromStr;

use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Duration, Utc};
use ipnetwork::IpNetwork;
use hopfort_types::{
    AppError, IpRuleType, PERM_IAM_IP_RULE_CREATE, PERM_IAM_IP_RULE_DELETE, PERM_IAM_IP_RULE_READ,
    PERM_IAM_IP_RULE_UPDATE, SELF_LOCKOUT_WARNING_PREFIX,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::{AuthUser, evaluate_ip_rules_detailed, extract_client_ip, validate_ip_blacklist_pattern};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/ip-rules", get(list_ip_rules).post(create_ip_rule))
        .route("/ip-rules/page", get(list_ip_rules_page))
        .route("/ip-rules/client-ip", get(get_client_ip))
        .route("/ip-rules/check", post(check_ip_rule_dry_run))
        .route("/ip-rules/batch-delete", post(batch_delete_ip_rules))
        .route(
            "/ip-rules/{id}",
            put(update_ip_rule).delete(delete_ip_rule),
        )
}

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct IpRuleItem {
    pub id: Uuid,
    pub rule_type: String,
    pub ip_pattern: String,
    pub is_enabled: bool,
    pub expires_at: Option<DateTime<Utc>>,
    pub hit_count: i64,
    pub last_hit_at: Option<DateTime<Utc>>,
    pub remark: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateIpRuleRequest {
    pub rule_type: IpRuleType,
    pub ip_cidr: Option<String>,
    pub ip_pattern: Option<String>,
    #[serde(default)]
    pub ip_patterns: Vec<String>,
    pub ttl_seconds: Option<i64>,
    pub is_enabled: Option<bool>,
    pub remark: Option<String>,
    #[serde(default)]
    pub confirm_self_lockout: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateIpRuleRequest {
    pub rule_type: IpRuleType,
    pub ip_pattern: String,
    pub is_enabled: bool,
    pub ttl_seconds: Option<i64>,
    pub remark: Option<String>,
    #[serde(default)]
    pub confirm_self_lockout: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct BatchDeleteIpRulesRequest {
    pub ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CheckIpRuleRequest {
    pub client_ip: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CheckIpRuleResponse {
    pub allowed: bool,
    pub matched_rule_id: Option<Uuid>,
    pub matched_rule_type: Option<String>,
    pub matched_pattern: Option<String>,
    pub detail: String,
}

pub async fn get_client_ip(
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    user: AuthUser,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_IP_RULE_READ)?;
    let ip = extract_client_ip(&headers, peer, &state.config.trusted_proxies);
    Ok(Json(serde_json::json!({ "client_ip": ip.to_string() })))
}

#[derive(Debug, Default, Deserialize)]
pub struct IpRulesPageQuery {
    pub q: Option<String>,
    /// ALL | ALLOW | DENY | EXPIRED
    pub filter: Option<String>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct IpRulesPageCounts {
    pub all: i64,
    pub deny: i64,
    pub allow: i64,
    pub expired: i64,
}

#[derive(Debug, Serialize)]
pub struct IpRulesPageResponse {
    pub items: Vec<IpRuleItem>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
    pub counts: IpRulesPageCounts,
}

pub async fn list_ip_rules_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<IpRulesPageQuery>,
) -> ApiResult<Json<IpRulesPageResponse>> {
    user.require_perm(PERM_IAM_IP_RULE_READ)?;
    let (page, page_size, limit, offset) =
        crate::routes::pagination::normalize_page(q.page, q.page_size);
    let like = crate::routes::pagination::build_like_pattern(q.q.as_deref());
    let filter = q
        .filter
        .as_deref()
        .map(|s| s.trim().to_ascii_uppercase())
        .unwrap_or_else(|| "ALL".to_owned());

    let (all_cnt, deny_cnt, allow_cnt, expired_cnt): (i64, i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*)::BIGINT,
            COUNT(*) FILTER (WHERE rule_type = 'DENY')::BIGINT,
            COUNT(*) FILTER (WHERE rule_type = 'ALLOW')::BIGINT,
            COUNT(*) FILTER (WHERE expires_at IS NOT NULL AND expires_at <= NOW())::BIGINT
        FROM tb_sys_ip_rules
        "#,
    )
    .fetch_one(&state.pool)
    .await?;

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM tb_sys_ip_rules
        WHERE (
              $1 = 'ALL'
              OR ($1 = 'DENY' AND rule_type = 'DENY')
              OR ($1 = 'ALLOW' AND rule_type = 'ALLOW')
              OR ($1 = 'EXPIRED' AND expires_at IS NOT NULL AND expires_at <= NOW())
          )
          AND ($2::TEXT IS NULL
               OR ip_pattern ILIKE $2 ESCAPE '\'
               OR COALESCE(remark, '') ILIKE $2 ESCAPE '\')
        "#,
    )
    .bind(&filter)
    .bind(&like)
    .fetch_one(&state.pool)
    .await?;

    let items: Vec<IpRuleItem> = sqlx::query_as(
        r#"
        SELECT id, rule_type, ip_pattern, is_enabled, expires_at,
               hit_count, last_hit_at, remark, created_at
        FROM tb_sys_ip_rules
        WHERE (
              $1 = 'ALL'
              OR ($1 = 'DENY' AND rule_type = 'DENY')
              OR ($1 = 'ALLOW' AND rule_type = 'ALLOW')
              OR ($1 = 'EXPIRED' AND expires_at IS NOT NULL AND expires_at <= NOW())
          )
          AND ($2::TEXT IS NULL
               OR ip_pattern ILIKE $2 ESCAPE '\'
               OR COALESCE(remark, '') ILIKE $2 ESCAPE '\')
        ORDER BY created_at DESC
        LIMIT $3 OFFSET $4
        "#,
    )
    .bind(&filter)
    .bind(&like)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(IpRulesPageResponse {
        items,
        total,
        page,
        page_size,
        counts: IpRulesPageCounts {
            all: all_cnt,
            deny: deny_cnt,
            allow: allow_cnt,
            expired: expired_cnt,
        },
    }))
}

#[utoipa::path(get, path = "/api/v1/ip-rules", responses((status = 200, body = [IpRuleItem])))]
pub async fn list_ip_rules(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<IpRuleItem>>> {
    user.require_perm(PERM_IAM_IP_RULE_READ)?;
    let rows: Vec<IpRuleItem> = sqlx::query_as(
        r#"
        SELECT id, rule_type, ip_pattern, is_enabled, expires_at,
               hit_count, last_hit_at, remark, created_at
        FROM tb_sys_ip_rules
        ORDER BY created_at DESC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(rows))
}

#[utoipa::path(
    post,
    path = "/api/v1/ip-rules",
    request_body = CreateIpRuleRequest,
    responses((status = 200))
)]
pub async fn create_ip_rule(
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    user: AuthUser,
    Json(req): Json<CreateIpRuleRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_IP_RULE_CREATE)?;
    let rule_type_str = match req.rule_type {
        IpRuleType::Allow => "ALLOW",
        IpRuleType::Deny => "DENY",
    };

    let mut raw_list = req.ip_patterns;
    if let Some(p) = req.ip_pattern.filter(|s| !s.trim().is_empty()) {
        raw_list.push(p);
    }
    if let Some(c) = req.ip_cidr.filter(|s| !s.trim().is_empty()) {
        raw_list.push(c);
    }

    let mut normalized = Vec::new();
    let mut seen = HashSet::new();
    let mut invalid_msgs = Vec::new();
    for raw in raw_list {
        for piece in raw.split(['\n', '\r', ',', ';', '，', '；']) {
            let trimmed = piece.trim();
            if trimmed.is_empty() {
                continue;
            }
            match validate_ip_blacklist_pattern(trimmed) {
                Ok(norm) => {
                    if seen.insert(norm.clone()) {
                        normalized.push(norm);
                    }
                }
                Err(msg) => invalid_msgs.push(msg),
            }
        }
    }
    if !invalid_msgs.is_empty() {
        return Err(ApiError(AppError::Validation(invalid_msgs.join("；"))));
    }
    if normalized.is_empty() {
        return Err(ApiError(AppError::Validation(
            "请输入至少一条有效的 IP、CIDR、区间或通配符规则".to_owned(),
        )));
    }

    let is_enabled = req.is_enabled.unwrap_or(true);
    let now = Utc::now();
    let expires_at = req
        .ttl_seconds
        .filter(|&secs| secs > 0)
        .map(|secs| now + Duration::seconds(secs));

    if is_enabled && !req.confirm_self_lockout {
        let caller_ip = extract_client_ip(&headers, peer, &state.config.trusted_proxies);
        let mut sim_rules: Vec<(Uuid, String, String)> = sqlx::query_as(
            r#"
            SELECT id, rule_type, ip_pattern
            FROM tb_sys_ip_rules
            WHERE is_enabled = TRUE AND (expires_at IS NULL OR expires_at > NOW())
            "#,
        )
        .fetch_all(&state.pool)
        .await?;
        for pat in &normalized {
            sim_rules.push((Uuid::nil(), rule_type_str.to_owned(), pat.clone()));
        }
        let (allowed_after, _) = evaluate_ip_rules_detailed(caller_ip, &sim_rules);
        if !allowed_after {
            return Err(ApiError(AppError::Validation(format!(
                "{SELF_LOCKOUT_WARNING_PREFIX} 新增此规则将导致您当前客户端 IP ({caller_ip}) 被拒绝登录！请确认是否将当前 IP 加入白名单，或点击「仍要保存」强制生效。"
            ))));
        }
    }

    let existing_rows: Vec<(String,)> =
        sqlx::query_as("SELECT ip_pattern FROM tb_sys_ip_rules WHERE rule_type = $1")
            .bind(rule_type_str)
            .fetch_all(&state.pool)
            .await?;
    let existing_set: HashSet<String> = existing_rows.into_iter().map(|(p,)| p).collect();

    let mut created_items = Vec::new();
    let mut duplicate_patterns = Vec::new();

    for pat in normalized {
        if existing_set.contains(&pat) {
            duplicate_patterns.push(pat);
            continue;
        }
        let id = Uuid::now_v7();
        let legacy_cidr: Option<IpNetwork> = pat.parse::<IpNetwork>().ok();
        sqlx::query(
            r#"
            INSERT INTO tb_sys_ip_rules (
                id, rule_type, ip_cidr, ip_pattern, is_enabled, expires_at,
                hit_count, remark, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, $8)
            "#,
        )
        .bind(id)
        .bind(rule_type_str)
        .bind(legacy_cidr)
        .bind(&pat)
        .bind(is_enabled)
        .bind(expires_at)
        .bind(req.remark.as_deref())
        .bind(now)
        .execute(&state.pool)
        .await?;

        created_items.push(IpRuleItem {
            id,
            rule_type: rule_type_str.to_owned(),
            ip_pattern: pat,
            is_enabled,
            expires_at,
            hit_count: 0,
            last_hit_at: None,
            remark: req.remark.clone(),
            created_at: now,
        });
    }

    let skipped_duplicates = duplicate_patterns.len();
    if created_items.is_empty() && !duplicate_patterns.is_empty() {
        return Err(ApiError(AppError::Conflict(format!(
            "该规则已存在，请勿重复添加：{}",
            duplicate_patterns.join("、")
        ))));
    }

    if !created_items.is_empty() {
        record_change_log(
            &state.pool,
            &user,
            "IP_RULE_CREATE",
            "IP_RULE",
            created_items.first().map(|i| i.id.to_string()),
            None,
            Some(serde_json::json!({
                "rule_type": rule_type_str,
                "count": created_items.len(),
                "patterns": created_items.iter().map(|i| &i.ip_pattern).collect::<Vec<_>>(),
            })),
        )
        .await;
    }

    Ok(Json(serde_json::json!({
        "created": created_items,
        "created_count": created_items.len(),
        "skipped_duplicates": skipped_duplicates,
    })))
}

pub async fn update_ip_rule(
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateIpRuleRequest>,
) -> ApiResult<Json<IpRuleItem>> {
    user.require_perm(PERM_IAM_IP_RULE_UPDATE)?;
    let rule_type_str = match req.rule_type {
        IpRuleType::Allow => "ALLOW",
        IpRuleType::Deny => "DENY",
    };
    let norm = validate_ip_blacklist_pattern(&req.ip_pattern)
        .map_err(|e| ApiError(AppError::Validation(e)))?;

    let existing: Option<(Option<DateTime<Utc>>,)> =
        sqlx::query_as("SELECT expires_at FROM tb_sys_ip_rules WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;
    let Some((old_expires_at,)) = existing else {
        return Err(ApiError(AppError::NotFound("IP 规则不存在".to_owned())));
    };

    let now = Utc::now();
    let next_expires_at = match req.ttl_seconds {
        None => old_expires_at,
        Some(secs) if secs <= 0 => None,
        Some(secs) => Some(now + Duration::seconds(secs)),
    };

    if !req.confirm_self_lockout {
        let caller_ip = extract_client_ip(&headers, peer, &state.config.trusted_proxies);
        let mut sim_rules: Vec<(Uuid, String, String)> = sqlx::query_as(
            r#"
            SELECT id, rule_type, ip_pattern
            FROM tb_sys_ip_rules
            WHERE id <> $1 AND is_enabled = TRUE AND (expires_at IS NULL OR expires_at > NOW())
            "#,
        )
        .bind(id)
        .fetch_all(&state.pool)
        .await?;
        let active_after = req.is_enabled && next_expires_at.map(|e| e > now).unwrap_or(true);
        if active_after {
            sim_rules.push((id, rule_type_str.to_owned(), norm.clone()));
        }
        let (allowed_after, _) = evaluate_ip_rules_detailed(caller_ip, &sim_rules);
        if !allowed_after {
            return Err(ApiError(AppError::Validation(format!(
                "{SELF_LOCKOUT_WARNING_PREFIX} 此变更将导致您当前客户端 IP ({caller_ip}) 被拒绝登录！请确认或取消。"
            ))));
        }
    }

    let legacy_cidr: Option<IpNetwork> = norm.parse::<IpNetwork>().ok();
    let updated: IpRuleItem = sqlx::query_as(
        r#"
        UPDATE tb_sys_ip_rules
        SET rule_type = $1, ip_cidr = $2, ip_pattern = $3, is_enabled = $4,
            expires_at = $5, remark = $6, updated_at = NOW()
        WHERE id = $7
        RETURNING id, rule_type, ip_pattern, is_enabled, expires_at,
                  hit_count, last_hit_at, remark, created_at
        "#,
    )
    .bind(rule_type_str)
    .bind(legacy_cidr)
    .bind(&norm)
    .bind(req.is_enabled)
    .bind(next_expires_at)
    .bind(req.remark.as_deref())
    .bind(id)
    .fetch_one(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "IP_RULE_UPDATE",
        "IP_RULE",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({
            "rule_type": rule_type_str,
            "ip_pattern": norm,
            "is_enabled": req.is_enabled,
        })),
    )
    .await;

    Ok(Json(updated))
}

#[utoipa::path(delete, path = "/api/v1/ip-rules/{id}", responses((status = 200)))]
pub async fn delete_ip_rule(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_IP_RULE_DELETE)?;
    let affected = sqlx::query("DELETE FROM tb_sys_ip_rules WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("IP 规则不存在".to_owned())));
    }
    record_change_log(
        &state.pool,
        &user,
        "IP_RULE_DELETE",
        "IP_RULE",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn batch_delete_ip_rules(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<BatchDeleteIpRulesRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_IP_RULE_DELETE)?;
    if req.ids.is_empty() {
        return Err(ApiError(AppError::Validation(
            "请至少选择一条要删除的 IP 规则".to_owned(),
        )));
    }
    let deleted = sqlx::query("DELETE FROM tb_sys_ip_rules WHERE id = ANY($1)")
        .bind(&req.ids)
        .execute(&state.pool)
        .await?
        .rows_affected();

    record_change_log(
        &state.pool,
        &user,
        "IP_RULE_DELETE",
        "IP_RULE",
        None,
        Some(serde_json::json!({ "deleted_count": deleted })),
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

pub async fn check_ip_rule_dry_run(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CheckIpRuleRequest>,
) -> ApiResult<Json<CheckIpRuleResponse>> {
    user.require_perm(PERM_IAM_IP_RULE_READ)?;
    let target_ip = IpAddr::from_str(req.client_ip.trim())
        .map_err(|_| ApiError(AppError::Validation("请输入合法的 IPv4 或 IPv6 地址".to_owned())))?;

    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        r#"
        SELECT id, rule_type, ip_pattern
        FROM tb_sys_ip_rules
        WHERE is_enabled = TRUE
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY created_at DESC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let (allowed, matched_id) = evaluate_ip_rules_detailed(target_ip, &rows);
    let matched = matched_id.and_then(|mid| rows.iter().find(|(id, _, _)| *id == mid));
    let has_allow = rows.iter().any(|(_, rt, _)| rt == "ALLOW");

    let detail = match (allowed, matched) {
        (false, Some((_, _, pat))) => format!("命中黑名单规则「{pat}」，已直接拒绝"),
        (false, None) => "系统已启用白名单模式，该 IP 未命中任何已启用的白名单规则，已拒绝".to_owned(),
        (true, Some((_, _, pat))) => format!("命中白名单规则「{pat}」，网关放行"),
        (true, None) => {
            if has_allow {
                "外层放行".to_owned()
            } else {
                "未命中黑名单且未配置白名单限制，网关默认放行".to_owned()
            }
        }
    };

    Ok(Json(CheckIpRuleResponse {
        allowed,
        matched_rule_id: matched.map(|(id, _, _)| *id),
        matched_rule_type: matched.map(|(_, rt, _)| rt.clone()),
        matched_pattern: matched.map(|(_, _, p)| p.clone()),
        detail,
    }))
}

