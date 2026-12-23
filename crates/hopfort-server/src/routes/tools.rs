//! 运维实用诊断与安全工具集（TCP Ping、常用端口探测、SSH 握手指纹探测、DNS 查询、TLS 证书检测、密钥/密码生成）。

use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, State};
use axum::http::HeaderMap;
use axum::routing::post;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use gateway_ssh::generate_ssh_keypair;
use hopfort_types::{
    AppError, PERM_ASSET_HOST_READ, PERM_SETTING_SYSTEM_READ, SSH_KEY_ALG_ED25519,
};
use rand::Rng;
use rand::rngs::OsRng;
use rand::seq::SliceRandom;
use russh::client::{self, AuthResult};
use russh::keys::HashAlg;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, SignatureScheme};
use serde::{Deserialize, Serialize};
use tokio::io::AsyncReadExt;
use tokio::net::{TcpStream, lookup_host};
use tokio::task::JoinSet;
use tokio::time::timeout;
use tokio_rustls::TlsConnector;
use utoipa::ToSchema;
use x509_parser::extensions::GeneralName;
use x509_parser::prelude::{FromDer, X509Certificate};

use crate::auth::{AuthUser, extract_client_ip};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const MAX_TCP_PING_COUNT: u8 = 10;
const MAX_PORT_SCAN_COUNT: usize = 20;
const MIN_PROBE_TIMEOUT_MS: u64 = 500;
const MAX_PROBE_TIMEOUT_MS: u64 = 5000;
const DEFAULT_SSH_PROBE_TIMEOUT_MS: u64 = 4000;
const DEFAULT_TLS_PROBE_TIMEOUT_MS: u64 = 4000;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/tools/ping-probe", post(ping_probe))
        .route("/tools/tcp-ping", post(tcp_ping))
        .route("/tools/port-scan", post(port_scan))
        .route("/tools/dns-lookup", post(dns_lookup))
        .route("/tools/ssh-probe", post(ssh_probe))
        .route("/tools/tls-inspect", post(tls_inspect))
        .route("/tools/generate-ssh-key", post(gen_ssh_key))
        .route("/tools/generate-password", post(gen_password))
}

fn require_tools_perm(user: &AuthUser) -> Result<(), ApiError> {
    user.require_any_perm(&[PERM_ASSET_HOST_READ, PERM_SETTING_SYSTEM_READ])
}

fn check_rate_limit(
    state: &AppState,
    headers: &HeaderMap,
    addr: SocketAddr,
) -> Result<(), ApiError> {
    let ip = extract_client_ip(headers, addr, &state.config.trusted_proxies);
    if let Err(retry_after_secs) = state.sensitive_rate_limiter.check_ip(ip) {
        return Err(ApiError(AppError::RateLimited {
            message: "探测请求过于频繁，请稍后再试".to_owned(),
            retry_after_secs,
        }));
    }
    Ok(())
}

fn is_forbidden_metadata_ip(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => {
            v4 == std::net::Ipv4Addr::new(169, 254, 169, 254)
                || v4 == std::net::Ipv4Addr::new(100, 100, 100, 200)
        }
        IpAddr::V6(v6) => v6 == "fd00:ec2::254".parse::<std::net::Ipv6Addr>().unwrap_or(std::net::Ipv6Addr::UNSPECIFIED),
    }
}

fn validate_host(raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 253 {
        return Err(ApiError(AppError::Validation(
            "请输入有效的目标主机名或 IP 地址".to_owned(),
        )));
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(ApiError(AppError::Validation(
            "目标地址不能包含空格或控制字符".to_owned(),
        )));
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower == "metadata.google.internal"
        || trimmed
            .trim_matches(|c| c == '[' || c == ']')
            .parse::<IpAddr>()
            .is_ok_and(is_forbidden_metadata_ip)
    {
        return Err(ApiError(AppError::Forbidden(
            "禁止探测云厂商元数据服务地址".to_owned(),
        )));
    }
    Ok(trimmed.to_owned())
}

fn service_hint_for_port(port: u16) -> &'static str {
    match port {
        21 => "FTP",
        22 => "SSH",
        23 => "Telnet",
        25 => "SMTP",
        53 => "DNS",
        80 => "HTTP",
        110 => "POP3",
        143 => "IMAP",
        443 => "HTTPS",
        445 => "SMB",
        1433 => "MSSQL",
        1521 => "Oracle",
        3306 => "MySQL",
        3389 => "RDP",
        5432 => "PostgreSQL",
        5900 => "VNC",
        6379 => "Redis",
        8080 => "HTTP-Alt",
        8443 => "HTTPS-Alt",
        9090 => "Prometheus",
        9200 => "Elasticsearch",
        27017 => "MongoDB",
        _ => "TCP",
    }
}

