//! 进程内定时任务注册表与后台调度器（零数据库表，实时反映 Tokio 进程内运行的全部定时任务）。

use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use hopfort_types::{
    ASSET_PROBE_CONCURRENCY, ASSET_PROBE_TCP_TIMEOUT_SECS, AUDIT_CLEANUP_INTERVAL_SECS, AppError,
    AssetEndpoint, DEFAULT_ASSET_PROBE_INTERVAL_MINS, DEFAULT_AUDIT_LOG_RETENTION_DAYS,
    DEFAULT_RDP_PORT, DEFAULT_RECORDING_RETENTION_DAYS, DEFAULT_SSH_PORT,
    IP_RULE_CLEANUP_INTERVAL_SECS, RECORDING_CLEANUP_INTERVAL_SECS,
    SETTING_SITE_CONFIG, SETTING_STORAGE_CONFIG,
};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::net::TcpStream;
use tokio::sync::{Notify, Semaphore};
use tokio::time::timeout;
use tracing::{info, warn};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_system_change_log;
use crate::state::AppState;

pub const TASK_ID_RECORDING_CLEANUP: &str = "recording_retention_cleanup";
pub const TASK_ID_AUDIT_CLEANUP: &str = "audit_log_retention_cleanup";
pub const TASK_ID_EXPIRED_IP_CLEANUP: &str = "expired_ip_rule_cleanup";
pub const TASK_ID_ASSET_HEALTH_PROBE: &str = "asset_health_probe";
pub const TASK_ID_AUTO_BACKUP: &str = "auto_backup";

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ScheduledTaskSnapshot {
    pub id: String,
    pub name: String,
    pub description: String,
    /// 任务归属分组：RETENTION / VAULT / SECURITY
    pub category: String,
    pub interval_secs: u64,
    /// 运行状态：IDLE / RUNNING / OK / FAILED
    pub status: String,
    pub last_run_at: Option<DateTime<Utc>>,
    pub last_duration_ms: Option<u64>,
    pub last_summary: Option<String>,
    pub last_error: Option<String>,
    pub next_run_at: Option<DateTime<Utc>>,
    pub run_count: u64,
}

#[derive(Debug, Clone)]
struct TaskMeta {
    id: String,
    name: String,
    description: String,
    category: String,
    interval_secs: u64,
}

#[derive(Debug, Clone)]
struct TaskRuntimeState {
    status: &'static str,
    interval_secs: u64,
    last_run_at: Option<DateTime<Utc>>,
    last_duration_ms: Option<u64>,
    last_summary: Option<String>,
    last_error: Option<String>,
    next_run_at: Option<DateTime<Utc>>,
    run_count: u64,
}

impl Default for TaskRuntimeState {
    fn default() -> Self {
        Self {
            status: "IDLE",
            interval_secs: 0,
            last_run_at: None,
            last_duration_ms: None,
            last_summary: None,
            last_error: None,
            next_run_at: None,
            run_count: 0,
        }
    }
}

struct TaskEntry {
    meta: TaskMeta,
    state: RwLock<TaskRuntimeState>,
    trigger: Arc<Notify>,
    config_changed: Arc<Notify>,
}

#[derive(Clone)]
struct TaskHandle {
    entry: Arc<TaskEntry>,
}

impl TaskHandle {
    fn mark_running(&self) {
        if let Ok(mut guard) = self.entry.state.write() {
            guard.status = "RUNNING";
        }
    }

    fn mark_ok(&self, summary: String, duration_ms: u64, next_run_at: DateTime<Utc>) {
        if let Ok(mut guard) = self.entry.state.write() {
            guard.status = "OK";
            guard.last_run_at = Some(Utc::now());
            guard.last_duration_ms = Some(duration_ms);
            guard.last_summary = Some(summary);
            guard.last_error = None;
            guard.next_run_at = Some(next_run_at);
            guard.run_count = guard.run_count.saturating_add(1);
        }
    }

