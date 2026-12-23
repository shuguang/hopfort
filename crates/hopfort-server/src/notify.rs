//! SMTP 邮件通知引擎与通知模板渲染器（支持加密存储授权码、HTML 防注入转义、全局/专属收件人路由与多语言 locale 预留）。

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use chrono::Utc;
use hopfort_types::{
    AppError, DEFAULT_NOTIFY_LOCALE, NOTIFY_TPL_ASSET_OFFLINE, NOTIFY_TPL_BACKUP_FAILED,
    NOTIFY_TPL_CMD_BLOCKED, NOTIFY_TPL_LOGIN_ALERT,
    NOTIFY_TPL_USER_LOCKED, SETTING_SITE_CONFIG, SETTING_SMTP_CONFIG,
};
use lettre::message::{Mailbox, SinglePart, header::ContentType};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use tracing::{info, warn};
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmtpStoredConfig {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    /// STARTTLS / SSL / NONE
    pub security: String,
    pub username: String,
    #[serde(default)]
    pub password_enc_b64: Option<String>,
    pub from_email: String,
    pub from_name: String,
    pub global_recipients: String,
}

impl Default for SmtpStoredConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            host: String::new(),
            port: 587,
            security: "STARTTLS".to_owned(),
            username: String::new(),
            password_enc_b64: None,
            from_email: String::new(),
            from_name: "HopFort 安全中心".to_owned(),
            global_recipients: String::new(),
        }
    }
}

pub struct BuiltinTemplateSpec {
    pub code: &'static str,
    pub locale: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub subject_tpl: &'static str,
    pub body_tpl: &'static str,
    pub content_format: &'static str,
    pub available_vars: Value,
}

