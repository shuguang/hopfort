import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, LogOut, Monitor, RefreshCw } from 'lucide-react';
import * as React from 'react';

import { authApi } from '@/features/auth/auth.api';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';
import { formatDateTime } from '@/shared/utils/format';

function summarizeUserAgent(ua: string | null): string {
  if (!ua) return '未知浏览器 / 客户端';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/')
          ? 'Safari'
          : 'Web 客户端';
  const os = ua.includes('Mac OS X')
    ? 'macOS'
    : ua.includes('Windows')
      ? 'Windows'
      : ua.includes('Linux')
        ? 'Linux'
        : ua.includes('iPhone') || ua.includes('iPad')
          ? 'iOS'
          : ua.includes('Android')
            ? 'Android'
            : '未知系统';
  return `${browser} · ${os}`;
}

export function LoginSessionsPanel() {
  const queryClient = useQueryClient();
  const [revokeOthersOpen, setRevokeOthersOpen] = React.useState(false);

  const { data: sessions = [], isLoading, refetch, isFetching } = useQuery({
    queryKey: ['auth', 'login-sessions'],
    queryFn: () => authApi.listLoginSessions(),
  });

  const revokeOneMut = useMutation({
    mutationFn: (id: string) => authApi.revokeLoginSession(id),
    onSuccess: () => {
      toast.success('已下线该登录会话');
      void queryClient.invalidateQueries({ queryKey: ['auth', 'login-sessions'] });
    },
    onError: (err) => toast.error(formatApiError(err, '下线会话失败')),
  });

  const revokeOthersMut = useMutation({
    mutationFn: () => authApi.revokeOtherLoginSessions(),
    onSuccess: (res) => {
      setRevokeOthersOpen(false);
      toast.success(
        res.revoked > 0 ? `已下线其他 ${res.revoked} 台设备的登录会话` : '当前没有其他在线设备',
      );
      void queryClient.invalidateQueries({ queryKey: ['auth', 'login-sessions'] });
    },
    onError: (err) => toast.error(formatApiError(err, '操作失败')),
  });

  const otherCount = sessions.filter((s) => !s.is_current).length;

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[hsl(var(--border))] pb-4">
        <div>
          <div className="text-sm font-medium text-[hsl(var(--foreground))]">
            当前在线 Web 会话（{sessions.length}）
          </div>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            展示您当前所有未过期的浏览器登录会话；如发现陌生 IP 或设备，请立即下线并修改密码。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            刷新
          </Button>
          {otherCount > 0 ? (
            <Button
              variant="outline"
              size="sm"
              className="text-[hsl(var(--destructive))]"
              onClick={() => setRevokeOthersOpen(true)}
            >
              <LogOut className="h-3.5 w-3.5" />
              下线其他全部（{otherCount}）
            </Button>
          ) : null}
        </div>
      </div>

      {isLoading ? (
        <div className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
          加载活跃会话中...
        </div>
      ) : sessions.length === 0 ? (
        <div className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
          暂无活跃的 Web 登录会话记录
        </div>
      ) : (
        <div className="divide-y divide-[hsl(var(--border))] border-b border-[hsl(var(--border))]">
          {sessions.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]">
                  <Monitor className="h-4 w-4" />
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[hsl(var(--foreground))]">
                      {summarizeUserAgent(s.user_agent)}
                    </span>
                    {s.is_current ? <Badge tone="success">当前设备</Badge> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Globe className="h-3 w-3" />
                      {s.client_ip}
                    </span>
                    <span>登录于 {formatDateTime(s.created_at)}</span>
                    <span>最近活跃 {formatDateTime(s.last_active_at)}</span>
                    <span>到期 {formatDateTime(s.expires_at)}</span>
                  </div>
                </div>
              </div>
              {!s.is_current ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-[hsl(var(--destructive))] hover:bg-[hsl(var(--destructive)/0.08)]"
                  disabled={revokeOneMut.isPending}
                  onClick={() => revokeOneMut.mutate(s.id)}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  强制下线
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <ConfirmDeleteDialog
        open={revokeOthersOpen}
        onOpenChange={setRevokeOthersOpen}
        title="下线其他全部登录设备"
        targetName={`${otherCount} 个其他会话`}
        impactSummary="下线后，其他浏览器或设备上的登录态将立即失效，需要重新登录。"
        confirmLabel="确认下线"
        loading={revokeOthersMut.isPending}
        onConfirm={() => revokeOthersMut.mutate()}
      />
    </div>
  );
}