    fn mark_failed(&self, err_msg: String, duration_ms: u64, next_run_at: DateTime<Utc>) {
        if let Ok(mut guard) = self.entry.state.write() {
            guard.status = "FAILED";
            guard.last_run_at = Some(Utc::now());
            guard.last_duration_ms = Some(duration_ms);
            guard.last_error = Some(err_msg);
            guard.next_run_at = Some(next_run_at);
            guard.run_count = guard.run_count.saturating_add(1);
        }
    }

    fn set_next_run(&self, next_run_at: Option<DateTime<Utc>>) {
        if let Ok(mut guard) = self.entry.state.write() {
            guard.next_run_at = next_run_at;
        }
    }

    fn set_interval_secs(&self, interval_secs: u64) {
        if let Ok(mut guard) = self.entry.state.write() {
            guard.interval_secs = interval_secs;
        }
    }

    fn mark_ok_opt(&self, summary: String, duration_ms: u64, next_run_at: Option<DateTime<Utc>>) {
        if let Ok(mut guard) = self.entry.state.write() {
            guard.status = "OK";
            guard.last_run_at = Some(Utc::now());
            guard.last_duration_ms = Some(duration_ms);
            guard.last_summary = Some(summary);
            guard.last_error = None;
            guard.next_run_at = next_run_at;
            guard.run_count = guard.run_count.saturating_add(1);
        }
    }

    fn trigger_notifier(&self) -> Arc<Notify> {
        Arc::clone(&self.entry.trigger)
    }

    fn config_notifier(&self) -> Arc<Notify> {
        Arc::clone(&self.entry.config_changed)
    }
}

#[derive(Default)]
pub struct TaskRegistry {
    entries: RwLock<Vec<Arc<TaskEntry>>>,
}

impl TaskRegistry {
    fn register(&self, meta: TaskMeta) -> TaskHandle {
        let initial_interval = meta.interval_secs;
        let entry = Arc::new(TaskEntry {
            meta,
            state: RwLock::new(TaskRuntimeState {
                interval_secs: initial_interval,
                ..TaskRuntimeState::default()
            }),
            trigger: Arc::new(Notify::new()),
            config_changed: Arc::new(Notify::new()),
        });
        if let Ok(mut list) = self.entries.write() {
            list.push(Arc::clone(&entry));
        }
        TaskHandle { entry }
    }

    /// 列出当前进程内已注册的全部定时任务快照。
    pub fn list(&self) -> Vec<ScheduledTaskSnapshot> {
        let entries = match self.entries.read() {
            Ok(guard) => guard.clone(),
            Err(_) => return Vec::new(),
        };
        entries
            .into_iter()
            .map(|entry| {
                let st = entry
                    .state
                    .read()
                    .map(|g| g.clone())
                    .unwrap_or_default();
                ScheduledTaskSnapshot {
                    id: entry.meta.id.clone(),
                    name: entry.meta.name.clone(),
                    description: entry.meta.description.clone(),
                    category: entry.meta.category.clone(),
                    interval_secs: st.interval_secs,
                    status: st.status.to_owned(),
                    last_run_at: st.last_run_at,
                    last_duration_ms: st.last_duration_ms,
                    last_summary: st.last_summary,
                    last_error: st.last_error,
                    next_run_at: st.next_run_at,
                    run_count: st.run_count,
                }
            })
            .collect()
    }

    /// 通知动态周期任务重新加载配置并重算下次调度时间（不会在关闭状态下强制运行）。
    pub fn notify_config_changed(&self, task_id: &str) {
        if let Ok(guard) = self.entries.read()
            && let Some(entry) = guard.iter().find(|e| e.meta.id == task_id)
        {
            entry.config_changed.notify_one();
        }
    }

    /// 手动立即唤醒指定定时任务执行一次。
    pub fn trigger(&self, task_id: &str) -> Result<(), AppError> {
        let entry = {
            let guard = self
                .entries
                .read()
                .map_err(|_| AppError::Internal("task registry lock poisoned".to_owned()))?;
            guard.iter().find(|e| e.meta.id == task_id).cloned()
        }
        .ok_or_else(|| AppError::NotFound(format!("未找到定时任务: {task_id}")))?;

        if let Ok(st) = entry.state.read()
            && st.status == "RUNNING"
        {
            return Err(AppError::Conflict("该任务正在执行中，请稍候".to_owned()));
        }

        entry.trigger.notify_one();
        Ok(())
    }
}

