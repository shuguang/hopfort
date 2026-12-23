export const PERMISSIONS = {
  // 总览
  WORKBENCH_ACCESS: 'workbench:access',
  DASHBOARD_READ: 'dashboard:read',

  // 资产管理（主机 + 分组）
  ASSET_HOST_READ: 'asset:host:read',
  ASSET_HOST_CREATE: 'asset:host:create',
  ASSET_HOST_UPDATE: 'asset:host:update',
  ASSET_HOST_DELETE: 'asset:host:delete',
  ASSET_HOST_IMPORT: 'asset:host:import',
  ASSET_GROUP_CREATE: 'asset:group:create',
  ASSET_GROUP_UPDATE: 'asset:group:update',
  ASSET_GROUP_DELETE: 'asset:group:delete',

  // 凭据保险箱
  VAULT_CRED_READ: 'vault:cred:read',
  VAULT_CRED_CREATE: 'vault:cred:create',
  VAULT_CRED_UPDATE: 'vault:cred:update',
  VAULT_CRED_DELETE: 'vault:cred:delete',

  // 常用命令集（团队共享维护）
  OPS_SNIPPET_SHARED_CREATE: 'ops:snippet:shared_create',
  OPS_SNIPPET_SHARED_UPDATE: 'ops:snippet:shared_update',
  OPS_SNIPPET_SHARED_DELETE: 'ops:snippet:shared_delete',

  // 用户与安全
  IAM_USER_READ: 'iam:user:read',
  IAM_USER_CREATE: 'iam:user:create',
  IAM_USER_UPDATE: 'iam:user:update',
  IAM_USER_DELETE: 'iam:user:delete',
  IAM_DEPT_CREATE: 'iam:dept:create',
  IAM_DEPT_UPDATE: 'iam:dept:update',
  IAM_DEPT_DELETE: 'iam:dept:delete',
  IAM_GROUP_READ: 'iam:group:read',
  IAM_GROUP_CREATE: 'iam:group:create',
  IAM_GROUP_UPDATE: 'iam:group:update',
  IAM_GROUP_DELETE: 'iam:group:delete',
  IAM_ROLE_READ: 'iam:role:read',
  IAM_ROLE_CREATE: 'iam:role:create',
  IAM_ROLE_UPDATE: 'iam:role:update',
  IAM_ROLE_DELETE: 'iam:role:delete',
  IAM_IP_RULE_READ: 'iam:ip_rule:read',
  IAM_IP_RULE_CREATE: 'iam:ip_rule:create',
  IAM_IP_RULE_UPDATE: 'iam:ip_rule:update',
  IAM_IP_RULE_DELETE: 'iam:ip_rule:delete',

  // 访问授权
  POLICY_ACCESS_READ: 'policy:access:read',
  POLICY_ACCESS_CREATE: 'policy:access:create',
  POLICY_ACCESS_UPDATE: 'policy:access:update',
  POLICY_ACCESS_DELETE: 'policy:access:delete',
  POLICY_CMD_FILTER_READ: 'policy:cmd_filter:read',
  POLICY_CMD_FILTER_CREATE: 'policy:cmd_filter:create',
  POLICY_CMD_FILTER_UPDATE: 'policy:cmd_filter:update',
  POLICY_CMD_FILTER_DELETE: 'policy:cmd_filter:delete',
  POLICY_INSPECT_READ: 'policy:inspect:read',

  // 会话管控
  SESSION_LIVE_READ: 'session:live:read',
  SESSION_LIVE_WATCH: 'session:live:watch',
  SESSION_LIVE_KILL: 'session:live:kill',

  // 审计与录像
  AUDIT_LOG_READ: 'audit:log:read',
  AUDIT_RECORDING_REPLAY: 'audit:recording:replay',

  // 系统设置
  SETTING_SYSTEM_READ: 'setting:system:read',
  SETTING_SYSTEM_UPDATE: 'setting:system:update',
} as const;

