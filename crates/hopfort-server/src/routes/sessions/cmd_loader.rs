//! 会话目标主机解析、命令审计入库与实时动态命令过滤引擎加载。

use std::collections::{HashMap, HashSet};

use gateway_ssh::{CmdFilterEngine, CmdRuleSpec, SshAuthCredential, SshTargetConfig};
use hopfort_types::{
    AppError, AssetEndpoint, CMD_ACL_ACTION_INHERIT, CMD_ACL_FALLBACK_PRIORITY, CmdAction,
    DEFAULT_SSH_PORT, MatchMode,
};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use uuid::Uuid;
use vault_crypto::EncryptedEnvelope;
use zeroize::Zeroizing;

use crate::error::{ApiError, ApiResult};
use crate::policy_eval::evaluate_session_access;
use crate::state::AppState;

#[derive(Deserialize)]
struct DecryptedVaultPayload {
    secret: SecretString,
    passphrase: Option<SecretString>,
}


pub(crate) async fn persist_text_chunk(
    pool: &sqlx::PgPool,
    session_id: Uuid,
    offset_ms: i32,
    text: &str,
) {
    let _ = sqlx::query(
        "INSERT INTO tb_aud_recording_text_chunks (id, session_id, offset_ms, clean_text) VALUES ($1, $2, $3, $4)",
    )
    .bind(Uuid::now_v7())
    .bind(session_id)
    .bind(offset_ms)
    .bind(text)
    .execute(pool)
    .await;
}

