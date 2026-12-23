//! JWT 认证、令牌吊销（token_version）、实时动态 RBAC 权限码校验与防伪造 IP 提取。

use std::collections::HashSet;
use std::net::{IpAddr, SocketAddr};
use std::str::FromStr;

use axum::extract::FromRequestParts;
use axum::http::HeaderMap;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use chrono::Utc;
use ipnetwork::IpNetwork;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use hopfort_types::{ALL_PERMISSIONS, AppError, ROLE_ADMIN};
use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// 将 IPv4-mapped IPv6（如 ::ffff:127.0.0.1）归一化为标准 IPv4，避免规则匹配遗漏。
fn normalize_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6
            .to_ipv4_mapped()
            .map(IpAddr::V4)
            .unwrap_or(IpAddr::V6(v6)),
        IpAddr::V4(v4) => IpAddr::V4(v4),
    }
}

/// 严格校验单条来源 IP 规则（支持单 IP、CIDR、同协议族 `start-end` 区间与 IPv4 通配符）。
fn validate_ip_rule(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("IP 规则不能为空".to_owned());
    }
    if trimmed == "*" {
        return Ok("*".to_owned());
    }
    if let Some((left, right)) = trimmed.split_once('-') {
        let start = IpAddr::from_str(left.trim())
            .map_err(|_| format!("IP 区间起始地址无效: {}", left.trim()))?;
        let end = IpAddr::from_str(right.trim())
            .map_err(|_| format!("IP 区间结束地址无效: {}", right.trim()))?;
        match (normalize_ip(start), normalize_ip(end)) {
            (IpAddr::V4(a), IpAddr::V4(b)) if u32::from(a) <= u32::from(b) => {
                return Ok(format!("{a}-{b}"));
            }
            (IpAddr::V6(a), IpAddr::V6(b)) if u128::from(a) <= u128::from(b) => {
                return Ok(format!("{a}-{b}"));
            }
            _ => {
                return Err(format!(
                    "IP 区间不合法（需同为 IPv4 或 IPv6 且起始地址 ≤ 结束地址）: {trimmed}"
                ));
            }
        }
    }
    if trimmed.contains('/') {
        let net = IpNetwork::from_str(trimmed)
            .map_err(|_| format!("CIDR 网段格式无效: {trimmed}"))?;
        return Ok(net.to_string());
    }
    if trimmed.contains('*') {
        let parts: Vec<&str> = trimmed.split('.').collect();
        if parts.len() == 4
            && parts.iter().all(|p| *p == "*" || p.parse::<u8>().is_ok())
            && parts.iter().any(|p| *p != "*")
        {
            return Ok(parts
                .into_iter()
                .map(|p| {
                    if p == "*" {
                        "*".to_owned()
                    } else {
                        p.parse::<u8>().unwrap_or(0).to_string()
                    }
                })
                .collect::<Vec<_>>()
                .join("."));
        }
        return Err(format!(
            "IPv4 通配符格式无效（示例：192.168.1.* 或 10.0.*.*）: {trimmed}"
        ));
    }
    let ip = IpAddr::from_str(trimmed).map_err(|_| format!("IP 地址格式无效: {trimmed}"))?;
    Ok(normalize_ip(ip).to_string())
}

/// 校验全局 IP 黑白名单表达式（支持单 IP、CIDR、IP 区间与 IPv4 通配符，禁止单独使用 `*` 防止误封全网）。
pub fn validate_ip_blacklist_pattern(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed == "*" || trimmed == "*.*.*.*" {
        return Err(
            "IP 黑白名单禁止使用全通配 `*`，请指定具体 IP、CIDR 网段、区间或子网通配符".to_owned(),
        );
    }
    validate_ip_rule(trimmed)
}

