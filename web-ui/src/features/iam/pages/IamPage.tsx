import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MoreHorizontal,
  PanelLeftOpen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Users,
} from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { apiRequest } from '@/api/client';
import type { RoleCode } from '@/features/auth/auth.api';
import { DeptManagerDialog } from '@/features/iam/components/DeptManagerDialog';
import { IpRulesPanel } from '@/features/iam/components/IpRulesPanel';
import { RolesPanel, type RoleItem } from '@/features/iam/components/RolesPanel';
import { UserDetailDrawer } from '@/features/iam/components/UserDetailDrawer';
import { UserEffectivePermsDialog } from '@/features/iam/components/UserEffectivePermsDialog';
import {
  QuickPolicyModal,
  type QuickPolicyModalProps,
} from '@/features/policies/components/QuickPolicyModal';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { usePagination } from '@/shared/hooks/usePagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { PageHeader } from '@/shared/components/PageHeader';
import { TableSearchBar } from '@/shared/components/TableSearchBar';
import { PageHelpButton } from '@/shared/components/PageHelpButton';
import { PasswordStrengthMeter } from '@/shared/components/PasswordStrengthMeter';
import { TreeCategorySidebar } from '@/shared/components/TreeCategorySidebar';
import { DEFAULT_PAGE_SIZE } from '@/shared/constants/defaults';
import { USER_STATUS_LABELS } from '@/shared/constants/labels';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasPerm } from '@/shared/hooks/usePermission';
import { DEFAULT_PUBLIC_SETTINGS, usePublicSettings } from '@/shared/hooks/usePublicSettings';
import { toast } from '@/shared/stores/toast.store';
import { evaluatePasswordStrength } from '@/shared/utils/passwordStrength';
import { buildTree, flattenTree } from '@/shared/utils/tree';

interface DeptItem {
  id: string;
  parent_id: string | null;
  path_ids: string[];
  dept_name: string;
  sort_order: number;
  user_count: number;
  child_count: number;
}

interface UserItem {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  dept_id: string;
  role_code: RoleCode;
  role_codes?: string[];
  totp_enabled: boolean;
  user_status: string;
  valid_until?: string | null;
}

interface GroupItem {
  id: string;
  group_name: string;
  description: string | null;
  member_ids: string[];
}

const FALLBACK_ROLE_OPTIONS = [
  { value: 'OPERATOR', label: '运维人员 (OPERATOR)' },
  { value: 'ADMIN', label: '系统管理员 (ADMIN)' },
  { value: 'AUDITOR', label: '安全审计员 (AUDITOR)' },
];

const USER_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'ACTIVE（正常）' },
  { value: 'DISABLED', label: 'DISABLED（禁用）' },
  { value: 'LOCKED', label: 'LOCKED（锁定）' },
];

type TabKey = 'users' | 'groups' | 'roles' | 'ip_rules';

const IAM_SECTION_META: Record<TabKey, { title: string; description: string }> = {
  users: {
    title: '用户与部门',
    description: '管理组织部门树、系统用户账号、角色分配及账号启停状态',
  },
  groups: {
    title: '用户组',
    description: '跨部门虚拟用户组管理，便于在访问授权策略中批量赋权',
  },
  roles: {
    title: '角色与菜单权限',
    description: '配置系统内置及自定义角色的菜单可见性与接口操作权限，修改后实时生效',
  },
  ip_rules: {
    title: 'IP 黑白名单',
    description:
      '全局最外层网关访问防线，支持单 IP、CIDR、区间、通配符、批量录入与临时封禁',
  },
};

