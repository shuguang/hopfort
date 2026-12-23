/**
 * 全站枚举值与状态码统一中文词典，禁止在各业务页面裸露英文代码或散落硬编码翻译。
 */

export const HEALTH_STATUS_LABELS: Record<
  string,
  { label: string; tone: 'success' | 'danger' | 'neutral' }
> = {
  ONLINE: { label: '在线', tone: 'success' },
  OFFLINE: { label: '离线', tone: 'danger' },
  UNKNOWN: { label: '未探测', tone: 'neutral' },
};

export const SESSION_CLOSE_REASON_LABELS: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  NORMAL: { label: '正常结束', tone: 'neutral' },
  CLIENT_DISCONNECTED: { label: '客户端断开', tone: 'neutral' },
  ADMIN_KILLED_OR_EXPIRED: { label: '管理员踢线 / 授权到期', tone: 'warning' },
  HIGH_RISK_TERMINATED: { label: '高危命令踢线', tone: 'danger' },
  IDLE_TIMEOUT: { label: '空闲超时断开', tone: 'warning' },
  CONNECT_TIMEOUT: { label: '连接超时', tone: 'danger' },
  SERVER_RESTARTED: { label: '服务重启中断', tone: 'warning' },
};

export const TRANSFER_DIR_LABELS: Record<string, string> = {
  UPLOAD: '上传',
  DOWNLOAD: '下载',
  DELETE: '删除',
  RENAME: '重命名',
};

export const LOGIN_EVENT_LABELS: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  LOGIN_OK: { label: '登录成功', tone: 'success' },
  LOGIN_FAIL: { label: '登录失败', tone: 'danger' },
  MFA_FAIL: { label: 'MFA 校验失败', tone: 'danger' },
  LOCKED: { label: '账号已锁定', tone: 'warning' },
  LOGOUT: { label: '退出登录', tone: 'neutral' },
};

export const LOGIN_DETAIL_LABELS: Record<string, string> = {
  'invalid credentials': '用户名或密码错误',
  'bad password': '密码错误',
  'unknown user': '账号不存在',
  'user disabled': '账号已被禁用',
  'user locked': '账号已被锁定',
  'mfa required': '需要输入 MFA 动态码',
  'invalid totp': 'MFA 动态码错误',
  'invalid totp or recovery code': 'MFA 动态码或应急恢复码错误',
  'mfa enrollment required': '命中强制 MFA 策略，引导首次绑定',
};

export const CMD_ACTION_LABELS: Record<
  string,
  { label: string; tone: 'success' | 'primary' | 'warning' | 'danger' | 'neutral' }
> = {
  ALLOW: { label: '放行', tone: 'neutral' },
  ALERT: { label: '告警放行', tone: 'primary' },
  CONFIRM: { label: '二次确认', tone: 'warning' },
  REJECT: { label: '阻断拦截', tone: 'danger' },
  TERMINATE: { label: '阻断并踢线', tone: 'danger' },
};

export const CMD_ACL_OVERRIDE_LABELS: Record<
  string,
  { label: string; desc: string; tone: 'success' | 'primary' | 'warning' | 'danger' | 'neutral' }
> = {
  INHERIT: {
    label: '沿用命令库设定',
    desc: '按所选命令组内各条规则各自的处置动作执行',
    tone: 'neutral',
  },
  ALLOW: {
    label: '统一放行 (豁免)',
    desc: '高等级人员/测试机开绿灯，覆盖低优先级全局红线',
    tone: 'success',
  },
  ALERT: {
    label: '统一告警放行',
    desc: '允许执行，但记录高危命令审计告警便于事后追责',
    tone: 'primary',
  },
  CONFIRM: {
    label: '统一二次确认',
    desc: '终端输入 yes 确认后放行（适合把拦截降级给高权限人）',
    tone: 'warning',
  },
  REJECT: {
    label: '统一阻断拦截',
    desc: '直接拦截该命令组中的所有匹配命令',
    tone: 'danger',
  },
  TERMINATE: {
    label: '统一阻断并踢线',
    desc: '零容忍红线：拦截命令并立刻踢断当前 SSH 会话',
    tone: 'danger',
  },
};

export const USER_STATUS_LABELS: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  ACTIVE: { label: '正常', tone: 'success' },
  DISABLED: { label: '已禁用', tone: 'neutral' },
  LOCKED: { label: '已锁定', tone: 'danger' },
};

export const CRED_TYPE_LABELS: Record<string, string> = {
  PASSWORD: '静态密码',
  SSH_KEY: 'SSH 私钥',
};

/** 常见服务器系统默认登录用户名（支持快捷点选与手动输入） */
export const COMMON_LOGIN_USERNAMES = [
  'root',
  'ubuntu',
  'centos',
  'ec2-user',
  'admin',
  'Administrator',
] as const;

/** 在线生成 SSH 密钥对可选算法 */
export const SSH_KEY_ALGORITHM_OPTIONS = [
  { value: 'ED25519', label: 'Ed25519（推荐）' },
  { value: 'RSA_4096', label: 'RSA 4096（高兼容）' },
  { value: 'RSA_2048', label: 'RSA 2048' },
];

export const ACCOUNT_MODE_LABELS: Record<string, string> = {
  MANAGED: '托管凭据',
  MANUAL: '手动输入',
};

