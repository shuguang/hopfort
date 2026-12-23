//! 全局应用共享状态与活跃会话实时管控注册表。

use std::net::IpAddr;
use std::num::NonZeroU32;
use std::sync::{
    Arc, Mutex, RwLock,
    atomic::{AtomicBool, AtomicU64, Ordering},
};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, Utc};
use dashmap::DashMap;
use governor::clock::{Clock, DefaultClock};
use governor::{DefaultKeyedRateLimiter, Quota, RateLimiter};
use hopfort_types::constants::{
    DEFAULT_LOGIN_RATE_LIMIT_MAX_ATTEMPTS, DEFAULT_LOGIN_RATE_LIMIT_MAX_BUCKETS,
    DEFAULT_LOGIN_RATE_LIMIT_WINDOW_SECS, DEFAULT_MFA_ENROLL_TICKET_TTL_SECS,
    DEFAULT_MFA_STEPUP_TTL_SECS, DEFAULT_PWD_RESET_TICKET_TTL_SECS,
    DEFAULT_SENSITIVE_RATE_LIMIT_MAX_ATTEMPTS, DEFAULT_SENSITIVE_RATE_LIMIT_WINDOW_SECS,
    DEFAULT_SSH_FORWARD_ALLOWED_TARGETS, DEFAULT_WS_TICKET_MAX_PENDING,
    DEFAULT_WS_TICKET_TTL_SECS,
};
use rand::RngCore;
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use tokio::sync::{broadcast, watch};
use tokio_util::sync::CancellationToken;
use utoipa::ToSchema;
use uuid::Uuid;
use vault_crypto::EnvelopeCipher;
use webauthn_rs::prelude::{PasskeyAuthentication, PasskeyRegistration};

use crate::auth::AuthUser;
use crate::config::AppConfig;
use crate::monitor::AssetMonitorHub;
use crate::scheduler::TaskRegistry;
use crate::version_check::VersionCheckCache;

const WATCH_CHANNEL_CAPACITY: usize = 256;

#[derive(Debug, Clone)]
pub struct ActiveSessionHandle {
    pub session_id: Uuid,
    pub session_code: String,
    pub user_id: Uuid,
    pub username: String,
    pub client_ip: String,
    pub entry_channel: String,
    pub protocol: String,
    pub asset_id: Uuid,
    pub asset_name: String,
    pub account_name: String,
    pub started_at: DateTime<Utc>,
    pub bytes_tx: Arc<AtomicU64>,
    pub bytes_rx: Arc<AtomicU64>,
    pub watch_tx: broadcast::Sender<Vec<u8>>,
    pub cancel_token: CancellationToken,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ActiveSessionSummary {
    pub session_id: Uuid,
    pub session_code: String,
    pub user_id: Uuid,
    pub username: String,
    pub client_ip: String,
    pub entry_channel: String,
    pub protocol: String,
    pub asset_id: Uuid,
    pub asset_name: String,
    pub account_name: String,
    pub started_at: DateTime<Utc>,
    pub bytes_tx: u64,
    pub bytes_rx: u64,
}

impl ActiveSessionHandle {
    pub fn new_watch_channel() -> broadcast::Sender<Vec<u8>> {
        let (tx, _) = broadcast::channel(WATCH_CHANNEL_CAPACITY);
        tx
    }

    pub fn summary(&self) -> ActiveSessionSummary {
        ActiveSessionSummary {
            session_id: self.session_id,
            session_code: self.session_code.clone(),
            user_id: self.user_id,
            username: self.username.clone(),
            client_ip: self.client_ip.clone(),
            entry_channel: self.entry_channel.clone(),
            protocol: self.protocol.clone(),
            asset_id: self.asset_id,
            asset_name: self.asset_name.clone(),
            account_name: self.account_name.clone(),
            started_at: self.started_at,
            bytes_tx: self.bytes_tx.load(Ordering::Relaxed),
            bytes_rx: self.bytes_rx.load(Ordering::Relaxed),
        }
    }
}

#[derive(Debug, Default)]
pub struct LiveSessionRegistry {
    sessions: DashMap<Uuid, ActiveSessionHandle>,
    guac_connections: DashMap<Uuid, String>,
    ssh_sizes: DashMap<Uuid, (u16, u16)>,
}

impl LiveSessionRegistry {
    pub fn register(&self, handle: ActiveSessionHandle) {
        self.sessions.insert(handle.session_id, handle);
    }

