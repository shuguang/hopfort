//! 运维常用命令集（Command Snippets）CRUD、复制与热度统计 API。
//! - 个人私有（PRIVATE）：任意登录用户可管理自己的命令，互不干扰；
//! - 团队共享（SHARED）：全员可见一键调用，具备资产/策略管理权限的运维或管理员可维护。

use axum::extract::{Path, Query, State};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, DEFAULT_SNIPPET_CATEGORY, PERM_OPS_SNIPPET_SHARED_CREATE,
    PERM_OPS_SNIPPET_SHARED_DELETE, PERM_OPS_SNIPPET_SHARED_UPDATE, SNIPPET_SCOPE_PRIVATE,
    SNIPPET_SCOPE_SHARED,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/ops/snippets", get(list_snippets).post(create_snippet))
        .route("/ops/snippets/page", get(list_snippets_page))
        .route(
            "/ops/snippets/{id}",
            put(update_snippet).delete(delete_snippet),
        )
        .route("/ops/snippets/{id}/status", patch(toggle_snippet_status))
        .route("/ops/snippets/{id}/fork", post(fork_snippet))
        .route("/ops/snippets/batch-delete", post(batch_delete_snippets))
        .route("/ops/snippets/record-usage", post(record_snippets_usage))
}

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct CmdSnippetItem {
    pub id: Uuid,
    pub snippet_title: String,
    pub category_label: String,
    pub command_body: String,
    pub scope_type: String,
    pub owner_user_id: Uuid,
    pub owner_username: String,
    pub is_enabled: bool,
    pub usage_count: i32,
    pub last_used_at: Option<DateTime<Utc>>,
    pub remark: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ListSnippetsQuery {
    pub scope: Option<String>,
    pub category: Option<String>,
    pub q: Option<String>,
    pub enabled_only: Option<bool>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ToggleSnippetStatusRequest {
    pub is_enabled: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpsertSnippetRequest {
    pub snippet_title: String,
    pub category_label: Option<String>,
    pub command_body: String,
    pub scope_type: Option<String>,
    pub remark: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct RecordUsageRequest {
    pub ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct BatchDeleteSnippetsRequest {
    pub ids: Vec<Uuid>,
}

fn can_create_shared(user: &AuthUser) -> bool {
    user.has_perm(PERM_OPS_SNIPPET_SHARED_CREATE)
}

fn can_update_shared(user: &AuthUser) -> bool {
    user.has_perm(PERM_OPS_SNIPPET_SHARED_UPDATE)
}

fn can_delete_shared(user: &AuthUser) -> bool {
    user.has_perm(PERM_OPS_SNIPPET_SHARED_DELETE)
}

fn normalize_scope(raw: Option<&str>) -> Result<&'static str, ApiError> {
    match raw
        .unwrap_or(SNIPPET_SCOPE_PRIVATE)
        .trim()
        .to_ascii_uppercase()
        .as_str()
    {
        "PRIVATE" => Ok(SNIPPET_SCOPE_PRIVATE),
        "SHARED" => Ok(SNIPPET_SCOPE_SHARED),
        other => Err(ApiError(AppError::Validation(format!(
            "不支持的命令集作用域: {other}"
        )))),
    }
}

/// 检查同作用域内是否已存在完全一致的命令正文，防止重复保存。
async fn ensure_no_duplicate_command(
    pool: &sqlx::PgPool,
    owner_user_id: Uuid,
    scope_type: &str,
    command_body: &str,
    exclude_id: Option<Uuid>,
) -> ApiResult<()> {
    let dup: Option<(String,)> = if scope_type == SNIPPET_SCOPE_SHARED {
        sqlx::query_as(
            r#"
            SELECT snippet_title
            FROM tb_ops_cmd_snippets
            WHERE scope_type = 'SHARED'
              AND btrim(command_body) = $1
              AND ($2::uuid IS NULL OR id <> $2)
            LIMIT 1
            "#,
        )
        .bind(command_body)
        .bind(exclude_id)
        .fetch_optional(pool)
        .await?
    } else {
        sqlx::query_as(
            r#"
            SELECT snippet_title
            FROM tb_ops_cmd_snippets
            WHERE owner_user_id = $1
              AND scope_type = 'PRIVATE'
              AND btrim(command_body) = $2
              AND ($3::uuid IS NULL OR id <> $3)
            LIMIT 1
            "#,
        )
        .bind(owner_user_id)
        .bind(command_body)
        .bind(exclude_id)
        .fetch_optional(pool)
        .await?
    };

    if let Some((existing_title,)) = dup {
        let scope_label = if scope_type == SNIPPET_SCOPE_SHARED {
            "团队共享命令集"
        } else {
            "您的个人命令集"
        };
        return Err(ApiError(AppError::Validation(format!(
            "命令内容已存在于{scope_label}（与「{existing_title}」完全一致），无需重复保存"
        ))));
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct ListSnippetsPageQuery {
    pub scope: Option<String>,
    pub category: Option<String>,
    pub q: Option<String>,
    pub enabled_only: Option<bool>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct SnippetsPageResponse {
    pub items: Vec<CmdSnippetItem>,
    pub total: i64,
    pub total_all: i64,
    pub private_count: i64,
    pub shared_count: i64,
    pub categories: Vec<String>,
    pub page: u32,
    pub page_size: u32,
}

pub async fn list_snippets_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ListSnippetsPageQuery>,
) -> ApiResult<Json<SnippetsPageResponse>> {
    let (page, page_size, limit, offset) =
        crate::routes::pagination::normalize_page(query.page, query.page_size);
    let scope_filter = query
        .scope
        .as_deref()
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| s == SNIPPET_SCOPE_PRIVATE || s == SNIPPET_SCOPE_SHARED);
    let category_filter = query
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let keyword_pattern = crate::routes::pagination::build_like_pattern(query.q.as_deref());
    let enabled_only = query.enabled_only.unwrap_or(false);

    let (total_all, private_count, shared_count): (i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*)::BIGINT,
            COUNT(*) FILTER (WHERE scope_type = 'PRIVATE')::BIGINT,
            COUNT(*) FILTER (WHERE scope_type = 'SHARED')::BIGINT
        FROM tb_ops_cmd_snippets
        WHERE owner_user_id = $1 OR scope_type = 'SHARED'
        "#,
    )
    .bind(user.user_id)
    .fetch_one(&state.pool)
    .await?;

    let categories: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT DISTINCT category_label
        FROM tb_ops_cmd_snippets
        WHERE (owner_user_id = $1 OR scope_type = 'SHARED')
          AND category_label <> ''
        ORDER BY category_label ASC
        "#,
    )
    .bind(user.user_id)
    .fetch_all(&state.pool)
    .await?;

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM tb_ops_cmd_snippets
        WHERE (owner_user_id = $1 OR scope_type = 'SHARED')
          AND ($2::text IS NULL OR scope_type = $2)
          AND ($3::text IS NULL OR category_label = $3)
          AND (NOT $5 OR is_enabled = TRUE)
          AND (
              $4::text IS NULL
              OR snippet_title ILIKE $4 ESCAPE '\'
              OR command_body ILIKE $4 ESCAPE '\'
              OR category_label ILIKE $4 ESCAPE '\'
              OR remark ILIKE $4 ESCAPE '\'
          )
        "#,
    )
    .bind(user.user_id)
    .bind(scope_filter.as_deref())
    .bind(category_filter)
    .bind(keyword_pattern.as_deref())
    .bind(enabled_only)
    .fetch_one(&state.pool)
    .await?;

    let items: Vec<CmdSnippetItem> = sqlx::query_as(
        r#"
        SELECT id, snippet_title, category_label, command_body, scope_type,
               owner_user_id, owner_username, is_enabled, usage_count, last_used_at,
               remark, created_at, updated_at
        FROM tb_ops_cmd_snippets
        WHERE (owner_user_id = $1 OR scope_type = 'SHARED')
          AND ($2::text IS NULL OR scope_type = $2)
          AND ($3::text IS NULL OR category_label = $3)
          AND (NOT $5 OR is_enabled = TRUE)
          AND (
              $4::text IS NULL
              OR snippet_title ILIKE $4 ESCAPE '\'
              OR command_body ILIKE $4 ESCAPE '\'
              OR category_label ILIKE $4 ESCAPE '\'
              OR remark ILIKE $4 ESCAPE '\'
          )
        ORDER BY usage_count DESC, last_used_at DESC NULLS LAST, updated_at DESC
        LIMIT $6 OFFSET $7
        "#,
    )
    .bind(user.user_id)
    .bind(scope_filter.as_deref())
    .bind(category_filter)
    .bind(keyword_pattern.as_deref())
    .bind(enabled_only)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(SnippetsPageResponse {
        items,
        total,
        total_all,
        private_count,
        shared_count,
        categories,
        page,
        page_size,
    }))
}

pub async fn list_snippets(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ListSnippetsQuery>,
) -> ApiResult<Json<Vec<CmdSnippetItem>>> {
    let scope_filter = query
        .scope
        .as_deref()
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| s == SNIPPET_SCOPE_PRIVATE || s == SNIPPET_SCOPE_SHARED);
    let category_filter = query
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let keyword_pattern = crate::routes::pagination::build_like_pattern(query.q.as_deref());

    let enabled_only = query.enabled_only.unwrap_or(false);

    let rows: Vec<CmdSnippetItem> = sqlx::query_as(
        r#"
        SELECT id, snippet_title, category_label, command_body, scope_type,
               owner_user_id, owner_username, is_enabled, usage_count, last_used_at,
               remark, created_at, updated_at
        FROM tb_ops_cmd_snippets
        WHERE (owner_user_id = $1 OR scope_type = 'SHARED')
          AND ($2::text IS NULL OR scope_type = $2)
          AND ($3::text IS NULL OR category_label = $3)
          AND (NOT $5 OR is_enabled = TRUE)
          AND (
              $4::text IS NULL
              OR snippet_title ILIKE $4 ESCAPE '\'
              OR command_body ILIKE $4 ESCAPE '\'
              OR category_label ILIKE $4 ESCAPE '\'
              OR remark ILIKE $4 ESCAPE '\'
          )
        ORDER BY usage_count DESC, last_used_at DESC NULLS LAST, updated_at DESC
        LIMIT 500
        "#,
    )
    .bind(user.user_id)
    .bind(scope_filter.as_deref())
    .bind(category_filter)
    .bind(keyword_pattern.as_deref())
    .bind(enabled_only)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(rows))
}

