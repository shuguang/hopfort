//! 系统逻辑备份与原子恢复引擎（纯 Rust 一致性事务快照 + Zstd 压缩 + AES-256-GCM 加密 + SHA-256 校验）。

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, DEFAULT_BACKUP_DIR, DEFAULT_BACKUP_INTERVAL_HOURS, DEFAULT_BACKUP_RETENTION_COUNT,
    SETTING_BACKUP_CONFIG,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use utoipa::ToSchema;
use vault_crypto::EnvelopeCipher;

use crate::error::{ApiError, ApiResult};

const BACKUP_MAGIC: &str = "HOPFORT_BACKUP_V1";
const RESTORE_CHUNK_SIZE: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct BackupScheduleConfig {
    pub enabled: bool,
    pub interval_hours: u32,
    pub retention_count: u32,
    pub include_audit_logs: bool,
}

impl Default for BackupScheduleConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            interval_hours: DEFAULT_BACKUP_INTERVAL_HOURS,
            retention_count: DEFAULT_BACKUP_RETENTION_COUNT,
            include_audit_logs: false,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct TableDump {
    table_name: String,
    rows: Vec<Value>,
}

#[derive(Debug, Serialize, Deserialize)]
struct BackupPayload {
    format_version: u32,
    created_at: DateTime<Utc>,
    include_audit_logs: bool,
    tables: Vec<TableDump>,
}

#[derive(Debug, Serialize, Deserialize)]
struct BackupEnvelope {
    magic: String,
    created_at: DateTime<Utc>,
    include_audit_logs: bool,
    table_count: usize,
    total_rows: usize,
    payload_sha256: String,
    ciphertext_b64: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BackupFileInfo {
    pub filename: String,
    pub trigger_kind: String,
    pub size_bytes: u64,
    pub created_at: DateTime<Utc>,
    pub include_audit_logs: bool,
    pub table_count: usize,
    pub total_rows: usize,
    pub sha256_short: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RestoreResult {
    pub restored_tables: usize,
    pub restored_rows: usize,
    pub pre_restore_backup: String,
}

pub fn backup_dir() -> PathBuf {
    std::env::var("HOPFORT_BACKUP_DIR")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_BACKUP_DIR))
}

pub fn sanitize_backup_filename(raw: &str) -> ApiResult<String> {
    let name = raw.trim();
    if name.len() < 7
        || name.len() > 120
        || !name.ends_with(".hfbak")
        || name.contains("..")
        || name.contains('/')
        || name.contains('\\')
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_')
    {
        return Err(ApiError(AppError::Validation(
            "非法备份文件名，仅允许字母数字与 .hfbak 后缀".to_owned(),
        )));
    }
    Ok(name.to_owned())
}

