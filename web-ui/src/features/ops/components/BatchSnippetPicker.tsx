import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Braces,
  ChevronDown,
  Lock,
  Plus,
  Search,
  Send,
  TerminalSquare,
  Users,
  X,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { SnippetFormDialog } from '@/features/ops/components/SnippetFormDialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { cn } from '@/shared/utils/cn';
import {
  type CmdSnippetItem,
  extractTemplateVariables,
  joinSnippetCommands,
  renderTemplateCommand,
} from '@/shared/utils/snippetTemplate';

interface BatchSnippetPickerProps {
  connectedSshCount: number;
  onFillCommand: (command: string, snippetIds: string[]) => void;
  onBroadcastCommand: (command: string, snippetIds: string[]) => void;
}

/**
 * 批量发送浮层专用「命令集下拉面板」：
 * 支持个人/团队作用域筛选、关键词搜索、多选勾选多条命令顺序拼接、
 * 动态 {{变量:默认值}} 参数即时填充，以及一键「填入命令框」或「直接广播」。
 */
export function BatchSnippetPicker({
  connectedSshCount,
  onFillCommand,
  onBroadcastCommand,
}: BatchSnippetPickerProps) {
  const queryClient = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [scopeFilter, setScopeFilter] = React.useState<'ALL' | 'PRIVATE' | 'SHARED'>('ALL');
  const [keyword, setKeyword] = React.useState('');
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [paramValues, setParamValues] = React.useState<Record<string, string>>({});
  const [createOpen, setCreateOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  const { data: snippets = [], isLoading } = useQuery({
    queryKey: ['ops', 'snippets', 'enabled'],
    queryFn: () => apiRequest<CmdSnippetItem[]>('/ops/snippets?enabled_only=true'),
    enabled: open,
  });

  // 点击面板外部收起
  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [open]);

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

  const variables = React.useMemo(
    () => extractTemplateVariables(selectedItems.map((s) => s.command_body).join('\n')),
    [selectedItems],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const buildRenderedCommand = (): string => {
    const list = selectedItems.map((s) => renderTemplateCommand(s.command_body, paramValues));
    return joinSnippetCommands(list);
  };

  const recordUsage = (ids: string[]) => {
    if (ids.length === 0) return;
    void apiRequest('/ops/snippets/record-usage', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    })
      .then(() => queryClient.invalidateQueries({ queryKey: ['ops', 'snippets'] }))
      .catch(() => undefined);
  };

  const handleFill = () => {
    if (selectedItems.length === 0) return;
    const cmd = buildRenderedCommand();
    onFillCommand(cmd, selectedIds);
    setSelectedIds([]);
    setOpen(false);
  };

  const handleBroadcast = () => {
    if (selectedItems.length === 0 || connectedSshCount === 0) return;
    const cmd = buildRenderedCommand();
    onBroadcastCommand(cmd, selectedIds);
    recordUsage(selectedIds);
    setSelectedIds([]);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
          open
            ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.1)] text-[hsl(var(--primary))]'
            : 'border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]',
        )}
      >
        <TerminalSquare className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
        命令集
        <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} />
      </button>

      {open ? (
        <div className="absolute bottom-full left-0 z-40 mb-2.5 flex w-[min(540px,90vw)] flex-col overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] shadow-2xl">
          {/* 顶栏：作用域 Tab + 新建 + 关闭 */}
          <div className="flex items-center justify-between gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] px-3 py-2">
            <div className="flex items-center gap-1 text-xs">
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
                    'rounded-[var(--radius)] px-2.5 py-1 font-medium transition-colors',
                    scopeFilter === key
                      ? 'bg-[hsl(var(--background))] text-[hsl(var(--primary))] shadow-xs'
                      : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                新建命令
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => setOpen(false)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* 搜索框 */}
          <div className="border-b border-[hsl(var(--border))] px-3 py-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
              <Input
                autoFocus
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索命令名称、分类或内容（支持勾选多条顺序组合）..."
                className="h-7 pl-8 text-xs"
              />
            </div>
          </div>

          {/* 列表区 */}
          <div className="max-h-60 divide-y divide-[hsl(var(--border))] overflow-y-auto">
            {isLoading ? (
              <p className="py-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
                加载命令集中...
              </p>
            ) : filtered.length === 0 ? (
              <p className="py-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
                暂无匹配命令，点击右上角「新建命令」添加
              </p>
            ) : (
              filtered.map((item) => {
                const checked = selectedIds.includes(item.id);
                const orderIdx = selectedIds.indexOf(item.id);
                const vars = extractTemplateVariables(item.command_body);
                return (
                  <label
                    key={item.id}
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-[hsl(var(--muted)/0.4)]',
                      checked && 'bg-[hsl(var(--primary)/0.06)]',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(item.id)}
                      className="mt-1 shrink-0 accent-[hsl(var(--primary))]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {orderIdx >= 0 ? (
                          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary))] font-mono text-[10px] font-semibold text-[hsl(var(--primary-foreground))]">
                            {orderIdx + 1}
                          </span>
                        ) : null}
                        <span className="truncate text-xs font-medium">{item.snippet_title}</span>
                        <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">
                          {item.category_label}
                        </Badge>
                        {item.scope_type === 'SHARED' ? (
                          <Users className="h-3 w-3 shrink-0 text-[hsl(var(--primary))]" />
                        ) : (
                          <Lock className="h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))]" />
                        )}
                        {vars.length > 0 ? (
                          <Braces className="h-3 w-3 shrink-0 text-amber-500" />
                        ) : null}
                      </div>
                      <p className="mt-0.5 whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-[hsl(var(--muted-foreground))]">
                        {item.command_body}
                      </p>
                    </div>
                  </label>
                );
              })
            )}
          </div>

          {/* 已选命令含动态变量时，自动展开参数填写区 */}
          {variables.length > 0 ? (
            <div className="space-y-1.5 border-t border-[hsl(var(--border))] bg-[hsl(var(--primary)/0.04)] px-3 py-2">
              <p className="flex items-center gap-1 text-[11px] font-medium text-[hsl(var(--primary))]">
                <Braces className="h-3 w-3" />
                动态参数（留空则使用默认值）
              </p>
              <div className="grid grid-cols-2 gap-2">
                {variables.map((v) => (
                  <div key={v.name} className="flex items-center gap-1.5">
                    <span className="w-16 shrink-0 truncate font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                      {v.name}
                    </span>
                    <Input
                      value={paramValues[v.name] ?? v.defaultValue}
                      onChange={(e) =>
                        setParamValues((p) => ({ ...p, [v.name]: e.target.value }))
                      }
                      placeholder={v.defaultValue || `输入 ${v.name}`}
                      className="h-6 flex-1 font-mono text-[11px]"
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* 底部动作栏 */}
          <div className="flex items-center justify-between gap-2 border-t border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] px-3 py-2">
            <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
              {selectedItems.length > 0
                ? `已按顺序勾选 ${selectedItems.length} 条命令`
                : '勾选 1 条或多条命令后即可填入或广播'}
            </span>
            <div className="flex items-center gap-1.5">
              {selectedItems.length > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setSelectedIds([])}
                >
                  清空
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={selectedItems.length === 0}
                onClick={handleFill}
              >
                填入命令框
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-7 px-3 text-xs"
                disabled={selectedItems.length === 0 || connectedSshCount === 0}
                onClick={handleBroadcast}
              >
                <Send className="h-3 w-3" />
                直接广播 ({connectedSshCount})
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <SnippetFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSaved={(item) => {
          setSelectedIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
        }}
      />
    </div>
  );
}