/** 权限动作标准分类：用于按风险等级一键筛选、批量勾选与高危提示 */
export type PermissionActionKind = 'READ' | 'WRITE' | 'DELETE' | 'DANGER';

export const PERMISSION_KIND_META: Record<
  PermissionActionKind,
  { label: string; tone: 'neutral' | 'primary' | 'danger' | 'warning' }
> = {
  READ: { label: '只读', tone: 'neutral' },
  WRITE: { label: '写入', tone: 'primary' },
  DELETE: { label: '删除', tone: 'danger' },
  DANGER: { label: '高危', tone: 'warning' },
};

export interface PermissionPoint {
  code: string;
  label: string;
  kind: PermissionActionKind;
  dependsOn?: string[];
}

export interface PermissionMenuNode {
  id: string;
  name: string;
  routePath: string;
  /** 勾选该菜单入口时默认自动带上的基础查看权限码（若为空则默认全选该菜单非删除项） */
  entryPerm?: string;
  points: PermissionPoint[];
}

export interface PermissionMenuGroup {
  id: string;
  name: string;
  menus: PermissionMenuNode[];
}

/**
 * 与后台真实左侧菜单 1:1 对应的 RBAC 权限树：
 * 一级导航分组 → 二级真实菜单入口（含路径） → 三级原子权限点（含只读/写入/删除/高危分类）
 */
