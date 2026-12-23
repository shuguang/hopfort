//! 全局领域常量，严禁在业务模块中散落魔法值。

// 默认网络与端口
pub const DEFAULT_HTTP_ADDR: &str = "0.0.0.0:8443";
pub const DEFAULT_SSH_ADDR: &str = "0.0.0.0:2222";
pub const DEFAULT_SSH_FORWARD_ALLOWED_TARGETS: &str = "127.0.0.1:*";
pub const DEFAULT_SSH_PORT: u16 = 22;
pub const DEFAULT_SFTP_PORT: u16 = 22;
pub const DEFAULT_RDP_PORT: u16 = 3389;
pub const DEFAULT_VNC_PORT: u16 = 5900;
pub const DEFAULT_TELNET_PORT: u16 = 23;
pub const DEFAULT_GUACD_SOCK: &str = "/run/hopfort/guacd.sock";
pub const DEFAULT_RECORDING_DIR: &str = "./data/recordings";
pub const DEFAULT_RDP_DRIVE_DIR: &str = "/tmp";

// 默认安全与登录策略
pub const DEFAULT_MAX_LOGIN_FAILS: i32 = 5;
pub const DEFAULT_LOCK_DURATION_SECS: u64 = 900;
pub const DEFAULT_LOGIN_RATE_LIMIT_MAX_ATTEMPTS: u32 = 20;
pub const DEFAULT_LOGIN_RATE_LIMIT_WINDOW_SECS: u64 = 60;
pub const DEFAULT_SENSITIVE_RATE_LIMIT_MAX_ATTEMPTS: u32 = 30;
pub const DEFAULT_SENSITIVE_RATE_LIMIT_WINDOW_SECS: u64 = 60;
pub const DEFAULT_LOGIN_RATE_LIMIT_MAX_BUCKETS: usize = 10_000;
/// 一次性 WebSocket 建连票据有效期（秒），用完即焚，杜绝长效 JWT 或账号名暴露在 WS URL 中
pub const DEFAULT_WS_TICKET_TTL_SECS: u64 = 30;
pub const DEFAULT_WS_TICKET_MAX_PENDING: usize = 4_096;
pub const DEFAULT_SESSION_IDLE_TIMEOUT_SECS: u64 = 1800;
pub const MIN_SESSION_IDLE_TIMEOUT_SECS: u64 = 60;
pub const DEFAULT_SSH_KEEPALIVE_INTERVAL_SECS: u64 = 30;
pub const DEFAULT_SSH_KEEPALIVE_MAX: usize = 3;
pub const DEFAULT_MAX_CONCURRENT_WEB_SESSIONS: u32 = 5;
pub const DEFAULT_JWT_TTL_SECS: u64 = 8 * 3600;
pub const DEFAULT_MASTER_KEY_BYTES: usize = 32;
pub const DEFAULT_TOTP_STEP_SECS: u64 = 30;
pub const DEFAULT_TOTP_DIGITS: usize = 6;
pub const DEFAULT_TOTP_ISSUER: &str = "HopFort";
pub const DEFAULT_TOTP_RECOVERY_CODE_COUNT: usize = 8;
pub const DEFAULT_MFA_ENROLL_TICKET_TTL_SECS: u64 = 300;
pub const DEFAULT_PWD_RESET_TICKET_TTL_SECS: u64 = 300;
pub const DEFAULT_MFA_STEPUP_TTL_SECS: u64 = 600;
pub const DEFAULT_LOGIN_SESSION_TTL_HOURS: u32 = 8;
pub const DEFAULT_LOGIN_IDLE_TIMEOUT_MINS: u32 = 0;
pub const DEFAULT_MAX_LOGIN_SESSIONS_PER_USER: u32 = 0;
pub const DEFAULT_PASSWORD_MAX_AGE_DAYS: u32 = 0;
pub const DEFAULT_PASSWORD_EXPIRY_WARN_DAYS: u32 = 7;
pub const DEFAULT_PASSWORD_MIN_LEN: usize = 8;
pub const DEFAULT_BACKUP_DIR: &str = "./data/backups";
pub const DEFAULT_BACKUP_RETENTION_COUNT: u32 = 7;
pub const DEFAULT_BACKUP_INTERVAL_HOURS: u32 = 24;