fn is_valid_table_name(name: &str) -> bool {
    name.starts_with("tb_")
        && name.len() <= 63
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn trigger_kind_from_filename(name: &str) -> String {
    if name.starts_with("auto-") {
        "AUTO".to_owned()
    } else if name.starts_with("pre-restore-") {
        "PRE_RESTORE".to_owned()
    } else {
        "MANUAL".to_owned()
    }
}

pub async fn load_backup_config(pool: &PgPool) -> BackupScheduleConfig {
    let row: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_BACKUP_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    let Some((v,)) = row else {
        return BackupScheduleConfig::default();
    };
    let d = BackupScheduleConfig::default();
    BackupScheduleConfig {
        enabled: v.get("enabled").and_then(Value::as_bool).unwrap_or(d.enabled),
        interval_hours: v
            .get("interval_hours")
            .and_then(Value::as_u64)
            .map(|n| n.clamp(1, 168) as u32)
            .unwrap_or(d.interval_hours),
        retention_count: v
            .get("retention_count")
            .and_then(Value::as_u64)
            .map(|n| n.clamp(1, 90) as u32)
            .unwrap_or(d.retention_count),
        include_audit_logs: v
            .get("include_audit_logs")
            .and_then(Value::as_bool)
            .unwrap_or(d.include_audit_logs),
    }
}

/// 在单个 `REPEATABLE READ` 事务中导出全部业务表并写入加密 `.hfbak` 文件。
pub async fn create_backup(
    pool: &PgPool,
    cipher: &EnvelopeCipher,
    prefix: &str,
    include_audit_logs: bool,
) -> ApiResult<BackupFileInfo> {
    let dir = backup_dir();
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("创建备份目录失败: {e}"))))?;

    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;

    let all_tables: Vec<(String,)> = sqlx::query_as(
        r#"
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name LIKE 'tb_%'
        ORDER BY table_name ASC
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;

    let mut dumps = Vec::with_capacity(all_tables.len());
    let mut total_rows = 0usize;

    for (table_name,) in all_tables {
        if !is_valid_table_name(&table_name) {
            continue;
        }
        // 登录会话表为短期运行态数据，不纳入持久化备份
        if table_name == "tb_iam_login_sessions" {
            continue;
        }
        if !include_audit_logs && table_name.starts_with("tb_aud_") {
            continue;
        }
        let sql = format!(
            "SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) FROM \"{table_name}\" t"
        );
        let (rows_json,): (Value,) = sqlx::query_as(&sql).fetch_one(&mut *tx).await?;
        let rows: Vec<Value> = serde_json::from_value(rows_json).unwrap_or_default();
        total_rows += rows.len();
        dumps.push(TableDump { table_name, rows });
    }

    tx.commit().await?;

    let now = Utc::now();
    let table_count = dumps.len();
    let payload = BackupPayload {
        format_version: 1,
        created_at: now,
        include_audit_logs,
        tables: dumps,
    };

    let raw_json = serde_json::to_vec(&payload)
        .map_err(|e| ApiError(AppError::Internal(format!("序列化备份数据失败: {e}"))))?;
    let compressed = zstd::encode_all(raw_json.as_slice(), 3)
        .map_err(|e| ApiError(AppError::Internal(format!("压缩备份数据失败: {e}"))))?;
    let ciphertext = cipher.seal_compact(&compressed)?;

    let mut hasher = Sha256::new();
    hasher.update(&ciphertext);
    let payload_sha256 = hex::encode(hasher.finalize());

    let envelope = BackupEnvelope {
        magic: BACKUP_MAGIC.to_owned(),
        created_at: now,
        include_audit_logs,
        table_count,
        total_rows,
        payload_sha256: payload_sha256.clone(),
        ciphertext_b64: B64.encode(&ciphertext),
    };

    let file_bytes = serde_json::to_vec(&envelope)
        .map_err(|e| ApiError(AppError::Internal(format!("封装备份文件失败: {e}"))))?;

    let safe_prefix = match prefix {
        "auto" => "auto",
        "pre-restore" => "pre-restore",
        _ => "manual",
    };
    let filename = format!("{safe_prefix}-{}.hfbak", now.format("%Y%m%d-%H%M%S-%3f"));
    let target_path = dir.join(&filename);
    let tmp_path = dir.join(format!(".{filename}.tmp"));

    tokio::fs::write(&tmp_path, &file_bytes)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("写入备份文件失败: {e}"))))?;
    tokio::fs::rename(&tmp_path, &target_path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("落盘备份文件失败: {e}"))))?;

    Ok(BackupFileInfo {
        filename: filename.clone(),
        trigger_kind: trigger_kind_from_filename(&filename),
        size_bytes: file_bytes.len() as u64,
        created_at: now,
        include_audit_logs,
        table_count,
        total_rows,
        sha256_short: payload_sha256.chars().take(12).collect(),
    })
}

/// 列出本地备份目录中所有 `.hfbak` 备份归档（按创建时间倒序）。
pub async fn list_backups() -> ApiResult<Vec<BackupFileInfo>> {
    let dir = backup_dir();
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut entries = tokio::fs::read_dir(&dir)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("读取备份目录失败: {e}"))))?;

    let mut items = Vec::new();
    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("遍历备份目录失败: {e}"))))?
    {
        let fname = entry.file_name().to_string_lossy().to_string();
        if !fname.ends_with(".hfbak") || fname.starts_with('.') {
            continue;
        }
        let Ok(meta) = entry.metadata().await else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let Ok(bytes) = tokio::fs::read(entry.path()).await else {
            continue;
        };
        let Ok(env) = serde_json::from_slice::<BackupEnvelope>(&bytes) else {
            continue;
        };
        if env.magic != BACKUP_MAGIC {
            continue;
        }
        items.push(BackupFileInfo {
            trigger_kind: trigger_kind_from_filename(&fname),
            filename: fname,
            size_bytes: meta.len(),
            created_at: env.created_at,
            include_audit_logs: env.include_audit_logs,
            table_count: env.table_count,
            total_rows: env.total_rows,
            sha256_short: env.payload_sha256.chars().take(12).collect(),
        });
    }

    items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
    Ok(items)
}

