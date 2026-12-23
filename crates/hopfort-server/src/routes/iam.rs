//! IAM 组织管理接口：部门树、用户、用户组与成员维护。

use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, PERM_IAM_DEPT_CREATE, PERM_IAM_DEPT_DELETE,
    PERM_IAM_DEPT_UPDATE, PERM_IAM_GROUP_CREATE, PERM_IAM_GROUP_DELETE, PERM_IAM_GROUP_READ,
    PERM_IAM_GROUP_UPDATE, PERM_IAM_USER_CREATE, PERM_IAM_USER_DELETE,
    PERM_IAM_USER_READ, PERM_IAM_USER_UPDATE, PERM_POLICY_ACCESS_READ, PERM_POLICY_CMD_FILTER_READ,
    PERM_POLICY_INSPECT_READ, UserStatus,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use vault_crypto::hash_password;

use crate::audit::record_change_log;
use crate::auth::{AuthUser, require_mfa_stepup};
use crate::error::{ApiError, ApiResult};
use crate::routes::pagination::{
    PageResponse, PageSearchQuery, build_like_pattern, normalize_page,
};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/iam/depts", get(list_depts).post(create_dept))
        .route("/iam/depts/reorder", put(reorder_depts))
        .route("/iam/depts/{id}", put(update_dept).delete(delete_dept))
        .route("/iam/users", get(list_users).post(create_user))
        .route("/iam/users/page", get(list_users_page))
        .route("/iam/users/{id}", put(update_user).delete(delete_user))
        .route("/iam/users/{id}/reset-mfa", post(reset_user_mfa))
        .route("/iam/groups", get(list_groups).post(create_group))
        .route("/iam/groups/page", get(list_groups_page))
        .route("/iam/groups/{id}", put(update_group).delete(delete_group))
        .route("/iam/groups/{id}/members", put(set_group_members))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DeptItem {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub path_ids: Vec<Uuid>,
    pub dept_name: String,
    pub sort_order: i32,
    pub user_count: i64,
    pub child_count: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateDeptRequest {
    pub parent_id: Option<Uuid>,
    pub dept_name: String,
    pub sort_order: Option<i32>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateDeptRequest {
    pub dept_name: String,
    pub sort_order: Option<i32>,
    /// 目标上级部门 ID（与 `move_to_root` 配合支持调整部门归属并自动级联更新子树路径）
    pub parent_id: Option<Uuid>,
    /// 显式移至顶级部门（`parent_id = NULL`）
    pub move_to_root: Option<bool>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReorderDeptsRequest {
    /// 按目标顺序排列的同级部门 ID 列表
    pub ordered_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct UserItem {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub email: Option<String>,
    pub dept_id: Uuid,
    pub role_code: String,
    pub role_codes: Vec<String>,
    pub totp_enabled: bool,
    pub user_status: String,
    pub valid_until: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateUserRequest {
    pub username: String,
    pub display_name: String,
    pub email: Option<String>,
    pub dept_id: Uuid,
    pub role_code: String,
    #[serde(default)]
    pub role_codes: Vec<String>,
    pub password: String,
    pub valid_until: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateUserRequest {
    pub display_name: String,
    pub email: Option<String>,
    pub dept_id: Uuid,
    pub role_code: String,
    #[serde(default)]
    pub role_codes: Vec<String>,
    pub user_status: UserStatus,
    pub valid_until: Option<DateTime<Utc>>,
    pub reset_password: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct GroupItem {
    pub id: Uuid,
    pub group_name: String,
    pub description: Option<String>,
    pub member_ids: Vec<Uuid>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpsertGroupRequest {
    pub group_name: String,
    pub description: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SetGroupMembersRequest {
    pub user_ids: Vec<Uuid>,
}

#[utoipa::path(get, path = "/api/v1/iam/depts", responses((status = 200, body = [DeptItem])))]
pub async fn list_depts(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<DeptItem>>> {
    user.require_any_perm(&[
        PERM_IAM_USER_READ,
        PERM_IAM_DEPT_CREATE,
        PERM_IAM_DEPT_UPDATE,
        PERM_POLICY_ACCESS_READ,
        PERM_POLICY_CMD_FILTER_READ,
        PERM_POLICY_INSPECT_READ,
    ])?;

    type RawDept = (Uuid, Option<Uuid>, Vec<Uuid>, String, i32, i64, i64);
    let rows: Vec<RawDept> = sqlx::query_as(
        r#"
        SELECT d.id, d.parent_id, d.path_ids, d.dept_name, d.sort_order,
               (SELECT COUNT(*) FROM tb_iam_users u WHERE u.dept_id = d.id) AS user_count,
               (SELECT COUNT(*) FROM tb_iam_depts c WHERE c.parent_id = d.id) AS child_count
        FROM tb_iam_depts d
        ORDER BY d.sort_order ASC, d.created_at ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let items = rows
        .into_iter()
        .map(|r| DeptItem {
            id: r.0,
            parent_id: r.1,
            path_ids: r.2,
            dept_name: r.3,
            sort_order: r.4,
            user_count: r.5,
            child_count: r.6,
        })
        .collect();
    Ok(Json(items))
}

#[utoipa::path(
    post,
    path = "/api/v1/iam/depts",
    request_body = CreateDeptRequest,
    responses((status = 200, body = DeptItem))
)]
pub async fn create_dept(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateDeptRequest>,
) -> ApiResult<Json<DeptItem>> {
    user.require_perm(PERM_IAM_DEPT_CREATE)?;
    let dept_name = req.dept_name.trim();
    if dept_name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "部门名称不能为空".to_owned(),
        )));
    }

    let id = Uuid::now_v7();
    let mut path_ids = if let Some(pid) = req.parent_id {
        let parent: Option<(Vec<Uuid>,)> =
            sqlx::query_as("SELECT path_ids FROM tb_iam_depts WHERE id = $1")
                .bind(pid)
                .fetch_optional(&state.pool)
                .await?;
        let Some((p,)) = parent else {
            return Err(ApiError(AppError::NotFound("父部门不存在".to_owned())));
        };
        p
    } else {
        Vec::new()
    };
    path_ids.push(id);

    let sort_order = match req.sort_order {
        Some(v) => v,
        None => {
            sqlx::query_scalar::<_, i32>(
                "SELECT COALESCE(MAX(sort_order), 0) + 10 FROM tb_iam_depts WHERE parent_id IS NOT DISTINCT FROM $1",
            )
            .bind(req.parent_id)
            .fetch_one(&state.pool)
            .await?
        }
    };
    sqlx::query(
        "INSERT INTO tb_iam_depts (id, parent_id, path_ids, dept_name, sort_order) VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(id)
    .bind(req.parent_id)
    .bind(&path_ids)
    .bind(dept_name)
    .bind(sort_order)
    .execute(&state.pool)
    .await?;

    let item = DeptItem {
        id,
        parent_id: req.parent_id,
        path_ids,
        dept_name: dept_name.to_owned(),
        sort_order,
        user_count: 0,
        child_count: 0,
    };
    record_change_log(
        &state.pool,
        &user,
        "DEPT_CREATE",
        "DEPT",
        Some(id.to_string()),
        None,
        serde_json::to_value(&item).ok(),
    )
    .await;
    Ok(Json(item))
}

#[utoipa::path(
    put,
    path = "/api/v1/iam/depts/{id}",
    request_body = UpdateDeptRequest,
    responses((status = 200))
)]
pub async fn update_dept(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateDeptRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_DEPT_UPDATE)?;
    let dept_name = req.dept_name.trim();
    if dept_name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "部门名称不能为空".to_owned(),
        )));
    }

    let mut tx = state.pool.begin().await?;
    let current: Option<(Option<Uuid>, Vec<Uuid>)> =
        sqlx::query_as("SELECT parent_id, path_ids FROM tb_iam_depts WHERE id = $1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    let Some((old_parent_id, old_path_ids)) = current else {
        return Err(ApiError(AppError::NotFound("部门不存在".to_owned())));
    };

    let desired_parent = if req.move_to_root == Some(true) {
        Some(None)
    } else {
        req.parent_id.map(Some)
    };

    if let Some(new_parent_id) = desired_parent
        && new_parent_id != old_parent_id
    {
        if new_parent_id == Some(id) {
            return Err(ApiError(AppError::Validation(
                "不能将部门移动到自身下级".to_owned(),
            )));
        }
        let mut new_path_ids = if let Some(pid) = new_parent_id {
            let parent_row: Option<(Vec<Uuid>,)> =
                sqlx::query_as("SELECT path_ids FROM tb_iam_depts WHERE id = $1")
                    .bind(pid)
                    .fetch_optional(&mut *tx)
                    .await?;
            let Some((parent_path,)) = parent_row else {
                return Err(ApiError(AppError::NotFound("目标上级部门不存在".to_owned())));
            };
            if parent_path.contains(&id) {
                return Err(ApiError(AppError::Validation(
                    "不能将部门移动到其自身子部门下".to_owned(),
                )));
            }
            parent_path
        } else {
            Vec::new()
        };
        new_path_ids.push(id);

        sqlx::query(
            "UPDATE tb_iam_depts SET dept_name = $1, sort_order = COALESCE($2, sort_order), parent_id = $3, path_ids = $4 WHERE id = $5",
        )
        .bind(dept_name)
        .bind(req.sort_order)
        .bind(new_parent_id)
        .bind(&new_path_ids)
        .bind(id)
        .execute(&mut *tx)
        .await?;

        let slice_start = (old_path_ids.len() + 1) as i32;
        sqlx::query(
            "UPDATE tb_iam_depts SET path_ids = array_cat($1::uuid[], path_ids[$2:]) WHERE $3 = ANY(path_ids) AND id <> $3",
        )
        .bind(&new_path_ids)
        .bind(slice_start)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query(
            "UPDATE tb_iam_depts SET dept_name = $1, sort_order = COALESCE($2, sort_order) WHERE id = $3",
        )
        .bind(dept_name)
        .bind(req.sort_order)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    record_change_log(
        &state.pool,
        &user,
        "DEPT_UPDATE",
        "DEPT",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "dept_name": dept_name, "sort_order": req.sort_order })),
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/iam/depts/{id}", responses((status = 200)))]
pub async fn delete_dept(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_DEPT_DELETE)?;

    let (child_cnt,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM tb_iam_depts WHERE parent_id = $1")
            .bind(id)
            .fetch_one(&state.pool)
            .await?;
    if child_cnt > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该部门下存在 {child_cnt} 个子部门，请先移除子部门"
        ))));
    }

    let (user_cnt,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM tb_iam_users WHERE dept_id = $1")
            .bind(id)
            .fetch_one(&state.pool)
            .await?;
    if user_cnt > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该部门下存在 {user_cnt} 名用户，请先调整用户所属部门"
        ))));
    }

    let (pol_refs,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_pol_access_policies WHERE $1 = ANY(subject_dept_ids)",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await?;
    let (acl_refs,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_pol_cmd_acls WHERE $1 = ANY(subject_dept_ids)",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await?;
    if pol_refs > 0 || acl_refs > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该部门仍被 {pol_refs} 条访问授权策略和 {acl_refs} 条命令策略引用，请先调整策略后再删除"
        ))));
    }

    let affected = sqlx::query("DELETE FROM tb_iam_depts WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("部门不存在".to_owned())));
    }

    record_change_log(
        &state.pool,
        &user,
        "DEPT_DELETE",
        "DEPT",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(
    put,
    path = "/api/v1/iam/depts/reorder",
    request_body = ReorderDeptsRequest,
    responses((status = 200))
)]
pub async fn reorder_depts(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<ReorderDeptsRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_DEPT_UPDATE)?;
    if req.ordered_ids.is_empty() {
        return Ok(Json(serde_json::json!({ "updated": 0 })));
    }

    let mut tx = state.pool.begin().await?;
    let mut updated: u64 = 0;
    for (idx, dept_id) in req.ordered_ids.iter().enumerate() {
        let weight = ((idx as i32) + 1) * 10;
        updated += sqlx::query("UPDATE tb_iam_depts SET sort_order = $1 WHERE id = $2")
            .bind(weight)
            .bind(dept_id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    }
    tx.commit().await?;

    record_change_log(
        &state.pool,
        &user,
        "DEPT_REORDER",
        "DEPT",
        None,
        None,
        Some(serde_json::json!({ "count": updated })),
    )
    .await;

    Ok(Json(serde_json::json!({ "updated": updated })))
}