// 默认分页与查询
pub const DEFAULT_PAGE_SIZE: u32 = 20;
pub const MAX_PAGE_SIZE: u32 = 200;
/// 单次批量资产操作允许的最大资产数量上限
pub const MAX_BATCH_ASSET_IDS: usize = 1000;

// 默认文件与录像阈值
pub const DEFAULT_MAX_TRANSFER_FILE_BYTES: u64 = 500 * 1024 * 1024;
pub const DEFAULT_RECORDING_RETENTION_DAYS: u32 = 180;
pub const DEFAULT_AUDIT_LOG_RETENTION_DAYS: u32 = 180;
pub const RECORDING_CLEANUP_INTERVAL_SECS: u64 = 24 * 3600;
pub const AUDIT_CLEANUP_INTERVAL_SECS: u64 = 24 * 3600;
pub const IP_RULE_CLEANUP_INTERVAL_SECS: u64 = 3600;
/// 资产健康自动巡检默认周期（分钟，0 表示关闭自动巡检）
pub const DEFAULT_ASSET_PROBE_INTERVAL_MINS: u32 = 15;
/// 后台批量巡检单台资产 TCP 连通性超时（秒）
pub const ASSET_PROBE_TCP_TIMEOUT_SECS: u64 = 3;
/// 后台批量巡检最大并发探测数
pub const ASSET_PROBE_CONCURRENCY: usize = 20;
pub const DEFAULT_RECORDING_CHUNK_WINDOW_MS: u64 = 10_000;
pub const DEFAULT_SESSION_KILL_DEADLINE_MS: u64 = 500;
pub const DEFAULT_CONNECT_TIMEOUT_SECS: u64 = 10;
/// 图形协议（RDP/VNC/Telnet）建立 guacd 隧道后等待远端首帧画面的最大超时（秒）。
pub const DEFAULT_RDP_FIRST_FRAME_TIMEOUT_SECS: u64 = 20;
/// Linux 主机共享资源监控采样周期（秒），同主机多窗口复用单采集协程
pub const ASSET_MONITOR_INTERVAL_SECS: u64 = 3;

// 权限与系统设置默认键名
pub const SETTING_SITE_CONFIG: &str = "site_config";
pub const SETTING_STORAGE_CONFIG: &str = "storage_config";
pub const SETTING_WATERMARK_CONFIG: &str = "watermark_config";
pub const SETTING_SECURITY_CONFIG: &str = "security_config";
pub const SETTING_RDP_CONFIG: &str = "rdp_config";
pub const SETTING_SSH_CONFIG: &str = "ssh_config";
pub const SETTING_SSH_GATEWAY_CONFIG: &str = "ssh_gateway_config";
pub const SETTING_BACKUP_CONFIG: &str = "backup_config";
pub const SETTING_SMTP_CONFIG: &str = "smtp_config";

// 通知模板编码常量
pub const NOTIFY_TPL_CMD_BLOCKED: &str = "CMD_BLOCKED";
pub const NOTIFY_TPL_LOGIN_ALERT: &str = "LOGIN_ALERT";
pub const NOTIFY_TPL_USER_LOCKED: &str = "USER_LOCKED";
pub const NOTIFY_TPL_BACKUP_FAILED: &str = "BACKUP_FAILED";
pub const NOTIFY_TPL_ASSET_OFFLINE: &str = "ASSET_OFFLINE";
pub const DEFAULT_NOTIFY_LOCALE: &str = "zh-CN";

// RDP 默认参数
pub const DEFAULT_RDP_COLOR_DEPTH: u8 = 24;
pub const DEFAULT_RDP_SECURITY: &str = "any";