pub async fn create_snippet(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<UpsertSnippetRequest>,
) -> ApiResult<Json<CmdSnippetItem>> {
    let title = req.snippet_title.trim();
    if title.is_empty() {
        return Err(ApiError(AppError::Validation("请输入命令名称".to_owned())));
    }
    let body = req.command_body.trim();
    if body.is_empty() {
        return Err(ApiError(AppError::Validation("请输入命令内容".to_owned())));
    }
    let scope = normalize_scope(req.scope_type.as_deref())?;
    if scope == SNIPPET_SCOPE_SHARED && !can_create_shared(&user) {
        return Err(ApiError(AppError::Forbidden(
            "仅管理员或拥有资产/策略写权限的用户可发布团队共享命令".to_owned(),
        )));
    }
    ensure_no_duplicate_command(&state.pool, user.user_id, scope, body, None).await?;
    let category = req
        .category_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_SNIPPET_CATEGORY);
    let remark = req.remark.as_deref().map(str::trim).unwrap_or("");

    let id = Uuid::now_v7();
    let now = Utc::now();
    let item: CmdSnippetItem = sqlx::query_as(
        r#"
        INSERT INTO tb_ops_cmd_snippets (
            id, snippet_title, category_label, command_body, scope_type,
            owner_user_id, owner_username, usage_count, remark, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, $9, $9)
        RETURNING id, snippet_title, category_label, command_body, scope_type,
                  owner_user_id, owner_username, is_enabled, usage_count, last_used_at,
                  remark, created_at, updated_at
        "#,
    )
    .bind(id)
    .bind(title)
    .bind(category)
    .bind(body)
    .bind(scope)
    .bind(user.user_id)
    .bind(&user.username)
    .bind(remark)
    .bind(now)
    .fetch_one(&state.pool)
    .await?;

    if scope == SNIPPET_SCOPE_SHARED {
        record_change_log(
            &state.pool,
            &user,
            "SNIPPET_CREATE",
            "CMD_SNIPPET",
            Some(id.to_string()),
            None,
            Some(serde_json::json!({
                "snippet_title": title,
                "category_label": category,
                "scope_type": scope,
            })),
        )
        .await;
    }

    Ok(Json(item))
}