/// 判断客户端 IP 是否命中单条 IP 规则。
pub fn ip_matches_rule(client_ip: IpAddr, rule: &str) -> bool {
    let trimmed = rule.trim();
    if trimmed == "*" {
        return true;
    }
    let cip = normalize_ip(client_ip);
    if let Some((left, right)) = trimmed.split_once('-') {
        let (Ok(s), Ok(e)) = (IpAddr::from_str(left.trim()), IpAddr::from_str(right.trim())) else {
            return false;
        };
        return match (cip, normalize_ip(s), normalize_ip(e)) {
            (IpAddr::V4(c), IpAddr::V4(a), IpAddr::V4(b)) => {
                let cv = u32::from(c);
                cv >= u32::from(a) && cv <= u32::from(b)
            }
            (IpAddr::V6(c), IpAddr::V6(a), IpAddr::V6(b)) => {
                let cv = u128::from(c);
                cv >= u128::from(a) && cv <= u128::from(b)
            }
            _ => false,
        };
    }
    if trimmed.contains('/') {
        return IpNetwork::from_str(trimmed)
            .map(|net| net.contains(cip))
            .unwrap_or(false);
    }
    if trimmed.contains('*') {
        let IpAddr::V4(v4) = cip else {
            return false;
        };
        let parts: Vec<&str> = trimmed.split('.').collect();
        if parts.len() != 4 {
            return false;
        }
        let octets = v4.octets();
        return parts
            .iter()
            .enumerate()
            .all(|(i, p)| *p == "*" || p.parse::<u8>().map(|v| v == octets[i]).unwrap_or(false));
    }
    IpAddr::from_str(trimmed)
        .map(|ip| normalize_ip(ip) == cip)
        .unwrap_or(false)
}

fn default_token_version() -> i64 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JwtClaims {
    pub sub: Uuid,
    pub username: String,
    pub role: String,
    /// 令牌版本号，与 `tb_iam_users.token_version` 严格比对，实现登出/改密/禁用即时吊销
    #[serde(default = "default_token_version")]
    pub tv: i64,
    /// 有状态 Web 登录会话 ID（关联 `tb_iam_login_sessions.id`，支持单设备下线与并发数限制）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jti: Option<Uuid>,
    pub exp: usize,
    pub iat: usize,
}

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub user_id: Uuid,
    pub username: String,
    pub role_code: String,
    pub role_codes: Vec<String>,
    pub permissions: HashSet<String>,
    pub session_id: Option<Uuid>,
}

impl AuthUser {
    pub fn is_admin(&self) -> bool {
        self.role_code == ROLE_ADMIN || self.role_codes.iter().any(|r| r == ROLE_ADMIN)
    }

    pub fn has_perm(&self, perm: &str) -> bool {
        self.is_admin() || self.permissions.contains(perm)
    }

    pub fn require_perm(&self, perm: &str) -> ApiResult<()> {
        if self.has_perm(perm) {
            Ok(())
        } else {
            Err(ApiError(AppError::Forbidden(format!(
                "缺少操作权限: {perm}"
            ))))
        }
    }

    pub fn require_any_perm(&self, perms: &[&str]) -> ApiResult<()> {
        if perms.iter().any(|p| self.has_perm(p)) {
            Ok(())
        } else {
            Err(ApiError(AppError::Forbidden(
                "当前角色无权访问该资源".to_owned(),
            )))
        }
    }
}

pub fn issue_jwt(
    secret: &str,
    user_id: Uuid,
    username: &str,
    role_code: &str,
    token_version: i64,
    session_id: Uuid,
    ttl_secs: u64,
) -> ApiResult<String> {
    let now = Utc::now().timestamp().max(0) as usize;
    let effective_ttl = ttl_secs.max(60);
    let claims = JwtClaims {
        sub: user_id,
        username: username.to_owned(),
        role: role_code.to_owned(),
        tv: token_version,
        jti: Some(session_id),
        iat: now,
        exp: now + effective_ttl as usize,
    };
    encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| ApiError(AppError::Internal(format!("签发令牌失败: {e}"))))
}

/// 创建有状态 Web 登录会话并执行「空闲会话回收 + 单用户最大同时登录数」策略。
pub async fn create_login_session(
    pool: &PgPool,
    user_id: Uuid,
    client_ip: IpAddr,
    user_agent: Option<&str>,
    ttl_secs: u64,
    max_sessions: usize,
    kick_oldest: bool,
) -> ApiResult<Uuid> {
    let baseline = crate::routes::settings::load_security_baseline(pool).await;
    let mut tx = pool.begin().await?;
    let session_id = create_login_session_in_tx(
        &mut tx,
        user_id,
        client_ip,
        user_agent,
        ttl_secs,
        max_sessions,
        kick_oldest,
        baseline.login_idle_timeout_mins,
    )
    .await?;
    tx.commit().await?;
    Ok(session_id)
}