// SSH 密钥对生成算法常量
pub const SSH_KEY_ALG_ED25519: &str = "ED25519";
pub const SSH_KEY_ALG_RSA_2048: &str = "RSA_2048";
pub const SSH_KEY_ALG_RSA_4096: &str = "RSA_4096";
pub const DEFAULT_SSH_KEY_COMMENT: &str = "hopfort";

// 登录通道常量
pub const LOGIN_CHANNEL_WEB: &str = "WEB";
pub const LOGIN_CHANNEL_NATIVE_SSH: &str = "NATIVE_SSH";

// 分级命令管控（Command ACL）常量
pub const DEFAULT_CMD_ACL_PRIORITY: i32 = 50;
pub const CMD_ACL_MIN_PRIORITY: i32 = 1;
pub const CMD_ACL_MAX_PRIORITY: i32 = 100;
/// 全局红线与授权策略直接绑定命令组的默认兜底优先级（P1~P79 的分级策略可优雅覆盖全局红线）
pub const CMD_ACL_FALLBACK_PRIORITY: i32 = 80;
pub const CMD_ACL_ACTION_INHERIT: &str = "INHERIT";

// 协议拦截特殊序列
pub const ZMODEM_CANCEL_BYTES: [u8; 5] = [0x18; 5];
pub const DEFAULT_CMD_BLOCK_HINT: &str = "该命令已被安全策略拦截";

// 权限与文件权限位
pub const IPC_DIR_MODE: u32 = 0o700;
pub const IPC_SOCK_MODE: u32 = 0o600;

// 内置角色编码
pub const ROLE_ADMIN: &str = "ADMIN";
pub const ROLE_AUDITOR: &str = "AUDITOR";
pub const ROLE_OPERATOR: &str = "OPERATOR";

// 标准 RBAC 原子级细粒度权限码（<domain>:<resource>:<action>，严禁打包模糊 manage）
pub const PERM_WORKBENCH_ACCESS: &str = "workbench:access";
pub const PERM_DASHBOARD_READ: &str = "dashboard:read";

// 资产管理（主机 + 分组）
pub const PERM_ASSET_HOST_READ: &str = "asset:host:read";
pub const PERM_ASSET_HOST_CREATE: &str = "asset:host:create";
pub const PERM_ASSET_HOST_UPDATE: &str = "asset:host:update";
pub const PERM_ASSET_HOST_DELETE: &str = "asset:host:delete";
pub const PERM_ASSET_HOST_IMPORT: &str = "asset:host:import";
pub const PERM_ASSET_GROUP_CREATE: &str = "asset:group:create";
pub const PERM_ASSET_GROUP_UPDATE: &str = "asset:group:update";
pub const PERM_ASSET_GROUP_DELETE: &str = "asset:group:delete";

// 凭据保险箱
pub const PERM_VAULT_CRED_READ: &str = "vault:cred:read";
pub const PERM_VAULT_CRED_CREATE: &str = "vault:cred:create";
pub const PERM_VAULT_CRED_UPDATE: &str = "vault:cred:update";
pub const PERM_VAULT_CRED_DELETE: &str = "vault:cred:delete";

// 常用命令集（团队共享维护）
pub const PERM_OPS_SNIPPET_SHARED_CREATE: &str = "ops:snippet:shared_create";
pub const PERM_OPS_SNIPPET_SHARED_UPDATE: &str = "ops:snippet:shared_update";
pub const PERM_OPS_SNIPPET_SHARED_DELETE: &str = "ops:snippet:shared_delete";

