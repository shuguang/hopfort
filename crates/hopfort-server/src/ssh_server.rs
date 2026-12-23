//! 原生 SSH / SFTP 客户端代理入口（:2222）：支持直连语法、ANSI TUI 选机菜单、公钥/密码 + TOTP。

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use chrono::Utc;
use gateway_ssh::{
    CmdFilterEngine, NativeLoginTarget, TuiAssetEntry, VtCommandTracker, connect_ssh_client,
    detect_zmodem, extract_pasted_lines, parse_native_username, render_tui_menu,
};
use ipnetwork::IpNetwork;
use hopfort_types::{CmdAction, EffectiveCapabilities, LoginEventType};
use russh::keys::ssh_key::{HashAlg, LineEnding, PublicKey};
use russh::keys::{Algorithm, PrivateKey, load_secret_key};
use russh::server::{Auth, Handler, Msg, Response, Server, Session};
use russh::{Channel, ChannelId, ChannelMsg, CryptoVec, MethodKind, MethodSet};
use storage_record::{AsciicastWriter, TextChunkAccumulator};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};
use uuid::Uuid;
use vault_crypto::{verify_and_consume_recovery_code, verify_password, verify_totp_code};

use crate::audit::record_login_log;
use crate::auth::check_ip_allowed;
use crate::policy_eval::{evaluate_session_access, list_grants_for_user};
use crate::routes::sessions::{
    load_cmd_filter_for_context, persist_text_chunk, record_command_audit,
    refresh_cmd_filter_if_stale, resolve_ssh_target,
};
use crate::state::{ActiveSessionHandle, AppState};

/// 加载或首次自动生成持久化 Ed25519 服务端主机密钥。
fn load_or_generate_host_key(key_path: &Path) -> anyhow::Result<PrivateKey> {
    if key_path.exists() {
        let key = load_secret_key(key_path, None)?;
        return Ok(key);
    }
    if let Some(parent) = key_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let key = PrivateKey::random(&mut rand::rngs::OsRng, Algorithm::Ed25519)?;
    key.write_openssh_file(key_path, LineEnding::LF)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(key_path, fs::Permissions::from_mode(0o600));
    }
    info!(path = %key_path.display(), "generated persistent SSH host Ed25519 key");
    Ok(key)
}

/// 校验 SSH 端口转发目标 `host:port` 是否命中管理员配置的白名单规则。
/// 规则支持逗号或换行分隔，格式为 `host:port`、`host:*`、`[ipv6]:port`、`[ipv6]:*`；空规则默认全部拒绝。
pub fn is_forward_target_allowed(rules: &str, host: &str, port: u32) -> bool {
    let target_host = host.trim().trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase();
    if target_host.is_empty() || port == 0 || port > 65535 {
        return false;
    }
    for raw in rules.split([',', '\n', ';']) {
        let entry = raw.trim();
        if entry.is_empty() {
            continue;
        }
        let Some((rule_host_raw, rule_port_raw)) = entry.rsplit_once(':') else {
            continue;
        };
        let rule_host = rule_host_raw
            .trim()
            .trim_matches(|c| c == '[' || c == ']')
            .to_ascii_lowercase();
        let rule_port = rule_port_raw.trim();
        if rule_host.is_empty() || rule_port.is_empty() {
            continue;
        }
        let host_ok = rule_host == "*" || rule_host == target_host;
        let port_ok = rule_port == "*"
            || rule_port
                .parse::<u32>()
                .map(|p| p == port)
                .unwrap_or(false);
        if host_ok && port_ok {
            return true;
        }
    }
    false
}

/// 启动原生 SSH / SFTP `:2222` 代理服务端，支持按配置实时绑定/释放监听端口。
pub async fn run_ssh_gateway(state: AppState) -> anyhow::Result<()> {
    let host_key_path = PathBuf::from(&state.config.recording_dir)
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("ssh_host_ed25519.key");
    let host_key = load_or_generate_host_key(&host_key_path)?;
    let fingerprint = host_key.fingerprint(HashAlg::Sha256).to_string();
    state.ssh_gateway.set_host_key_fingerprint(fingerprint);

    let config = Arc::new(russh::server::Config {
        inactivity_timeout: Some(std::time::Duration::from_secs(3600)),
        auth_rejection_time: std::time::Duration::from_millis(200),
        auth_rejection_time_initial: Some(std::time::Duration::ZERO),
        keys: vec![host_key],
        ..Default::default()
    });

    let addr = state.config.ssh_addr;
    let mut rx = state.ssh_gateway.subscribe();

    if !state.config.ssh_enabled {
        state.ssh_gateway.set_listening(false);
        state.ssh_gateway.set_last_error(None);
        info!(addr = %addr, "hopfort native SSH/SFTP gateway disabled by HOPFORT_SSH_ENABLED=false");
        return Ok(());
    }

    loop {
        let enabled = *rx.borrow_and_update();
        if !enabled {
            state.ssh_gateway.set_listening(false);
            state.ssh_gateway.set_last_error(None);
            info!(addr = %addr, "hopfort native SSH/SFTP gateway stopped (port released)");
            if rx.changed().await.is_err() {
                break;
            }
            continue;
        }

        let listener = match tokio::net::TcpListener::bind(addr).await {
            Ok(l) => {
                state.ssh_gateway.set_listening(true);
                state.ssh_gateway.set_last_error(None);
                info!(addr = %addr, "hopfort native SSH/SFTP gateway listening");
                l
            }
            Err(err) => {
                let msg = err.to_string();
                state.ssh_gateway.set_listening(false);
                state.ssh_gateway.set_last_error(Some(msg.clone()));
                error!(addr = %addr, error = %msg, "failed to bind native SSH/SFTP gateway; retrying");
                tokio::select! {
                    _ = tokio::time::sleep(std::time::Duration::from_secs(5)) => {}
                    res = rx.changed() => {
                        if res.is_err() {
                            break;
                        }
                    }
                }
                continue;
            }
        };

        let mut server = HopFortSshServer {
            state: state.clone(),
        };
        tokio::select! {
            res = server.run_on_socket(Arc::clone(&config), &listener) => {
                state.ssh_gateway.set_listening(false);
                if let Err(err) = res {
                    let msg = err.to_string();
                    state.ssh_gateway.set_last_error(Some(msg.clone()));
                    error!(addr = %addr, error = %msg, "native SSH/SFTP gateway accept loop exited");
                    tokio::select! {
                        _ = tokio::time::sleep(std::time::Duration::from_secs(2)) => {}
                        ch = rx.changed() => {
                            if ch.is_err() {
                                break;
                            }
                        }
                    }
                }
            }
            ch = rx.changed() => {
                state.ssh_gateway.set_listening(false);
                drop(listener);
                if ch.is_err() {
                    break;
                }
            }
        }
    }

    Ok(())
}