    pub fn remove(&self, session_id: &Uuid) {
        self.sessions.remove(session_id);
        self.guac_connections.remove(session_id);
        self.ssh_sizes.remove(session_id);
    }

    /// 记录 `guacd` 返回的原生会话连接 ID（`ready,<connection_id>;`），供只读监看加入。
    pub fn set_guac_connection_id(&self, session_id: Uuid, connection_id: String) {
        self.guac_connections.insert(session_id, connection_id);
    }

    pub fn get_guac_connection_id(&self, session_id: &Uuid) -> Option<String> {
        self.guac_connections
            .get(session_id)
            .map(|e| e.value().clone())
    }

    /// 获取活跃会话的生命周期取消令牌，供只读监看在主会话结束或被强踢时立即联动断开。
    pub fn get_session_cancel_token(&self, session_id: &Uuid) -> Option<CancellationToken> {
        self.sessions
            .get(session_id)
            .map(|e| e.value().cancel_token.clone())
    }

    pub fn set_ssh_size(&self, session_id: Uuid, cols: u16, rows: u16) {
        self.ssh_sizes.insert(session_id, (cols, rows));
    }

    pub fn get_ssh_size(&self, session_id: &Uuid) -> Option<(u16, u16)> {
        self.ssh_sizes.get(session_id).map(|e| *e.value())
    }

    pub fn active_count(&self) -> usize {
        self.sessions.len()
    }

    pub fn list_active(&self) -> Vec<ActiveSessionSummary> {
        let mut list: Vec<ActiveSessionSummary> =
            self.sessions.iter().map(|e| e.value().summary()).collect();
        list.sort_by_key(|a| std::cmp::Reverse(a.started_at));
        list
    }

    pub fn subscribe_watch(&self, session_id: &Uuid) -> Option<broadcast::Receiver<Vec<u8>>> {
        self.sessions
            .get(session_id)
            .map(|entry| entry.value().watch_tx.subscribe())
    }

    /// 立即踢断指定用户的全部在线会话。
    pub fn kill_user_sessions(&self, user_id: Uuid) -> usize {
        let mut killed = 0;
        for entry in self.sessions.iter() {
            if entry.value().user_id == user_id {
                entry.value().cancel_token.cancel();
                killed += 1;
            }
        }
        killed
    }

    /// 立即踢断单条会话。
    pub fn kill_session(&self, session_id: &Uuid) -> bool {
        if let Some(entry) = self.sessions.get(session_id) {
            entry.value().cancel_token.cancel();
            true
        } else {
            false
        }
    }
}

/// 基于 `governor` GCRA 算法的按来源 IP 限流器（支持自动清理过期桶并返回标准 `Retry-After` 秒数）。
pub struct IpRateLimiter {
    limiter: DefaultKeyedRateLimiter<IpAddr>,
    clock: DefaultClock,
}

impl IpRateLimiter {
    pub fn new(max_attempts: u32, window_secs: u64) -> Self {
        let burst = NonZeroU32::new(max_attempts).unwrap_or(NonZeroU32::MIN);
        let replenish_ms = ((window_secs.max(1) * 1000) / u64::from(burst.get())).max(1);
        let quota = Quota::with_period(Duration::from_millis(replenish_ms))
            .unwrap_or_else(|| Quota::per_minute(burst))
            .allow_burst(burst);
        Self {
            limiter: RateLimiter::dashmap(quota),
            clock: DefaultClock::default(),
        }
    }

    pub fn for_login() -> Self {
        Self::new(
            DEFAULT_LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
            DEFAULT_LOGIN_RATE_LIMIT_WINDOW_SECS,
        )
    }

    pub fn for_sensitive_ops() -> Self {
        Self::new(
            DEFAULT_SENSITIVE_RATE_LIMIT_MAX_ATTEMPTS,
            DEFAULT_SENSITIVE_RATE_LIMIT_WINDOW_SECS,
        )
    }