async fn validate_role_codes(
    pool: &sqlx::PgPool,
    primary_fallback: &str,
    raw_list: &[String],
) -> ApiResult<(String, Vec<String>)> {
    let mut codes = Vec::new();
    for raw in raw_list {
        let c = raw.trim().to_uppercase();
        if !c.is_empty() && !codes.contains(&c) {
            codes.push(c);
        }
    }
    if codes.is_empty() {
        let fallback = primary_fallback.trim().to_uppercase();
        if !fallback.is_empty() {
            codes.push(fallback);
        }
    }
    if codes.is_empty() {
        return Err(ApiError(AppError::Validation(
            "请至少为用户分配一个角色".to_owned(),
        )));
    }
    let existing: Vec<(String,)> =
        sqlx::query_as("SELECT role_code FROM tb_iam_roles WHERE role_code = ANY($1)")
            .bind(&codes)
            .fetch_all(pool)
            .await?;
    if existing.len() != codes.len() {
        return Err(ApiError(AppError::NotFound(
            "存在无效的角色编码，请刷新后重试".to_owned(),
        )));
    }
    let primary = codes[0].clone();
    Ok((primary, codes))
}

#[derive(Debug, Default, Deserialize)]
pub struct UsersPageQuery {
    pub q: Option<String>,
    pub dept_id: Option<Uuid>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct UsersPageResponse {
    pub items: Vec<UserItem>,
    pub total: i64,
    pub total_all: i64,
    pub page: u32,
    pub page_size: u32,
}

#[utoipa::path(get, path = "/api/v1/iam/users/page", responses((status = 200, body = UsersPageResponse)))]
pub async fn list_users_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<UsersPageQuery>,
) -> ApiResult<Json<UsersPageResponse>> {
    user.require_any_perm(&[
        PERM_IAM_USER_READ,
        PERM_IAM_GROUP_READ,
        PERM_POLICY_ACCESS_READ,
        PERM_POLICY_CMD_FILTER_READ,
        PERM_POLICY_INSPECT_READ,
    ])?;

    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let like = build_like_pattern(q.q.as_deref());

    let total_all: i64 = sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM tb_iam_users")
        .fetch_one(&state.pool)
        .await?;

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM tb_iam_users u
        LEFT JOIN tb_iam_depts d ON d.id = u.dept_id
        WHERE ($1::UUID IS NULL OR u.dept_id IN (
                  SELECT id FROM tb_iam_depts WHERE $1 = ANY(path_ids)
              ))
          AND ($2::TEXT IS NULL
               OR u.username ILIKE $2 ESCAPE '\'
               OR u.display_name ILIKE $2 ESCAPE '\'
               OR COALESCE(d.dept_name, '') ILIKE $2 ESCAPE '\'
               OR u.role_code ILIKE $2 ESCAPE '\'
               OR EXISTS (
                   SELECT 1 FROM tb_iam_user_roles ur
                   LEFT JOIN tb_iam_roles r ON r.role_code = ur.role_code
                   WHERE ur.user_id = u.id
                     AND (ur.role_code ILIKE $2 ESCAPE '\' OR COALESCE(r.role_name, '') ILIKE $2 ESCAPE '\')
               ))
        "#,
    )
    .bind(q.dept_id)
    .bind(&like)
    .fetch_one(&state.pool)
    .await?;

    type RawUser = (
        Uuid,
        String,
        String,
        Option<String>,
        Uuid,
        String,
        bool,
        String,
        Option<DateTime<Utc>>,
        DateTime<Utc>,
    );

    let rows: Vec<RawUser> = sqlx::query_as(
        r#"
        SELECT u.id, u.username, u.display_name, u.email, u.dept_id, u.role_code, u.totp_enabled,
               u.user_status, u.valid_until, u.created_at
        FROM tb_iam_users u
        LEFT JOIN tb_iam_depts d ON d.id = u.dept_id
        WHERE ($1::UUID IS NULL OR u.dept_id IN (
                  SELECT id FROM tb_iam_depts WHERE $1 = ANY(path_ids)
              ))
          AND ($2::TEXT IS NULL
               OR u.username ILIKE $2 ESCAPE '\'
               OR u.display_name ILIKE $2 ESCAPE '\'
               OR COALESCE(d.dept_name, '') ILIKE $2 ESCAPE '\'
               OR u.role_code ILIKE $2 ESCAPE '\'
               OR EXISTS (
                   SELECT 1 FROM tb_iam_user_roles ur
                   LEFT JOIN tb_iam_roles r ON r.role_code = ur.role_code
                   WHERE ur.user_id = u.id
                     AND (ur.role_code ILIKE $2 ESCAPE '\' OR COALESCE(r.role_name, '') ILIKE $2 ESCAPE '\')
               ))
        ORDER BY u.created_at DESC
        LIMIT $3 OFFSET $4
        "#,
    )
    .bind(q.dept_id)
    .bind(&like)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    let user_ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let role_links: Vec<(Uuid, String)> = if user_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as(
            "SELECT user_id, role_code FROM tb_iam_user_roles WHERE user_id = ANY($1) ORDER BY created_at ASC, role_code ASC",
        )
        .bind(&user_ids)
        .fetch_all(&state.pool)
        .await?
    };
    let mut roles_by_user: HashMap<Uuid, Vec<String>> = HashMap::new();
    for (uid, rcode) in role_links {
        roles_by_user.entry(uid).or_default().push(rcode);
    }

    let items = rows
        .into_iter()
        .map(|r| {
            let mut rcodes = roles_by_user.remove(&r.0).unwrap_or_default();
            if rcodes.is_empty() {
                rcodes.push(r.5.clone());
            }
            UserItem {
                id: r.0,
                username: r.1,
                display_name: r.2,
                email: r.3,
                dept_id: r.4,
                role_code: r.5,
                role_codes: rcodes,
                totp_enabled: r.6,
                user_status: r.7,
                valid_until: r.8,
                created_at: r.9,
            }
        })
        .collect();

    Ok(Json(UsersPageResponse {
        items,
        total,
        total_all,
        page,
        page_size,
    }))
}

