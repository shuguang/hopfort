//! 无打扰版本更新检查与匿名装机心跳服务。
//!
//! - 常规查询仅读取内存缓存，永不阻塞前端请求；
//! - 后台定时任务以短超时异步向 upgrade.busoft.cn 发送匿名版本心跳，任何网络异常均静默忽略，绝不打扰用户。

use std::path::Path;
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use hopfort_types::{
    DEFAULT_RELEASES_URL, DEFAULT_UPDATE_CHECK_CONNECT_TIMEOUT_SECS,
    DEFAULT_UPDATE_CHECK_INITIAL_DELAY_SECS, DEFAULT_UPDATE_CHECK_INTERVAL_SECS,
    DEFAULT_UPDATE_CHECK_TIMEOUT_SECS, DEFAULT_UPGRADE_COMMAND, SETTING_INSTANCE_META,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;
use tokio::sync::RwLock;
use tracing::debug;
use url::Url;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::state::AppState;

const MANUAL_CHECK_COOLDOWN_SECS: u64 = 10;
const MAX_RELEASE_NOTES_CHARS: usize = 800;

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct VersionCheckResponse {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub has_update: bool,
    pub published_at: Option<String>,
    pub release_url: String,
    pub release_notes: Option<String>,
    pub upgrade_cmd: String,
    pub checked_at: Option<DateTime<Utc>>,
    /// `PENDING` | `OK` | `UNAVAILABLE` | `SILENT_UNAVAILABLE`
    pub check_status: String,
    pub message: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpgradeCheckRequest {
    instance_id: String,
    version: String,
    os: String,
    arch: String,
    deploy_mode: String,
    trigger: String,
}

#[derive(Debug, Deserialize)]
struct UpgradeCheckEnvelope {
    code: i32,
    data: Option<UpgradeCheckData>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpgradeCheckData {
    latest_version: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    release_notes: Option<String>,
    #[serde(default)]
    release_url: Option<String>,
    #[serde(default)]
    upgrade_cmd: Option<String>,
}

struct CachedCheckState {
    last_attempt: Instant,
    response: VersionCheckResponse,
}

pub struct VersionCheckCache {
    http_client: Option<reqwest::Client>,
    instance_id: RwLock<Option<String>>,
    latest: RwLock<Option<CachedCheckState>>,
}

impl Default for VersionCheckCache {
    fn default() -> Self {
        let current = env!("CARGO_PKG_VERSION");
        let http_client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(
                DEFAULT_UPDATE_CHECK_CONNECT_TIMEOUT_SECS,
            ))
            .timeout(Duration::from_secs(DEFAULT_UPDATE_CHECK_TIMEOUT_SECS))
            .user_agent(format!("HopFort/{current}"))
            .build()
            .ok();
        Self {
            http_client,
            instance_id: RwLock::new(None),
            latest: RwLock::new(None),
        }
    }
}

/// 解析 `v0.1.0` / `0.2.1-beta.1` 为 `(major, minor, patch, is_prerelease)`。
fn parse_semver(raw: &str) -> Option<(u64, u64, u64, bool)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    if trimmed.is_empty() {
        return None;
    }
    let (core, is_pre) = match trimmed.split_once('-') {
        Some((c, _)) => (c, true),
        None => (trimmed, false),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch, is_pre))
}

/// 比较远端版本是否严格高于当前版本（同版本号时正式版高于预发布版）。
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    let (Some(cur), Some(lat)) = (parse_semver(current), parse_semver(latest)) else {
        return false;
    };
    let cur_num = (cur.0, cur.1, cur.2);
    let lat_num = (lat.0, lat.1, lat.2);
    if lat_num != cur_num {
        return lat_num > cur_num;
    }
    cur.3 && !lat.3
}

fn normalize_version_display(raw: &str) -> String {
    raw.trim().trim_start_matches(['v', 'V']).to_owned()
}

/// 仅放行 `https://` 或 `http://` 外链，杜绝远端响应注入 `javascript:` 等危险协议。
fn sanitize_release_url(raw: Option<String>) -> String {
    let Some(candidate) = raw.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()) else {
        return DEFAULT_RELEASES_URL.to_owned();
    };
    match Url::parse(&candidate) {
        Ok(parsed) if matches!(parsed.scheme(), "https" | "http") && parsed.has_host() => {
            parsed.to_string()
        }
        _ => DEFAULT_RELEASES_URL.to_owned(),
    }
}