/// 在已有数据库事务内创建有状态 Web 登录会话（供需要与绑定/改密原子提交的流程复用）。
#[allow(clippy::too_many_arguments)]
pub async fn create_login_session_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: Uuid,
    client_ip: IpAddr,
    user_agent: Option<&str>,
    ttl_secs: u64,
    max_sessions: usize,
    kick_oldest: bool,
    idle_timeout_mins: u64,
) -> ApiResult<Uuid> {
    // 先锁定用户行串行化同用户并发登录，避免竞态突破并发上限
    let _ = sqlx::query("SELECT id FROM tb_iam_users WHERE id = $1 FOR UPDATE")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;

    // 回收已超过空闲超时的旧设备会话，避免“僵尸设备”占满并发名额
    if idle_timeout_mins > 0 {
        let idle_cutoff = Utc::now() - chrono::Duration::minutes(idle_timeout_mins as i64);
        sqlx::query(
            r#"
            UPDATE tb_iam_login_sessions
            SET revoked_at = NOW()
            WHERE user_id = $1 AND revoked_at IS NULL AND last_active_at < $2
            "#,
        )
        .bind(user_id)
        .bind(idle_cutoff)
        .execute(&mut **tx)
        .await?;
    }

    if max_sessions > 0 {
        let active_ids: Vec<(Uuid,)> = sqlx::query_as(
            r#"
            SELECT id FROM tb_iam_login_sessions
            WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
            ORDER BY created_at ASC
            "#,
        )
        .bind(user_id)
        .fetch_all(&mut **tx)
        .await?;

        if active_ids.len() >= max_sessions {
            if !kick_oldest {
                return Err(ApiError(AppError::Forbidden(format!(
                    "已达到最大同时登录会话数上限（{max_sessions} 个），请先在其他设备退出登录"
                ))));
            }
            let kick_count = active_ids.len() - max_sessions + 1;
            let to_kick: Vec<Uuid> = active_ids
                .into_iter()
                .take(kick_count)
                .map(|(id,)| id)
                .collect();
            sqlx::query(
                "UPDATE tb_iam_login_sessions SET revoked_at = NOW() WHERE id = ANY($1)",
            )
            .bind(&to_kick)
            .execute(&mut **tx)
            .await?;
        }
    }

    let session_id = Uuid::now_v7();
    let expires_at = Utc::now() + chrono::Duration::seconds(ttl_secs.max(60) as i64);
    sqlx::query(
        r#"
        INSERT INTO tb_iam_login_sessions (id, user_id, client_ip, user_agent, expires_at)
        VALUES ($1, $2, $3::inet, $4, $5)
        "#,
    )
    .bind(session_id)
    .bind(user_id)
    .bind(client_ip.to_string())
    .bind(user_agent)
    .bind(expires_at)
    .execute(&mut **tx)
    .await?;

    Ok(session_id)
}