#[derive(Clone)]
struct HopFortSshServer {
    state: AppState,
}

impl Server for HopFortSshServer {
    type Handler = NativeSshConnection;

    fn new_client(&mut self, peer_addr: Option<SocketAddr>) -> Self::Handler {
        let client_ip = peer_addr
            .map(|a| a.ip())
            .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
        NativeSshConnection {
            state: self.state.clone(),
            client_ip,
            login_target: None,
            authed_user_id: None,
            authed_username: None,
            pending_totp_secret: None,
            primary_authed: false,
            pty_size: (120, 36),
            active_bridges: HashMap::new(),
            direct_tcpip_channels: HashSet::new(),
            tui_buffers: HashMap::new(),
            tui_filters: HashMap::new(),
            tui_entries: Vec::new(),
        }
    }
}

enum BridgeInput {
    Data(Vec<u8>),
    Resize(u16, u16),
    Close,
}

struct NativeSshConnection {
    state: AppState,
    client_ip: IpAddr,
    login_target: Option<NativeLoginTarget>,
    authed_user_id: Option<Uuid>,
    authed_username: Option<String>,
    pending_totp_secret: Option<Vec<u8>>,
    primary_authed: bool,
    pty_size: (u16, u16),
    active_bridges: HashMap<ChannelId, mpsc::Sender<BridgeInput>>,
    direct_tcpip_channels: HashSet<ChannelId>,
    tui_buffers: HashMap<ChannelId, String>,
    tui_filters: HashMap<ChannelId, String>,
    tui_entries: Vec<TuiAssetEntry>,
}

impl NativeSshConnection {
    async fn verify_primary_user(
        &mut self,
        raw_user: &str,
        password: Option<&str>,
        public_key: Option<&PublicKey>,
    ) -> Result<Auth, russh::Error> {
        if !check_ip_allowed(&self.state.pool, self.client_ip)
            .await
            .unwrap_or(false)
        {
            record_login_log(
                &self.state.pool,
                None,
                raw_user,
                self.client_ip,
                LoginEventType::LoginFail,
                Some("native-ssh"),
                Some("IP blocked"),
            )
            .await;
            return Ok(Auth::Reject {
                proceed_with_methods: None,
            });
        }

        let target = parse_native_username(raw_user);
        let bastion_user = match &target {
            NativeLoginTarget::Direct { bastion_user, .. }
            | NativeLoginTarget::TuiMenu { bastion_user } => bastion_user.clone(),
        };
        self.login_target = Some(target);

        type UserRow = (
            Uuid,
            String,
            String,
            Option<Vec<u8>>,
            bool,
            serde_json::Value,
            String,
            Option<chrono::DateTime<Utc>>,
            i32,
            Option<chrono::DateTime<Utc>>,
            bool,
            chrono::DateTime<Utc>,
        );

        let row: Option<UserRow> = sqlx::query_as(
            r#"
            SELECT id, username, password_hash, totp_secret_enc, totp_enabled,
                   ssh_public_keys, user_status, valid_until, failed_attempts, locked_until,
                   must_change_password, password_changed_at
            FROM tb_iam_users
            WHERE username = $1
            "#,
        )
        .bind(&bastion_user)
        .fetch_optional(&self.state.pool)
        .await
        .unwrap_or(None);

        let Some((
            uid,
            uname,
            pwd_hash,
            totp_enc,
            totp_enabled,
            keys_json,
            status,
            valid_until,
            failed_attempts,
            locked_until,
            must_change_password,
            password_changed_at,
        )) = row
        else {
            record_login_log(
                &self.state.pool,
                None,
                &bastion_user,
                self.client_ip,
                LoginEventType::LoginFail,
                Some("native-ssh"),
                Some("unknown user"),
            )
            .await;
            return Ok(Auth::Reject {
                proceed_with_methods: None,
            });
        };

        if status == "DISABLED"
            || valid_until.is_some_and(|t| t <= Utc::now())
            || (status == "LOCKED" && locked_until.is_none_or(|t| t > Utc::now()))
        {
            return Ok(Auth::Reject {
                proceed_with_methods: None,
            });
        }

        let baseline =
            crate::routes::settings::load_security_baseline(&self.state.pool).await;

        let ok = if let Some(pwd) = password {
            let pwd_expired = baseline.password_max_age_days > 0
                && (Utc::now() - password_changed_at).num_days()
                    >= baseline.password_max_age_days as i64;
            if must_change_password || pwd_expired {
                record_login_log(
                    &self.state.pool,
                    Some(uid),
                    &uname,
                    self.client_ip,
                    LoginEventType::LoginFail,
                    Some("native-ssh"),
                    Some("password expired or change required"),
                )
                .await;
                return Ok(Auth::Reject {
                    proceed_with_methods: None,
                });
            }
            verify_password(pwd, &pwd_hash).unwrap_or(false)
        } else if let Some(pk) = public_key {
            let stored_keys: Vec<String> = serde_json::from_value(keys_json).unwrap_or_default();
            let incoming_str = pk.to_openssh().unwrap_or_default();
            stored_keys.iter().any(|k| {
                k.trim() == incoming_str.trim()
                    || PublicKey::from_openssh(k.trim()).is_ok_and(|parsed| parsed == *pk)
            })
        } else {
            false
        };

        if !ok {
            // OpenSSH 客户端默认会依次探测本地 ~/.ssh/ 下的多把公钥，公钥未命中属于正常协议协商，
            // 严禁将其计入密码错误锁定次数或触发锁定告警；仅在真实密码校验失败时才累计失败次数。
            if public_key.is_some() && password.is_none() {
                return Ok(Auth::Reject {
                    proceed_with_methods: None,
                });
            }
            let effective_fails =
                if status == "LOCKED" && locked_until.is_some_and(|t| t <= Utc::now()) {
                    0
                } else {
                    failed_attempts
                };
            if baseline.max_login_fails > 0 {
                let next_fails = effective_fails + 1;
                if next_fails >= baseline.max_login_fails {
                    let lock_until = Utc::now()
                        + chrono::Duration::minutes(baseline.lock_duration_mins as i64);
                    let _ = sqlx::query(
                        "UPDATE tb_iam_users SET failed_attempts = $1, user_status = 'LOCKED', locked_until = $2, updated_at = NOW() WHERE id = $3",
                    )
                    .bind(next_fails)
                    .bind(lock_until)
                    .bind(uid)
                    .execute(&self.state.pool)
                    .await;
                    record_login_log(
                        &self.state.pool,
                        Some(uid),
                        &uname,
                        self.client_ip,
                        LoginEventType::Locked,
                        Some("native-ssh"),
                        Some("max login failures reached"),
                    )
                    .await;
                    crate::notify::dispatch_notification(
                        self.state.clone(),
                        hopfort_types::NOTIFY_TPL_USER_LOCKED,
                        std::collections::HashMap::from([
                            ("username".to_owned(), uname.clone()),
                            ("client_ip".to_owned(), self.client_ip.to_string()),
                            ("failed_attempts".to_owned(), next_fails.to_string()),
                            (
                                "lock_duration_mins".to_owned(),
                                baseline.lock_duration_mins.to_string(),
                            ),
                        ]),
                    );
                    return Ok(Auth::Reject {
                        proceed_with_methods: None,
                    });
                }
                let _ = sqlx::query(
                    "UPDATE tb_iam_users SET failed_attempts = $1, updated_at = NOW() WHERE id = $2",
                )
                .bind(next_fails)
                .bind(uid)
                .execute(&self.state.pool)
                .await;
            }
            record_login_log(
                &self.state.pool,
                Some(uid),
                &uname,
                self.client_ip,
                LoginEventType::LoginFail,
                Some("native-ssh"),
                Some("invalid credentials"),
            )
            .await;
            return Ok(Auth::Reject {
                proceed_with_methods: None,
            });
        }

        self.authed_user_id = Some(uid);
        self.authed_username = Some(uname.clone());
        self.primary_authed = true;

        let require_mfa = totp_enabled || baseline.mfa_force_global;
        if require_mfa {
            let Some(enc) = totp_enc.filter(|_| totp_enabled) else {
                record_login_log(
                    &self.state.pool,
                    Some(uid),
                    &uname,
                    self.client_ip,
                    LoginEventType::MfaFail,
                    Some("native-ssh"),
                    Some("触发强制 MFA 但未绑定动态口令"),
                )
                .await;
                return Ok(Auth::Reject {
                    proceed_with_methods: None,
                });
            };
            if let Ok(raw) = self.state.cipher.open_compact(&enc) {
                self.pending_totp_secret = Some(raw.to_vec());
            }
            let mut next = MethodSet::empty();
            next.push(MethodKind::KeyboardInteractive);
            return Ok(Auth::Reject {
                proceed_with_methods: Some(next),
            });
        }

        // 登录成功时清零失败次数并解除已到期的自动锁定
        let _ = sqlx::query(
            "UPDATE tb_iam_users SET failed_attempts = 0, user_status = 'ACTIVE', locked_until = NULL, updated_at = NOW() WHERE id = $1",
        )
        .bind(uid)
        .execute(&self.state.pool)
        .await;

        let ok_detail: Option<String> = None;
        record_login_log(
            &self.state.pool,
            Some(uid),
            &uname,
            self.client_ip,
            LoginEventType::LoginOk,
            Some("native-ssh"),
            ok_detail.as_deref(),
        )
        .await;
        Ok(Auth::Accept)
    }