fn detect_deploy_mode() -> &'static str {
    if Path::new("/.dockerenv").exists() || Path::new("/run/.containerenv").exists() {
        "container"
    } else {
        "binary"
    }
}

/// 读取或首次自动生成持久化匿名随机实例 ID（存储于 `tb_sys_settings.instance_meta`）。
async fn ensure_instance_id(pool: &PgPool) -> String {
    let existing: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_INSTANCE_META)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    if let Some((val,)) = existing
        && let Some(id) = val.get("instance_id").and_then(Value::as_str)
        && !id.trim().is_empty()
    {
        return id.trim().to_owned();
    }

    let generated = Uuid::now_v7().to_string();
    let payload = serde_json::json!({ "instance_id": generated });
    let _ = sqlx::query(
        r#"
        INSERT INTO tb_sys_settings (setting_key, value_json, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (setting_key) DO NOTHING
        "#,
    )
    .bind(SETTING_INSTANCE_META)
    .bind(&payload)
    .execute(pool)
    .await;

    // 二次读取防止多副本首次并发启动时不一致
    let reread: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_INSTANCE_META)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    reread
        .and_then(|(v,)| {
            v.get("instance_id")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
        })
        .unwrap_or(generated)
}

impl VersionCheckCache {
    /// 零阻塞读取最近一次后台静默检查缓存；尚未完成首次后台检查时立即返回 `PENDING`。
    pub async fn snapshot(&self) -> VersionCheckResponse {
        if let Some(cached) = self.latest.read().await.as_ref() {
            return cached.response.clone();
        }
        VersionCheckResponse {
            current_version: env!("CARGO_PKG_VERSION").to_owned(),
            latest_version: None,
            has_update: false,
            published_at: None,
            release_url: DEFAULT_RELEASES_URL.to_owned(),
            release_notes: None,
            upgrade_cmd: DEFAULT_UPGRADE_COMMAND.to_owned(),
            checked_at: None,
            check_status: "PENDING".to_owned(),
            message: None,
        }
    }

    async fn get_or_init_instance_id(&self, pool: &PgPool) -> String {
        if let Some(id) = self.instance_id.read().await.clone() {
            return id;
        }
        let id = ensure_instance_id(pool).await;
        let mut guard = self.instance_id.write().await;
        *guard = Some(id.clone());
        id
    }

    /// 执行一次带短超时保护的版本检测并更新内存缓存。
    pub async fn refresh(
        &self,
        pool: &PgPool,
        endpoint_url: &str,
        trigger: &str,
    ) -> VersionCheckResponse {
        // 手动触发短冷却保护，避免频繁连点触发限流
        if trigger == "manual"
            && let Some(cached) = self.latest.read().await.as_ref()
            && cached.response.check_status == "OK"
            && cached.last_attempt.elapsed() < Duration::from_secs(MANUAL_CHECK_COOLDOWN_SECS)
        {
            return cached.response.clone();
        }

        let current = env!("CARGO_PKG_VERSION").to_owned();
        let instance_id = self.get_or_init_instance_id(pool).await;
        let result = self
            .post_upgrade_check(&current, &instance_id, endpoint_url, trigger)
            .await;

        let mut guard = self.latest.write().await;
        if result.check_status == "OK" {
            *guard = Some(CachedCheckState {
                last_attempt: Instant::now(),
                response: result.clone(),
            });
            return result;
        }

        if trigger == "auto" {
            // 离线环境首次后台静默失败时写入 SILENT_UNAVAILABLE，避免前端无限轮询 PENDING 且不在界面打扰用户；
            // 若已有历史 OK 缓存则保留不覆盖。
            if guard
                .as_ref()
                .is_none_or(|c| c.response.check_status != "OK")
            {
                let mut silent = result.clone();
                silent.check_status = "SILENT_UNAVAILABLE".to_owned();
                silent.message = None;
                *guard = Some(CachedCheckState {
                    last_attempt: Instant::now(),
                    response: silent,
                });
            }
        }
        result
    }