struct TaskRunOutput {
    summary: String,
    /// 仅在产生实际清理动作时填充，自动写入 `tb_aud_change_logs` 供审计追溯；空跑为 `None` 避免刷屏。
    audit_detail: Option<Value>,
}

/// 统一周期循环执行器：支持按周期自动触发 + 管理员手动立即唤醒（`Notify`）。
fn spawn_periodic_task<F, Fut>(pool: PgPool, handle: TaskHandle, interval_secs: u64, mut job: F)
where
    F: FnMut() -> Fut + Send + 'static,
    Fut: Future<Output = Result<TaskRunOutput, String>> + Send,
{
    let task_id = handle.entry.meta.id.clone();
    let task_name = handle.entry.meta.name.clone();
    let period = Duration::from_secs(interval_secs.max(1));
    let notify = handle.trigger_notifier();

    tokio::spawn(async move {
        let mut interval = tokio::time::interval(period);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        handle.set_next_run(Some(Utc::now()));

        loop {
            tokio::select! {
                _ = interval.tick() => {}
                _ = notify.notified() => {
                    interval.reset();
                }
            }

            handle.mark_running();
            let started = Instant::now();
            let result = job().await;
            let elapsed_ms = started.elapsed().as_millis() as u64;
            let next_at = Utc::now() + ChronoDuration::seconds(interval_secs as i64);

            match result {
                Ok(out) => {
                    info!(task_id = %task_id, elapsed_ms, summary = %out.summary, "scheduled task finished");
                    if let Some(detail) = out.audit_detail {
                        record_system_change_log(
                            &pool,
                            "system-scheduler",
                            "SCHEDULED_TASK_CLEANUP",
                            "SCHEDULED_TASK",
                            Some(task_id.clone()),
                            Some(json!({
                                "task_name": task_name,
                                "summary": out.summary,
                                "elapsed_ms": elapsed_ms,
                                "detail": detail,
                            })),
                        )
                        .await;
                    }
                    handle.mark_ok(out.summary, elapsed_ms, next_at);
                }
                Err(err) => {
                    warn!(task_id = %task_id, elapsed_ms, error = %err, "scheduled task failed");
                    record_system_change_log(
                        &pool,
                        "system-scheduler",
                        "SCHEDULED_TASK_FAILED",
                        "SCHEDULED_TASK",
                        Some(task_id.clone()),
                        Some(json!({
                            "task_name": task_name,
                            "error": err,
                            "elapsed_ms": elapsed_ms,
                        })),
                    )
                    .await;
                    handle.mark_failed(err, elapsed_ms, next_at);
                }
            }
        }
    });
}

