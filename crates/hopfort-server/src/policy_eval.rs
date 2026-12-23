//! 五元组资源授权求值器与权限反查（支持用户/组/部门子树、资产/分组子树与能力合并）。

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};
use hopfort_types::{AssetEndpoint, EffectiveCapabilities, ProtocolType};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::error::ApiResult;

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct PolicyRow {
    pub id: Uuid,
    pub policy_name: String,
    pub subject_user_ids: Vec<Uuid>,
    pub subject_group_ids: Vec<Uuid>,
    pub subject_dept_ids: Vec<Uuid>,
    pub target_asset_ids: Vec<Uuid>,
    pub target_asset_group_ids: Vec<Uuid>,
    pub allowed_account_names: Vec<String>,
    pub capabilities: EffectiveCapabilities,
    pub cmd_rule_group_ids: Vec<Uuid>,
    pub valid_from: DateTime<Utc>,
    pub valid_until: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UserAssetGrant {
    pub asset_id: Uuid,
    pub group_id: Uuid,
    pub asset_name: String,
    pub address: String,
    pub os_type: String,
    pub protocol: String,
    pub icon: Option<String>,
    pub allowed_accounts: Vec<String>,
    pub capabilities: EffectiveCapabilities,
    pub policy_names: Vec<String>,
    pub hard_deadline: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct AssetUserGrant {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub allowed_accounts: Vec<String>,
    pub capabilities: EffectiveCapabilities,
    pub policy_names: Vec<String>,
}

/// 合并两条策略的协议能力（正向能力取逻辑或，最大文件传输上限取较大值，0 表示不限）。
pub fn merge_capabilities(
    base: &EffectiveCapabilities,
    incoming: &EffectiveCapabilities,
) -> EffectiveCapabilities {
    let max_transfer_file_bytes =
        if base.max_transfer_file_bytes == 0 || incoming.max_transfer_file_bytes == 0 {
            0
        } else {
            base.max_transfer_file_bytes
                .max(incoming.max_transfer_file_bytes)
        };

    EffectiveCapabilities {
        ssh_shell: base.ssh_shell || incoming.ssh_shell,
        sftp_upload: base.sftp_upload || incoming.sftp_upload,
        sftp_download: base.sftp_download || incoming.sftp_download,
        sftp_delete_rename: base.sftp_delete_rename || incoming.sftp_delete_rename,
        max_transfer_file_bytes,
        ssh_port_forwarding: base.ssh_port_forwarding || incoming.ssh_port_forwarding,
        rdp_clipboard_up: base.rdp_clipboard_up || incoming.rdp_clipboard_up,
        rdp_clipboard_down: base.rdp_clipboard_down || incoming.rdp_clipboard_down,
        rdp_file_upload: base.rdp_file_upload || incoming.rdp_file_upload,
        rdp_file_download: base.rdp_file_download || incoming.rdp_file_download,
        rdp_readonly_input: base.rdp_readonly_input && incoming.rdp_readonly_input,
    }
}

pub fn subject_matches(
    policy: &PolicyRow,
    user_id: Uuid,
    user_group_ids: &HashSet<Uuid>,
    user_dept_path: &HashSet<Uuid>,
) -> bool {
    policy.subject_user_ids.contains(&user_id)
        || policy
            .subject_group_ids
            .iter()
            .any(|g| user_group_ids.contains(g))
        || policy
            .subject_dept_ids
            .iter()
            .any(|d| user_dept_path.contains(d))
}

pub fn target_matches(
    policy: &PolicyRow,
    asset_id: Uuid,
    asset_group_path: &HashSet<Uuid>,
) -> bool {
    policy.target_asset_ids.contains(&asset_id)
        || policy
            .target_asset_group_ids
            .iter()
            .any(|g| asset_group_path.contains(g))
}

async fn load_active_policies(pool: &PgPool, now: DateTime<Utc>) -> ApiResult<Vec<PolicyRow>> {
    type RawPolicyRow = (
        Uuid,
        String,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<Uuid>,
        Vec<String>,
        serde_json::Value,
        Vec<Uuid>,
        DateTime<Utc>,
        Option<DateTime<Utc>>,
    );

    let rows: Vec<RawPolicyRow> = sqlx::query_as(
        r#"
        SELECT id, policy_name, subject_user_ids, subject_group_ids, subject_dept_ids,
               target_asset_ids, target_asset_group_ids, allowed_account_names,
               capabilities, cmd_rule_group_ids, valid_from, valid_until
        FROM tb_pol_access_policies
        WHERE is_enabled = TRUE
          AND valid_from <= $1
          AND (valid_until IS NULL OR valid_until > $1)
        "#,
    )
    .bind(now)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let caps: EffectiveCapabilities = serde_json::from_value(row.8).unwrap_or_else(|err| {
            tracing::error!(policy_id = %row.0, error = %err, "invalid capabilities json, failing closed");
            EffectiveCapabilities {
                ssh_shell: false,
                sftp_upload: false,
                sftp_download: false,
                sftp_delete_rename: false,
                max_transfer_file_bytes: 0,
                ssh_port_forwarding: false,
                rdp_clipboard_up: false,
                rdp_clipboard_down: false,
                rdp_file_upload: false,
                rdp_file_download: false,
                rdp_readonly_input: true,
            }
        });
        out.push(PolicyRow {
            id: row.0,
            policy_name: row.1,
            subject_user_ids: row.2,
            subject_group_ids: row.3,
            subject_dept_ids: row.4,
            target_asset_ids: row.5,
            target_asset_group_ids: row.6,
            allowed_account_names: row.7,
            capabilities: caps,
            cmd_rule_group_ids: row.9,
            valid_from: row.10,
            valid_until: row.11,
        });
    }
    Ok(out)
}

/// 将策略中的允许账号列表（含通配符 `*`）展开为资产在 `tb_asset_accounts` 中真实绑定的账号列表。
fn resolve_allowed_accounts(raw_accounts: &HashSet<String>, bound: &[String]) -> Vec<String> {
    if raw_accounts.contains("*") {
        return bound.to_vec();
    }
    let mut matched: Vec<String> = if bound.is_empty() {
        raw_accounts.iter().cloned().collect()
    } else {
        bound
            .iter()
            .filter(|acc| raw_accounts.contains(*acc))
            .cloned()
            .collect()
    };
    matched.sort();
    matched.dedup();
    matched
}

/// 权限反查：按用户查询其全部可达资产及合并后的生效能力。
pub async fn list_grants_for_user(pool: &PgPool, user_id: Uuid) -> ApiResult<Vec<UserAssetGrant>> {
    let now = Utc::now();

    let user_row: Option<(Uuid, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT dept_id, valid_until FROM tb_iam_users WHERE id = $1 AND user_status = 'ACTIVE'",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    let Some((dept_id, user_valid_until)) = user_row else {
        return Ok(Vec::new());
    };
    if let Some(until) = user_valid_until
        && until <= now
    {
        return Ok(Vec::new());
    }

    let dept_path_row: Option<(Vec<Uuid>,)> =
        sqlx::query_as("SELECT path_ids FROM tb_iam_depts WHERE id = $1")
            .bind(dept_id)
            .fetch_optional(pool)
            .await?;
    let user_dept_path: HashSet<Uuid> = dept_path_row
        .map(|(p,)| p.into_iter().collect())
        .unwrap_or_default();

    let group_rows: Vec<(Uuid,)> =
        sqlx::query_as("SELECT group_id FROM tb_iam_user_groups WHERE user_id = $1")
            .bind(user_id)
            .fetch_all(pool)
            .await?;
    let user_group_ids: HashSet<Uuid> = group_rows.into_iter().map(|(g,)| g).collect();

    let policies = load_active_policies(pool, now).await?;
    let matched_policies: Vec<&PolicyRow> = policies
        .iter()
        .filter(|p| subject_matches(p, user_id, &user_group_ids, &user_dept_path))
        .collect();
    if matched_policies.is_empty() {
        return Ok(Vec::new());
    }

    let group_paths: HashMap<Uuid, HashSet<Uuid>> =
        sqlx::query_as::<_, (Uuid, Vec<Uuid>)>("SELECT id, path_ids FROM tb_asset_groups")
            .fetch_all(pool)
            .await?
            .into_iter()
            .map(|(id, p)| (id, p.into_iter().collect()))
            .collect();

    type AssetRow = (
        Uuid,
        Uuid,
        String,
        String,
        String,
        serde_json::Value,
        serde_json::Value,
    );
    let assets: Vec<AssetRow> = sqlx::query_as(
        "SELECT id, group_id, asset_name, address, os_type, endpoints, tags FROM tb_assets WHERE is_enabled = TRUE ORDER BY sort_order ASC, asset_name ASC",
    )
    .fetch_all(pool)
    .await?;

    let mut bound_accounts_map: HashMap<Uuid, Vec<String>> = HashMap::new();
    for (aid, acc_name) in sqlx::query_as::<_, (Uuid, String)>(
        "SELECT asset_id, account_name FROM tb_asset_accounts ORDER BY account_name ASC",
    )
    .fetch_all(pool)
    .await?
    {
        bound_accounts_map.entry(aid).or_default().push(acc_name);
    }

    let mut grants = Vec::new();
    for (asset_id, group_id, asset_name, address, os_type, endpoints_json, tags_json) in assets {
        let empty = HashSet::new();
        let asset_group_path = group_paths.get(&group_id).unwrap_or(&empty);

        let mut merged_caps: Option<EffectiveCapabilities> = None;
        let mut accounts = HashSet::new();
        let mut policy_names = Vec::new();
        let mut deadline: Option<DateTime<Utc>> = user_valid_until;

        for pol in &matched_policies {
            if !target_matches(pol, asset_id, asset_group_path) {
                continue;
            }
            policy_names.push(pol.policy_name.clone());
            for acc in &pol.allowed_account_names {
                accounts.insert(acc.clone());
            }
            merged_caps = Some(match merged_caps {
                Some(existing) => merge_capabilities(&existing, &pol.capabilities),
                None => pol.capabilities.clone(),
            });
            if let Some(pol_until) = pol.valid_until {
                deadline = Some(match deadline {
                    Some(cur) => cur.min(pol_until),
                    None => pol_until,
                });
            }
        }

        if let Some(capabilities) = merged_caps {
            let bound = bound_accounts_map
                .get(&asset_id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let allowed_accounts = resolve_allowed_accounts(&accounts, bound);
            let endpoints: Vec<AssetEndpoint> =
                serde_json::from_value(endpoints_json).unwrap_or_default();
            let protocol = if endpoints.iter().any(|e| e.protocol == ProtocolType::Rdp) {
                "RDP".to_owned()
            } else if endpoints.iter().any(|e| e.protocol == ProtocolType::Vnc) {
                "VNC".to_owned()
            } else if endpoints.iter().any(|e| e.protocol == ProtocolType::Telnet) {
                "TELNET".to_owned()
            } else {
                "SSH".to_owned()
            };
            let icon = tags_json
                .get("icon")
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            grants.push(UserAssetGrant {
                asset_id,
                group_id,
                asset_name,
                address,
                os_type,
                protocol,
                icon,
                allowed_accounts,
                capabilities,
                policy_names,
                hard_deadline: deadline,
            });
        }
    }

    Ok(grants)
}

/// 权限反查：按资产查询全部有权限访问该资产的用户及来源策略。
pub async fn list_grants_for_asset(
    pool: &PgPool,
    asset_id: Uuid,
) -> ApiResult<Vec<AssetUserGrant>> {
    let now = Utc::now();

    let asset_row: Option<(Uuid,)> =
        sqlx::query_as("SELECT group_id FROM tb_assets WHERE id = $1 AND is_enabled = TRUE")
            .bind(asset_id)
            .fetch_optional(pool)
            .await?;
    let Some((group_id,)) = asset_row else {
        return Ok(Vec::new());
    };

    let group_path_row: Option<(Vec<Uuid>,)> =
        sqlx::query_as("SELECT path_ids FROM tb_asset_groups WHERE id = $1")
            .bind(group_id)
            .fetch_optional(pool)
            .await?;
    let asset_group_path: HashSet<Uuid> = group_path_row
        .map(|(p,)| p.into_iter().collect())
        .unwrap_or_default();

    let policies = load_active_policies(pool, now).await?;
    let matched_policies: Vec<&PolicyRow> = policies
        .iter()
        .filter(|p| target_matches(p, asset_id, &asset_group_path))
        .collect();
    if matched_policies.is_empty() {
        return Ok(Vec::new());
    }

    let dept_paths: HashMap<Uuid, HashSet<Uuid>> =
        sqlx::query_as::<_, (Uuid, Vec<Uuid>)>("SELECT id, path_ids FROM tb_iam_depts")
            .fetch_all(pool)
            .await?
            .into_iter()
            .map(|(id, p)| (id, p.into_iter().collect()))
            .collect();

    let mut user_groups: HashMap<Uuid, HashSet<Uuid>> = HashMap::new();
    for (uid, gid) in
        sqlx::query_as::<_, (Uuid, Uuid)>("SELECT user_id, group_id FROM tb_iam_user_groups")
            .fetch_all(pool)
            .await?
    {
        user_groups.entry(uid).or_default().insert(gid);
    }

    let users: Vec<(Uuid, String, String, Uuid)> = sqlx::query_as(
        r#"
        SELECT id, username, display_name, dept_id
        FROM tb_iam_users
        WHERE user_status = 'ACTIVE'
          AND (valid_until IS NULL OR valid_until > $1)
        ORDER BY username ASC
        "#,
    )
    .bind(now)
    .fetch_all(pool)
    .await?;

    let asset_bound_accounts: Vec<String> = sqlx::query_as::<_, (String,)>(
        "SELECT account_name FROM tb_asset_accounts WHERE asset_id = $1 ORDER BY account_name ASC",
    )
    .bind(asset_id)
    .fetch_all(pool)
    .await?
    .into_iter()
    .map(|(a,)| a)
    .collect();

    let mut grants = Vec::new();
    for (user_id, username, display_name, dept_id) in users {
        let empty = HashSet::new();
        let u_groups = user_groups.get(&user_id).unwrap_or(&empty);
        let u_dept_path = dept_paths.get(&dept_id).unwrap_or(&empty);

        let mut merged_caps: Option<EffectiveCapabilities> = None;
        let mut accounts = HashSet::new();
        let mut policy_names = Vec::new();

        for pol in &matched_policies {
            if !subject_matches(pol, user_id, u_groups, u_dept_path) {
                continue;
            }
            policy_names.push(pol.policy_name.clone());
            for acc in &pol.allowed_account_names {
                accounts.insert(acc.clone());
            }
            merged_caps = Some(match merged_caps {
                Some(existing) => merge_capabilities(&existing, &pol.capabilities),
                None => pol.capabilities.clone(),
            });
        }

        if let Some(capabilities) = merged_caps {
            let allowed_accounts = resolve_allowed_accounts(&accounts, &asset_bound_accounts);
            grants.push(AssetUserGrant {
                user_id,
                username,
                display_name,
                allowed_accounts,
                capabilities,
                policy_names,
            });
        }
    }

    Ok(grants)
}

#[derive(Debug, Clone)]
pub struct SessionAccessGrant {
    pub capabilities: EffectiveCapabilities,
    pub cmd_rule_group_ids: Vec<Uuid>,
    pub hard_deadline: Option<DateTime<Utc>>,
}

/// 精确求值：指定用户使用指定目标账号连接指定资产时是否放行，并返回合并能力、规则组与硬截止时间。
pub async fn evaluate_session_access(
    pool: &PgPool,
    user_id: Uuid,
    asset_id: Uuid,
    account_name: &str,
) -> ApiResult<Option<SessionAccessGrant>> {
    let account_name = account_name.trim();
    // 禁止客户端直接传入空账号或通配符字面量 "*"（"*" 仅允许作为策略配置侧通配符）
    if account_name.is_empty() || account_name == "*" {
        return Ok(None);
    }
    let now = Utc::now();

    let user_row: Option<(Uuid, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT dept_id, valid_until FROM tb_iam_users WHERE id = $1 AND user_status = 'ACTIVE'",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;
    let Some((dept_id, user_valid_until)) = user_row else {
        return Ok(None);
    };
    if let Some(until) = user_valid_until
        && until <= now
    {
        return Ok(None);
    }

    let asset_row: Option<(Uuid,)> =
        sqlx::query_as("SELECT group_id FROM tb_assets WHERE id = $1 AND is_enabled = TRUE")
            .bind(asset_id)
            .fetch_optional(pool)
            .await?;
    let Some((asset_group_id,)) = asset_row else {
        return Ok(None);
    };

    let user_dept_path: HashSet<Uuid> =
        sqlx::query_as::<_, (Vec<Uuid>,)>("SELECT path_ids FROM tb_iam_depts WHERE id = $1")
            .bind(dept_id)
            .fetch_optional(pool)
            .await?
            .map(|(p,)| p.into_iter().collect())
            .unwrap_or_default();

    let user_group_ids: HashSet<Uuid> =
        sqlx::query_as::<_, (Uuid,)>("SELECT group_id FROM tb_iam_user_groups WHERE user_id = $1")
            .bind(user_id)
            .fetch_all(pool)
            .await?
            .into_iter()
            .map(|(g,)| g)
            .collect();

    let asset_group_path: HashSet<Uuid> =
        sqlx::query_as::<_, (Vec<Uuid>,)>("SELECT path_ids FROM tb_asset_groups WHERE id = $1")
            .bind(asset_group_id)
            .fetch_optional(pool)
            .await?
            .map(|(p,)| p.into_iter().collect())
            .unwrap_or_default();

    let policies = load_active_policies(pool, now).await?;
    let mut merged_caps: Option<EffectiveCapabilities> = None;
    let mut rule_groups = HashSet::new();
    let mut deadline = user_valid_until;

    for pol in &policies {
        if !subject_matches(pol, user_id, &user_group_ids, &user_dept_path) {
            continue;
        }
        if !target_matches(pol, asset_id, &asset_group_path) {
            continue;
        }
        if !pol
            .allowed_account_names
            .iter()
            .any(|a| a == "*" || a == account_name)
        {
            continue;
        }
        merged_caps = Some(match merged_caps {
            Some(existing) => merge_capabilities(&existing, &pol.capabilities),
            None => pol.capabilities.clone(),
        });
        for rg in &pol.cmd_rule_group_ids {
            rule_groups.insert(*rg);
        }
        if let Some(pol_until) = pol.valid_until {
            deadline = Some(match deadline {
                Some(cur) => cur.min(pol_until),
                None => pol_until,
            });
        }
    }

    Ok(merged_caps.map(|capabilities| SessionAccessGrant {
        capabilities,
        cmd_rule_group_ids: rule_groups.into_iter().collect(),
        hard_deadline: deadline,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capability_merge_unions_positive_flags() {
        let a = EffectiveCapabilities {
            ssh_shell: true,
            sftp_upload: true,
            sftp_download: false,
            rdp_readonly_input: true,
            max_transfer_file_bytes: 100,
            ..Default::default()
        };
        let b = EffectiveCapabilities {
            ssh_shell: false,
            sftp_upload: false,
            sftp_download: true,
            rdp_readonly_input: false,
            max_transfer_file_bytes: 500,
            ..Default::default()
        };
        let merged = merge_capabilities(&a, &b);
        assert!(merged.ssh_shell);
        assert!(merged.sftp_upload);
        assert!(merged.sftp_download);
        assert!(!merged.rdp_readonly_input);
        assert_eq!(merged.max_transfer_file_bytes, 500);
    }

    #[test]
    fn subject_and_target_match_subtrees() {
        let root_dept = Uuid::now_v7();
        let child_dept = Uuid::now_v7();
        let root_group = Uuid::now_v7();
        let child_group = Uuid::now_v7();
        let pol = PolicyRow {
            id: Uuid::now_v7(),
            policy_name: "ops".to_owned(),
            subject_user_ids: vec![],
            subject_group_ids: vec![],
            subject_dept_ids: vec![root_dept],
            target_asset_ids: vec![],
            target_asset_group_ids: vec![root_group],
            allowed_account_names: vec!["root".to_owned()],
            capabilities: EffectiveCapabilities::default(),
            cmd_rule_group_ids: vec![],
            valid_from: Utc::now(),
            valid_until: None,
        };

        let dept_path: HashSet<Uuid> = [root_dept, child_dept].into_iter().collect();
        let group_path: HashSet<Uuid> = [root_group, child_group].into_iter().collect();
        assert!(subject_matches(
            &pol,
            Uuid::now_v7(),
            &HashSet::new(),
            &dept_path
        ));
        assert!(target_matches(&pol, Uuid::now_v7(), &group_path));
    }
}
