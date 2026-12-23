//! 后台配置变更审计与登录审计写入器。

use std::net::IpAddr;

use ipnetwork::IpNetwork;
use hopfort_types::LoginEventType;
use serde_json::Value;
use sqlx::PgPool;
use tracing::error;
use uuid::Uuid;

use crate::auth::AuthUser;

/// 写入后台配置变更审计日志（`tb_aud_change_logs`）。
pub async fn record_change_log(
    pool: &PgPool,
    operator: &AuthUser,
    op_action: &str,
    resource_type: &str,
    resource_id: Option<String>,
    before_json: Option<Value>,
    after_json: Option<Value>,
) {
    let result = sqlx::query(
        r#"
        INSERT INTO tb_aud_change_logs (
            id, operator_id, operator_name, op_action, resource_type, resource_id, before_json, after_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(Uuid::now_v7())
    .bind(operator.user_id)
    .bind(&operator.username)
    .bind(op_action)
    .bind(resource_type)
    .bind(resource_id)
    .bind(before_json)
    .bind(after_json)
    .execute(pool)
    .await;

    if let Err(err) = result {
        error!(error = %err, op_action, resource_type, "failed to write change audit log");
    }
}

/// 写入系统后台任务触发的审计日志（`tb_aud_change_logs`，如定时清理实际删除数据或任务异常）。
pub async fn record_system_change_log(
    pool: &PgPool,
    operator_name: &str,
    op_action: &str,
    resource_type: &str,
    resource_id: Option<String>,
    after_json: Option<Value>,
) {
    let result = sqlx::query(
        r#"
        INSERT INTO tb_aud_change_logs (
            id, operator_id, operator_name, op_action, resource_type, resource_id, before_json, after_json
        ) VALUES ($1, $2, $3, $4, $5, $6, NULL, $7)
        "#,
    )
    .bind(Uuid::now_v7())
    .bind(Uuid::nil())
    .bind(operator_name)
    .bind(op_action)
    .bind(resource_type)
    .bind(resource_id)
    .bind(after_json)
    .execute(pool)
    .await;

    if let Err(err) = result {
        error!(error = %err, op_action, resource_type, "failed to write system change audit log");
    }
}

/// 写入登录认证审计日志（`tb_aud_login_logs`）。
pub async fn record_login_log(
    pool: &PgPool,
    user_id: Option<Uuid>,
    username: &str,
    client_ip: IpAddr,
    event_type: LoginEventType,
    user_agent: Option<&str>,
    detail: Option<&str>,
) {
    let event_str = match event_type {
        LoginEventType::LoginOk => "LOGIN_OK",
        LoginEventType::LoginFail => "LOGIN_FAIL",
        LoginEventType::MfaFail => "MFA_FAIL",
        LoginEventType::Locked => "LOCKED",
        LoginEventType::Logout => "LOGOUT",
    };
    let ip_net = IpNetwork::from(client_ip);

    let result = sqlx::query(
        r#"
        INSERT INTO tb_aud_login_logs (
            id, user_id, username, client_ip, event_type, user_agent, detail
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(Uuid::now_v7())
    .bind(user_id)
    .bind(username)
    .bind(ip_net)
    .bind(event_str)
    .bind(user_agent)
    .bind(detail)
    .execute(pool)
    .await;

    if let Err(err) = result {
        error!(error = %err, username, event_str, "failed to write login audit log");
    }
}