/// 启动并注册进程内全部后台定时任务。
pub fn spawn_all_background_tasks(state: AppState) {
    // 1. 本地录像文件过期自动清理
    {
        let handle = state.task_registry.register(TaskMeta {
            id: TASK_ID_RECORDING_CLEANUP.to_owned(),
            name: "录像文件自动清理".to_owned(),
            description: "按系统设置的录像保留天数扫描并清理超期本地 SSH / RDP 录像文件".to_owned(),
            category: "RETENTION".to_owned(),
            interval_secs: RECORDING_CLEANUP_INTERVAL_SECS,
        });
        let pool = state.pool.clone();
        let rec_dir = PathBuf::from(&state.config.recording_dir);
        spawn_periodic_task(
            state.pool.clone(),
            handle,
            RECORDING_CLEANUP_INTERVAL_SECS,
            move || {
                let pool = pool.clone();
                let rec_dir = rec_dir.clone();
                async move { run_recording_cleanup(&pool, rec_dir).await }
            },
        );
    }

    // 2. 审计与操作日志过期自动清理
    {
        let handle = state.task_registry.register(TaskMeta {
            id: TASK_ID_AUDIT_CLEANUP.to_owned(),
            name: "审计与操作日志清理".to_owned(),
            description: "按日志保留天数事务清理超期的登录日志、变更日志、历史会话、命令审计与文件传输日志".to_owned(),
            category: "RETENTION".to_owned(),
            interval_secs: AUDIT_CLEANUP_INTERVAL_SECS,
        });
        let pool = state.pool.clone();
        spawn_periodic_task(
            state.pool.clone(),
            handle,
            AUDIT_CLEANUP_INTERVAL_SECS,
            move || {
                let pool = pool.clone();
                async move { run_audit_log_cleanup(&pool).await }
            },
        );
    }


    // 4. 过期临时 IP 黑白名单规则清理
    {
        let handle = state.task_registry.register(TaskMeta {
            id: TASK_ID_EXPIRED_IP_CLEANUP.to_owned(),
            name: "过期临时 IP 规则清理".to_owned(),
            description: "定时清理已超过有效期的临时 IP 封禁与放行规则，保持网关规则集精简".to_owned(),
            category: "SECURITY".to_owned(),
            interval_secs: IP_RULE_CLEANUP_INTERVAL_SECS,
        });
        let pool = state.pool.clone();
        spawn_periodic_task(
            state.pool.clone(),
            handle,
            IP_RULE_CLEANUP_INTERVAL_SECS,
            move || {
                let pool = pool.clone();
                async move { run_expired_ip_rule_cleanup(&pool).await }
            },
        );
    }

    // 5. 资产连通性自动巡检（周期可在基础与安全设置动态调整，0 表示仅手动触发）
    {
        let handle = state.task_registry.register(TaskMeta {
            id: TASK_ID_ASSET_HEALTH_PROBE.to_owned(),
            name: "资产连通性自动巡检".to_owned(),
            description: "按配置的巡检周期并发探测所有已启用主机的 TCP 端口连通性，自动刷新在线/离线状态".to_owned(),
            category: "ASSET".to_owned(),
            interval_secs: u64::from(DEFAULT_ASSET_PROBE_INTERVAL_MINS) * 60,
        });
        spawn_asset_health_probe_task(state.clone(), handle);
    }

    // 6. 系统定时自动备份（开关、周期与保留份数可在「系统设置 → 备份与恢复」动态调整）
    {
        let handle = state.task_registry.register(TaskMeta {
            id: TASK_ID_AUTO_BACKUP.to_owned(),
            name: "系统数据定时自动备份".to_owned(),
            description: "按配置的备份周期生成加密逻辑快照，并自动按保留份数清理最旧的自动备份归档".to_owned(),
            category: "RETENTION".to_owned(),
            interval_secs: 0,
        });
        spawn_auto_backup_task(state.clone(), handle);
    }
}