export const PERMISSION_MENU_TREE: PermissionMenuGroup[] = [
  {
    id: 'overview',
    name: '总览',
    menus: [
      {
        id: 'workbench',
        name: '工作台',
        routePath: '/workbench',
        entryPerm: PERMISSIONS.WORKBENCH_ACCESS,
        points: [
          {
            code: PERMISSIONS.WORKBENCH_ACCESS,
            label: '访问工作台与连接已授权资产',
            kind: 'READ',
          },
        ],
      },
      {
        id: 'dashboard',
        name: '运营概览',
        routePath: '/dashboard',
        entryPerm: PERMISSIONS.DASHBOARD_READ,
        points: [
          {
            code: PERMISSIONS.DASHBOARD_READ,
            label: '查看运营统计看板',
            kind: 'READ',
          },
        ],
      },
    ],
  },
  {
    id: 'resources',
    name: '资产与凭据',
    menus: [
      {
        id: 'assets',
        name: '资产管理',
        routePath: '/assets',
        entryPerm: PERMISSIONS.ASSET_HOST_READ,
        points: [
          { code: PERMISSIONS.ASSET_HOST_READ, label: '查看主机资产与分组树', kind: 'READ' },
          {
            code: PERMISSIONS.ASSET_HOST_CREATE,
            label: '新建主机资产',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.ASSET_HOST_READ],
          },
          {
            code: PERMISSIONS.ASSET_HOST_UPDATE,
            label: '编辑主机与账号绑定',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.ASSET_HOST_READ],
          },
          {
            code: PERMISSIONS.ASSET_HOST_DELETE,
            label: '删除主机资产',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.ASSET_HOST_READ],
          },
          {
            code: PERMISSIONS.ASSET_HOST_IMPORT,
            label: 'CSV 批量导入导出与连通测试',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.ASSET_HOST_READ],
          },
          {
            code: PERMISSIONS.ASSET_GROUP_CREATE,
            label: '新建资产分组',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.ASSET_HOST_READ],
          },
          {
            code: PERMISSIONS.ASSET_GROUP_UPDATE,
            label: '编辑资产分组',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.ASSET_HOST_READ],
          },
          {
            code: PERMISSIONS.ASSET_GROUP_DELETE,
            label: '删除资产分组',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.ASSET_HOST_READ],
          },
        ],
      },
      {
        id: 'vault',
        name: '凭据保险箱',
        routePath: '/vault',
        entryPerm: PERMISSIONS.VAULT_CRED_READ,
        points: [
          { code: PERMISSIONS.VAULT_CRED_READ, label: '查看托管凭据与引用', kind: 'READ' },
          {
            code: PERMISSIONS.VAULT_CRED_CREATE,
            label: '新建凭据与生成 SSH 密钥对',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.VAULT_CRED_READ],
          },
          {
            code: PERMISSIONS.VAULT_CRED_UPDATE,
            label: '编辑更新托管凭据',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.VAULT_CRED_READ],
          },
          {
            code: PERMISSIONS.VAULT_CRED_DELETE,
            label: '销毁托管凭据',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.VAULT_CRED_READ],
          },
        ],
      },
      {
        id: 'ops-snippets',
        name: '常用命令集（团队共享）',
        routePath: '/ops/snippets',
        points: [
          {
            code: PERMISSIONS.OPS_SNIPPET_SHARED_CREATE,
            label: '发布团队共享命令',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.WORKBENCH_ACCESS],
          },
          {
            code: PERMISSIONS.OPS_SNIPPET_SHARED_UPDATE,
            label: '编辑团队共享命令',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.WORKBENCH_ACCESS],
          },
          {
            code: PERMISSIONS.OPS_SNIPPET_SHARED_DELETE,
            label: '删除团队共享命令',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.WORKBENCH_ACCESS],
          },
        ],
      },
    ],
  },
  {
    id: 'iam-security',
    name: '权限与安全',
    menus: [
      {
        id: 'iam-users',
        name: '用户与部门',
        routePath: '/iam?tab=users',
        entryPerm: PERMISSIONS.IAM_USER_READ,
        points: [
          { code: PERMISSIONS.IAM_USER_READ, label: '查看系统用户与部门树', kind: 'READ' },
          {
            code: PERMISSIONS.IAM_USER_CREATE,
            label: '新建系统用户',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_USER_READ],
          },
          {
            code: PERMISSIONS.IAM_USER_UPDATE,
            label: '编辑用户、角色与重置密码',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_USER_READ],
          },
          {
            code: PERMISSIONS.IAM_USER_DELETE,
            label: '删除系统用户',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.IAM_USER_READ],
          },
          {
            code: PERMISSIONS.IAM_DEPT_CREATE,
            label: '新建组织部门',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_USER_READ],
          },
          {
            code: PERMISSIONS.IAM_DEPT_UPDATE,
            label: '编辑组织部门',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_USER_READ],
          },
          {
            code: PERMISSIONS.IAM_DEPT_DELETE,
            label: '删除组织部门',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.IAM_USER_READ],
          },
          {
            code: PERMISSIONS.POLICY_INSPECT_READ,
            label: '权限反查（查看用户有效可达主机与策略）',
            kind: 'READ',
            dependsOn: [PERMISSIONS.IAM_USER_READ],
          },
        ],
      },
      {
        id: 'iam-groups',
        name: '用户组',
        routePath: '/iam?tab=groups',
        entryPerm: PERMISSIONS.IAM_GROUP_READ,
        points: [
          { code: PERMISSIONS.IAM_GROUP_READ, label: '查看用户组与成员', kind: 'READ' },
          {
            code: PERMISSIONS.IAM_GROUP_CREATE,
            label: '新建用户组',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_GROUP_READ],
          },
          {
            code: PERMISSIONS.IAM_GROUP_UPDATE,
            label: '编辑用户组与维护成员',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_GROUP_READ],
          },
          {
            code: PERMISSIONS.IAM_GROUP_DELETE,
            label: '删除用户组',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.IAM_GROUP_READ],
          },
        ],
      },
      {
        id: 'iam-roles',
        name: '角色与菜单权限',
        routePath: '/iam?tab=roles',
        entryPerm: PERMISSIONS.IAM_ROLE_READ,
        points: [
          { code: PERMISSIONS.IAM_ROLE_READ, label: '查看角色与权限配置', kind: 'READ' },
          {
            code: PERMISSIONS.IAM_ROLE_CREATE,
            label: '新建与克隆自定义角色',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_ROLE_READ],
          },
          {
            code: PERMISSIONS.IAM_ROLE_UPDATE,
            label: '修改角色权限配置',
            kind: 'DANGER',
            dependsOn: [PERMISSIONS.IAM_ROLE_READ],
          },
          {
            code: PERMISSIONS.IAM_ROLE_DELETE,
            label: '删除自定义角色',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.IAM_ROLE_READ],
          },
        ],
      },
      {
        id: 'iam-ip-rules',
        name: 'IP 黑白名单',
        routePath: '/iam?tab=ip_rules',
        entryPerm: PERMISSIONS.IAM_IP_RULE_READ,
        points: [
          { code: PERMISSIONS.IAM_IP_RULE_READ, label: '查看 IP 规则与模拟检测', kind: 'READ' },
          {
            code: PERMISSIONS.IAM_IP_RULE_CREATE,
            label: '新增与批量录入 IP 规则',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_IP_RULE_READ],
          },
          {
            code: PERMISSIONS.IAM_IP_RULE_UPDATE,
            label: '编辑与启停 IP 规则',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.IAM_IP_RULE_READ],
          },
          {
            code: PERMISSIONS.IAM_IP_RULE_DELETE,
            label: '删除与批量删除 IP 规则',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.IAM_IP_RULE_READ],
          },
        ],
      },
      {
        id: 'policy-access',
        name: '授权策略',
        routePath: '/policies?tab=access',
        entryPerm: PERMISSIONS.POLICY_ACCESS_READ,
        points: [
          { code: PERMISSIONS.POLICY_ACCESS_READ, label: '查看访问授权策略', kind: 'READ' },
          {
            code: PERMISSIONS.POLICY_ACCESS_CREATE,
            label: '新建访问授权策略',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.POLICY_ACCESS_READ],
          },
          {
            code: PERMISSIONS.POLICY_ACCESS_UPDATE,
            label: '编辑访问授权策略',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.POLICY_ACCESS_READ],
          },
          {
            code: PERMISSIONS.POLICY_ACCESS_DELETE,
            label: '删除访问授权策略',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.POLICY_ACCESS_READ],
          },
        ],
      },
      {
        id: 'policy-cmd-filter',
        name: '命令过滤规则',
        routePath: '/policies?tab=cmd_rules',
        entryPerm: PERMISSIONS.POLICY_CMD_FILTER_READ,
        points: [
          { code: PERMISSIONS.POLICY_CMD_FILTER_READ, label: '查看规则组、分级策略与模拟', kind: 'READ' },
          {
            code: PERMISSIONS.POLICY_CMD_FILTER_CREATE,
            label: '新建规则组、策略与导入基线模板',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.POLICY_CMD_FILTER_READ],
          },
          {
            code: PERMISSIONS.POLICY_CMD_FILTER_UPDATE,
            label: '编辑高危命令规则与分级策略',
            kind: 'WRITE',
            dependsOn: [PERMISSIONS.POLICY_CMD_FILTER_READ],
          },
          {
            code: PERMISSIONS.POLICY_CMD_FILTER_DELETE,
            label: '删除命令规则组与分级策略',
            kind: 'DELETE',
            dependsOn: [PERMISSIONS.POLICY_CMD_FILTER_READ],
          },
        ],
      },
    ],
  },
  {
    id: 'ops-audit',
    name: '监控与审计',
    menus: [
      {
        id: 'sessions',
        name: '会话管控',
        routePath: '/sessions',
        entryPerm: PERMISSIONS.SESSION_LIVE_READ,
        points: [
          { code: PERMISSIONS.SESSION_LIVE_READ, label: '查看活跃运维会话列表', kind: 'READ' },
          {
            code: PERMISSIONS.SESSION_LIVE_WATCH,
            label: '实时只读监看终端画面',
            kind: 'READ',
            dependsOn: [PERMISSIONS.SESSION_LIVE_READ],
          },
          {
            code: PERMISSIONS.SESSION_LIVE_KILL,
            label: '强制踢断活跃会话',
            kind: 'DANGER',
            dependsOn: [PERMISSIONS.SESSION_LIVE_READ],
          },
        ],
      },
      {
        id: 'audit',
        name: '审计与录像',
        routePath: '/audit',
        entryPerm: PERMISSIONS.AUDIT_LOG_READ,
        points: [
          { code: PERMISSIONS.AUDIT_LOG_READ, label: '查询五大合规审计台账', kind: 'READ' },
          {
            code: PERMISSIONS.AUDIT_RECORDING_REPLAY,
            label: '回放会话录像与全文检索',
            kind: 'READ',
            dependsOn: [PERMISSIONS.AUDIT_LOG_READ],
          },
        ],
      },
      {
        id: 'settings',
        name: '系统设置',
        routePath: '/settings',
        entryPerm: PERMISSIONS.SETTING_SYSTEM_READ,
        points: [
          { code: PERMISSIONS.SETTING_SYSTEM_READ, label: '查看系统设置参数', kind: 'READ' },
          {
            code: PERMISSIONS.SETTING_SYSTEM_UPDATE,
            label: '修改基础安全、SSH 与 RDP 参数',
            kind: 'DANGER',
            dependsOn: [PERMISSIONS.SETTING_SYSTEM_READ],
          },
        ],
      },
    ],
  },
];

