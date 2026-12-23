//! 内置合规命令基线模板包定义与一键导入。

use axum::Json;
use axum::extract::State;
use hopfort_types::{PERM_POLICY_CMD_FILTER_CREATE, PERM_POLICY_CMD_FILTER_READ};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::AuthUser;
use crate::error::ApiResult;
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct CmdBaselineTemplateSummary {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub default_scope: &'static str,
    pub rule_count: usize,
}

#[derive(Debug, Deserialize)]
pub struct ImportCmdTemplatesRequest {
    pub template_ids: Vec<String>,
}

struct BaselineRuleDef {
    mode: &'static str,
    pattern: &'static str,
    action: &'static str,
    hint: &'static str,
    remark: &'static str,
}

struct BaselinePackDef {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    default_scope: &'static str,
    rules: &'static [BaselineRuleDef],
}

const BASELINE_PACKS: &[BaselinePackDef] = &[
    BaselinePackDef {
        id: "disk_destroy",
        name: "【基线】磁盘与根目录毁灭防护",
        description: "拦截 rm -rf /、mkfs 格式化、dd 覆写块设备、shred 等不可逆毁灭命令（默认白名单豁免 /tmp/）",
        default_scope: "GLOBAL",
        rules: &[
            BaselineRuleDef {
                mode: "PREFIX",
                pattern: "rm -rf /tmp/",
                action: "ALLOW",
                hint: "白名单放行临时目录清理",
                remark: "豁免 /tmp 清理，防止误杀日常运维",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^rm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(/(\*)?|\s+/(\*)?)$",
                action: "TERMINATE",
                hint: "严禁递归删除根目录，已立即阻断并终止会话",
                remark: "根目录删库跑路红线",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^rm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+/(etc|boot|usr|var|bin|sbin|lib|root)\b",
                action: "REJECT",
                hint: "禁止递归强制删除系统核心目录",
                remark: "保护系统关键目录",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^(mkfs(\.[a-z0-9]+)?|fdisk|parted|wipefs)\b",
                action: "TERMINATE",
                hint: "禁止磁盘格式化与分区表破坏操作",
                remark: "磁盘格式化防护",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^dd\s+.*of=/dev/(sd|vd|nvme|hd|xvd)",
                action: "TERMINATE",
                hint: "禁止使用 dd 直接覆写磁盘块设备",
                remark: "块设备覆写防护",
            },
        ],
    },
    BaselinePackDef {
        id: "system_power",
        name: "【基线】系统关机与断网防护",
        description: "对 reboot / shutdown / 防火墙清空 / 停止 SSH 服务进行二次确认或拦截，防止误操作失联",
        default_scope: "GLOBAL",
        rules: &[
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^(shutdown|poweroff|halt|init\s+[06])\b",
                action: "REJECT",
                hint: "禁止直接关机或切换至停机运行级别",
                remark: "防误关机",
            },
            BaselineRuleDef {
                mode: "PREFIX",
                pattern: "reboot",
                action: "CONFIRM",
                hint: "重启主机将导致业务短暂中断",
                remark: "防切错窗口误重启",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^systemctl\s+(stop|disable)\s+(sshd|ssh|network|NetworkManager)",
                action: "REJECT",
                hint: "禁止停止 SSH 或网络核心服务，防止主机失联",
                remark: "防远程失联",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^iptables\s+(-F|--flush)\b",
                action: "CONFIRM",
                hint: "清空防火墙规则可能引发断网或暴露风险",
                remark: "防火墙清空二次确认",
            },
        ],
    },
    BaselinePackDef {
        id: "privilege_remote_exec",
        name: "【基线】权限篡改与远程脚本执行防护",
        description: "防护 chmod -R 777 /、篡改 root 密码及 curl/wget 管道直接执行远程脚本",
        default_scope: "GLOBAL",
        rules: &[
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^chmod\s+-R\s+777\s+/(etc|usr|var|bin|root)?$",
                action: "REJECT",
                hint: "禁止对系统目录执行 chmod -R 777",
                remark: "权限放开红线",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^(curl|wget)\s+.*\|\s*(ba|z|da)?sh\b",
                action: "CONFIRM",
                hint: "检测到直接通过管道执行远程脚本，请确认来源可信",
                remark: "防供应链/钓鱼脚本执行",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"base64\s+(-d|--decode)\s*.*\|\s*(ba|z|da)?sh\b",
                action: "REJECT",
                hint: "禁止执行 Base64 混淆编码脚本",
                remark: "防编码绕过执行",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^passwd\s+root\b",
                action: "ALERT",
                hint: "修改 root 密码已记录高危审计告警",
                remark: "特权密码变更告警",
            },
        ],
    },
    BaselinePackDef {
        id: "db_container_danger",
        name: "【基线】数据库与容器高危操作防护",
        description: "对 DROP DATABASE、TRUNCATE TABLE、Redis FLUSHALL、docker system prune 等进行阻断或确认",
        default_scope: "POLICY",
        rules: &[
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"\b(DROP\s+(DATABASE|SCHEMA)|FLUSHALL|FLUSHDB)\b",
                action: "REJECT",
                hint: "禁止直接执行删库或清空缓存命令",
                remark: "删库/清缓存防护",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"\b(DROP\s+TABLE|TRUNCATE\s+TABLE)\b",
                action: "CONFIRM",
                hint: "删表或清空表不可逆，请二次确认",
                remark: "删表二次确认",
            },
            BaselineRuleDef {
                mode: "REGEX",
                pattern: r"^(docker|podman)\s+system\s+prune\b",
                action: "CONFIRM",
                hint: "清理容器与镜像资源将不可恢复",
                remark: "容器批量清理二次确认",
            },
        ],
    },
];