fn spawn_auto_backup_task(state: AppState, handle: TaskHandle) {
    let trigger = handle.trigger_notifier();
    let config_changed = handle.config_notifier();

    tokio::spawn(async move {
        loop {
            let cfg = crate::backup::load_backup_config(&state.pool).await;
            let interval_secs = if cfg.enabled {
                u64::from(cfg.interval_hours.max(1)) * 3600
            } else {
                0
            };
            handle.set_interval_secs(interval_secs);

            let should_run = if interval_secs == 0 {
                handle.set_next_run(None);
                tokio::select! {
                    _ = trigger.notified() => true,
                    _ = config_changed.notified() => false,
                }
            } else {
                let next_at = Utc::now() + ChronoDuration::seconds(interval_secs as i64);
                handle.set_next_run(Some(next_at));
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(interval_secs)) => true,
                    _ = trigger.notified() => true,
                    _ = config_changed.notified() => false,
                }
            };

            if !should_run {
                continue;
            }

            let run_cfg = crate::backup::load_backup_config(&state.pool).await;
            handle.mark_running();
            let started = Instant::now();
            let res = crate::backup::create_backup(
                &state.pool,
                &state.cipher,
                "auto",
                run_cfg.include_audit_logs,
            )
            .await;
            let elapsed_ms = started.elapsed().as_millis() as u64;
            let next_interval = if run_cfg.enabled {
                u64::from(run_cfg.interval_hours.max(1)) * 3600
            } else {
                0
            };
            let next_at = if next_interval > 0 {
                Utc::now() + ChronoDuration::seconds(next_interval as i64)
            } else {
                Utc::now()
            };

            match res {
                Ok(info) => {
                    let pruned = crate::backup::prune_auto_backups(run_cfg.retention_count).await;
                    let summary = format!(
                        "生成备份 {}（{} 张表 / {} 行），清理过期自动备份 {} 份",
                        info.filename, info.table_count, info.total_rows, pruned
                    );
                    info!(task_id = TASK_ID_AUTO_BACKUP, elapsed_ms, summary = %summary, "auto backup finished");
                    record_system_change_log(
                        &state.pool,
                        "system-scheduler",
                        "BACKUP_CREATE",
                        "BACKUP",
                        Some(info.filename),
                        Some(json!({
                            "summary": summary,
                            "elapsed_ms": elapsed_ms,
                            "pruned": pruned,
                        })),
                    )
                    .await;
                    handle.mark_ok(summary, elapsed_ms, next_at);
                    if next_interval == 0 {
                        handle.set_next_run(None);
                    }
                }
                Err(err) => {
                    let msg = err.0.to_string();
                    warn!(task_id = TASK_ID_AUTO_BACKUP, elapsed_ms, error = %msg, "auto backup failed");
                    crate::notify::dispatch_notification(
                        state.clone(),
                        hopfort_types::NOTIFY_TPL_BACKUP_FAILED,
                        std::collections::HashMap::from([("error_message".to_owned(), msg.clone())]),
                    );
                    handle.mark_failed(msg, elapsed_ms, next_at);
                    if next_interval == 0 {
                        handle.set_next_run(None);
                    }
                }
            }
        }
    });
}

async fn load_asset_probe_interval_secs(pool: &PgPool) -> u64 {
    let mins = sqlx::query_as::<_, (Value,)>(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_SITE_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
    .and_then(|(v,)| v.get("asset_probe_interval_mins").and_then(Value::as_u64))
    .map(|m| m as u32)
    .unwrap_or(DEFAULT_ASSET_PROBE_INTERVAL_MINS);
    u64::from(mins) * 60
}

fn spawn_asset_health_probe_task(state: AppState, handle: TaskHandle) {
    let pool = state.pool.clone();
    let trigger = handle.trigger_notifier();
    let config_changed = handle.config_notifier();

    tokio::spawn(async move {
        // 启动后延迟 5 秒执行首次探测（若已启用自动巡检），避免拖慢启动日志
        let mut first_boot = true;

        loop {
            let interval_secs = load_asset_probe_interval_secs(&pool).await;
            handle.set_interval_secs(interval_secs);

            let should_run = if interval_secs == 0 {
                handle.set_next_run(None);
                first_boot = false;
                tokio::select! {
                    _ = trigger.notified() => true,
                    _ = config_changed.notified() => false,
                }
            } else {
                let wait_secs = if first_boot {
                    first_boot = false;
                    5
                } else {
                    interval_secs
                };
                let next_at = Utc::now() + ChronoDuration::seconds(wait_secs as i64);
                handle.set_next_run(Some(next_at));
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(wait_secs)) => true,
                    _ = trigger.notified() => true,
                    _ = config_changed.notified() => false,
                }
            };

            if !should_run {
                continue;
            }

            handle.mark_running();
            let started = Instant::now();
            let result = run_asset_health_probe(&state).await;
            let elapsed_ms = started.elapsed().as_millis() as u64;
            let refreshed_interval = load_asset_probe_interval_secs(&pool).await;
            handle.set_interval_secs(refreshed_interval);
            let next_at = if refreshed_interval > 0 {
                Some(Utc::now() + ChronoDuration::seconds(refreshed_interval as i64))
            } else {
                None
            };

            match result {
                Ok(summary) => {
                    info!(
                        task_id = TASK_ID_ASSET_HEALTH_PROBE,
                        elapsed_ms,
                        summary = %summary,
                        "scheduled task finished"
                    );
                    handle.mark_ok_opt(summary, elapsed_ms, next_at);
                }
                Err(err) => {
                    warn!(
                        task_id = TASK_ID_ASSET_HEALTH_PROBE,
                        elapsed_ms,
                        error = %err,
                        "scheduled task failed"
                    );
                    handle.mark_failed(
                        err,
                        elapsed_ms,
                        next_at.unwrap_or_else(Utc::now),
                    );
                }
            }
        }
    });
}