/// 高危敏感操作 OTP 二次验证守卫（仅当用户已启用 OTP 且系统开启敏感操作二次验证时生效）。
pub async fn require_mfa_stepup(
    state: &AppState,
    user: &AuthUser,
    headers: &HeaderMap,
) -> ApiResult<()> {
    let baseline = crate::routes::settings::load_security_baseline(&state.pool).await;
    if !baseline.mfa_stepup_enabled {
        return Ok(());
    }
    let totp_enabled: bool = sqlx::query_scalar(
        "SELECT totp_enabled FROM tb_iam_users WHERE id = $1",
    )
    .bind(user.user_id)
    .fetch_optional(&state.pool)
    .await?
    .unwrap_or(false);
    if !totp_enabled {
        return Ok(());
    }
    if let Some(token) = headers
        .get("x-mfa-stepup-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        && state.mfa_stepup_tokens.verify(token, user.user_id)
    {
        return Ok(());
    }
    Err(ApiError(AppError::MfaStepupRequired))
}

/// 加载用户绑定的全部角色编码及其合并后的权限码并集（支持多角色 RBAC）。
pub async fn load_user_roles_and_permissions(
    pool: &PgPool,
    user_id: Uuid,
    primary_role_code: &str,
) -> ApiResult<(Vec<String>, HashSet<String>)> {
    let role_rows: Vec<(String, serde_json::Value)> = sqlx::query_as(
        r#"
        SELECT r.role_code, r.permissions
        FROM tb_iam_roles r
        WHERE r.role_code = $1
           OR r.role_code IN (SELECT ur.role_code FROM tb_iam_user_roles ur WHERE ur.user_id = $2)
        ORDER BY r.is_builtin DESC, r.role_code ASC
        "#,
    )
    .bind(primary_role_code)
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    let mut role_codes = Vec::with_capacity(role_rows.len());
    let mut is_admin = primary_role_code == ROLE_ADMIN;
    let mut perms = HashSet::new();

    for (code, perms_json) in role_rows {
        if code == ROLE_ADMIN {
            is_admin = true;
        }
        role_codes.push(code);
        if let Ok(list) = serde_json::from_value::<Vec<String>>(perms_json) {
            for p in list {
                perms.insert(p);
            }
        }
    }
    if role_codes.is_empty() {
        role_codes.push(primary_role_code.to_owned());
    }
    if is_admin {
        perms = ALL_PERMISSIONS.iter().map(|s| (*s).to_owned()).collect();
    }
    Ok((role_codes, perms))
}

pub fn verify_jwt(secret: &str, token: &str) -> ApiResult<JwtClaims> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_exp = true;
    let data = decode::<JwtClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .map_err(|_| ApiError(AppError::Unauthorized("登录态无效或已过期".to_owned())))?;
    Ok(data.claims)
}

/// 统一 JWT 全链路鉴权（HTTP 与所有 WebSocket 路由共用，杜绝 WebSocket 绕过账号状态/令牌吊销）：
/// 1. 校验 HS256 签名与过期时间；
/// 2. 实时查询数据库校验 `token_version`（登出/改密/重置密码立即失效）；
/// 3. 校验账号未禁用、未锁定、未过期；
/// 4. 实时加载最新多角色编码与权限码并集（绝不信任 JWT 中的旧角色字段）。
pub async fn authenticate_jwt_token(state: &AppState, token: &str) -> ApiResult<AuthUser> {
    let claims = verify_jwt(state.config.jwt_secret.expose_secret(), token)?;

    type UserAuthRow = (String, String, Option<chrono::DateTime<Utc>>, String, i64);
    let row: Option<UserAuthRow> = sqlx::query_as(
        r#"
        SELECT username, user_status, valid_until, role_code, token_version
        FROM tb_iam_users
        WHERE id = $1
        "#,
    )
    .bind(claims.sub)
    .fetch_optional(&state.pool)
    .await?;

    let Some((username, user_status, valid_until, role_code, db_token_version)) = row else {
        return Err(ApiError(AppError::Unauthorized("账号不存在".to_owned())));
    };
    if claims.tv != db_token_version {
        return Err(ApiError(AppError::Unauthorized(
            "登录态已失效，请重新登录".to_owned(),
        )));
    }
    if user_status == "DISABLED" {
        return Err(ApiError(AppError::AccountDisabled));
    }
    if user_status == "LOCKED" {
        return Err(ApiError(AppError::AccountLocked));
    }
    if let Some(until) = valid_until
        && until <= Utc::now()
    {
        return Err(ApiError(AppError::AccountExpired));
    }

    // 校验有状态登录会话（支持单设备下线、并发挤下线与 Web 空闲超时）
    if let Some(sid) = claims.jti {
        type SessionRow = (
            Option<chrono::DateTime<Utc>>,
            chrono::DateTime<Utc>,
            chrono::DateTime<Utc>,
        );
        let sess: Option<SessionRow> = sqlx::query_as(
            "SELECT revoked_at, expires_at, last_active_at FROM tb_iam_login_sessions WHERE id = $1 AND user_id = $2",
        )
        .bind(sid)
        .bind(claims.sub)
        .fetch_optional(&state.pool)
        .await?;

        let Some((revoked_at, expires_at, last_active_at)) = sess else {
            return Err(ApiError(AppError::Unauthorized(
                "登录会话已失效，请重新登录".to_owned(),
            )));
        };
        let now = Utc::now();
        if revoked_at.is_some() || expires_at <= now {
            return Err(ApiError(AppError::Unauthorized(
                "登录会话已过期或已被下线，请重新登录".to_owned(),
            )));
        }
        let baseline = crate::routes::settings::load_security_baseline(&state.pool).await;
        if baseline.login_idle_timeout_mins > 0 {
            let idle_secs = (now - last_active_at).num_seconds();
            if idle_secs > (baseline.login_idle_timeout_mins as i64) * 60 {
                let _ = sqlx::query(
                    "UPDATE tb_iam_login_sessions SET revoked_at = NOW() WHERE id = $1",
                )
                .bind(sid)
                .execute(&state.pool)
                .await;
                return Err(ApiError(AppError::Unauthorized(
                    "登录会话因长时间未操作已自动超时，请重新登录".to_owned(),
                )));
            }
        }
        // 节流刷新活跃时间（每 60 秒最多写库一次）
        if (now - last_active_at).num_seconds() >= 60 {
            let _ = sqlx::query(
                "UPDATE tb_iam_login_sessions SET last_active_at = NOW() WHERE id = $1",
            )
            .bind(sid)
            .execute(&state.pool)
            .await;
        }
    }

    let (role_codes, permissions) =
        load_user_roles_and_permissions(&state.pool, claims.sub, &role_code).await?;

    Ok(AuthUser {
        user_id: claims.sub,
        username,
        role_code,
        role_codes,
        permissions,
        session_id: claims.jti,
    })
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if let Some(axum::extract::ConnectInfo(peer)) =
            parts.extensions.get::<axum::extract::ConnectInfo<SocketAddr>>()
        {
            let client_ip =
                extract_client_ip(&parts.headers, *peer, &state.config.trusted_proxies);
            if !check_ip_allowed(&state.pool, client_ip).await? {
                return Err(ApiError(AppError::Forbidden(
                    "当前来源 IP 已被系统访问策略限制".to_owned(),
                )));
            }
        }

        let auth_header = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| ApiError(AppError::Unauthorized("缺少认证令牌".to_owned())))?;

        let token = auth_header
            .strip_prefix("Bearer ")
            .ok_or_else(|| ApiError(AppError::Unauthorized("认证令牌格式无效".to_owned())))?;

        authenticate_jwt_token(state, token).await
    }
}