// ============================================================================
// 0. 实时单包探测（支持 ICMP Ping / TCP Ping，前端逐帧流式展示与连续 Ping）
// ============================================================================

#[derive(Debug, Deserialize, ToSchema)]
pub struct PingProbeRequest {
    /// "ICMP" 或 "TCP"
    pub mode: String,
    pub host: String,
    pub port: Option<u16>,
    pub seq: Option<u32>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PingProbeResponse {
    pub seq: u32,
    pub mode: String,
    pub host: String,
    pub port: Option<u16>,
    pub resolved_ip: Option<String>,
    pub ok: bool,
    pub latency_ms: Option<f64>,
    pub ttl: Option<u16>,
    pub error: Option<String>,
}

fn parse_ping_output(stdout: &str) -> (Option<f64>, Option<u16>) {
    let mut latency_ms: Option<f64> = None;
    let mut ttl: Option<u16> = None;
    for token in stdout.split_whitespace() {
        let lower = token.to_ascii_lowercase();
        if let Some(val) = lower.strip_prefix("ttl=") {
            ttl = val.trim_end_matches(|c: char| !c.is_ascii_digit()).parse().ok();
        } else if let Some(val) = lower.strip_prefix("time=") {
            latency_ms = val
                .trim_end_matches(|c: char| !c.is_ascii_digit() && c != '.')
                .parse()
                .ok();
        }
    }
    (latency_ms, ttl)
}

async fn run_icmp_once(ip: std::net::IpAddr, timeout_ms: u64) -> (bool, Option<f64>, Option<u16>, Option<String>) {
    let ip_str = ip.to_string();
    let mut cmd = if ip.is_ipv6() && cfg!(target_os = "macos") {
        let mut c = tokio::process::Command::new("ping6");
        c.args(["-n", "-c", "1", &ip_str]);
        c
    } else if cfg!(target_os = "macos") {
        let mut c = tokio::process::Command::new("ping");
        c.args(["-n", "-c", "1", "-W", &timeout_ms.to_string(), &ip_str]);
        c
    } else {
        let timeout_secs = timeout_ms.div_ceil(1000).max(1);
        let mut c = tokio::process::Command::new("ping");
        c.args(["-n", "-c", "1", "-W", &timeout_secs.to_string(), &ip_str]);
        c
    };

    let start = Instant::now();
    let out = match timeout(Duration::from_millis(timeout_ms + 800), cmd.output()).await {
        Ok(Ok(o)) => o,
        Ok(Err(err)) => {
            return (
                false,
                None,
                None,
                Some(format!("无法调用系统 ping 命令（请改用 TCP Ping）: {err}")),
            );
        }
        Err(_) => {
            return (
                false,
                None,
                None,
                Some(format!("请求超时（>{timeout_ms} ms）")),
            );
        }
    };
    let fallback_ms = (start.elapsed().as_secs_f64() * 10000.0).round() / 10.0;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);

    if out.status.success() {
        let (parsed_ms, ttl) = parse_ping_output(&stdout);
        (true, Some(parsed_ms.unwrap_or(fallback_ms)), ttl, None)
    } else {
        let err_text = stderr.trim();
        let msg = if err_text.contains("Operation not permitted")
            || err_text.contains("socket:")
            || err_text.contains("permission")
        {
            "当前运行环境未授予 ICMP 权限，请切换至 TCP Ping".to_owned()
        } else if !err_text.is_empty() {
            err_text.to_owned()
        } else {
            format!("请求超时或目标不可达（>{timeout_ms} ms）")
        };
        (false, None, None, Some(msg))
    }
}