async fn run_asset_health_probe(state: &AppState) -> Result<String, String> {
    let pool = &state.pool;
    type AssetProbeRow = (Uuid, String, String, String, Value, String);
    let rows: Vec<AssetProbeRow> = sqlx::query_as(
        "SELECT id, asset_name, os_type, address, endpoints, health_status FROM tb_assets WHERE is_enabled = TRUE",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("读取待巡检资产失败: {e}"))?;

    let total = rows.len();
    if total == 0 {
        return Ok("当前无已启用的主机资产，跳过巡检".to_owned());
    }

    let semaphore = Arc::new(Semaphore::new(ASSET_PROBE_CONCURRENCY));
    let mut join_set = tokio::task::JoinSet::new();

    for (id, asset_name, os_type, address, endpoints_json, prev_status) in rows {
        let sem = Arc::clone(&semaphore);
        let pool_cloned = pool.clone();
        join_set.spawn(async move {
            let _permit = sem.acquire_owned().await.ok()?;
            let endpoints: Vec<AssetEndpoint> =
                serde_json::from_value(endpoints_json).unwrap_or_default();
            let port = endpoints
                .first()
                .map(|e| e.port)
                .unwrap_or(if os_type == "WINDOWS" {
                    DEFAULT_RDP_PORT
                } else {
                    DEFAULT_SSH_PORT
                });
            let addr = format!("{address}:{port}");
            let is_online = matches!(
                timeout(
                    Duration::from_secs(ASSET_PROBE_TCP_TIMEOUT_SECS),
                    TcpStream::connect(&addr),
                )
                .await,
                Ok(Ok(_))
            );
            let status = if is_online { "ONLINE" } else { "OFFLINE" };
            let updated_ok = sqlx::query(
                "UPDATE tb_assets SET health_status = $1, last_checked_at = NOW() WHERE id = $2",
            )
            .bind(status)
            .bind(id)
            .execute(&pool_cloned)
            .await
            .is_ok();
            let newly_offline = if updated_ok && !is_online && prev_status == "ONLINE" {
                Some(format!("{asset_name} ({address})"))
            } else {
                None
            };
            Some((is_online, newly_offline))
        });
    }

    let mut online = 0usize;
    let mut offline = 0usize;
    let mut newly_offline_list: Vec<String> = Vec::new();
    while let Some(res) = join_set.join_next().await {
        if let Ok(Some((is_online, newly_offline))) = res {
            if is_online {
                online += 1;
            } else {
                offline += 1;
                if let Some(label) = newly_offline {
                    newly_offline_list.push(label);
                }
            }
        }
    }

    if !newly_offline_list.is_empty() {
        newly_offline_list.sort();
        let count = newly_offline_list.len();
        let preview = if count > 20 {
            format!("{} 等共 {count} 台", newly_offline_list[..20].join("、"))
        } else {
            newly_offline_list.join("、")
        };
        crate::notify::dispatch_notification(
            state.clone(),
            hopfort_types::NOTIFY_TPL_ASSET_OFFLINE,
            std::collections::HashMap::from([
                ("offline_count".to_owned(), count.to_string()),
                ("offline_assets".to_owned(), preview),
            ]),
        );
    }

    Ok(format!(
        "共巡检 {total} 台已启用资产：在线 {online} 台，离线 {offline} 台"
    ))
}