    /// 校验当前来源 IP 是否命中限流；放行返回 `Ok(())`，拦截返回 `Err(retry_after_secs)`。
    pub fn check_ip(&self, ip: IpAddr) -> Result<(), u64> {
        if self.limiter.len() >= DEFAULT_LOGIN_RATE_LIMIT_MAX_BUCKETS {
            self.limiter.retain_recent();
        }
        match self.limiter.check_key(&ip) {
            Ok(()) => Ok(()),
            Err(not_until) => {
                let wait = not_until.wait_time_from(self.clock.now());
                Err(wait.as_secs().max(1))
            }
        }
    }
}

/// 一次性短期 WebSocket 建连票据用途（票据在服务端严格绑定目标资产/账号或会话，杜绝 URL 泄露 JWT 或篡改账号）。
#[derive(Debug, Clone)]
pub enum WsTicketPurpose {
    Ssh { asset_id: Uuid, account: String },
    Rdp { asset_id: Uuid, account: String },
    Metrics { asset_id: Uuid, account: String },
    WatchSsh { session_id: Uuid },
    WatchRdp { session_id: Uuid },
}

#[derive(Debug, Clone)]
pub struct WsTicketEntry {
    pub user: AuthUser,
    pub purpose: WsTicketPurpose,
    pub expires_at: Instant,
}

/// 一次性短期 WebSocket 票据仓库（默认 30 秒 TTL，消费即销毁）。
#[derive(Debug)]
pub struct WsTicketStore {
    ttl: Duration,
    tickets: DashMap<String, WsTicketEntry>,
}

impl Default for WsTicketStore {
    fn default() -> Self {
        Self::new(Duration::from_secs(DEFAULT_WS_TICKET_TTL_SECS))
    }
}

impl WsTicketStore {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            tickets: DashMap::new(),
        }
    }

    /// 签发一次性随机票据（32 字节加密安全随机数）。
    pub fn issue(&self, user: AuthUser, purpose: WsTicketPurpose) -> String {
        let now = Instant::now();
        if self.tickets.len() >= DEFAULT_WS_TICKET_MAX_PENDING {
            self.tickets.retain(|_, entry| entry.expires_at > now);
        }
        let mut raw = [0u8; 32];
        OsRng.fill_bytes(&mut raw);
        let token = URL_SAFE_NO_PAD.encode(raw);
        self.tickets.insert(
            token.clone(),
            WsTicketEntry {
                user,
                purpose,
                expires_at: now + self.ttl,
            },
        );
        token
    }

    /// 原子消费票据：仅在存在且未过期时返回绑定上下文，重复使用立即失效。
    pub fn consume(&self, ticket: &str) -> Option<WsTicketEntry> {
        let (_, entry) = self.tickets.remove(ticket)?;
        if Instant::now() <= entry.expires_at {
            Some(entry)
        } else {
            None
        }
    }
}

/// 强制 MFA 现场引导绑定短效票据（仅允许在 5 分钟内完成 TOTP 绑定并换取正式登录态）。
#[derive(Debug, Clone)]
pub struct MfaEnrollTicketEntry {
    pub user_id: Uuid,
    pub username: String,
    pub role_code: String,
    pub token_version: i64,
    pub secret_enc: Vec<u8>,
    pub failed_attempts: u32,
    pub expires_at: Instant,
}

#[derive(Debug, Default)]
pub struct MfaEnrollTicketStore {
    tickets: DashMap<String, MfaEnrollTicketEntry>,
}

impl MfaEnrollTicketStore {
    pub fn issue(
        &self,
        user_id: Uuid,
        username: String,
        role_code: String,
        token_version: i64,
        secret_enc: Vec<u8>,
    ) -> String {
        let now = Instant::now();
        if self.tickets.len() >= DEFAULT_WS_TICKET_MAX_PENDING {
            self.tickets.retain(|_, v| v.expires_at > now);
        }
        let mut raw = [0u8; 32];
        OsRng.fill_bytes(&mut raw);
        let token = URL_SAFE_NO_PAD.encode(raw);
        self.tickets.insert(
            token.clone(),
            MfaEnrollTicketEntry {
                user_id,
                username,
                role_code,
                token_version,
                secret_enc,
                failed_attempts: 0,
                expires_at: now + Duration::from_secs(DEFAULT_MFA_ENROLL_TICKET_TTL_SECS),
            },
        );
        token
    }

    pub fn peek(&self, ticket: &str) -> Option<MfaEnrollTicketEntry> {
        let entry = self.tickets.get(ticket)?.clone();
        if Instant::now() <= entry.expires_at {
            Some(entry)
        } else {
            self.tickets.remove(ticket);
            None
        }
    }

