//! RBAC 角色与菜单权限管理接口。

use std::collections::HashSet;

use axum::extract::{Path, State};
use axum::routing::{get, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hopfort_types::{
    ALL_PERMISSIONS, AppError, PERM_IAM_ROLE_CREATE, PERM_IAM_ROLE_DELETE, PERM_IAM_ROLE_READ,
    PERM_IAM_ROLE_UPDATE, PERM_IAM_USER_READ, ROLE_ADMIN,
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
        .route("/roles", get(list_roles).post(create_role))
        .route("/roles/{id}", put(update_role).delete(delete_role))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RoleItem {
    pub id: Uuid,
    pub role_code: String,
    pub role_name: String,
    pub description: Option<String>,
    pub is_builtin: bool,
    pub permissions: Vec<String>,
    pub bound_user_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateRoleRequest {
    pub role_code: String,
    pub role_name: String,
    pub description: Option<String>,
    pub permissions: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateRoleRequest {
    pub role_name: String,
    pub description: Option<String>,
    pub permissions: Vec<String>,
}

fn sanitize_permissions(input: &[String]) -> ApiResult<Vec<String>> {
    let allowed: HashSet<&str> = ALL_PERMISSIONS.iter().copied().collect();
    let mut seen = HashSet::new();
    let mut clean = Vec::new();
    for raw in input {
        let p = raw.trim();
        if !allowed.contains(p) {
            return Err(ApiError(AppError::Validation(format!("未知的权限码: {p}"))));
        }
        if seen.insert(p.to_owned()) {
            clean.push(p.to_owned());
        }
    }
    clean.sort();
    Ok(clean)
}

#[utoipa::path(get, path = "/api/v1/roles", responses((status = 200, body = [RoleItem])))]
pub async fn list_roles(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<RoleItem>>> {
    // 用户管理页面下拉框也需要读取角色列表
    user.require_any_perm(&[PERM_IAM_ROLE_READ, PERM_IAM_USER_READ])?;
    type Row = (
        Uuid,
        String,
        String,
        Option<String>,
        bool,
        serde_json::Value,
        DateTime<Utc>,
        DateTime<Utc>,
        i64,
    );
    let rows: Vec<Row> = sqlx::query_as(
        r#"
        SELECT r.id, r.role_code, r.role_name, r.description, r.is_builtin,
               r.permissions, r.created_at, r.updated_at,
               (
                   SELECT COUNT(DISTINCT ur.user_id)
                   FROM tb_iam_user_roles ur
                   WHERE ur.role_code = r.role_code
               ) AS bound_user_count
        FROM tb_iam_roles r
        ORDER BY r.is_builtin DESC, r.created_at ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| RoleItem {
                id: r.0,
                role_code: r.1,
                role_name: r.2,
                description: r.3,
                is_builtin: r.4,
                permissions: serde_json::from_value(r.5).unwrap_or_default(),
                created_at: r.6,
                updated_at: r.7,
                bound_user_count: r.8,
            })
            .collect(),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/roles",
    request_body = CreateRoleRequest,
    responses((status = 200, body = RoleItem))
)]
pub async fn create_role(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateRoleRequest>,
) -> ApiResult<Json<RoleItem>> {
    user.require_perm(PERM_IAM_ROLE_CREATE)?;
    let code = req.role_code.trim().to_uppercase();
    let name = req.role_name.trim();
    if code.is_empty()
        || code.len() > 64
        || !code
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
    {
        return Err(ApiError(AppError::Validation(
            "角色编码仅支持大写字母、数字与下划线，且长度 1~64 位".to_owned(),
        )));
    }
    if name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "角色名称不能为空".to_owned(),
        )));
    }
    let permissions = sanitize_permissions(&req.permissions)?;
    if !user.is_admin() {
        for perm in &permissions {
            if !user.permissions.contains(perm) {
                return Err(ApiError(AppError::Forbidden(format!(
                    "防提权保护：不能为角色授予当前账号自身未拥有的权限 ({perm})"
                ))));
            }
        }
    }
    let perms_json = serde_json::to_value(&permissions)
        .map_err(|e| ApiError(AppError::Internal(format!("序列化权限失败: {e}"))))?;

    let id = Uuid::now_v7();
    let now = Utc::now();
    sqlx::query(
        r#"
        INSERT INTO tb_iam_roles (id, role_code, role_name, description, is_builtin, permissions, created_at, updated_at)
        VALUES ($1, $2, $3, $4, FALSE, $5, $6, $6)
        "#,
    )
    .bind(id)
    .bind(&code)
    .bind(name)
    .bind(&req.description)
    .bind(&perms_json)
    .bind(now)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "ROLE_CREATE",
        "ROLE",
        Some(id.to_string()),
        None,
        Some(
            serde_json::json!({ "role_code": code, "role_name": name, "permissions": permissions }),
        ),
    )
    .await;

    Ok(Json(RoleItem {
        id,
        role_code: code,
        role_name: name.to_owned(),
        description: req.description,
        is_builtin: false,
        permissions,
        bound_user_count: 0,
        created_at: now,
        updated_at: now,
    }))
}