#[utoipa::path(get, path = "/api/v1/iam/users", responses((status = 200, body = [UserItem])))]
pub async fn list_users(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<UserItem>>> {
    user.require_any_perm(&[
        PERM_IAM_USER_READ,
        PERM_IAM_GROUP_READ,
        PERM_POLICY_ACCESS_READ,
        PERM_POLICY_CMD_FILTER_READ,
        PERM_POLICY_INSPECT_READ,
    ])?;

    type RawUser = (
        Uuid,
        String,
        String,
        Option<String>,
        Uuid,
        String,
        bool,
        String,
        Option<DateTime<Utc>>,
        DateTime<Utc>,
    );

    let rows: Vec<RawUser> = sqlx::query_as(
        r#"
        SELECT id, username, display_name, email, dept_id, role_code, totp_enabled,
               user_status, valid_until, created_at
        FROM tb_iam_users
        ORDER BY created_at DESC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let role_links: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT user_id, role_code FROM tb_iam_user_roles ORDER BY created_at ASC, role_code ASC",
    )
    .fetch_all(&state.pool)
    .await?;
    let mut roles_by_user: HashMap<Uuid, Vec<String>> = HashMap::new();
    for (uid, rcode) in role_links {
        roles_by_user.entry(uid).or_default().push(rcode);
    }

    let items = rows
        .into_iter()
        .map(|r| {
            let mut rcodes = roles_by_user.remove(&r.0).unwrap_or_default();
            if rcodes.is_empty() {
                rcodes.push(r.5.clone());
            }
            UserItem {
                id: r.0,
                username: r.1,
                display_name: r.2,
                email: r.3,
                dept_id: r.4,
                role_code: r.5,
                role_codes: rcodes,
                totp_enabled: r.6,
                user_status: r.7,
                valid_until: r.8,
                created_at: r.9,
            }
        })
        .collect();
    Ok(Json(items))
}

#[utoipa::path(
    post,
    path = "/api/v1/iam/users",
    request_body = CreateUserRequest,
    responses((status = 200, body = UserItem))
)]
pub async fn create_user(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateUserRequest>,
) -> ApiResult<Json<UserItem>> {
    user.require_perm(PERM_IAM_USER_CREATE)?;
    let username = req.username.trim();
    if username.is_empty() {
        return Err(ApiError(AppError::Validation("用户名不能为空".to_owned())));
    }
    let pwd_policy = crate::routes::settings::load_password_policy(&state.pool).await;
    crate::routes::settings::validate_password_against_policy(
        &req.password,
        pwd_policy,
        "初始密码",
        Some(username),
    )?;

    let dept_exists: Option<(Uuid,)> = sqlx::query_as("SELECT id FROM tb_iam_depts WHERE id = $1")
        .bind(req.dept_id)
        .fetch_optional(&state.pool)
        .await?;
    if dept_exists.is_none() {
        return Err(ApiError(AppError::NotFound("所属部门不存在".to_owned())));
    }

    let (role_code, role_codes) =
        validate_role_codes(&state.pool, &req.role_code, &req.role_codes).await?;
    if !user.is_admin() && role_codes.iter().any(|r| r == hopfort_types::ROLE_ADMIN) {
        return Err(ApiError(AppError::Forbidden(
            "仅系统管理员（ADMIN）可分配 ADMIN 超级管理员角色".to_owned(),
        )));
    }

    let id = Uuid::now_v7();
    let password_hash = hash_password(&req.password)?;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    sqlx::query(
        r#"
        INSERT INTO tb_iam_users (
            id, username, display_name, email, dept_id, role_code, password_hash, valid_until, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
        "#,
    )
    .bind(id)
    .bind(username)
    .bind(req.display_name.trim())
    .bind(req.email.as_deref())
    .bind(req.dept_id)
    .bind(&role_code)
    .bind(password_hash)
    .bind(req.valid_until)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    for rc in &role_codes {
        sqlx::query(
            "INSERT INTO tb_iam_user_roles (user_id, role_code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(id)
        .bind(rc)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    let item = UserItem {
        id,
        username: username.to_owned(),
        display_name: req.display_name.trim().to_owned(),
        email: req.email,
        dept_id: req.dept_id,
        role_code,
        role_codes,
        totp_enabled: false,
        user_status: "ACTIVE".to_owned(),
        valid_until: req.valid_until,
        created_at: now,
    };
    record_change_log(
        &state.pool,
        &user,
        "USER_CREATE",
        "USER",
        Some(id.to_string()),
        None,
        serde_json::to_value(&item).ok(),
    )
    .await;
    Ok(Json(item))
}

#[utoipa::path(
    put,
    path = "/api/v1/iam/users/{id}",
    request_body = UpdateUserRequest,
    responses((status = 200))
)]
pub async fn update_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateUserRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_USER_UPDATE)?;

    let status_str = match req.user_status {
        UserStatus::Active => "ACTIVE",
        UserStatus::Locked => "LOCKED",
        UserStatus::Disabled => "DISABLED",
    };

    let (role_code, role_codes) =
        validate_role_codes(&state.pool, &req.role_code, &req.role_codes).await?;

    // 提权与最后一位超管保护：检查目标用户当前是否拥有 ADMIN 角色
    let target_is_admin: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM tb_iam_users WHERE id = $1 AND role_code = $2
            UNION ALL
            SELECT 1 FROM tb_iam_user_roles WHERE user_id = $1 AND role_code = $2
        )
        "#,
    )
    .bind(id)
    .bind(hopfort_types::ROLE_ADMIN)
    .fetch_one(&state.pool)
    .await?;

    let target_will_be_admin = role_codes.iter().any(|r| r == hopfort_types::ROLE_ADMIN);
    if !user.is_admin() && (target_is_admin || target_will_be_admin) {
        return Err(ApiError(AppError::Forbidden(
            "仅系统管理员（ADMIN）可修改超级管理员账号或分配 ADMIN 角色".to_owned(),
        )));
    }

    let will_stay_active_admin = target_will_be_admin
        && req.user_status == UserStatus::Active
        && req.valid_until.is_none_or(|t| t > Utc::now());
    if target_is_admin && !will_stay_active_admin {
        let other_active_admins: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(DISTINCT u.id)
            FROM tb_iam_users u
            LEFT JOIN tb_iam_user_roles ur ON ur.user_id = u.id
            WHERE u.id <> $1
              AND u.user_status = 'ACTIVE'
              AND (u.valid_until IS NULL OR u.valid_until > NOW())
              AND (u.role_code = $2 OR ur.role_code = $2)
            "#,
        )
        .bind(id)
        .bind(hopfort_types::ROLE_ADMIN)
        .fetch_one(&state.pool)
        .await?;
        if other_active_admins == 0 {
            return Err(ApiError(AppError::Validation(
                "系统必须保留至少一位有效状态的超级管理员，禁止降权、禁用或锁定最后一位管理员"
                    .to_owned(),
            )));
        }
    }

    let mut tx = state.pool.begin().await?;
    let dept_exists: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM tb_iam_depts WHERE id = $1 FOR SHARE")
            .bind(req.dept_id)
            .fetch_optional(&mut *tx)
            .await?;
    if dept_exists.is_none() {
        return Err(ApiError(AppError::NotFound(
            "所选部门不存在或已被删除".to_owned(),
        )));
    }
    let mut should_revoke_tokens = req.user_status != UserStatus::Active;
    if let Some(new_pwd) = req.reset_password.as_deref().filter(|p| !p.is_empty()) {
        require_mfa_stepup(&state, &user, &headers).await?;
        let target_username: Option<(String,)> =
            sqlx::query_as("SELECT username FROM tb_iam_users WHERE id = $1")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?;
        let pwd_policy = crate::routes::settings::load_password_policy(&state.pool).await;
        crate::routes::settings::validate_password_against_policy(
            new_pwd,
            pwd_policy,
            "重置密码",
            target_username.as_ref().map(|(u,)| u.as_str()),
        )?;
        let hashed = hash_password(new_pwd)?;
        sqlx::query(
            "UPDATE tb_iam_users SET password_hash = $1, password_changed_at = NOW(), must_change_password = TRUE WHERE id = $2",
        )
            .bind(hashed)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        should_revoke_tokens = true;
    }

    let affected = sqlx::query(
        r#"
        UPDATE tb_iam_users
        SET display_name = $1, email = $2, dept_id = $3, role_code = $4,
            user_status = $5, valid_until = $6,
            locked_until = CASE WHEN $5 IN ('ACTIVE', 'LOCKED') THEN NULL ELSE locked_until END,
            failed_attempts = CASE WHEN $5 = 'ACTIVE' THEN 0 ELSE failed_attempts END,
            token_version = CASE WHEN $7 THEN token_version + 1 ELSE token_version END,
            updated_at = NOW()
        WHERE id = $8
        "#,
    )
    .bind(req.display_name.trim())
    .bind(req.email.as_deref())
    .bind(req.dept_id)
    .bind(&role_code)
    .bind(status_str)
    .bind(req.valid_until)
    .bind(should_revoke_tokens)
    .bind(id)
    .execute(&mut *tx)
    .await?
    .rows_affected();

    if affected == 0 {
        return Err(ApiError(AppError::NotFound("用户不存在".to_owned())));
    }

    sqlx::query("DELETE FROM tb_iam_user_roles WHERE user_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    for rc in &role_codes {
        sqlx::query(
            "INSERT INTO tb_iam_user_roles (user_id, role_code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(id)
        .bind(rc)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    // 禁用、锁定或已过期时立即踢断该用户全部在线会话
    let expired = req.valid_until.is_some_and(|t| t <= Utc::now());
    if req.user_status != UserStatus::Active || expired {
        state.live_sessions.kill_user_sessions(id);
    }

    record_change_log(
        &state.pool,
        &user,
        "USER_UPDATE",
        "USER",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({
            "display_name": req.display_name,
            "role_codes": role_codes,
            "user_status": status_str,
            "valid_until": req.valid_until
        })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/iam/users/{id}", responses((status = 200)))]
pub async fn delete_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_USER_DELETE)?;
    require_mfa_stepup(&state, &user, &headers).await?;
    if id == user.user_id {
        return Err(ApiError(AppError::Validation(
            "禁止删除当前登录账号".to_owned(),
        )));
    }

    let target_is_admin: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM tb_iam_users WHERE id = $1 AND role_code = $2
            UNION ALL
            SELECT 1 FROM tb_iam_user_roles WHERE user_id = $1 AND role_code = $2
        )
        "#,
    )
    .bind(id)
    .bind(hopfort_types::ROLE_ADMIN)
    .fetch_one(&state.pool)
    .await?;
    if target_is_admin {
        if !user.is_admin() {
            return Err(ApiError(AppError::Forbidden(
                "仅系统管理员（ADMIN）可删除超级管理员账号".to_owned(),
            )));
        }
        let other_active_admins: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(DISTINCT u.id)
            FROM tb_iam_users u
            LEFT JOIN tb_iam_user_roles ur ON ur.user_id = u.id
            WHERE u.id <> $1
              AND u.user_status = 'ACTIVE'
              AND (u.valid_until IS NULL OR u.valid_until > NOW())
              AND (u.role_code = $2 OR ur.role_code = $2)
            "#,
        )
        .bind(id)
        .bind(hopfort_types::ROLE_ADMIN)
        .fetch_one(&state.pool)
        .await?;
        if other_active_admins == 0 {
            return Err(ApiError(AppError::Validation(
                "禁止删除系统最后一位有效超级管理员".to_owned(),
            )));
        }
    }

    let mut tx = state.pool.begin().await?;
    let affected = sqlx::query("DELETE FROM tb_iam_users WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("用户不存在".to_owned())));
    }
    sqlx::query("DELETE FROM tb_iam_user_roles WHERE user_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tb_iam_user_groups WHERE user_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tb_user_favorites WHERE user_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tb_iam_login_sessions WHERE user_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tb_iam_passkeys WHERE user_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tb_ops_cmd_snippets WHERE owner_user_id = $1 AND scope_type = 'PRIVATE'")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE tb_ops_cmd_snippets SET owner_user_id = $2, owner_username = $3, updated_at = NOW() WHERE owner_user_id = $1 AND scope_type = 'SHARED'",
    )
    .bind(id)
    .bind(user.user_id)
    .bind(&user.username)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    state.live_sessions.kill_user_sessions(id);

    record_change_log(
        &state.pool,
        &user,
        "USER_DELETE",
        "USER",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(post, path = "/api/v1/iam/users/{id}/reset-mfa", responses((status = 200)))]