    async fn resolve_direct_asset_id(&self, query: &str) -> Option<Uuid> {
        let row: Option<(Uuid,)> = sqlx::query_as(
            "SELECT id FROM tb_assets WHERE (asset_name = $1 OR address = $1) AND is_enabled = TRUE LIMIT 1",
        )
        .bind(query)
        .fetch_optional(&self.state.pool)
        .await
        .ok()
        .flatten();
        row.map(|(id,)| id)
    }

    async fn start_target_bridge(
        &mut self,
        channel_id: ChannelId,
        session: &mut Session,
        asset_id: Uuid,
        account_name: String,
    ) {
        let (Some(user_id), Some(username)) = (self.authed_user_id, self.authed_username.clone())
        else {
            return;
        };

        let grant = match evaluate_session_access(
            &self.state.pool,
            user_id,
            asset_id,
            &account_name,
        )
        .await
        {
            Ok(Some(g)) if g.capabilities.ssh_shell => g,
            _ => {
                let _ = session.data(
                    channel_id,
                    CryptoVec::from_slice(b"\r\n[HopFort] \xe6\x97\xa0\xe6\x9d\x83\xe8\xbf\x9e\xe6\x8e\xa5\xe8\xaf\xa5\xe8\xb5\x84\xe4\xba\xa7\xe6\x88\x96\xe7\x9b\xae\xe6\xa0\x87\xe8\xb4\xa6\xe5\x8f\xb7\r\n"),
                );
                let _ = session.close(channel_id);
                return;
            }
        };

        let Ok((asset_name, target_cfg)) =
            resolve_ssh_target(&self.state, asset_id, &account_name).await
        else {
            let _ = session.data(
                channel_id,
                CryptoVec::from_slice(b"\r\n[HopFort] \xe6\x97\xa0\xe6\xb3\x95\xe8\xa7\xa3\xe6\x9e\x90\xe7\x9b\xae\xe6\xa0\x87\xe8\xb5\x84\xe4\xba\xa7\xe6\x88\x96\xe6\x89\x98\xe7\xae\xa1\xe5\x87\xad\xe6\x8d\xae\r\n"),
            );
            let _ = session.close(channel_id);
            return;
        };

        let Ok((filter_engine, _)) = load_cmd_filter_for_context(
            &self.state,
            user_id,
            asset_id,
            &target_cfg.username,
            &grant.cmd_rule_group_ids,
        )
        .await
        else {
            let _ = session.close(channel_id);
            return;
        };

        let (tx, rx) = mpsc::channel::<BridgeInput>(128);
        self.active_bridges.insert(channel_id, tx);

        let handle = session.handle();
        let state = self.state.clone();
        let client_ip = self.client_ip;
        let (cols, rows) = self.pty_size;

        tokio::spawn(async move {
            run_native_ssh_bridge(
                handle,
                channel_id,
                rx,
                state,
                user_id,
                username,
                client_ip,
                asset_id,
                asset_name,
                account_name,
                target_cfg,
                grant.capabilities,
                grant.hard_deadline,
                filter_engine,
                cols,
                rows,
            )
            .await;
        });
    }
}

impl Handler for NativeSshConnection {
    type Error = russh::Error;

    async fn authentication_banner(&mut self) -> Result<Option<String>, Self::Error> {
        let banner = self.state.ssh_gateway.config().login_banner;
        let trimmed = banner.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        Ok(Some(format!("{trimmed}\n")))
    }