pub async fn update_snippet(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpsertSnippetRequest>,
) -> ApiResult<Json<CmdSnippetItem>> {
    let existing: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT owner_user_id, scope_type FROM tb_ops_cmd_snippets WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;

    let Some((owner_id, existing_scope)) = existing else {
        return Err(ApiError(AppError::NotFound("命令集条目不存在".to_owned())));
    };

    if existing_scope == SNIPPET_SCOPE_PRIVATE && owner_id != user.user_id {
        return Err(ApiError(AppError::Forbidden(
            "无权修改他人的个人私有命令".to_owned(),
        )));
    }
    if existing_scope == SNIPPET_SCOPE_SHARED && !can_update_shared(&user) {
        return Err(ApiError(AppError::Forbidden(
            "无权修改团队共享命令，可先「另存为我的命令」再编辑".to_owned(),
        )));
    }

    let title = req.snippet_title.trim();
    if title.is_empty() {
        return Err(ApiError(AppError::Validation("请输入命令名称".to_owned())));
    }
    let body = req.command_body.trim();
    if body.is_empty() {
        return Err(ApiError(AppError::Validation("请输入命令内容".to_owned())));
    }
    let next_scope = normalize_scope(req.scope_type.as_deref().or(Some(&existing_scope)))?;
    if next_scope == SNIPPET_SCOPE_SHARED && !can_update_shared(&user) {
        return Err(ApiError(AppError::Forbidden(
            "无权将命令设为团队共享".to_owned(),
        )));
    }
    ensure_no_duplicate_command(&state.pool, owner_id, next_scope, body, Some(id)).await?;
    let category = req
        .category_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_SNIPPET_CATEGORY);
    let remark = req.remark.as_deref().map(str::trim).unwrap_or("");

    let updated: CmdSnippetItem = sqlx::query_as(
        r#"
        UPDATE tb_ops_cmd_snippets
        SET snippet_title = $1, category_label = $2, command_body = $3,
            scope_type = $4, remark = $5, updated_at = NOW()
        WHERE id = $6
        RETURNING id, snippet_title, category_label, command_body, scope_type,
                  owner_user_id, owner_username, is_enabled, usage_count, last_used_at,
                  remark, created_at, updated_at
        "#,
    )
    .bind(title)
    .bind(category)
    .bind(body)
    .bind(next_scope)
    .bind(remark)
    .bind(id)
    .fetch_one(&state.pool)
    .await?;

    if next_scope == SNIPPET_SCOPE_SHARED || existing_scope == SNIPPET_SCOPE_SHARED {
        record_change_log(
            &state.pool,
            &user,
            "SNIPPET_UPDATE",
            "CMD_SNIPPET",
            Some(id.to_string()),
            None,
            Some(serde_json::json!({ "snippet_title": title, "scope_type": next_scope })),
        )
        .await;
    }

    Ok(Json(updated))
}

