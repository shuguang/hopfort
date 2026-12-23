//! 资产分组树 CRUD（支持无限级目录与删除前引用检查）。

use axum::Json;
use axum::extract::{Path, State};
use hopfort_types::{
    AppError, PERM_ASSET_GROUP_CREATE, PERM_ASSET_GROUP_DELETE, PERM_ASSET_GROUP_UPDATE,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

#[derive(Debug, Serialize, ToSchema)]
pub struct AssetGroupItem {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub path_ids: Vec<Uuid>,
    pub group_name: String,
    pub sort_order: i32,
    pub asset_count: i64,
    pub child_count: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateAssetGroupRequest {
    pub parent_id: Option<Uuid>,
    pub group_name: String,
    pub sort_order: Option<i32>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateAssetGroupRequest {
    pub group_name: String,
    pub sort_order: Option<i32>,
    /// 目标上级分组 ID（与 `move_to_root` 配合支持调整分组归属并自动级联更新子树路径）
    pub parent_id: Option<Uuid>,
    /// 显式移至顶级分组（`parent_id = NULL`）
    pub move_to_root: Option<bool>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReorderAssetGroupsRequest {
    /// 按目标顺序排列的同级分组 ID 列表
    pub ordered_ids: Vec<Uuid>,
}


#[utoipa::path(get, path = "/api/v1/asset-groups", responses((status = 200, body = [AssetGroupItem])))]
pub async fn list_asset_groups(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<AssetGroupItem>>> {
    user.require_any_perm(&[
        hopfort_types::PERM_ASSET_HOST_READ,
        hopfort_types::PERM_POLICY_ACCESS_READ,
        hopfort_types::PERM_POLICY_CMD_FILTER_READ,
        hopfort_types::PERM_POLICY_INSPECT_READ,
    ])?;
    type RawGroup = (Uuid, Option<Uuid>, Vec<Uuid>, String, i32, i64, i64);
    let rows: Vec<RawGroup> = sqlx::query_as(
        r#"
        SELECT g.id, g.parent_id, g.path_ids, g.group_name, g.sort_order,
               (SELECT COUNT(*) FROM tb_assets a WHERE a.group_id = g.id) AS asset_count,
               (SELECT COUNT(*) FROM tb_asset_groups c WHERE c.parent_id = g.id) AS child_count
        FROM tb_asset_groups g
        ORDER BY g.sort_order ASC, g.id ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| AssetGroupItem {
                id: r.0,
                parent_id: r.1,
                path_ids: r.2,
                group_name: r.3,
                sort_order: r.4,
                asset_count: r.5,
                child_count: r.6,
            })
            .collect(),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/asset-groups",
    request_body = CreateAssetGroupRequest,
    responses((status = 200, body = AssetGroupItem))
)]
pub async fn create_asset_group(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateAssetGroupRequest>,
) -> ApiResult<Json<AssetGroupItem>> {
    user.require_perm(PERM_ASSET_GROUP_CREATE)?;
    let group_name = req.group_name.trim();
    if group_name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "分组名称不能为空".to_owned(),
        )));
    }

    let id = Uuid::now_v7();
    let mut path_ids = if let Some(pid) = req.parent_id {
        let parent: Option<(Vec<Uuid>,)> =
            sqlx::query_as("SELECT path_ids FROM tb_asset_groups WHERE id = $1")
                .bind(pid)
                .fetch_optional(&state.pool)
                .await?;
        let Some((p,)) = parent else {
            return Err(ApiError(AppError::NotFound("父分组不存在".to_owned())));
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
                "SELECT COALESCE(MAX(sort_order), 0) + 10 FROM tb_asset_groups WHERE parent_id IS NOT DISTINCT FROM $1",
            )
            .bind(req.parent_id)
            .fetch_one(&state.pool)
            .await?
        }
    };
    sqlx::query(
        "INSERT INTO tb_asset_groups (id, parent_id, path_ids, group_name, sort_order) VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(id)
    .bind(req.parent_id)
    .bind(&path_ids)
    .bind(group_name)
    .bind(sort_order)
    .execute(&state.pool)
    .await?;

    let item = AssetGroupItem {
        id,
        parent_id: req.parent_id,
        path_ids,
        group_name: group_name.to_owned(),
        sort_order,
        asset_count: 0,
        child_count: 0,
    };
    record_change_log(
        &state.pool,
        &user,
        "ASSET_GROUP_CREATE",
        "ASSET_GROUP",
        Some(id.to_string()),
        None,
        serde_json::to_value(&item).ok(),
    )
    .await;
    Ok(Json(item))
}

