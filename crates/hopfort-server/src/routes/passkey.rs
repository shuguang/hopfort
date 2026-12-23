//! Passkey / WebAuthn (FIDO2) 注册、管理与免密登录接口（支持 macOS Touch ID / Windows Hello / 硬件密钥）。

use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, Path, State};
use axum::http::HeaderMap;
use axum::http::header::{HOST, ORIGIN, USER_AGENT};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, LoginEventType,
};
use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use url::Url;
use utoipa::ToSchema;
use uuid::Uuid;
use webauthn_rs::prelude::{
    CreationChallengeResponse, CredentialID, Passkey, PublicKeyCredential,
    RegisterPublicKeyCredential, RequestChallengeResponse, Webauthn, WebauthnBuilder,
};

use crate::audit::{record_change_log, record_login_log};
use crate::auth::{
    AuthUser, check_ip_allowed, create_login_session, extract_client_ip, issue_jwt,
    load_user_roles_and_permissions, require_mfa_stepup,
};
use crate::error::{ApiError, ApiResult};
use crate::routes::auth::{LoginResponse, UserProfile};
use crate::routes::settings::load_security_baseline;
use crate::state::{AppState, PasskeyChallengeKind};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/auth/passkeys", get(list_my_passkeys))
        .route("/auth/passkeys/register/start", post(register_passkey_start))
        .route("/auth/passkeys/register/finish", post(register_passkey_finish))
        .route("/auth/passkeys/{id}", delete(delete_my_passkey))
        .route("/auth/passkeys/login/start", post(login_passkey_start))
        .route("/auth/passkeys/login/finish", post(login_passkey_finish))
}

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct PasskeyItem {
    pub id: Uuid,
    pub passkey_name: String,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct PasskeyRegisterStartResponse {
    pub challenge_id: String,
    pub options: CreationChallengeResponse,
}

#[derive(Debug, Deserialize)]
pub struct PasskeyRegisterFinishRequest {
    pub challenge_id: String,
    pub passkey_name: Option<String>,
    pub credential: RegisterPublicKeyCredential,
}

#[derive(Debug, Deserialize)]
pub struct PasskeyLoginStartRequest {
    pub username: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct PasskeyLoginStartResponse {
    pub challenge_id: String,
    pub options: RequestChallengeResponse,
}

#[derive(Debug, Deserialize)]
pub struct PasskeyLoginFinishRequest {
    pub challenge_id: String,
    pub credential: PublicKeyCredential,
}

fn build_webauthn_for_origin(rp_id: &str, rp_origin: &str) -> ApiResult<Webauthn> {
    let url = Url::parse(rp_origin)
        .map_err(|_| ApiError(AppError::Validation("无效的 WebAuthn Origin".to_owned())))?;
    WebauthnBuilder::new(rp_id, &url)
        .map_err(|e| ApiError(AppError::Validation(format!("WebAuthn 初始化失败: {e}"))))?
        .rp_name("HopFort 步哨")
        .build()
        .map_err(|e| ApiError(AppError::Internal(format!("构建 WebAuthn 实例失败: {e}"))))
}

fn resolve_webauthn_from_headers(headers: &HeaderMap) -> ApiResult<(String, String, Webauthn)> {
    let origin_str = headers
        .get(ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError(AppError::Validation(
                "缺少请求 Origin 头，无法初始化 Passkey".to_owned(),
            ))
        })?;

    let url = Url::parse(origin_str)
        .map_err(|_| ApiError(AppError::Validation("请求 Origin 格式无效".to_owned())))?;

    let host = url.host_str().unwrap_or_default();
    if host.is_empty() || host.parse::<IpAddr>().is_ok() {
        return Err(ApiError(AppError::Validation(
            "浏览器 Passkey 仅支持 localhost 或 HTTPS 域名访问，请改用 http://localhost:8080 后重试"
                .to_owned(),
        )));
    }
    if url.scheme() != "https" && host != "localhost" {
        return Err(ApiError(AppError::Validation(
            "非本机环境必须通过 HTTPS 域名访问才能使用 Passkey".to_owned(),
        )));
    }
    // 校验 Origin 与 HTTP Host 头域名一致，防止伪造 Origin 绕过
    if let Some(req_host) = headers
        .get(HOST)
        .and_then(|v| v.to_str().ok())
        .map(|h| h.split(':').next().unwrap_or(h).trim())
        .filter(|h| !h.is_empty())
        && !req_host.eq_ignore_ascii_case(host)
    {
        return Err(ApiError(AppError::Forbidden(
            "请求 Origin 与服务域名不匹配，已拒绝 Passkey 认证".to_owned(),
        )));
    }

    let webauthn = build_webauthn_for_origin(host, origin_str)?;
    Ok((host.to_owned(), origin_str.to_owned(), webauthn))
}

#[utoipa::path(get, path = "/api/v1/auth/passkeys", responses((status = 200, body = [PasskeyItem])))]
pub async fn list_my_passkeys(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<PasskeyItem>>> {
    let items: Vec<PasskeyItem> = sqlx::query_as(
        r#"
        SELECT id, passkey_name, created_at, last_used_at
        FROM tb_iam_passkeys
        WHERE user_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(user.user_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(items))
}

pub async fn register_passkey_start(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
) -> ApiResult<Json<PasskeyRegisterStartResponse>> {
    require_mfa_stepup(&state, &user, &headers).await?;
    let (rp_id, rp_origin, webauthn) = resolve_webauthn_from_headers(&headers)?;

    let (display_name,): (String,) =
        sqlx::query_as("SELECT display_name FROM tb_iam_users WHERE id = $1")
            .bind(user.user_id)
            .fetch_one(&state.pool)
            .await?;

    let existing_rows: Vec<(serde_json::Value,)> =
        sqlx::query_as("SELECT passkey_json FROM tb_iam_passkeys WHERE user_id = $1")
            .bind(user.user_id)
            .fetch_all(&state.pool)
            .await?;

    let exclude_creds: Vec<CredentialID> = existing_rows
        .into_iter()
        .filter_map(|(v,)| serde_json::from_value::<Passkey>(v).ok())
        .map(|pk| pk.cred_id().clone())
        .collect();

    let (ccr, reg_state) = webauthn
        .start_passkey_registration(
            user.user_id,
            &user.username,
            &display_name,
            if exclude_creds.is_empty() {
                None
            } else {
                Some(exclude_creds)
            },
        )
        .map_err(|e| ApiError(AppError::Internal(format!("启动 Passkey 绑定失败: {e}"))))?;

    let challenge_id = state.passkey_challenges.issue(
        rp_id,
        rp_origin,
        PasskeyChallengeKind::Register {
            user_id: user.user_id,
            state: reg_state,
        },
    );

    Ok(Json(PasskeyRegisterStartResponse {
        challenge_id,
        options: ccr,
    }))
}

pub async fn register_passkey_finish(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(req): Json<PasskeyRegisterFinishRequest>,
) -> ApiResult<Json<PasskeyItem>> {
    require_mfa_stepup(&state, &user, &headers).await?;
    let Some(entry) = state.passkey_challenges.consume(req.challenge_id.trim()) else {
        return Err(ApiError(AppError::Validation(
            "Passkey 绑定挑战已过期，请重新点击添加".to_owned(),
        )));
    };
    let PasskeyChallengeKind::Register {
        user_id,
        state: reg_state,
    } = entry.kind
    else {
        return Err(ApiError(AppError::Validation("无效的绑定挑战类型".to_owned())));
    };
    if user_id != user.user_id {
        return Err(ApiError(AppError::Forbidden("挑战与当前账号不匹配".to_owned())));
    }

    let webauthn = build_webauthn_for_origin(&entry.rp_id, &entry.rp_origin)?;
    let passkey = webauthn
        .finish_passkey_registration(&req.credential, &reg_state)
        .map_err(|e| ApiError(AppError::Validation(format!("Passkey 校验失败: {e}"))))?;

    let cred_id_b64 = URL_SAFE_NO_PAD.encode(passkey.cred_id().as_ref());
    let passkey_json = serde_json::to_value(&passkey)
        .map_err(|e| ApiError(AppError::Internal(format!("序列化 Passkey 失败: {e}"))))?;
    let name = req
        .passkey_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("本机 Passkey")
        .chars()
        .take(120)
        .collect::<String>();

    let id = Uuid::now_v7();
    let now = Utc::now();
    sqlx::query(
        r#"
        INSERT INTO tb_iam_passkeys (id, user_id, credential_id, passkey_name, passkey_json, created_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        "#,
    )
    .bind(id)
    .bind(user.user_id)
    .bind(&cred_id_b64)
    .bind(&name)
    .bind(passkey_json)
    .bind(now)
    .execute(&state.pool)
    .await?;

    record_change_log(
        &state.pool,
        &user,
        "USER_PASSKEY_ADD",
        "USER",
        Some(user.user_id.to_string()),
        None,
        Some(serde_json::json!({ "passkey_name": name })),
    )
    .await;

    Ok(Json(PasskeyItem {
        id,
        passkey_name: name,
        created_at: now,
        last_used_at: None,
    }))
}

#[utoipa::path(delete, path = "/api/v1/auth/passkeys/{id}", responses((status = 200)))]
pub async fn delete_my_passkey(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    require_mfa_stepup(&state, &user, &headers).await?;
    let deleted: Option<(String,)> = sqlx::query_as(
        "DELETE FROM tb_iam_passkeys WHERE id = $1 AND user_id = $2 RETURNING passkey_name",
    )
    .bind(id)
    .bind(user.user_id)
    .fetch_optional(&state.pool)
    .await?;

    let Some((name,)) = deleted else {
        return Err(ApiError(AppError::NotFound("Passkey 不存在".to_owned())));
    };

    record_change_log(
        &state.pool,
        &user,
        "USER_PASSKEY_DELETE",
        "USER",
        Some(user.user_id.to_string()),
        None,
        Some(serde_json::json!({ "passkey_name": name })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn login_passkey_start(
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<PasskeyLoginStartRequest>,
) -> ApiResult<Json<PasskeyLoginStartResponse>> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    if let Err(retry_after_secs) = state.login_rate_limiter.check_ip(client_ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "当前来源 IP 登录尝试过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }
    if !check_ip_allowed(&state.pool, client_ip).await? {
        return Err(ApiError(AppError::Forbidden(
            "当前来源 IP 不在允许访问范围内".to_owned(),
        )));
    }
    let (rp_id, rp_origin, webauthn) = resolve_webauthn_from_headers(&headers)?;

    let username_opt = req
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let passkeys: Vec<Passkey> = if let Some(uname) = username_opt {
        let user_row: Option<(Uuid,)> =
            sqlx::query_as("SELECT id FROM tb_iam_users WHERE username = $1")
                .bind(uname)
                .fetch_optional(&state.pool)
                .await?;
        let Some((uid,)) = user_row else {
            return Err(ApiError(AppError::Unauthorized(
                "该账号不存在或尚未绑定 Passkey".to_owned(),
            )));
        };
        let rows: Vec<(serde_json::Value,)> =
            sqlx::query_as("SELECT passkey_json FROM tb_iam_passkeys WHERE user_id = $1")
                .bind(uid)
                .fetch_all(&state.pool)
                .await?;
        rows.into_iter()
            .filter_map(|(v,)| serde_json::from_value::<Passkey>(v).ok())
            .collect()
    } else {
        let rows: Vec<(serde_json::Value,)> =
            sqlx::query_as("SELECT passkey_json FROM tb_iam_passkeys ORDER BY last_used_at DESC NULLS LAST LIMIT 500")
                .fetch_all(&state.pool)
                .await?;
        rows.into_iter()
            .filter_map(|(v,)| serde_json::from_value::<Passkey>(v).ok())
            .collect()
    };

    if passkeys.is_empty() {
        return Err(ApiError(AppError::Validation(
            "尚未绑定 Passkey，请先使用密码登录后在「个人中心 → Passkey 密钥」绑定".to_owned(),
        )));
    }

    let (rcr, auth_state) = webauthn
        .start_passkey_authentication(&passkeys)
        .map_err(|e| ApiError(AppError::Internal(format!("启动 Passkey 认证失败: {e}"))))?;
    let challenge_id = state.passkey_challenges.issue(
        rp_id,
        rp_origin,
        PasskeyChallengeKind::Auth { state: auth_state },
    );
    Ok(Json(PasskeyLoginStartResponse {
        challenge_id,
        options: rcr,
    }))
}

pub async fn login_passkey_finish(
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<PasskeyLoginFinishRequest>,
) -> ApiResult<Json<LoginResponse>> {
    let client_ip = extract_client_ip(&headers, addr, &state.config.trusted_proxies);
    let ua = headers.get(USER_AGENT).and_then(|v| v.to_str().ok());

    if !check_ip_allowed(&state.pool, client_ip).await? {
        return Err(ApiError(AppError::Forbidden(
            "当前来源 IP 不在允许访问范围内".to_owned(),
        )));
    }

    let Some(entry) = state.passkey_challenges.consume(req.challenge_id.trim()) else {
        return Err(ApiError(AppError::Unauthorized(
            "Passkey 登录挑战已过期，请重试".to_owned(),
        )));
    };
    let webauthn = build_webauthn_for_origin(&entry.rp_id, &entry.rp_origin)?;

    let PasskeyChallengeKind::Auth { state: auth_state } = entry.kind else {
        return Err(ApiError(AppError::Validation("无效的登录挑战类型".to_owned())));
    };

    let auth_result = webauthn
        .finish_passkey_authentication(&req.credential, &auth_state)
        .map_err(|_| ApiError(AppError::Unauthorized("Passkey 验证未通过".to_owned())))?;
    let cred_b64 = URL_SAFE_NO_PAD.encode(auth_result.cred_id().as_ref());
    let row: Option<(Uuid, Uuid, serde_json::Value)> = sqlx::query_as(
        "SELECT id, user_id, passkey_json FROM tb_iam_passkeys WHERE credential_id = $1",
    )
    .bind(&cred_b64)
    .fetch_optional(&state.pool)
    .await?;
    let Some((matched_pk_id, user_id, pk_val)) = row else {
        return Err(ApiError(AppError::Unauthorized(
            "该 Passkey 未在本系统注册或已被移除".to_owned(),
        )));
    };
    let mut passkey: Passkey = serde_json::from_value(pk_val)
        .map_err(|_| ApiError(AppError::Internal("解析 Passkey 凭证失败".to_owned())))?;

    // 更新防克隆签名计数器与最近使用时间
    passkey.update_credential(&auth_result);
    if let Ok(updated_json) = serde_json::to_value(&passkey) {
        let _ = sqlx::query(
            "UPDATE tb_iam_passkeys SET passkey_json = $1, last_used_at = NOW() WHERE id = $2",
        )
        .bind(updated_json)
        .bind(matched_pk_id)
        .execute(&state.pool)
        .await;
    }

    #[derive(sqlx::FromRow)]
    struct PasskeyUserRow {
        username: String,
        display_name: String,
        email: Option<String>,
        dept_id: Uuid,
        role_code: String,
        totp_enabled: bool,
        totp_recovery_hashes: serde_json::Value,
        ssh_public_keys: serde_json::Value,
        user_status: String,
        locked_until: Option<DateTime<Utc>>,
        valid_until: Option<DateTime<Utc>>,
        token_version: i64,
    }

    let Some(u): Option<PasskeyUserRow> = sqlx::query_as(
        r#"
        SELECT username, display_name, email, dept_id, role_code, totp_enabled,
               totp_recovery_hashes, ssh_public_keys, user_status, locked_until,
               valid_until, token_version
        FROM tb_iam_users
        WHERE id = $1
        "#,
    )
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await?
    else {
        return Err(ApiError(AppError::Unauthorized("账号不存在".to_owned())));
    };

    if u.user_status == "DISABLED" {
        return Err(ApiError(AppError::AccountDisabled));
    }
    if let Some(until) = u.valid_until
        && until <= Utc::now()
    {
        return Err(ApiError(AppError::AccountExpired));
    }
    if u.user_status == "LOCKED" && u.locked_until.is_none_or(|until| until > Utc::now()) {
        return Err(ApiError(AppError::AccountLocked));
    }

    sqlx::query(
        "UPDATE tb_iam_users SET failed_attempts = 0, user_status = 'ACTIVE', locked_until = NULL, updated_at = NOW() WHERE id = $1",
    )
    .bind(user_id)
    .execute(&state.pool)
    .await?;

    let baseline = load_security_baseline(&state.pool).await;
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
        &u.username,
        &u.role_code,
        u.token_version,
        session_id,
        ttl_secs,
    )?;
    let (_role_codes, perms_set) =
        load_user_roles_and_permissions(&state.pool, user_id, &u.role_code).await?;
    let mut permissions: Vec<String> = perms_set.into_iter().collect();
    permissions.sort();

    record_login_log(
        &state.pool,
        Some(user_id),
        &u.username,
        client_ip,
        LoginEventType::LoginOk,
        ua,
        Some("Passkey 免密登录成功"),
    )
    .await;

    let recovery_hashes: Vec<String> =
        serde_json::from_value(u.totp_recovery_hashes).unwrap_or_default();
    let ssh_public_keys: Vec<String> =
        serde_json::from_value(u.ssh_public_keys).unwrap_or_default();

    Ok(Json(LoginResponse {
        token,
        user: Some(UserProfile {
            id: user_id,
            username: u.username,
            display_name: u.display_name,
            email: u.email,
            dept_id: u.dept_id,
            role_code: u.role_code,
            permissions,
            totp_enabled: u.totp_enabled,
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