    /// 记录一次错误验证码尝试；超过上限后立即销毁票据，防止跨 IP 爆破。
    pub fn record_failure(&self, ticket: &str, max_attempts: u32) -> bool {
        let should_remove = if let Some(mut entry) = self.tickets.get_mut(ticket) {
            entry.failed_attempts = entry.failed_attempts.saturating_add(1);
            entry.failed_attempts >= max_attempts
        } else {
            false
        };
        if should_remove {
            self.tickets.remove(ticket);
            true
        } else {
            false
        }
    }

    pub fn consume(&self, ticket: &str) -> Option<MfaEnrollTicketEntry> {
        let (_, entry) = self.tickets.remove(ticket)?;
        if Instant::now() <= entry.expires_at {
            Some(entry)
        } else {
            None
        }
    }
}

/// 密码过期 / 强制改密引导短效票据（5 分钟内原地设置新密码并换取正式登录态）。
#[derive(Debug, Clone)]
pub struct PwdResetTicketEntry {
    pub user_id: Uuid,
    pub username: String,
    pub role_code: String,
    pub token_version: i64,
    pub expires_at: Instant,
}

#[derive(Debug, Default)]
pub struct PwdResetTicketStore {
    tickets: DashMap<String, PwdResetTicketEntry>,
}

impl PwdResetTicketStore {
    pub fn issue(
        &self,
        user_id: Uuid,
        username: String,
        role_code: String,
        token_version: i64,
    ) -> String {
        let now = Instant::now();
        if self.tickets.len() >= DEFAULT_WS_TICKET_MAX_PENDING {
            self.tickets.retain(|_, v| v.expires_at > now);
        }
        let mut raw = [0u8; 32];
        OsRng.fill_bytes(&mut raw);
        let token = URL_SAFE_NO_PAD.encode(raw);
        self.tickets.insert(
            token.clone(),
            PwdResetTicketEntry {
                user_id,
                username,
                role_code,
                token_version,
                expires_at: now + Duration::from_secs(DEFAULT_PWD_RESET_TICKET_TTL_SECS),
            },
        );
        token
    }

    pub fn consume(&self, ticket: &str) -> Option<PwdResetTicketEntry> {
        let (_, entry) = self.tickets.remove(ticket)?;
        if Instant::now() <= entry.expires_at {
            Some(entry)
        } else {
            None
        }
    }
}

/// 高危敏感操作 OTP 二次验证短效凭证（默认 10 分钟有效，免重复输码）。
#[derive(Debug, Clone)]
struct MfaStepupEntry {
    user_id: Uuid,
    expires_at: Instant,
}

#[derive(Debug, Default)]
pub struct MfaStepupStore {
    tokens: DashMap<String, MfaStepupEntry>,
}

impl MfaStepupStore {
    pub fn issue(&self, user_id: Uuid) -> (String, u64) {
        let now = Instant::now();
        if self.tokens.len() >= DEFAULT_WS_TICKET_MAX_PENDING {
            self.tokens.retain(|_, v| v.expires_at > now);
        }
        let mut raw = [0u8; 32];
        OsRng.fill_bytes(&mut raw);
        let token = URL_SAFE_NO_PAD.encode(raw);
        let ttl_secs = DEFAULT_MFA_STEPUP_TTL_SECS;
        self.tokens.insert(
            token.clone(),
            MfaStepupEntry {
                user_id,
                expires_at: now + Duration::from_secs(ttl_secs),
            },
        );
        (token, ttl_secs)
    }

    pub fn verify(&self, token: &str, user_id: Uuid) -> bool {
        let Some(entry) = self.tokens.get(token) else {
            return false;
        };
        if Instant::now() > entry.expires_at {
            drop(entry);
            self.tokens.remove(token);
            return false;
        }
        entry.user_id == user_id
    }

    pub fn invalidate_user(&self, user_id: Uuid) {
        self.tokens.retain(|_, v| v.user_id != user_id);
    }
}

/// WebAuthn / Passkey 一次性挑战状态仓库（5 分钟有效，消费即销毁）。
#[derive(Debug)]
pub enum PasskeyChallengeKind {
    Register {
        user_id: Uuid,
        state: PasskeyRegistration,
    },
    Auth {
        state: PasskeyAuthentication,
    },
}

#[derive(Debug)]
pub struct PasskeyChallengeEntry {
    pub rp_id: String,
    pub rp_origin: String,
    pub kind: PasskeyChallengeKind,
    pub expires_at: Instant,
}

#[derive(Debug, Default)]
pub struct PasskeyChallengeStore {
    challenges: DashMap<String, PasskeyChallengeEntry>,
}