pub fn builtin_templates() -> Vec<BuiltinTemplateSpec> {
    vec![
        BuiltinTemplateSpec {
            code: NOTIFY_TPL_CMD_BLOCKED,
            locale: DEFAULT_NOTIFY_LOCALE,
            name: "高危命令拦截 / 踢线告警",
            category: "SECURITY",
            subject_tpl: "[{{site_name}}] 高危命令拦截告警：{{username}} @ {{asset_name}}",
            body_tpl: concat!(
                "<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.7;color:#0f172a;\">",
                "<h3 style=\"margin:0 0 12px;color:#dc2626;\">高危命令触发风控拦截</h3>",
                "<p>堡垒机检测到并拦截了一条高危终端命令，详情如下：</p>",
                "<table style=\"border-collapse:collapse;width:100%;max-width:600px;font-size:13px;\">",
                "<tr><td style=\"padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;width:120px;\">操作用户</td><td style=\"padding:6px 10px;border:1px solid #e2e8f0;\"><b>{{username}}</b>（{{client_ip}}）</td></tr>",
                "<tr><td style=\"padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;\">目标资产</td><td style=\"padding:6px 10px;border:1px solid #e2e8f0;\">{{asset_name}}</td></tr>",
                "<tr><td style=\"padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;\">拦截命令</td><td style=\"padding:6px 10px;border:1px solid #e2e8f0;font-family:monospace;color:#b91c1c;\">{{command}}</td></tr>",
                "<tr><td style=\"padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;\">处置动作</td><td style=\"padding:6px 10px;border:1px solid #e2e8f0;\">{{action}}</td></tr>",
                "<tr><td style=\"padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;\">发生时间</td><td style=\"padding:6px 10px;border:1px solid #e2e8f0;\">{{occurred_at}}</td></tr>",
                "</table></div>"
            ),
            content_format: "HTML",
            available_vars: json!([
                {"var": "site_name", "label": "站点名称"},
                {"var": "username", "label": "操作用户"},
                {"var": "client_ip", "label": "来源 IP"},
                {"var": "asset_name", "label": "目标资产"},
                {"var": "command", "label": "拦截命令"},
                {"var": "action", "label": "处置动作"},
                {"var": "occurred_at", "label": "发生时间"}
            ]),
        },
        BuiltinTemplateSpec {
            code: NOTIFY_TPL_LOGIN_ALERT,
            locale: DEFAULT_NOTIFY_LOCALE,
            name: "异常登录告警放行通知",
            category: "SECURITY",
            subject_tpl: "[{{site_name}}] 异常登录告警：{{username}}（{{client_ip}}）",
            body_tpl: concat!(
                "<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.7;color:#0f172a;\">",
                "<h3 style=\"margin:0 0 12px;color:#d97706;\">检测到异常登录安全告警</h3>",
                "<p>用户 <b>{{username}}</b> 从 <code>{{client_ip}}</code> 通过 {{channel}} 登录，触发告警策略并已放行：</p>",
                "<p><b>策略详情：</b>{{detail}}</p>",
                "<p style=\"color:#64748b;font-size:12px;\">发生时间：{{occurred_at}}</p></div>"
            ),
            content_format: "HTML",
            available_vars: json!([
                {"var": "site_name", "label": "站点名称"},
                {"var": "username", "label": "登录用户"},
                {"var": "client_ip", "label": "来源 IP"},
                {"var": "channel", "label": "登录渠道"},
                {"var": "detail", "label": "命中策略详情"},
                {"var": "occurred_at", "label": "发生时间"}
            ]),
        },
        BuiltinTemplateSpec {
            code: NOTIFY_TPL_USER_LOCKED,
            locale: DEFAULT_NOTIFY_LOCALE,
            name: "账号登录连续失败锁定告警",
            category: "SECURITY",
            subject_tpl: "[{{site_name}}] 账号已自动锁定：{{username}}",
            body_tpl: concat!(
                "<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.7;color:#0f172a;\">",
                "<h3 style=\"margin:0 0 12px;color:#dc2626;\">账号触发防爆破自动锁定</h3>",
                "<p>账号 <b>{{username}}</b> 来自 <code>{{client_ip}}</code> 连续认证失败 <b>{{failed_attempts}}</b> 次，系统已自动锁定 <b>{{lock_duration_mins}} 分钟</b>。</p>",
                "<p>如确认非本人操作，请及时核查来源 IP 并加强防护；如需提前解锁，请前往「用户与部门」操作。</p>",
                "<p style=\"color:#64748b;font-size:12px;\">发生时间：{{occurred_at}}</p></div>"
            ),
            content_format: "HTML",
            available_vars: json!([
                {"var": "site_name", "label": "站点名称"},
                {"var": "username", "label": "被锁定账号"},
                {"var": "client_ip", "label": "来源 IP"},
                {"var": "failed_attempts", "label": "连续失败次数"},
                {"var": "lock_duration_mins", "label": "锁定时长（分钟）"},
                {"var": "occurred_at", "label": "发生时间"}
            ]),
        },
        BuiltinTemplateSpec {
            code: NOTIFY_TPL_BACKUP_FAILED,
            locale: DEFAULT_NOTIFY_LOCALE,
            name: "定时自动备份失败告警",
            category: "OPS",
            subject_tpl: "[{{site_name}}] 定时自动备份执行失败",
            body_tpl: concat!(
                "<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.7;color:#0f172a;\">",
                "<h3 style=\"margin:0 0 12px;color:#dc2626;\">系统定时自动备份失败</h3>",
                "<p>定时自动备份任务未能完成，请及时检查磁盘空间与数据库连接：</p>",
                "<p style=\"padding:8px 12px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;font-family:monospace;font-size:12px;color:#991b1b;\">{{error_message}}</p>",
                "<p style=\"color:#64748b;font-size:12px;\">发生时间：{{occurred_at}}</p></div>"
            ),
            content_format: "HTML",
            available_vars: json!([
                {"var": "site_name", "label": "站点名称"},
                {"var": "error_message", "label": "失败原因"},
                {"var": "occurred_at", "label": "发生时间"}
            ]),
        },
        BuiltinTemplateSpec {
            code: NOTIFY_TPL_ASSET_OFFLINE,
            locale: DEFAULT_NOTIFY_LOCALE,
            name: "资产健康巡检离线告警",
            category: "OPS",
            subject_tpl: "[{{site_name}}] 主机离线告警：新增 {{offline_count}} 台资产不可达",
            body_tpl: concat!(
                "<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.7;color:#0f172a;\">",
                "<h3 style=\"margin:0 0 12px;color:#d97706;\">资产健康巡检发现新增离线主机</h3>",
                "<p>本轮定时巡检发现 <b>{{offline_count}}</b> 台原本在线的主机变为离线状态：</p>",
                "<p style=\"padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;font-family:monospace;font-size:12px;\">{{offline_assets}}</p>",
                "<p style=\"color:#64748b;font-size:12px;\">巡检时间：{{occurred_at}}</p></div>"
            ),
            content_format: "HTML",
            available_vars: json!([
                {"var": "site_name", "label": "站点名称"},
                {"var": "offline_count", "label": "新增离线数"},
                {"var": "offline_assets", "label": "离线主机清单"},
                {"var": "occurred_at", "label": "巡检时间"}
            ]),
        },
    ]
}