pub async fn reset_user_mfa(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_USER_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;

    let target_info: Option<(String, String)> =
        sqlx::query_as("SELECT username, role_code FROM tb_iam_users WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;
    let Some((target_username, target_role_code)) = target_info else {
        return Err(ApiError(AppError::NotFound("用户不存在".to_owned())));
    };
    let (has_admin_role,): (bool,) = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM tb_iam_user_roles WHERE user_id = $1 AND role_code = $2)",
    )
    .bind(id)
    .bind(hopfort_types::ROLE_ADMIN)
    .fetch_one(&state.pool)
    .await?;
    if !user.is_admin() && (target_role_code == hopfort_types::ROLE_ADMIN || has_admin_role) {
        return Err(ApiError(AppError::Forbidden(
            "仅系统管理员（ADMIN）可重置超级管理员的动态口令".to_owned(),
        )));
    }

    sqlx::query(
        r#"
        UPDATE tb_iam_users
        SET totp_enabled = FALSE, totp_secret_enc = NULL, totp_recovery_hashes = '[]'::jsonb,
            token_version = token_version + 1, updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(id)
    .execute(&state.pool)
    .await?;
    let _ = sqlx::query(
        "UPDATE tb_iam_login_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(id)
    .execute(&state.pool)
    .await;
    state.mfa_stepup_tokens.invalidate_user(id);

    record_change_log(
        &state.pool,
        &user,
        "USER_RESET_MFA",
        "USER",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "username": target_username })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(get, path = "/api/v1/iam/groups/page", responses((status = 200, body = PageResponse<GroupItem>)))]
