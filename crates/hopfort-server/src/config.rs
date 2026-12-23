//! 强类型服务配置加载，缺少必填项时启动即快速失败。

use std::net::SocketAddr;

use anyhow::{Context, bail};
use hopfort_types::{
    DEFAULT_GUACD_SOCK, DEFAULT_HTTP_ADDR, DEFAULT_RECORDING_DIR, DEFAULT_SSH_ADDR,
    DEFAULT_UPDATE_CHECK_URL,
};
use secrecy::SecretString;

const DEFAULT_DB_MAX_CONNECTIONS: u32 = 20;
const MIN_JWT_SECRET_LEN: usize = 32;
const DEFAULT_INIT_ADMIN_USER: &str = "admin";

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub http_addr: SocketAddr,
    pub ssh_addr: SocketAddr,
    pub ssh_enabled: bool,
    pub database_url: SecretString,
    pub db_max_connections: u32,
    pub master_key_b64: SecretString,
    pub jwt_secret: SecretString,
    pub guacd_sock: String,
    pub recording_dir: String,
    pub init_admin_user: String,
    pub init_admin_password: Option<SecretString>,
    /// 受信任反向代理 IP/CIDR 列表（逗号分隔）。为空时绝不信任客户端伪造的 X-Forwarded-For / X-Real-IP。
    pub trusted_proxies: Vec<String>,
    /// 允许跨域访问的 Origin 白名单（逗号分隔）。为空时默认仅同源访问，禁止通配 CORS。
    pub cors_origins: Vec<String>,
    /// 版本检查服务地址（默认 https://upgrade.busoft.cn/api/v1/hopfort/check）。
    pub update_check_url: String,
}

impl AppConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        let http_addr: SocketAddr = std::env::var("HOPFORT_HTTP_ADDR")
            .unwrap_or_else(|_| DEFAULT_HTTP_ADDR.to_owned())
            .parse()
            .context("invalid HOPFORT_HTTP_ADDR")?;

        let ssh_addr: SocketAddr = std::env::var("HOPFORT_SSH_ADDR")
            .unwrap_or_else(|_| DEFAULT_SSH_ADDR.to_owned())
            .parse()
            .context("invalid HOPFORT_SSH_ADDR")?;

        let ssh_enabled = std::env::var("HOPFORT_SSH_ENABLED")
            .ok()
            .map(|v| {
                !matches!(
                    v.trim().to_ascii_lowercase().as_str(),
                    "false" | "0" | "no" | "off"
                )
            })
            .unwrap_or(true);

        let database_url = SecretString::from(
            std::env::var("DATABASE_URL")
                .context("DATABASE_URL environment variable is required")?,
        );

        let master_key_b64 = SecretString::from(
            std::env::var("HOPFORT_MASTER_KEY")
                .context("HOPFORT_MASTER_KEY environment variable is required")?,
        );

        let jwt_secret_raw = std::env::var("HOPFORT_JWT_SECRET")
            .context("HOPFORT_JWT_SECRET environment variable is required")?;
        if jwt_secret_raw.len() < MIN_JWT_SECRET_LEN {
            bail!("HOPFORT_JWT_SECRET must be at least {MIN_JWT_SECRET_LEN} characters");
        }
        let jwt_secret = SecretString::from(jwt_secret_raw);

        let db_max_connections = std::env::var("HOPFORT_DB_MAX_CONNECTIONS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(DEFAULT_DB_MAX_CONNECTIONS);

        let guacd_sock =
            std::env::var("HOPFORT_GUACD_SOCK").unwrap_or_else(|_| DEFAULT_GUACD_SOCK.to_owned());

        let recording_dir = std::env::var("HOPFORT_RECORDING_DIR")
            .unwrap_or_else(|_| DEFAULT_RECORDING_DIR.to_owned());

        let init_admin_user = std::env::var("HOPFORT_INIT_ADMIN_USER")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_INIT_ADMIN_USER.to_owned());

        let init_admin_password = std::env::var("HOPFORT_INIT_ADMIN_PASSWORD")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(SecretString::from);

        let trusted_proxies = std::env::var("HOPFORT_TRUSTED_PROXIES")
            .ok()
            .map(|raw| {
                raw.split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .collect()
            })
            .unwrap_or_default();

        let cors_origins = std::env::var("HOPFORT_CORS_ORIGINS")
            .ok()
            .map(|raw| {
                raw.split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .collect()
            })
            .unwrap_or_default();

        let update_check_url = std::env::var("HOPFORT_UPDATE_CHECK_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_UPDATE_CHECK_URL.to_owned());

        Ok(Self {
            http_addr,
            ssh_addr,
            ssh_enabled,
            database_url,
            db_max_connections,
            master_key_b64,
            jwt_secret,
            guacd_sock,
            recording_dir,
            init_admin_user,
            init_admin_password,
            trusted_proxies,
            cors_origins,
            update_check_url,
        })
    }
}