/// 启动时幂等初始化系统内置通知模板（已存在则跳过，绝不覆盖管理员自定义文案）。
pub async fn ensure_builtin_templates(pool: &PgPool) -> Result<(), sqlx::Error> {
    for tpl in builtin_templates() {
        sqlx::query(
            r#"
            INSERT INTO tb_sys_notify_templates (
                id, template_code, locale, template_name, category, channel_type,
                subject_tpl, body_tpl, content_format, available_vars, is_enabled, is_builtin
            ) VALUES ($1, $2, $3, $4, $5, 'EMAIL', $6, $7, $8, $9, TRUE, TRUE)
            ON CONFLICT (template_code, locale) DO NOTHING
            "#,
        )
        .bind(Uuid::now_v7())
        .bind(tpl.code)
        .bind(tpl.locale)
        .bind(tpl.name)
        .bind(tpl.category)
        .bind(tpl.subject_tpl)
        .bind(tpl.body_tpl)
        .bind(tpl.content_format)
        .bind(tpl.available_vars)
        .execute(pool)
        .await?;
    }
    Ok(())
}

pub async fn load_smtp_config(pool: &PgPool) -> SmtpStoredConfig {
    let row: Option<(Value,)> = sqlx::query_as(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_SMTP_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    row.and_then(|(v,)| serde_json::from_value::<SmtpStoredConfig>(v).ok())
        .unwrap_or_default()
}

async fn load_site_name(pool: &PgPool) -> String {
    sqlx::query_as::<_, (Value,)>(
        "SELECT value_json FROM tb_sys_settings WHERE setting_key = $1",
    )
    .bind(SETTING_SITE_CONFIG)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
    .and_then(|(v,)| v.get("site_name").and_then(Value::as_str).map(str::to_owned))
    .filter(|s| !s.trim().is_empty())
    .unwrap_or_else(|| "HopFort".to_owned())
}

fn escape_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

/// 单遍扫描渲染 `{{var}}` 模板占位符（杜绝二次模板注入；HTML 模式下自动对变量值做实体转义）。
pub fn render_template(tpl: &str, vars: &HashMap<String, String>, html_escape: bool) -> String {
    let mut out = String::with_capacity(tpl.len());
    let mut rest = tpl;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after_open = &rest[start + 2..];
        if let Some(end) = after_open.find("}}") {
            let key = after_open[..end].trim();
            if let Some(val) = vars.get(key) {
                if html_escape {
                    out.push_str(&escape_html(val));
                } else {
                    out.push_str(val);
                }
            } else {
                out.push_str("{{");
                out.push_str(&after_open[..end]);
                out.push_str("}}");
            }
            rest = &after_open[end + 2..];
        } else {
            out.push_str("{{");
            rest = after_open;
        }
    }
    out.push_str(rest);
    out
}

pub fn parse_email_list(raw: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for token in raw.split([',', ';', '\n', '\r']) {
        let addr = token.trim();
        if addr.is_empty() || addr.parse::<lettre::Address>().is_err() {
            continue;
        }
        let lower = addr.to_ascii_lowercase();
        if seen.insert(lower) {
            out.push(addr.to_owned());
        }
    }
    out
}

/// 合并全局与模板专属收件人（`APPEND` 取去重并集，`OVERRIDE` 仅发专属）。
pub fn resolve_recipients(global_raw: &str, extra_raw: &str, mode: &str) -> Vec<String> {
    if mode.eq_ignore_ascii_case("OVERRIDE") {
        return parse_email_list(extra_raw);
    }
    let combined = format!("{global_raw}\n{extra_raw}");
    parse_email_list(&combined)
}

