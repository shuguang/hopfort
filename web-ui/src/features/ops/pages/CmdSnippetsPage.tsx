import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Boxes,
  Copy,
  CopyPlus,
  FileText,
  Flame,
  HardDrive,
  Lock,
  MoreHorizontal,
  Network,
  Pencil,
  Plus,
  Power,
  Search,
  TerminalSquare,
  Trash2,
  Users,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { useAuthStore } from '@/features/auth/auth.store';
import { SnippetFormDialog } from '@/features/ops/components/SnippetFormDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { TOGGLE_ENABLED_ACTION_CLASS } from '@/shared/constants/page-styles';
import { Input } from '@/shared/components/Input';
import { PageHeader } from '@/shared/components/PageHeader';
import { PageTabs } from '@/shared/components/PageTabs';
import { DEFAULT_PAGE_SIZE } from '@/shared/constants/defaults';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useUrlTab } from '@/shared/hooks/useUrlTab';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasPerm } from '@/shared/hooks/usePermission';
import { useTableSelection } from '@/shared/hooks/useTableSelection';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import {
  type CmdSnippetItem,
  SNIPPET_SCOPE_LABELS,
} from '@/shared/utils/snippetTemplate';

const CATEGORY_ICON_STYLE: Record<string, { icon: React.ComponentType<{ className?: string }>; cls: string }> = {
  日常巡检: { icon: Activity, cls: 'bg-[#245fe9]/10 text-[#245fe9] dark:bg-blue-500/15 dark:text-blue-400' },
  网络诊断: { icon: Network, cls: 'bg-teal-500/12 text-teal-600 dark:text-teal-400' },
  磁盘排查: { icon: HardDrive, cls: 'bg-amber-500/12 text-amber-600 dark:text-amber-400' },
  日志排查: { icon: FileText, cls: 'bg-purple-500/12 text-purple-600 dark:text-purple-400' },
  容器运维: { icon: Boxes, cls: 'bg-sky-500/12 text-sky-600 dark:text-sky-400' },
};

