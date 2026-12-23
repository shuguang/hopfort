//! 按资产单实例共享的 Linux 实时资源监控中心（Singleflight Collector + Broadcast Fan-out）。
//!
//! - 同一台主机无论被打开多少个终端窗口（或被多名运维人员同时查看），服务端仅启动 **1 个** 后台采集协程与 **1 条** 轻量化 SSH 连接；
//! - 所有订阅者共享同一个 `tokio::sync::broadcast` 频道；
//! - 当最后一个订阅者关闭监控面板后，采集协程自动退出并释放连接，未开启时零开销。

use std::time::{Duration, Instant};

use chrono::Utc;
use dashmap::DashMap;
use gateway_ssh::{SshTargetConfig, connect_ssh_client, exec_ssh_command};
use hopfort_types::ASSET_MONITOR_INTERVAL_SECS;
use serde::Serialize;
use tokio::sync::broadcast;
use tracing::debug;
use uuid::Uuid;

const MONITOR_CHANNEL_CAPACITY: usize = 16;
const MONITOR_CMD_TIMEOUT_SECS: u64 = 5;
const METRICS_PROBE_CMD: &str = "head -n 1 /proc/stat; echo '===JGSPLIT==='; cat /proc/meminfo; echo '===JGSPLIT==='; cat /proc/loadavg; echo '===JGSPLIT==='; cat /proc/uptime; echo '===JGSPLIT==='; cat /proc/net/dev; echo '===JGSPLIT==='; df -Pk / | tail -n 1";

#[derive(Debug, Clone, Serialize)]
pub struct HostMetricsSnapshot {
    pub timestamp_ms: i64,
    pub rtt_ms: u64,
    pub cpu_usage_pct: f64,
    pub load_1: f64,
    pub load_5: f64,
    pub load_15: f64,
    pub mem_total_bytes: u64,
    pub mem_used_bytes: u64,
    pub mem_usage_pct: f64,
    pub disk_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_usage_pct: f64,
    pub net_rx_bytes_per_sec: u64,
    pub net_tx_bytes_per_sec: u64,
    pub uptime_secs: u64,
    pub subscribers: usize,
    pub error: Option<String>,
}

impl HostMetricsSnapshot {
    fn from_error(msg: String, subscribers: usize) -> Self {
        Self {
            timestamp_ms: Utc::now().timestamp_millis(),
            rtt_ms: 0,
            cpu_usage_pct: 0.0,
            load_1: 0.0,
            load_5: 0.0,
            load_15: 0.0,
            mem_total_bytes: 0,
            mem_used_bytes: 0,
            mem_usage_pct: 0.0,
            disk_total_bytes: 0,
            disk_used_bytes: 0,
            disk_usage_pct: 0.0,
            net_rx_bytes_per_sec: 0,
            net_tx_bytes_per_sec: 0,
            uptime_secs: 0,
            subscribers,
            error: Some(msg),
        }
    }
}

#[derive(Debug, Default)]
pub struct AssetMonitorHub {
    collectors: DashMap<Uuid, broadcast::Sender<HostMetricsSnapshot>>,
}

impl AssetMonitorHub {
    /// 订阅指定资产的实时资源指标；若该资产已有活跃采集器则直接复用，否则按需启动唯一采集协程。
    pub fn subscribe(
        self: &std::sync::Arc<Self>,
        asset_id: Uuid,
        target: SshTargetConfig,
    ) -> broadcast::Receiver<HostMetricsSnapshot> {
        if let Some(existing) = self.collectors.get(&asset_id)
            && existing.value().receiver_count() > 0
        {
            return existing.value().subscribe();
        }

        let (tx, rx) = broadcast::channel(MONITOR_CHANNEL_CAPACITY);
        self.collectors.insert(asset_id, tx.clone());
        let hub = std::sync::Arc::clone(self);

        tokio::spawn(async move {
            run_collector_loop(hub, asset_id, target, tx).await;
        });

        rx
    }
}

#[derive(Default)]
struct PrevSample {
    cpu_total: u64,
    cpu_idle: u64,
    net_rx: u64,
    net_tx: u64,
    at: Option<Instant>,
}

