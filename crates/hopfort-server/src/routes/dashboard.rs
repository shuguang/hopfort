//! 运营概览聚合统计接口（聚焦团队运维活跃趋势、协议接入分布、热门资产/活跃用户排行与安全快报）。

use std::collections::HashMap;

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hopfort_types::PERM_DASHBOARD_READ;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/dashboard/overview", get(dashboard_overview))
}

#[derive(Debug, Deserialize)]
pub struct DashboardOverviewQuery {
    pub days: Option<i32>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DashboardKpi {
    pub total_assets: i64,
    pub online_assets: i64,
    pub linux_assets: i64,
    pub windows_assets: i64,
    pub active_sessions: usize,
    pub active_protocol_counts: HashMap<String, usize>,
    pub today_sessions: i64,
    pub yesterday_sessions: i64,
    pub today_logins: i64,
    pub yesterday_logins: i64,
    pub period_sessions: i64,
    pub today_cmd_blocks: i64,
    pub today_login_fails: i64,
    pub active_users: i64,
    pub mfa_bound_users: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DailyTrendPoint {
    pub date: String,
    pub sessions: i64,
    pub logins: i64,
    pub security_events: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct NamedCount {
    pub name: String,
    pub count: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TopAssetItem {
    pub asset_id: Uuid,
    pub asset_name: String,
    pub asset_address: String,
    pub os_type: String,
    pub session_count: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TopUserItem {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub session_count: i64,
    pub command_count: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SecurityEventItem {
    pub id: Uuid,
    /// "CMD_BLOCK" | "CMD_ALERT" | "LOGIN_FAIL"
    pub kind: String,
    pub action: String,
    pub username: String,
    pub target: String,
    pub detail: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RecentSessionItem {
    pub id: Uuid,
    pub session_code: String,
    pub username: String,
    pub asset_name: String,
    pub protocol: String,
    pub entry_channel: String,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    pub is_active: bool,
    pub has_recording: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DashboardOverviewResponse {
    pub days: i32,
    pub generated_at: DateTime<Utc>,
    pub kpi: DashboardKpi,
    pub daily_trend: Vec<DailyTrendPoint>,
    pub protocol_distribution: Vec<NamedCount>,
    pub channel_distribution: Vec<NamedCount>,
    pub top_assets: Vec<TopAssetItem>,
    pub top_users: Vec<TopUserItem>,
    pub recent_security_events: Vec<SecurityEventItem>,
    pub recent_sessions: Vec<RecentSessionItem>,
}

#[utoipa::path(get, path = "/api/v1/dashboard/overview", responses((status = 200, body = DashboardOverviewResponse)))]
pub async fn dashboard_overview(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<DashboardOverviewQuery>,
) -> ApiResult<Json<DashboardOverviewResponse>> {
    user.require_perm(PERM_DASHBOARD_READ)?;
    let days = match query.days.unwrap_or(7) {
        14 => 14,
        30 => 30,
        _ => 7,
    };

    // 1. KPI 基础统计
    let (total_assets, online_assets, linux_assets, windows_assets): (i64, i64, i64, i64) =
        sqlx::query_as(
            r#"
            SELECT
                COUNT(*),
                COUNT(*) FILTER (WHERE health_status = 'ONLINE'),
                COUNT(*) FILTER (WHERE os_type = 'LINUX'),
                COUNT(*) FILTER (WHERE os_type = 'WINDOWS')
            FROM tb_assets
            "#,
        )
        .fetch_one(&state.pool)
        .await?;

    let (today_sessions, yesterday_sessions, period_sessions): (i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE started_at >= CURRENT_DATE),
            COUNT(*) FILTER (WHERE started_at >= CURRENT_DATE - INTERVAL '1 day' AND started_at < CURRENT_DATE),
            COUNT(*) FILTER (WHERE started_at >= CURRENT_DATE - make_interval(days => $1 - 1))
        FROM tb_aud_sessions
        "#,
    )
    .bind(days)
    .fetch_one(&state.pool)
    .await?;

    let (today_logins, yesterday_logins, today_login_fails): (i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE event_type = 'LOGIN_OK' AND created_at >= CURRENT_DATE),
            COUNT(*) FILTER (WHERE event_type = 'LOGIN_OK' AND created_at >= CURRENT_DATE - INTERVAL '1 day' AND created_at < CURRENT_DATE),
            COUNT(*) FILTER (WHERE event_type IN ('LOGIN_FAIL', 'MFA_FAIL', 'LOCKED') AND created_at >= CURRENT_DATE)
        FROM tb_aud_login_logs
        "#,
    )
    .fetch_one(&state.pool)
    .await?;

    let (today_cmd_blocks,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM tb_aud_commands WHERE cmd_action IN ('REJECT', 'TERMINATE') AND created_at >= CURRENT_DATE",
    )
    .fetch_one(&state.pool)
    .await?;

    let (active_users, mfa_bound_users): (i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE user_status = 'ACTIVE'),
            COUNT(*) FILTER (WHERE user_status = 'ACTIVE' AND totp_enabled = TRUE)
        FROM tb_iam_users
        "#,
    )
    .fetch_one(&state.pool)
    .await?;

    let active_list = state.live_sessions.list_active();
    let mut active_protocol_counts: HashMap<String, usize> = HashMap::new();
    for s in &active_list {
        *active_protocol_counts.entry(s.protocol.clone()).or_insert(0) += 1;
    }

    // 2. 连续日期运维活跃趋势（会话数 / 成功登录 / 安全拦截与失败）
    let trend_rows: Vec<(String, i64, i64, i64)> = sqlx::query_as(
        r#"
        WITH day_series AS (
            SELECT generate_series(
                CURRENT_DATE - make_interval(days => $1 - 1),
                CURRENT_DATE,
                INTERVAL '1 day'
            )::DATE AS day
        ),
        sess_agg AS (
            SELECT started_at::DATE AS day, COUNT(*) AS cnt
            FROM tb_aud_sessions
            WHERE started_at >= CURRENT_DATE - make_interval(days => $1 - 1)
            GROUP BY 1
        ),
        login_agg AS (
            SELECT created_at::DATE AS day,
                   COUNT(*) FILTER (WHERE event_type = 'LOGIN_OK') AS ok_cnt,
                   COUNT(*) FILTER (WHERE event_type IN ('LOGIN_FAIL', 'MFA_FAIL', 'LOCKED')) AS fail_cnt
            FROM tb_aud_login_logs
            WHERE created_at >= CURRENT_DATE - make_interval(days => $1 - 1)
            GROUP BY 1
        ),
        cmd_agg AS (
            SELECT created_at::DATE AS day, COUNT(*) AS block_cnt
            FROM tb_aud_commands
            WHERE cmd_action IN ('REJECT', 'TERMINATE', 'ALERT')
              AND created_at >= CURRENT_DATE - make_interval(days => $1 - 1)
            GROUP BY 1
        )
        SELECT
            TO_CHAR(d.day, 'MM-DD'),
            COALESCE(s.cnt, 0)::BIGINT,
            COALESCE(l.ok_cnt, 0)::BIGINT,
            (COALESCE(l.fail_cnt, 0) + COALESCE(c.block_cnt, 0))::BIGINT
        FROM day_series d
        LEFT JOIN sess_agg s ON s.day = d.day
        LEFT JOIN login_agg l ON l.day = d.day
        LEFT JOIN cmd_agg c ON c.day = d.day
        ORDER BY d.day ASC
        "#,
    )
    .bind(days)
    .fetch_all(&state.pool)
    .await?;

    let daily_trend = trend_rows
        .into_iter()
        .map(|(date, sessions, logins, security_events)| DailyTrendPoint {
            date,
            sessions,
            logins,
            security_events,
        })
        .collect();

    // 3. 协议分布与接入渠道分布
    let proto_rows: Vec<(String, i64)> = sqlx::query_as(
        r#"
        SELECT protocol, COUNT(*) AS cnt
        FROM tb_aud_sessions
        WHERE started_at >= CURRENT_DATE - make_interval(days => $1 - 1)
        GROUP BY protocol
        ORDER BY cnt DESC
        "#,
    )
    .bind(days)
    .fetch_all(&state.pool)
    .await?;

    let protocol_distribution = proto_rows
        .into_iter()
        .map(|(name, count)| NamedCount { name, count })
        .collect();

    let channel_rows: Vec<(String, i64)> = sqlx::query_as(
        r#"
        SELECT entry_channel, COUNT(*) AS cnt
        FROM tb_aud_sessions
        WHERE started_at >= CURRENT_DATE - make_interval(days => $1 - 1)
        GROUP BY entry_channel
        ORDER BY cnt DESC
        "#,
    )
    .bind(days)
    .fetch_all(&state.pool)
    .await?;

    let channel_distribution = channel_rows
        .into_iter()
        .map(|(name, count)| NamedCount { name, count })
        .collect();

    // 4. 热门访问主机 Top 5
    let top_asset_rows: Vec<(Uuid, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT
            s.asset_id,
            COALESCE(a.asset_name, MAX(s.asset_name)) AS asset_name,
            COALESCE(a.address, MAX(s.asset_address)) AS asset_address,
            COALESCE(a.os_type, CASE WHEN MAX(s.protocol) = 'RDP' THEN 'WINDOWS' ELSE 'LINUX' END) AS os_type,
            COUNT(*) AS cnt
        FROM tb_aud_sessions s
        LEFT JOIN tb_assets a ON a.id = s.asset_id
        WHERE s.started_at >= CURRENT_DATE - make_interval(days => $1 - 1)
        GROUP BY s.asset_id, a.asset_name, a.address, a.os_type
        ORDER BY cnt DESC
        LIMIT 5
        "#,
    )
    .bind(days)
    .fetch_all(&state.pool)
    .await?;

    let top_assets = top_asset_rows
        .into_iter()
        .map(
            |(asset_id, asset_name, asset_address, os_type, session_count)| TopAssetItem {
                asset_id,
                asset_name,
                asset_address,
                os_type,
                session_count,
            },
        )
        .collect();

    // 5. 活跃运维用户 Top 5
    let top_user_rows: Vec<(Uuid, String, String, i64, i64)> = sqlx::query_as(
        r#"
        WITH user_sess AS (
            SELECT user_id, MAX(username) AS uname, COUNT(*) AS sess_cnt
            FROM tb_aud_sessions
            WHERE started_at >= CURRENT_DATE - make_interval(days => $1 - 1)
            GROUP BY user_id
        ),
        user_cmd AS (
            SELECT s.user_id, COUNT(c.id) AS cmd_cnt
            FROM tb_aud_commands c
            INNER JOIN tb_aud_sessions s ON s.id = c.session_id
            WHERE c.created_at >= CURRENT_DATE - make_interval(days => $1 - 1)
            GROUP BY s.user_id
        )
        SELECT
            us.user_id,
            COALESCE(u.username, us.uname) AS username,
            COALESCE(u.display_name, us.uname) AS display_name,
            us.sess_cnt::BIGINT,
            COALESCE(uc.cmd_cnt, 0)::BIGINT
        FROM user_sess us
        LEFT JOIN tb_iam_users u ON u.id = us.user_id
        LEFT JOIN user_cmd uc ON uc.user_id = us.user_id
        ORDER BY us.sess_cnt DESC, COALESCE(uc.cmd_cnt, 0) DESC
        LIMIT 5
        "#,
    )
    .bind(days)
    .fetch_all(&state.pool)
    .await?;

    let top_users = top_user_rows
        .into_iter()
        .map(
            |(user_id, username, display_name, session_count, command_count)| TopUserItem {
                user_id,
                username,
                display_name,
                session_count,
                command_count,
            },
        )
        .collect();

    // 6. 最近安全事件（高危命令拦截/告警 + 登录失败/锁定，合并取最新 6 条）
    #[derive(sqlx::FromRow)]
    struct SecEventRow {
        id: Uuid,
        kind: String,
        action: String,
        username: String,
        target: String,
        detail: String,
        created_at: DateTime<Utc>,
    }
    let sec_rows: Vec<SecEventRow> = sqlx::query_as(
        r#"
        SELECT * FROM (
            SELECT
                c.id,
                CASE WHEN c.cmd_action IN ('REJECT', 'TERMINATE') THEN 'CMD_BLOCK' ELSE 'CMD_ALERT' END AS kind,
                c.cmd_action AS action,
                COALESCE(s.username, '-') AS username,
                COALESCE(s.asset_name, '-') AS target,
                c.command_text AS detail,
                c.created_at
            FROM tb_aud_commands c
            LEFT JOIN tb_aud_sessions s ON s.id = c.session_id
            WHERE c.cmd_action IN ('REJECT', 'TERMINATE', 'ALERT', 'CONFIRM')
            UNION ALL
            SELECT
                l.id,
                'LOGIN_FAIL' AS kind,
                l.event_type AS action,
                l.username,
                HOST(l.client_ip) AS target,
                COALESCE(l.detail, l.event_type) AS detail,
                l.created_at
            FROM tb_aud_login_logs l
            WHERE l.event_type IN ('LOGIN_FAIL', 'MFA_FAIL', 'LOCKED')
        ) events
        ORDER BY created_at DESC
        LIMIT 6
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let recent_security_events = sec_rows
        .into_iter()
        .map(|r| SecurityEventItem {
            id: r.id,
            kind: r.kind,
            action: r.action,
            username: r.username,
            target: r.target,
            detail: r.detail,
            created_at: r.created_at,
        })
        .collect();

    // 7. 最新运维会话动态（最新 6 条）
    #[derive(sqlx::FromRow)]
    struct RecentSessionRow {
        id: Uuid,
        session_code: String,
        username: String,
        asset_name: String,
        protocol: String,
        entry_channel: String,
        started_at: DateTime<Utc>,
        ended_at: Option<DateTime<Utc>>,
        recording_path: Option<String>,
    }
    let sess_rows: Vec<RecentSessionRow> = sqlx::query_as(
        r#"
        SELECT id, session_code, username, asset_name, protocol, entry_channel, started_at, ended_at, recording_path
        FROM tb_aud_sessions
        ORDER BY started_at DESC
        LIMIT 6
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let active_ids: std::collections::HashSet<Uuid> =
        active_list.iter().map(|s| s.session_id).collect();
    let recent_sessions = sess_rows
        .into_iter()
        .map(|r| {
            let is_active = r.ended_at.is_none() && active_ids.contains(&r.id);
            let has_recording = r
                .recording_path
                .as_deref()
                .map(|p| !p.trim().is_empty())
                .unwrap_or(false);
            RecentSessionItem {
                id: r.id,
                session_code: r.session_code,
                username: r.username,
                asset_name: r.asset_name,
                protocol: r.protocol,
                entry_channel: r.entry_channel,
                started_at: r.started_at,
                ended_at: r.ended_at,
                is_active,
                has_recording,
            }
        })
        .collect();

    Ok(Json(DashboardOverviewResponse {
        days,
        generated_at: Utc::now(),
        kpi: DashboardKpi {
            total_assets,
            online_assets,
            linux_assets,
            windows_assets,
            active_sessions: active_list.len(),
            active_protocol_counts,
            today_sessions,
            yesterday_sessions,
            today_logins,
            yesterday_logins,
            period_sessions,
            today_cmd_blocks,
            today_login_fails,
            active_users,
            mfa_bound_users,
        },
        daily_trend,
        protocol_distribution,
        channel_distribution,
        top_assets,
        top_users,
        recent_security_events,
        recent_sessions,
    }))
}