// 用户与安全（用户、部门、用户组、角色、登录控制、IP 黑白名单）
pub const PERM_IAM_USER_READ: &str = "iam:user:read";
pub const PERM_IAM_USER_CREATE: &str = "iam:user:create";
pub const PERM_IAM_USER_UPDATE: &str = "iam:user:update";
pub const PERM_IAM_USER_DELETE: &str = "iam:user:delete";
pub const PERM_IAM_DEPT_CREATE: &str = "iam:dept:create";
pub const PERM_IAM_DEPT_UPDATE: &str = "iam:dept:update";
pub const PERM_IAM_DEPT_DELETE: &str = "iam:dept:delete";
pub const PERM_IAM_GROUP_READ: &str = "iam:group:read";
pub const PERM_IAM_GROUP_CREATE: &str = "iam:group:create";
pub const PERM_IAM_GROUP_UPDATE: &str = "iam:group:update";
pub const PERM_IAM_GROUP_DELETE: &str = "iam:group:delete";
pub const PERM_IAM_ROLE_READ: &str = "iam:role:read";
pub const PERM_IAM_ROLE_CREATE: &str = "iam:role:create";
pub const PERM_IAM_ROLE_UPDATE: &str = "iam:role:update";
pub const PERM_IAM_ROLE_DELETE: &str = "iam:role:delete";
pub const PERM_IAM_IP_RULE_READ: &str = "iam:ip_rule:read";
pub const PERM_IAM_IP_RULE_CREATE: &str = "iam:ip_rule:create";
pub const PERM_IAM_IP_RULE_UPDATE: &str = "iam:ip_rule:update";
pub const PERM_IAM_IP_RULE_DELETE: &str = "iam:ip_rule:delete";

// 访问授权（授权策略、命令过滤规则、权限反查）
pub const PERM_POLICY_ACCESS_READ: &str = "policy:access:read";
pub const PERM_POLICY_ACCESS_CREATE: &str = "policy:access:create";
pub const PERM_POLICY_ACCESS_UPDATE: &str = "policy:access:update";
pub const PERM_POLICY_ACCESS_DELETE: &str = "policy:access:delete";
pub const PERM_POLICY_CMD_FILTER_READ: &str = "policy:cmd_filter:read";
pub const PERM_POLICY_CMD_FILTER_CREATE: &str = "policy:cmd_filter:create";
pub const PERM_POLICY_CMD_FILTER_UPDATE: &str = "policy:cmd_filter:update";
pub const PERM_POLICY_CMD_FILTER_DELETE: &str = "policy:cmd_filter:delete";
pub const PERM_POLICY_INSPECT_READ: &str = "policy:inspect:read";

// 会话管控
pub const PERM_SESSION_LIVE_READ: &str = "session:live:read";
pub const PERM_SESSION_LIVE_WATCH: &str = "session:live:watch";
pub const PERM_SESSION_LIVE_KILL: &str = "session:live:kill";

// 审计与录像
pub const PERM_AUDIT_LOG_READ: &str = "audit:log:read";
pub const PERM_AUDIT_RECORDING_REPLAY: &str = "audit:recording:replay";

// 系统设置
pub const PERM_SETTING_SYSTEM_READ: &str = "setting:system:read";
pub const PERM_SETTING_SYSTEM_UPDATE: &str = "setting:system:update";

// 兼容别名（仅用于历史测试/审计模块等引用）
pub const PERM_SESSION_READ: &str = PERM_SESSION_LIVE_READ;
pub const PERM_SESSION_WATCH: &str = PERM_SESSION_LIVE_WATCH;
pub const PERM_SESSION_KILL: &str = PERM_SESSION_LIVE_KILL;
pub const PERM_AUDIT_READ: &str = PERM_AUDIT_LOG_READ;
pub const PERM_AUDIT_REPLAY: &str = PERM_AUDIT_RECORDING_REPLAY;

