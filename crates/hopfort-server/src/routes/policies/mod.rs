//! 授权与访问控制路由聚合：
//! - 个人工作台已授权资产与分组树
//! - 五元组访问授权策略（`access_policies`）
//! - 命令规则库与演练沙箱（`cmd_filters`）
//! - 分级命令管控 ACL（`cmd_acls`）
//! - 内置合规命令基线模板包（`cmd_templates`）
//! - 双向权限反查

pub mod access_policies;
pub mod cmd_acls;
pub mod cmd_filters;
pub mod cmd_templates;

pub use access_policies::*;
pub use cmd_acls::*;
pub use cmd_filters::*;
pub use cmd_templates::*;

use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use hopfort_types::PERM_POLICY_INSPECT_READ;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::policy_eval::{
    AssetUserGrant, UserAssetGrant, list_grants_for_asset, list_grants_for_user,
};
use crate::routes::pagination::normalize_page;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/workbench/assets", get(my_authorized_assets))
        .route("/workbench/assets/page", get(my_authorized_assets_page))
        .route("/workbench/asset-groups", get(workbench_asset_groups))
        .route(
            "/policies/cmd-groups",
            get(list_cmd_groups).post(create_cmd_group),
        )
        .route(
            "/policies/cmd-groups/{id}",
            put(update_cmd_group).delete(delete_cmd_group),
        )
        .route(
            "/policies/cmd-groups/{id}/rules",
            get(list_cmd_rules).post(create_cmd_rule),
        )
        .route(
            "/policies/cmd-rules/{id}",
            put(update_cmd_rule).delete(delete_cmd_rule),
        )
        .route("/policies/cmd-rules/dry-run", post(dry_run_cmd_rules))
        .route("/policies/cmd-acls", get(list_cmd_acls).post(create_cmd_acl))
        .route("/policies/cmd-acls/page", get(list_cmd_acls_page))
        .route(
            "/policies/cmd-acls/{id}",
            put(update_cmd_acl).delete(delete_cmd_acl),
        )
        .route("/policies/cmd-templates", get(list_cmd_templates))
        .route("/policies/cmd-templates/import", post(import_cmd_templates))
        .route(
            "/policies/access",
            get(list_access_policies).post(create_access_policy),
        )
        .route("/policies/access/page", get(list_access_policies_page))
        .route(
            "/policies/access/{id}",
            put(update_access_policy).delete(delete_access_policy),
        )
        .route("/policies/inspect/user/{user_id}", get(inspect_user_grants))
        .route(
            "/policies/inspect/asset/{asset_id}",
            get(inspect_asset_grants),
        )
}

#[derive(Debug, Serialize)]
pub struct WorkbenchAssetGroupNode {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub path_ids: Vec<Uuid>,
    pub group_name: String,
    pub sort_order: i32,
}

