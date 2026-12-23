import {
  Activity,
  FileSearch,
  KeyRound,
  LayoutDashboard,
  Monitor,
  Radio,
  Server,
  Settings,
  ShieldCheck,
  TerminalSquare,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

import { PERMISSIONS } from '@/shared/constants/permissions';

export interface NavSubItem {
  title: string;
  to: string;
  tab?: string;
  anyPerms?: string[];
}

export interface NavItem {
  id: string;
  title: string;
  to: string;
  icon: LucideIcon;
  anyPerms: string[];
  children?: NavSubItem[];
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export const SIDEBAR_NAV_GROUPS: NavGroup[] = [
  {
    id: 'overview',
    label: '总览',
    items: [
      {
        id: 'workbench',
        title: '工作台',
        to: '/workbench',
        icon: Monitor,
        anyPerms: [PERMISSIONS.WORKBENCH_ACCESS],
      },
      {
        id: 'dashboard',
        title: '运营概览',
        to: '/dashboard',
        icon: LayoutDashboard,
        anyPerms: [PERMISSIONS.DASHBOARD_READ],
      },
    ],
  },
  {
    id: 'resources',
    label: '资产与凭据',
    items: [
      {
        id: 'assets',
        title: '资产管理',
        to: '/assets',
        icon: Server,
        anyPerms: [
          PERMISSIONS.ASSET_HOST_READ,
          PERMISSIONS.ASSET_HOST_CREATE,
          PERMISSIONS.ASSET_HOST_UPDATE,
          PERMISSIONS.ASSET_HOST_DELETE,
          PERMISSIONS.ASSET_HOST_IMPORT,
          PERMISSIONS.ASSET_GROUP_CREATE,
          PERMISSIONS.ASSET_GROUP_UPDATE,
          PERMISSIONS.ASSET_GROUP_DELETE,
        ],
      },
      {
        id: 'vault',
        title: '凭据保险箱',
        to: '/vault',
        icon: KeyRound,
        anyPerms: [
          PERMISSIONS.VAULT_CRED_READ,
          PERMISSIONS.VAULT_CRED_CREATE,
          PERMISSIONS.VAULT_CRED_UPDATE,
          PERMISSIONS.VAULT_CRED_DELETE,
        ],
      },
      {
        id: 'ops-snippets',
        title: '常用命令集',
        to: '/ops/snippets',
        icon: TerminalSquare,
        anyPerms: [PERMISSIONS.WORKBENCH_ACCESS],
      },
    ],
  },
  {
    id: 'access-iam',
    label: '权限与安全',
    items: [
      {
        id: 'iam',
        title: '用户与安全',
        to: '/iam',
        icon: Users,
        anyPerms: [
          PERMISSIONS.IAM_USER_READ,
          PERMISSIONS.IAM_GROUP_READ,
          PERMISSIONS.IAM_ROLE_READ,
          PERMISSIONS.IAM_IP_RULE_READ,
        ],
        children: [
          {
            title: '用户与部门',
            to: '/iam?tab=users',
            tab: 'users',
            anyPerms: [PERMISSIONS.IAM_USER_READ],
          },
          {
            title: '用户组',
            to: '/iam?tab=groups',
            tab: 'groups',
            anyPerms: [PERMISSIONS.IAM_GROUP_READ],
          },
          {
            title: '角色与菜单权限',
            to: '/iam?tab=roles',
            tab: 'roles',
            anyPerms: [PERMISSIONS.IAM_ROLE_READ],
          },
          {
            title: 'IP 黑白名单',
            to: '/iam?tab=ip_rules',
            tab: 'ip_rules',
            anyPerms: [PERMISSIONS.IAM_IP_RULE_READ],
          },
        ],
      },
      {
        id: 'policies',
        title: '访问授权',
        to: '/policies',
        icon: ShieldCheck,
        anyPerms: [
          PERMISSIONS.POLICY_ACCESS_READ,
          PERMISSIONS.POLICY_CMD_FILTER_READ,
        ],
        children: [
          {
            title: '授权策略',
            to: '/policies?tab=access',
            tab: 'access',
            anyPerms: [PERMISSIONS.POLICY_ACCESS_READ],
          },
          {
            title: '命令过滤规则',
            to: '/policies?tab=cmd_rules',
            tab: 'cmd_rules',
            anyPerms: [PERMISSIONS.POLICY_CMD_FILTER_READ],
          },
        ],
      },
    ],
  },
  {
    id: 'ops-audit',
    label: '监控与审计',
    items: [
      {
        id: 'sessions',
        title: '会话管控',
        to: '/sessions',
        icon: Radio,
        anyPerms: [
          PERMISSIONS.SESSION_LIVE_READ,
          PERMISSIONS.SESSION_LIVE_WATCH,
          PERMISSIONS.SESSION_LIVE_KILL,
        ],
      },
      {
        id: 'audit',
        title: '审计与录像',
        to: '/audit',
        icon: FileSearch,
        anyPerms: [PERMISSIONS.AUDIT_LOG_READ, PERMISSIONS.AUDIT_RECORDING_REPLAY],
        children: [
          { title: '会话与录像', to: '/audit?tab=sessions', tab: 'sessions' },
          { title: '终端命令', to: '/audit?tab=commands', tab: 'commands' },
          { title: '文件传输', to: '/audit?tab=files', tab: 'files' },
          { title: '登录审计', to: '/audit?tab=logins', tab: 'logins' },
          { title: '配置变更', to: '/audit?tab=changes', tab: 'changes' },
          { title: '录像全文检索', to: '/audit?tab=search', tab: 'search' },
        ],
      },
      {
        id: 'system-monitor',
        title: '系统监控',
        to: '/system-monitor',
        icon: Activity,
        anyPerms: [PERMISSIONS.SETTING_SYSTEM_READ],
      },
      {
        id: 'tools',
        title: '实用工具',
        to: '/tools',
        icon: Wrench,
        anyPerms: [PERMISSIONS.ASSET_HOST_READ, PERMISSIONS.SETTING_SYSTEM_READ],
      },
      {
        id: 'settings',
        title: '系统设置',
        to: '/settings',
        icon: Settings,
        anyPerms: [PERMISSIONS.SETTING_SYSTEM_READ, PERMISSIONS.SETTING_SYSTEM_UPDATE],
      },
    ],
  },
];

export const ADMIN_SIDEBAR_STORAGE_KEY = 'hopfort_admin_sidebar_collapsed';