pub async fn list_cmd_templates(
    user: AuthUser,
) -> ApiResult<Json<Vec<CmdBaselineTemplateSummary>>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_READ)?;
    Ok(Json(
        BASELINE_PACKS
            .iter()
            .map(|p| CmdBaselineTemplateSummary {
                id: p.id,
                name: p.name,
                description: p.description,
                default_scope: p.default_scope,
                rule_count: p.rules.len(),
            })
            .collect(),
    ))
}

pub async fn import_cmd_templates(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<ImportCmdTemplatesRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    user.require_perm(PERM_POLICY_CMD_FILTER_CREATE)?;
    let mut imported_groups = 0usize;
    let mut imported_rules = 0usize;

    let mut tx = state.pool.begin().await?;
    for tid in &req.template_ids {
        let Some(pack) = BASELINE_PACKS.iter().find(|p| p.id == tid.as_str()) else {
            continue;
        };
        // 若同名规则组已存在则跳过重复创建
        let existing: Option<(Uuid,)> = sqlx::query_as(
            "SELECT id FROM tb_pol_cmd_rule_groups WHERE rule_group_name = $1",
        )
        .bind(pack.name)
        .fetch_optional(&mut *tx)
        .await?;
        if existing.is_some() {
            continue;
        }
        let gid = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO tb_pol_cmd_rule_groups (id, rule_group_name, description, scope_mode, is_enabled) VALUES ($1, $2, $3, $4, TRUE)",
        )
        .bind(gid)
        .bind(pack.name)
        .bind(pack.description)
        .bind(pack.default_scope)
        .execute(&mut *tx)
        .await?;
        imported_groups += 1;

        for r in pack.rules {
            sqlx::query(
                "INSERT INTO tb_pol_cmd_rules (id, group_id, match_mode, pattern, cmd_action, hint_message, ignore_case, remark) VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)",
            )
            .bind(Uuid::now_v7())
            .bind(gid)
            .bind(r.mode)
            .bind(r.pattern)
            .bind(r.action)
            .bind(r.hint)
            .bind(r.remark)
            .execute(&mut *tx)
            .await?;
            imported_rules += 1;
        }
    }
    tx.commit().await?;
    state.bump_cmd_filter_version();

    Ok(Json(serde_json::json!({
        "imported_groups": imported_groups,
        "imported_rules": imported_rules,
    })))
}