export function IamPage() {
  const queryClient = useQueryClient();
  const canCreateUser = useHasPerm(PERMISSIONS.IAM_USER_CREATE);
  const canUpdateUser = useHasPerm(PERMISSIONS.IAM_USER_UPDATE);
  const canDeleteUser = useHasPerm(PERMISSIONS.IAM_USER_DELETE);
  const canInspectPerms = useHasPerm(PERMISSIONS.POLICY_INSPECT_READ);
  const canCreateDept = useHasPerm(PERMISSIONS.IAM_DEPT_CREATE);
  const canUpdateDept = useHasPerm(PERMISSIONS.IAM_DEPT_UPDATE);
  const canDeleteDept = useHasPerm(PERMISSIONS.IAM_DEPT_DELETE);
  const canManageDepts = canCreateDept || canUpdateDept || canDeleteDept;
  const canCreateGroup = useHasPerm(PERMISSIONS.IAM_GROUP_CREATE);
  const [searchParams] = useSearchParams();
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const pwdMinLen = publicSettings.password_min_len || 8;
  const pwdRequireComplex = publicSettings.password_require_complex;
  const urlTab = searchParams.get('tab');
  const tab: TabKey =
    urlTab === 'groups' || urlTab === 'roles' || urlTab === 'ip_rules' ? urlTab : 'users';
  const [deptSidebarOpen, setDeptSidebarOpen] = React.useState(true);
  const [selectedDeptId, setSelectedDeptId] = React.useState<string>('ALL');
  const [userOpen, setUserOpen] = React.useState(false);
  const [editingUser, setEditingUser] = React.useState<UserItem | null>(null);
  const [inspectUser, setInspectUser] = React.useState<UserItem | null>(null);
  const [userStatus, setUserStatus] = React.useState<'ACTIVE' | 'DISABLED' | 'LOCKED'>('ACTIVE');
  const [deptOpen, setDeptOpen] = React.useState(false);
  const [groupOpen, setGroupOpen] = React.useState(false);
  const [membersGroup, setMembersGroup] = React.useState<GroupItem | null>(null);
  const [selectedMemberIds, setSelectedMemberIds] = React.useState<string[]>([]);
  const [memberSearch, setMemberSearch] = React.useState('');
  const [userSearch, setUserSearch] = React.useState('');
  const [groupSearch, setGroupSearch] = React.useState('');
  const [roleSearch, setRoleSearch] = React.useState('');
  const [detailUser, setDetailUser] = React.useState<UserItem | null>(null);
  const [quickPolicyPreset, setQuickPolicyPreset] = React.useState<
    QuickPolicyModalProps['preset'] | null
  >(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = React.useState<GroupItem | null>(null);
  const [deleteUserTarget, setDeleteUserTarget] = React.useState<UserItem | null>(null);
  const [resetMfaTarget, setResetMfaTarget] = React.useState<UserItem | null>(null);
  const showError = React.useCallback((msg: string | null) => {
    if (msg) toast.error(msg);
  }, []);

  const [username, setUsername] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [roleCodes, setRoleCodes] = React.useState<string[]>(['OPERATOR']);
  const [deptId, setDeptId] = React.useState('');
  const [newGroupName, setNewGroupName] = React.useState('');

  const [userErrors, setUserErrors] = React.useState<{
    username?: string;
    displayName?: string;
    deptId?: string;
    password?: string;
  }>({});
  const [groupNameError, setGroupNameError] = React.useState<string | undefined>(undefined);

  const [userPage, setUserPage] = React.useState(1);
  const [userPageSize, setUserPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);
  const [groupPage, setGroupPage] = React.useState(1);
  const [groupPageSize, setGroupPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);
  const debouncedUserSearch = useDebouncedValue(userSearch, 250);
  const debouncedGroupSearch = useDebouncedValue(groupSearch, 250);

  const { data: depts = [] } = useQuery({
    queryKey: ['iam', 'depts'],
    queryFn: () => apiRequest<DeptItem[]>('/iam/depts'),
  });
  const { data: usersPageData } = useQuery({
    queryKey: [
      'iam',
      'users',
      'page',
      {
        page: userPage,
        pageSize: userPageSize,
        deptId: selectedDeptId,
        q: debouncedUserSearch.trim(),
      },
    ],
    enabled: tab === 'users',
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(userPage),
        page_size: String(userPageSize),
      });
      if (selectedDeptId !== 'ALL') qs.set('dept_id', selectedDeptId);
      if (debouncedUserSearch.trim()) qs.set('q', debouncedUserSearch.trim());
      return apiRequest<{
        items: UserItem[];
        total: number;
        total_all: number;
        page: number;
        page_size: number;
      }>(`/iam/users/page?${qs.toString()}`);
    },
  });
  const pagedUsers = usersPageData?.items ?? [];
  const totalUsers = usersPageData?.total ?? 0;
  const totalAllUsers = usersPageData?.total_all ?? 0;
  const userTotalPages = Math.max(1, Math.ceil(totalUsers / userPageSize));

  React.useEffect(() => {
    if (userPage > userTotalPages) setUserPage(userTotalPages);
  }, [userPage, userTotalPages]);

  const { data: groupsPageData } = useQuery({
    queryKey: [
      'iam',
      'groups',
      'page',
      { page: groupPage, pageSize: groupPageSize, q: debouncedGroupSearch.trim() },
    ],
    enabled: tab === 'groups',
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(groupPage),
        page_size: String(groupPageSize),
      });
      if (debouncedGroupSearch.trim()) qs.set('q', debouncedGroupSearch.trim());
      return apiRequest<{
        items: GroupItem[];
        total: number;
        page: number;
        page_size: number;
      }>(`/iam/groups/page?${qs.toString()}`);
    },
  });
  const pagedGroups = groupsPageData?.items ?? [];
  const totalGroups = groupsPageData?.total ?? 0;
  const groupTotalPages = Math.max(1, Math.ceil(totalGroups / groupPageSize));

  React.useEffect(() => {
    if (groupPage > groupTotalPages) setGroupPage(groupTotalPages);
  }, [groupPage, groupTotalPages]);

  // 仅在打开「管理用户组成员」弹窗时按需加载用户选择列表
  const { data: users = [] } = useQuery({
    queryKey: ['iam', 'users'],
    enabled: Boolean(membersGroup),
    queryFn: () => apiRequest<UserItem[]>('/iam/users'),
  });
  // 仅在打开用户详情抽屉时按需加载用户组列表以展示归属组
  const { data: groups = [] } = useQuery({
    queryKey: ['iam', 'groups'],
    enabled: Boolean(detailUser),
    queryFn: () => apiRequest<GroupItem[]>('/iam/groups'),
  });
  const { data: roles = [] } = useQuery({
    queryKey: ['iam', 'roles'],
    queryFn: () => apiRequest<RoleItem[]>('/roles'),
  });

  const roleOptions = React.useMemo(
    () =>
      roles.length > 0
        ? roles.map((r) => ({ value: r.role_code, label: `${r.role_name} (${r.role_code})` }))
        : FALLBACK_ROLE_OPTIONS,
    [roles],
  );

  React.useEffect(() => {
    if (!deptId && depts[0]) setDeptId(depts[0].id);
  }, [depts, deptId]);

  const deptOptions = React.useMemo(
    () =>
      flattenTree(buildTree(depts)).map(({ item, depth }) => ({
        value: item.id,
        label: `${depth > 0 ? `${'　'.repeat(depth)}└─ ` : ''}${item.dept_name}`,
      })),
    [depts],
  );

  const deptTreeItems = React.useMemo(
    () =>
      depts.map((d) => ({
        ...d,
        label: d.dept_name,
        count: d.user_count,
      })),
    [depts],
  );

  const deptNameMap = React.useMemo(() => new Map(depts.map((d) => [d.id, d.dept_name])), [depts]);
  const roleNameMap = React.useMemo(() => {
    const map = new Map<string, string>([
      ['ADMIN', '系统管理员'],
      ['OPERATOR', '运维操作员'],
      ['AUDITOR', '安全审计员'],
    ]);
    for (const r of roles) map.set(r.role_code, r.role_name);
    return map;
  }, [roles]);

  const filteredMemberUsers = React.useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.display_name.toLowerCase().includes(q) ||
        (deptNameMap.get(u.dept_id) ?? '').toLowerCase().includes(q),
    );
  }, [users, memberSearch, deptNameMap]);

  const memberUsersPage = usePagination(filteredMemberUsers);
  const { setPage: setMemberUsersPage } = memberUsersPage;

  React.useEffect(() => {
    if (!membersGroup) {
      setMemberSearch('');
      setMemberUsersPage(1);
    }
  }, [membersGroup, setMemberUsersPage]);

  const saveUserMut = useMutation({
    mutationFn: () => {
      const finalRoles = roleCodes.length > 0 ? roleCodes : ['OPERATOR'];
      const primaryRole = finalRoles[0] ?? 'OPERATOR';
      if (editingUser) {
        return apiRequest(`/iam/users/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            display_name: displayName.trim() || editingUser.username,
            email: email.trim() || null,
            dept_id: deptId,
            role_code: primaryRole,
            role_codes: finalRoles,
            user_status: userStatus,
            valid_until: editingUser.valid_until ?? null,
            reset_password: password || null,
          }),
        });
      }
      return apiRequest('/iam/users', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          display_name: displayName.trim() || username.trim(),
          email: email.trim() || null,
          dept_id: deptId,
          role_code: primaryRole,
          role_codes: finalRoles,
          password,
        }),
      });
    },
    onSuccess: () => {
      setUsername('');
      setDisplayName('');
      setEmail('');
      setPassword('');
      setEditingUser(null);
      setUserOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['iam', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['iam', 'depts'] });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : '保存用户失败';
      if (msg.includes('密码')) {
        setUserErrors((prev) => ({ ...prev, password: msg }));
        return;
      }
      if (msg.includes('用户名')) {
        setUserErrors((prev) => ({ ...prev, username: msg }));
        return;
      }
      toast.error(msg);
    },
  });

  const setGroupMembersMut = useMutation({
    mutationFn: () =>
      apiRequest(`/iam/groups/${membersGroup?.id}/members`, {
        method: 'PUT',
        body: JSON.stringify({ user_ids: selectedMemberIds }),
      }),
    onSuccess: () => {
      toast.success('用户组成员已保存');
      setMembersGroup(null);
      void queryClient.invalidateQueries({ queryKey: ['iam', 'groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存用户组成员失败'),
  });

  const deleteGroupMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/iam/groups/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('用户组已删除');
      setDeleteGroupTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['iam', 'groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除用户组失败'),
  });

  const deleteUserMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/iam/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleteUserTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['iam', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['iam', 'depts'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除用户失败'),
  });

  const resetMfaMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/iam/users/${id}/reset-mfa`, { method: 'POST' }),
    onSuccess: () => {
      toast.success(`已重置「${resetMfaTarget?.username ?? ''}」的 MFA 绑定`);
      setResetMfaTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['iam', 'users'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '重置 MFA 失败'),
  });

  const createGroupMut = useMutation({
    mutationFn: () =>
      apiRequest('/iam/groups', {
        method: 'POST',
        body: JSON.stringify({ group_name: newGroupName.trim() }),
      }),
    onSuccess: () => {
      toast.success('用户组已创建');
      setNewGroupName('');
      setGroupOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['iam', 'groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '创建用户组失败'),
  });

  const sectionMeta = IAM_SECTION_META[tab];

  const ipRulesHelp = (
    <PageHelpButton
      title="IP 黑白名单说明"
      summary="全局最外层网关访问防线"
      sections={[
        {
          title: '匹配优先级与格式支持',
          items: [
            '拒绝优先（黑名单优先于白名单）；未配置任何白名单规则时默认放行非黑名单 IP。',
            '支持单 IPv4/IPv6、CIDR 网段、IP 起止区间与 IPv4 通配符（如 192.168.1.*），支持批量粘贴与临时封禁有效期。',
          ],
        },
      ]}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {tab === 'users' || tab === 'groups' ? (
        <PageHeader
          title={sectionMeta.title}
          description={sectionMeta.description}
          actions={
            tab === 'users' && canCreateUser ? (
              <Button
                onClick={() => {
                  setEditingUser(null);
                  setUsername('');
                  setDisplayName('');
                  setEmail('');
                  setPassword('');
                  setRoleCodes(['OPERATOR']);
                  setUserStatus('ACTIVE');
                  setUserOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                新建用户
              </Button>
            ) : tab === 'groups' && canCreateGroup ? (
              <Button onClick={() => setGroupOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                新建用户组
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {tab === 'users' ? (
        <div className="flex min-h-0 flex-1 gap-5">
          {deptSidebarOpen ? (
            <TreeCategorySidebar
              className="hidden shrink-0 lg:flex"
              resizableKey="iam_depts"
              title="组织部门"
              searchable
              items={deptTreeItems}
              allLabel="全部部门"
              allCount={totalAllUsers}
              selectedId={selectedDeptId}
              onSelect={(id) => {
                setSelectedDeptId(id);
                setUserPage(1);
              }}
              onManage={canManageDepts ? () => setDeptOpen(true) : undefined}
              onCollapse={() => setDeptSidebarOpen(false)}
            />
          ) : null}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2.5">
              {!deptSidebarOpen ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="hidden lg:inline-flex"
                  onClick={() => setDeptSidebarOpen(true)}
                  data-tooltip="展开左侧组织部门栏"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                  部门
                </Button>
              ) : null}
              <TableSearchBar
                value={userSearch}
                onChange={(v) => {
                  setUserSearch(v);
                  setUserPage(1);
                }}
                placeholder="搜索用户名、姓名、部门或角色..."
                className="flex-1"
              />
            </div>

            <DataTableShell
              fillHeight
              footer={
              <DataPagination
                page={userPage}
                pageSize={userPageSize}
                total={totalUsers}
                totalPages={userTotalPages}
                onPageChange={setUserPage}
                onPageSizeChange={(nextSize) => {
                  setUserPageSize(nextSize);
                  setUserPage(1);
                }}
              />
            }
          >
            <table className="w-full min-w-[860px] table-fixed text-left text-sm">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="w-[126px] px-3 py-2.5 font-medium">用户名</th>
                  <th className="w-[140px] px-3 py-2.5 font-medium">姓名</th>
                  <th className="px-3 py-2.5 font-medium">所属部门</th>
                  <th className="w-[116px] px-3 py-2.5 font-medium">角色</th>
                  <th className="w-[64px] px-3 py-2.5 text-center font-medium">MFA</th>
                  <th className="w-[78px] px-3 py-2.5 font-medium">状态</th>
                  <th className="hf-sticky-col hf-sticky-right-edge right-0 w-[176px] px-3 py-2.5 text-right font-medium">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {pagedUsers.map((u) => {
                  const statusMeta = USER_STATUS_LABELS[u.user_status] ?? {
                    label: u.user_status,
                    tone: 'neutral' as const,
                  };
                  return (
                    <tr key={u.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                      <td className="truncate px-3 py-2.5 font-mono text-[13px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setDetailUser(u)}
                          className="text-[hsl(var(--primary))] hover:underline"
                          data-tooltip="点击查看用户详情、所属组与可达资产"
                        >
                          {u.username}
                        </button>
                      </td>
                      <td className="break-words px-3 py-2.5 leading-snug">
                        <button
                          type="button"
                          onClick={() => setDetailUser(u)}
                          className="text-left hover:underline"
                        >
                          {u.display_name}
                        </button>
                      </td>
                      <td className="break-words px-3 py-2.5 text-[13px] leading-snug text-[hsl(var(--muted-foreground))]">
                        {deptNameMap.get(u.dept_id) ?? '-'}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {(u.role_codes && u.role_codes.length > 0
                            ? u.role_codes
                            : [u.role_code]
                          ).map((rc) => (
                            <Badge key={rc} tone={rc === 'ADMIN' ? 'primary' : 'neutral'}>
                              {roleNameMap.get(rc) ?? rc}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className="inline-flex items-center justify-center"
                          data-tooltip={
                            u.totp_enabled
                              ? '已绑定 TOTP 多因素认证'
                              : '未绑定多因素认证'
                          }
                        >
                          {u.totp_enabled ? (
                            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <ShieldOff className="h-4 w-4 text-[hsl(var(--muted-foreground)/0.45)]" />
                          )}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                      </td>
                      <td className="hf-sticky-col hf-sticky-right-edge right-0 whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                        {canInspectPerms ? (
                          <Button
                            variant="soft"
                            data-tooltip="反查该用户当前所有可达主机与授权来源"
                            onClick={() => setInspectUser(u)}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            权限
                          </Button>
                        ) : null}
                        {canUpdateUser ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingUser(u);
                              setUsername(u.username);
                              setDisplayName(u.display_name);
                              setEmail(u.email ?? '');
                              setDeptId(u.dept_id);
                              setRoleCodes(
                                u.role_codes && u.role_codes.length > 0
                                  ? u.role_codes
                                  : [u.role_code],
                              );
                              setUserStatus(
                                u.user_status === 'DISABLED'
                                  ? 'DISABLED'
                                  : u.user_status === 'LOCKED'
                                    ? 'LOCKED'
                                    : 'ACTIVE',
                              );
                              setPassword('');
                              setUserOpen(true);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            编辑
                          </Button>
                        ) : null}
                        {(u.totp_enabled && canUpdateUser) || canDeleteUser ? (
                          <DropdownMenu.Root>
                            <DropdownMenu.Trigger asChild>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="px-1.5"
                                data-tooltip="更多操作"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Portal>
                              <DropdownMenu.Content
                                side="bottom"
                                align="end"
                                sideOffset={4}
                                className="z-50 min-w-[136px] rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 text-[hsl(var(--foreground))] shadow-lg"
                              >
                                {u.totp_enabled && canUpdateUser ? (
                                  <DropdownMenu.Item
                                    onSelect={() => setResetMfaTarget(u)}
                                    className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs text-amber-600 outline-none hover:bg-amber-500/10 dark:text-amber-400"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    重置 MFA
                                  </DropdownMenu.Item>
                                ) : null}
                                {u.totp_enabled && canUpdateUser && canDeleteUser ? (
                                  <DropdownMenu.Separator className="my-1 h-px bg-[hsl(var(--border))]" />
                                ) : null}
                                {canDeleteUser ? (
                                  <DropdownMenu.Item
                                    onSelect={() => setDeleteUserTarget(u)}
                                    className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs text-[hsl(var(--destructive))] outline-none hover:bg-[hsl(var(--destructive)/0.1)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    删除用户
                                  </DropdownMenu.Item>
                                ) : null}
                              </DropdownMenu.Content>
                            </DropdownMenu.Portal>
                          </DropdownMenu.Root>
                        ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </DataTableShell>
          </div>
        </div>
      ) : tab === 'groups' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <TableSearchBar
            value={groupSearch}
            onChange={(v) => {
              setGroupSearch(v);
              setGroupPage(1);
            }}
            placeholder="搜索用户组名称或备注..."
          />
          {pagedGroups.length === 0 ? (
            <EmptyState title={groupSearch.trim() ? '未找到匹配的用户组' : '暂无用户组'} />
          ) : (
            <DataTableShell
            fillHeight
            footer={
              <DataPagination
                page={groupPage}
                pageSize={groupPageSize}
                total={totalGroups}
                totalPages={groupTotalPages}
                onPageChange={setGroupPage}
                onPageSizeChange={(nextSize) => {
                  setGroupPageSize(nextSize);
                  setGroupPage(1);
                }}
              />
            }
          >
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="px-4 py-2.5 font-medium">用户组名称</th>
                  <th className="px-4 py-2.5 font-medium">成员数</th>
                  <th className="px-4 py-2.5 font-medium">备注</th>
                  <th className="px-4 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {pagedGroups.map((g) => (
                  <tr key={g.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                    <td className="px-4 py-2.5 font-semibold">{g.group_name}</td>
                    <td className="px-4 py-2.5 tabular-nums">{g.member_ids.length} 人</td>
                    <td className="px-4 py-2.5 text-[13px] text-[hsl(var(--muted-foreground))]">
                      {g.description ?? '-'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        variant="soft"
                        onClick={() =>
                          setQuickPolicyPreset({
                            groupId: g.id,
                            defaultPolicyName: `${g.group_name}-访问授权`,
                          })
                        }
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        授权
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setMembersGroup(g);
                          setSelectedMemberIds(g.member_ids);
                          setMemberSearch('');
                        }}
                      >
                        <Users className="h-3.5 w-3.5" />
                        维护成员
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setDeleteGroupTarget(g)}>
                        <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTableShell>
          )}
        </div>
      ) : tab === 'roles' ? (
        <RolesPanel
          onError={showError}
          renderHeader={(actions) => (
            <PageHeader
              title={sectionMeta.title}
              description={sectionMeta.description}
              actions={actions}
            />
          )}
        />
      ) : (
        <IpRulesPanel
          renderHeader={(actions) => (
            <PageHeader
              title={sectionMeta.title}
              description={sectionMeta.description}
              help={ipRulesHelp}
              actions={actions}
            />
          )}
        />
      )}

      <AppDialog
        open={userOpen}
        onOpenChange={(open) => {
          setUserOpen(open);
          if (!open) {
            setEditingUser(null);
            setUserErrors({});
          }
        }}
        title={editingUser ? `编辑用户 · ${editingUser.username}` : '新建系统用户'}
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const errs: {
              username?: string;
              displayName?: string;
              deptId?: string;
              password?: string;
            } = {};
            if (!editingUser && !username.trim()) errs.username = '请输入用户名';
            if (!displayName.trim()) errs.displayName = '请输入显示姓名';
            if (!deptId) errs.deptId = '请选择所属部门';
            if (!editingUser) {
              const check = evaluatePasswordStrength(
                password,
                { minLen: pwdMinLen, requireComplex: pwdRequireComplex },
                '初始密码',
                username,
              );
              if (!check.valid) errs.password = check.errorMessage;
            } else if (password.length > 0) {
              const check = evaluatePasswordStrength(
                password,
                { minLen: pwdMinLen, requireComplex: pwdRequireComplex },
                '新密码',
                editingUser.username,
              );
              if (!check.valid) errs.password = check.errorMessage;
            }
            if (Object.keys(errs).length > 0) {
              setUserErrors(errs);
              return;
            }
            setUserErrors({});
            saveUserMut.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <FormFieldRow id="u-name" label="用户名" required error={userErrors.username}>
              <Input
                id="u-name"
                invalid={Boolean(userErrors.username)}
                value={username}
                disabled={Boolean(editingUser)}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (userErrors.username) {
                    setUserErrors((prev) => ({ ...prev, username: undefined }));
                  }
                }}
              />
            </FormFieldRow>
            <FormFieldRow id="u-disp" label="显示姓名" required error={userErrors.displayName}>
              <Input
                id="u-disp"
                invalid={Boolean(userErrors.displayName)}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (userErrors.displayName) {
                    setUserErrors((prev) => ({ ...prev, displayName: undefined }));
                  }
                }}
              />
            </FormFieldRow>
          </div>
          <FormFieldRow id="u-dept" label="所属部门" required error={userErrors.deptId}>
            <AppSelect
              value={deptId}
              onValueChange={(v) => {
                setDeptId(v);
                if (userErrors.deptId) {
                  setUserErrors((prev) => ({ ...prev, deptId: undefined }));
                }
              }}
              options={deptOptions}
            />
          </FormFieldRow>
          <FormFieldRow
            id="u-roles"
            label={`绑定角色（已选 ${roleCodes.length} 项，支持多选，权限自动取并集）`}
            required
          >
            <div className="space-y-2 rounded-[var(--radius)] border border-[hsl(var(--border))] p-2.5 text-xs">
              {roleOptions.length > 8 ? (
                <TableSearchBar
                  value={roleSearch}
                  onChange={setRoleSearch}
                  placeholder="搜索角色名称或编码..."
                  className="max-w-none"
                />
              ) : null}
              <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto pr-1">
                {roleOptions
                  .filter((opt) => {
                    const q = roleSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      opt.label.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q)
                    );
                  })
                  .map((opt) => {
                    const checked = roleCodes.includes(opt.value);
                    return (
                      <label
                        key={opt.value}
                        className="flex cursor-pointer items-center gap-1.5 rounded-[var(--radius)] border border-[hsl(var(--border))] px-2.5 py-1 hover:bg-[hsl(var(--muted)/0.4)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setRoleCodes((prev) => {
                              if (prev.includes(opt.value)) {
                                // 至少保留一个角色
                                if (prev.length <= 1) return prev;
                                return prev.filter((c) => c !== opt.value);
                              }
                              return [...prev, opt.value];
                            });
                          }}
                          className="accent-[hsl(var(--primary))]"
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
              </div>
            </div>
          </FormFieldRow>
          {editingUser ? (
            <FormFieldRow id="u-status" label="账号状态（禁用/锁定立即踢线）">
              <AppSelect
                value={userStatus}
                onValueChange={(v) =>
                  setUserStatus(v === 'DISABLED' ? 'DISABLED' : v === 'LOCKED' ? 'LOCKED' : 'ACTIVE')
                }
                options={USER_STATUS_OPTIONS}
              />
            </FormFieldRow>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <FormFieldRow id="u-email" label="邮箱">
              <Input id="u-email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </FormFieldRow>
            <FormFieldRow
              id="u-pwd"
              label={
                editingUser
                  ? '重置密码（留空不修改）'
                  : `初始密码（至少 ${pwdMinLen} 位${pwdRequireComplex ? '，需强密码' : ''}）`
              }
              required={!editingUser}
              error={userErrors.password}
            >
              <Input
                id="u-pwd"
                type="password"
                invalid={Boolean(userErrors.password)}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (userErrors.password) {
                    setUserErrors((prev) => ({ ...prev, password: undefined }));
                  }
                }}
              />
              <PasswordStrengthMeter
                password={password}
                minLen={pwdMinLen}
                requireComplex={pwdRequireComplex}
                username={editingUser?.username ?? username}
              />
            </FormFieldRow>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setUserOpen(false)}>
              取消
            </Button>
            <Button type="submit" disabled={saveUserMut.isPending}>
              保存
            </Button>
          </div>
        </form>
      </AppDialog>

      <AppDialog
        open={Boolean(membersGroup)}
        onOpenChange={(open) => !open && setMembersGroup(null)}
        title={`维护用户组成员 · ${membersGroup?.group_name ?? ''}`}
        description="勾选需要加入该用户组的成员，保存后关联的访问授权策略将立即生效"
        size="MD"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
              <Input
                value={memberSearch}
                onChange={(e) => {
                  setMemberSearch(e.target.value);
                  setMemberUsersPage(1);
                }}
                placeholder="搜索用户名、姓名或部门..."
                className="h-9 pl-9 text-sm"
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[hsl(var(--muted-foreground))]">
                已选{' '}
                <strong className="text-[hsl(var(--foreground))]">
                  {selectedMemberIds.length}
                </strong>{' '}
                / {users.length} 人
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setSelectedMemberIds(users.map((u) => u.id))}
              >
                全选
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setSelectedMemberIds([])}
              >
                清空
              </Button>
            </div>
          </div>

          <div className="max-h-[360px] divide-y divide-[hsl(var(--border))] overflow-y-auto rounded-[var(--radius)] border border-[hsl(var(--border))]">
            {memberUsersPage.pageItems.length === 0 ? (
              <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                未找到匹配用户
              </p>
            ) : (
              memberUsersPage.pageItems.map((u) => {
                const checked = selectedMemberIds.includes(u.id);
                return (
                  <label
                    key={u.id}
                    className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs hover:bg-[hsl(var(--muted)/0.45)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedMemberIds((prev) =>
                            e.target.checked
                              ? [...prev, u.id]
                              : prev.filter((id) => id !== u.id),
                          )
                        }
                        className="accent-[hsl(var(--primary))]"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{u.display_name}</span>
                          <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                            {u.username}
                          </span>
                        </div>
                        <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                          部门：{deptNameMap.get(u.dept_id) ?? '默认部门'}
                        </p>
                      </div>
                    </div>
                    <Badge tone={u.role_code === 'ADMIN' ? 'primary' : 'neutral'}>
                      {roleNameMap.get(u.role_code) ?? u.role_code}
                    </Badge>
                  </label>
                );
              })
            )}
          </div>

          <DataPagination
            page={memberUsersPage.page}
            pageSize={memberUsersPage.pageSize}
            total={memberUsersPage.total}
            totalPages={memberUsersPage.totalPages}
            onPageChange={memberUsersPage.setPage}
            onPageSizeChange={memberUsersPage.setPageSize}
          />

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => setMembersGroup(null)}>
              取消
            </Button>
            <Button
              onClick={() => setGroupMembersMut.mutate()}
              disabled={setGroupMembersMut.isPending}
            >
              {setGroupMembersMut.isPending ? '保存中...' : '保存成员'}
            </Button>
          </div>
        </div>
      </AppDialog>

      <ConfirmDeleteDialog
        open={Boolean(deleteGroupTarget)}
        onOpenChange={(open) => !open && setDeleteGroupTarget(null)}
        title="删除用户组"
        targetName={deleteGroupTarget?.group_name ?? ''}
        impactSummary={
          deleteGroupTarget && deleteGroupTarget.member_ids.length > 0
            ? `该用户组当前包含 ${deleteGroupTarget.member_ids.length} 名成员，删除后将自动解除成员关联。`
            : undefined
        }
        loading={deleteGroupMut.isPending}
        onConfirm={() => deleteGroupTarget && deleteGroupMut.mutate(deleteGroupTarget.id)}
      />

      <DeptManagerDialog
        open={deptOpen}
        onOpenChange={setDeptOpen}
        depts={depts}
        canCreate={canCreateDept}
        canUpdate={canUpdateDept}
        canDelete={canDeleteDept}
        onDeletedDept={(deletedId) => {
          if (selectedDeptId === deletedId) {
            setSelectedDeptId('ALL');
          }
        }}
      />

      <AppDialog
        open={groupOpen}
        onOpenChange={(open) => {
          setGroupOpen(open);
          if (!open) setGroupNameError(undefined);
        }}
        title="新建用户组"
        size="SM"
      >
        <div className="space-y-4">
          <FormFieldRow id="g-name" label="用户组名称" required error={groupNameError}>
            <Input
              id="g-name"
              invalid={Boolean(groupNameError)}
              value={newGroupName}
              onChange={(e) => {
                setNewGroupName(e.target.value);
                if (groupNameError) setGroupNameError(undefined);
              }}
            />
          </FormFieldRow>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setGroupOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                if (!newGroupName.trim()) {
                  setGroupNameError('请输入用户组名称');
                  return;
                }
                setGroupNameError(undefined);
                createGroupMut.mutate();
              }}
            >
              创建
            </Button>
          </div>
        </div>
      </AppDialog>

      <ConfirmDeleteDialog
        open={Boolean(deleteUserTarget)}
        onOpenChange={(open) => !open && setDeleteUserTarget(null)}
        title="删除用户"
        targetName={deleteUserTarget?.username ?? ''}
        impactSummary="删除后将立即切断该用户的所有活跃连接并清理其收藏与分组关联。"
        loading={deleteUserMut.isPending}
        onConfirm={() => deleteUserTarget && deleteUserMut.mutate(deleteUserTarget.id)}
      />

      <ConfirmDeleteDialog
        open={Boolean(resetMfaTarget)}
        onOpenChange={(open) => !open && setResetMfaTarget(null)}
        title="重置用户 MFA"
        targetName={resetMfaTarget?.username ?? ''}
        impactSummary="重置后将清除该用户的 TOTP 密钥与所有剩余应急恢复码，用户下次登录时可重新扫码绑定。"
        confirmLabel="确认重置"
        loading={resetMfaMut.isPending}
        onConfirm={() => resetMfaTarget && resetMfaMut.mutate(resetMfaTarget.id)}
      />

      <UserDetailDrawer
        user={detailUser}
        deptName={detailUser ? (deptNameMap.get(detailUser.dept_id) ?? '默认部门') : ''}
        roleName={detailUser ? (roleNameMap.get(detailUser.role_code) ?? detailUser.role_code) : ''}
        groups={groups}
        onClose={() => setDetailUser(null)}
        onQuickAuthorize={(u) => {
          setQuickPolicyPreset({
            userId: u.id,
            defaultPolicyName: `${u.username}-访问授权`,
          });
        }}
      />

      <UserEffectivePermsDialog
        user={inspectUser}
        onOpenChange={(open) => !open && setInspectUser(null)}
        onQuickAuthorize={(u) => {
          setQuickPolicyPreset({
            userId: u.id,
            defaultPolicyName: `${u.username}-访问授权`,
          });
        }}
      />

      <QuickPolicyModal
        open={Boolean(quickPolicyPreset)}
        onOpenChange={(open) => !open && setQuickPolicyPreset(null)}
        preset={quickPolicyPreset ?? undefined}
      />
    </div>
  );
}

