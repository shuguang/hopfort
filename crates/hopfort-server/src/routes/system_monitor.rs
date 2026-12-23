//! 系统自身运行与安全态势监控（宿主机 CPU/内存/网络/录像磁盘、安全防线、资产与凭据轮换、数据库容量与定时任务）。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hopfort_types::{
    DEFAULT_AUDIT_LOG_RETENTION_DAYS, DEFAULT_RECORDING_RETENTION_DAYS, PERM_SETTING_SYSTEM_READ,
    SETTING_STORAGE_CONFIG,
};
use serde::Serialize;
use serde_json::Value;
use sysinfo::{
    CpuRefreshKind, Disks, MemoryRefreshKind, Networks, Pid, ProcessRefreshKind, RefreshKind,
    System,
};
use tokio::net::TcpStream;
use tokio::time::timeout;
use utoipa::ToSchema;

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::scheduler::ScheduledTaskSnapshot;
use crate::state::AppState;

const GUACD_HEALTH_TIMEOUT_MS: u64 = 1500;
const HOST_SAMPLE_WINDOW_MS: u64 = 150;

pub fn router() -> Router<AppState> {
    Router::new().route("/system/monitor", get(get_system_monitor))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CpuMetrics {
    pub brand: String,
    pub logical_cores: usize,
    pub usage_percent: f32,
    pub load_1m: f64,
    pub load_5m: f64,
    pub load_15m: f64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MemoryMetrics {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub usage_percent: f32,
    pub swap_total_bytes: u64,
    pub swap_used_bytes: u64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct NetworkMetrics {
    pub rx_bytes_per_sec: u64,
    pub tx_bytes_per_sec: u64,
    pub active_sessions_rx_bytes: u64,
    pub active_sessions_tx_bytes: u64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct StorageMetrics {
    pub recording_dir: String,
    pub mount_point: String,
    pub disk_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_available_bytes: u64,
    pub disk_usage_percent: f32,
    pub recordings_bytes: u64,
    pub recordings_file_count: u64,
    pub recordings_7d_bytes: u64,
    pub estimated_days_left: Option<u64>,
    pub recording_retention_days: u32,
    pub audit_log_retention_days: u32,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ServiceRuntimeMetrics {
    pub version: String,
    pub started_at: DateTime<Utc>,
    pub uptime_secs: i64,
    pub process_memory_bytes: u64,
    pub os_name: String,
    pub hostname: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AccessRuntimeMetrics {
    pub active_sessions: usize,
    pub protocol_counts: HashMap<String, usize>,
    pub today_login_ok: i64,
    pub today_login_fail: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SecurityPostureMetrics {
    pub active_users: i64,
    pub mfa_bound_users: i64,
    pub locked_users: i64,
    pub disabled_users: i64,
    pub today_cmd_blocked: i64,
    pub today_cmd_alert_confirm: i64,
    pub ip_deny_rules: i64,
    pub ip_allow_rules: i64,
    pub ip_rule_total_hits: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct VaultAssetMetrics {
    pub total_assets: i64,
    pub online_assets: i64,
    pub offline_assets: i64,
    pub unknown_assets: i64,
    pub total_credentials: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DbPoolMetrics {
    pub total_connections: u32,
    pub active_connections: u32,
    pub idle_connections: usize,
    pub database_size_bytes: i64,
    pub sessions_count: i64,
    pub commands_count: i64,
    pub login_logs_count: i64,
    pub file_transfers_count: i64,
    pub text_chunks_count: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthCheckItem {
    pub id: String,
    pub name: String,
    pub status: String,
    pub detail: String,
    pub latency_ms: Option<u64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MonitorAlertItem {
    pub level: String,
    pub title: String,
    pub message: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SystemMonitorResponse {
    pub collected_at: DateTime<Utc>,
    pub overall_status: String,
    pub cpu: CpuMetrics,
    pub memory: MemoryMetrics,
    pub network: NetworkMetrics,
    pub storage: StorageMetrics,
    pub service: ServiceRuntimeMetrics,
    pub access: AccessRuntimeMetrics,
    pub security: SecurityPostureMetrics,
    pub vault_assets: VaultAssetMetrics,
    pub db_pool: DbPoolMetrics,
    pub health_checks: Vec<HealthCheckItem>,
    pub tasks: Vec<ScheduledTaskSnapshot>,
    pub alerts: Vec<MonitorAlertItem>,
}

fn scan_recordings_dir(root: &Path, seven_days_ago: SystemTime) -> (u64, u64, u64) {
    let mut total_bytes = 0u64;
    let mut file_count = 0u64;
    let mut recent_7d_bytes = 0u64;
    let Ok(entries) = std::fs::read_dir(root) else {
        return (0, 0, 0);
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let (b, c, r) = scan_recordings_dir(&path, seven_days_ago);
            total_bytes = total_bytes.saturating_add(b);
            file_count = file_count.saturating_add(c);
            recent_7d_bytes = recent_7d_bytes.saturating_add(r);
        } else if let Ok(meta) = entry.metadata() {
            let len = meta.len();
            total_bytes = total_bytes.saturating_add(len);
            file_count = file_count.saturating_add(1);
            if meta.modified().map(|m| m >= seven_days_ago).unwrap_or(false) {
                recent_7d_bytes = recent_7d_bytes.saturating_add(len);
            }
        }
    }
    (total_bytes, file_count, recent_7d_bytes)
}

struct HostSample {
    cpu: CpuMetrics,
    memory: MemoryMetrics,
    rx_bytes_per_sec: u64,
    tx_bytes_per_sec: u64,
    mount_point: String,
    disk_total: u64,
    disk_used: u64,
    disk_avail: u64,
    disk_pct: f32,
    recordings_bytes: u64,
    recordings_file_count: u64,
    recordings_7d_bytes: u64,
    process_memory_bytes: u64,
    os_name: String,
    hostname: String,
}

fn collect_host_metrics(rec_dir: PathBuf) -> HostSample {
    let mut sys = System::new_with_specifics(
        RefreshKind::nothing()
            .with_cpu(CpuRefreshKind::everything())
            .with_memory(MemoryRefreshKind::everything()),
    );
    let mut networks = Networks::new_with_refreshed_list();

    let sample_start = Instant::now();
    std::thread::sleep(Duration::from_millis(HOST_SAMPLE_WINDOW_MS));
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    networks.refresh(false);
    let elapsed_secs = sample_start.elapsed().as_secs_f64().max(0.05);

    let mut delta_rx = 0u64;
    let mut delta_tx = 0u64;
    for (iface, data) in &networks {
        if iface.starts_with("lo") {
            continue;
        }
        delta_rx = delta_rx.saturating_add(data.received());
        delta_tx = delta_tx.saturating_add(data.transmitted());
    }
    let rx_bytes_per_sec = (delta_rx as f64 / elapsed_secs) as u64;
    let tx_bytes_per_sec = (delta_tx as f64 / elapsed_secs) as u64;

    let pid = Pid::from_u32(std::process::id());
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[pid]),
        true,
        ProcessRefreshKind::nothing().with_memory(),
    );
    let process_memory_bytes = sys.process(pid).map(|p| p.memory()).unwrap_or(0);

    let cpus = sys.cpus();
    let brand = cpus
        .first()
        .map(|c| c.brand().trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Unknown CPU".to_owned());
    let usage_percent = if cpus.is_empty() {
        0.0
    } else {
        cpus.iter().map(|c| c.cpu_usage()).sum::<f32>() / (cpus.len() as f32)
    };
    let load = System::load_average();

    let cpu = CpuMetrics {
        brand,
        logical_cores: cpus.len(),
        usage_percent: (usage_percent * 10.0).round() / 10.0,
        load_1m: (load.one * 100.0).round() / 100.0,
        load_5m: (load.five * 100.0).round() / 100.0,
        load_15m: (load.fifteen * 100.0).round() / 100.0,
    };

    let total_mem = sys.total_memory();
    let used_mem = sys.used_memory();
    let avail_mem = sys.available_memory();
    let mem_pct = if total_mem > 0 {
        ((used_mem as f64 / total_mem as f64) * 1000.0).round() as f32 / 10.0
    } else {
        0.0
    };
    let memory = MemoryMetrics {
        total_bytes: total_mem,
        used_bytes: used_mem,
        available_bytes: avail_mem,
        usage_percent: mem_pct,
        swap_total_bytes: sys.total_swap(),
        swap_used_bytes: sys.used_swap(),
    };

    let canonical_rec = std::fs::canonicalize(&rec_dir).unwrap_or_else(|_| rec_dir.clone());
    let disks = Disks::new_with_refreshed_list();
    let matched_disk = disks
        .list()
        .iter()
        .filter(|d| canonical_rec.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .or_else(|| disks.list().first());

    let (mount_point, disk_total, disk_avail) = matched_disk
        .map(|d| {
            (
                d.mount_point().to_string_lossy().into_owned(),
                d.total_space(),
                d.available_space(),
            )
        })
        .unwrap_or_else(|| ("/".to_owned(), 0, 0));
    let disk_used = disk_total.saturating_sub(disk_avail);
    let disk_pct = if disk_total > 0 {
        ((disk_used as f64 / disk_total as f64) * 1000.0).round() as f32 / 10.0
    } else {
        0.0
    };

    let seven_days_ago = SystemTime::now()
        .checked_sub(Duration::from_secs(7 * 86_400))
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let (recordings_bytes, recordings_file_count, recordings_7d_bytes) =
        scan_recordings_dir(&rec_dir, seven_days_ago);

    let os_name = System::long_os_version()
        .or_else(System::name)
        .unwrap_or_else(|| std::env::consts::OS.to_owned());
    let hostname = System::host_name().unwrap_or_else(|| "localhost".to_owned());

    HostSample {
        cpu,
        memory,
        rx_bytes_per_sec,
        tx_bytes_per_sec,
        mount_point,
        disk_total,
        disk_used,
        disk_avail,
        disk_pct,
        recordings_bytes,
        recordings_file_count,
        recordings_7d_bytes,
        process_memory_bytes,
        os_name,
        hostname,
    }
}

#[utoipa::path(get, path = "/api/v1/system/monitor", responses((status = 200, body = SystemMonitorResponse)))]
pub async fn get_system_monitor(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<SystemMonitorResponse>> {
    user.require_perm(PERM_SETTING_SYSTEM_READ)?;

    let rec_dir = PathBuf::from(&state.config.recording_dir);
    let rec_dir_str = rec_dir.to_string_lossy().into_owned();
    let host_handle = tokio::task::spawn_blocking(move || collect_host_metrics(rec_dir));

    // 数据库探活
    let db_start = Instant::now();
    let db_ping = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.pool)
        .await;
    let db_latency = db_start.elapsed().as_millis() as u64;

    // 保留策略配置
    let storage_val: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_STORAGE_CONFIG)
    .fetch_optional(&state.pool)
    .await
    .ok()
    .flatten();
    let recording_retention_days = storage_val
        .as_ref()
        .and_then(|(v,)| v.get("retention_days").and_then(Value::as_u64))
        .map(|d| d as u32)
        .unwrap_or(DEFAULT_RECORDING_RETENTION_DAYS);
    let audit_log_retention_days = storage_val
        .as_ref()
        .and_then(|(v,)| v.get("audit_log_retention_days").and_then(Value::as_u64))
        .map(|d| d as u32)
        .unwrap_or(DEFAULT_AUDIT_LOG_RETENTION_DAYS);

    // 登录与高危命令态势
    let (today_login_ok, today_login_fail): (i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE event_type = 'LOGIN_OK'),
            COUNT(*) FILTER (WHERE event_type IN ('LOGIN_FAIL', 'MFA_FAIL', 'LOCKED'))
        FROM tb_aud_login_logs
        WHERE created_at >= CURRENT_DATE
        "#,
    )
    .fetch_one(&state.pool)
    .await
    .unwrap_or((0, 0));

    let (today_cmd_blocked, today_cmd_alert_confirm): (i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE cmd_action IN ('REJECT', 'TERMINATE')),
            COUNT(*) FILTER (WHERE cmd_action IN ('ALERT', 'CONFIRM'))
        FROM tb_aud_commands
        WHERE created_at >= CURRENT_DATE
        "#,
    )
    .fetch_one(&state.pool)
    .await
    .unwrap_or((0, 0));

    // 用户 MFA 覆盖率与异常账号
    let (active_users, mfa_bound_users, locked_users, disabled_users): (i64, i64, i64, i64) =
        sqlx::query_as(
            r#"
            SELECT
                COUNT(*) FILTER (WHERE user_status = 'ACTIVE'),
                COUNT(*) FILTER (WHERE user_status = 'ACTIVE' AND totp_enabled = TRUE),
                COUNT(*) FILTER (WHERE user_status = 'LOCKED'),
                COUNT(*) FILTER (WHERE user_status = 'DISABLED')
            FROM tb_iam_users
            "#,
        )
        .fetch_one(&state.pool)
        .await
        .unwrap_or((0, 0, 0, 0));

    // IP 网关防线
    let (ip_deny_rules, ip_allow_rules, ip_rule_total_hits): (i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE is_enabled = TRUE AND rule_type = 'DENY' AND (expires_at IS NULL OR expires_at > NOW())),
            COUNT(*) FILTER (WHERE is_enabled = TRUE AND rule_type = 'ALLOW' AND (expires_at IS NULL OR expires_at > NOW())),
            COALESCE(SUM(hit_count), 0)::BIGINT
        FROM tb_sys_ip_rules
        "#,
    )
    .fetch_one(&state.pool)
    .await
    .unwrap_or((0, 0, 0));

    // 资产在线分布 & 凭据轮换健康
    let (total_assets, online_assets, offline_assets, unknown_assets): (i64, i64, i64, i64) =
        sqlx::query_as(
            r#"
            SELECT
                COUNT(*),
                COUNT(*) FILTER (WHERE health_status = 'ONLINE'),
                COUNT(*) FILTER (WHERE health_status = 'OFFLINE'),
                COUNT(*) FILTER (WHERE health_status NOT IN ('ONLINE', 'OFFLINE'))
            FROM tb_assets
            "#,
        )
        .fetch_one(&state.pool)
        .await
        .unwrap_or((0, 0, 0, 0));

    let (total_credentials,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tb_vault_credentials")
        .fetch_one(&state.pool)
        .await
        .unwrap_or((0,));

    // PostgreSQL 物理库容与核心审计表行数
    let database_size_bytes: i64 =
        sqlx::query_scalar("SELECT pg_database_size(current_database())")
            .fetch_one(&state.pool)
            .await
            .unwrap_or(0);

    let (sessions_count, commands_count, login_logs_count, file_transfers_count, text_chunks_count): (
        i64,
        i64,
        i64,
        i64,
        i64,
    ) = sqlx::query_as(
        r#"
        SELECT
            (SELECT COUNT(*) FROM tb_aud_sessions),
            (SELECT COUNT(*) FROM tb_aud_commands),
            (SELECT COUNT(*) FROM tb_aud_login_logs),
            (SELECT COUNT(*) FROM tb_aud_file_transfers),
            (SELECT COUNT(*) FROM tb_aud_recording_text_chunks)
        "#,
    )
    .fetch_one(&state.pool)
    .await
    .unwrap_or((0, 0, 0, 0, 0));

    // guacd 图形协议网关探活（支持 tcp://host:port 与 Unix Domain Socket）
    let guacd_sock = state.config.guacd_sock.clone();
    let guacd_start = Instant::now();
    let guacd_ok = if let Some(tcp_addr) = guacd_sock.strip_prefix("tcp://") {
        matches!(
            timeout(
                Duration::from_millis(GUACD_HEALTH_TIMEOUT_MS),
                TcpStream::connect(tcp_addr),
            )
            .await,
            Ok(Ok(_))
        )
    } else {
        #[cfg(unix)]
        {
            matches!(
                timeout(
                    Duration::from_millis(GUACD_HEALTH_TIMEOUT_MS),
                    tokio::net::UnixStream::connect(&guacd_sock),
                )
                .await,
                Ok(Ok(_))
            )
        }
        #[cfg(not(unix))]
        {
            false
        }
    };
    let guacd_latency = guacd_start.elapsed().as_millis() as u64;

    let sample = host_handle
        .await
        .map_err(|err| hopfort_types::AppError::Internal(format!("系统指标采集异常: {err}")))?;

    // 估算录像磁盘按近 7 日增速还能录制多少天
    let estimated_days_left = if sample.recordings_7d_bytes > 0 && sample.disk_avail > 0 {
        let daily_bytes = (sample.recordings_7d_bytes as f64) / 7.0;
        Some(((sample.disk_avail as f64) / daily_bytes).floor() as u64)
    } else {
        None
    };

    // 活跃会话协议分布与实时累计流量
    let active_list = state.live_sessions.list_active();
    let mut protocol_counts: HashMap<String, usize> = HashMap::new();
    let mut active_sessions_rx_bytes = 0u64;
    let mut active_sessions_tx_bytes = 0u64;
    for s in &active_list {
        *protocol_counts.entry(s.protocol.clone()).or_insert(0) += 1;
        active_sessions_rx_bytes = active_sessions_rx_bytes.saturating_add(s.bytes_rx);
        active_sessions_tx_bytes = active_sessions_tx_bytes.saturating_add(s.bytes_tx);
    }

    // 数据库连接池实时指标
    let total_conns = state.pool.size();
    let idle_conns = state.pool.num_idle();
    let active_conns = total_conns.saturating_sub(idle_conns as u32);

    // 定时任务快照
    let tasks = state.task_registry.list();
    let failed_tasks = tasks.iter().filter(|t| t.status == "FAILED").count();

    let mut health_checks = Vec::new();
    health_checks.push(match &db_ping {
        Ok(_) => HealthCheckItem {
            id: "postgres".to_owned(),
            name: "PostgreSQL 数据库".to_owned(),
            status: "OK".to_owned(),
            detail: format!("连接正常（连接池 {} / 空闲 {}）", total_conns, idle_conns),
            latency_ms: Some(db_latency),
        },
        Err(err) => HealthCheckItem {
            id: "postgres".to_owned(),
            name: "PostgreSQL 数据库".to_owned(),
            status: "ERROR".to_owned(),
            detail: format!("连接异常: {err}"),
            latency_ms: Some(db_latency),
        },
    });

    health_checks.push(if guacd_ok {
        HealthCheckItem {
            id: "guacd".to_owned(),
            name: "Guacamole 图形网关 (guacd)".to_owned(),
            status: "OK".to_owned(),
            detail: format!("{} 响应正常（RDP / VNC / Telnet 就绪）", guacd_sock),
            latency_ms: Some(guacd_latency),
        }
    } else {
        HealthCheckItem {
            id: "guacd".to_owned(),
            name: "Guacamole 图形网关 (guacd)".to_owned(),
            status: "ERROR".to_owned(),
            detail: format!("无法连接 {}（RDP / VNC 远程桌面暂不可用）", guacd_sock),
            latency_ms: None,
        }
    });

    health_checks.push(HealthCheckItem {
        id: "scheduler".to_owned(),
        name: "内置定时任务调度器".to_owned(),
        status: if failed_tasks == 0 {
            "OK".to_owned()
        } else {
            "WARN".to_owned()
        },
        detail: if failed_tasks == 0 {
            format!("已注册 {} 项后台任务，运行正常", tasks.len())
        } else {
            format!("已注册 {} 项后台任务，其中 {} 项上次执行异常", tasks.len(), failed_tasks)
        },
        latency_ms: None,
    });

    let (ssh_status, ssh_detail) = if !state.config.ssh_enabled {
        (
            "OK".to_owned(),
            "已由环境变量 HOPFORT_SSH_ENABLED=false 禁用".to_owned(),
        )
    } else if !state.ssh_gateway.is_enabled() {
        (
            "OK".to_owned(),
            "已在系统设置中关闭（端口未监听）".to_owned(),
        )
    } else if state.ssh_gateway.is_listening() {
        ("OK".to_owned(), format!("监听 {}", state.config.ssh_addr))
    } else if let Some(err) = state.ssh_gateway.last_error() {
        ("WARN".to_owned(), format!("绑定 {} 失败：{}", state.config.ssh_addr, err))
    } else {
        ("WARN".to_owned(), format!("正在启动监听 {}", state.config.ssh_addr))
    };

    health_checks.push(HealthCheckItem {
        id: "ssh_gateway".to_owned(),
        name: "原生 SSH / SFTP 网关".to_owned(),
        status: ssh_status,
        detail: ssh_detail,
        latency_ms: None,
    });

    // 告警汇总
    let mut alerts = Vec::new();
    if sample.disk_pct >= 85.0 {
        alerts.push(MonitorAlertItem {
            level: if sample.disk_pct >= 95.0 {
                "ERROR".to_owned()
            } else {
                "WARN".to_owned()
            },
            title: "录像磁盘空间紧张".to_owned(),
            message: format!(
                "挂载点 {} 已使用 {:.1}%，建议调低录像保留天数或扩容磁盘",
                sample.mount_point, sample.disk_pct
            ),
        });
    }
    if sample.memory.usage_percent >= 90.0 {
        alerts.push(MonitorAlertItem {
            level: "WARN".to_owned(),
            title: "宿主机内存占用偏高".to_owned(),
            message: format!("当前内存使用率 {:.1}%", sample.memory.usage_percent),
        });
    }
    for hc in &health_checks {
        if hc.status == "ERROR" {
            alerts.push(MonitorAlertItem {
                level: "ERROR".to_owned(),
                title: format!("{} 异常", hc.name),
                message: hc.detail.clone(),
            });
        } else if hc.status == "WARN" {
            alerts.push(MonitorAlertItem {
                level: "WARN".to_owned(),
                title: format!("{} 告警", hc.name),
                message: hc.detail.clone(),
            });
        }
    }

    let overall_status = if alerts.iter().any(|a| a.level == "ERROR") {
        "ERROR".to_owned()
    } else if !alerts.is_empty() {
        "WARN".to_owned()
    } else {
        "OK".to_owned()
    };

    let now = Utc::now();
    Ok(Json(SystemMonitorResponse {
        collected_at: now,
        overall_status,
        cpu: sample.cpu,
        memory: sample.memory,
        network: NetworkMetrics {
            rx_bytes_per_sec: sample.rx_bytes_per_sec,
            tx_bytes_per_sec: sample.tx_bytes_per_sec,
            active_sessions_rx_bytes,
            active_sessions_tx_bytes,
        },
        storage: StorageMetrics {
            recording_dir: rec_dir_str,
            mount_point: sample.mount_point,
            disk_total_bytes: sample.disk_total,
            disk_used_bytes: sample.disk_used,
            disk_available_bytes: sample.disk_avail,
            disk_usage_percent: sample.disk_pct,
            recordings_bytes: sample.recordings_bytes,
            recordings_file_count: sample.recordings_file_count,
            recordings_7d_bytes: sample.recordings_7d_bytes,
            estimated_days_left,
            recording_retention_days,
            audit_log_retention_days,
        },
        service: ServiceRuntimeMetrics {
            version: env!("CARGO_PKG_VERSION").to_owned(),
            started_at: state.started_at,
            uptime_secs: (now - state.started_at).num_seconds().max(0),
            process_memory_bytes: sample.process_memory_bytes,
            os_name: sample.os_name,
            hostname: sample.hostname,
        },
        access: AccessRuntimeMetrics {
            active_sessions: active_list.len(),
            protocol_counts,
            today_login_ok,
            today_login_fail,
        },
        security: SecurityPostureMetrics {
            active_users,
            mfa_bound_users,
            locked_users,
            disabled_users,
            today_cmd_blocked,
            today_cmd_alert_confirm,
            ip_deny_rules,
            ip_allow_rules,
            ip_rule_total_hits,
        },
        vault_assets: VaultAssetMetrics {
            total_assets,
            online_assets,
            offline_assets,
            unknown_assets,
            total_credentials,
        },
        db_pool: DbPoolMetrics {
            total_connections: total_conns,
            active_connections: active_conns,
            idle_connections: idle_conns,
            database_size_bytes,
            sessions_count,
            commands_count,
            login_logs_count,
            file_transfers_count,
            text_chunks_count,
        },
        health_checks,
        tasks,
        alerts,
    }))
}