pub async fn ping_probe(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<PingProbeRequest>,
) -> ApiResult<Json<PingProbeResponse>> {
    require_tools_perm(&user)?;
    check_rate_limit(&state, &headers, addr)?;
    let seq = req.seq.unwrap_or(1);

    let host = validate_host(&req.host)?;
    if host.starts_with('-') {
        return Err(ApiError(AppError::Validation(
            "目标主机名不能以 '-' 开头".to_owned(),
        )));
    }
    let mode = req.mode.trim().to_ascii_uppercase();
    if mode != "ICMP" && mode != "TCP" {
        return Err(ApiError(AppError::Validation(
            "探测模式仅支持 ICMP 或 TCP".to_owned(),
        )));
    }
    let timeout_ms = req
        .timeout_ms
        .unwrap_or(3000)
        .clamp(MIN_PROBE_TIMEOUT_MS, MAX_PROBE_TIMEOUT_MS);
    let timeout_dur = Duration::from_millis(timeout_ms);

    let probe_port = if mode == "TCP" {
        let p = req.port.unwrap_or(22);
        if p == 0 {
            return Err(ApiError(AppError::Validation(
                "端口号必须在 1 ~ 65535 之间".to_owned(),
            )));
        }
        Some(p)
    } else {
        None
    };

    let resolved_addr = timeout(
        timeout_dur,
        lookup_host((host.as_str(), probe_port.unwrap_or(0))),
    )
    .await
    .ok()
    .and_then(|r| r.ok())
    .and_then(|mut iter| iter.next());

    let Some(target_sa) = resolved_addr else {
        return Ok(Json(PingProbeResponse {
            seq,
            mode,
            host,
            port: probe_port,
            resolved_ip: None,
            ok: false,
            latency_ms: None,
            ttl: None,
            error: Some("DNS 解析失败，无法解析目标主机".to_owned()),
        }));
    };

    if is_forbidden_metadata_ip(target_sa.ip()) {
        return Err(ApiError(AppError::Forbidden(
            "禁止探测云厂商元数据服务地址".to_owned(),
        )));
    }
    let resolved_ip = Some(target_sa.ip().to_string());

    if mode == "ICMP" {
        let (ok, latency_ms, ttl, error) = run_icmp_once(target_sa.ip(), timeout_ms).await;
        Ok(Json(PingProbeResponse {
            seq,
            mode,
            host,
            port: None,
            resolved_ip,
            ok,
            latency_ms,
            ttl,
            error,
        }))
    } else {
        let start = Instant::now();
        let res = timeout(timeout_dur, TcpStream::connect(target_sa)).await;
        let elapsed_ms = (start.elapsed().as_secs_f64() * 10000.0).round() / 10.0;
        let (ok, latency_ms, error) = match res {
            Ok(Ok(_)) => (true, Some(elapsed_ms), None),
            Ok(Err(err)) => (false, None, Some(err.to_string())),
            Err(_) => (false, None, Some(format!("连接超时（>{timeout_ms} ms）"))),
        };
        Ok(Json(PingProbeResponse {
            seq,
            mode,
            host,
            port: probe_port,
            resolved_ip,
            ok,
            latency_ms,
            ttl: None,
            error,
        }))
    }
}

// ============================================================================
// 1. TCP Ping
// ============================================================================

