import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Plus, Server, User as UserIcon } from 'lucide-react';
import * as React from 'react';

import { apiRequest, buildQueryString, type PageResponse } from '@/api/client';
import { AppDrawer } from '@/shared/components/AppDrawer';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { SESSION_CLOSE_REASON_LABELS, USER_STATUS_LABELS } from '@/shared/constants/labels';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasPerm } from '@/shared/hooks/usePermission';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { formatDateTime, formatDuration } from '@/shared/utils/format';

export interface DrawerUserItem {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  dept_id: string;
  role_code: string;
  user_status: string;
  totp_enabled: boolean;
}

interface UserGroupItem {
  id: string;
  group_name: string;
  member_ids: string[];
}

interface UserGrantInspect {
  asset_id: string;
  asset_name: string;
  address: string;
  os_type: string;
  allowed_accounts: string[];
  policy_names: string[];
}

interface SessionLogItem {
  id: string;
  session_code: string;
  username: string;
  protocol: string;
  asset_name: string;
  account_name: string;
  started_at: string;
  ended_at: string | null;
  close_reason: string | null;
}

export interface UserDetailDrawerProps {
  user: DrawerUserItem | null;
  deptName: string;
  roleName: string;
  groups: UserGroupItem[];
  onClose: () => void;
  onQuickAuthorize: (user: DrawerUserItem) => void;
}

type DrawerTab = 'overview' | 'assets' | 'sessions';

