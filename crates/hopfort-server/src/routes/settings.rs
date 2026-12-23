//! 系统设置、个人收藏夹与运营概览看板统计（IP 黑白名单已独立拆分至 `routes::ip_rules`）。

use std::collections::HashMap;
use std::net::SocketAddr;

use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use hopfort_types::{
    AppError, DEFAULT_LOCK_DURATION_SECS, DEFAULT_LOGIN_IDLE_TIMEOUT_MINS,
    DEFAULT_LOGIN_SESSION_TTL_HOURS, DEFAULT_MAX_LOGIN_FAILS,
    DEFAULT_MAX_LOGIN_SESSIONS_PER_USER, DEFAULT_PASSWORD_EXPIRY_WARN_DAYS,
    DEFAULT_PASSWORD_MAX_AGE_DAYS, PERM_DASHBOARD_READ, PERM_SETTING_SYSTEM_UPDATE,
    SETTING_BACKUP_CONFIG, SETTING_RDP_CONFIG, SETTING_SITE_CONFIG, SETTING_SSH_CONFIG,
    SETTING_SSH_GATEWAY_CONFIG, SETTING_STORAGE_CONFIG, SETTING_WATERMARK_CONFIG,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::{AuthUser, extract_client_ip, require_mfa_stepup};
use crate::error::{ApiError, ApiResult};
use crate::scheduler::ScheduledTaskSnapshot;
use crate::state::{AppState, SshGatewayConfig};
use crate::version_check::VersionCheckResponse;

const ALLOWED_SETTING_KEYS: &[&str] = &[
    SETTING_SITE_CONFIG,
    SETTING_STORAGE_CONFIG,
    SETTING_WATERMARK_CONFIG,
    SETTING_SSH_CONFIG,
    SETTING_SSH_GATEWAY_CONFIG,
    SETTING_RDP_CONFIG,
    SETTING_BACKUP_CONFIG,
];

/// 系统全局安全基线配置（收敛于 `site_config`，前后端零硬编码）。
#[derive(Debug, Clone, Copy)]
pub struct SecurityBaselineConfig {
    pub mfa_force_global: bool,
    pub mfa_stepup_enabled: bool,
    pub max_login_fails: i32,
    pub lock_duration_mins: u64,
    pub login_session_ttl_hours: u64,
    pub login_idle_timeout_mins: u64,
    pub max_login_sessions_per_user: usize,
    pub login_session_kick_oldest: bool,
    pub password_max_age_days: u64,
    pub password_expiry_warn_days: u64,
}

impl Default for SecurityBaselineConfig {
    fn default() -> Self {
        Self {
            mfa_force_global: false,
            mfa_stepup_enabled: true,
            max_login_fails: DEFAULT_MAX_LOGIN_FAILS,
            lock_duration_mins: DEFAULT_LOCK_DURATION_SECS / 60,
            login_session_ttl_hours: u64::from(DEFAULT_LOGIN_SESSION_TTL_HOURS),
            login_idle_timeout_mins: u64::from(DEFAULT_LOGIN_IDLE_TIMEOUT_MINS),
            max_login_sessions_per_user: DEFAULT_MAX_LOGIN_SESSIONS_PER_USER as usize,
            login_session_kick_oldest: true,
            password_max_age_days: u64::from(DEFAULT_PASSWORD_MAX_AGE_DAYS),
            password_expiry_warn_days: u64::from(DEFAULT_PASSWORD_EXPIRY_WARN_DAYS),
        }
    }
}

/// 读取全局安全基线配置（全局 OTP 强制开关、敏感操作二次验证、登录锁定、会话有效期/并发数、密码有效期）。
pub async fn load_security_baseline(pool: &sqlx::PgPool) -> SecurityBaselineConfig {
    let row: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_SITE_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    let Some((v,)) = row else {
        return SecurityBaselineConfig::default();
    };
    let d = SecurityBaselineConfig::default();
    SecurityBaselineConfig {
        mfa_force_global: v
            .get("mfa_force_global")
            .and_then(Value::as_bool)
            .unwrap_or(d.mfa_force_global),
        mfa_stepup_enabled: v
            .get("mfa_stepup_enabled")
            .and_then(Value::as_bool)
            .unwrap_or(d.mfa_stepup_enabled),
        max_login_fails: v
            .get("max_login_fails")
            .and_then(Value::as_i64)
            .map(|n| n.clamp(0, 50) as i32)
            .unwrap_or(d.max_login_fails),
        lock_duration_mins: v
            .get("lock_duration_mins")
            .and_then(Value::as_u64)
            .map(|n| n.clamp(1, 1440))
            .unwrap_or(d.lock_duration_mins),
        login_session_ttl_hours: v
            .get("login_session_ttl_hours")
            .and_then(Value::as_u64)
            .map(|n| n.clamp(1, 720))
            .unwrap_or(d.login_session_ttl_hours),
        login_idle_timeout_mins: v
            .get("login_idle_timeout_mins")
            .and_then(Value::as_u64)
            .map(|n| n.min(1440))
            .unwrap_or(d.login_idle_timeout_mins),
        max_login_sessions_per_user: v
            .get("max_login_sessions_per_user")
            .and_then(Value::as_u64)
            .map(|n| n.min(50) as usize)
            .unwrap_or(d.max_login_sessions_per_user),
        login_session_kick_oldest: v
            .get("login_session_kick_oldest")
            .and_then(Value::as_bool)
            .unwrap_or(d.login_session_kick_oldest),
        password_max_age_days: v
            .get("password_max_age_days")
            .and_then(Value::as_u64)
            .map(|n| n.min(3650))
            .unwrap_or(d.password_max_age_days),
        password_expiry_warn_days: v
            .get("password_expiry_warn_days")
            .and_then(Value::as_u64)
            .map(|n| n.clamp(1, 90))
            .unwrap_or(d.password_expiry_warn_days),
    }
}

/// 解析 `ssh_gateway_config` JSON 为强类型配置（对长度与空白做安全规范化）。
pub fn parse_ssh_gateway_config(v: &Value) -> SshGatewayConfig {
    let d = SshGatewayConfig::default();
    let login_banner = v
        .get("login_banner")
        .and_then(Value::as_str)
        .map(|s| s.trim_end().chars().take(2000).collect::<String>())
        .unwrap_or(d.login_banner);
    let forward_allowed_targets = v
        .get("forward_allowed_targets")
        .and_then(Value::as_str)
        .map(|s| s.trim().chars().take(2000).collect::<String>())
        .unwrap_or(d.forward_allowed_targets);
    SshGatewayConfig {
        enabled: v.get("enabled").and_then(Value::as_bool).unwrap_or(d.enabled),
        disable_password_auth: v
            .get("disable_password_auth")
            .and_then(Value::as_bool)
            .unwrap_or(d.disable_password_auth),
        login_banner,
        allow_port_forwarding: v
            .get("allow_port_forwarding")
            .and_then(Value::as_bool)
            .unwrap_or(d.allow_port_forwarding),
        forward_allowed_targets,
    }
}

/// 读取系统配置的原生 SSH / SFTP 网关（`:2222`）配置；若未配置独立键则平滑回退兼容 `site_config.native_ssh_enabled`。
pub async fn load_ssh_gateway_config(pool: &sqlx::PgPool) -> SshGatewayConfig {
    let row: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_SSH_GATEWAY_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    if let Some((v,)) = row {
        return parse_ssh_gateway_config(&v);
    }

    let legacy_enabled: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_SITE_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    let mut cfg = SshGatewayConfig::default();
    if let Some((v,)) = legacy_enabled
        && let Some(b) = v.get("native_ssh_enabled").and_then(Value::as_bool)
    {
        cfg.enabled = b;
    }
    cfg
}

/// 读取系统配置的会话空闲超时秒数（`site_config.session_idle_timeout_secs`）。
/// 返回 `0` 表示管理员显式关闭空闲超时；非零时最低保护为 `MIN_SESSION_IDLE_TIMEOUT_SECS`（60 秒）。
pub async fn load_session_idle_timeout_secs(pool: &sqlx::PgPool) -> u64 {
    let row: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(hopfort_types::SETTING_SITE_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    match row.and_then(|(v,)| v.get("session_idle_timeout_secs").and_then(Value::as_u64)) {
        Some(0) => 0,
        Some(secs) => secs.max(hopfort_types::MIN_SESSION_IDLE_TIMEOUT_SECS),
        None => hopfort_types::DEFAULT_SESSION_IDLE_TIMEOUT_SECS,
    }
}

/// 系统密码安全策略（`site_config.password_min_len` + `site_config.password_require_complex`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PasswordPolicy {
    pub min_len: usize,
    pub require_complex: bool,
}

/// 标准 QWERTY 键盘行（用于检测 4 位及以上连续键盘路径）。
const QWERTY_ROWS: &[&str] = &["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"];

/// 检测密码中是否包含 4 位及以上连续重复、递增/递减字符或键盘相邻路径。
fn has_weak_sequence(password: &str) -> bool {
    let chars: Vec<char> = password.to_ascii_lowercase().chars().collect();
    if chars.len() < 4 {
        return false;
    }
    for win in chars.windows(4) {
        // 1. 连续 4 位相同字符（如 aaaa / 1111）
        if win[0] == win[1] && win[1] == win[2] && win[2] == win[3] {
            return true;
        }
        // 2. 连续 4 位 ASCII 字母或数字递增/递减（如 1234 / 4321 / abcd / dcba）
        if win.iter().all(char::is_ascii_alphanumeric) {
            let b0 = win[0] as i32;
            let b1 = win[1] as i32;
            let b2 = win[2] as i32;
            let b3 = win[3] as i32;
            if (b1 - b0 == 1 && b2 - b1 == 1 && b3 - b2 == 1)
                || (b1 - b0 == -1 && b2 - b1 == -1 && b3 - b2 == -1)
            {
                return true;
            }
        }
        // 3. 连续 4 位 QWERTY 键盘横向正/反向相邻路径（如 qwer / asdf / zxcv）
        let s: String = win.iter().collect();
        let rev: String = win.iter().rev().collect();
        if QWERTY_ROWS
            .iter()
            .any(|row| row.contains(&s) || row.contains(&rev))
        {
            return true;
        }
    }
    false
}

/// 读取系统配置的密码安全策略。
pub async fn load_password_policy(pool: &sqlx::PgPool) -> PasswordPolicy {
    let row: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(hopfort_types::SETTING_SITE_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    let min_len = row
        .as_ref()
        .and_then(|(v,)| v.get("password_min_len").and_then(Value::as_u64))
        .map(|n| (n as usize).clamp(hopfort_types::DEFAULT_PASSWORD_MIN_LEN, 64))
        .unwrap_or(hopfort_types::DEFAULT_PASSWORD_MIN_LEN);

    let require_complex = row
        .as_ref()
        .and_then(|(v,)| v.get("password_require_complex").and_then(Value::as_bool))
        .unwrap_or(false);

    PasswordPolicy {
        min_len,
        require_complex,
    }
}

/// 按系统密码策略校验明文密码强度（零词典膨胀：长度 + 3 类字符 + 禁含用户名 + 禁 4 位连续/重复/键盘顺子）。
pub fn validate_password_against_policy(
    password: &str,
    policy: PasswordPolicy,
    field_label: &str,
    username: Option<&str>,
) -> Result<(), hopfort_types::AppError> {
    if password.chars().count() < policy.min_len {
        return Err(hopfort_types::AppError::Validation(format!(
            "{field_label}长度不能少于 {} 位",
            policy.min_len
        )));
    }
    if policy.require_complex {
        let has_upper = password.chars().any(|c| c.is_ascii_uppercase());
        let has_lower = password.chars().any(|c| c.is_ascii_lowercase());
        let has_digit = password.chars().any(|c| c.is_ascii_digit());
        let has_special = password
            .chars()
            .any(|c| !c.is_ascii_alphanumeric() && !c.is_whitespace());
        let kinds = usize::from(has_upper)
            + usize::from(has_lower)
            + usize::from(has_digit)
            + usize::from(has_special);
        if kinds < 3 {
            return Err(hopfort_types::AppError::Validation(format!(
                "{field_label}需至少包含大写字母、小写字母、数字、特殊字符中的 3 种"
            )));
        }
        if let Some(uname) = username.map(str::trim).filter(|u| u.len() >= 3)
            && password
                .to_ascii_lowercase()
                .contains(&uname.to_ascii_lowercase())
        {
            return Err(hopfort_types::AppError::Validation(format!(
                "{field_label}不能包含用户名"
            )));
        }
        if has_weak_sequence(password) {
            return Err(hopfort_types::AppError::Validation(format!(
                "{field_label}不能包含 4 位及以上连续重复、递增/递减或键盘顺子字符"
            )));
        }
    }
    Ok(())
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/dashboard/stats", get(dashboard_stats))
        .route("/settings/public", get(get_public_settings))
        .route("/settings/version-check", get(check_latest_version))
        .route("/settings/tasks", get(list_scheduled_tasks))
        .route("/settings/tasks/{task_id}/trigger", post(trigger_scheduled_task))
        .route("/settings", get(list_settings))
        .route("/settings/{key}", put(update_setting))
        .route("/favorites", get(list_favorites))
        .route(
            "/favorites/{asset_id}",
            put(add_favorite).delete(remove_favorite),
        )
}

#[derive(Debug, Serialize, ToSchema)]
pub struct WatermarkPublicConfig {
    pub enabled: bool,
    pub show_username: bool,
    pub show_client_ip: bool,
    pub show_timestamp: bool,
    pub show_session_code: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PublicSettingsResponse {
    pub site_name: String,
    pub copyright: String,
    pub app_version: String,
    pub app_license: String,
    pub password_min_len: usize,
    pub password_require_complex: bool,
    pub console_open_mode: String,
    pub login_style: String,
    pub native_ssh_enabled: bool,
    pub native_ssh_env_enabled: bool,
    pub native_ssh_addr: String,
    pub native_ssh_host_fingerprint: String,
    pub native_ssh_disable_password_auth: bool,
    pub client_ip: String,
    pub watermark_config: WatermarkPublicConfig,
}

#[derive(Debug, Deserialize)]
pub struct VersionCheckQuery {
    #[serde(default)]
    pub force: bool,
}

/// 查询最新可用版本（默认仅读取后台静默检查缓存、零阻塞；传 `force=true` 时触发一次手动刷新）。
#[utoipa::path(get, path = "/api/v1/settings/version-check", responses((status = 200, body = VersionCheckResponse)))]
pub async fn check_latest_version(
    State(state): State<AppState>,
    _user: AuthUser,
    Query(query): Query<VersionCheckQuery>,
) -> ApiResult<Json<VersionCheckResponse>> {
    let resp = if query.force {
        state
            .version_check_cache
            .refresh(&state.pool, &state.config.update_check_url, "manual")
            .await
    } else {
        state.version_check_cache.snapshot().await
    };
    Ok(Json(resp))
}

/// 公开只读展示配置白名单（登录页站点名、密码策略提示、当前来源 IP、全局动态明水印开关与字段）。
#[utoipa::path(get, path = "/api/v1/settings/public", responses((status = 200, body = PublicSettingsResponse)))]
pub async fn get_public_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
) -> ApiResult<Json<PublicSettingsResponse>> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies).to_string();
    let rows: Vec<(String, Value)> = sqlx::query_as(
        "SELECT setting_key, value_json FROM tb_sys_settings WHERE setting_key IN ($1, $2)",
    )
    .bind(hopfort_types::SETTING_SITE_CONFIG)
    .bind(hopfort_types::SETTING_WATERMARK_CONFIG)
    .fetch_all(&state.pool)
    .await?;

    let mut map: HashMap<String, Value> = rows.into_iter().collect();
    let site_val = map.remove(hopfort_types::SETTING_SITE_CONFIG);
    let wm_val = map.remove(hopfort_types::SETTING_WATERMARK_CONFIG);

    let site_name = site_val
        .as_ref()
        .and_then(|v| v.get("site_name").and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("HopFort")
        .to_owned();
    let copyright = site_val
        .as_ref()
        .and_then(|v| v.get("copyright").and_then(Value::as_str))
        .map(str::trim)
        .unwrap_or("")
        .to_owned();
    let password_min_len = site_val
        .as_ref()
        .and_then(|v| v.get("password_min_len").and_then(Value::as_u64))
        .map(|n| (n as usize).clamp(hopfort_types::DEFAULT_PASSWORD_MIN_LEN, 64))
        .unwrap_or(hopfort_types::DEFAULT_PASSWORD_MIN_LEN);
    let password_require_complex = site_val
        .as_ref()
        .and_then(|v| v.get("password_require_complex").and_then(Value::as_bool))
        .unwrap_or(false);
    let console_open_mode = match site_val
        .as_ref()
        .and_then(|v| v.get("console_open_mode").and_then(Value::as_str))
    {
        Some("PURE") => "PURE".to_owned(),
        _ => "WORKSPACE".to_owned(),
    };
    let login_style = match site_val
        .as_ref()
        .and_then(|v| v.get("login_style").and_then(Value::as_str))
    {
        Some(s @ ("T" | "U" | "W" | "P" | "O" | "B" | "K" | "G")) => s.to_owned(),
        _ => "T".to_owned(),
    };
    let gw_cfg = state.ssh_gateway.config();
    let native_ssh_env_enabled = state.config.ssh_enabled;
    let native_ssh_enabled = native_ssh_env_enabled && gw_cfg.enabled;

    let bool_field = |key: &str, default: bool| -> bool {
        wm_val
            .as_ref()
            .and_then(|v| v.get(key).and_then(Value::as_bool))
            .unwrap_or(default)
    };

    Ok(Json(PublicSettingsResponse {
        site_name,
        copyright,
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
        app_license: "Apache-2.0".to_owned(),
        password_min_len,
        password_require_complex,
        console_open_mode,
        login_style,
        native_ssh_enabled,
        native_ssh_env_enabled,
        native_ssh_addr: state.config.ssh_addr.to_string(),
        native_ssh_host_fingerprint: state.ssh_gateway.host_key_fingerprint(),
        native_ssh_disable_password_auth: gw_cfg.disable_password_auth,
        client_ip,
        watermark_config: WatermarkPublicConfig {
            enabled: bool_field("enabled", true),
            show_username: bool_field("show_username", true),
            show_client_ip: bool_field("show_client_ip", true),
            show_timestamp: bool_field("show_timestamp", true),
            show_session_code: bool_field("show_session_code", true),
        },
    }))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DashboardStats {
    pub total_assets: i64,
    pub online_assets: i64,
    pub active_sessions: usize,
    pub today_logins: i64,
    pub today_cmd_blocks: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateSettingRequest {
    pub value_json: Value,
}

#[utoipa::path(get, path = "/api/v1/dashboard/stats", responses((status = 200, body = DashboardStats)))]
pub async fn dashboard_stats(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<DashboardStats>> {
    user.require_perm(PERM_DASHBOARD_READ)?;

    let (total_assets,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tb_assets")
        .fetch_one(&state.pool)
        .await?;
    let (online_assets,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM tb_assets WHERE health_status = 'ONLINE'")
            .fetch_one(&state.pool)
            .await?;
    let (today_logins,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_aud_login_logs WHERE event_type = 'LOGIN_OK' AND created_at >= CURRENT_DATE",
    )
    .fetch_one(&state.pool)
    .await?;
    let (today_cmd_blocks,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_aud_commands WHERE cmd_action IN ('REJECT', 'TERMINATE') AND created_at >= CURRENT_DATE",
    )
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(DashboardStats {
        total_assets,
        online_assets,
        active_sessions: state.live_sessions.active_count(),
        today_logins,
        today_cmd_blocks,
    }))
}

#[utoipa::path(get, path = "/api/v1/settings", responses((status = 200, body = HashMap<String, Value>)))]
pub async fn list_settings(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<HashMap<String, Value>>> {
    user.require_perm(hopfort_types::PERM_SETTING_SYSTEM_READ)?;
    let rows: Vec<(String, Value)> = sqlx::query_as(
        "SELECT setting_key, value_json FROM tb_sys_settings WHERE setting_key <> $1",
    )
    .bind(hopfort_types::SETTING_SMTP_CONFIG)
    .fetch_all(&state.pool)
    .await?;
    let mut map: HashMap<String, Value> = rows.into_iter().collect();
    if !map.contains_key(SETTING_SSH_GATEWAY_CONFIG)
        && let Ok(val) = serde_json::to_value(state.ssh_gateway.config())
    {
        map.insert(SETTING_SSH_GATEWAY_CONFIG.to_owned(), val);
    }
    Ok(Json(map))
}

/// 列出当前服务端进程内全部已注册的后台定时任务及其实时状态（零数据库表）。
#[utoipa::path(get, path = "/api/v1/settings/tasks", responses((status = 200, body = Vec<ScheduledTaskSnapshot>)))]
pub async fn list_scheduled_tasks(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<ScheduledTaskSnapshot>>> {
    user.require_perm(hopfort_types::PERM_SETTING_SYSTEM_READ)?;
    Ok(Json(state.task_registry.list()))
}

/// 手动立即触发指定后台定时任务执行一次。
#[utoipa::path(post, path = "/api/v1/settings/tasks/{task_id}/trigger", responses((status = 200)))]
pub async fn trigger_scheduled_task(
    State(state): State<AppState>,
    user: AuthUser,
    Path(task_id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    state.task_registry.trigger(&task_id)?;
    record_change_log(
        &state.pool,
        &user,
        "TRIGGER_SCHEDULED_TASK",
        "SCHEDULED_TASK",
        Some(task_id.clone()),
        None,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true, "task_id": task_id })))
}

#[utoipa::path(
    put,
    path = "/api/v1/settings/{key}",
    request_body = UpdateSettingRequest,
    responses((status = 200))
)]
pub async fn update_setting(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(setting_key): Path<String>,
    Json(req): Json<UpdateSettingRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;
    if !ALLOWED_SETTING_KEYS.contains(&setting_key.as_str()) {
        return Err(ApiError(AppError::Validation(format!(
            "不支持的系统配置键: {setting_key}"
        ))));
    }
    sqlx::query(
        r#"
        INSERT INTO tb_sys_settings (setting_key, value_json, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (setting_key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()
        "#,
    )
    .bind(&setting_key)
    .bind(&req.value_json)
    .execute(&state.pool)
    .await?;

    if setting_key == SETTING_SITE_CONFIG {
        state
            .task_registry
            .notify_config_changed(crate::scheduler::TASK_ID_ASSET_HEALTH_PROBE);
    } else if setting_key == SETTING_SSH_GATEWAY_CONFIG {
        let next_gw_cfg = parse_ssh_gateway_config(&req.value_json);
        state
            .ssh_gateway
            .update_config(next_gw_cfg, state.config.ssh_enabled);
    } else if setting_key == SETTING_BACKUP_CONFIG {
        state
            .task_registry
            .notify_config_changed(crate::scheduler::TASK_ID_AUTO_BACKUP);
    }

    record_change_log(
        &state.pool,
        &user,
        "SETTING_UPDATE",
        "SETTING",
        Some(setting_key),
        None,
        Some(req.value_json),
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(get, path = "/api/v1/favorites", responses((status = 200, body = [Uuid])))]
pub async fn list_favorites(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<Uuid>>> {
    user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    let rows: Vec<(Uuid,)> = sqlx::query_as(
        "SELECT asset_id FROM tb_user_favorites WHERE user_id = $1 ORDER BY created_at DESC",
    )
    .bind(user.user_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows.into_iter().map(|(id,)| id).collect()))
}

#[utoipa::path(put, path = "/api/v1/favorites/{asset_id}", responses((status = 200)))]
pub async fn add_favorite(
    State(state): State<AppState>,
    user: AuthUser,
    Path(asset_id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    let exists: Option<(Uuid,)> = sqlx::query_as("SELECT id FROM tb_assets WHERE id = $1")
        .bind(asset_id)
        .fetch_optional(&state.pool)
        .await?;
    if exists.is_none() {
        return Err(ApiError(AppError::NotFound("资产不存在或已被删除".to_owned())));
    }
    sqlx::query(
        "INSERT INTO tb_user_favorites (user_id, asset_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(user.user_id)
    .bind(asset_id)
    .execute(&state.pool)
    .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(delete, path = "/api/v1/favorites/{asset_id}", responses((status = 200)))]
pub async fn remove_favorite(
    State(state): State<AppState>,
    user: AuthUser,
    Path(asset_id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(hopfort_types::PERM_WORKBENCH_ACCESS)?;
    sqlx::query("DELETE FROM tb_user_favorites WHERE user_id = $1 AND asset_id = $2")
        .bind(user.user_id)
        .bind(asset_id)
        .execute(&state.pool)
        .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_policy_enforces_complexity_and_weak_list() {
        let strict = PasswordPolicy {
            min_len: 10,
            require_complex: true,
        };
        assert!(validate_password_against_policy("Ab1!short", strict, "密码", None).is_err());
        assert!(validate_password_against_policy("abcdefghij", strict, "密码", None).is_err());
        assert!(
            validate_password_against_policy("Admin@2026!", strict, "密码", Some("admin")).is_err()
        );
        assert!(validate_password_against_policy("Hop1234!xy", strict, "密码", None).is_err());
        assert!(validate_password_against_policy("Qwer@9527!", strict, "密码", None).is_err());
        assert!(validate_password_against_policy("Aaaa@9527!", strict, "密码", None).is_err());
        assert!(
            validate_password_against_policy("Kx9#mP2vL8", strict, "密码", Some("admin")).is_ok()
        );

        let relaxed = PasswordPolicy {
            min_len: 8,
            require_complex: false,
        };
        assert!(validate_password_against_policy("12345678", relaxed, "密码", Some("admin")).is_ok());
    }
}
