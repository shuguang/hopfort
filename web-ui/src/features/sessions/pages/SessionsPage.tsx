import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, PowerOff } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { PageHeader } from '@/shared/components/PageHeader';
import { ENTRY_CHANNEL_LABELS } from '@/shared/constants/labels';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasPerm } from '@/shared/hooks/usePermission';
import { toast } from '@/shared/stores/toast.store';
import { buildWatchUrl, openSessionWindow } from '@/shared/utils/sessionWindow';

interface ActiveSessionSummary {
  session_id: string;
  session_code: string;
  username: string;
  client_ip: string;
  entry_channel: string;
  protocol: string;
  asset_name: string;
  account_name: string;
  started_at: string;
  bytes_tx: number;
  bytes_rx: number;
}

export function SessionsPage() {
  const queryClient = useQueryClient();
  const canWatch = useHasPerm(PERMISSIONS.SESSION_LIVE_WATCH);
  const canKill = useHasPerm(PERMISSIONS.SESSION_LIVE_KILL);
  const [killTarget, setKillTarget] = React.useState<ActiveSessionSummary | null>(null);

  const { data: sessions = [], isLoading } = useQuery({
    queryKey: ['sessions', 'active'],
    queryFn: () => apiRequest<ActiveSessionSummary[]>('/sessions/active'),
    refetchInterval: 5_000,
  });

  const killMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/sessions/${id}/kill`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('已强制断开该活跃会话');
      setKillTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['sessions', 'active'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '踢线失败'),
  });

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader
        title="会话管控"
        description="实时查看活跃连接、同步监看终端画面及毫秒级强制踢线"
      />

      {isLoading ? (
        <p className="py-8 text-sm text-[hsl(var(--muted-foreground))]">加载中...</p>
      ) : sessions.length === 0 ? (
        <EmptyState
          title="当前无活跃运维会话"
          description="当有运维人员通过 Web 运维台或原生 SSH 网关连接目标主机时，将在此实时显示并支持同屏监看与强踢"
        />
      ) : (
        <DataTableShell fillHeight>
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead>
              <tr>
                <th className="px-4">会话短码</th>
                <th className="px-4">用户</th>
                <th className="px-4">来源 IP</th>
                <th className="px-4">协议 / 渠道</th>
                <th className="px-4">目标资产</th>
                <th className="px-4">账号</th>
                <th className="px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.session_id}>
                  <td className="whitespace-nowrap px-4 font-mono text-[13px]">{s.session_code}</td>
                  <td className="whitespace-nowrap px-4">{s.username}</td>
                  <td className="whitespace-nowrap px-4 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                    {s.client_ip}
                  </td>
                  <td className="whitespace-nowrap px-4">
                    <Badge tone="primary">{s.protocol}</Badge>
                    <span className="ml-2 text-xs text-[hsl(var(--muted-foreground))]">
                      {ENTRY_CHANNEL_LABELS[s.entry_channel] ?? s.entry_channel}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 font-semibold">{s.asset_name}</td>
                  <td className="whitespace-nowrap px-4 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                    {s.account_name}
                  </td>
                  <td className="whitespace-nowrap px-4 text-right">
                    {canWatch ? (
                      <Button
                        variant="soft"
                        onClick={() =>
                          openSessionWindow(
                            buildWatchUrl(s.session_id, s.session_code, s.asset_name, s.protocol),
                          )
                        }
                      >
                        <Eye className="h-3.5 w-3.5" />
                        监看
                      </Button>
                    ) : null}
                    {canKill ? (
                      <Button variant="ghost" size="sm" onClick={() => setKillTarget(s)}>
                        <PowerOff className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                        踢线
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTableShell>
      )}

      <ConfirmDeleteDialog
        open={Boolean(killTarget)}
        onOpenChange={(open) => !open && setKillTarget(null)}
        title="强制踢断活跃会话"
        targetName={killTarget ? `${killTarget.username} @ ${killTarget.asset_name}` : ''}
        confirmLabel="确认踢线"
        loading={killMut.isPending}
        onConfirm={() => killTarget && killMut.mutate(killTarget.session_id)}
      />
    </div>
  );
}