function renderHighlightedCommand(command: string) {
  const parts = command.split(/(\{\{[^}]+\}\})/g);
  return parts.map((part, idx) =>
    part.startsWith('{{') && part.endsWith('}}') ? (
      <span key={idx} className="font-medium text-[hsl(var(--primary))]">
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

const SNIPPET_SCOPE_TABS = ['ALL', 'PRIVATE', 'SHARED'] as const;

export function CmdSnippetsPage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canUpdateShared = useHasPerm(PERMISSIONS.OPS_SNIPPET_SHARED_UPDATE);
  const canDeleteShared = useHasPerm(PERMISSIONS.OPS_SNIPPET_SHARED_DELETE);

  const [scopeTab, setScopeTab] = useUrlTab(SNIPPET_SCOPE_TABS, 'ALL', 'tab');
  const [categoryFilter, setCategoryFilter] = React.useState<string>('ALL');
  const [keyword, setKeyword] = React.useState('');
  const debouncedKeyword = useDebouncedValue(keyword, 250);
  const [pageNum, setPageNum] = React.useState(1);
  const [pageSize, setPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<CmdSnippetItem | null>(null);
  const [saveAsSource, setSaveAsSource] = React.useState<CmdSnippetItem | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<CmdSnippetItem | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = React.useState(false);

  const { data: snippetsPageData, isLoading } = useQuery({
    queryKey: [
      'ops',
      'snippets',
      'page',
      {
        page: pageNum,
        pageSize,
        scope: scopeTab,
        category: categoryFilter,
        q: debouncedKeyword.trim(),
      },
    ],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(pageNum),
        page_size: String(pageSize),
      });
      if (scopeTab !== 'ALL') qs.set('scope', scopeTab);
      if (categoryFilter !== 'ALL') qs.set('category', categoryFilter);
      if (debouncedKeyword.trim()) qs.set('q', debouncedKeyword.trim());
      return apiRequest<{
        items: CmdSnippetItem[];
        total: number;
        total_all: number;
        private_count: number;
        shared_count: number;
        categories: string[];
        page: number;
        page_size: number;
      }>(`/ops/snippets/page?${qs.toString()}`);
    },
  });

  const snippets = React.useMemo(() => snippetsPageData?.items ?? [], [snippetsPageData]);
  const totalSnippets = snippetsPageData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalSnippets / pageSize));
  const totalAll = snippetsPageData?.total_all ?? 0;
  const privateCount = snippetsPageData?.private_count ?? 0;
  const sharedCount = snippetsPageData?.shared_count ?? 0;
  const categories = snippetsPageData?.categories ?? [];

  React.useEffect(() => {
    if (pageNum > totalPages) setPageNum(totalPages);
  }, [pageNum, totalPages]);

  const toggleSnippetStatusMut = useMutation({
    mutationFn: (item: CmdSnippetItem) =>
      apiRequest<{ ok: boolean; is_enabled: boolean }>(`/ops/snippets/${item.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_enabled: !item.is_enabled }),
      }),
    onSuccess: (res, item) => {
      toast.success(
        res.is_enabled
          ? `已启用命令「${item.snippet_title}」`
          : `已停用命令「${item.snippet_title}」`,
      );
      void queryClient.invalidateQueries({ queryKey: ['ops', 'snippets'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新命令状态失败'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/ops/snippets/${id}`, { method: 'DELETE' }),
    onSuccess: (_res, id) => {
      toast.success('命令集条目已删除');
      setDeleteTarget(null);
      removeSelectedId(id);
      void queryClient.invalidateQueries({ queryKey: ['ops', 'snippets'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  });

  const batchDeleteMut = useMutation({
    mutationFn: (ids: string[]) =>
      apiRequest<{ deleted: number }>('/ops/snippets/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }),
    onSuccess: (res) => {
      toast.success(`已批量删除 ${res.deleted} 条常用命令`);
      setBatchDeleteOpen(false);
      clearSelection();
      void queryClient.invalidateQueries({ queryKey: ['ops', 'snippets'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '批量删除失败'),
  });

  const canUpdateItem = React.useCallback(
    (item: CmdSnippetItem) => {
      if (item.scope_type === 'PRIVATE') return item.owner_user_id === user?.id;
      return canUpdateShared;
    },
    [user?.id, canUpdateShared],
  );

  const canDeleteItem = React.useCallback(
    (item: CmdSnippetItem) => {
      if (item.scope_type === 'PRIVATE') return item.owner_user_id === user?.id;
      return canDeleteShared;
    },
    [user?.id, canDeleteShared],
  );

  const deletablePageIds = React.useMemo(
    () => snippets.filter((item) => canDeleteItem(item)).map((i) => i.id),
    [snippets, canDeleteItem],
  );
  const {
    selectedIds,
    allPageSelected,
    toggleOne: toggleSelectOne,
    toggleAllPage: toggleSelectAllPage,
    removeId: removeSelectedId,
    clear: clearSelection,
  } = useTableSelection(deletablePageIds);

  const selectedSharedCount = React.useMemo(
    () =>
      selectedIds.filter(
        (id) => snippets.find((s) => s.id === id)?.scope_type === 'SHARED',
      ).length,
    [selectedIds, snippets],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader
        title="常用命令集"
        description="沉淀个人与团队高频巡检/排障命令，支持 {{变量:默认值}} 动态参数；在 Web 运维台单终端与批量广播中均可多选一键执行"
        actions={
          <>
            {selectedIds.length > 0 ? (
              <Button
                variant="outline"
                className="border-[hsl(var(--destructive)/0.4)] text-[hsl(var(--destructive))] hover:bg-[hsl(var(--destructive)/0.08)]"
                onClick={() => setBatchDeleteOpen(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                批量删除 ({selectedIds.length})
              </Button>
            ) : null}
            <Button
              onClick={() => {
                setEditing(null);
                setSaveAsSource(null);
                setDialogOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              新建命令
            </Button>
          </>
        }
      />

      <PageTabs
        value={scopeTab}
        onChange={(next) => {
          setScopeTab(next);
          setPageNum(1);
        }}
        items={[
          { key: 'ALL', label: '全部命令', count: totalAll },
          { key: 'PRIVATE', label: '我的命令', count: privateCount },
          { key: 'SHARED', label: '团队共享', count: sharedCount },
        ]}
      />

      {/* 极简一行工具栏：搜索框 + 分类下拉 */}
      <div className="flex shrink-0 flex-wrap items-center gap-3">
        <div className="relative w-full max-w-[340px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
          <Input
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setPageNum(1);
            }}
            placeholder="搜索命令名称、正文或备注..."
            className="h-9 pl-9 text-sm"
          />
        </div>
        <div className="w-36">
          <AppSelect
            value={categoryFilter}
            onValueChange={(v) => {
              setCategoryFilter(v);
              setPageNum(1);
            }}
            options={[
              { value: 'ALL', label: '全部分类' },
              ...categories.map((cat) => ({ value: cat, label: cat })),
            ]}
            className="h-9 text-sm"
          />
        </div>
      </div>

      {isLoading ? (
        <p className="py-10 text-sm text-[hsl(var(--muted-foreground))]">加载中...</p>
      ) : snippets.length === 0 ? (
        <EmptyState
          title="暂无匹配的常用命令"
          description="点击右上角「新建命令」沉淀你的专属运维指令，或在 Web 运维台批量发送框中随时一键保存"
        />
      ) : (
        <DataTableShell
          fillHeight
          footer={
            <DataPagination
              page={pageNum}
              pageSize={pageSize}
              total={totalSnippets}
              totalPages={totalPages}
              onPageChange={setPageNum}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPageNum(1);
              }}
            />
          }
        >
          <table className="w-full min-w-[1080px] table-fixed text-left text-sm">
            <thead>
              <tr>
                <th className="hf-sticky-col left-0 w-11 px-3 text-center">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    disabled={deletablePageIds.length === 0}
                    onChange={toggleSelectAllPage}
                    data-tooltip="全选/反选当前页可删除命令"
                    className="h-4 w-4 accent-[hsl(var(--primary))]"
                  />
                </th>
                <th className="hf-sticky-col hf-sticky-left-edge left-11 w-[360px] min-w-[320px] px-3">
                  名称与分类
                </th>
                <th className="min-w-[260px] px-4">命令内容</th>
                <th className="w-[104px] px-3">作用域</th>
                <th className="w-[82px] px-3">状态</th>
                <th className="w-[84px] px-3">调用热度</th>
                <th className="w-[92px] px-3">创建人</th>
                <th className="hf-sticky-col hf-sticky-right-edge right-0 w-[132px] px-3 text-right">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {snippets.map((item) => {
                const canEdit = canUpdateItem(item);
                const canDel = canDeleteItem(item);
                const checked = selectedIds.includes(item.id);
                const catStyle = CATEGORY_ICON_STYLE[item.category_label] ?? {
                  icon: TerminalSquare,
                  cls: 'bg-[hsl(var(--primary)/0.1)] text-[hsl(var(--primary))]',
                };
                const CatIcon = catStyle.icon;
                return (
                  <tr
                    key={item.id}
                    className={cn(
                      checked && 'bg-[hsl(var(--primary)/0.04)]',
                      !item.is_enabled && 'opacity-65',
                    )}
                  >
                    <td className="hf-sticky-col left-0 px-3 text-center align-top">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!canDel}
                        onChange={() => toggleSelectOne(item.id)}
                        data-tooltip={canDel ? '勾选批量删除' : '无权删除团队共享命令'}
                        className="mt-2 h-4 w-4 accent-[hsl(var(--primary))]"
                      />
                    </td>
                    <td className="hf-sticky-col hf-sticky-left-edge left-11 px-3 align-top">
                      <div className="flex items-start gap-3">
                        <span
                          className={cn(
                            'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius)]',
                            catStyle.cls,
                          )}
                        >
                          <CatIcon className="h-[18px] w-[18px]" />
                        </span>
                        <div className="min-w-0">
                          <div className="break-words font-semibold leading-snug text-[hsl(var(--foreground))]">
                            {item.snippet_title}
                          </div>
                          <div className="mt-1 break-words text-xs text-[hsl(var(--muted-foreground))]">
                            {item.category_label}
                            {item.remark ? ` · ${item.remark}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 align-top">
                      <code className="block whitespace-pre-wrap break-all font-mono text-[13px] leading-[1.65] text-[hsl(var(--foreground))]">
                        {renderHighlightedCommand(item.command_body)}
                      </code>
                    </td>
                    <td className="whitespace-nowrap px-4 align-top text-[13px] text-[hsl(var(--muted-foreground))]">
                      <span className="inline-flex items-center gap-1.5">
                        {item.scope_type === 'SHARED' ? (
                          <Users className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                        ) : (
                          <Lock className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                        )}
                        {SNIPPET_SCOPE_LABELS[item.scope_type]}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 align-top">
                      <Badge tone={item.is_enabled ? 'success' : 'neutral'}>
                        {item.is_enabled ? '已启用' : '已停用'}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 align-top font-mono text-[13px] tabular-nums text-[hsl(var(--muted-foreground))]">
                      <span className="inline-flex items-center gap-1.5">
                        <Flame
                          className={cn(
                            'h-4 w-4',
                            item.usage_count > 0
                              ? 'text-amber-500'
                              : 'text-[hsl(var(--muted-foreground)/0.5)]',
                          )}
                        />
                        {item.usage_count}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 align-top text-[13px] text-[hsl(var(--muted-foreground))]">
                      {item.owner_username}
                    </td>
                    <td className="hf-sticky-col hf-sticky-right-edge right-0 whitespace-nowrap px-3 text-right align-top">
                      <div className="inline-flex items-center justify-end gap-2">
                        <Button
                          variant="soft"
                          type="button"
                          data-tooltip="复制命令正文"
                          onClick={() => {
                            void navigator.clipboard.writeText(item.command_body);
                            toast.success('已复制命令到剪贴板');
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          复制
                        </Button>
                        <DropdownMenu.Root>
                          <DropdownMenu.Trigger asChild>
                            <button
                              type="button"
                              aria-label="更多操作"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius)] text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </DropdownMenu.Trigger>
                          <DropdownMenu.Portal>
                            <DropdownMenu.Content
                              align="end"
                              sideOffset={4}
                              className="z-50 w-36 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 shadow-lg"
                            >
                              {item.scope_type === 'SHARED' ? (
                                <DropdownMenu.Item
                                  onSelect={() => {
                                    setEditing(null);
                                    setSaveAsSource(item);
                                    setDialogOpen(true);
                                  }}
                                  className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs outline-none hover:bg-[hsl(var(--muted))]"
                                >
                                  <CopyPlus className="h-3.5 w-3.5" />
                                  另存为我的
                                </DropdownMenu.Item>
                              ) : null}
                              {canEdit ? (
                                <DropdownMenu.Item
                                  onSelect={() => toggleSnippetStatusMut.mutate(item)}
                                  className={cn(
                                    'flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs outline-none',
                                    item.is_enabled
                                      ? TOGGLE_ENABLED_ACTION_CLASS.DISABLE
                                      : TOGGLE_ENABLED_ACTION_CLASS.ENABLE,
                                  )}
                                >
                                  <Power className="h-3.5 w-3.5" />
                                  {item.is_enabled ? '停用命令' : '启用命令'}
                                </DropdownMenu.Item>
                              ) : null}
                              {canEdit ? (
                                <DropdownMenu.Item
                                  onSelect={() => {
                                    setEditing(item);
                                    setDialogOpen(true);
                                  }}
                                  className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs outline-none hover:bg-[hsl(var(--muted))]"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  编辑命令
                                </DropdownMenu.Item>
                              ) : null}
                              {canDel ? (
                                <>
                                  <DropdownMenu.Separator className="my-1 h-px bg-[hsl(var(--border))]" />
                                  <DropdownMenu.Item
                                    onSelect={() => setDeleteTarget(item)}
                                    className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs text-[hsl(var(--destructive))] outline-none hover:bg-[hsl(var(--destructive)/0.1)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    删除命令
                                  </DropdownMenu.Item>
                                </>
                              ) : null}
                            </DropdownMenu.Content>
                          </DropdownMenu.Portal>
                        </DropdownMenu.Root>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </DataTableShell>
      )}

      <SnippetFormDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setEditing(null);
            setSaveAsSource(null);
          }
        }}
        editingSnippet={editing}
        dialogTitle={saveAsSource ? '另存为我的命令' : undefined}
        forcePrivate={Boolean(saveAsSource)}
        initialTitle={saveAsSource ? `${saveAsSource.snippet_title}（我的）` : ''}
        initialCategory={saveAsSource?.category_label}
        initialCommand={saveAsSource?.command_body ?? ''}
        initialRemark={saveAsSource?.remark ?? ''}
      />

      <ConfirmDeleteDialog
        open={batchDeleteOpen}
        onOpenChange={setBatchDeleteOpen}
        title="批量删除常用命令"
        targetName={`已选中的 ${selectedIds.length} 条命令`}
        impactSummary={
          selectedSharedCount > 0
            ? `其中包含 ${selectedSharedCount} 条团队共享命令，删除后全员快捷命令列表中均不再显示，且不可恢复。`
            : '删除后不可恢复，仅影响您的个人命令集。'
        }
        loading={batchDeleteMut.isPending}
        onConfirm={() => batchDeleteMut.mutate(selectedIds)}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除常用命令"
        targetName={deleteTarget?.snippet_title ?? ''}
        impactSummary={
          deleteTarget?.scope_type === 'SHARED'
            ? '该条目为团队共享命令，删除后所有成员的快捷命令列表将不再显示该项。'
            : '删除后不可恢复，仅影响您的个人命令集。'
        }
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />
    </div>
  );
}