#[utoipa::path(
    put,
    path = "/api/v1/asset-groups/{id}",
    request_body = UpdateAssetGroupRequest,
    responses((status = 200))
)]
pub async fn update_asset_group(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateAssetGroupRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_GROUP_UPDATE)?;
    let group_name = req.group_name.trim();
    if group_name.is_empty() {
        return Err(ApiError(AppError::Validation(
            "分组名称不能为空".to_owned(),
        )));
    }

    let mut tx = state.pool.begin().await?;
    let current: Option<(Option<Uuid>, Vec<Uuid>)> =
        sqlx::query_as("SELECT parent_id, path_ids FROM tb_asset_groups WHERE id = $1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    let Some((old_parent_id, old_path_ids)) = current else {
        return Err(ApiError(AppError::NotFound("资产分组不存在".to_owned())));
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
                "不能将分组移动到自身下级".to_owned(),
            )));
        }
        let mut new_path_ids = if let Some(pid) = new_parent_id {
            let parent_row: Option<(Vec<Uuid>,)> =
                sqlx::query_as("SELECT path_ids FROM tb_asset_groups WHERE id = $1")
                    .bind(pid)
                    .fetch_optional(&mut *tx)
                    .await?;
            let Some((parent_path,)) = parent_row else {
                return Err(ApiError(AppError::NotFound("目标上级分组不存在".to_owned())));
            };
            if parent_path.contains(&id) {
                return Err(ApiError(AppError::Validation(
                    "不能将分组移动到其自身子分组下".to_owned(),
                )));
            }
            parent_path
        } else {
            Vec::new()
        };
        new_path_ids.push(id);

        sqlx::query(
            "UPDATE tb_asset_groups SET group_name = $1, sort_order = COALESCE($2, sort_order), parent_id = $3, path_ids = $4 WHERE id = $5",
        )
        .bind(group_name)
        .bind(req.sort_order)
        .bind(new_parent_id)
        .bind(&new_path_ids)
        .bind(id)
        .execute(&mut *tx)
        .await?;

        // 级联更新该分组下所有后代子分组的物化路径
        let slice_start = (old_path_ids.len() + 1) as i32;
        sqlx::query(
            "UPDATE tb_asset_groups SET path_ids = array_cat($1::uuid[], path_ids[$2:]) WHERE $3 = ANY(path_ids) AND id <> $3",
        )
        .bind(&new_path_ids)
        .bind(slice_start)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query(
            "UPDATE tb_asset_groups SET group_name = $1, sort_order = COALESCE($2, sort_order) WHERE id = $3",
        )
        .bind(group_name)
        .bind(req.sort_order)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    record_change_log(
        &state.pool,
        &user,
        "ASSET_GROUP_UPDATE",
        "ASSET_GROUP",
        Some(id.to_string()),
        None,
        Some(serde_json::json!({ "group_name": req.group_name })),
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/asset-groups/{id}", responses((status = 200)))]
pub async fn delete_asset_group(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_GROUP_DELETE)?;

    let (child_cnt,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM tb_asset_groups WHERE parent_id = $1")
            .bind(id)
            .fetch_one(&state.pool)
            .await?;
    if child_cnt > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该分组下存在 {child_cnt} 个子分组，请先移除子分组"
        ))));
    }

    let (asset_cnt,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tb_assets WHERE group_id = $1")
        .bind(id)
        .fetch_one(&state.pool)
        .await?;
    if asset_cnt > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该分组下存在 {asset_cnt} 台主机资产，请先迁移资产"
        ))));
    }

    let (pol_refs,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_pol_access_policies WHERE $1 = ANY(target_asset_group_ids)",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await?;
    let (acl_refs,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_pol_cmd_acls WHERE $1 = ANY(target_asset_group_ids)",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await?;
    if pol_refs > 0 || acl_refs > 0 {
        return Err(ApiError(AppError::Conflict(format!(
            "该资产分组仍被 {pol_refs} 条访问授权策略和 {acl_refs} 条命令策略引用，请先调整策略后再删除"
        ))));
    }

    let affected = sqlx::query("DELETE FROM tb_asset_groups WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError(AppError::NotFound("资产分组不存在".to_owned())));
    }

    record_change_log(
        &state.pool,
        &user,
        "ASSET_GROUP_DELETE",
        "ASSET_GROUP",
        Some(id.to_string()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(
    put,
    path = "/api/v1/asset-groups/reorder",
    request_body = ReorderAssetGroupsRequest,
    responses((status = 200))
)]
pub async fn reorder_asset_groups(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<ReorderAssetGroupsRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_ASSET_GROUP_UPDATE)?;
    if req.ordered_ids.is_empty() {
        return Ok(Json(serde_json::json!({ "updated": 0 })));
    }

    let mut tx = state.pool.begin().await?;
    let mut updated: u64 = 0;
    for (idx, group_id) in req.ordered_ids.iter().enumerate() {
        let weight = ((idx as i32) + 1) * 10;
        updated += sqlx::query("UPDATE tb_asset_groups SET sort_order = $1 WHERE id = $2")
            .bind(weight)
            .bind(group_id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    }
    tx.commit().await?;

    record_change_log(
        &state.pool,
        &user,
        "ASSET_GROUP_REORDER",
        "ASSET_GROUP",
        None,
        None,
        Some(serde_json::json!({ "count": updated })),
    )
    .await;

    Ok(Json(serde_json::json!({ "updated": updated })))
}