export interface FlattenedPermissionPoint extends PermissionPoint {
  menuId: string;
  menuName: string;
  groupId: string;
  groupName: string;
}

export const ALL_MENU_NODES: PermissionMenuNode[] = PERMISSION_MENU_TREE.flatMap((g) => g.menus);

export const ALL_PERMISSION_POINTS: FlattenedPermissionPoint[] = PERMISSION_MENU_TREE.flatMap((g) =>
  g.menus.flatMap((m) =>
    m.points.map((p) => ({
      ...p,
      menuId: m.id,
      menuName: m.name,
      groupId: g.id,
      groupName: g.name,
    })),
  ),
);

export const ALL_PERMISSION_CODES: string[] = ALL_PERMISSION_POINTS.map((p) => p.code);

export const READ_ONLY_PERMISSION_CODES: string[] = ALL_PERMISSION_POINTS.filter(
  (p) => p.kind === 'READ',
).map((p) => p.code);

const POINT_BY_CODE = new Map<string, FlattenedPermissionPoint>(
  ALL_PERMISSION_POINTS.map((p) => [p.code, p]),
);

export function togglePermissionWithDeps(current: string[], code: string): string[] {
  const set = new Set(current);
  if (set.has(code)) {
    set.delete(code);
    for (const pt of ALL_PERMISSION_POINTS) {
      if (pt.dependsOn?.includes(code)) set.delete(pt.code);
    }
  } else {
    set.add(code);
    const meta = POINT_BY_CODE.get(code);
    if (meta?.dependsOn) {
      for (const dep of meta.dependsOn) set.add(dep);
    }
  }
  return Array.from(set);
}

export function applyPermissionBatchWithDeps(
  current: string[],
  codes: string[],
  mode: 'add' | 'remove',
): string[] {
  const set = new Set(current);
  if (mode === 'remove') {
    for (const c of codes) {
      set.delete(c);
      for (const pt of ALL_PERMISSION_POINTS) {
        if (pt.dependsOn?.includes(c)) set.delete(pt.code);
      }
    }
  } else {
    for (const c of codes) {
      set.add(c);
      const meta = POINT_BY_CODE.get(c);
      if (meta?.dependsOn) {
        for (const dep of meta.dependsOn) set.add(dep);
      }
    }
  }
  return Array.from(set);
}

export function hasPermission(
  roleCode: string | undefined,
  userPermissions: string[] | undefined,
  perm: string,
): boolean {
  if (roleCode === 'ADMIN') return true;
  if (!userPermissions) return false;
  return userPermissions.includes(perm);
}

export function hasAnyPermission(
  roleCode: string | undefined,
  userPermissions: string[] | undefined,
  required: string[],
): boolean {
  if (roleCode === 'ADMIN') return true;
  if (!userPermissions || required.length === 0) return false;
  return required.some((p) => userPermissions.includes(p));
}