impl PasskeyChallengeStore {
    pub fn issue(&self, rp_id: String, rp_origin: String, kind: PasskeyChallengeKind) -> String {
        let now = Instant::now();
        if self.challenges.len() >= DEFAULT_WS_TICKET_MAX_PENDING {
            self.challenges.retain(|_, v| v.expires_at > now);
        }
        let mut raw = [0u8; 32];
        OsRng.fill_bytes(&mut raw);
        let id = URL_SAFE_NO_PAD.encode(raw);
        self.challenges.insert(
            id.clone(),
            PasskeyChallengeEntry {
                rp_id,
                rp_origin,
                kind,
                expires_at: now + Duration::from_secs(DEFAULT_MFA_ENROLL_TICKET_TTL_SECS),
            },
        );
        id
    }

    pub fn consume(&self, id: &str) -> Option<PasskeyChallengeEntry> {
        let (_, entry) = self.challenges.remove(id)?;
        if Instant::now() <= entry.expires_at {
            Some(entry)
        } else {
            None
        }
    }
}

/// 原生 SSH / SFTP 网关（`:2222`）运行时安全与接入配置（持久化于 `ssh_gateway_config`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshGatewayConfig {
    pub enabled: bool,
    pub disable_password_auth: bool,
    pub login_banner: String,
    pub allow_port_forwarding: bool,
    pub forward_allowed_targets: String,
}

impl Default for SshGatewayConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            disable_password_auth: false,
            login_banner: String::new(),
            allow_port_forwarding: false,
            forward_allowed_targets: DEFAULT_SSH_FORWARD_ALLOWED_TARGETS.to_owned(),
        }
    }
}

/// 原生 SSH / SFTP `:2222` 网关运行时启停控制器（支持热切换并真实释放/重绑监听端口）。
#[derive(Debug)]
pub struct SshGatewayController {
    desired_tx: watch::Sender<bool>,
    listening: AtomicBool,
    last_error: Mutex<Option<String>>,
    config: RwLock<SshGatewayConfig>,
    host_key_fingerprint: RwLock<Option<String>>,
}

impl SshGatewayController {
    pub fn new(initial_config: SshGatewayConfig, env_enabled: bool) -> Self {
        let effective_enabled = env_enabled && initial_config.enabled;
        let (desired_tx, _) = watch::channel(effective_enabled);
        Self {
            desired_tx,
            listening: AtomicBool::new(false),
            last_error: Mutex::new(None),
            config: RwLock::new(initial_config),
            host_key_fingerprint: RwLock::new(None),
        }
    }

    pub fn update_config(&self, next: SshGatewayConfig, env_enabled: bool) {
        let effective_enabled = env_enabled && next.enabled;
        if let Ok(mut guard) = self.config.write() {
            *guard = next;
        }
        let _ = self.desired_tx.send(effective_enabled);
    }

    pub fn config(&self) -> SshGatewayConfig {
        self.config
            .read()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn is_enabled(&self) -> bool {
        *self.desired_tx.borrow()
    }

    pub fn subscribe(&self) -> watch::Receiver<bool> {
        self.desired_tx.subscribe()
    }

    pub fn set_listening(&self, listening: bool) {
        self.listening.store(listening, Ordering::Release);
    }

    pub fn is_listening(&self) -> bool {
        self.listening.load(Ordering::Acquire)
    }

    pub fn set_last_error(&self, err: Option<String>) {
        if let Ok(mut guard) = self.last_error.lock() {
            *guard = err;
        }
    }

    pub fn last_error(&self) -> Option<String> {
        self.last_error.lock().ok().and_then(|g| g.clone())
    }

    pub fn set_host_key_fingerprint(&self, fingerprint: String) {
        if let Ok(mut guard) = self.host_key_fingerprint.write() {
            *guard = Some(fingerprint);
        }
    }

    pub fn host_key_fingerprint(&self) -> String {
        self.host_key_fingerprint
            .read()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_default()
    }
}

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub cipher: Arc<EnvelopeCipher>,
    pub config: Arc<AppConfig>,
    pub ssh_gateway: Arc<SshGatewayController>,
    pub live_sessions: Arc<LiveSessionRegistry>,
    pub asset_monitors: Arc<AssetMonitorHub>,
    pub login_rate_limiter: Arc<IpRateLimiter>,
    pub sensitive_rate_limiter: Arc<IpRateLimiter>,
    pub ws_tickets: Arc<WsTicketStore>,
    pub mfa_enroll_tickets: Arc<MfaEnrollTicketStore>,
    pub pwd_reset_tickets: Arc<PwdResetTicketStore>,
    pub mfa_stepup_tokens: Arc<MfaStepupStore>,
    pub passkey_challenges: Arc<PasskeyChallengeStore>,
    pub task_registry: Arc<TaskRegistry>,
    pub version_check_cache: Arc<VersionCheckCache>,
    pub started_at: DateTime<Utc>,
    /// 高危命令规则与授权策略热更新版本号（写操作原子递增，活跃 SSH 会话按需热刷新）
    pub cmd_filter_version: Arc<AtomicU64>,
}