/// 统一防伪造提取客户端真实来源 IP：
/// - 仅当 TCP 对端 IP 命中 `trusted_proxies`（`HOPFORT_TRUSTED_PROXIES`）时，才解析反向代理头；
/// - 解析 `X-Forwarded-For` 时按业界标准自右向左跳过受信任代理跳数，取首个非代理 IP，防止客户端首部注入伪造；
/// - 未配置 `trusted_proxies` 时始终返回真实 TCP 对端 `peer.ip()`，彻底杜绝通过伪造 `X-Forwarded-For` 绕过 IP 黑白名单与登录控制。
pub fn extract_client_ip(
    headers: &HeaderMap,
    peer: SocketAddr,
    trusted_proxies: &[String],
) -> IpAddr {
    let peer_ip = peer.ip();
    let is_trusted_proxy = |ip: IpAddr| -> bool {
        trusted_proxies
            .iter()
            .any(|rule| ip_matches_rule(ip, rule))
    };

    if trusted_proxies.is_empty() || !is_trusted_proxy(peer_ip) {
        return peer_ip;
    }

    if let Some(xff_raw) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        let ips: Vec<IpAddr> = xff_raw
            .split(',')
            .filter_map(|s| s.trim().parse::<IpAddr>().ok())
            .collect();
        for ip in ips.into_iter().rev() {
            if !is_trusted_proxy(ip) {
                return ip;
            }
        }
    }

    if let Some(xri) = headers
        .get("x-real-ip")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<IpAddr>().ok())
    {
        return xri;
    }

    peer_ip
}

