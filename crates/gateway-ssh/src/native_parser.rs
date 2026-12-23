//! 原生 SSH 客户端登录用户名解析与轻量级 ANSI TUI 交互选机菜单。

use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NativeLoginTarget {
    /// 直达模式：`zhangsan#root#prod-web-01`
    Direct {
        bastion_user: String,
        target_account: String,
        asset_query: String,
    },
    /// 交互式 TUI 选机菜单：`zhangsan`
    TuiMenu { bastion_user: String },
}

/// 解析原生 SSH 客户端传入的用户名（兼容 `#`、`@`、`+` 三种业界常用直连分隔符）。
pub fn parse_native_username(raw: &str) -> NativeLoginTarget {
    let trimmed = raw.trim();
    for sep in ['#', '@', '+'] {
        let parts: Vec<&str> = trimmed.splitn(3, sep).collect();
        if parts.len() == 3
            && !parts[0].trim().is_empty()
            && !parts[1].trim().is_empty()
            && !parts[2].trim().is_empty()
        {
            return NativeLoginTarget::Direct {
                bastion_user: parts[0].trim().to_owned(),
                target_account: parts[1].trim().to_owned(),
                asset_query: parts[2].trim().to_owned(),
            };
        }
    }
    NativeLoginTarget::TuiMenu {
        bastion_user: trimmed.to_owned(),
    }
}

#[derive(Debug, Clone)]
pub struct TuiAssetEntry {
    pub asset_id: Uuid,
    pub asset_name: String,
    pub address: String,
    pub default_account: String,
}

/// 渲染 ANSI 交互式资产选择列表（零外部终端依赖，兼容所有 SSH 客户端）。
pub fn render_tui_menu(username: &str, filter: &str, entries: &[TuiAssetEntry]) -> String {
    let q = filter.trim().to_lowercase();
    let filtered: Vec<(usize, &TuiAssetEntry)> = entries
        .iter()
        .enumerate()
        .filter(|(_, e)| {
            q.is_empty()
                || e.asset_name.to_lowercase().contains(&q)
                || e.address.to_lowercase().contains(&q)
                || e.default_account.to_lowercase().contains(&q)
        })
        .collect();

    let mut out = String::new();
    out.push_str("\x1b[2J\x1b[H");
    out.push_str(&format!(
        "\x1b[1;36mHopFort 交互式资产导航\x1b[0m  (当前用户: {username})\r\n"
    ));
    out.push_str("输入编号回车直连，输入 /关键词 过滤，输入 q 退出\r\n");
    if !q.is_empty() {
        out.push_str(&format!("当前过滤: {q}\r\n"));
    }
    out.push_str("----------------------------------------------------------------\r\n");
    if filtered.is_empty() {
        out.push_str("  (暂无匹配的已授权 Linux 资产)\r\n");
    } else {
        for (display_idx, (_orig_idx, item)) in filtered.iter().take(25).enumerate() {
            out.push_str(&format!(
                "  [{:>2}] {:<24} {:<18} (账号: {})\r\n",
                display_idx + 1,
                item.asset_name,
                item.address,
                item.default_account
            ));
        }
    }
    out.push_str("----------------------------------------------------------------\r\n");
    out.push_str("HopFort> ");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_direct_and_tui_usernames() {
        assert_eq!(
            parse_native_username("alice#root#prod-web-01"),
            NativeLoginTarget::Direct {
                bastion_user: "alice".to_owned(),
                target_account: "root".to_owned(),
                asset_query: "prod-web-01".to_owned(),
            }
        );
        assert_eq!(
            parse_native_username("alice@root@prod-web-01"),
            NativeLoginTarget::Direct {
                bastion_user: "alice".to_owned(),
                target_account: "root".to_owned(),
                asset_query: "prod-web-01".to_owned(),
            }
        );
        assert_eq!(
            parse_native_username("alice+root+prod-web-01"),
            NativeLoginTarget::Direct {
                bastion_user: "alice".to_owned(),
                target_account: "root".to_owned(),
                asset_query: "prod-web-01".to_owned(),
            }
        );
        assert_eq!(
            parse_native_username("alice"),
            NativeLoginTarget::TuiMenu {
                bastion_user: "alice".to_owned(),
            }
        );
    }

    #[test]
    fn renders_filtered_tui_menu() {
        let entries = vec![
            TuiAssetEntry {
                asset_id: Uuid::now_v7(),
                asset_name: "prod-web-01".to_owned(),
                address: "10.0.1.10".to_owned(),
                default_account: "root".to_owned(),
            },
            TuiAssetEntry {
                asset_id: Uuid::now_v7(),
                asset_name: "staging-db-01".to_owned(),
                address: "10.0.2.20".to_owned(),
                default_account: "ops".to_owned(),
            },
        ];
        let rendered = render_tui_menu("alice", "prod", &entries);
        assert!(rendered.contains("prod-web-01"));
        assert!(!rendered.contains("staging-db-01"));
    }
}