pub(crate) async fn record_command_audit(
    state: &AppState,
    session_id: Uuid,
    cmd_text: &str,
    verdict: &gateway_ssh::CmdVerdict,
    offset_ms: i32,
) {
    let action_str = match verdict.action {
        CmdAction::Allow => "ALLOW",
        CmdAction::Alert => "ALERT",
        CmdAction::Confirm => "CONFIRM",
        CmdAction::Reject => "REJECT",
        CmdAction::Terminate => "TERMINATE",
    };
    let _ = sqlx::query(
        "INSERT INTO tb_aud_commands (id, session_id, command_text, cmd_action, matched_rule_id, offset_ms) VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(Uuid::now_v7())
    .bind(session_id)
    .bind(cmd_text)
    .bind(action_str)
    .bind(verdict.matched_rule_id)
    .bind(offset_ms)
    .execute(&state.pool)
    .await;

    if matches!(verdict.action, CmdAction::Reject | CmdAction::Terminate)
        && let Ok(Some((username, client_ip, asset_name))) =
            sqlx::query_as::<_, (String, String, String)>(
                "SELECT username, host(client_ip), asset_name FROM tb_aud_sessions WHERE id = $1",
            )
            .bind(session_id)
            .fetch_optional(&state.pool)
            .await
    {
        let action_cn = if verdict.action == CmdAction::Terminate {
            "阻断并踢线"
        } else {
            "阻断拦截"
        };
        crate::notify::dispatch_notification(
            state.clone(),
            hopfort_types::NOTIFY_TPL_CMD_BLOCKED,
            std::collections::HashMap::from([
                ("username".to_owned(), username),
                ("client_ip".to_owned(), client_ip),
                ("asset_name".to_owned(), asset_name),
                ("command".to_owned(), cmd_text.to_owned()),
                ("action".to_owned(), action_cn.to_owned()),
            ]),
        );
    }
}

pub(crate) async fn resolve_ssh_target(
    state: &AppState,
    asset_id: Uuid,
    account_name: &str,
) -> ApiResult<(String, SshTargetConfig)> {
    let asset_row: Option<(String, String, serde_json::Value)> =
        sqlx::query_as("SELECT asset_name, address, endpoints FROM tb_assets WHERE id = $1")
            .bind(asset_id)
            .fetch_optional(&state.pool)
            .await?;
    let Some((asset_name, address, endpoints_json)) = asset_row else {
        return Err(ApiError(AppError::NotFound("目标资产不存在".to_owned())));
    };
    let endpoints: Vec<AssetEndpoint> = serde_json::from_value(endpoints_json).unwrap_or_default();
    let port = endpoints
        .iter()
        .find(|e| e.protocol == hopfort_types::ProtocolType::Ssh)
        .map(|e| e.port)
        .unwrap_or(DEFAULT_SSH_PORT);

    let acc_row: Option<(String, String, Option<Uuid>)> = if account_name.trim().is_empty()
        || account_name.trim() == "*"
    {
        sqlx::query_as(
            "SELECT account_name, account_mode, credential_id FROM tb_asset_accounts WHERE asset_id = $1 ORDER BY account_name ASC LIMIT 1",
        )
        .bind(asset_id)
        .fetch_optional(&state.pool)
        .await?
    } else {
        sqlx::query_as(
            "SELECT account_name, account_mode, credential_id FROM tb_asset_accounts WHERE asset_id = $1 AND account_name = $2",
        )
        .bind(asset_id)
        .bind(account_name)
        .fetch_optional(&state.pool)
        .await?
    };
    let Some((resolved_account_name, mode, cred_id_opt)) = acc_row else {
        return Err(ApiError(AppError::NotFound(
            "目标资产未绑定该登录账号".to_owned(),
        )));
    };
    if mode != "MANAGED" {
        return Err(ApiError(AppError::Validation(
            "当前仅托管账号支持自动代填连接".to_owned(),
        )));
    }
    let Some(cred_id) = cred_id_opt else {
        return Err(ApiError(AppError::Internal(
            "托管账号缺少关联凭据".to_owned(),
        )));
    };

    type RawCred = (String, bool, Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>);
    let cred_row: Option<RawCred> = sqlx::query_as(
        "SELECT cred_type, is_enabled, encrypted_dek, dek_nonce, ciphertext, payload_nonce FROM tb_vault_credentials WHERE id = $1",
    )
    .bind(cred_id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((cred_type, is_enabled, encrypted_dek, dek_nonce, ciphertext, payload_nonce)) =
        cred_row
    else {
        return Err(ApiError(AppError::NotFound("关联凭据不存在".to_owned())));
    };
    if !is_enabled {
        return Err(ApiError(AppError::Forbidden(
            "该托管凭据已停用，请联系管理员启用或更换凭据".to_owned(),
        )));
    }

    let decrypted = state.cipher.decrypt(&EncryptedEnvelope {
        encrypted_dek,
        dek_nonce,
        ciphertext,
        payload_nonce,
    })?;
    let payload: DecryptedVaultPayload = serde_json::from_slice(&decrypted)
        .map_err(|_| ApiError(AppError::Internal("凭据载荷损坏".to_owned())))?;

    let credential = if cred_type == "SSH_KEY" {
        SshAuthCredential::PrivateKey {
            pem: Zeroizing::new(payload.secret.expose_secret().to_owned()),
            passphrase: payload
                .passphrase
                .map(|p| Zeroizing::new(p.expose_secret().to_owned())),
        }
    } else {
        SshAuthCredential::Password(Zeroizing::new(payload.secret.expose_secret().to_owned()))
    };

    Ok((
        asset_name,
        SshTargetConfig {
            host: address,
            port,
            username: resolved_account_name,
            credential,
        },
    ))
}

/// 按会话上下文（用户 + 主机 + 账号）编译分级命令过滤引擎：
/// 1. 匹配命中的「分级管控策略 (tb_pol_cmd_acls)」按各自优先级 (P1~P100) 与策略级动作覆盖装入；
/// 2. 所有已启用的「全局红线」与授权策略直接绑定的命令组按兜底优先级 P80 装入（高优先级策略可优雅豁免或降级）。
pub(crate) async fn load_cmd_filter_for_context(
    state: &AppState,
    user_id: Uuid,
    asset_id: Uuid,
    account_name: &str,
    policy_group_ids: &[Uuid],
) -> ApiResult<(CmdFilterEngine, usize)> {
    // 1. 解析用户部门路径、用户组、资产分组路径
    let user_dept_path: HashSet<Uuid> = sqlx::query_as::<_, (Vec<Uuid>,)>(
        "SELECT d.path_ids FROM tb_iam_users u JOIN tb_iam_depts d ON d.id = u.dept_id WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await?
    .map(|(p,)| p.into_iter().collect())
    .unwrap_or_default();

    let user_group_ids: HashSet<Uuid> =
        sqlx::query_as::<_, (Uuid,)>("SELECT group_id FROM tb_iam_user_groups WHERE user_id = $1")
            .bind(user_id)
            .fetch_all(&state.pool)
            .await?
            .into_iter()
            .map(|(g,)| g)
            .collect();

    let asset_group_path: HashSet<Uuid> = sqlx::query_as::<_, (Vec<Uuid>,)>(
        "SELECT g.path_ids FROM tb_assets a JOIN tb_asset_groups g ON g.id = a.group_id WHERE a.id = $1",
    )
    .bind(asset_id)
    .fetch_optional(&state.pool)
    .await?
    .map(|(p,)| p.into_iter().collect())
    .unwrap_or_default();

    // 2. 加载所有已启用的分级管控策略，筛出命中当前上下文的 ACL
    type RawCmdAcl = (
        String,
        i32,
        String,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        String,
        Vec<Uuid>,
        Vec<Uuid>,
        String,
        Vec<String>,
        Vec<Uuid>,
        String,
    );
    let acl_rows: Vec<RawCmdAcl> = sqlx::query_as(
        r#"
        SELECT acl_name, priority, subject_mode, subject_user_ids, subject_group_ids, subject_dept_ids,
               target_mode, target_asset_ids, target_asset_group_ids,
               account_mode, allowed_account_names, cmd_rule_group_ids, override_action
        FROM tb_pol_cmd_acls
        WHERE is_enabled = TRUE
        ORDER BY priority ASC, created_at ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let mut matched_acls: Vec<(String, i32, String, Vec<Uuid>)> = Vec::new();
    let mut needed_group_ids: HashSet<Uuid> = policy_group_ids.iter().copied().collect();

    for (
        acl_name,
        priority,
        subject_mode,
        sub_users,
        sub_groups,
        sub_depts,
        target_mode,
        tgt_assets,
        tgt_groups,
        account_mode,
        allowed_accounts,
        group_ids,
        override_action,
    ) in acl_rows
    {
        if group_ids.is_empty() {
            continue;
        }
        let subject_hit = subject_mode == "ALL"
            || sub_users.contains(&user_id)
            || sub_groups.iter().any(|g| user_group_ids.contains(g))
            || sub_depts.iter().any(|d| user_dept_path.contains(d));
        if !subject_hit {
            continue;
        }
        let target_hit = target_mode == "ALL"
            || tgt_assets.contains(&asset_id)
            || tgt_groups.iter().any(|g| asset_group_path.contains(g));
        if !target_hit {
            continue;
        }
        let account_hit = account_mode == "ALL"
            || allowed_accounts
                .iter()
                .any(|a| a == "*" || a == account_name);
        if !account_hit {
            continue;
        }
        for &gid in &group_ids {
            needed_group_ids.insert(gid);
        }
        matched_acls.push((acl_name, priority, override_action, group_ids));
    }

    // 3. 一次性批量查出所有关联命令组 + 全局红线命令组的规则
    let needed_vec: Vec<Uuid> = needed_group_ids.into_iter().collect();
    type RawRuleRow = (Uuid, Uuid, String, String, String, String, String, String, bool);
    let rule_rows: Vec<RawRuleRow> = sqlx::query_as(
        r#"
        SELECT r.id, r.group_id, g.rule_group_name, g.scope_mode,
               r.match_mode, r.pattern, r.cmd_action, r.hint_message, r.ignore_case
        FROM tb_pol_cmd_rules r
        JOIN tb_pol_cmd_rule_groups g ON g.id = r.group_id
        WHERE g.is_enabled = TRUE
          AND (g.scope_mode = 'GLOBAL' OR r.group_id = ANY($1))
        "#,
    )
    .bind(&needed_vec)
    .fetch_all(&state.pool)
    .await?;

    let mut rules_by_group: HashMap<Uuid, Vec<&RawRuleRow>> = HashMap::new();
    for row in &rule_rows {
        rules_by_group.entry(row.1).or_default().push(row);
    }

    let parse_mode = |m: &str| match m {
        "PREFIX" => MatchMode::Prefix,
        "EXACT" => MatchMode::Exact,
        _ => MatchMode::Regex,
    };
    let parse_act = |a: &str| match a {
        "ALLOW" => CmdAction::Allow,
        "ALERT" => CmdAction::Alert,
        "CONFIRM" => CmdAction::Confirm,
        "TERMINATE" => CmdAction::Terminate,
        _ => CmdAction::Reject,
    };

    let mut specs: Vec<CmdRuleSpec> = Vec::new();

    // 3a. 装入命中的分级管控策略规则（带精确优先级与策略动作覆盖）
    for (acl_name, priority, override_action, group_ids) in matched_acls {
        for gid in group_ids {
            if let Some(group_rules) = rules_by_group.get(&gid) {
                for r in group_rules {
                    let effective_action = if override_action == CMD_ACL_ACTION_INHERIT {
                        parse_act(&r.6)
                    } else {
                        parse_act(&override_action)
                    };
                    specs.push(CmdRuleSpec {
                        id: r.0,
                        match_mode: parse_mode(&r.4),
                        pattern: r.5.clone(),
                        cmd_action: effective_action,
                        hint_message: r.7.clone(),
                        ignore_case: r.8,
                        priority,
                        acl_name: Some(acl_name.clone()),
                    });
                }
            }
        }
    }

    // 3b. 装入全局红线与授权策略直接绑定的兜底规则（P80，可被 P1~P79 高优先级策略覆盖）
    let policy_set: HashSet<Uuid> = policy_group_ids.iter().copied().collect();
    for r in &rule_rows {
        if r.3 == "GLOBAL" || policy_set.contains(&r.1) {
            specs.push(CmdRuleSpec {
                id: r.0,
                match_mode: parse_mode(&r.4),
                pattern: r.5.clone(),
                cmd_action: parse_act(&r.6),
                hint_message: r.7.clone(),
                ignore_case: r.8,
                priority: CMD_ACL_FALLBACK_PRIORITY,
                acl_name: Some(if r.3 == "GLOBAL" {
                    format!("全局红线 · {}", r.2)
                } else {
                    format!("策略绑定 · {}", r.2)
                }),
            });
        }
    }

    let count = specs.len();
    let engine = CmdFilterEngine::compile(&specs)
        .map_err(|e| ApiError(AppError::Internal(e.to_string())))?;
    Ok((engine, count))
}

/// 当全局规则版本号变更时，按需为活跃 SSH 会话热刷新高危命令过滤引擎（无变更时仅 1 次原子读，零开销）。
pub(crate) async fn refresh_cmd_filter_if_stale(
    state: &AppState,
    user_id: Uuid,
    asset_id: Uuid,
    account_name: &str,
    loaded_version: &mut u64,
    filter_engine: &mut CmdFilterEngine,
) {
    let latest = state.current_cmd_filter_version();
    if latest == *loaded_version {
        return;
    }
    let group_ids = match evaluate_session_access(&state.pool, user_id, asset_id, account_name)
        .await
    {
        Ok(Some(grant)) => grant.cmd_rule_group_ids,
        Ok(None) => Vec::new(),
        Err(_) => return,
    };
    if let Ok((reloaded, _)) =
        load_cmd_filter_for_context(state, user_id, asset_id, account_name, &group_ids).await
    {
        *filter_engine = reloaded;
        *loaded_version = latest;
    }
}

// ============================================================================
// Web SFTP 文件管理接口（受 EffectiveCapabilities 约束并全量审计）
// ============================================================================