export function UserDetailDrawer({
  user,
  deptName,
  roleName,
  groups,
  onClose,
  onQuickAuthorize,
}: UserDetailDrawerProps) {
  const queryClient = useQueryClient();
  const [tab, setTab] = React.useState<DrawerTab>('overview');
  const canReadPolicies = useHasPerm(PERMISSIONS.POLICY_ACCESS_READ);
  const canReadAuditSessions = useHasPerm(PERMISSIONS.AUDIT_LOG_READ);

  React.useEffect(() => {
    if (user) setTab('overview');
  }, [user]);

  const { data: grants = [], isLoading: loadingGrants } = useQuery({
    queryKey: ['policies', 'inspect', 'user', user?.id],
    enabled: Boolean(user) && canReadPolicies,
    queryFn: () => apiRequest<UserGrantInspect[]>(`/policies/inspect/user/${user?.id}`),
  });

  const { data: userSessionsRes } = useQuery({
    queryKey: ['audit', 'sessions', 'user', user?.username],
    enabled: Boolean(user) && canReadAuditSessions && tab === 'sessions',
    queryFn: () =>
      apiRequest<PageResponse<SessionLogItem>>(
        `/audit/sessions${buildQueryString({ username: user?.username, page: 1, page_size: 20 })}`,
      ),
  });

  const userSessions = userSessionsRes?.items ?? [];

  const toggleGroupMut = useMutation({
    mutationFn: ({ group, join }: { group: UserGroupItem; join: boolean }) => {
      if (!user) return Promise.resolve();
      const nextIds = join
        ? Array.from(new Set([...group.member_ids, user.id]))
        : group.member_ids.filter((id) => id !== user.id);
      return apiRequest(`/iam/groups/${group.id}/members`, {
        method: 'PUT',
        body: JSON.stringify({ user_ids: nextIds }),
      });
    },
    onSuccess: () => {
      toast.success('所属用户组已更新');
      void queryClient.invalidateQueries({ queryKey: ['iam', 'groups'] });
      void queryClient.invalidateQueries({ queryKey: ['policies', 'inspect', 'user', user?.id] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新用户组失败'),
  });

  if (!user) return null;

  const statusMeta = USER_STATUS_LABELS[user.user_status] ?? {
    label: user.user_status,
    tone: 'neutral' as const,
  };

  return (
    <AppDrawer
      open={Boolean(user)}
      onOpenChange={(open) => !open && onClose()}
      title={`${user.display_name} (${user.username})`}
      subtitle={`${deptName} · ${roleName}`}
      headerExtra={
        <Button size="sm" onClick={() => onQuickAuthorize(user)}>
          <Plus className="h-3.5 w-3.5" />
          快捷授权
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-1 border-b border-[hsl(var(--border))]">
          {(
            [
              ['overview', '概览与用户组', UserIcon],
              ['assets', `可达资产 (${grants.length})`, Server],
              ['sessions', '近期会话', History],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                'inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors',
                tab === key
                  ? 'border-[hsl(var(--primary))] text-[hsl(var(--primary))]'
                  : 'border-transparent text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {tab === 'overview' ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.2)] p-4 text-xs">
              <div>
                <p className="text-[hsl(var(--muted-foreground))]">用户名</p>
                <p className="mt-0.5 font-mono font-medium">{user.username}</p>
              </div>
              <div>
                <p className="text-[hsl(var(--muted-foreground))]">显示姓名</p>
                <p className="mt-0.5 font-medium">{user.display_name}</p>
              </div>
              <div>
                <p className="text-[hsl(var(--muted-foreground))]">所属部门</p>
                <p className="mt-0.5 font-medium">{deptName}</p>
              </div>
              <div>
                <p className="text-[hsl(var(--muted-foreground))]">角色权限</p>
                <p className="mt-0.5 font-medium">{roleName}</p>
              </div>
              <div>
                <p className="text-[hsl(var(--muted-foreground))]">邮箱</p>
                <p className="mt-0.5 font-mono">{user.email || '-'}</p>
              </div>
              <div>
                <p className="text-[hsl(var(--muted-foreground))]">账号状态 / MFA</p>
                <div className="mt-1 flex items-center gap-2">
                  <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                  <Badge tone="neutral">{user.totp_enabled ? '已绑定 MFA' : '未绑定 MFA'}</Badge>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold">所属用户组（勾选即刻生效，自动继承组授权）</h3>
              </div>
              {groups.length === 0 ? (
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  暂无用户组，可在左侧「用户组」菜单中创建
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {groups.map((g) => {
                    const isMember = g.member_ids.includes(user.id);
                    return (
                      <label
                        key={g.id}
                        className={cn(
                          'flex cursor-pointer items-center justify-between rounded-[var(--radius)] border px-3 py-2 text-xs transition-colors',
                          isMember
                            ? 'border-[hsl(var(--primary)/0.45)] bg-[hsl(var(--primary)/0.06)] font-medium'
                            : 'border-[hsl(var(--border))] hover:bg-[hsl(var(--muted)/0.4)]',
                        )}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <input
                            type="checkbox"
                            checked={isMember}
                            disabled={toggleGroupMut.isPending}
                            onChange={(e) =>
                              toggleGroupMut.mutate({ group: g, join: e.target.checked })
                            }
                            className="accent-[hsl(var(--primary))]"
                          />
                          <span className="truncate">{g.group_name}</span>
                        </span>
                        <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                          {g.member_ids.length} 人
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : tab === 'assets' ? (
          loadingGrants ? (
            <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
              正在计算合并授权...
            </p>
          ) : grants.length === 0 ? (
            <EmptyState
              title="该用户当前无可访问资产"
              description="点击右上角「快捷授权」即可直接为其分配主机访问权限"
            />
          ) : (
            <div className="overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-[hsl(var(--muted-foreground))]">
                    <th className="px-3 py-2 font-medium">主机资产</th>
                    <th className="px-3 py-2 font-medium">地址</th>
                    <th className="px-3 py-2 font-medium">允许账号</th>
                    <th className="px-3 py-2 font-medium">来源策略</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[hsl(var(--border))]">
                  {grants.map((g) => (
                    <tr key={g.asset_id}>
                      <td className="px-3 py-2 font-medium">{g.asset_name}</td>
                      <td className="px-3 py-2 font-mono">{g.address}</td>
                      <td className="px-3 py-2 font-mono">{g.allowed_accounts.join(', ')}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {g.policy_names.map((name) => (
                            <Badge key={name} tone="neutral">
                              {name}
                            </Badge>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : userSessions.length === 0 ? (
          <EmptyState title="该用户暂无历史会话记录" />
        ) : (
          <div className="overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-[hsl(var(--muted-foreground))]">
                  <th className="px-3 py-2 font-medium">主机 / 账号</th>
                  <th className="px-3 py-2 font-medium">协议</th>
                  <th className="px-3 py-2 font-medium">开始时间</th>
                  <th className="px-3 py-2 font-medium">时长</th>
                  <th className="px-3 py-2 font-medium">状态</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {userSessions.map((s) => {
                  const sm = s.close_reason
                    ? (SESSION_CLOSE_REASON_LABELS[s.close_reason] ?? {
                        label: s.close_reason,
                        tone: 'neutral' as const,
                      })
                    : { label: '进行中', tone: 'success' as const };
                  return (
                    <tr key={s.id}>
                      <td className="px-3 py-2">
                        <span className="font-medium">{s.asset_name}</span>
                        <span className="ml-1 font-mono text-[hsl(var(--muted-foreground))]">
                          ({s.account_name})
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone="primary">{s.protocol}</Badge>
                      </td>
                      <td className="px-3 py-2 font-mono text-[hsl(var(--muted-foreground))]">
                        {formatDateTime(s.started_at)}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-[hsl(var(--muted-foreground))]">
                        {formatDuration(s.started_at, s.ended_at)}
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={sm.tone}>{sm.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppDrawer>
  );
}