    async fn auth_none(&mut self, _user: &str) -> Result<Auth, Self::Error> {
        let gw_cfg = self.state.ssh_gateway.config();
        let mut methods = MethodSet::empty();
        methods.push(MethodKind::PublicKey);
        if !gw_cfg.disable_password_auth {
            methods.push(MethodKind::Password);
        }
        Ok(Auth::Reject {
            proceed_with_methods: Some(methods),
        })
    }

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        if self.state.ssh_gateway.config().disable_password_auth {
            warn!(
                client_ip = %self.client_ip,
                raw_user = %user,
                "rejected native SSH password auth because password auth is disabled by gateway policy"
            );
            let mut methods = MethodSet::empty();
            methods.push(MethodKind::PublicKey);
            return Ok(Auth::Reject {
                proceed_with_methods: Some(methods),
            });
        }
        self.verify_primary_user(user, Some(password), None).await
    }

    async fn auth_publickey(
        &mut self,
        user: &str,
        public_key: &PublicKey,
    ) -> Result<Auth, Self::Error> {
        self.verify_primary_user(user, None, Some(public_key)).await
    }

    async fn auth_keyboard_interactive<'a>(
        &'a mut self,
        _user: &str,
        _submethods: &str,
        response: Option<Response<'a>>,
    ) -> Result<Auth, Self::Error> {
        if !self.primary_authed {
            return Ok(Auth::Reject {
                proceed_with_methods: None,
            });
        }
        let Some(mut resp) = response else {
            return Ok(Auth::Partial {
                name: Cow::Borrowed("HopFort MFA"),
                instructions: Cow::Borrowed("请输入 6 位 TOTP 动态验证码"),
                prompts: Cow::Owned(vec![(Cow::Borrowed("TOTP Code: "), true)]),
            });
        };

        let code = resp
            .next()
            .map(|b| String::from_utf8_lossy(&b).trim().to_owned())
            .unwrap_or_default();

        let (Some(uid), Some(uname), Some(secret)) = (
            self.authed_user_id,
            self.authed_username.as_deref(),
            self.pending_totp_secret.as_deref(),
        ) else {
            return Ok(Auth::Reject {
                proceed_with_methods: None,
            });
        };

        if self.state.login_rate_limiter.check_ip(self.client_ip).is_err() {
            self.primary_authed = false;
            return Ok(Auth::Reject {
                proceed_with_methods: None,
            });
        }

        let totp_ok = verify_totp_code(secret, uname, &code).unwrap_or(false);
        let mut recovery_ok = false;
        if !totp_ok
            && let Ok((hashes_json,)) = sqlx::query_as::<_, (serde_json::Value,)>(
                "SELECT totp_recovery_hashes FROM tb_iam_users WHERE id = $1",
            )
            .bind(uid)
            .fetch_one(&self.state.pool)
            .await
        {
            let mut hashes: Vec<String> =
                serde_json::from_value(hashes_json.clone()).unwrap_or_default();
            if verify_and_consume_recovery_code(&mut hashes, &uid.to_string(), &code)
                && let Ok(res) = sqlx::query(
                    "UPDATE tb_iam_users SET totp_recovery_hashes = $1, updated_at = NOW() WHERE id = $2 AND totp_recovery_hashes = $3",
                )
                .bind(serde_json::to_value(&hashes).unwrap_or_default())
                .bind(uid)
                .bind(&hashes_json)
                .execute(&self.state.pool)
                .await
                && res.rows_affected() == 1
            {
                recovery_ok = true;
            }
        }

        if totp_ok || recovery_ok {
            let _ = sqlx::query(
                "UPDATE tb_iam_users SET failed_attempts = 0, user_status = 'ACTIVE', locked_until = NULL, updated_at = NOW() WHERE id = $1",
            )
            .bind(uid)
            .execute(&self.state.pool)
            .await;
            record_login_log(
                &self.state.pool,
                Some(uid),
                uname,
                self.client_ip,
                LoginEventType::LoginOk,
                Some("native-ssh-mfa"),
                if recovery_ok {
                    Some("使用一次性应急恢复码登录原生 SSH 网关")
                } else {
                    None
                },
            )
            .await;
            Ok(Auth::Accept)
        } else {
            let baseline = crate::routes::settings::load_security_baseline(&self.state.pool).await;
            if baseline.max_login_fails > 0
                && let Ok((next_fails,)) = sqlx::query_as::<_, (i32,)>(
                    "UPDATE tb_iam_users SET failed_attempts = failed_attempts + 1, updated_at = NOW() WHERE id = $1 RETURNING failed_attempts",
                )
                .bind(uid)
                .fetch_one(&self.state.pool)
                .await
                && next_fails >= baseline.max_login_fails
            {
                let lock_until =
                    Utc::now() + chrono::Duration::minutes(baseline.lock_duration_mins as i64);
                let _ = sqlx::query(
                    "UPDATE tb_iam_users SET user_status = 'LOCKED', locked_until = $1, updated_at = NOW() WHERE id = $2",
                )
                .bind(lock_until)
                .bind(uid)
                .execute(&self.state.pool)
                .await;
                self.primary_authed = false;
            }
            record_login_log(
                &self.state.pool,
                Some(uid),
                uname,
                self.client_ip,
                LoginEventType::MfaFail,
                Some("native-ssh"),
                Some("invalid totp"),
            )
            .await;
            Ok(Auth::Reject {
                proceed_with_methods: None,
            })
        }
    }

    async fn channel_open_session(
        &mut self,
        _channel: Channel<Msg>,
        _session: &mut Session,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }

    /// 管控 `-L` / `-D` 本地端口转发：需同时满足全局网关开关、目标地址白名单与授权策略 `ssh_port_forwarding`。
    async fn channel_open_direct_tcpip(
        &mut self,
        channel: Channel<Msg>,
        host_to_connect: &str,
        port_to_connect: u32,
        originator_address: &str,
        originator_port: u32,
        _session: &mut Session,
    ) -> Result<bool, Self::Error> {
        let gw_cfg = self.state.ssh_gateway.config();
        if !gw_cfg.allow_port_forwarding {
            warn!(
                user = ?self.authed_username,
                target = %format!("{host_to_connect}:{port_to_connect}"),
                "blocked native SSH direct-tcpip: disabled globally"
            );
            return Ok(false);
        }
        if !is_forward_target_allowed(
            &gw_cfg.forward_allowed_targets,
            host_to_connect,
            port_to_connect,
        ) {
            warn!(
                user = ?self.authed_username,
                target = %format!("{host_to_connect}:{port_to_connect}"),
                "blocked native SSH direct-tcpip: target not in allowlist"
            );
            return Ok(false);
        }

        let (Some(user_id), Some(username)) = (self.authed_user_id, self.authed_username.clone())
        else {
            return Ok(false);
        };
        let Some(NativeLoginTarget::Direct {
            target_account: account,
            asset_query,
            ..
        }) = self.login_target.clone()
        else {
            warn!(
                user = %username,
                target = %format!("{host_to_connect}:{port_to_connect}"),
                "blocked native SSH direct-tcpip: requires direct asset syntax (user#account#asset)"
            );
            return Ok(false);
        };

        let Some(asset_id) = self.resolve_direct_asset_id(&asset_query).await else {
            return Ok(false);
        };
        let grant = match evaluate_session_access(&self.state.pool, user_id, asset_id, &account)
            .await
        {
            Ok(Some(g)) if g.capabilities.ssh_port_forwarding => g,
            _ => {
                warn!(
                    user = %username,
                    asset_query = %asset_query,
                    target = %format!("{host_to_connect}:{port_to_connect}"),
                    "blocked native SSH direct-tcpip: denied by access policy"
                );
                return Ok(false);
            }
        };

        let Ok((asset_name, target_cfg)) =
            resolve_ssh_target(&self.state, asset_id, &account).await
        else {
            return Ok(false);
        };

        let upstream = match connect_ssh_client(&target_cfg).await {
            Ok(h) => h,
            Err(err) => {
                warn!(
                    user = %username,
                    asset = %asset_name,
                    error = %err,
                    "native SSH direct-tcpip failed to connect upstream asset"
                );
                return Ok(false);
            }
        };

        let upstream_ch = match upstream
            .channel_open_direct_tcpip(
                host_to_connect,
                port_to_connect,
                originator_address,
                originator_port,
            )
            .await
        {
            Ok(ch) => ch,
            Err(err) => {
                warn!(
                    user = %username,
                    asset = %asset_name,
                    target = %format!("{host_to_connect}:{port_to_connect}"),
                    error = %err,
                    "native SSH direct-tcpip upstream refused channel"
                );
                return Ok(false);
            }
        };

        let target_desc = format!("{host_to_connect}:{port_to_connect}");
        let hard_deadline = grant.hard_deadline;
        self.direct_tcpip_channels.insert(channel.id());
        info!(
            user = %username,
            client_ip = %self.client_ip,
            asset = %asset_name,
            account = %account,
            target = %target_desc,
            "opened native SSH direct-tcpip port forwarding channel"
        );

        tokio::spawn(async move {
            // 让出一次调度确保 russh 先完成 finalize_channel_open 发送 CHANNEL_OPEN_CONFIRMATION
            tokio::task::yield_now().await;
            let mut client_stream = channel.into_stream();
            let mut upstream_stream = upstream_ch.into_stream();
            let relay_fut = tokio::io::copy_bidirectional(&mut client_stream, &mut upstream_stream);
            let res = if let Some(deadline) = hard_deadline {
                let wait = (deadline - Utc::now())
                    .to_std()
                    .unwrap_or(std::time::Duration::ZERO);
                match tokio::time::timeout(wait, relay_fut).await {
                    Ok(inner) => inner,
                    Err(_) => {
                        info!(user = %username, asset = %asset_name, target = %target_desc, "direct-tcpip channel closed at policy deadline");
                        let _ = upstream.disconnect(russh::Disconnect::ByApplication, "", "").await;
                        return;
                    }
                }
            } else {
                relay_fut.await
            };
            match res {
                Ok((tx, rx)) => {
                    info!(
                        user = %username,
                        asset = %asset_name,
                        target = %target_desc,
                        bytes_tx = tx,
                        bytes_rx = rx,
                        "closed native SSH direct-tcpip channel"
                    );
                }
                Err(err) => {
                    warn!(
                        user = %username,
                        asset = %asset_name,
                        target = %target_desc,
                        error = %err,
                        "native SSH direct-tcpip channel ended with error"
                    );
                }
            }
            let _ = upstream
                .disconnect(russh::Disconnect::ByApplication, "", "")
                .await;
        });

        Ok(true)
    }

    /// 严格拦截 `-R` 远程端口转发暗道。
    async fn tcpip_forward(
        &mut self,
        _address: &str,
        _port: &mut u32,
        _session: &mut Session,
    ) -> Result<bool, Self::Error> {
        warn!(user = ?self.authed_username, "blocked native SSH tcpip-forward");
        Ok(false)
    }

    async fn pty_request(
        &mut self,
        channel: ChannelId,
        _term: &str,
        col_width: u32,
        row_height: u32,
        _pix_width: u32,
        _pix_height: u32,
        _modes: &[(russh::Pty, u32)],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.pty_size = (
            col_width.clamp(20, 400) as u16,
            row_height.clamp(10, 200) as u16,
        );
        session.channel_success(channel)?;
        Ok(())
    }

    async fn window_change_request(
        &mut self,
        channel: ChannelId,
        col_width: u32,
        row_height: u32,
        _pix_width: u32,
        _pix_height: u32,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        let cols = col_width.clamp(20, 400) as u16;
        let rows = row_height.clamp(10, 200) as u16;
        self.pty_size = (cols, rows);
        if let Some(tx) = self.active_bridges.get(&channel) {
            let _ = tx.send(BridgeInput::Resize(cols, rows)).await;
        }
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;

        match self.login_target.clone() {
            Some(NativeLoginTarget::Direct {
                target_account,
                asset_query,
                ..
            }) => {
                if let Some(asset_id) = self.resolve_direct_asset_id(&asset_query).await {
                    self.start_target_bridge(channel, session, asset_id, target_account)
                        .await;
                } else {
                    let _ = session.data(
                        channel,
                        CryptoVec::from_slice(
                            format!("\r\n[HopFort] 未找到匹配资产: {asset_query}\r\n").as_bytes(),
                        ),
                    );
                    let _ = session.close(channel);
                }
            }
            _ => {
                // TUI 交互式资产选择菜单
                if let Some(uid) = self.authed_user_id
                    && let Ok(grants) = list_grants_for_user(&self.state.pool, uid).await
                {
                    self.tui_entries = grants
                        .into_iter()
                        .filter(|g| g.os_type == "LINUX" && g.capabilities.ssh_shell)
                        .filter_map(|g| {
                            let default_account = g.allowed_accounts.into_iter().next()?;
                            Some(TuiAssetEntry {
                                asset_id: g.asset_id,
                                asset_name: g.asset_name,
                                address: g.address,
                                default_account,
                            })
                        })
                        .collect();
                }
                self.tui_buffers.insert(channel, String::new());
                self.tui_filters.insert(channel, String::new());
                let menu = render_tui_menu(
                    self.authed_username.as_deref().unwrap_or("user"),
                    "",
                    &self.tui_entries,
                );
                let _ = session.data(channel, CryptoVec::from_slice(menu.as_bytes()));
            }
        }
        Ok(())
    }

    async fn exec_request(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        let cmd_text = String::from_utf8_lossy(data).trim().to_owned();
        let (
            Some(uid),
            Some(NativeLoginTarget::Direct {
                target_account,
                asset_query,
                ..
            }),
        ) = (self.authed_user_id, self.login_target.clone())
        else {
            let _ = session.data(
                channel,
                CryptoVec::from_slice(
                    "[HopFort] exec 模式请使用直连语法 user#account#asset\r\n".as_bytes(),
                ),
            );
            let _ = session.close(channel);
            return Ok(());
        };

        let Some(asset_id) = self.resolve_direct_asset_id(&asset_query).await else {
            let _ = session.close(channel);
            return Ok(());
        };
        let Ok(Some(grant)) =
            evaluate_session_access(&self.state.pool, uid, asset_id, &target_account).await
        else {
            let _ = session.close(channel);
            return Ok(());
        };
        if !grant.capabilities.ssh_shell {
            let _ = session.data(
                channel,
                CryptoVec::from_slice(
                    "[HopFort] 当前授权策略禁止 SSH 终端与命令执行\r\n".as_bytes(),
                ),
            );
            let _ = session.close(channel);
            return Ok(());
        }
        let Ok((filter, _)) = load_cmd_filter_for_context(
            &self.state,
            uid,
            asset_id,
            &target_account,
            &grant.cmd_rule_group_ids,
        )
        .await
        else {
            let _ = session.close(channel);
            return Ok(());
        };
        let verdict = filter.evaluate(&cmd_text);
        if matches!(
            verdict.action,
            CmdAction::Confirm | CmdAction::Reject | CmdAction::Terminate
        ) {
            let msg = verdict
                .hint_message
                .unwrap_or_else(|| "命令已被拦截".to_owned());
            let _ = session.data(
                channel,
                CryptoVec::from_slice(format!("[HopFort 拦截] {msg}\r\n").as_bytes()),
            );
            let _ = session.close(channel);
            return Ok(());
        }

        session.channel_success(channel)?;
        let Ok((_, target_cfg)) = resolve_ssh_target(&self.state, asset_id, &target_account).await
        else {
            let _ = session.close(channel);
            return Ok(());
        };
        if let Ok(remote) = connect_ssh_client(&target_cfg).await
            && let Ok(mut ch) = remote.channel_open_session().await
            && ch.exec(true, cmd_text.as_bytes()).await.is_ok()
        {
            while let Some(msg) = ch.wait().await {
                if let ChannelMsg::Data { data } = msg {
                    let _ = session.data(channel, data);
                }
            }
        }
        let _ = session.close(channel);
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        if self.direct_tcpip_channels.contains(&channel) {
            return Ok(());
        }
        if let Some(tx) = self.active_bridges.get(&channel) {
            let _ = tx.send(BridgeInput::Data(data.to_vec())).await;
            return Ok(());
        }

        // 处理 TUI 菜单输入
        let input_str = String::from_utf8_lossy(data);
        let buf = self.tui_buffers.entry(channel).or_default();
        for ch in input_str.chars() {
            match ch {
                '\r' | '\n' => {
                    let line = buf.trim().to_owned();
                    buf.clear();
                    if line.eq_ignore_ascii_case("q") || line.eq_ignore_ascii_case("exit") {
                        let _ = session.close(channel);
                        return Ok(());
                    }
                    if let Some(filter_kw) = line.strip_prefix('/') {
                        self.tui_filters.insert(channel, filter_kw.to_owned());
                        let menu = render_tui_menu(
                            self.authed_username.as_deref().unwrap_or("user"),
                            filter_kw,
                            &self.tui_entries,
                        );
                        let _ = session.data(channel, CryptoVec::from_slice(menu.as_bytes()));
                        return Ok(());
                    }
                    let cur_filter = self.tui_filters.get(&channel).cloned().unwrap_or_default();
                    let q = cur_filter.trim().to_lowercase();
                    let filtered_entries: Vec<TuiAssetEntry> = self
                        .tui_entries
                        .iter()
                        .filter(|e| {
                            q.is_empty()
                                || e.asset_name.to_lowercase().contains(&q)
                                || e.address.to_lowercase().contains(&q)
                                || e.default_account.to_lowercase().contains(&q)
                        })
                        .cloned()
                        .collect();
                    if let Ok(num) = line.parse::<usize>()
                        && num >= 1
                        && num <= filtered_entries.len()
                    {
                        let chosen = filtered_entries[num - 1].clone();
                        self.tui_buffers.remove(&channel);
                        self.start_target_bridge(
                            channel,
                            session,
                            chosen.asset_id,
                            chosen.default_account,
                        )
                        .await;
                        return Ok(());
                    }
                    let menu = render_tui_menu(
                        self.authed_username.as_deref().unwrap_or("user"),
                        &cur_filter,
                        &self.tui_entries,
                    );
                    let _ = session.data(channel, CryptoVec::from_slice(menu.as_bytes()));
                }
                '\x7f' | '\x08' => {
                    if buf.pop().is_some() {
                        let _ = session.data(channel, CryptoVec::from_slice(b"\x08 \x08"));
                    }
                }
                c if !c.is_control() => {
                    buf.push(c);
                    let mut tmp = [0u8; 4];
                    let s = c.encode_utf8(&mut tmp);
                    let _ = session.data(channel, CryptoVec::from_slice(s.as_bytes()));
                }
                _ => {}
            }
        }
        Ok(())
    }

    async fn channel_eof(
        &mut self,
        channel: ChannelId,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        if let Some(tx) = self.active_bridges.remove(&channel) {
            let _ = tx.send(BridgeInput::Close).await;
        }
        self.direct_tcpip_channels.remove(&channel);
        Ok(())
    }

    async fn channel_close(
        &mut self,
        channel: ChannelId,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        if let Some(tx) = self.active_bridges.remove(&channel) {
            let _ = tx.send(BridgeInput::Close).await;
        }
        self.direct_tcpip_channels.remove(&channel);
        self.tui_buffers.remove(&channel);
        self.tui_filters.remove(&channel);
        Ok(())
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_native_ssh_bridge(
    server_handle: russh::server::Handle,
    client_channel: ChannelId,
    mut rx: mpsc::Receiver<BridgeInput>,
    state: AppState,
    user_id: Uuid,
    username: String,
    client_ip: IpAddr,
    asset_id: Uuid,
    asset_name: String,
    account_name: String,
    target_cfg: gateway_ssh::SshTargetConfig,
    caps: EffectiveCapabilities,
    hard_deadline: Option<chrono::DateTime<Utc>>,
    mut filter_engine: CmdFilterEngine,
    cols: u16,
    rows: u16,
) {
    let session_id = Uuid::now_v7();
    let short_hex = &session_id.simple().to_string()[24..32].to_uppercase();
    let session_code = format!("N-{}-{short_hex}", Utc::now().format("%Y%m%d"));
    let started_at = Utc::now();
    let rel_rec_path = format!("{}/{session_id}.cast.zst", started_at.format("%Y/%m/%d"));
    let abs_rec_path = PathBuf::from(&state.config.recording_dir).join(&rel_rec_path);

    let ssh_handle = match connect_ssh_client(&target_cfg).await {
        Ok(h) => h,
        Err(err) => {
            let _ = server_handle
                .data(
                    client_channel,
                    CryptoVec::from_slice(
                        format!("\r\n[HopFort] 连接目标主机失败: {err}\r\n").as_bytes(),
                    ),
                )
                .await;
            let _ = server_handle.close(client_channel).await;
            return;
        }
    };

    let mut remote_ch = match ssh_handle.channel_open_session().await {
        Ok(c) => c,
        Err(_) => {
            let _ = server_handle.close(client_channel).await;
            return;
        }
    };
    if remote_ch
        .request_pty(
            false,
            "xterm-256color",
            u32::from(cols),
            u32::from(rows),
            0,
            0,
            &[],
        )
        .await
        .is_err()
        || remote_ch.request_shell(false).await.is_err()
    {
        let _ = server_handle.close(client_channel).await;
        return;
    }

    let _ = sqlx::query(
        r#"
        INSERT INTO tb_aud_sessions (
            id, session_code, user_id, username, client_ip, entry_channel, protocol,
            asset_id, asset_name, asset_address, account_name, started_at, recording_path
        ) VALUES ($1, $2, $3, $4, $5, 'NATIVE_SSH', 'SSH', $6, $7, $8, $9, $10, $11)
        "#,
    )
    .bind(session_id)
    .bind(&session_code)
    .bind(user_id)
    .bind(&username)
    .bind(IpNetwork::from(client_ip))
    .bind(asset_id)
    .bind(&asset_name)
    .bind(&target_cfg.host)
    .bind(&account_name)
    .bind(started_at)
    .bind(&rel_rec_path)
    .execute(&state.pool)
    .await;

    let cancel_token = CancellationToken::new();
    let watch_tx = ActiveSessionHandle::new_watch_channel();
    let bytes_tx = Arc::new(AtomicU64::new(0));
    let bytes_rx = Arc::new(AtomicU64::new(0));

    state.live_sessions.register(ActiveSessionHandle {
        session_id,
        session_code: session_code.clone(),
        user_id,
        username: username.clone(),
        client_ip: client_ip.to_string(),
        entry_channel: "NATIVE_SSH".to_owned(),
        protocol: "SSH".to_owned(),
        asset_id,
        asset_name: asset_name.clone(),
        account_name: account_name.clone(),
        started_at,
        bytes_tx: Arc::clone(&bytes_tx),
        bytes_rx: Arc::clone(&bytes_rx),
        watch_tx: watch_tx.clone(),
        cancel_token: cancel_token.clone(),
    });

    if let Some(deadline) = hard_deadline {
        let token_clone = cancel_token.clone();
        let wait_ms = (deadline - Utc::now()).num_milliseconds().max(0) as u64;
        tokio::spawn(async move {
            tokio::select! {
                _ = tokio::time::sleep(std::time::Duration::from_millis(wait_ms)) => {
                    token_clone.cancel();
                }
                _ = token_clone.cancelled() => {}
            }
        });
    }

    let mut recorder = AsciicastWriter::create(&abs_rec_path, cols, rows, &asset_name).ok();
    let mut chunk_acc = TextChunkAccumulator::default();
    let mut vt_tracker = VtCommandTracker::new(rows, cols);
    let mut loaded_cmd_version = state.current_cmd_filter_version();
    let mut close_reason = "NORMAL";

    let idle_secs: u64 = sqlx::query_as::<_, (serde_json::Value,)>(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(hopfort_types::SETTING_SITE_CONFIG)
    .fetch_optional(&state.pool)
    .await
    .ok()
    .flatten()
    .and_then(|(v,)| v.get("session_idle_timeout_secs").and_then(|x| x.as_u64()))
    .unwrap_or(hopfort_types::DEFAULT_SESSION_IDLE_TIMEOUT_SECS);
    let idle_dur = std::time::Duration::from_secs(idle_secs.max(60));
    let idle_sleep = tokio::time::sleep(idle_dur);
    tokio::pin!(idle_sleep);

    loop {
        tokio::select! {
            _ = cancel_token.cancelled() => {
                close_reason = "ADMIN_KILLED_OR_EXPIRED";
                let _ = server_handle
                    .data(client_channel, CryptoVec::from_slice(b"\r\n[HopFort] \xe4\xbc\x9a\xe8\xaf\x9d\xe5\xb7\xb2\xe8\xa2\xab\xe7\xbb\x88\xe6\xad\xa2\r\n"))
                    .await;
                break;
            }
            _ = &mut idle_sleep, if idle_secs > 0 => {
                close_reason = "IDLE_TIMEOUT";
                let _ = server_handle
                    .data(client_channel, CryptoVec::from_slice(b"\r\n[HopFort] \xe4\xbc\x9a\xe8\xaf\x9d\xe5\x9b\xa0\xe9\x95\xbf\xe6\x97\xb6\xe9\x97\xb4\xe6\x97\xa0\xe6\x93\x8d\xe4\xbd\x9c\xe5\xb7\xb2\xe8\x87\xaa\xe5\x8a\xa8\xe6\x96\xad\xe5\xbc\x80\r\n"))
                    .await;
                break;
            }
            input = rx.recv() => {
                if idle_secs > 0 {
                    idle_sleep.as_mut().reset(tokio::time::Instant::now() + idle_dur);
                }
                match input {
                    Some(BridgeInput::Resize(c, r)) => {
                        vt_tracker.resize(r, c);
                        let _ = remote_ch.window_change(u32::from(c), u32::from(r), 0, 0).await;
                    }
                    Some(BridgeInput::Data(raw)) => {
                        let as_str = String::from_utf8_lossy(&raw);
                        if as_str.contains('\n')
                            || as_str.contains("\x1b[200~")
                            || as_str.matches('\r').count() > 1
                        {
                            refresh_cmd_filter_if_stale(
                                &state,
                                user_id,
                                asset_id,
                                &account_name,
                                &mut loaded_cmd_version,
                                &mut filter_engine,
                            )
                            .await;
                            let lines = extract_pasted_lines(&as_str);
                            let batch_verdict = filter_engine.evaluate_batch(&lines);
                            let offset_ms = recorder.as_ref().map(|r| r.elapsed_ms() as i32).unwrap_or(0);
                            for line in &lines {
                                let v = filter_engine.evaluate(line);
                                record_command_audit(&state, session_id, line, &v, offset_ms).await;
                            }
                            if batch_verdict.action == CmdAction::Terminate {
                                close_reason = "HIGH_RISK_TERMINATED";
                                cancel_token.cancel();
                                continue;
                            }
                            if matches!(batch_verdict.action, CmdAction::Reject | CmdAction::Confirm) {
                                let hint = batch_verdict.hint_message.unwrap_or_default();
                                let _ = server_handle
                                    .data(
                                        client_channel,
                                        CryptoVec::from_slice(
                                            format!("\r\n[HopFort 粘贴拦截] {hint}\r\n").as_bytes(),
                                        ),
                                    )
                                    .await;
                                let _ = remote_ch.data(&[0x03][..]).await;
                                continue;
                            }
                        } else if raw.contains(&b'\r') {
                            let vt_cmd = vt_tracker.current_command();
                            let inline_cmd = as_str
                                .split('\r')
                                .next()
                                .unwrap_or("")
                                .trim()
                                .to_owned();
                            let cmd = if !vt_cmd.is_empty() {
                                vt_cmd
                            } else {
                                inline_cmd
                            };
                            if !cmd.is_empty() {
                                refresh_cmd_filter_if_stale(
                                    &state,
                                    user_id,
                                    asset_id,
                                    &account_name,
                                    &mut loaded_cmd_version,
                                    &mut filter_engine,
                                )
                                .await;
                                let verdict = filter_engine.evaluate(&cmd);
                                let offset_ms = recorder.as_ref().map(|r| r.elapsed_ms() as i32).unwrap_or(0);
                                record_command_audit(&state, session_id, &cmd, &verdict, offset_ms).await;
                                if verdict.action == CmdAction::Terminate {
                                    close_reason = "HIGH_RISK_TERMINATED";
                                    cancel_token.cancel();
                                    continue;
                                }
                                if matches!(verdict.action, CmdAction::Reject | CmdAction::Confirm) {
                                    let hint = verdict.hint_message.unwrap_or_default();
                                    let _ = server_handle
                                        .data(
                                            client_channel,
                                            CryptoVec::from_slice(
                                                format!("\r\n[HopFort 安全拦截] {hint}\r\n").as_bytes(),
                                            ),
                                        )
                                        .await;
                                    let _ = remote_ch.data(&[0x03][..]).await;
                                    continue;
                                }
                            }
                        }
                        bytes_tx.fetch_add(raw.len() as u64, Ordering::Relaxed);
                        if remote_ch.data(&raw[..]).await.is_err() {
                            break;
                        }
                    }
                    Some(BridgeInput::Close) | None => break,
                }
            }
            msg = remote_ch.wait() => {
                match msg {
                    Some(ChannelMsg::Data { data }) => {
                        let slice = data.as_ref();
                        if let Some(dir) = detect_zmodem(slice)
                            && let Some(cancel_seq) = gateway_ssh::zmodem::zmodem_cancel_if_blocked(dir, &caps)
                        {
                            let _ = remote_ch.data(cancel_seq).await;
                            continue;
                        }
                        bytes_rx.fetch_add(slice.len() as u64, Ordering::Relaxed);
                        vt_tracker.process_output(slice);
                        let _ = watch_tx.send(slice.to_vec());

                        let text = String::from_utf8_lossy(slice);
                        if let Some(rec) = recorder.as_mut()
                            && let Ok(offset_ms) = rec.write_output(&text)
                            && let Some(chunk) = chunk_acc.push(offset_ms, &text)
                        {
                            persist_text_chunk(&state.pool, session_id, chunk.offset_ms, &chunk.clean_text).await;
                        }
                        if server_handle.data(client_channel, data).await.is_err() {
                            break;
                        }
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                    _ => {}
                }
            }
        }
    }

    if let Some(chunk) = chunk_acc.flush() {
        persist_text_chunk(&state.pool, session_id, chunk.offset_ms, &chunk.clean_text).await;
    }
    if let Some(rec) = recorder
        && let Err(err) = rec.finish()
    {
        error!(error = %err, session_code = %session_code, "failed to finish native ssh recording");
    }

    cancel_token.cancel();
    state.live_sessions.remove(&session_id);
    let _ = sqlx::query(
        "UPDATE tb_aud_sessions SET ended_at = NOW(), bytes_tx = $1, bytes_rx = $2, close_reason = $3 WHERE id = $4",
    )
    .bind(bytes_tx.load(Ordering::Relaxed) as i64)
    .bind(bytes_rx.load(Ordering::Relaxed) as i64)
    .bind(close_reason)
    .bind(session_id)
    .execute(&state.pool)
    .await;
    let _ = server_handle.close(client_channel).await;
}

#[cfg(test)]
mod tests {
    use super::is_forward_target_allowed;

    #[test]
    fn forward_target_allowlist_matches_exact_wildcard_and_ipv6() {
        let rules = "127.0.0.1:*, 172.16.0.1:3306, [::1]:*, localhost:5432";
        assert!(is_forward_target_allowed(rules, "127.0.0.1", 8080));
        assert!(is_forward_target_allowed(rules, "172.16.0.1", 3306));
        assert!(!is_forward_target_allowed(rules, "172.16.0.1", 3307));
        assert!(is_forward_target_allowed(rules, "::1", 9000));
        assert!(is_forward_target_allowed(rules, "LOCALHOST", 5432));
        assert!(!is_forward_target_allowed(rules, "10.0.0.1", 22));
        assert!(!is_forward_target_allowed("", "127.0.0.1", 8080));
        assert!(!is_forward_target_allowed("127.0.0.1:*", "127.0.0.1", 0));
    }
}