#[derive(Debug, Deserialize, ToSchema)]
pub struct TcpPingRequest {
    pub host: String,
    pub port: u16,
    pub count: Option<u8>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TcpPingAttempt {
    pub seq: u8,
    pub ok: bool,
    pub latency_ms: Option<f64>,
    pub error: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TcpPingResponse {
    pub host: String,
    pub port: u16,
    pub resolved_ip: Option<String>,
    pub attempts: Vec<TcpPingAttempt>,
    pub sent: u8,
    pub received: u8,
    pub loss_percent: f64,
    pub min_ms: Option<f64>,
    pub avg_ms: Option<f64>,
    pub max_ms: Option<f64>,
}

pub async fn tcp_ping(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<TcpPingRequest>,
) -> ApiResult<Json<TcpPingResponse>> {
    require_tools_perm(&user)?;
    check_rate_limit(&state, &headers, addr)?;

    let host = validate_host(&req.host)?;
    if req.port == 0 {
        return Err(ApiError(AppError::Validation("端口号必须在 1 ~ 65535 之间".to_owned())));
    }
    let count = req.count.unwrap_or(4).clamp(1, MAX_TCP_PING_COUNT);
    let timeout_dur = Duration::from_millis(
        req.timeout_ms
            .unwrap_or(3000)
            .clamp(MIN_PROBE_TIMEOUT_MS, MAX_PROBE_TIMEOUT_MS),
    );

    let resolved_addr = timeout(timeout_dur, lookup_host((host.as_str(), req.port)))
        .await
        .ok()
        .and_then(|r| r.ok())
        .and_then(|mut iter| iter.next());

    if let Some(target) = resolved_addr
        && is_forbidden_metadata_ip(target.ip())
    {
        return Err(ApiError(AppError::Forbidden(
            "禁止探测云厂商元数据服务地址".to_owned(),
        )));
    }
    let resolved_ip = resolved_addr.map(|a| a.ip().to_string());
    let mut attempts = Vec::with_capacity(usize::from(count));
    let mut latencies = Vec::new();

    for seq in 1..=count {
        let start = Instant::now();
        let res = match resolved_addr {
            Some(target) => timeout(timeout_dur, TcpStream::connect(target)).await,
            None => timeout(timeout_dur, TcpStream::connect((host.as_str(), req.port))).await,
        };
        let elapsed_ms = (start.elapsed().as_secs_f64() * 10000.0).round() / 10.0;

        match res {
            Ok(Ok(_stream)) => {
                latencies.push(elapsed_ms);
                attempts.push(TcpPingAttempt {
                    seq,
                    ok: true,
                    latency_ms: Some(elapsed_ms),
                    error: None,
                });
            }
            Ok(Err(err)) => {
                attempts.push(TcpPingAttempt {
                    seq,
                    ok: false,
                    latency_ms: None,
                    error: Some(err.to_string()),
                });
            }
            Err(_) => {
                attempts.push(TcpPingAttempt {
                    seq,
                    ok: false,
                    latency_ms: None,
                    error: Some(format!("连接超时（>{} ms）", timeout_dur.as_millis())),
                });
            }
        }

        if seq < count {
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }

    let received = latencies.len() as u8;
    let loss_percent = (((f64::from(count - received)) / f64::from(count)) * 1000.0).round() / 10.0;
    let min_ms = latencies.iter().copied().reduce(f64::min);
    let max_ms = latencies.iter().copied().reduce(f64::max);
    let avg_ms = if latencies.is_empty() {
        None
    } else {
        let sum: f64 = latencies.iter().sum();
        Some(((sum / latencies.len() as f64) * 10.0).round() / 10.0)
    };

    Ok(Json(TcpPingResponse {
        host,
        port: req.port,
        resolved_ip,
        attempts,
        sent: count,
        received,
        loss_percent,
        min_ms,
        avg_ms,
        max_ms,
    }))
}

// ============================================================================
// 2. 常用端口并发快测（最多 20 个端口）
// ============================================================================

#[derive(Debug, Deserialize, ToSchema)]
pub struct PortScanRequest {
    pub host: String,
    pub ports: Vec<u16>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PortScanItem {
    pub port: u16,
    pub open: bool,
    pub latency_ms: Option<f64>,
    pub service_hint: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PortScanResponse {
    pub host: String,
    pub resolved_ip: Option<String>,
    pub results: Vec<PortScanItem>,
}

pub async fn port_scan(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<PortScanRequest>,
) -> ApiResult<Json<PortScanResponse>> {
    require_tools_perm(&user)?;
    check_rate_limit(&state, &headers, addr)?;

    let host = validate_host(&req.host)?;
    let mut ports: Vec<u16> = req.ports.into_iter().filter(|&p| p > 0).collect();
    ports.sort_unstable();
    ports.dedup();
    if ports.is_empty() || ports.len() > MAX_PORT_SCAN_COUNT {
        return Err(ApiError(AppError::Validation(format!(
            "单次探测端口数量需在 1 ~ {} 个之间",
            MAX_PORT_SCAN_COUNT
        ))));
    }

    let timeout_dur = Duration::from_millis(
        req.timeout_ms
            .unwrap_or(1500)
            .clamp(MIN_PROBE_TIMEOUT_MS, 3000),
    );
    let resolved_ip = timeout(timeout_dur, lookup_host((host.as_str(), ports[0])))
        .await
        .ok()
        .and_then(|r| r.ok())
        .and_then(|mut iter| iter.next())
        .map(|a| a.ip());

    if let Some(ip) = resolved_ip
        && is_forbidden_metadata_ip(ip)
    {
        return Err(ApiError(AppError::Forbidden(
            "禁止探测云厂商元数据服务地址".to_owned(),
        )));
    }

    let mut set = JoinSet::new();
    for port in ports {
        let host_clone = host.clone();
        set.spawn(async move {
            let start = Instant::now();
            let res = match resolved_ip {
                Some(ip) => timeout(timeout_dur, TcpStream::connect(SocketAddr::new(ip, port))).await,
                None => timeout(timeout_dur, TcpStream::connect((host_clone.as_str(), port))).await,
            };
            let elapsed_ms = (start.elapsed().as_secs_f64() * 10000.0).round() / 10.0;
            let (open, latency_ms) = match res {
                Ok(Ok(_)) => (true, Some(elapsed_ms)),
                _ => (false, None),
            };
            PortScanItem {
                port,
                open,
                latency_ms,
                service_hint: service_hint_for_port(port).to_owned(),
            }
        });
    }

    let mut results = Vec::new();
    while let Some(joined) = set.join_next().await {
        if let Ok(item) = joined {
            results.push(item);
        }
    }
    results.sort_by_key(|r| r.port);

    Ok(Json(PortScanResponse {
        host,
        resolved_ip: resolved_ip.map(|ip| ip.to_string()),
        results,
    }))
}

// ============================================================================
// 3. DNS 解析查询
// ============================================================================

#[derive(Debug, Deserialize, ToSchema)]
pub struct DnsLookupRequest {
    pub host: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DnsLookupResponse {
    pub host: String,
    pub ipv4: Vec<String>,
    pub ipv6: Vec<String>,
    pub latency_ms: f64,
}

pub async fn dns_lookup(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<DnsLookupRequest>,
) -> ApiResult<Json<DnsLookupResponse>> {
    require_tools_perm(&user)?;
    check_rate_limit(&state, &headers, addr)?;

    let host = validate_host(&req.host)?;
    let start = Instant::now();
    let addrs = timeout(Duration::from_secs(3), lookup_host((host.as_str(), 0)))
        .await
        .map_err(|_| ApiError(AppError::Validation("DNS 解析超时（>3s）".to_owned())))?
        .map_err(|err| ApiError(AppError::Validation(format!("DNS 解析失败: {err}"))))?;
    let latency_ms = (start.elapsed().as_secs_f64() * 10000.0).round() / 10.0;

    let mut ipv4 = Vec::new();
    let mut ipv6 = Vec::new();
    for sa in addrs {
        match sa.ip() {
            std::net::IpAddr::V4(ip) => {
                let s = ip.to_string();
                if !ipv4.contains(&s) {
                    ipv4.push(s);
                }
            }
            std::net::IpAddr::V6(ip) => {
                let s = ip.to_string();
                if !ipv6.contains(&s) {
                    ipv6.push(s);
                }
            }
        }
    }

    Ok(Json(DnsLookupResponse {
        host,
        ipv4,
        ipv6,
        latency_ms,
    }))
}

// ============================================================================
// 4. SSH 协议握手、认证方式与公钥指纹探测
// ============================================================================

#[derive(Debug, Deserialize, ToSchema)]
pub struct SshProbeRequest {
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SshProbeResponse {
    pub host: String,
    pub port: u16,
    pub reachable: bool,
    pub latency_ms: Option<f64>,
    pub banner: Option<String>,
    pub host_key_algorithm: Option<String>,
    pub host_key_fingerprint_sha256: Option<String>,
    pub auth_methods: Vec<String>,
    pub error: Option<String>,
}

struct SshProbeHandler {
    key_info: Arc<Mutex<Option<(String, String)>>>,
}

impl client::Handler for SshProbeHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &russh::keys::PublicKey,
    ) -> Result<bool, Self::Error> {
        let alg = server_public_key.algorithm().as_str().to_owned();
        let fp = server_public_key.fingerprint(HashAlg::Sha256).to_string();
        if let Ok(mut guard) = self.key_info.lock() {
            *guard = Some((alg, fp));
        }
        Ok(true)
    }
}

async fn read_ssh_banner(host: &str, port: u16, timeout_dur: Duration) -> Option<String> {
    let mut stream = timeout(timeout_dur, TcpStream::connect((host, port)))
        .await
        .ok()?
        .ok()?;
    let mut buf = [0u8; 256];
    let n = timeout(Duration::from_secs(2), stream.read(&mut buf))
        .await
        .ok()?
        .ok()?;
    if n == 0 {
        return None;
    }
    let text = String::from_utf8_lossy(&buf[..n]);
    text.lines()
        .find(|line| line.starts_with("SSH-"))
        .map(|s| s.trim().to_owned())
}

pub async fn ssh_probe(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<SshProbeRequest>,
) -> ApiResult<Json<SshProbeResponse>> {
    require_tools_perm(&user)?;
    check_rate_limit(&state, &headers, addr)?;

    let host = validate_host(&req.host)?;
    let port = req.port.unwrap_or(22);
    if port == 0 {
        return Err(ApiError(AppError::Validation("端口号必须在 1 ~ 65535 之间".to_owned())));
    }
    let username = req
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("root")
        .to_owned();

    let timeout_dur = Duration::from_millis(DEFAULT_SSH_PROBE_TIMEOUT_MS);
    let start = Instant::now();
    let banner = read_ssh_banner(&host, port, timeout_dur).await;

    let key_info: Arc<Mutex<Option<(String, String)>>> = Arc::new(Mutex::new(None));
    let handler = SshProbeHandler {
        key_info: Arc::clone(&key_info),
    };
    let config = client::Config {
        inactivity_timeout: Some(timeout_dur),
        ..Default::default()
    };

    let connect_res = timeout(
        timeout_dur,
        client::connect(Arc::new(config), (host.as_str(), port), handler),
    )
    .await;
    let latency_ms = (start.elapsed().as_secs_f64() * 10000.0).round() / 10.0;

    let mut session = match connect_res {
        Ok(Ok(s)) => s,
        Ok(Err(err)) => {
            return Ok(Json(SshProbeResponse {
                host,
                port,
                reachable: banner.is_some(),
                latency_ms: Some(latency_ms),
                banner,
                host_key_algorithm: None,
                host_key_fingerprint_sha256: None,
                auth_methods: Vec::new(),
                error: Some(format!("SSH 握手失败: {err}")),
            }));
        }
        Err(_) => {
            return Ok(Json(SshProbeResponse {
                host,
                port,
                reachable: false,
                latency_ms: None,
                banner,
                host_key_algorithm: None,
                host_key_fingerprint_sha256: None,
                auth_methods: Vec::new(),
                error: Some("连接超时（>4s），请检查主机可达性与端口".to_owned()),
            }));
        }
    };

    let mut auth_methods = Vec::new();
    if let Ok(Ok(res)) = timeout(Duration::from_secs(2), session.authenticate_none(&username)).await {
        match res {
            AuthResult::Success => {
                auth_methods.push("none".to_owned());
            }
            AuthResult::Failure {
                remaining_methods, ..
            } => {
                for m in remaining_methods.iter() {
                    let name: &str = m.into();
                    let s = name.to_owned();
                    if !auth_methods.contains(&s) {
                        auth_methods.push(s);
                    }
                }
            }
        }
    }

    let (host_key_algorithm, host_key_fingerprint_sha256) = key_info
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .map(|(a, f)| (Some(a), Some(f)))
        .unwrap_or((None, None));

    Ok(Json(SshProbeResponse {
        host,
        port,
        reachable: true,
        latency_ms: Some(latency_ms),
        banner,
        host_key_algorithm,
        host_key_fingerprint_sha256,
        auth_methods,
        error: None,
    }))
}

// ============================================================================
// 5. TLS / HTTPS 证书到期与链路检测
// ============================================================================

#[derive(Debug, Deserialize, ToSchema)]
pub struct TlsInspectRequest {
    pub host: String,
    pub port: Option<u16>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TlsInspectResponse {
    pub host: String,
    pub port: u16,
    pub latency_ms: f64,
    pub tls_version: String,
    pub subject: String,
    pub issuer: String,
    pub san_dns: Vec<String>,
    pub not_before: DateTime<Utc>,
    pub not_after: DateTime<Utc>,
    pub days_remaining: i64,
    pub is_expired: bool,
    pub is_self_signed: bool,
    pub serial_hex: String,
    pub chain_length: usize,
}

#[derive(Debug)]
struct InspectCertVerifier {
    captured_chain: Arc<Mutex<Vec<Vec<u8>>>>,
}

impl ServerCertVerifier for InspectCertVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        if let Ok(mut guard) = self.captured_chain.lock() {
            guard.clear();
            guard.push(end_entity.as_ref().to_vec());
            for cert in intermediates {
                guard.push(cert.as_ref().to_vec());
            }
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    #[allow(deprecated)]
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

pub async fn tls_inspect(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<TlsInspectRequest>,
) -> ApiResult<Json<TlsInspectResponse>> {
    require_tools_perm(&user)?;
    check_rate_limit(&state, &headers, addr)?;

    let host = validate_host(&req.host)?;
    let port = req.port.unwrap_or(443);
    if port == 0 {
        return Err(ApiError(AppError::Validation("端口号必须在 1 ~ 65535 之间".to_owned())));
    }

    let server_name = ServerName::try_from(host.clone())
        .map_err(|_| ApiError(AppError::Validation("无效的 TLS 主机名或 IP".to_owned())))?;

    let captured_chain: Arc<Mutex<Vec<Vec<u8>>>> = Arc::new(Mutex::new(Vec::new()));
    let verifier = Arc::new(InspectCertVerifier {
        captured_chain: Arc::clone(&captured_chain),
    });

    #[allow(deprecated)]
    let crypto_provider = Arc::new(rustls::crypto::ring::default_provider());
    let tls_cfg = ClientConfig::builder_with_provider(crypto_provider)
    .with_safe_default_protocol_versions()
    .map_err(|err| ApiError(AppError::Internal(format!("TLS 初始化失败: {err}"))))?
    .dangerous()
    .with_custom_certificate_verifier(verifier)
    .with_no_client_auth();

    let connector = TlsConnector::from(Arc::new(tls_cfg));
    let timeout_dur = Duration::from_millis(DEFAULT_TLS_PROBE_TIMEOUT_MS);
    let start = Instant::now();

    let tcp = timeout(timeout_dur, TcpStream::connect((host.as_str(), port)))
        .await
        .map_err(|_| ApiError(AppError::Validation("TCP 连接超时（>4s）".to_owned())))?
        .map_err(|err| ApiError(AppError::Validation(format!("TCP 连接失败: {err}"))))?;

    let tls_stream = timeout(timeout_dur, connector.connect(server_name, tcp))
        .await
        .map_err(|_| ApiError(AppError::Validation("TLS 握手超时（>4s）".to_owned())))?
        .map_err(|err| ApiError(AppError::Validation(format!("TLS 握手失败: {err}"))))?;

    let latency_ms = (start.elapsed().as_secs_f64() * 10000.0).round() / 10.0;
    let tls_version = tls_stream
        .get_ref()
        .1
        .protocol_version()
        .map(|v| format!("{v:?}"))
        .unwrap_or_else(|| "Unknown".to_owned());

    let chain = captured_chain
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let leaf_der = chain
        .first()
        .ok_or_else(|| ApiError(AppError::Validation("对端未返回 TLS 证书".to_owned())))?;

    let (_, cert) = X509Certificate::from_der(leaf_der)
        .map_err(|err| ApiError(AppError::Validation(format!("解析 X.509 证书失败: {err}"))))?;

    let subject = cert.subject().to_string();
    let issuer = cert.issuer().to_string();
    let is_self_signed = subject == issuer;
    let serial_hex = cert.raw_serial_as_string();

    let not_before_ts = cert.validity().not_before.timestamp();
    let not_after_ts = cert.validity().not_after.timestamp();
    let not_before = DateTime::from_timestamp(not_before_ts, 0).unwrap_or_else(Utc::now);
    let not_after = DateTime::from_timestamp(not_after_ts, 0).unwrap_or_else(Utc::now);
    let now = Utc::now();
    let days_remaining = (not_after - now).num_days();
    let is_expired = now > not_after;

    let mut san_dns = Vec::new();
    if let Ok(Some(san_ext)) = cert.subject_alternative_name() {
        for name in &san_ext.value.general_names {
            match name {
                GeneralName::DNSName(dns) => san_dns.push((*dns).to_owned()),
                GeneralName::IPAddress(bytes) if bytes.len() == 4 => {
                    san_dns.push(format!("{}.{}.{}.{}", bytes[0], bytes[1], bytes[2], bytes[3]));
                }
                _ => {}
            }
        }
    }

    Ok(Json(TlsInspectResponse {
        host,
        port,
        latency_ms,
        tls_version,
        subject,
        issuer,
        san_dns,
        not_before,
        not_after,
        days_remaining,
        is_expired,
        is_self_signed,
        serial_hex,
        chain_length: chain.len(),
    }))
}

// ============================================================================
// 6. SSH 密钥对生成 & 7. 强密码生成
// ============================================================================

#[derive(Debug, Deserialize, ToSchema)]
pub struct GenerateSshKeyRequest {
    pub algorithm: Option<String>,
    pub comment: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct GenerateSshKeyResponse {
    pub algorithm: String,
    pub public_key: String,
    pub private_key: String,
    pub fingerprint: String,
}

pub async fn gen_ssh_key(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<GenerateSshKeyRequest>,
) -> ApiResult<Json<GenerateSshKeyResponse>> {
    require_tools_perm(&user)?;
    check_rate_limit(&state, &headers, addr)?;
    let alg = req
        .algorithm
        .unwrap_or_else(|| SSH_KEY_ALG_ED25519.to_owned());
    let comment = req.comment;

    let kp = tokio::task::spawn_blocking(move || generate_ssh_keypair(&alg, comment.as_deref()))
        .await
        .map_err(|err| ApiError(AppError::Internal(format!("密钥生成线程异常: {err}"))))?
        .map_err(|err| ApiError(AppError::Validation(err.to_string())))?;

    Ok(Json(GenerateSshKeyResponse {
        algorithm: kp.algorithm,
        public_key: kp.public_key,
        private_key: kp.private_key,
        fingerprint: kp.fingerprint,
    }))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct GeneratePasswordRequest {
    pub length: Option<usize>,
    pub count: Option<usize>,
    pub include_upper: Option<bool>,
    pub include_lower: Option<bool>,
    pub include_digits: Option<bool>,
    pub include_symbols: Option<bool>,
    pub custom_symbols: Option<String>,
    pub exclude_ambiguous: Option<bool>,
    pub alphanumeric_edges: Option<bool>,
    pub exclude_chars: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct GeneratePasswordResponse {
    pub passwords: Vec<String>,
    pub charset_size: usize,
    pub entropy_bits: f64,
}

const DEFAULT_SHELL_SAFE_SYMBOLS: &str = "!@#%^&*_-+=";
const AMBIGUOUS_CHARS: &str = "0Oo1lI|";

pub async fn gen_password(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<GeneratePasswordRequest>,
) -> ApiResult<Json<GeneratePasswordResponse>> {
    require_tools_perm(&user)?;
    check_rate_limit(&state, &headers, addr)?;
    let length = req.length.unwrap_or(20).clamp(6, 128);
    let count = req.count.unwrap_or(5).clamp(1, 20);

    let use_upper = req.include_upper.unwrap_or(true);
    let use_lower = req.include_lower.unwrap_or(true);
    let use_digits = req.include_digits.unwrap_or(true);
    let use_symbols = req.include_symbols.unwrap_or(true);
    let exclude_ambiguous = req.exclude_ambiguous.unwrap_or(true);
    let alphanumeric_edges = req.alphanumeric_edges.unwrap_or(true);
    let custom_exclude = req.exclude_chars.unwrap_or_default();

    let is_excluded = |c: char| -> bool {
        if c.is_whitespace() || c.is_control() {
            return true;
        }
        if exclude_ambiguous && AMBIGUOUS_CHARS.contains(c) {
            return true;
        }
        custom_exclude.contains(c)
    };

    let filter_chars = |src: &str| -> Vec<char> {
        let mut out = Vec::new();
        for c in src.chars() {
            if !is_excluded(c) && !out.contains(&c) {
                out.push(c);
            }
        }
        out
    };

    let mut groups: Vec<Vec<char>> = Vec::new();
    let mut alnum_pool: Vec<char> = Vec::new();

    if use_upper {
        let g = filter_chars("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
        if !g.is_empty() {
            alnum_pool.extend_from_slice(&g);
            groups.push(g);
        }
    }
    if use_lower {
        let g = filter_chars("abcdefghijklmnopqrstuvwxyz");
        if !g.is_empty() {
            alnum_pool.extend_from_slice(&g);
            groups.push(g);
        }
    }
    if use_digits {
        let g = filter_chars("0123456789");
        if !g.is_empty() {
            alnum_pool.extend_from_slice(&g);
            groups.push(g);
        }
    }
    if use_symbols {
        let sym_src = req
            .custom_symbols
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(DEFAULT_SHELL_SAFE_SYMBOLS);
        let g = filter_chars(sym_src);
        if !g.is_empty() {
            groups.push(g);
        }
    }

    if groups.is_empty() {
        return Err(ApiError(AppError::Validation(
            "请至少勾选一种有效的字符类型（或减少排除字符）".to_owned(),
        )));
    }

    let mut all_pool: Vec<char> = Vec::new();
    for g in &groups {
        for &c in g {
            if !all_pool.contains(&c) {
                all_pool.push(c);
            }
        }
    }

    let charset_size = all_pool.len();
    let entropy_bits = (((length as f64) * (charset_size as f64).log2()) * 10.0).round() / 10.0;

    let mut rng = OsRng;
    let mut passwords = Vec::with_capacity(count);

    for _ in 0..count {
        let mut chars: Vec<char> = Vec::with_capacity(length);
        // 保证每个已勾选的字符类至少出现一次
        for g in &groups {
            if chars.len() < length {
                chars.push(g[rng.gen_range(0..g.len())]);
            }
        }
        while chars.len() < length {
            chars.push(all_pool[rng.gen_range(0..all_pool.len())]);
        }
        chars.shuffle(&mut rng);

        // 若启用「首尾必须为字母或数字」且存在可用字母数字，则保证首尾字符安全
        if alphanumeric_edges && !alnum_pool.is_empty() && !chars.is_empty() {
            if !alnum_pool.contains(&chars[0]) {
                chars[0] = alnum_pool[rng.gen_range(0..alnum_pool.len())];
            }
            let last = chars.len() - 1;
            if last > 0 && !alnum_pool.contains(&chars[last]) {
                chars[last] = alnum_pool[rng.gen_range(0..alnum_pool.len())];
            }
        }
        passwords.push(chars.into_iter().collect());
    }

    Ok(Json(GeneratePasswordResponse {
        passwords,
        charset_size,
        entropy_bits,
    }))
}