pub const ALL_PERMISSIONS: &[&str] = &[
    PERM_WORKBENCH_ACCESS,
    PERM_DASHBOARD_READ,
    PERM_ASSET_HOST_READ,
    PERM_ASSET_HOST_CREATE,
    PERM_ASSET_HOST_UPDATE,
    PERM_ASSET_HOST_DELETE,
    PERM_ASSET_HOST_IMPORT,
    PERM_ASSET_GROUP_CREATE,
    PERM_ASSET_GROUP_UPDATE,
    PERM_ASSET_GROUP_DELETE,
    PERM_VAULT_CRED_READ,
    PERM_VAULT_CRED_CREATE,
    PERM_VAULT_CRED_UPDATE,
    PERM_VAULT_CRED_DELETE,
    PERM_OPS_SNIPPET_SHARED_CREATE,
    PERM_OPS_SNIPPET_SHARED_UPDATE,
    PERM_OPS_SNIPPET_SHARED_DELETE,
    PERM_IAM_USER_READ,
    PERM_IAM_USER_CREATE,
    PERM_IAM_USER_UPDATE,
    PERM_IAM_USER_DELETE,
    PERM_IAM_DEPT_CREATE,
    PERM_IAM_DEPT_UPDATE,
    PERM_IAM_DEPT_DELETE,
    PERM_IAM_GROUP_READ,
    PERM_IAM_GROUP_CREATE,
    PERM_IAM_GROUP_UPDATE,
    PERM_IAM_GROUP_DELETE,
    PERM_IAM_ROLE_READ,
    PERM_IAM_ROLE_CREATE,
    PERM_IAM_ROLE_UPDATE,
    PERM_IAM_ROLE_DELETE,
    PERM_IAM_IP_RULE_READ,
    PERM_IAM_IP_RULE_CREATE,
    PERM_IAM_IP_RULE_UPDATE,
    PERM_IAM_IP_RULE_DELETE,
    PERM_POLICY_ACCESS_READ,
    PERM_POLICY_ACCESS_CREATE,
    PERM_POLICY_ACCESS_UPDATE,
    PERM_POLICY_ACCESS_DELETE,
    PERM_POLICY_CMD_FILTER_READ,
    PERM_POLICY_CMD_FILTER_CREATE,
    PERM_POLICY_CMD_FILTER_UPDATE,
    PERM_POLICY_CMD_FILTER_DELETE,
    PERM_POLICY_INSPECT_READ,
    PERM_SESSION_LIVE_READ,
    PERM_SESSION_LIVE_WATCH,
    PERM_SESSION_LIVE_KILL,
    PERM_AUDIT_LOG_READ,
    PERM_AUDIT_RECORDING_REPLAY,
    PERM_SETTING_SYSTEM_READ,
    PERM_SETTING_SYSTEM_UPDATE,
];

/// 运维命令集作用域与默认分组
pub const SNIPPET_SCOPE_PRIVATE: &str = "PRIVATE";
pub const SNIPPET_SCOPE_SHARED: &str = "SHARED";
pub const DEFAULT_SNIPPET_CATEGORY: &str = "默认分组";

/// 防自锁预检警告统一前缀（前后端共享协议，用于触发二次确认弹窗）
pub const SELF_LOCKOUT_WARNING_PREFIX: &str = "SELF_LOCKOUT_WARNING:";

/// 版本更新检查与匿名心跳默认地址（独立服务 upgrade.busoft.cn）
pub const DEFAULT_UPDATE_CHECK_URL: &str = "https://upgrade.busoft.cn/api/v1/hopfort/check";
pub const DEFAULT_RELEASES_URL: &str = "https://github.com/shuguang/hopfort/releases";
pub const DEFAULT_UPDATE_CHECK_INITIAL_DELAY_SECS: u64 = 30;
pub const DEFAULT_UPDATE_CHECK_INTERVAL_SECS: u64 = 6 * 3600;
pub const DEFAULT_UPDATE_CHECK_CONNECT_TIMEOUT_SECS: u64 = 3;
pub const DEFAULT_UPDATE_CHECK_TIMEOUT_SECS: u64 = 5;
pub const DEFAULT_UPGRADE_COMMAND: &str = "hopfort upgrade";
pub const SETTING_INSTANCE_META: &str = "instance_meta";