async fn load_storage_u32(
    pool: &PgPool,
    field: &str,
    default_val: u32,
) -> Result<u32, String> {
    let row = sqlx::query_as::<_, (Value,)>(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_STORAGE_CONFIG)
    .fetch_optional(pool)
    .await
    .map_err(|err| format!("读取存储保留配置失败，已中止清理以防误删: {err}"))?;

    Ok(row
        .and_then(|(v,)| v.get(field).and_then(Value::as_u64))
        .map(|d| d as u32)
        .unwrap_or(default_val))
}

async fn run_recording_cleanup(pool: &PgPool, rec_dir: PathBuf) -> Result<TaskRunOutput, String> {
    let retention_days =
        load_storage_u32(pool, "retention_days", DEFAULT_RECORDING_RETENTION_DAYS).await?;
    if retention_days == 0 {
        return Ok(TaskRunOutput {
            summary: "已关闭自动清理（录像保留天数 = 0，永久保留）".to_owned(),
            audit_detail: None,
        });
    }
    let removed = tokio::task::spawn_blocking(move || {
        storage_record::cleanup_expired_recordings(&rec_dir, retention_days)
    })
    .await
    .map_err(|err| format!("清理线程异常: {err}"))?
    .map_err(|err| format!("录像目录清理失败: {err}"))?;

    Ok(TaskRunOutput {
        summary: format!(
            "保留策略 {} 天，本次清理 {} 个超期录像文件",
            retention_days, removed
        ),
        audit_detail: (removed > 0).then(|| {
            json!({
                "retention_days": retention_days,
                "removed_files": removed,
            })
        }),
    })
}

async fn run_audit_log_cleanup(pool: &PgPool) -> Result<TaskRunOutput, String> {
    let retention_days = load_storage_u32(
        pool,
        "audit_log_retention_days",
        DEFAULT_AUDIT_LOG_RETENTION_DAYS,
    )
    .await?;
    let recording_retention_days =
        load_storage_u32(pool, "retention_days", DEFAULT_RECORDING_RETENTION_DAYS).await?;
    if retention_days == 0 {
        return Ok(TaskRunOutput {
            summary: "已关闭自动清理（审计日志保留天数 = 0，永久保留）".to_owned(),
            audit_detail: None,
        });
    }

    let cutoff = Utc::now() - ChronoDuration::days(i64::from(retention_days));
    let mut tx = pool
        .begin()
        .await
        .map_err(|err| format!("开启清理事务失败: {err}"))?;

    let login_deleted = sqlx::query("DELETE FROM tb_aud_login_logs WHERE created_at < $1")
        .bind(cutoff)
        .execute(&mut *tx)
        .await
        .map_err(|err| format!("清理登录日志失败: {err}"))?
        .rows_affected();

    let change_deleted = sqlx::query("DELETE FROM tb_aud_change_logs WHERE created_at < $1")
        .bind(cutoff)
        .execute(&mut *tx)
        .await
        .map_err(|err| format!("清理变更日志失败: {err}"))?
        .rows_affected();

    // 顺带清理 30 天前已过期的登录设备会话，防止 tb_iam_login_sessions 无限增长
    let _ = sqlx::query(
        "DELETE FROM tb_iam_login_sessions WHERE expires_at < NOW() - INTERVAL '30 days'",
    )
    .execute(&mut *tx)
    .await;

    // 仅清理已结束且超出审计与录像双重保留期的历史会话（保护仍在录像保留期内的回放索引）
    let rec_cutoff = if recording_retention_days > 0 {
        Some(Utc::now() - ChronoDuration::days(i64::from(recording_retention_days)))
    } else {
        None
    };
    let expired_session_ids: Vec<(Uuid,)> = sqlx::query_as(
        r#"
        SELECT id FROM tb_aud_sessions
        WHERE ended_at IS NOT NULL
          AND ended_at < $1
          AND (
              recording_path IS NULL
              OR ($2::timestamptz IS NOT NULL AND ended_at < $2)
          )
        "#,
    )
    .bind(cutoff)
    .bind(rec_cutoff)
    .fetch_all(&mut *tx)
    .await
    .map_err(|err| format!("查询超期会话失败: {err}"))?;

    let session_ids: Vec<Uuid> = expired_session_ids.into_iter().map(|(id,)| id).collect();
    let sessions_deleted = if !session_ids.is_empty() {
        sqlx::query("DELETE FROM tb_aud_commands WHERE session_id = ANY($1)")
            .bind(&session_ids)
            .execute(&mut *tx)
            .await
            .map_err(|err| format!("清理超期命令审计失败: {err}"))?;
        sqlx::query("DELETE FROM tb_aud_file_transfers WHERE session_id = ANY($1)")
            .bind(&session_ids)
            .execute(&mut *tx)
            .await
            .map_err(|err| format!("清理超期文件传输审计失败: {err}"))?;
        sqlx::query("DELETE FROM tb_aud_recording_text_chunks WHERE session_id = ANY($1)")
            .bind(&session_ids)
            .execute(&mut *tx)
            .await
            .map_err(|err| format!("清理超期录像检索分片失败: {err}"))?;
        sqlx::query("DELETE FROM tb_aud_sessions WHERE id = ANY($1)")
            .bind(&session_ids)
            .execute(&mut *tx)
            .await
            .map_err(|err| format!("清理超期会话记录失败: {err}"))?
            .rows_affected()
    } else {
        0
    };

    tx.commit()
        .await
        .map_err(|err| format!("提交日志清理事务失败: {err}"))?;

    let total = login_deleted + change_deleted + sessions_deleted;
    Ok(TaskRunOutput {
        summary: format!(
            "保留策略 {} 天，本次清理 {} 条（登录 {} / 变更 {} / 会话 {}）",
            retention_days, total, login_deleted, change_deleted, sessions_deleted
        ),
        audit_detail: (total > 0).then(|| {
            json!({
                "retention_days": retention_days,
                "total_deleted": total,
                "login_logs": login_deleted,
                "change_logs": change_deleted,
                "sessions": sessions_deleted,
            })
        }),
    })
}