export const IP_RULE_TYPE_LABELS: Record<string, { label: string; tone: 'success' | 'danger' }> = {
  ALLOW: { label: '放行白名单', tone: 'success' },
  DENY: { label: '拒绝黑名单', tone: 'danger' },
};

export const LOGIN_CHANNEL_LABELS: Record<string, string> = {
  WEB: 'Web 控制台',
  NATIVE_SSH: '原生 SSH (:2222)',
  SSH_GATEWAY: '原生 SSH 网关',
};

export const ENTRY_CHANNEL_LABELS: Record<string, string> = {
  WEB_CONSOLE: 'Web 运维台',
  NATIVE_SSH: '原生 SSH 网关',
  SSH_GATEWAY: '原生 SSH 网关',
};

export const WEEKDAY_SHORT_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

export const CHANGE_ACTION_LABELS: Record<string, string> = {
  ASSET_CREATE: '新建资产',
  ASSET_UPDATE: '编辑资产',
  ASSET_ENABLE: '启用资产',
  ASSET_DISABLE: '停用资产',
  ASSET_DELETE: '删除资产',
  ASSET_GROUP_CREATE: '新建资产分组',
  ASSET_GROUP_DELETE: '删除资产分组',
  CRED_CREATE: '新建凭据',
  CRED_UPDATE: '编辑凭据',
  CRED_DELETE: '销毁凭据',
  CREDENTIAL_CREATE: '新建凭据',
  CREDENTIAL_UPDATE: '编辑凭据',
  CREDENTIAL_ENABLE: '启用凭据',
  CREDENTIAL_DISABLE: '停用凭据',
  CREDENTIAL_DELETE: '销毁凭据',
  USER_CREATE: '新建用户',
  USER_UPDATE: '编辑用户',
  USER_DELETE: '删除用户',
  USER_ENABLE_MFA: '启用 MFA 动态口令',
  USER_DISABLE_MFA: '停用 MFA 动态口令',
  USER_REGENERATE_MFA_CODES: '重新生成 MFA 应急恢复码',
  USER_RESET_MFA: '管理员重置 MFA',
  USER_PASSKEY_ADD: '绑定 Passkey 密钥',
  USER_PASSKEY_DELETE: '移除 Passkey 密钥',
  ROLE_CREATE: '新建角色',
  ROLE_UPDATE: '修改角色权限',
  ROLE_DELETE: '删除角色',
  POLICY_CREATE: '新建授权策略',
  POLICY_UPDATE: '更新授权策略',
  POLICY_DELETE: '删除授权策略',
  CMD_GROUP_CREATE: '新建命令规则组',
  CMD_GROUP_UPDATE: '更新命令规则组',
  CMD_GROUP_DELETE: '删除命令规则组',
  SESSION_KILL: '强制踢断会话',
  SETTING_UPDATE: '修改系统设置',
  LOGIN_ACL_CREATE: '新建登录控制策略',
  LOGIN_ACL_UPDATE: '更新登录控制策略',
  LOGIN_ACL_DELETE: '删除登录控制策略',
  CMD_ACL_CREATE: '新建分级命令策略',
  CMD_ACL_UPDATE: '更新分级命令策略',
  CMD_ACL_DELETE: '删除分级命令策略',
  ROTATION_PLAN_CREATE: '新建凭据轮换计划',
  ROTATION_PLAN_UPDATE: '更新凭据轮换计划',
  ROTATION_PLAN_DELETE: '删除凭据轮换计划',
  SNIPPET_CREATE: '发布团队共享命令',
  SNIPPET_UPDATE: '更新团队共享命令',
  SNIPPET_ENABLE: '启用团队共享命令',
  SNIPPET_DISABLE: '停用团队共享命令',
  SNIPPET_DELETE: '删除团队共享命令',
  TRIGGER_SCHEDULED_TASK: '手动触发定时任务',
  SCHEDULED_TASK_CLEANUP: '定时任务自动清理',
  SCHEDULED_TASK_FAILED: '定时任务执行异常',
  BACKUP_CREATE: '创建系统备份',
  BACKUP_RESTORE: '恢复系统备份',
  BACKUP_DELETE: '删除系统备份',
  NOTIFY_SMTP_UPDATE: '修改 SMTP 邮件配置',
  NOTIFY_TEMPLATE_UPDATE: '修改邮件通知模板',
};

export const RESOURCE_TYPE_LABELS: Record<string, string> = {
  ASSET: '主机资产',
  ASSET_GROUP: '资产分组',
  CREDENTIAL: '托管凭据',
  ROTATION_PLAN: '凭据轮换计划',
  SCHEDULED_TASK: '系统定时任务',
  CMD_SNIPPET: '常用命令集',
  USER: '系统用户',
  ROLE: '系统角色',
  ACCESS_POLICY: '授权策略',
  CMD_RULE_GROUP: '命令规则组',
  CMD_ACL: '分级命令策略',
  LOGIN_ACL: '登录控制策略',
  SESSION: '运维会话',
  SETTING: '系统配置',
  BACKUP: '系统备份',
};

export function translateLoginDetail(detail: string | null | undefined): string {
  if (!detail) return '-';
  const lower = detail.trim().toLowerCase();
  return LOGIN_DETAIL_LABELS[lower] ?? detail;
}