async fn build_smtp_transport(
    state: &AppState,
    cfg: &SmtpStoredConfig,
) -> Result<AsyncSmtpTransport<Tokio1Executor>, String> {
    let host = cfg.host.trim();
    if host.is_empty() {
        return Err("SMTP 服务器地址未配置".to_owned());
    }

    let mut builder = match cfg.security.to_ascii_uppercase().as_str() {
        "SSL" => {
            let tls_params = TlsParameters::new(host.to_owned())
                .map_err(|e| format!("初始化 SMTP SSL/TLS 参数失败: {e}"))?;
            AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host)
                .port(cfg.port)
                .tls(Tls::Wrapper(tls_params))
        }
        "NONE" => AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host)
            .port(cfg.port)
            .tls(Tls::None),
        _ => {
            let tls_params = TlsParameters::new(host.to_owned())
                .map_err(|e| format!("初始化 SMTP STARTTLS 参数失败: {e}"))?;
            AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host)
                .port(cfg.port)
                .tls(Tls::Required(tls_params))
        }
    };

    builder = builder.timeout(Some(Duration::from_secs(12)));

    if !cfg.username.trim().is_empty() {
        let pwd = if let Some(b64) = cfg.password_enc_b64.as_deref().filter(|s| !s.is_empty()) {
            let cipher_bytes = B64
                .decode(b64)
                .map_err(|_| "SMTP 密码密文损坏，请重新保存".to_owned())?;
            let plain = state
                .cipher
                .open_compact(&cipher_bytes)
                .map_err(|_| "SMTP 密码解密失败".to_owned())?;
            String::from_utf8(plain.to_vec()).map_err(|_| "SMTP 密码编码无效".to_owned())?
        } else {
            String::new()
        };
        builder = builder.credentials(Credentials::new(cfg.username.trim().to_owned(), pwd));
    }

    Ok(builder.build())
}

async fn send_email_batch(
    state: &AppState,
    cfg: &SmtpStoredConfig,
    recipients: &[String],
    subject: &str,
    body: &str,
    is_html: bool,
) -> Result<(), String> {
    if recipients.is_empty() {
        return Err("收件人邮箱列表为空".to_owned());
    }
    let from_addr = cfg.from_email.trim();
    if from_addr.is_empty() {
        return Err("发件人邮箱地址未配置".to_owned());
    }
    let clean_from_name: String = cfg
        .from_name
        .trim()
        .chars()
        .filter(|c| *c != '\r' && *c != '\n')
        .collect();
    let from_mb: Mailbox = if clean_from_name.is_empty() {
        from_addr
            .parse()
            .map_err(|e| format!("发件人邮箱格式无效: {e}"))?
    } else {
        Mailbox::new(
            Some(clean_from_name),
            from_addr
                .parse()
                .map_err(|e| format!("发件人邮箱格式无效: {e}"))?,
        )
    };

    let clean_subject: String = subject
        .chars()
        .filter(|c| *c != '\r' && *c != '\n')
        .collect();
    let transport = build_smtp_transport(state, cfg).await?;
    let content_type = if is_html {
        ContentType::TEXT_HTML
    } else {
        ContentType::TEXT_PLAIN
    };

    let mut last_err: Option<String> = None;
    for to in recipients {
        let to_mb: Mailbox = match to.parse() {
            Ok(m) => m,
            Err(e) => {
                last_err = Some(format!("收件人 {to} 格式无效: {e}"));
                continue;
            }
        };
        let msg = Message::builder()
            .from(from_mb.clone())
            .to(to_mb)
            .subject(&clean_subject)
            .singlepart(SinglePart::builder().header(content_type.clone()).body(body.to_owned()))
            .map_err(|e| format!("构造邮件失败: {e}"))?;

        if let Err(e) = transport.send(msg).await {
            last_err = Some(format!("发送至 {to} 失败: {e}"));
        }
    }

    if let Some(err) = last_err {
        Err(err)
    } else {
        Ok(())
    }
}

