import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Play, RefreshCw } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import type { ScheduledTaskItem } from '@/features/settings/types';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { toast } from '@/shared/stores/toast.store';
import { formatDateTime } from '@/shared/utils/format';

const CATEGORY_LABELS: Record<string, { label: string; tone: 'primary' | 'warning' | 'neutral' }> =
  {
    RETENTION: { label: '存储与日志清理', tone: 'primary' },
    SECURITY: { label: '网关防线', tone: 'neutral' },
    ASSET: { label: '资产运维', tone: 'primary' },
  };

const STATUS_LABELS: Record<
  string,
  { label: string; tone: 'success' | 'danger' | 'primary' | 'neutral' }
> = {
  OK: { label: '正常', tone: 'success' },
  RUNNING: { label: '执行中', tone: 'primary' },
  FAILED: { label: '上次异常', tone: 'danger' },
  IDLE: { label: '待执行', tone: 'neutral' },
};

function formatInterval(secs: number): string {
  if (secs <= 0) return '已关闭自动调度';
  if (secs % 86400 === 0) return `每 ${secs / 86400} 天`;
  if (secs % 3600 === 0) return `每 ${secs / 3600} 小时`;
  if (secs % 60 === 0) return `每 ${secs / 60} 分钟`;
  return `每 ${secs} 秒`;
}

/**
 * 进程内系统定时任务实时面板：零数据库表，直接展示当前服务端进程注册的全部后台任务并支持手动立即触发。
 */
export function ScheduledTasksPanel({ canTrigger }: { canTrigger: boolean }) {
  const queryClient = useQueryClient();
  const [triggeringId, setTriggeringId] = React.useState<string | null>(null);

  const {
    data: tasks = [],
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['settings', 'tasks'],
    queryFn: () => apiRequest<ScheduledTaskItem[]>('/settings/tasks'),
    refetchInterval: 10_000,
  });

  const triggerMut = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/settings/tasks/${encodeURIComponent(taskId)}/trigger`, { method: 'POST' }),
    onMutate: (taskId) => {
      setTriggeringId(taskId);
    },
    onSuccess: (_res, taskId) => {
      const name = tasks.find((t) => t.id === taskId)?.name ?? taskId;
      toast.success(`已触发「${name}」，正在后台执行`);
      window.setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ['settings', 'tasks'] });
      }, 600);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '触发任务失败'),
    onSettled: () => {
      setTriggeringId(null);
    },
  });

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          实时读取服务端进程内注册的后台定时任务（共 {tasks.length} 项，每 10 秒自动刷新），不依赖外部 cron 或额外数据表。
        </p>
        <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
          <RefreshCw className={isFetching ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
          刷新状态
        </Button>
      </div>

      {isLoading ? (
        <p className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">加载中...</p>
      ) : tasks.length === 0 ? (
        <EmptyState title="当前进程未注册后台定时任务" />
      ) : (
        <div className="divide-y divide-[hsl(var(--border))] border-y border-[hsl(var(--border))]">
          {tasks.map((task) => {
            const cat = CATEGORY_LABELS[task.category] ?? {
              label: task.category,
              tone: 'neutral' as const,
            };
            const st = STATUS_LABELS[task.status] ?? {
              label: task.status,
              tone: 'neutral' as const,
            };
            const isRunning = task.status === 'RUNNING' || triggeringId === task.id;
            return (
              <div
                key={task.id}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-semibold text-[hsl(var(--foreground))]">
                      {task.name}
                    </span>
                    <Badge tone={cat.tone}>{cat.label}</Badge>
                    <Badge tone={st.tone}>
                      {task.status === 'RUNNING' ? (
                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      ) : null}
                      {st.label}
                    </Badge>
                    <span className="font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                      {formatInterval(task.interval_secs)}
                    </span>
                  </div>

                  <p className="text-xs text-[hsl(var(--muted-foreground))]">{task.description}</p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                    <span>
                      上次执行：
                      <span className="font-mono text-[hsl(var(--foreground)/0.85)]">
                        {task.last_run_at ? formatDateTime(task.last_run_at) : '尚未执行'}
                      </span>
                      {task.last_duration_ms !== null ? ` (${task.last_duration_ms} ms)` : ''}
                    </span>
                    <span>
                      下次预计：
                      <span className="font-mono text-[hsl(var(--foreground)/0.85)]">
                        {task.next_run_at ? formatDateTime(task.next_run_at) : '-'}
                      </span>
                    </span>
                    <span>已执行 {task.run_count} 次</span>
                  </div>

                  {task.last_error ? (
                    <p className="text-xs text-[hsl(var(--destructive))]">
                      最近异常：{task.last_error}
                    </p>
                  ) : task.last_summary ? (
                    <p className="text-xs text-[hsl(var(--foreground)/0.8)]">
                      最近结果：{task.last_summary}
                    </p>
                  ) : null}
                </div>

                {canTrigger ? (
                  <div className="shrink-0 sm:pt-0.5">
                    <Button
                      variant="soft"
                      disabled={isRunning}
                      onClick={() => triggerMut.mutate(task.id)}
                    >
                      {isRunning ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      立即执行
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

