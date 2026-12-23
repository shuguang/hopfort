import { useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AppDialog } from '@/shared/components/AppDialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { Input } from '@/shared/components/Input';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasPerm } from '@/shared/hooks/usePermission';

export interface UserEffectiveGrant {
  asset_id: string;
  asset_name: string;
  address: string;
  os_type: string;
  allowed_accounts: string[];
  policy_names: string[];
}

export interface UserEffectivePermsTarget {
  id: string;
  username: string;
  display_name: string;
}

export interface UserEffectivePermsDialogProps {
  user: UserEffectivePermsTarget | null;
  onOpenChange: (open: boolean) => void;
  onQuickAuthorize?: (user: UserEffectivePermsTarget) => void;
}

/**
 * 用户权限反查弹窗：展示目标用户当前所有生效的可达主机、允许登录账号与命中授权策略。
 */
export function UserEffectivePermsDialog({
  user,
  onOpenChange,
  onQuickAuthorize,
}: UserEffectivePermsDialogProps) {
  const canCreatePolicy = useHasPerm(PERMISSIONS.POLICY_ACCESS_CREATE);
  const [keyword, setKeyword] = React.useState('');

  React.useEffect(() => {
    setKeyword('');
  }, [user?.id]);

  const { data: grants = [], isLoading } = useQuery({
    queryKey: ['policies', 'inspect', 'user', user?.id],
    enabled: Boolean(user?.id),
    queryFn: () => apiRequest<UserEffectiveGrant[]>(`/policies/inspect/user/${user!.id}`),
  });

  const filteredGrants = React.useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return grants;
    return grants.filter(
      (g) =>
        g.asset_name.toLowerCase().includes(q) ||
        g.address.toLowerCase().includes(q) ||
        g.allowed_accounts.some((a) => a.toLowerCase().includes(q)) ||
        g.policy_names.some((p) => p.toLowerCase().includes(q)),
    );
  }, [grants, keyword]);

  if (!user) return null;

  return (
    <AppDialog
      open={Boolean(user)}
      onOpenChange={onOpenChange}
      title={`权限反查 · ${user.display_name} (${user.username})`}
      description="实时计算该用户当前生效的所有可达主机、允许登录账号及命中的授权策略"
      size="LG"
      closeOnOutsideClick
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            {keyword.trim()
              ? `筛选匹配 ${filteredGrants.length} / 共 ${grants.length} 台可达主机`
              : `共 ${grants.length} 台可达主机`}
          </span>
          <div className="flex items-center gap-2">
            {canCreatePolicy && onQuickAuthorize ? (
              <Button
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                  onQuickAuthorize(user);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                快捷授权
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              关闭
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {grants.length > 5 ? (
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
            <Input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="按主机名称、地址、账号或策略名过滤..."
              className="h-8 pl-8 text-xs"
            />
          </div>
        ) : null}

        {isLoading ? (
          <p className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
            正在计算有效授权...
          </p>
        ) : grants.length === 0 ? (
          <EmptyState
            title="该用户当前无可访问主机"
            description="尚未命中任何已启用的访问授权策略，可点击左下角「快捷授权」为其分配资产"
          />
        ) : filteredGrants.length === 0 ? (
          <EmptyState title="未找到匹配的可达主机" />
        ) : (
          <div className="max-h-[420px] overflow-y-auto rounded-lg border border-[hsl(var(--border))]">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-[hsl(var(--muted)/0.85)] backdrop-blur-sm">
                <tr className="border-b border-[hsl(var(--border))] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="px-3.5 py-2 font-medium">主机资产</th>
                  <th className="px-3.5 py-2 font-medium">主机地址</th>
                  <th className="px-3.5 py-2 font-medium">系统</th>
                  <th className="px-3.5 py-2 font-medium">允许登录账号</th>
                  <th className="px-3.5 py-2 font-medium">命中授权策略</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {filteredGrants.map((g) => (
                  <tr key={g.asset_id} className="hover:bg-[hsl(var(--muted)/0.3)]">
                    <td className="px-3.5 py-2 text-xs font-medium">{g.asset_name}</td>
                    <td className="px-3.5 py-2 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                      {g.address}
                    </td>
                    <td className="px-3.5 py-2">
                      <Badge tone={g.os_type === 'LINUX' ? 'primary' : 'neutral'}>
                        {g.os_type === 'LINUX' ? 'Linux' : 'Windows'}
                      </Badge>
                    </td>
                    <td className="px-3.5 py-2 font-mono text-xs">
                      {g.allowed_accounts.join(', ')}
                    </td>
                    <td className="px-3.5 py-2">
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
        )}
      </div>
    </AppDialog>
  );
}

