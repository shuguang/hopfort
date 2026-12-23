import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Braces,
  CornerDownLeft,
  Lock,
  Play,
  Plus,
  Search,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { useAuthStore } from '@/features/auth/auth.store';
import { SnippetFormDialog } from '@/features/ops/components/SnippetFormDialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { Input } from '@/shared/components/Input';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasPerm } from '@/shared/hooks/usePermission';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import {
  type CmdSnippetItem,
  extractTemplateVariables,
  joinSnippetCommands,
  renderTemplateCommand,
} from '@/shared/utils/snippetTemplate';

export interface QuickCommandsDrawerProps {
  onRun: (command: string) => void;
  onInsert?: (command: string) => void;
  onClose: () => void;
}

export function QuickCommandsDrawer({ onRun, onInsert, onClose }: QuickCommandsDrawerProps) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canDeleteShared = useHasPerm(PERMISSIONS.OPS_SNIPPET_SHARED_DELETE);

  const [scopeFilter, setScopeFilter] = React.useState<'ALL' | 'PRIVATE' | 'SHARED'>('ALL');
  const [keyword, setKeyword] = React.useState('');
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [paramValues, setParamValues] = React.useState<Record<string, string>>({});
  const [activeParamSnippet, setActiveParamSnippet] = React.useState<{
    item: CmdSnippetItem;
    mode: 'run' | 'insert';
  } | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<CmdSnippetItem | null>(null);

  const { data: snippets = [], isLoading } = useQuery({
    queryKey: ['ops', 'snippets', 'enabled'],
    queryFn: () => apiRequest<CmdSnippetItem[]>('/ops/snippets?enabled_only=true'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/ops/snippets/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('已删除命令');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['ops', 'snippets'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  });

  const recordUsage = React.useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      void apiRequest('/ops/snippets/record-usage', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      })
        .then(() => queryClient.invalidateQueries({ queryKey: ['ops', 'snippets'] }))
        .catch(() => undefined);
    },
    [queryClient],
  );

  const filtered = React.useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return snippets.filter((s) => {
      if (scopeFilter !== 'ALL' && s.scope_type !== scopeFilter) return false;
      if (!q) return true;
      return (
        s.snippet_title.toLowerCase().includes(q) ||
        s.command_body.toLowerCase().includes(q) ||
        s.category_label.toLowerCase().includes(q)
      );
    });
  }, [snippets, scopeFilter, keyword]);

  const selectedItems = React.useMemo(
    () =>
      selectedIds
        .map((id) => snippets.find((s) => s.id === id))
        .filter((x): x is CmdSnippetItem => Boolean(x)),
    [selectedIds, snippets],
  );

  // 合并提取多选命令或当前展开参数命令中的全部动态变量
  const activeVariables = React.useMemo(() => {
    if (selectedItems.length > 0) {
      return extractTemplateVariables(selectedItems.map((s) => s.command_body).join('\n'));
    }
    if (activeParamSnippet) {
      return extractTemplateVariables(activeParamSnippet.item.command_body);
    }
    return [];
  }, [selectedItems, activeParamSnippet]);

  const toggleSelect = (id: string) => {
    setActiveParamSnippet(null);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const triggerSingle = (item: CmdSnippetItem, mode: 'run' | 'insert') => {
    const vars = extractTemplateVariables(item.command_body);
    if (vars.length > 0) {
      setSelectedIds([]);
      setActiveParamSnippet({ item, mode });
      setParamValues((prev) => {
        const next = { ...prev };
        for (const v of vars) {
          if (next[v.name] === undefined && v.defaultValue) {
            next[v.name] = v.defaultValue;
          }
        }
        return next;
      });
      return;
    }
    if (mode === 'run') {
      onRun(item.command_body);
    } else if (onInsert) {
      onInsert(item.command_body);
    } else {
      onRun(item.command_body);
    }
    recordUsage([item.id]);
  };

  const executeActiveParam = () => {
    if (!activeParamSnippet) return;
    const rendered = renderTemplateCommand(activeParamSnippet.item.command_body, paramValues);
    if (activeParamSnippet.mode === 'run') {
      onRun(rendered);
    } else if (onInsert) {
      onInsert(rendered);
    } else {
      onRun(rendered);
    }
    recordUsage([activeParamSnippet.item.id]);
    setActiveParamSnippet(null);
  };

  const executeSelectedBatch = (mode: 'run' | 'insert') => {
    if (selectedItems.length === 0) return;
    const renderedList = selectedItems.map((s) =>
      renderTemplateCommand(s.command_body, paramValues),
    );
    const joined = joinSnippetCommands(renderedList);
    if (mode === 'run') {
      onRun(joined);
    } else if (onInsert) {
      onInsert(joined);
    } else {
      onRun(joined);
    }
    recordUsage(selectedItems.map((s) => s.id));
    setSelectedIds([]);
  };

  const canDelete = (item: CmdSnippetItem) =>
    item.scope_type === 'PRIVATE' ? item.owner_user_id === user?.id : canDeleteShared;

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-[hsl(var(--border))] bg-[hsl(var(--background))]">
      {/* 头部 */}
      <div className="flex h-9 items-center justify-between border-b border-[hsl(var(--border))] px-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
          <Zap className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
          常用命令集
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-[11px]"
            onClick={() => setFormOpen(true)}
          >
            <Plus className="h-3 w-3" />
            新建
          </Button>
          <Button variant="ghost" size="icon" className="h-6 w-6" onClick={onClose} data-tooltip="收起">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* 作用域切换 + 搜索 */}
      <div className="space-y-2 border-b border-[hsl(var(--border))] p-2.5">
        <div className="grid grid-cols-3 rounded-[var(--radius)] bg-[hsl(var(--muted)/0.5)] p-0.5 text-[11px]">
          {(
            [
              ['ALL', '全部'],
              ['PRIVATE', '我的命令'],
              ['SHARED', '团队共享'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setScopeFilter(key)}
              className={cn(
                'rounded-[calc(var(--radius)-2px)] py-1 font-medium transition-colors',
                scopeFilter === key
                  ? 'bg-[hsl(var(--background))] text-[hsl(var(--primary))] shadow-xs'
                  : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索命令名称、分类或正文..."
            className="h-7 pl-7 text-xs"
          />
        </div>
      </div>

      {/* 动态参数填写区（当选中含 {{变量}} 的命令时自动浮现） */}
      {activeVariables.length > 0 ? (
        <div className="space-y-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--primary)/0.04)] p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1 font-medium text-[hsl(var(--primary))]">
              <Braces className="h-3 w-3" />
              {activeParamSnippet
                ? `填写参数 · ${activeParamSnippet.item.snippet_title}`
                : '填写已选命令参数'}
            </span>
            {activeParamSnippet ? (
              <button
                type="button"
                onClick={() => setActiveParamSnippet(null)}
                className="text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
              >
                取消
              </button>
            ) : null}
          </div>
          <div className="space-y-1.5">
            {activeVariables.map((v) => (
              <div key={v.name} className="flex items-center gap-1.5">
                <span className="w-16 shrink-0 truncate font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                  {v.name}
                </span>
                <Input
                  value={paramValues[v.name] ?? v.defaultValue}
                  onChange={(e) =>
                    setParamValues((p) => ({ ...p, [v.name]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && activeParamSnippet) executeActiveParam();
                  }}
                  placeholder={v.defaultValue || `输入 ${v.name}`}
                  className="h-6 flex-1 font-mono text-[11px]"
                />
              </div>
            ))}
          </div>
          {activeParamSnippet ? (
            <Button size="sm" className="h-7 w-full text-xs" onClick={executeActiveParam}>
              <Play className="h-3 w-3" />
              {activeParamSnippet.mode === 'run' ? '替换参数并执行' : '替换参数并填入终端'}
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* 命令列表 */}
      <div className="min-h-0 flex-1 divide-y divide-[hsl(var(--border))] overflow-y-auto">
        {isLoading ? (
          <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">加载中...</p>
        ) : filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
            暂无匹配命令，点击右上角「新建」沉淀常用指令
          </p>
        ) : (
          filtered.map((item) => {
            const checked = selectedIds.includes(item.id);
            const hasVars = extractTemplateVariables(item.command_body).length > 0;
            return (
              <div
                key={item.id}
                className={cn(
                  'group flex items-start gap-2 px-2.5 py-2 hover:bg-[hsl(var(--muted)/0.45)]',
                  checked && 'bg-[hsl(var(--primary)/0.06)]',
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleSelect(item.id)}
                  data-tooltip="勾选多条命令顺序组合执行"
                  className="mt-1 shrink-0 accent-[hsl(var(--primary))]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-xs font-medium">{item.snippet_title}</span>
                    {item.scope_type === 'SHARED' ? (
                      <Users className="h-2.5 w-2.5 shrink-0 text-[hsl(var(--primary))]" />
                    ) : (
                      <Lock className="h-2.5 w-2.5 shrink-0 text-[hsl(var(--muted-foreground))]" />
                    )}
                    {hasVars ? (
                      <Braces className="h-2.5 w-2.5 shrink-0 text-amber-500" />
                    ) : null}
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-[hsl(var(--muted-foreground))]">
                    {item.command_body}
                  </p>
                  <div className="mt-1 flex items-center gap-1.5">
                    <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">
                      {item.category_label}
                    </Badge>
                    {item.usage_count > 0 ? (
                      <span className="font-mono text-[10px] text-[hsl(var(--muted-foreground))]">
                        {item.usage_count}次
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => triggerSingle(item, 'run')}
                    className="rounded p-1 text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.12)]"
                    data-tooltip="直接执行（自动回车）"
                  >
                    <Play className="h-3 w-3" />
                  </button>
                  {onInsert ? (
                    <button
                      type="button"
                      onClick={() => triggerSingle(item, 'insert')}
                      className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
                      data-tooltip="仅填入终端命令行（不回车）"
                    >
                      <CornerDownLeft className="h-3 w-3" />
                    </button>
                  ) : null}
                  {canDelete(item) ? (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      className="rounded p-1 text-[hsl(var(--muted-foreground))] opacity-0 hover:text-[hsl(var(--destructive))] group-hover:opacity-100"
                      data-tooltip="删除"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 多选底部操作条 */}
      {selectedItems.length > 0 ? (
        <div className="flex items-center justify-between gap-2 border-t border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] px-2.5 py-2">
          <span className="text-[11px] font-medium">已选 {selectedItems.length} 条</span>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              onClick={() => setSelectedIds([])}
            >
              清空
            </Button>
            {onInsert ? (
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                onClick={() => executeSelectedBatch('insert')}
              >
                仅填入
              </Button>
            ) : null}
            <Button
              size="sm"
              className="h-6 px-2.5 text-[11px]"
              onClick={() => executeSelectedBatch('run')}
            >
              <Play className="h-3 w-3" />
              顺序执行
            </Button>
          </div>
        </div>
      ) : null}

      <SnippetFormDialog open={formOpen} onOpenChange={setFormOpen} />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除常用命令"
        targetName={deleteTarget?.snippet_title ?? ''}
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />
    </aside>
  );
}
