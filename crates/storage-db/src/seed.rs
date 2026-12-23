//! 幂等初始化默认根部门、管理员、默认资产分组与系统设置。

use hopfort_types::{
    DEFAULT_AUDIT_LOG_RETENTION_DAYS, DEFAULT_PASSWORD_MIN_LEN, DEFAULT_RECORDING_DIR,
    DEFAULT_RECORDING_RETENTION_DAYS, DEFAULT_SESSION_IDLE_TIMEOUT_SECS, RoleCode,
    SETTING_SITE_CONFIG, SETTING_STORAGE_CONFIG, SETTING_WATERMARK_CONFIG,
};
use serde_json::json;
use sqlx::PgPool;
use tracing::info;
use uuid::Uuid;

use crate::DbError;

const DEFAULT_ROOT_DEPT_NAME: &str = "默认部门";
const DEFAULT_ROOT_ASSET_GROUP_NAME: &str = "默认分组";
const DEFAULT_ADMIN_DISPLAY_NAME: &str = "系统管理员";

pub struct SeedConfig<'a> {
    pub admin_username: &'a str,
    pub admin_password_hash: &'a str,
}

#[derive(Debug, Clone)]
pub struct SeedReport {
    pub root_dept_id: Uuid,
    pub root_asset_group_id: Uuid,
    pub admin_created: bool,
}

/// 幂等写入初始基础数据；重复调用不会产生重复记录。
pub async fn seed_defaults(pool: &PgPool, cfg: &SeedConfig<'_>) -> Result<SeedReport, DbError> {
    let mut tx = pool.begin().await?;

    // 1. 默认根部门
    let existing_dept: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM tb_iam_depts WHERE parent_id IS NULL ORDER BY sort_order ASC, created_at ASC LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?;

    let root_dept_id = match existing_dept {
        Some((id,)) => id,
        None => {
            let id = Uuid::now_v7();
            sqlx::query(
                "INSERT INTO tb_iam_depts (id, parent_id, path_ids, dept_name, sort_order) VALUES ($1, NULL, $2, $3, 0)",
            )
            .bind(id)
            .bind(vec![id])
            .bind(DEFAULT_ROOT_DEPT_NAME)
            .execute(&mut *tx)
            .await?;
            info!(dept_id = %id, "seeded default root department");
            id
        }
    };

    // 2. 默认内置管理员（仅在不存在 ADMIN 账号时创建）
    let existing_admin: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM tb_iam_users WHERE role_code = $1 LIMIT 1")
            .bind(RoleCode::Admin.as_str())
            .fetch_optional(&mut *tx)
            .await?;

    let admin_created = if existing_admin.is_none() {
        let admin_id = Uuid::now_v7();
        sqlx::query(
            r#"
            INSERT INTO tb_iam_users (
                id, username, display_name, dept_id, role_code, password_hash
            ) VALUES ($1, $2, $3, $4, $5, $6)
            "#,
        )
        .bind(admin_id)
        .bind(cfg.admin_username)
        .bind(DEFAULT_ADMIN_DISPLAY_NAME)
        .bind(root_dept_id)
        .bind(RoleCode::Admin.as_str())
        .bind(cfg.admin_password_hash)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO tb_iam_user_roles (user_id, role_code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(admin_id)
        .bind(RoleCode::Admin.as_str())
        .execute(&mut *tx)
        .await?;
        info!(admin_id = %admin_id, username = %cfg.admin_username, "seeded initial admin user");
        true
    } else {
        false
    };

    // 3. 默认根资产分组
    let existing_group: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM tb_asset_groups WHERE parent_id IS NULL ORDER BY sort_order ASC LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?;

    let root_asset_group_id = match existing_group {
        Some((id,)) => id,
        None => {
            let id = Uuid::now_v7();
            sqlx::query(
                "INSERT INTO tb_asset_groups (id, parent_id, path_ids, group_name, sort_order) VALUES ($1, NULL, $2, $3, 0)",
            )
            .bind(id)
            .bind(vec![id])
            .bind(DEFAULT_ROOT_ASSET_GROUP_NAME)
            .execute(&mut *tx)
            .await?;
            info!(group_id = %id, "seeded default root asset group");
            id
        }
    };

    // 4. 默认系统设置（ON CONFLICT DO NOTHING 保证幂等）
    let default_settings = [
        (
            SETTING_SITE_CONFIG,
            json!({
                "site_name": "HopFort",
                "session_idle_timeout_secs": DEFAULT_SESSION_IDLE_TIMEOUT_SECS,
                "password_min_len": DEFAULT_PASSWORD_MIN_LEN
            }),
        ),
        (
            SETTING_STORAGE_CONFIG,
            json!({
                "recording_dir": DEFAULT_RECORDING_DIR,
                "retention_days": DEFAULT_RECORDING_RETENTION_DAYS,
                "audit_log_retention_days": DEFAULT_AUDIT_LOG_RETENTION_DAYS
            }),
        ),
        (
            SETTING_WATERMARK_CONFIG,
            json!({
                "enabled": true,
                "show_username": true,
                "show_client_ip": true,
                "show_timestamp": true,
                "show_session_code": true
            }),
        ),
    ];

    for (key, value) in default_settings {
        sqlx::query(
            "INSERT INTO tb_sys_settings (setting_key, value_json) VALUES ($1, $2) ON CONFLICT (setting_key) DO NOTHING",
        )
        .bind(key)
        .bind(value)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    Ok(SeedReport {
        root_dept_id,
        root_asset_group_id,
        admin_created,
    })
}
