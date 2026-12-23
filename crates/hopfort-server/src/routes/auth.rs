//! 认证与个人安全接口（登录、TOTP、密码、SSH 公钥、个人资料）。

use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, Path, State};
use axum::http::HeaderMap;
use axum::http::header::USER_AGENT;
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Duration, Utc};
use hopfort_types::{
    AppError, DEFAULT_MAX_LOGIN_FAILS, DEFAULT_TOTP_RECOVERY_CODE_COUNT, LoginEventType,
};
use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use vault_crypto::{
    generate_recovery_codes, generate_totp_setup, hash_password, hash_recovery_code,
    verify_and_consume_recovery_code, verify_password, verify_totp_code,
};

use crate::audit::{record_change_log, record_login_log};
use crate::auth::{
    AuthUser, check_ip_allowed, create_login_session, extract_client_ip as extract_peer_ip,
    issue_jwt, load_user_roles_and_permissions, require_mfa_stepup,
};
use crate::error::{ApiError, ApiResult};
use crate::routes::settings::{
    SecurityBaselineConfig, load_password_policy, load_security_baseline,
    validate_password_against_policy,
};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/me", get(me))
        .route("/auth/password", put(change_password))
        .route("/auth/password/expired-reset", post(password_expired_reset))
        .route("/auth/ssh-keys", put(update_ssh_keys))
        .route("/auth/mfa/stepup", post(mfa_stepup))
        .route("/auth/sessions", get(list_my_login_sessions))
        .route("/auth/sessions/revoke-others", post(revoke_other_login_sessions))
        .route("/auth/sessions/{id}", delete(revoke_my_login_session))
        .route("/auth/totp/setup", post(totp_setup))
        .route("/auth/totp/confirm", post(totp_confirm))
        .route("/auth/totp/disable", post(totp_disable))
        .route(
            "/auth/totp/recovery-codes/regenerate",
            post(totp_regenerate_recovery_codes),
        )
        .route("/auth/totp/enroll-complete", post(totp_enroll_complete))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
    pub totp_code: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct LoginResponse {
    pub token: String,
    pub user: Option<UserProfile>,
    #[serde(default)]
    pub mfa_enroll_required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enroll_ticket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secret_base32: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub otpauth_url: Option<String>,
    #[serde(default)]
    pub password_change_required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pwd_reset_ticket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password_change_reason: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct UserProfile {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub email: Option<String>,
    pub dept_id: Uuid,
    pub role_code: String,
    pub permissions: Vec<String>,
    pub totp_enabled: bool,
    pub recovery_codes_remaining: usize,
    pub ssh_public_keys: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password_expires_in_days: Option<i64>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ExpiredPasswordResetRequest {
    pub pwd_reset_ticket: String,
    pub new_password: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MfaStepupResponse {
    pub stepup_token: String,
    pub expires_in_secs: u64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct LoginSessionItem {
    pub id: Uuid,
    pub client_ip: String,
    pub user_agent: Option<String>,
    pub created_at: DateTime<Utc>,
    pub last_active_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub is_current: bool,
}

fn compute_password_expiry_warning(
    password_changed_at: DateTime<Utc>,
    baseline: SecurityBaselineConfig,
) -> Option<i64> {
    if baseline.password_max_age_days == 0 {
        return None;
    }
    let elapsed_days = (Utc::now() - password_changed_at).num_days().max(0);
    let remaining = (baseline.password_max_age_days as i64) - elapsed_days;
    if remaining <= baseline.password_expiry_warn_days as i64 {
        Some(remaining.max(0))
    } else {
        None
    }
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct TotpEnrollCompleteRequest {
    pub enroll_ticket: String,
    pub code: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TotpEnrollCompleteResponse {
    pub token: String,
    pub user: UserProfile,
    pub recovery_codes: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ChangePasswordRequest {
    pub old_password: String,
    pub new_password: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateSshKeysRequest {
    pub ssh_public_keys: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TotpSetupResponse {
    pub secret_base32: String,
    pub otpauth_url: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct TotpCodeRequest {
    pub code: String,
}

fn extract_client_ip(
    state: &AppState,
    headers: &HeaderMap,
    addr: ConnectInfo<SocketAddr>,
) -> IpAddr {
    extract_peer_ip(headers, addr.0, &state.config.trusted_proxies)
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/login",
    request_body = LoginRequest,
    responses((status = 200, body = LoginResponse))
)]
pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
    Json(req): Json<LoginRequest>,
) -> ApiResult<Json<LoginResponse>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    let ua = headers.get(USER_AGENT).and_then(|v| v.to_str().ok());

    if req.username.chars().count() > 64 || req.password.len() > 256 {
        return Err(ApiError(AppError::Validation(
            "用户名或密码长度超出限制".to_owned(),
        )));
    }

    if let Err(retry_after_secs) = state.login_rate_limiter.check_ip(client_ip) {
        record_login_log(
            &state.pool,
            None,
            &req.username,
            client_ip,
            LoginEventType::LoginFail,
            ua,
            Some("rate limited"),
        )
        .await;
        return Err(ApiError(AppError::RateLimited {
            message: "当前来源 IP 登录尝试过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }

    if !check_ip_allowed(&state.pool, client_ip).await? {
        record_login_log(
            &state.pool,
            None,
            &req.username,
            client_ip,
            LoginEventType::LoginFail,
            ua,
            Some("IP blocked by rule"),
        )
        .await;
        return Err(ApiError(AppError::Forbidden(
            "当前来源 IP 不在允许访问范围内".to_owned(),
        )));
    }

    #[derive(sqlx::FromRow)]
    struct UserLoginRow {
        id: Uuid,
        username: String,
        display_name: String,
        email: Option<String>,
        dept_id: Uuid,
        role_code: String,
        password_hash: String,
        totp_secret_enc: Option<Vec<u8>>,
        totp_enabled: bool,
        totp_recovery_hashes: serde_json::Value,
        ssh_public_keys: serde_json::Value,
        user_status: String,
        failed_attempts: i32,
        locked_until: Option<DateTime<Utc>>,
        valid_until: Option<DateTime<Utc>>,
        token_version: i64,
        password_changed_at: DateTime<Utc>,
        must_change_password: bool,
    }

    let row: Option<UserLoginRow> = sqlx::query_as(
        r#"
        SELECT id, username, display_name, email, dept_id, role_code, password_hash,
               totp_secret_enc, totp_enabled, totp_recovery_hashes, ssh_public_keys, user_status,
               failed_attempts, locked_until, valid_until, token_version,
               password_changed_at, must_change_password
        FROM tb_iam_users
        WHERE username = $1
        "#,
    )
    .bind(req.username.trim())
    .fetch_optional(&state.pool)
    .await?;

    let Some(user) = row else {
        record_login_log(
            &state.pool,
            None,
            &req.username,
            client_ip,
            LoginEventType::LoginFail,
            ua,
            Some("unknown user"),
        )
        .await;
        return Err(ApiError(AppError::Unauthorized(
            "用户名或密码错误".to_owned(),
        )));
    };

    let UserLoginRow {
        id: user_id,
        username,
        display_name,
        email,
        dept_id,
        role_code: role_str,
        password_hash,
        totp_secret_enc,
        totp_enabled,
        totp_recovery_hashes: recovery_hashes_json,
        ssh_public_keys: ssh_keys_json,
        user_status,
        failed_attempts,
        locked_until,
        valid_until,
        token_version,
        password_changed_at,
        must_change_password,
    } = user;

    if user_status == "DISABLED" {
        return Err(ApiError(AppError::AccountDisabled));
    }
    if let Some(until) = valid_until
        && until <= Utc::now()
    {
        return Err(ApiError(AppError::AccountExpired));
    }
    // 管理员手动锁定（locked_until 为 NULL）或自动锁定尚未到期时，一律拒绝登录
    if user_status == "LOCKED" && locked_until.is_none_or(|until| until > Utc::now()) {
        return Err(ApiError(AppError::AccountLocked));
    }

    // 若自动锁定已到期，重置本次有效失败计数，避免解锁后首次输错即立刻二次锁定
    let effective_failed_attempts =
        if user_status == "LOCKED" && locked_until.is_some_and(|until| until <= Utc::now()) {
            0
        } else {
            failed_attempts
        };

    let baseline = load_security_baseline(&state.pool).await;

    let pwd_input = req.password.clone();
    let pwd_hash_clone = password_hash.clone();
    let password_ok = tokio::task::spawn_blocking(move || verify_password(&pwd_input, &pwd_hash_clone))
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("密码校验任务异常: {e}"))))??;
    if !password_ok {
        let next_fails = if baseline.max_login_fails > 0 {
            let (updated_fails,): (i32,) = sqlx::query_as(
                r#"
                UPDATE tb_iam_users
                SET failed_attempts = CASE
                        WHEN user_status = 'LOCKED' AND locked_until IS NOT NULL AND locked_until <= NOW() THEN 1
                        ELSE failed_attempts + 1
                    END,
                    updated_at = NOW()
                WHERE id = $1
                RETURNING failed_attempts
                "#,
            )
            .bind(user_id)
            .fetch_one(&state.pool)
            .await?;
            updated_fails
        } else {
            effective_failed_attempts + 1
        };

        if baseline.max_login_fails > 0 && next_fails >= baseline.max_login_fails {
            let lock_until = Utc::now() + Duration::minutes(baseline.lock_duration_mins as i64);
            sqlx::query(
                "UPDATE tb_iam_users SET user_status = 'LOCKED', locked_until = $1, updated_at = NOW() WHERE id = $2",
            )
            .bind(lock_until)
            .bind(user_id)
            .execute(&state.pool)
            .await?;
            record_login_log(
                &state.pool,
                Some(user_id),
                &username,
                client_ip,
                LoginEventType::Locked,
                ua,
                Some("max login failures reached"),
            )
            .await;
            crate::notify::dispatch_notification(
                state.clone(),
                hopfort_types::NOTIFY_TPL_USER_LOCKED,
                std::collections::HashMap::from([
                    ("username".to_owned(), username.clone()),
                    ("client_ip".to_owned(), client_ip.to_string()),
                    ("failed_attempts".to_owned(), next_fails.to_string()),
                    (
                        "lock_duration_mins".to_owned(),
                        baseline.lock_duration_mins.to_string(),
                    ),
                ]),
            );
            return Err(ApiError(AppError::AccountLocked));
        }

        record_login_log(
            &state.pool,
            Some(user_id),
            &username,
            client_ip,
            LoginEventType::LoginFail,
            ua,
            Some("bad password"),
        )
        .await;
        let msg = if baseline.max_login_fails > 0 {
            let remain = (baseline.max_login_fails - next_fails).max(0);
            if remain > 0 && remain <= 3 {
                format!(
                    "用户名或密码错误（还剩 {remain} 次机会，超限将锁定 {} 分钟）",
                    baseline.lock_duration_mins
                )
            } else {
                "用户名或密码错误".to_owned()
            }
        } else {
            "用户名或密码错误".to_owned()
        };
        return Err(ApiError(AppError::Unauthorized(msg)));
    }

    // 校验 TOTP（用户自身开启 OTP 或系统全局强制 OTP）
    let mut recovery_hashes: Vec<String> =
        serde_json::from_value(recovery_hashes_json.clone()).unwrap_or_default();
    let mut used_recovery_code = false;
    let must_mfa = totp_enabled || baseline.mfa_force_global;
    if must_mfa {
        let Some(enc_secret) = totp_secret_enc.filter(|_| totp_enabled) else {
            // 命中全局或策略强制 OTP 但尚未绑定：签发 5 分钟短效引导绑定票据，由登录页原地扫码完成绑定（零死锁）
            let setup = generate_totp_setup(&username)?;
            let sealed = state.cipher.seal_compact(&setup.secret_bytes)?;
            let enroll_ticket = state.mfa_enroll_tickets.issue(
                user_id,
                username.clone(),
                role_str.clone(),
                token_version,
                sealed,
            );
            return Ok(Json(LoginResponse {
                token: String::new(),
                user: None,
                mfa_enroll_required: true,
                enroll_ticket: Some(enroll_ticket),
                secret_base32: Some(setup.secret_base32.to_string()),
                otpauth_url: Some(setup.otpauth_url),
                password_change_required: false,
                pwd_reset_ticket: None,
                password_change_reason: None,
            }));
        };
        let Some(code) = req.totp_code.as_deref() else {
            return Err(ApiError(AppError::MfaRequired));
        };
        let raw_secret = state.cipher.open_compact(&enc_secret)?;
        let totp_ok = verify_totp_code(&raw_secret, &username, code)?;
        let mut recovery_ok = if !totp_ok {
            verify_and_consume_recovery_code(&mut recovery_hashes, &user_id.to_string(), code)
        } else {
            false
        };
        if recovery_ok {
            // 乐观并发更新，防止并发请求重复核销同一条一次性恢复码
            let updated = sqlx::query(
                "UPDATE tb_iam_users SET totp_recovery_hashes = $1, updated_at = NOW() WHERE id = $2 AND totp_recovery_hashes = $3",
            )
            .bind(serde_json::to_value(&recovery_hashes).unwrap_or_default())
            .bind(user_id)
            .bind(&recovery_hashes_json)
            .execute(&state.pool)
            .await?;
            if updated.rows_affected() == 1 {
                used_recovery_code = true;
            } else {
                recovery_ok = false;
            }
        }
        if !totp_ok && !recovery_ok {
            let next_fails = effective_failed_attempts + 1;
            if baseline.max_login_fails > 0 && next_fails >= baseline.max_login_fails {
                let lock_until = Utc::now() + Duration::minutes(baseline.lock_duration_mins as i64);
                sqlx::query(
                    "UPDATE tb_iam_users SET failed_attempts = $1, user_status = 'LOCKED', locked_until = $2, updated_at = NOW() WHERE id = $3",
                )
                .bind(next_fails)
                .bind(lock_until)
                .bind(user_id)
                .execute(&state.pool)
                .await?;
                record_login_log(
                    &state.pool,
                    Some(user_id),
                    &username,
                    client_ip,
                    LoginEventType::Locked,
                    ua,
                    Some("max totp failures reached"),
                )
                .await;
                return Err(ApiError(AppError::AccountLocked));
            }
            if baseline.max_login_fails > 0 {
                sqlx::query(
                    "UPDATE tb_iam_users SET failed_attempts = $1, updated_at = NOW() WHERE id = $2",
                )
                .bind(next_fails)
                .bind(user_id)
                .execute(&state.pool)
                .await?;
            }
            record_login_log(
                &state.pool,
                Some(user_id),
                &username,
                client_ip,
                LoginEventType::MfaFail,
                ua,
                Some("invalid totp code"),
            )
            .await;
            return Err(ApiError(AppError::InvalidMfaCode));
        }
    }

    // 校验密码是否已过期或被要求首次强制修改密码
    let pwd_expired = baseline.password_max_age_days > 0
        && (Utc::now() - password_changed_at).num_days() >= baseline.password_max_age_days as i64;
    if must_change_password || pwd_expired {
        let pwd_reset_ticket =
            state
                .pwd_reset_tickets
                .issue(user_id, username.clone(), role_str.clone(), token_version);
        let reason = if must_change_password {
            "管理员要求您修改登录密码后继续使用".to_owned()
        } else {
            format!(
                "您的登录密码已超过 {} 天有效期，请设置新密码后继续登录",
                baseline.password_max_age_days
            )
        };
        return Ok(Json(LoginResponse {
            token: String::new(),
            user: None,
            mfa_enroll_required: false,
            enroll_ticket: None,
            secret_base32: None,
            otpauth_url: None,
            password_change_required: true,
            pwd_reset_ticket: Some(pwd_reset_ticket),
            password_change_reason: Some(reason),
        }));
    }

    // 登录成功：清空失败计数与锁状态
    sqlx::query(
        "UPDATE tb_iam_users SET failed_attempts = 0, user_status = 'ACTIVE', locked_until = NULL, updated_at = NOW() WHERE id = $1",
    )
    .bind(user_id)
    .execute(&state.pool)
    .await?;

    let ttl_secs = baseline.login_session_ttl_hours * 3600;
    let session_id = create_login_session(
        &state.pool,
        user_id,
        client_ip,
        ua,
        ttl_secs,
        baseline.max_login_sessions_per_user,
        baseline.login_session_kick_oldest,
    )
    .await?;

    let token = issue_jwt(
        state.config.jwt_secret.expose_secret(),
        user_id,
        &username,
        &role_str,
        token_version,
        session_id,
        ttl_secs,
    )?;
    let (_role_codes, perms_set) =
        load_user_roles_and_permissions(&state.pool, user_id, &role_str).await?;
    let mut permissions: Vec<String> = perms_set.into_iter().collect();
    permissions.sort();
    let ok_detail = if used_recovery_code {
        Some(format!(
            "使用一次性应急恢复码登录成功（剩余 {} 个）",
            recovery_hashes.len()
        ))
    } else {
        None
    };
    record_login_log(
        &state.pool,
        Some(user_id),
        &username,
        client_ip,
        LoginEventType::LoginOk,
        ua,
        ok_detail.as_deref(),
    )
    .await;

    let ssh_public_keys: Vec<String> = serde_json::from_value(ssh_keys_json).unwrap_or_default();

    Ok(Json(LoginResponse {
        token,
        user: Some(UserProfile {
            id: user_id,
            username,
            display_name,
            email,
            dept_id,
            role_code: role_str,
            permissions,
            totp_enabled,
            recovery_codes_remaining: recovery_hashes.len(),
            ssh_public_keys,
            password_expires_in_days: compute_password_expiry_warning(
                password_changed_at,
                baseline,
            ),
        }),
        mfa_enroll_required: false,
        enroll_ticket: None,
        secret_base32: None,
        otpauth_url: None,
        password_change_required: false,
        pwd_reset_ticket: None,
        password_change_reason: None,
    }))
}

#[utoipa::path(post, path = "/api/v1/auth/logout", responses((status = 200)))]
pub async fn logout(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    let ua = headers.get(USER_AGENT).and_then(|v| v.to_str().ok());

    if let Some(sid) = user.session_id {
        let _ = sqlx::query(
            "UPDATE tb_iam_login_sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2",
        )
        .bind(sid)
        .bind(user.user_id)
        .execute(&state.pool)
        .await;
    } else {
        // 兼容无 jti 的旧令牌：递增版本号吊销
        let _ = sqlx::query(
            "UPDATE tb_iam_users SET token_version = token_version + 1, updated_at = NOW() WHERE id = $1",
        )
        .bind(user.user_id)
        .execute(&state.pool)
        .await;
    }
    record_login_log(
        &state.pool,
        Some(user.user_id),
        &user.username,
        client_ip,
        LoginEventType::Logout,
        ua,
        None,
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(get, path = "/api/v1/auth/me", responses((status = 200, body = UserProfile)))]
pub async fn me(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<UserProfile>> {
    type ProfileRow = (
        Uuid,
        String,
        String,
        Option<String>,
        Uuid,
        String,
        bool,
        serde_json::Value,
        serde_json::Value,
        DateTime<Utc>,
    );

    let row: ProfileRow = sqlx::query_as(
        "SELECT id, username, display_name, email, dept_id, role_code, totp_enabled, totp_recovery_hashes, ssh_public_keys, password_changed_at FROM tb_iam_users WHERE id = $1",
    )
    .bind(user.user_id)
    .fetch_one(&state.pool)
    .await?;

    let baseline = load_security_baseline(&state.pool).await;
    let mut permissions: Vec<String> = user.permissions.into_iter().collect();
    permissions.sort();
    let recovery_hashes: Vec<String> = serde_json::from_value(row.7).unwrap_or_default();

    Ok(Json(UserProfile {
        id: row.0,
        username: row.1,
        display_name: row.2,
        email: row.3,
        dept_id: row.4,
        role_code: row.5,
        permissions,
        totp_enabled: row.6,
        recovery_codes_remaining: recovery_hashes.len(),
        ssh_public_keys: serde_json::from_value(row.8).unwrap_or_default(),
        password_expires_in_days: compute_password_expiry_warning(row.9, baseline),
    }))
}

#[utoipa::path(
    put,
    path = "/api/v1/auth/password",
    request_body = ChangePasswordRequest,
    responses((status = 200))
)]
pub async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
    user: AuthUser,
    Json(req): Json<ChangePasswordRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(client_ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "敏感操作过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }
    require_mfa_stepup(&state, &user, &headers).await?;
    let pwd_policy = load_password_policy(&state.pool).await;
    validate_password_against_policy(
        &req.new_password,
        pwd_policy,
        "新密码",
        Some(&user.username),
    )?;

    let (current_hash,): (String,) =
        sqlx::query_as("SELECT password_hash FROM tb_iam_users WHERE id = $1")
            .bind(user.user_id)
            .fetch_one(&state.pool)
            .await?;

    if !verify_password(&req.old_password, &current_hash)? {
        return Err(ApiError(AppError::Validation("原密码不正确".to_owned())));
    }

    let new_hash = hash_password(&req.new_password)?;
    sqlx::query(
        "UPDATE tb_iam_users SET password_hash = $1, password_changed_at = NOW(), must_change_password = FALSE, token_version = token_version + 1, updated_at = NOW() WHERE id = $2",
    )
    .bind(new_hash)
    .bind(user.user_id)
    .execute(&state.pool)
    .await?;

    let _ = sqlx::query(
        "UPDATE tb_iam_login_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(user.user_id)
    .execute(&state.pool)
    .await;
    state.mfa_stepup_tokens.invalidate_user(user.user_id);

    record_change_log(
        &state.pool,
        &user,
        "USER_CHANGE_PASSWORD",
        "USER",
        Some(user.user_id.to_string()),
        None,
        None,
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[utoipa::path(
    put,
    path = "/api/v1/auth/ssh-keys",
    request_body = UpdateSshKeysRequest,
    responses((status = 200))
)]
pub async fn update_ssh_keys(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(req): Json<UpdateSshKeysRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    require_mfa_stepup(&state, &user, &headers).await?;
    const MAX_SSH_KEYS: usize = 50;
    const MAX_SSH_KEY_LEN: usize = 8192;
    const ALLOWED_KEY_PREFIXES: &[&str] = &[
        "ssh-ed25519 ",
        "ssh-rsa ",
        "ecdsa-sha2-nistp256 ",
        "ecdsa-sha2-nistp384 ",
        "ecdsa-sha2-nistp521 ",
        "sk-ssh-ed25519@openssh.com ",
        "sk-ecdsa-sha2-nistp256@openssh.com ",
    ];

    let cleaned: Vec<String> = req
        .ssh_public_keys
        .into_iter()
        .map(|k| k.trim().to_owned())
        .filter(|k| !k.is_empty())
        .collect();

    if cleaned.len() > MAX_SSH_KEYS {
        return Err(ApiError(AppError::Validation(format!(
            "单用户最多配置 {MAX_SSH_KEYS} 条 SSH 公钥"
        ))));
    }
    for key in &cleaned {
        if key.len() > MAX_SSH_KEY_LEN || key.chars().any(|c| c.is_control()) {
            return Err(ApiError(AppError::Validation(
                "SSH 公钥包含非法控制字符或长度超出限制".to_owned(),
            )));
        }
        if !ALLOWED_KEY_PREFIXES.iter().any(|p| key.starts_with(p)) {
            return Err(ApiError(AppError::Validation(
                "仅支持标准 OpenSSH 公钥格式（ssh-ed25519 / ssh-rsa / ecdsa-sha2-*）".to_owned(),
            )));
        }
    }

    sqlx::query("UPDATE tb_iam_users SET ssh_public_keys = $1, updated_at = NOW() WHERE id = $2")
        .bind(serde_json::to_value(&cleaned).unwrap_or_default())
        .bind(user.user_id)
        .execute(&state.pool)
        .await?;

    record_change_log(
        &state.pool,
        &user,
        "USER_UPDATE_SSH_KEYS",
        "USER",
        Some(user.user_id.to_string()),
        None,
        Some(serde_json::json!({ "key_count": cleaned.len() })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ssh_public_keys": cleaned })))
}

#[utoipa::path(post, path = "/api/v1/auth/totp/setup", responses((status = 200, body = TotpSetupResponse)))]
pub async fn totp_setup(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<TotpSetupResponse>> {
    let (already_enabled,): (bool,) =
        sqlx::query_as("SELECT totp_enabled FROM tb_iam_users WHERE id = $1")
            .bind(user.user_id)
            .fetch_one(&state.pool)
            .await?;
    if already_enabled {
        return Err(ApiError(AppError::Validation(
            "当前账号已启用 MFA，请先校验停用后再重新绑定".to_owned(),
        )));
    }

    let setup = generate_totp_setup(&user.username)?;
    let sealed = state.cipher.seal_compact(&setup.secret_bytes)?;

    sqlx::query(
        "UPDATE tb_iam_users SET totp_secret_enc = $1, totp_enabled = FALSE, updated_at = NOW() WHERE id = $2",
    )
    .bind(sealed)
    .bind(user.user_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(TotpSetupResponse {
        secret_base32: setup.secret_base32.to_string(),
        otpauth_url: setup.otpauth_url,
    }))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/totp/confirm",
    request_body = TotpCodeRequest,
    responses((status = 200))
)]
pub async fn totp_confirm(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
    user: AuthUser,
    Json(req): Json<TotpCodeRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(client_ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "MFA 校验过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }
    let (enc_opt,): (Option<Vec<u8>>,) =
        sqlx::query_as("SELECT totp_secret_enc FROM tb_iam_users WHERE id = $1")
            .bind(user.user_id)
            .fetch_one(&state.pool)
            .await?;

    let Some(enc) = enc_opt else {
        return Err(ApiError(AppError::Validation(
            "请先初始化 TOTP 绑定".to_owned(),
        )));
    };

    let raw = state.cipher.open_compact(&enc)?;
    if !verify_totp_code(&raw, &user.username, &req.code)? {
        return Err(ApiError(AppError::InvalidMfaCode));
    }

    let recovery_codes = generate_recovery_codes(DEFAULT_TOTP_RECOVERY_CODE_COUNT);
    let salt = user.user_id.to_string();
    let hashes: Vec<String> = recovery_codes
        .iter()
        .map(|c| hash_recovery_code(&salt, c))
        .collect();

    sqlx::query(
        "UPDATE tb_iam_users SET totp_enabled = TRUE, totp_recovery_hashes = $1, updated_at = NOW() WHERE id = $2",
    )
    .bind(serde_json::to_value(&hashes).unwrap_or_default())
    .bind(user.user_id)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "USER_ENABLE_MFA",
        "USER",
        Some(user.user_id.to_string()),
        None,
        None,
    )
    .await;

    Ok(Json(serde_json::json!({
        "totp_enabled": true,
        "recovery_codes": recovery_codes,
    })))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/totp/recovery-codes/regenerate",
    request_body = TotpCodeRequest,
    responses((status = 200))
)]
pub async fn totp_regenerate_recovery_codes(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
    user: AuthUser,
    Json(req): Json<TotpCodeRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(client_ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "MFA 校验过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }
    let (enc_opt, enabled): (Option<Vec<u8>>, bool) =
        sqlx::query_as("SELECT totp_secret_enc, totp_enabled FROM tb_iam_users WHERE id = $1")
            .bind(user.user_id)
            .fetch_one(&state.pool)
            .await?;
    if !enabled {
        return Err(ApiError(AppError::Validation(
            "当前账号尚未启用 TOTP 多因素认证".to_owned(),
        )));
    }
    let Some(enc) = enc_opt else {
        return Err(ApiError(AppError::Validation("缺少 TOTP 密钥".to_owned())));
    };
    let raw = state.cipher.open_compact(&enc)?;
    if !verify_totp_code(&raw, &user.username, &req.code)? {
        return Err(ApiError(AppError::InvalidMfaCode));
    }

    let recovery_codes = generate_recovery_codes(DEFAULT_TOTP_RECOVERY_CODE_COUNT);
    let salt = user.user_id.to_string();
    let hashes: Vec<String> = recovery_codes
        .iter()
        .map(|c| hash_recovery_code(&salt, c))
        .collect();

    sqlx::query(
        "UPDATE tb_iam_users SET totp_recovery_hashes = $1, updated_at = NOW() WHERE id = $2",
    )
    .bind(serde_json::to_value(&hashes).unwrap_or_default())
    .bind(user.user_id)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "USER_REGENERATE_MFA_CODES",
        "USER",
        Some(user.user_id.to_string()),
        None,
        None,
    )
    .await;

    Ok(Json(serde_json::json!({
        "recovery_codes": recovery_codes,
    })))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/totp/enroll-complete",
    request_body = TotpEnrollCompleteRequest,
    responses((status = 200, body = TotpEnrollCompleteResponse))
)]
pub async fn totp_enroll_complete(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
    Json(req): Json<TotpEnrollCompleteRequest>,
) -> ApiResult<Json<TotpEnrollCompleteResponse>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    let ua = headers.get(USER_AGENT).and_then(|v| v.to_str().ok());

    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(client_ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "MFA 校验过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }

    let ticket_key = req.enroll_ticket.trim();
    let Some(ticket) = state.mfa_enroll_tickets.peek(ticket_key) else {
        return Err(ApiError(AppError::Unauthorized(
            "引导绑定票据已过期，请返回重新输入账号密码".to_owned(),
        )));
    };

    let raw = state.cipher.open_compact(&ticket.secret_enc)?;
    if !verify_totp_code(&raw, &ticket.username, &req.code)? {
        if state
            .mfa_enroll_tickets
            .record_failure(ticket_key, DEFAULT_MAX_LOGIN_FAILS as u32)
        {
            return Err(ApiError(AppError::Unauthorized(
                "动态码错误次数过多，引导票据已作废，请重新登录".to_owned(),
            )));
        }
        return Err(ApiError(AppError::InvalidMfaCode));
    }

    let Some(consumed) = state.mfa_enroll_tickets.consume(ticket_key) else {
        return Err(ApiError(AppError::Unauthorized(
            "引导绑定票据已失效，请重新登录".to_owned(),
        )));
    };

    // 签发正式 JWT 前再次校验账号状态与令牌版本，防止期间被禁用、锁定或改密
    type UserGuardRow = (
        String,
        Option<chrono::DateTime<Utc>>,
        Option<chrono::DateTime<Utc>>,
        i64,
        String,
        Option<String>,
        Uuid,
        serde_json::Value,
        DateTime<Utc>,
    );
    let (
        user_status,
        locked_until,
        valid_until,
        current_token_version,
        display_name,
        email,
        dept_id,
        ssh_keys_json,
        password_changed_at,
    ): UserGuardRow = sqlx::query_as(
        r#"
        SELECT user_status, locked_until, valid_until, token_version,
               display_name, email, dept_id, ssh_public_keys, password_changed_at
        FROM tb_iam_users
        WHERE id = $1
        "#,
    )
    .bind(consumed.user_id)
    .fetch_one(&state.pool)
    .await?;

    if user_status == "DISABLED" {
        return Err(ApiError(AppError::AccountDisabled));
    }
    if let Some(until) = valid_until
        && until <= Utc::now()
    {
        return Err(ApiError(AppError::AccountExpired));
    }
    if user_status == "LOCKED" && locked_until.is_none_or(|until| until > Utc::now()) {
        return Err(ApiError(AppError::AccountLocked));
    }
    if current_token_version != consumed.token_version {
        return Err(ApiError(AppError::Unauthorized(
            "账号凭据状态已变更，请重新登录".to_owned(),
        )));
    }

    let recovery_codes = generate_recovery_codes(DEFAULT_TOTP_RECOVERY_CODE_COUNT);
    let salt = consumed.user_id.to_string();
    let hashes: Vec<String> = recovery_codes
        .iter()
        .map(|c| hash_recovery_code(&salt, c))
        .collect();

    let baseline = load_security_baseline(&state.pool).await;
    let ttl_secs = baseline.login_session_ttl_hours * 3600;
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        r#"
        UPDATE tb_iam_users
        SET totp_secret_enc = $1, totp_enabled = TRUE, totp_recovery_hashes = $2,
            failed_attempts = 0, user_status = 'ACTIVE', locked_until = NULL, updated_at = NOW()
        WHERE id = $3
        "#,
    )
    .bind(&consumed.secret_enc)
    .bind(serde_json::to_value(&hashes).unwrap_or_default())
    .bind(consumed.user_id)
    .execute(&mut *tx)
    .await?;

    let session_id = crate::auth::create_login_session_in_tx(
        &mut tx,
        consumed.user_id,
        client_ip,
        ua,
        ttl_secs,
        baseline.max_login_sessions_per_user,
        baseline.login_session_kick_oldest,
        baseline.login_idle_timeout_mins,
    )
    .await?;
    tx.commit().await?;

    let token = issue_jwt(
        state.config.jwt_secret.expose_secret(),
        consumed.user_id,
        &consumed.username,
        &consumed.role_code,
        current_token_version,
        session_id,
        ttl_secs,
    )?;
    let (_role_codes, perms_set) =
        load_user_roles_and_permissions(&state.pool, consumed.user_id, &consumed.role_code).await?;
    let mut permissions: Vec<String> = perms_set.into_iter().collect();
    permissions.sort();

    record_login_log(
        &state.pool,
        Some(consumed.user_id),
        &consumed.username,
        client_ip,
        LoginEventType::LoginOk,
        ua,
        Some("首次强制 OTP 引导扫码绑定并登录成功"),
    )
    .await;

    Ok(Json(TotpEnrollCompleteResponse {
        token,
        user: UserProfile {
            id: consumed.user_id,
            username: consumed.username,
            display_name,
            email,
            dept_id,
            role_code: consumed.role_code,
            permissions,
            totp_enabled: true,
            recovery_codes_remaining: recovery_codes.len(),
            ssh_public_keys: serde_json::from_value(ssh_keys_json).unwrap_or_default(),
            password_expires_in_days: compute_password_expiry_warning(
                password_changed_at,
                baseline,
            ),
        },
        recovery_codes,
    }))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/totp/disable",
    request_body = TotpCodeRequest,
    responses((status = 200))
)]
pub async fn totp_disable(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
    user: AuthUser,
    Json(req): Json<TotpCodeRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(client_ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "MFA 校验过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }
    let baseline = load_security_baseline(&state.pool).await;
    if baseline.mfa_force_global {
        return Err(ApiError(AppError::Forbidden(
            "系统已启用全局强制 OTP 动态口令认证，无法自行停用".to_owned(),
        )));
    }

    let (enc_opt, hashes_json): (Option<Vec<u8>>, serde_json::Value) = sqlx::query_as(
        "SELECT totp_secret_enc, totp_recovery_hashes FROM tb_iam_users WHERE id = $1",
    )
    .bind(user.user_id)
    .fetch_one(&state.pool)
    .await?;

    let Some(enc) = enc_opt else {
        return Err(ApiError(AppError::Validation(
            "当前账号未配置 OTP 密钥，无法执行停用校验".to_owned(),
        )));
    };
    let raw = state.cipher.open_compact(&enc)?;
    let totp_ok = verify_totp_code(&raw, &user.username, &req.code)?;
    let mut hashes: Vec<String> = serde_json::from_value(hashes_json).unwrap_or_default();
    let recovery_ok = if !totp_ok {
        verify_and_consume_recovery_code(&mut hashes, &user.user_id.to_string(), &req.code)
    } else {
        false
    };
    if !totp_ok && !recovery_ok {
        return Err(ApiError(AppError::InvalidMfaCode));
    }

    sqlx::query(
        "UPDATE tb_iam_users SET totp_enabled = FALSE, totp_secret_enc = NULL, totp_recovery_hashes = '[]'::jsonb, updated_at = NOW() WHERE id = $1",
    )
    .bind(user.user_id)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "USER_DISABLE_MFA",
        "USER",
        Some(user.user_id.to_string()),
        None,
        None,
    )
    .await;

    Ok(Json(serde_json::json!({ "totp_enabled": false })))
}

/// 密码过期 / 强制改密引导完成接口（使用短效 `pwd_reset_ticket` 原地改密并签发正式登录态）。
#[utoipa::path(
    post,
    path = "/api/v1/auth/password/expired-reset",
    request_body = ExpiredPasswordResetRequest,
    responses((status = 200, body = LoginResponse))
)]
pub async fn password_expired_reset(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
    Json(req): Json<ExpiredPasswordResetRequest>,
) -> ApiResult<Json<LoginResponse>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    let ua = headers.get(USER_AGENT).and_then(|v| v.to_str().ok());

    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(client_ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "敏感操作过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }

    let Some(consumed) = state
        .pwd_reset_tickets
        .consume(req.pwd_reset_ticket.trim())
    else {
        return Err(ApiError(AppError::Unauthorized(
            "改密引导票据已过期，请返回重新输入账号密码".to_owned(),
        )));
    };

    let pwd_policy = load_password_policy(&state.pool).await;
    validate_password_against_policy(
        &req.new_password,
        pwd_policy,
        "新密码",
        Some(&consumed.username),
    )?;

    type UserPwdRow = (
        String,
        String,
        Option<String>,
        Uuid,
        bool,
        serde_json::Value,
        serde_json::Value,
        String,
        Option<DateTime<Utc>>,
        Option<DateTime<Utc>>,
        i64,
    );
    let (
        current_hash,
        display_name,
        email,
        dept_id,
        totp_enabled,
        recovery_hashes_json,
        ssh_keys_json,
        user_status,
        locked_until,
        valid_until,
        current_token_version,
    ): UserPwdRow = sqlx::query_as(
        r#"
        SELECT password_hash, display_name, email, dept_id, totp_enabled,
               totp_recovery_hashes, ssh_public_keys, user_status,
               locked_until, valid_until, token_version
        FROM tb_iam_users
        WHERE id = $1
        "#,
    )
    .bind(consumed.user_id)
    .fetch_one(&state.pool)
    .await?;

    if user_status == "DISABLED" {
        return Err(ApiError(AppError::AccountDisabled));
    }
    if let Some(until) = valid_until
        && until <= Utc::now()
    {
        return Err(ApiError(AppError::AccountExpired));
    }
    if user_status == "LOCKED" && locked_until.is_none_or(|until| until > Utc::now()) {
        return Err(ApiError(AppError::AccountLocked));
    }
    if current_token_version != consumed.token_version {
        return Err(ApiError(AppError::Unauthorized(
            "账号凭据状态已变更，请重新登录".to_owned(),
        )));
    }
    if verify_password(&req.new_password, &current_hash)? {
        return Err(ApiError(AppError::Validation(
            "新密码不能与当前已过期密码相同".to_owned(),
        )));
    }

    let new_hash = hash_password(&req.new_password)?;
    let next_tv = current_token_version + 1;
    sqlx::query(
        r#"
        UPDATE tb_iam_users
        SET password_hash = $1, password_changed_at = NOW(), must_change_password = FALSE,
            failed_attempts = 0, user_status = 'ACTIVE', locked_until = NULL,
            token_version = $2, updated_at = NOW()
        WHERE id = $3
        "#,
    )
    .bind(new_hash)
    .bind(next_tv)
    .bind(consumed.user_id)
    .execute(&state.pool)
    .await?;

    let _ = sqlx::query(
        "UPDATE tb_iam_login_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(consumed.user_id)
    .execute(&state.pool)
    .await;

    let baseline = load_security_baseline(&state.pool).await;
    let ttl_secs = baseline.login_session_ttl_hours * 3600;
    let session_id = create_login_session(
        &state.pool,
        consumed.user_id,
        client_ip,
        ua,
        ttl_secs,
        baseline.max_login_sessions_per_user,
        baseline.login_session_kick_oldest,
    )
    .await?;

    let token = issue_jwt(
        state.config.jwt_secret.expose_secret(),
        consumed.user_id,
        &consumed.username,
        &consumed.role_code,
        next_tv,
        session_id,
        ttl_secs,
    )?;
    let (_role_codes, perms_set) =
        load_user_roles_and_permissions(&state.pool, consumed.user_id, &consumed.role_code).await?;
    let mut permissions: Vec<String> = perms_set.into_iter().collect();
    permissions.sort();

    record_login_log(
        &state.pool,
        Some(consumed.user_id),
        &consumed.username,
        client_ip,
        LoginEventType::LoginOk,
        ua,
        Some("密码过期强制更新并登录成功"),
    )
    .await;

    let recovery_hashes: Vec<String> =
        serde_json::from_value(recovery_hashes_json).unwrap_or_default();
    let ssh_public_keys: Vec<String> = serde_json::from_value(ssh_keys_json).unwrap_or_default();

    Ok(Json(LoginResponse {
        token,
        user: Some(UserProfile {
            id: consumed.user_id,
            username: consumed.username,
            display_name,
            email,
            dept_id,
            role_code: consumed.role_code,
            permissions,
            totp_enabled,
            recovery_codes_remaining: recovery_hashes.len(),
            ssh_public_keys,
            password_expires_in_days: None,
        }),
        mfa_enroll_required: false,
        enroll_ticket: None,
        secret_base32: None,
        otpauth_url: None,
        password_change_required: false,
        pwd_reset_ticket: None,
        password_change_reason: None,
    }))
}

/// 敏感操作 OTP 二次验证接口（校验通过后签发 10 分钟有效的 `stepup_token`）。
#[utoipa::path(
    post,
    path = "/api/v1/auth/mfa/stepup",
    request_body = TotpCodeRequest,
    responses((status = 200, body = MfaStepupResponse))
)]
pub async fn mfa_stepup(
    State(state): State<AppState>,
    headers: HeaderMap,
    addr: ConnectInfo<SocketAddr>,
    user: AuthUser,
    Json(req): Json<TotpCodeRequest>,
) -> ApiResult<Json<MfaStepupResponse>> {
    let client_ip = extract_client_ip(&state, &headers, addr);
    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(client_ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "OTP 校验过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }

    let (enc_opt, enabled, hashes_json): (Option<Vec<u8>>, bool, serde_json::Value) =
        sqlx::query_as(
            "SELECT totp_secret_enc, totp_enabled, totp_recovery_hashes FROM tb_iam_users WHERE id = $1",
        )
        .bind(user.user_id)
        .fetch_one(&state.pool)
        .await?;

    if !enabled {
        let (stepup_token, expires_in_secs) = state.mfa_stepup_tokens.issue(user.user_id);
        return Ok(Json(MfaStepupResponse {
            stepup_token,
            expires_in_secs,
        }));
    }

    let Some(enc) = enc_opt else {
        return Err(ApiError(AppError::Validation("缺少 OTP 密钥配置".to_owned())));
    };
    let raw = state.cipher.open_compact(&enc)?;
    let totp_ok = verify_totp_code(&raw, &user.username, &req.code)?;
    let mut recovery_ok = false;
    if !totp_ok {
        let mut hashes: Vec<String> =
            serde_json::from_value(hashes_json.clone()).unwrap_or_default();
        if verify_and_consume_recovery_code(&mut hashes, &user.user_id.to_string(), &req.code) {
            let res = sqlx::query(
                "UPDATE tb_iam_users SET totp_recovery_hashes = $1, updated_at = NOW() WHERE id = $2 AND totp_recovery_hashes = $3",
            )
            .bind(serde_json::to_value(&hashes).unwrap_or_default())
            .bind(user.user_id)
            .bind(&hashes_json)
            .execute(&state.pool)
            .await?;
            if res.rows_affected() == 1 {
                recovery_ok = true;
            }
        }
    }
    if !totp_ok && !recovery_ok {
        return Err(ApiError(AppError::InvalidMfaCode));
    }

    let (stepup_token, expires_in_secs) = state.mfa_stepup_tokens.issue(user.user_id);
    Ok(Json(MfaStepupResponse {
        stepup_token,
        expires_in_secs,
    }))
}

/// 列出当前用户所有活跃 Web 登录会话（设备列表）。
#[utoipa::path(get, path = "/api/v1/auth/sessions", responses((status = 200, body = [LoginSessionItem])))]
pub async fn list_my_login_sessions(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<LoginSessionItem>>> {
    type Row = (
        Uuid,
        String,
        Option<String>,
        DateTime<Utc>,
        DateTime<Utc>,
        DateTime<Utc>,
    );
    let baseline = load_security_baseline(&state.pool).await;
    let idle_cutoff = if baseline.login_idle_timeout_mins > 0 {
        Some(Utc::now() - chrono::Duration::minutes(baseline.login_idle_timeout_mins as i64))
    } else {
        None
    };
    let rows: Vec<Row> = sqlx::query_as(
        r#"
        SELECT id, host(client_ip), user_agent, created_at, last_active_at, expires_at
        FROM tb_iam_login_sessions
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
          AND ($2::timestamptz IS NULL OR last_active_at >= $2)
        ORDER BY last_active_at DESC
        "#,
    )
    .bind(user.user_id)
    .bind(idle_cutoff)
    .fetch_all(&state.pool)
    .await?;

    let items = rows
        .into_iter()
        .map(
            |(id, client_ip, user_agent, created_at, last_active_at, expires_at)| {
                LoginSessionItem {
                    id,
                    client_ip,
                    user_agent,
                    created_at,
                    last_active_at,
                    expires_at,
                    is_current: user.session_id == Some(id),
                }
            },
        )
        .collect();

    Ok(Json(items))
}

/// 下线当前用户指定的某个 Web 登录会话。
#[utoipa::path(delete, path = "/api/v1/auth/sessions/{id}", responses((status = 200)))]
pub async fn revoke_my_login_session(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    let affected = sqlx::query(
        "UPDATE tb_iam_login_sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
    )
    .bind(id)
    .bind(user.user_id)
    .execute(&state.pool)
    .await?
    .rows_affected();

    if affected == 0 {
        return Err(ApiError(AppError::NotFound("登录会话不存在或已下线".to_owned())));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// 一键下线当前用户除当前浏览器外的其他全部 Web 登录会话。
#[utoipa::path(post, path = "/api/v1/auth/sessions/revoke-others", responses((status = 200)))]
pub async fn revoke_other_login_sessions(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<serde_json::Value>> {
    let affected = if let Some(current_sid) = user.session_id {
        sqlx::query(
            "UPDATE tb_iam_login_sessions SET revoked_at = NOW() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL AND expires_at > NOW()",
        )
        .bind(user.user_id)
        .bind(current_sid)
        .execute(&state.pool)
        .await?
        .rows_affected()
    } else {
        0
    };
    Ok(Json(serde_json::json!({ "revoked": affected })))
}