/// 校验来源 IP 是否允许访问（全局外层防线，仅评估已启用且未过期的规则，并累加命中统计）：
/// 1. 命中任何 DENY 规则直接拒绝；
/// 2. 若存在 ALLOW 规则，则必须至少命中一条 ALLOW 规则；
/// 3. 若未配置任何 ALLOW 规则且未命中 DENY，则放行。
pub async fn check_ip_allowed(pool: &PgPool, client_ip: IpAddr) -> ApiResult<bool> {
    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        r#"
        SELECT id, rule_type, ip_pattern
        FROM tb_sys_ip_rules
        WHERE is_enabled = TRUE
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY created_at DESC
        "#,
    )
    .fetch_all(pool)
    .await?;

    let (allowed, matched_id) = evaluate_ip_rules_detailed(client_ip, &rows);
    if let Some(rule_id) = matched_id {
        let _ = sqlx::query(
            "UPDATE tb_sys_ip_rules SET hit_count = hit_count + 1, last_hit_at = NOW() WHERE id = $1",
        )
        .bind(rule_id)
        .execute(pool)
        .await;
    }
    Ok(allowed)
}

/// 纯函数裁决：返回 `(是否放行, 命中的规则 UUID)`。
pub fn evaluate_ip_rules_detailed(
    client_ip: IpAddr,
    rules: &[(Uuid, String, String)],
) -> (bool, Option<Uuid>) {
    let mut has_allow_rule = false;
    let mut matched_allow_id: Option<Uuid> = None;

    for (id, rule_type, pattern) in rules {
        if rule_type == "DENY" && ip_matches_rule(client_ip, pattern) {
            return (false, Some(*id));
        }
        if rule_type == "ALLOW" {
            has_allow_rule = true;
            if matched_allow_id.is_none() && ip_matches_rule(client_ip, pattern) {
                matched_allow_id = Some(*id);
            }
        }
    }

    if has_allow_rule {
        (matched_allow_id.is_some(), matched_allow_id)
    } else {
        (true, None)
    }
}

#[cfg(test)]
pub fn evaluate_ip_rules(client_ip: IpAddr, rules: &[(String, String)]) -> bool {
    let wrapped: Vec<(Uuid, String, String)> = rules
        .iter()
        .map(|(rt, pat)| (Uuid::nil(), rt.clone(), pat.clone()))
        .collect();
    evaluate_ip_rules_detailed(client_ip, &wrapped).0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ip_rule_deny_overrides_allow_and_supports_all_formats() -> Result<(), Box<dyn std::error::Error>> {
        let rules = vec![
            ("ALLOW".to_owned(), "10.0.0.0/8".to_owned()),
            ("ALLOW".to_owned(), "192.168.1.*".to_owned()),
            ("ALLOW".to_owned(), "172.16.0.10-172.16.0.20".to_owned()),
            ("DENY".to_owned(), "10.0.1.5".to_owned()),
        ];
        assert!(evaluate_ip_rules("10.0.1.6".parse()?, &rules));
        assert!(evaluate_ip_rules("192.168.1.99".parse()?, &rules));
        assert!(evaluate_ip_rules("172.16.0.15".parse()?, &rules));
        assert!(!evaluate_ip_rules("10.0.1.5".parse()?, &rules));
        assert!(!evaluate_ip_rules("192.168.2.10".parse()?, &rules));
        Ok(())
    }

    #[test]
    fn ip_rule_empty_allows_all() -> Result<(), Box<dyn std::error::Error>> {
        assert!(evaluate_ip_rules("192.168.1.10".parse()?, &[]));
        Ok(())
    }

    #[test]
    fn extract_client_ip_ignores_spoofed_xff_without_trusted_proxy() -> Result<(), Box<dyn std::error::Error>> {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "127.0.0.1".parse()?);
        let peer: SocketAddr = "203.0.113.9:54321".parse()?;
        // 未配置受信任代理时，绝不信任客户端伪造的 XFF
        assert_eq!(
            extract_client_ip(&headers, peer, &[]),
            "203.0.113.9".parse::<IpAddr>()?
        );

        // 配置了受信任代理时，从右向左取首个非代理 IP（即使客户端在最左侧伪造了 1.1.1.1）
        let mut proxied_headers = HeaderMap::new();
        proxied_headers.insert("x-forwarded-for", "1.1.1.1, 198.51.100.7, 10.0.0.2".parse()?);
        let proxy_peer: SocketAddr = "10.0.0.2:443".parse()?;
        let trusted = vec!["10.0.0.0/8".to_owned()];
        assert_eq!(
            extract_client_ip(&proxied_headers, proxy_peer, &trusted),
            "198.51.100.7".parse::<IpAddr>()?
        );
        Ok(())
    }
}