#[utoipa::path(
    put,
    path = "/api/v1/roles/{id}",
    request_body = UpdateRoleRequest,
    responses((status = 200))
)]
pub async fn update_role(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateRoleRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_ROLE_UPDATE)?;
    let name = req.role_name.trim();
    if name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "角色名称不能为空".to_owned(),
        )));
    }

    let existing: Option<(String, bool)> =
        sqlx::query_as("SELECT role_code, is_builtin FROM tb_iam_roles WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;
    let Some((role_code, _is_builtin)) = existing else {
        return Err(ApiError(AppError::NotFound("角色不存在".to_owned())));
    };

    // 防自锁与防提权保护：仅 ADMIN 可编辑 ADMIN 角色，非 ADMIN 不得授予超出自身权限集的权限码
    let permissions = if role_code == ROLE_ADMIN {
        if !user.is_admin() {
            return Err(ApiError(AppError::Forbidden(
                "仅系统管理员（ADMIN）可修改内置超级管理员角色".to_owned(),
            )));
        }
        ALL_PERMISSIONS.iter().map(|s| (*s).to_owned()).collect()
    } else {
        let clean = sanitize_permissions(&req.permissions)?;
        if !user.is_admin() {
            for perm in &clean {
                if !user.permissions.contains(perm) {
                    return Err(ApiError(AppError::Forbidden(format!(
                        "防提权保护：不能为角色授予当前账号自身未拥有的权限 ({perm})"
                    ))));
                }
            }
        }
        clean
    };
    let perms_json = serde_json::to_value(&permissions)
        .map_err(|e| ApiError(AppError::Internal(format!("序列化权限失败: {e}"))))?;

    sqlx::query(
        "UPDATE tb_iam_roles SET role_name = $1, description = $2, permissions = $3, updated_at = NOW() WHERE id = $4",
    )
    .bind(name)
    .bind(&req.description)
    .bind(&perms_json)
    .bind(id)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "ROLE_UPDATE",
        "ROLE",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "role_code": role_code, "role_name": name, "permissions": permissions })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/roles/{id}", responses((status = 200)))]
pub async fn delete_role(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_IAM_ROLE_DELETE)?;
    let existing: Option<(String, bool)> =
        sqlx::query_as("SELECT role_code, is_builtin FROM tb_iam_roles WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;
    let Some((role_code, is_builtin)) = existing else {
        return Err(ApiError(AppError::NotFound("角色不存在".to_owned())));
    };
    if is_builtin {
        return Err(ApiError(AppError::Forbidden(
            "系统内置角色不允许删除".to_owned(),
        )));
    }

    // 应用层引用检查（无物理外键铁律，同时检查多角色关联表与主表）
    let (bound_count,): (i64,) = sqlx::query_as(
        r#"
        SELECT COUNT(DISTINCT u.id)
        FROM tb_iam_users u
        LEFT JOIN tb_iam_user_roles ur ON ur.user_id = u.id
        WHERE u.role_code = $1 OR ur.role_code = $1
        "#,
    )
    .bind(&role_code)
    .fetch_one(&state.pool)
    .await?;
    if bound_count > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该角色仍有 {bound_count} 名用户在使用，请先调整对应用户角色后再删除"
        ))));
    }

    sqlx::query("DELETE FROM tb_iam_roles WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?;

    record_change_log(
        &state.pool,
        &user,
        "ROLE_DELETE",
        "ROLE",
        Some(id.to_string()),
        Some(serde_json::json!({ "role_code": role_code })),
        None,
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}