pub async fn list_groups_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PageSearchQuery>,
) -> ApiResult<Json<PageResponse<GroupItem>>> {
    user.require_any_perm(&[
        PERM_IAM_GROUP_READ,
        PERM_IAM_USER_READ,
        PERM_POLICY_ACCESS_READ,
        PERM_POLICY_CMD_FILTER_READ,
        PERM_POLICY_INSPECT_READ,
    ])?;

    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let like = build_like_pattern(q.q.as_deref());

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM tb_iam_groups
        WHERE ($1::TEXT IS NULL
               OR group_name ILIKE $1 ESCAPE '\'
               OR COALESCE(description, '') ILIKE $1 ESCAPE '\')
        "#,
    )
    .bind(&like)
    .fetch_one(&state.pool)
    .await?;

    let groups: Vec<(Uuid, String, Option<String>, DateTime<Utc>)> = sqlx::query_as(
        r#"
        SELECT id, group_name, description, created_at
        FROM tb_iam_groups
        WHERE ($1::TEXT IS NULL
               OR group_name ILIKE $1 ESCAPE '\'
               OR COALESCE(description, '') ILIKE $1 ESCAPE '\')
        ORDER BY created_at DESC
        LIMIT $2 OFFSET $3
        "#,
    )
    .bind(&like)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    let group_ids: Vec<Uuid> = groups.iter().map(|g| g.0).collect();
    let links: Vec<(Uuid, Uuid)> = if group_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as("SELECT group_id, user_id FROM tb_iam_user_groups WHERE group_id = ANY($1)")
            .bind(&group_ids)
            .fetch_all(&state.pool)
            .await?
    };

    let mut members_map: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    for (gid, uid) in links {
        members_map.entry(gid).or_default().push(uid);
    }

    let items = groups
        .into_iter()
        .map(|(id, group_name, description, created_at)| GroupItem {
            id,
            group_name,
            description,
            member_ids: members_map.remove(&id).unwrap_or_default(),
            created_at,
        })
        .collect();

    Ok(Json(PageResponse {
        items,
        total,
        page,
        page_size,
    }))
}