async fn run_collector_loop(
    hub: std::sync::Arc<AssetMonitorHub>,
    asset_id: Uuid,
    target: SshTargetConfig,
    tx: broadcast::Sender<HostMetricsSnapshot>,
) {
    debug!(%asset_id, host = %target.host, "starting shared linux resource monitor");
    let handle = match connect_ssh_client(&target).await {
        Ok(h) => h,
        Err(err) => {
            let _ = tx.send(HostMetricsSnapshot::from_error(
                format!("监控采集连接失败: {err}"),
                tx.receiver_count(),
            ));
            cleanup_collector(&hub, asset_id, &tx);
            return;
        }
    };

    let mut prev = PrevSample::default();
    let interval = Duration::from_secs(ASSET_MONITOR_INTERVAL_SECS);

    loop {
        if tx.receiver_count() == 0 {
            break;
        }
        let started = Instant::now();
        match exec_ssh_command(&handle, METRICS_PROBE_CMD, MONITOR_CMD_TIMEOUT_SECS).await {
            Ok(raw) => {
                let rtt_ms = started.elapsed().as_millis() as u64;
                let snap = parse_metrics(&raw, rtt_ms, tx.receiver_count(), &mut prev);
                let _ = tx.send(snap);
            }
            Err(err) => {
                let _ = tx.send(HostMetricsSnapshot::from_error(
                    format!("采集异常: {err}"),
                    tx.receiver_count(),
                ));
                break;
            }
        }

        // 分段等待以便在所有订阅者退出后快速回收
        for _ in 0..(ASSET_MONITOR_INTERVAL_SECS * 2) {
            if tx.receiver_count() == 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        if interval.is_zero() {
            break;
        }
    }

    cleanup_collector(&hub, asset_id, &tx);
    debug!(%asset_id, "stopped shared linux resource monitor (0 subscribers)");
}

fn cleanup_collector(
    hub: &AssetMonitorHub,
    asset_id: Uuid,
    tx: &broadcast::Sender<HostMetricsSnapshot>,
) {
    hub.collectors
        .remove_if(&asset_id, |_, current| current.same_channel(tx));
}

fn parse_metrics(
    raw: &str,
    rtt_ms: u64,
    subscribers: usize,
    prev: &mut PrevSample,
) -> HostMetricsSnapshot {
    let parts: Vec<&str> = raw.split("===JGSPLIT===").collect();
    let now = Instant::now();

    // 1. CPU (/proc/stat)
    let mut cpu_usage_pct = 0.0;
    if let Some(stat_part) = parts.first()
        && let Some(line) = stat_part.lines().find(|l| l.starts_with("cpu "))
    {
        let nums: Vec<u64> = line
            .split_whitespace()
            .skip(1)
            .filter_map(|s| s.parse::<u64>().ok())
            .collect();
        if nums.len() >= 4 {
            let idle = nums[3] + nums.get(4).copied().unwrap_or(0);
            let total: u64 = nums.iter().sum();
            if prev.cpu_total > 0 && total > prev.cpu_total {
                let dt = (total - prev.cpu_total) as f64;
                let di = idle.saturating_sub(prev.cpu_idle) as f64;
                cpu_usage_pct = (((dt - di) / dt) * 100.0).clamp(0.0, 100.0);
            }
            prev.cpu_total = total;
            prev.cpu_idle = idle;
        }
    }

    // 2. Memory (/proc/meminfo)
    let mut mem_total_kb = 0u64;
    let mut mem_avail_kb = 0u64;
    let mut mem_free_kb = 0u64;
    let mut buffers_kb = 0u64;
    let mut cached_kb = 0u64;
    if let Some(mem_part) = parts.get(1) {
        for line in mem_part.lines() {
            let mut it = line.split_whitespace();
            let key = it.next().unwrap_or("");
            let val = it.next().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
            match key {
                "MemTotal:" => mem_total_kb = val,
                "MemAvailable:" => mem_avail_kb = val,
                "MemFree:" => mem_free_kb = val,
                "Buffers:" => buffers_kb = val,
                "Cached:" => cached_kb = val,
                _ => {}
            }
        }
    }
    let eff_avail_kb = if mem_avail_kb > 0 {
        mem_avail_kb
    } else {
        mem_free_kb + buffers_kb + cached_kb
    };
    let mem_used_kb = mem_total_kb.saturating_sub(eff_avail_kb);
    let mem_total_bytes = mem_total_kb * 1024;
    let mem_used_bytes = mem_used_kb * 1024;
    let mem_usage_pct = if mem_total_kb > 0 {
        ((mem_used_kb as f64 / mem_total_kb as f64) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };

    // 3. Loadavg (/proc/loadavg)
    let (mut load_1, mut load_5, mut load_15) = (0.0, 0.0, 0.0);
    if let Some(load_part) = parts.get(2) {
        let vals: Vec<f64> = load_part
            .split_whitespace()
            .take(3)
            .filter_map(|s| s.parse::<f64>().ok())
            .collect();
        if vals.len() == 3 {
            load_1 = vals[0];
            load_5 = vals[1];
            load_15 = vals[2];
        }
    }

    // 4. Uptime (/proc/uptime)
    let uptime_secs = parts
        .get(3)
        .and_then(|s| s.split_whitespace().next())
        .and_then(|v| v.parse::<f64>().ok())
        .map(|v| v as u64)
        .unwrap_or(0);

    // 5. Network (/proc/net/dev，排除 lo)
    let mut rx_total = 0u64;
    let mut tx_total = 0u64;
    if let Some(net_part) = parts.get(4) {
        for line in net_part.lines() {
            let Some((iface, rest)) = line.split_once(':') else {
                continue;
            };
            let iface = iface.trim();
            if iface.is_empty() || iface == "lo" {
                continue;
            }
            let cols: Vec<u64> = rest
                .split_whitespace()
                .filter_map(|s| s.parse::<u64>().ok())
                .collect();
            if cols.len() >= 9 {
                rx_total = rx_total.saturating_add(cols[0]);
                tx_total = tx_total.saturating_add(cols[8]);
            }
        }
    }
    let (mut net_rx_bps, mut net_tx_bps) = (0u64, 0u64);
    if let Some(prev_at) = prev.at {
        let dt = now.duration_since(prev_at).as_secs_f64();
        if dt > 0.1 {
            net_rx_bps = (rx_total.saturating_sub(prev.net_rx) as f64 / dt) as u64;
            net_tx_bps = (tx_total.saturating_sub(prev.net_tx) as f64 / dt) as u64;
        }
    }
    prev.net_rx = rx_total;
    prev.net_tx = tx_total;
    prev.at = Some(now);

    // 6. Root Disk (df -Pk /)
    let (mut disk_total_bytes, mut disk_used_bytes, mut disk_usage_pct) = (0u64, 0u64, 0.0);
    if let Some(df_part) = parts.get(5) {
        let cols: Vec<&str> = df_part.split_whitespace().collect();
        if cols.len() >= 4 {
            let total_kb = cols[1].parse::<u64>().unwrap_or(0);
            let used_kb = cols[2].parse::<u64>().unwrap_or(0);
            disk_total_bytes = total_kb * 1024;
            disk_used_bytes = used_kb * 1024;
            if total_kb > 0 {
                disk_usage_pct = ((used_kb as f64 / total_kb as f64) * 100.0).clamp(0.0, 100.0);
            }
        }
    }

    HostMetricsSnapshot {
        timestamp_ms: Utc::now().timestamp_millis(),
        rtt_ms,
        cpu_usage_pct: (cpu_usage_pct * 10.0).round() / 10.0,
        load_1,
        load_5,
        load_15,
        mem_total_bytes,
        mem_used_bytes,
        mem_usage_pct: (mem_usage_pct * 10.0).round() / 10.0,
        disk_total_bytes,
        disk_used_bytes,
        disk_usage_pct: (disk_usage_pct * 10.0).round() / 10.0,
        net_rx_bytes_per_sec: net_rx_bps,
        net_tx_bytes_per_sec: net_tx_bps,
        uptime_secs,
        subscribers,
        error: None,
    }
}