    async fn post_upgrade_check(
        &self,
        current: &str,
        instance_id: &str,
        endpoint_url: &str,
        trigger: &str,
    ) -> VersionCheckResponse {
        let Some(client) = self.http_client.as_ref() else {
            return unavailable_response(current);
        };

        let req_body = UpgradeCheckRequest {
            instance_id: instance_id.to_owned(),
            version: current.to_owned(),
            os: std::env::consts::OS.to_owned(),
            arch: std::env::consts::ARCH.to_owned(),
            deploy_mode: detect_deploy_mode().to_owned(),
            trigger: trigger.to_owned(),
        };

        let resp = match client.post(endpoint_url).json(&req_body).send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                debug!(status = %r.status(), url = %endpoint_url, "version check non-200 response");
                return unavailable_response(current);
            }
            Err(err) => {
                debug!(error = %err, url = %endpoint_url, "version check request failed silently");
                return unavailable_response(current);
            }
        };

        let Ok(envelope) = resp.json::<UpgradeCheckEnvelope>().await else {
            debug!(url = %endpoint_url, "version check invalid json payload");
            return unavailable_response(current);
        };

        if envelope.code != 0 {
            return unavailable_response(current);
        }
        let Some(data) = envelope.data else {
            return unavailable_response(current);
        };

        let latest = normalize_version_display(&data.latest_version);
        // 严格以客户端本地 SemVer 比较为准，避免远端误标导致降级/同版本误提醒
        let has_update = !latest.is_empty() && is_newer_version(current, &latest);
        let release_notes = data.release_notes.and_then(|raw| {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.chars().take(MAX_RELEASE_NOTES_CHARS).collect())
            }
        });

        VersionCheckResponse {
            current_version: current.to_owned(),
            latest_version: if latest.is_empty() {
                None
            } else {
                Some(latest)
            },
            has_update,
            published_at: data.published_at.filter(|s| !s.trim().is_empty()),
            release_url: sanitize_release_url(data.release_url),
            release_notes,
            upgrade_cmd: data
                .upgrade_cmd
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| DEFAULT_UPGRADE_COMMAND.to_owned()),
            checked_at: Some(Utc::now()),
            check_status: "OK".to_owned(),
            message: None,
        }
    }
}

/// 启动后台无打扰版本检查与匿名心跳循环（启动延迟 30s，之后每 6h 静默执行一次）。
pub fn spawn_background_version_check(state: AppState) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(DEFAULT_UPDATE_CHECK_INITIAL_DELAY_SECS)).await;
        loop {
            let _ = state
                .version_check_cache
                .refresh(&state.pool, &state.config.update_check_url, "auto")
                .await;
            tokio::time::sleep(Duration::from_secs(DEFAULT_UPDATE_CHECK_INTERVAL_SECS)).await;
        }
    });
}

fn unavailable_response(current: &str) -> VersionCheckResponse {
    VersionCheckResponse {
        current_version: current.to_owned(),
        latest_version: None,
        has_update: false,
        published_at: None,
        release_url: DEFAULT_RELEASES_URL.to_owned(),
        release_notes: None,
        upgrade_cmd: DEFAULT_UPGRADE_COMMAND.to_owned(),
        checked_at: Some(Utc::now()),
        check_status: "UNAVAILABLE".to_owned(),
        message: Some("暂无法连接到更新服务器，可前往开源仓库手动查看".to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_multi_digit_and_prerelease() {
        assert!(is_newer_version("0.1.0", "0.2.0"));
        assert!(is_newer_version("0.2.0", "0.10.0"));
        assert!(is_newer_version("v0.1.0", "v0.1.1"));
        assert!(is_newer_version("0.2.0-beta.1", "0.2.0"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
        assert!(!is_newer_version("0.2.0", "0.2.0-rc.1"));
        assert!(!is_newer_version("0.1.0", "invalid"));
    }

    #[test]
    fn sanitize_release_url_blocks_non_http_schemes() {
        assert_eq!(
            sanitize_release_url(Some("javascript:alert(1)".to_owned())),
            DEFAULT_RELEASES_URL
        );
        assert_eq!(
            sanitize_release_url(Some("data:text/html,hi".to_owned())),
            DEFAULT_RELEASES_URL
        );
        assert_eq!(
            sanitize_release_url(Some(
                "https://github.com/shuguang/hopfort/releases/tag/v0.2.0".to_owned()
            )),
            "https://github.com/shuguang/hopfort/releases/tag/v0.2.0"
        );
    }
}