#[utoipa::path(get, path = "/api/v1/iam/groups", responses((status = 200, body = [GroupItem])))]
pub async fn list_groups(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<GroupItem>>> {
    user.require_any_perm(&[
        PERM_IAM_GROUP_READ,
        PERM_IAM_USER_READ,
        PERM_POLICY_ACCESS_READ,
        PERM_POLICY_CMD_FILTER_READ,
        PERM_POLICY_INSPECT_READ,
    ])?;

    let groups: Vec<(Uuid, String, Option<String>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, group_name, description, created_at FROM tb_iam_groups ORDER BY created_at DESC",
    )
    .fetch_all(&state.pool)
    .await?;

    let links: Vec<(Uuid, Uuid)> =
        sqlx::query_as("SELECT group_id, user_id FROM tb_iam_user_groups")
            .fetch_all(&state.pool)
            .await?;

    let mut items = Vec::with_capacity(groups.len());
    for (id, group_name, description, created_at) in groups {
        let member_ids = links
            .iter()
            .filter(|(gid, _)| *gid == id)
            .map(|(_, uid)| *uid)
            .collect();
        items.push(GroupItem {
            id,
            group_name,
            description,
            member_ids,
            created_at,
        });
    }
    Ok(Json(items))
}

#[utoipa::path(
    post,
    path = "/api/v1/iam/groups",
    request_body = UpsertGroupRequest,
    responses((status = 200, body = GroupItem))
)]
pub async fn create_group(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<UpsertGroupRequest>,
) -> ApiResult<Json<GroupItem>> {
    user.require_perm(PERM_IAM_GROUP_CREATE)?;
    let group_name = req.group_name.trim();
    if group_name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "用户组名称不能为空".to_owned(),
        )));
    }

    let id = Uuid::now_v7();
    let now = Utc::now();
    sqlx::query(
        "INSERT INTO tb_iam_groups (id, group_name, description, created_at) VALUES ($1, $2, $3, $4)",
    )
    .bind(id)
    .bind(group_name)
    .bind(req.description.as_deref())
    .bind(now)
    .execute(&state.pool)
    .await?;

    let item = GroupItem {
        id,
        group_name: group_name.to_owned(),
        description: req.description,
        member_ids: Vec::new(),
        created_at: now,
    };
    record_change_log(
        &state.pool,
        &user,
        "GROUP_CREATE",
        "USER_GROUP",
        Some(id.to_string()),
        None,
        serde_json::to_value(&item).ok(),
    )
    .await;
    Ok(Json(item))
}