async fn run_expired_ip_rule_cleanup(pool: &PgPool) -> Result<TaskRunOutput, String> {
    let deleted = sqlx::query(
        "DELETE FROM tb_sys_ip_rules WHERE expires_at IS NOT NULL AND expires_at < NOW()",
    )
    .execute(pool)
    .await
    .map_err(|err| format!("清理过期 IP 规则失败: {err}"))?
    .rows_affected();

    Ok(TaskRunOutput {
        summary: format!("本次清理 {} 条已过期的临时 IP 规则", deleted),
        audit_detail: (deleted > 0).then(|| json!({ "deleted_rules": deleted })),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_tracks_lifecycle_and_rejects_unknown_trigger() {
        let reg = TaskRegistry::default();
        let handle = reg.register(TaskMeta {
            id: "demo_task".to_owned(),
            name: "测试任务".to_owned(),
            description: "用于验证注册表状态流转".to_owned(),
            category: "RETENTION".to_owned(),
            interval_secs: 60,
        });

        let list = reg.list();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].status, "IDLE");
        assert_eq!(list[0].run_count, 0);

        handle.mark_running();
        assert!(matches!(reg.trigger("demo_task"), Err(AppError::Conflict(_))));
        assert!(matches!(reg.trigger("missing"), Err(AppError::NotFound(_))));

        let next = Utc::now() + ChronoDuration::seconds(60);
        handle.mark_ok("ok".to_owned(), 12, next);
        let list = reg.list();
        assert_eq!(list[0].status, "OK");
        assert_eq!(list[0].run_count, 1);
        assert_eq!(list[0].last_duration_ms, Some(12));
        assert_eq!(list[0].last_summary.as_deref(), Some("ok"));
        assert!(reg.trigger("demo_task").is_ok());
    }
}

