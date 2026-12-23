//! HopFort 主服务端入口。

mod audit;
mod auth;
mod backup;
mod config;
mod error;
mod monitor;
mod notify;
mod policy_eval;
mod routes;
mod scheduler;
mod ssh_server;
mod state;
mod static_assets;
mod version_check;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::Router;
use axum::http::header::{self, HeaderValue};
use axum::http::{Method, Request};
use axum::middleware::{self, Next};
use axum::response::Response;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use rand::RngCore;
use rand::rngs::OsRng;
use secrecy::{ExposeSecret, SecretString};
use storage_db::{SeedConfig, connect_pool, run_migrations, seed_defaults};
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;
use vault_crypto::{EnvelopeCipher, hash_password};

use crate::config::AppConfig;
use crate::monitor::AssetMonitorHub;
use crate::scheduler::TaskRegistry;
use crate::state::{
    AppState, IpRateLimiter, LiveSessionRegistry, MfaEnrollTicketStore, WsTicketStore,
};

fn generate_random_initial_password() -> String {
    let mut raw = [0u8; 15];
    OsRng.fill_bytes(&mut raw);
    URL_SAFE_NO_PAD.encode(raw)
}

async fn security_headers_middleware(req: Request<axum::body::Body>, next: Next) -> Response {
    let mut res = next.run(req).await;
    let headers = res.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        header::HeaderName::from_static("cross-origin-opener-policy"),
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        header::HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
    );
    headers.insert(
        header::HeaderName::from_static("x-robots-tag"),
        HeaderValue::from_static("noindex, nofollow, noarchive"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss: blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        ),
    );
    res
}

fn build_cors_layer(origins: &[String]) -> CorsLayer {
    if origins.is_empty() {
        // 默认同源策略：不放行任何跨域 Origin，防止内网堡垒机遭受跨站请求
        return CorsLayer::new();
    }
    let parsed: Vec<HeaderValue> = origins
        .iter()
        .filter_map(|o| HeaderValue::from_str(o).ok())
        .collect();
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(parsed))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::HeaderName::from_static("x-mfa-stepup-token"),
        ])
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let _ = dotenvy::dotenv();

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,hopfort_server=debug")),
        )
        .json()
        .init();

    let cfg = AppConfig::from_env()?;
    let cipher = Arc::new(EnvelopeCipher::from_base64(cfg.master_key_b64.expose_secret())?);

    let pool = connect_pool(cfg.database_url.expose_secret(), cfg.db_max_connections).await?;
    run_migrations(&pool).await?;

    // 将上次服务重启时遗留的未闭合“进行中”会话标记为 SERVER_RESTARTED，避免列表永久残留
    let _ = sqlx::query(
        "UPDATE tb_aud_sessions SET ended_at = NOW(), close_reason = 'SERVER_RESTARTED' WHERE ended_at IS NULL",
    )
    .execute(&pool)
    .await;

    let (init_pwd, generated) = match cfg.init_admin_password.clone() {
        Some(pwd) => (pwd, false),
        None => (SecretString::from(generate_random_initial_password()), true),
    };
    let init_pwd_hash = hash_password(init_pwd.expose_secret())?;
    let seed_report = seed_defaults(
        &pool,
        &SeedConfig {
            admin_username: &cfg.init_admin_user,
            admin_password_hash: &init_pwd_hash,
        },
    )
    .await?;
    notify::ensure_builtin_templates(&pool).await?;

    if seed_report.admin_created && generated {
        warn!(
            username = %cfg.init_admin_user,
            initial_password = %init_pwd.expose_secret(),
            "initial admin user created with random password; please change it immediately"
        );
    }

    let initial_gw_cfg = routes::settings::load_ssh_gateway_config(&pool).await;
    let initial_native_ssh_enabled = cfg.ssh_enabled && initial_gw_cfg.enabled;
    let http_addr = cfg.http_addr;
    let cfg = Arc::new(cfg);
    let state = AppState {
        pool: pool.clone(),
        cipher,
        config: Arc::clone(&cfg),
        ssh_gateway: Arc::new(state::SshGatewayController::new(
            initial_gw_cfg,
            cfg.ssh_enabled,
        )),
        live_sessions: Arc::new(LiveSessionRegistry::default()),
        asset_monitors: Arc::new(AssetMonitorHub::default()),
        login_rate_limiter: Arc::new(IpRateLimiter::for_login()),
        sensitive_rate_limiter: Arc::new(IpRateLimiter::for_sensitive_ops()),
        ws_tickets: Arc::new(WsTicketStore::default()),
        mfa_enroll_tickets: Arc::new(MfaEnrollTicketStore::default()),
        pwd_reset_tickets: Arc::new(state::PwdResetTicketStore::default()),
        mfa_stepup_tokens: Arc::new(state::MfaStepupStore::default()),
        passkey_challenges: Arc::new(state::PasskeyChallengeStore::default()),
        task_registry: Arc::new(TaskRegistry::default()),
        version_check_cache: Arc::new(version_check::VersionCheckCache::default()),
        started_at: chrono::Utc::now(),
        cmd_filter_version: Arc::new(std::sync::atomic::AtomicU64::new(1)),
    };

    // 启动并注册进程内全部后台定时任务（录像清理 / 审计日志清理 / 凭据自动轮换 / 过期 IP 规则清理）
    scheduler::spawn_all_background_tasks(state.clone());

    // 启动后台无打扰版本检查与匿名心跳循环（不阻塞启动与前端请求）
    version_check::spawn_background_version_check(state.clone());

    // 并发启动原生 SSH / SFTP :2222 代理服务端
    {
        let ssh_state = state.clone();
        tokio::spawn(async move {
            if let Err(err) = ssh_server::run_ssh_gateway(ssh_state).await {
                tracing::error!(error = %err, "native SSH gateway exited unexpectedly");
            }
        });
    }

    let cors_layer = build_cors_layer(&cfg.cors_origins);
    let app = Router::new()
        .nest("/api/v1", routes::api_router())
        .fallback(static_assets::serve_embedded_spa)
        .layer(cors_layer)
        .layer(middleware::from_fn(security_headers_middleware))
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(http_addr).await?;
    info!(
        addr = %http_addr,
        ssh_addr = %cfg.ssh_addr,
        ssh_enabled = initial_native_ssh_enabled,
        ssh_env_enabled = cfg.ssh_enabled,
        guacd_sock = %cfg.guacd_sock,
        recording_dir = %cfg.recording_dir,
        "hopfort-server listening"
    );
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}