impl AppState {
    pub fn bump_cmd_filter_version(&self) {
        self.cmd_filter_version.fetch_add(1, Ordering::Release);
    }

    pub fn current_cmd_filter_version(&self) -> u64 {
        self.cmd_filter_version.load(Ordering::Acquire)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_registers_kills_and_removes_sessions() {
        let reg = LiveSessionRegistry::default();
        let uid = Uuid::now_v7();
        let sid = Uuid::now_v7();
        let token = CancellationToken::new();

        reg.register(ActiveSessionHandle {
            session_id: sid,
            session_code: "S-TEST-0001".to_owned(),
            user_id: uid,
            username: "admin".to_owned(),
            client_ip: "127.0.0.1".to_owned(),
            entry_channel: "WEB_CONSOLE".to_owned(),
            protocol: "SSH".to_owned(),
            asset_id: Uuid::now_v7(),
            asset_name: "prod-web-01".to_owned(),
            account_name: "root".to_owned(),
            started_at: Utc::now(),
            bytes_tx: Arc::new(AtomicU64::new(0)),
            bytes_rx: Arc::new(AtomicU64::new(0)),
            watch_tx: ActiveSessionHandle::new_watch_channel(),
            cancel_token: token.clone(),
        });
        assert_eq!(reg.active_count(), 1);
        assert_eq!(reg.list_active().len(), 1);
        assert!(reg.subscribe_watch(&sid).is_some());
        assert_eq!(reg.kill_user_sessions(uid), 1);
        assert!(token.is_cancelled());
        assert!(reg.kill_session(&sid));
        reg.remove(&sid);
        assert_eq!(reg.active_count(), 0);
    }

    #[test]
    fn governor_rate_limiter_enforces_burst_and_isolates_ips() {
        let limiter = IpRateLimiter::new(3, 60);
        let ip_a: IpAddr = "10.0.0.1".parse().unwrap();
        let ip_b: IpAddr = "10.0.0.2".parse().unwrap();

        assert!(limiter.check_ip(ip_a).is_ok());
        assert!(limiter.check_ip(ip_a).is_ok());
        assert!(limiter.check_ip(ip_a).is_ok());
        // 第 4 次突发应触发 GCRA 限流并返回非零 Retry-After 秒数
        let retry_after = limiter.check_ip(ip_a).unwrap_err();
        assert!(retry_after >= 1);
        // 不同来源 IP 互不影响
        assert!(limiter.check_ip(ip_b).is_ok());
    }

    #[test]
    fn ws_ticket_is_single_use_and_expires() {
        let store = WsTicketStore::new(Duration::from_secs(30));
        let user = AuthUser {
            user_id: Uuid::now_v7(),
            username: "ops".to_owned(),
            role_code: "OPERATOR".to_owned(),
            role_codes: vec!["OPERATOR".to_owned()],
            permissions: std::collections::HashSet::new(),
            session_id: None,
        };
        let asset_id = Uuid::now_v7();
        let ticket = store.issue(
            user.clone(),
            WsTicketPurpose::Ssh {
                asset_id,
                account: "ops".to_owned(),
            },
        );
        // 首次消费成功
        let entry = store.consume(&ticket).expect("first consume should succeed");
        assert_eq!(entry.user.username, "ops");
        // 重放立即失败
        assert!(store.consume(&ticket).is_none());

        // 零 TTL 票据过期即失效
        let expired_store = WsTicketStore::new(Duration::ZERO);
        let expired_ticket = expired_store.issue(
            user,
            WsTicketPurpose::WatchSsh {
                session_id: Uuid::now_v7(),
            },
        );
        std::thread::sleep(Duration::from_millis(2));
        assert!(expired_store.consume(&expired_ticket).is_none());
    }
}
