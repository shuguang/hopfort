//! 邮件通知（SMTP）与通知模板管理 REST API。

use std::net::SocketAddr;

use axum::extract::{ConnectInfo, Path, State};
use axum::http::HeaderMap;
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, PERM_SETTING_SYSTEM_READ, PERM_SETTING_SYSTEM_UPDATE, SETTING_SMTP_CONFIG,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::{AuthUser, extract_client_ip, require_mfa_stepup};
use crate::error::{ApiError, ApiResult};
use crate::notify::{SmtpStoredConfig, builtin_templates, load_smtp_config, send_test_email};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/notify/smtp", get(get_smtp_config).put(update_smtp_config))
        .route("/notify/smtp/test", post(test_smtp_config))
        .route("/notify/templates", get(list_notify_templates))
        .route("/notify/templates/{id}", put(update_notify_template))
        .route("/notify/templates/{id}/status", patch(toggle_notify_template_status))
        .route("/notify/templates/{id}/reset", post(reset_notify_template))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SmtpConfigView {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub security: String,
    pub username: String,
    pub has_password: bool,
    pub from_email: String,
    pub from_name: String,
    pub global_recipients: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateSmtpConfigRequest {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub security: String,
    pub username: String,
    /// 留空表示保持原密码不变
    pub password: Option<String>,
    pub from_email: String,
    pub from_name: String,
    pub global_recipients: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct TestSmtpRequest {
    pub to_email: String,
}

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct NotifyTemplateItem {
    pub id: Uuid,
    pub template_code: String,
    pub locale: String,
    pub template_name: String,
    pub category: String,
    pub channel_type: String,
    pub subject_tpl: String,
    pub body_tpl: String,
    pub content_format: String,
    pub available_vars: Value,
    pub extra_recipients: String,
    pub recipient_mode: String,
    pub is_enabled: bool,
    pub is_builtin: bool,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateNotifyTemplateRequest {
    pub template_name: String,
    pub subject_tpl: String,
    pub body_tpl: String,
    pub content_format: String,
    pub extra_recipients: String,
    pub recipient_mode: String,
    pub is_enabled: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ToggleTemplateStatusRequest {
    pub is_enabled: bool,
}

#[utoipa::path(get, path = "/api/v1/notify/smtp", responses((status = 200, body = SmtpConfigView)))]
pub async fn get_smtp_config(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<SmtpConfigView>> {
    user.require_any_perm(&[PERM_SETTING_SYSTEM_READ, PERM_SETTING_SYSTEM_UPDATE])?;
    let cfg = load_smtp_config(&state.pool).await;
    Ok(Json(SmtpConfigView {
        enabled: cfg.enabled,
        host: cfg.host,
        port: cfg.port,
        security: cfg.security,
        username: cfg.username,
        has_password: cfg
            .password_enc_b64
            .as_deref()
            .is_some_and(|s| !s.is_empty()),
        from_email: cfg.from_email,
        from_name: cfg.from_name,
        global_recipients: cfg.global_recipients,
    }))
}

#[utoipa::path(
    put,
    path = "/api/v1/notify/smtp",
    request_body = UpdateSmtpConfigRequest,
    responses((status = 200))
)]
pub async fn update_smtp_config(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(req): Json<UpdateSmtpConfigRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;

    let host = req.host.trim();
    let from_email = req.from_email.trim();
    if req.enabled {
        if host.is_empty() {
            return Err(ApiError(AppError::Validation(
                "启用邮件通知前必须填写 SMTP 服务器地址".to_owned(),
            )));
        }
        if from_email.is_empty() || from_email.parse::<lettre::Address>().is_err() {
            return Err(ApiError(AppError::Validation(
                "启用邮件通知前必须填写有效的发件人邮箱地址".to_owned(),
            )));
        }
    } else if !from_email.is_empty() && from_email.parse::<lettre::Address>().is_err() {
        return Err(ApiError(AppError::Validation(
            "发件人邮箱地址格式无效".to_owned(),
        )));
    }

    let prev = load_smtp_config(&state.pool).await;
    let security = match req.security.trim().to_ascii_uppercase().as_str() {
        "SSL" => "SSL".to_owned(),
        "NONE" => "NONE".to_owned(),
        _ => "STARTTLS".to_owned(),
    };
    let port = if req.port == 0 { 587 } else { req.port };

    let password_enc_b64 = match req.password.as_deref() {
        Some(pwd) if !pwd.is_empty() => {
            let sealed = state.cipher.seal_compact(pwd.as_bytes())?;
            Some(B64.encode(sealed))
        }
        _ => prev.password_enc_b64,
    };

    let stored = SmtpStoredConfig {
        enabled: req.enabled,
        host: host.to_owned(),
        port,
        security,
        username: req.username.trim().to_owned(),
        password_enc_b64,
        from_email: from_email.to_owned(),
        from_name: req.from_name.trim().to_owned(),
        global_recipients: req.global_recipients.trim().to_owned(),
    };
    let val = serde_json::to_value(&stored)
        .map_err(|e| ApiError(AppError::Internal(format!("序列化 SMTP 配置失败: {e}"))))?;

    sqlx::query(
        r#"
        INSERT INTO tb_sys_settings (setting_key, value_json, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (setting_key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()
        "#,
    )
    .bind(SETTING_SMTP_CONFIG)
    .bind(val)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "NOTIFY_SMTP_UPDATE",
        "SETTING",
        Some(SETTING_SMTP_CONFIG.to_owned()),
        None,
        Some(serde_json::json!({
            "enabled": stored.enabled,
            "host": stored.host,
            "port": stored.port,
            "security": stored.security,
        })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(
    post,
    path = "/api/v1/notify/smtp/test",
    request_body = TestSmtpRequest,
    responses((status = 200))
)]
pub async fn test_smtp_config(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    user: AuthUser,
    Json(req): Json<TestSmtpRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    crate::auth::require_mfa_stepup(&state, &user, &headers).await?;
    let ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "测试邮件发送过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }
    send_test_email(&state, &req.to_email).await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(get, path = "/api/v1/notify/templates", responses((status = 200, body = [NotifyTemplateItem])))]
pub async fn list_notify_templates(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<NotifyTemplateItem>>> {
    user.require_any_perm(&[PERM_SETTING_SYSTEM_READ, PERM_SETTING_SYSTEM_UPDATE])?;
    let items: Vec<NotifyTemplateItem> = sqlx::query_as(
        r#"
        SELECT id, template_code, locale, template_name, category, channel_type,
               subject_tpl, body_tpl, content_format, available_vars,
               extra_recipients, recipient_mode, is_enabled, is_builtin, updated_at
        FROM tb_sys_notify_templates
        ORDER BY category DESC, template_code ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(items))
}

#[utoipa::path(
    put,
    path = "/api/v1/notify/templates/{id}",
    request_body = UpdateNotifyTemplateRequest,
    responses((status = 200))
)]
pub async fn update_notify_template(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateNotifyTemplateRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;

    if req.subject_tpl.trim().is_empty() || req.body_tpl.trim().is_empty() {
        return Err(ApiError(AppError::Validation(
            "邮件标题模板与正文模板不能为空".to_owned(),
        )));
    }
    let content_format = if req.content_format.eq_ignore_ascii_case("TEXT") {
        "TEXT"
    } else {
        "HTML"
    };
    if content_format == "HTML" {
        validate_safe_notify_html(&req.body_tpl)?;
    }
    let recipient_mode = if req.recipient_mode.eq_ignore_ascii_case("OVERRIDE") {
        "OVERRIDE"
    } else {
        "APPEND"
    };

    let code: Option<(String,)> = sqlx::query_as(
        r#"
        UPDATE tb_sys_notify_templates
        SET template_name = $1, subject_tpl = $2, body_tpl = $3, content_format = $4,
            extra_recipients = $5, recipient_mode = $6, is_enabled = $7, updated_at = NOW()
        WHERE id = $8
        RETURNING template_code
        "#,
    )
    .bind(req.template_name.trim())
    .bind(req.subject_tpl.trim())
    .bind(&req.body_tpl)
    .bind(content_format)
    .bind(req.extra_recipients.trim())
    .bind(recipient_mode)
    .bind(req.is_enabled)
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;

    let Some((tpl_code,)) = code else {
        return Err(ApiError(AppError::NotFound("通知模板不存在".to_owned())));
    };

    record_change_log(
        &state.pool,
        &user,
        "NOTIFY_TEMPLATE_UPDATE",
        "SETTING",
        Some(tpl_code),
        None,
        None,
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(
    patch,
    path = "/api/v1/notify/templates/{id}/status",
    request_body = ToggleTemplateStatusRequest,
    responses((status = 200))
)]
pub async fn toggle_notify_template_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<ToggleTemplateStatusRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;

    let code: Option<(String,)> = sqlx::query_as(
        "UPDATE tb_sys_notify_templates SET is_enabled = $1, updated_at = NOW() WHERE id = $2 RETURNING template_code",
    )
    .bind(req.is_enabled)
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((tpl_code,)) = code else {
        return Err(ApiError(AppError::NotFound("通知模板不存在".to_owned())));
    };

    record_change_log(
        &state.pool,
        &user,
        "NOTIFY_TEMPLATE_STATUS",
        "SETTING",
        Some(tpl_code),
        None,
        Some(serde_json::json!({ "is_enabled": req.is_enabled })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(post, path = "/api/v1/notify/templates/{id}/reset", responses((status = 200)))]
pub async fn reset_notify_template(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_SETTING_SYSTEM_UPDATE)?;
    require_mfa_stepup(&state, &user, &headers).await?;

    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT template_code, locale FROM tb_sys_notify_templates WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((code, locale)) = row else {
        return Err(ApiError(AppError::NotFound("通知模板不存在".to_owned())));
    };
    let Some(spec) = builtin_templates()
        .into_iter()
        .find(|t| t.code == code && t.locale == locale)
    else {
        return Err(ApiError(AppError::Validation(
            "该模板无对应的官方默认模板".to_owned(),
        )));
    };

    sqlx::query(
        r#"
        UPDATE tb_sys_notify_templates
        SET template_name = $1, subject_tpl = $2, body_tpl = $3, content_format = $4, updated_at = NOW()
        WHERE id = $5
        "#,
    )
    .bind(spec.name)
    .bind(spec.subject_tpl)
    .bind(spec.body_tpl)
    .bind(spec.content_format)
    .bind(id)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "NOTIFY_TEMPLATE_RESET",
        "SETTING",
        Some(code),
        None,
        None,
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

/// 拦截通知邮件 HTML 模板中的危险脚本标签、内联事件处理器及伪协议链接，防止存储型 XSS。
fn validate_safe_notify_html(html: &str) -> Result<(), ApiError> {
    let lower = html.to_ascii_lowercase();
    const FORBIDDEN_PATTERNS: &[&str] = &[
        "<script",
        "<iframe",
        "<object",
        "<embed",
        "<svg",
        "<base",
        "<meta",
        "javascript:",
        "vbscript:",
        "data:text/html",
    ];
    for pat in FORBIDDEN_PATTERNS {
        if lower.contains(pat) {
            return Err(ApiError(AppError::Validation(format!(
                "邮件 HTML 模板包含被禁止的高危标签或协议（{pat}），请移除后再保存"
            ))));
        }
    }

    let bytes = lower.as_bytes();
    let mut in_tag = false;
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'<' => {
                in_tag = true;
                i += 1;
            }
            b'>' => {
                in_tag = false;
                i += 1;
            }
            _ if in_tag && bytes[i] == b'o' && i + 2 < bytes.len() && bytes[i + 1] == b'n' => {
                let prev_ok = i == 0 || bytes[i - 1].is_ascii_whitespace() || bytes[i - 1] == b'/';
                if prev_ok {
                    let mut j = i + 2;
                    while j < bytes.len() && bytes[j].is_ascii_alphabetic() {
                        j += 1;
                    }
                    let mut k = j;
                    while k < bytes.len() && bytes[k].is_ascii_whitespace() {
                        k += 1;
                    }
                    if j > i + 2 && k < bytes.len() && bytes[k] == b'=' {
                        return Err(ApiError(AppError::Validation(
                            "邮件 HTML 模板禁止包含内联脚本事件属性（如 onclick / onerror）"
                                .to_owned(),
                        )));
                    }
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notify_html_validator_blocks_xss_and_allows_safe_markup() {
        assert!(
            validate_safe_notify_html(
                "<div style=\"color:#0f172a;\"><h3>告警</h3><p>内容：{{reason}}</p></div>"
            )
            .is_ok()
        );
        assert!(validate_safe_notify_html("<script>alert(1)</script>").is_err());
        assert!(validate_safe_notify_html("<img src=x onerror=alert(1)>").is_err());
        assert!(validate_safe_notify_html("<a href=\"javascript:alert(1)\">click</a>").is_err());
        assert!(validate_safe_notify_html("<iframe src=\"https://evil.example\"></iframe>").is_err());
    }
}