#[utoipa::path(
    put,
    path = "/api/v1/iam/groups/{id}",
    request_body = UpsertGroupRequest,
    responses((status = 200))
)]
pub async fn update_group(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpsertGroupRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_GROUP_UPDATE)?;
    let affected =
        sqlx::query("UPDATE tb_iam_groups SET group_name = $1, description = $2 WHERE id = $3")
            .bind(req.group_name.trim())
            .bind(req.description.as_deref())
            .bind(id)
            .execute(&state.pool)
            .await?
            .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("用户组不存在".to_owned())));
    }
    record_change_log(
        &state.pool,
        &user,
        "GROUP_UPDATE",
        "USER_GROUP",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "group_name": req.group_name })),
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/iam/groups/{id}", responses((status = 200)))]
pub async fn delete_group(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_GROUP_DELETE)?;
    let (pol_refs,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_pol_access_policies WHERE $1 = ANY(subject_group_ids)",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await?;
    let (acl_refs,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_pol_cmd_acls WHERE $1 = ANY(subject_group_ids)",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await?;
    if pol_refs > 0 || acl_refs > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该用户组仍被 {pol_refs} 条访问授权策略和 {acl_refs} 条命令策略引用，请先解除关联后再删除"
        ))));
    }
    let mut tx = state.pool.begin().await?;
    let affected = sqlx::query("DELETE FROM tb_iam_groups WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("用户组不存在".to_owned())));
    }
    sqlx::query("DELETE FROM tb_iam_user_groups WHERE group_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    record_change_log(
        &state.pool,
        &user,
        "GROUP_DELETE",
        "USER_GROUP",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(
    put,
    path = "/api/v1/iam/groups/{id}/members",
    request_body = SetGroupMembersRequest,
    responses((status = 200))
)]
pub async fn set_group_members(
    State(state): State<AppState>,
    user: AuthUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<SetGroupMembersRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_GROUP_UPDATE)?;
    let mut tx = state.pool.begin().await?;
    let group_exists: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM tb_iam_groups WHERE id = $1 FOR SHARE")
            .bind(group_id)
            .fetch_optional(&mut *tx)
            .await?;
    if group_exists.is_none() {
        return Err(ApiError(AppError::NotFound(
            "用户组不存在或已被删除".to_owned(),
        )));
    }
    sqlx::query("DELETE FROM tb_iam_user_groups WHERE group_id = $1")
        .bind(group_id)
        .execute(&mut *tx)
        .await?;
    if !req.user_ids.is_empty() {
        sqlx::query(
            r#"
            INSERT INTO tb_iam_user_groups (user_id, group_id)
            SELECT u.id, $2
            FROM tb_iam_users u
            WHERE u.id = ANY($1)
            ON CONFLICT DO NOTHING
            "#,
        )
        .bind(&req.user_ids)
        .bind(group_id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    record_change_log(
        &state.pool,
        &user,
        "GROUP_SET_MEMBERS",
        "USER_GROUP",
        Some(group_id.to_string()),
        None,
        Some(serde_json::json!({ "member_count": req.user_ids.len() })),
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}