pub async fn toggle_snippet_status(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<ToggleSnippetStatusRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let existing: Option<(Uuid, String, String)> = sqlx::query_as(
        "SELECT owner_user_id, scope_type, snippet_title FROM tb_ops_cmd_snippets WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;

    let Some((owner_id, scope_type, title)) = existing else {
        return Err(ApiError(AppError::NotFound("命令集条目不存在".to_owned())));
    };

    if scope_type == SNIPPET_SCOPE_PRIVATE && owner_id != user.user_id {
        return Err(ApiError(AppError::Forbidden(
            "无权修改他人的个人私有命令".to_owned(),
        )));
    }
    if scope_type == SNIPPET_SCOPE_SHARED && !can_update_shared(&user) {
        return Err(ApiError(AppError::Forbidden(
            "无权修改团队共享命令状态".to_owned(),
        )));
    }

    sqlx::query("UPDATE tb_ops_cmd_snippets SET is_enabled = $1, updated_at = NOW() WHERE id = $2")
        .bind(req.is_enabled)
        .bind(id)
        .execute(&state.pool)
        .await?;

    if scope_type == SNIPPET_SCOPE_SHARED {
        record_change_log(
            &state.pool,
            &user,
            if req.is_enabled {
                "SNIPPET_ENABLE"
            } else {
                "SNIPPET_DISABLE"
            },
            "CMD_SNIPPET",
            Some(id.to_string()),
            None,
            Some(serde_json::json!({ "snippet_title": title, "is_enabled": req.is_enabled })),
        )
        .await;
    }

    Ok(Json(serde_json::json!({
        "ok": true,
        "is_enabled": req.is_enabled,
    })))
}

pub async fn delete_snippet(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    let existing: Option<(Uuid, String, String)> = sqlx::query_as(
        "SELECT owner_user_id, scope_type, snippet_title FROM tb_ops_cmd_snippets WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;

    let Some((owner_id, scope_type, title)) = existing else {
        return Err(ApiError(AppError::NotFound("命令集条目不存在".to_owned())));
    };

    if scope_type == SNIPPET_SCOPE_PRIVATE && owner_id != user.user_id {
        return Err(ApiError(AppError::Forbidden(
            "无权删除他人的个人私有命令".to_owned(),
        )));
    }
    if scope_type == SNIPPET_SCOPE_SHARED && !can_delete_shared(&user) {
        return Err(ApiError(AppError::Forbidden(
            "无权删除团队共享命令".to_owned(),
        )));
    }

    sqlx::query("DELETE FROM tb_ops_cmd_snippets WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?;

    if scope_type == SNIPPET_SCOPE_SHARED {
        record_change_log(
            &state.pool,
            &user,
            "SNIPPET_DELETE",
            "CMD_SNIPPET",
            Some(id.to_string()),
            Some(serde_json::json!({ "snippet_title": title })),
            None,
        )
        .await;
    }

    Ok(Json(serde_json::json!({ "ok": true })))
}

/// 一键「另存为我的命令」：将团队共享命令复制到当前用户私有库以便个性化修改。
pub async fn fork_snippet(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<CmdSnippetItem>> {
    let src: Option<CmdSnippetItem> = sqlx::query_as(
        r#"
        SELECT id, snippet_title, category_label, command_body, scope_type,
               owner_user_id, owner_username, is_enabled, usage_count, last_used_at,
               remark, created_at, updated_at
        FROM tb_ops_cmd_snippets
        WHERE id = $1 AND (owner_user_id = $2 OR scope_type = 'SHARED')
        "#,
    )
    .bind(id)
    .bind(user.user_id)
    .fetch_optional(&state.pool)
    .await?;

    let Some(s) = src else {
        return Err(ApiError(AppError::NotFound("源命令集条目不存在".to_owned())));
    };

    ensure_no_duplicate_command(
        &state.pool,
        user.user_id,
        SNIPPET_SCOPE_PRIVATE,
        s.command_body.trim(),
        None,
    )
    .await?;

    let new_id = Uuid::now_v7();
    let now = Utc::now();
    let forked_title = format!("{} (我的副本)", s.snippet_title);
    let item: CmdSnippetItem = sqlx::query_as(
        r#"
        INSERT INTO tb_ops_cmd_snippets (
            id, snippet_title, category_label, command_body, scope_type,
            owner_user_id, owner_username, usage_count, remark, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, 'PRIVATE', $5, $6, 0, $7, $8, $8)
        RETURNING id, snippet_title, category_label, command_body, scope_type,
                  owner_user_id, owner_username, is_enabled, usage_count, last_used_at,
                  remark, created_at, updated_at
        "#,
    )
    .bind(new_id)
    .bind(&forked_title)
    .bind(&s.category_label)
    .bind(&s.command_body)
    .bind(user.user_id)
    .bind(&user.username)
    .bind(&s.remark)
    .bind(now)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(item))
}

/// 批量删除当前用户有权删除的命令集条目（单事务执行）。
pub async fn batch_delete_snippets(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<BatchDeleteSnippetsRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    if req.ids.is_empty() {
        return Err(ApiError(AppError::Validation(
            "请至少选择一条要删除的命令".to_owned(),
        )));
    }
    let rows: Vec<(Uuid, Uuid, String, String)> = sqlx::query_as(
        "SELECT id, owner_user_id, scope_type, snippet_title FROM tb_ops_cmd_snippets WHERE id = ANY($1)",
    )
    .bind(&req.ids)
    .fetch_all(&state.pool)
    .await?;

    let mut deletable_ids = Vec::with_capacity(rows.len());
    let mut shared_titles = Vec::new();
    for (id, owner_id, scope_type, title) in rows {
        let allowed = if scope_type == SNIPPET_SCOPE_PRIVATE {
            owner_id == user.user_id
        } else {
            can_delete_shared(&user)
        };
        if !allowed {
            return Err(ApiError(AppError::Forbidden(format!(
                "无权删除命令「{title}」"
            ))));
        }
        if scope_type == SNIPPET_SCOPE_SHARED {
            shared_titles.push(title);
        }
        deletable_ids.push(id);
    }

    if deletable_ids.is_empty() {
        return Ok(Json(serde_json::json!({ "deleted": 0 })));
    }

    let deleted = sqlx::query("DELETE FROM tb_ops_cmd_snippets WHERE id = ANY($1)")
        .bind(&deletable_ids)
        .execute(&state.pool)
        .await?
        .rows_affected();

    if !shared_titles.is_empty() {
        record_change_log(
            &state.pool,
            &user,
            "SNIPPET_DELETE",
            "CMD_SNIPPET",
            None,
            Some(serde_json::json!({ "shared_titles": shared_titles })),
            None,
        )
        .await;
    }

    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

/// 批量记录命令集调用热度（不阻塞执行主路径）。
pub async fn record_snippets_usage(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<RecordUsageRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    if req.ids.is_empty() {
        return Ok(Json(serde_json::json!({ "ok": true })));
    }
    sqlx::query(
        r#"
        UPDATE tb_ops_cmd_snippets
        SET usage_count = usage_count + 1, last_used_at = NOW()
        WHERE id = ANY($1) AND (owner_user_id = $2 OR scope_type = 'SHARED')
        "#,
    )
    .bind(&req.ids)
    .bind(user.user_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