/// 从备份字节流执行原子恢复（自动先建恢复前应急快照，单事务回灌，失败全量回滚）。
pub async fn restore_from_bytes(
    pool: &PgPool,
    cipher: &EnvelopeCipher,
    bytes: &[u8],
) -> ApiResult<RestoreResult> {
    let env: BackupEnvelope = serde_json::from_slice(bytes).map_err(|_| {
        ApiError(AppError::Validation(
            "备份文件格式无效，请上传合法的 .hfbak 备份归档".to_owned(),
        ))
    })?;
    if env.magic != BACKUP_MAGIC {
        return Err(ApiError(AppError::Validation(
            "不支持的备份归档版本".to_owned(),
        )));
    }
    let ciphertext = B64
        .decode(&env.ciphertext_b64)
        .map_err(|_| ApiError(AppError::Validation("备份密文编码损坏".to_owned())))?;

    let mut hasher = Sha256::new();
    hasher.update(&ciphertext);
    let actual_sha256 = hex::encode(hasher.finalize());
    if actual_sha256 != env.payload_sha256 {
        return Err(ApiError(AppError::Validation(
            "备份文件 SHA-256 校验失败，文件可能已损坏或被篡改".to_owned(),
        )));
    }

    let compressed = cipher.open_compact(&ciphertext).map_err(|_| {
        ApiError(AppError::Validation(
            "备份解密失败：当前主密钥与生成该备份时的主密钥不匹配".to_owned(),
        ))
    })?;
    let raw_json = zstd::decode_all(compressed.as_slice())
        .map_err(|_| ApiError(AppError::Validation("备份解压失败，文件已损坏".to_owned())))?;
    let payload: BackupPayload = serde_json::from_slice(&raw_json)
        .map_err(|_| ApiError(AppError::Validation("备份数据结构解析失败".to_owned())))?;

    // 恢复前强制自动生成一份应急快照（若待恢复包包含审计表，则应急快照同步包含审计表），防止误恢复毁库
    let payload_includes_audit = payload
        .tables
        .iter()
        .any(|t| t.table_name.starts_with("tb_aud_"));
    let safety = create_backup(pool, cipher, "pre-restore", payload_includes_audit).await?;

    let existing_tables: HashSet<String> = sqlx::query_scalar(
        r#"
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name LIKE 'tb_%'
        "#,
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .collect();

    let mut tx = pool.begin().await?;
    let mut restored_tables = 0usize;
    let mut restored_rows = 0usize;

    for dump in &payload.tables {
        if !is_valid_table_name(&dump.table_name) || !existing_tables.contains(&dump.table_name) {
            continue;
        }
        if dump.table_name == "tb_iam_login_sessions" {
            continue;
        }
        let trunc_sql = format!("TRUNCATE TABLE \"{}\"", dump.table_name);
        sqlx::query(&trunc_sql).execute(&mut *tx).await?;

        if !dump.rows.is_empty() {
            let insert_sql = format!(
                "INSERT INTO \"{0}\" SELECT * FROM json_populate_recordset(NULL::\"{0}\", $1::json)",
                dump.table_name
            );
            for chunk in dump.rows.chunks(RESTORE_CHUNK_SIZE) {
                let chunk_json = Value::Array(chunk.to_vec());
                sqlx::query(&insert_sql)
                    .bind(chunk_json)
                    .execute(&mut *tx)
                    .await?;
            }
            restored_rows += dump.rows.len();
        }
        restored_tables += 1;
    }

    // 恢复后递增所有用户令牌版本并作废登录会话，确保使用恢复后的最新权限态重新登录
    sqlx::query("UPDATE tb_iam_users SET token_version = token_version + 1")
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tb_iam_login_sessions")
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    Ok(RestoreResult {
        restored_tables,
        restored_rows,
        pre_restore_backup: safety.filename,
    })
}

pub async fn restore_from_file(
    pool: &PgPool,
    cipher: &EnvelopeCipher,
    filename: &str,
) -> ApiResult<RestoreResult> {
    let safe_name = sanitize_backup_filename(filename)?;
    let path = backup_dir().join(&safe_name);
    if !path.exists() {
        return Err(ApiError(AppError::NotFound("指定的备份文件不存在".to_owned())));
    }
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("读取备份文件失败: {e}"))))?;
    restore_from_bytes(pool, cipher, &bytes).await
}

pub async fn delete_backup_file(filename: &str) -> ApiResult<()> {
    let safe_name = sanitize_backup_filename(filename)?;
    let path = backup_dir().join(&safe_name);
    if !path.exists() {
        return Err(ApiError(AppError::NotFound("备份文件不存在".to_owned())));
    }
    tokio::fs::remove_file(&path)
        .await
        .map_err(|e| ApiError(AppError::Internal(format!("删除备份文件失败: {e}"))))?;
    Ok(())
}

pub fn resolve_backup_file_path(filename: &str) -> ApiResult<PathBuf> {
    let safe_name = sanitize_backup_filename(filename)?;
    let path = backup_dir().join(&safe_name);
    if !path.exists() || !Path::new(&path).is_file() {
        return Err(ApiError(AppError::NotFound("备份文件不存在".to_owned())));
    }
    Ok(path)
}

/// 按保留份数自动清理最旧的定时自动备份文件（仅清理 `auto-*.hfbak`，保留手动与恢复前快照）。
pub async fn prune_auto_backups(retention_count: u32) -> usize {
    let Ok(items) = list_backups().await else {
        return 0;
    };
    let autos: Vec<BackupFileInfo> = items
        .into_iter()
        .filter(|item| item.trigger_kind == "AUTO")
        .collect();
    let keep = retention_count.max(1) as usize;
    if autos.len() <= keep {
        return 0;
    }
    let mut removed = 0usize;
    for old in autos.into_iter().skip(keep) {
        if delete_backup_file(&old.filename).await.is_ok() {
            removed += 1;
        }
    }
    removed
}