/// 同步发送一封测试邮件，用于管理员在界面即刻验证 SMTP 连通性与授权码。
pub async fn send_test_email(state: &AppState, to_email: &str) -> ApiResult<()> {
    let target = to_email.trim();
    if target.is_empty() || target.parse::<lettre::Address>().is_err() {
        return Err(ApiError(AppError::Validation(
            "请输入有效的测试收件人邮箱地址".to_owned(),
        )));
    }
    let cfg = load_smtp_config(&state.pool).await;
    if cfg.host.trim().is_empty() || cfg.from_email.trim().is_empty() {
        return Err(ApiError(AppError::Validation(
            "请先填写并保存 SMTP 服务器地址与发件人邮箱".to_owned(),
        )));
    }
    let site_name = load_site_name(&state.pool).await;
    let safe_site_name = escape_html(&site_name);
    let now_str = Utc::now().format("%Y-%m-%d %H:%M:%S UTC").to_string();
    let subject = format!("[{site_name}] SMTP 邮件通知连通性测试");
    let body = format!(
        "<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.7;color:#0f172a;\">\
         <h3 style=\"margin:0 0 10px;color:#2563eb;\">{safe_site_name} 邮件通知测试成功</h3>\
         <p>如果您收到这封邮件，说明 HopFort 的 SMTP 发信配置已验证通过，后续告警将按通知模板自动发送。</p>\
         <p style=\"color:#64748b;font-size:12px;\">发送时间：{now_str}</p></div>"
    );

    send_email_batch(state, &cfg, &[target.to_owned()], &subject, &body, true)
        .await
        .map_err(|e| ApiError(AppError::Validation(e)))
}

/// 异步触发系统告警邮件通知（绝不阻塞主业务链路，未开启 SMTP 或模板停用时静默跳过）。
pub fn dispatch_notification(
    state: AppState,
    template_code: &'static str,
    mut vars: HashMap<String, String>,
) {
    tokio::spawn(async move {
        let smtp = load_smtp_config(&state.pool).await;
        if !smtp.enabled || smtp.host.trim().is_empty() || smtp.from_email.trim().is_empty() {
            return;
        }

        type TplRow = (String, String, String, String, String, bool);
        let row: Option<TplRow> = sqlx::query_as(
            r#"
            SELECT subject_tpl, body_tpl, content_format, extra_recipients, recipient_mode, is_enabled
            FROM tb_sys_notify_templates
            WHERE template_code = $1 AND locale = $2
            "#,
        )
        .bind(template_code)
        .bind(DEFAULT_NOTIFY_LOCALE)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten();

        let Some((subject_tpl, body_tpl, content_format, extra_recipients, recipient_mode, is_enabled)) =
            row
        else {
            return;
        };
        if !is_enabled {
            return;
        }

        let recipients = resolve_recipients(
            &smtp.global_recipients,
            &extra_recipients,
            &recipient_mode,
        );
        if recipients.is_empty() {
            return;
        }

        if !vars.contains_key("site_name") {
            vars.insert("site_name".to_owned(), load_site_name(&state.pool).await);
        }
        if !vars.contains_key("occurred_at") {
            vars.insert(
                "occurred_at".to_owned(),
                Utc::now().format("%Y-%m-%d %H:%M:%S UTC").to_string(),
            );
        }

        let is_html = content_format.eq_ignore_ascii_case("HTML");
        let subject = render_template(&subject_tpl, &vars, false);
        let body = render_template(&body_tpl, &vars, is_html);

        match send_email_batch(&state, &smtp, &recipients, &subject, &body, is_html).await {
            Ok(()) => {
                info!(template_code, recipients = recipients.len(), "alert email dispatched");
            }
            Err(err) => {
                warn!(template_code, error = %err, "failed to dispatch alert email");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_template_prevents_second_order_injection_and_escapes_html() {
        let mut vars = HashMap::new();
        vars.insert("command".to_owned(), "echo {{secret}} <script>alert(1)</script>".to_owned());
        vars.insert("secret".to_owned(), "LEAKED".to_owned());

        let out = render_template("<p>{{command}}</p>", &vars, true);
        assert_eq!(
            out,
            "<p>echo {{secret}} &lt;script&gt;alert(1)&lt;/script&gt;</p>"
        );
    }

    #[test]
    fn resolve_recipients_dedupes_and_validates_addresses() {
        let append = resolve_recipients(
            "ops@example.com, invalid-addr; Admin@Example.com",
            "sec@example.com\nops@example.com",
            "APPEND",
        );
        assert_eq!(
            append,
            vec!["ops@example.com", "Admin@Example.com", "sec@example.com"]
        );

        let override_only = resolve_recipients(
            "ops@example.com",
            "sec@example.com, bad@",
            "OVERRIDE",
        );
        assert_eq!(override_only, vec!["sec@example.com"]);
    }
}