#[derive(Debug, Default, Deserialize)]
pub struct WorkbenchAssetsPageQuery {
    pub q: Option<String>,
    pub group_id: Option<Uuid>,
    pub protocol: Option<String>,
    pub favorites_only: Option<bool>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct WorkbenchAssetsPageResponse {
    pub items: Vec<UserAssetGrant>,
    pub total: i64,
    pub total_all: i64,
    pub favorite_count: i64,
    pub ssh_count: i64,
    pub rdp_count: i64,
    pub page: u32,
    pub page_size: u32,
    pub group_counts: HashMap<Uuid, i64>,
}

pub async fn my_authorized_assets_page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<WorkbenchAssetsPageQuery>,
) -> ApiResult<Json<WorkbenchAssetsPageResponse>> {
    user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    let (page, page_size, limit, offset) = normalize_page(q.page, q.page_size);
    let grants = list_grants_for_user(&state.pool, user.user_id).await?;
    let total_all = grants.len() as i64;
    let ssh_count = grants.iter().filter(|g| g.protocol == "SSH").count() as i64;
    let rdp_count = grants.iter().filter(|g| g.protocol == "RDP").count() as i64;

    let fav_ids: std::collections::HashSet<Uuid> = sqlx::query_scalar(
        "SELECT asset_id FROM tb_user_favorites WHERE user_id = $1",
    )
    .bind(user.user_id)
    .fetch_all(&state.pool)
    .await?
    .into_iter()
    .collect();
    let favorite_count = grants
        .iter()
        .filter(|g| fav_ids.contains(&g.asset_id))
        .count() as i64;

    // 统计各资产分组及其祖先节点的授权资产数
    let group_paths: HashMap<Uuid, Vec<Uuid>> = sqlx::query_as::<_, (Uuid, Vec<Uuid>)>(
        "SELECT id, path_ids FROM tb_asset_groups",
    )
    .fetch_all(&state.pool)
    .await?
    .into_iter()
    .collect();
    let mut group_counts: HashMap<Uuid, i64> = HashMap::new();
    for g in &grants {
        if let Some(path) = group_paths.get(&g.group_id) {
            for &pid in path {
                *group_counts.entry(pid).or_insert(0) += 1;
            }
        }
    }

    let q_lower = q
        .q
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let proto_filter = q
        .protocol
        .as_deref()
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| matches!(s.as_str(), "SSH" | "RDP" | "VNC" | "TELNET"));
    let fav_only = q.favorites_only.unwrap_or(false);

    let mut filtered: Vec<UserAssetGrant> = grants
        .into_iter()
        .filter(|g| {
            if fav_only && !fav_ids.contains(&g.asset_id) {
                return false;
            }
            if let Some(target_gid) = q.group_id {
                let in_group = group_paths
                    .get(&g.group_id)
                    .map(|p| p.contains(&target_gid))
                    .unwrap_or(false);
                if !in_group {
                    return false;
                }
            }
            if let Some(ref proto) = proto_filter
                && g.protocol != proto.as_str()
            {
                return false;
            }
            if let Some(ref kw) = q_lower {
                let hit = g.asset_name.to_lowercase().contains(kw)
                    || g.address.to_lowercase().contains(kw)
                    || g.os_type.to_lowercase().contains(kw)
                    || g.allowed_accounts.iter().any(|a| a.to_lowercase().contains(kw));
                if !hit {
                    return false;
                }
            }
            true
        })
        .collect();

    // 收藏置顶
    filtered.sort_by_key(|g| !fav_ids.contains(&g.asset_id));

    let total = filtered.len() as i64;
    let start = (offset as usize).min(filtered.len());
    let end = start.saturating_add(limit as usize).min(filtered.len());
    let items = filtered[start..end].to_vec();

    Ok(Json(WorkbenchAssetsPageResponse {
        items,
        total,
        total_all,
        favorite_count,
        ssh_count,
        rdp_count,
        page,
        page_size,
        group_counts,
    }))
}

#[utoipa::path(get, path = "/api/v1/workbench/assets", responses((status = 200, body = [UserAssetGrant])))]
pub async fn my_authorized_assets(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<UserAssetGrant>>> {
    user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    let grants = list_grants_for_user(&state.pool, user.user_id).await?;
    Ok(Json(grants))
}

/// 返回资产分组树节点（供工作台与 Web 运维台渲染无限级目录树，需具备工作台访问权限）。
pub async fn workbench_asset_groups(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<WorkbenchAssetGroupNode>>> {
    user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    type GroupNodeRow = (Uuid, Option<Uuid>, Vec<Uuid>, String, i32);
    let rows: Vec<GroupNodeRow> = sqlx::query_as(
        "SELECT id, parent_id, path_ids, group_name, sort_order FROM tb_asset_groups ORDER BY sort_order ASC, group_name ASC",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(
                |(id, parent_id, path_ids, group_name, sort_order)| WorkbenchAssetGroupNode {
                    id,
                    parent_id,
                    path_ids,
                    group_name,
                    sort_order,
                },
            )
            .collect(),
    ))
}

#[utoipa::path(get, path = "/api/v1/policies/inspect/user/{user_id}", responses((status = 200, body = [UserAssetGrant])))]
pub async fn inspect_user_grants(
    State(state): State<AppState>,
    user: AuthUser,
    Path(user_id): Path<Uuid>,
) -> ApiResult<Json<Vec<UserAssetGrant>>> {
    user.require_perm(PERM_POLICY_INSPECT_READ)?;
    Ok(Json(list_grants_for_user(&state.pool, user_id).await?))
}

#[utoipa::path(get, path = "/api/v1/policies/inspect/asset/{asset_id}", responses((status = 200, body = [AssetUserGrant])))]
pub async fn inspect_asset_grants(
    State(state): State<AppState>,
    user: AuthUser,
    Path(asset_id): Path<Uuid>,
) -> ApiResult<Json<Vec<AssetUserGrant>>> {
    user.require_perm(PERM_POLICY_INSPECT_READ)?;
    Ok(Json(list_grants_for_asset(&state.pool, asset_id).await?))
}

