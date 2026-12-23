import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  Copy,
  Monitor,
  MoreHorizontal,
  Search,
  Star,
  Terminal as TerminalIcon,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { useAuthStore } from '@/features/auth/auth.store';
import { AssetIcon } from '@/shared/components/AssetIcon';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { Input } from '@/shared/components/Input';
import { PageHeader } from '@/shared/components/PageHeader';
import { PageTabs } from '@/shared/components/PageTabs';
import { DEFAULT_PAGE_SIZE, DEFAULT_PORTS } from '@/shared/constants/defaults';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useUrlTab } from '@/shared/hooks/useUrlTab';
import { toast } from '@/shared/stores/toast.store';
import type { UserAssetGrant } from '@/shared/types/workbench';
import { cn } from '@/shared/utils/cn';
import { buildAccessConsoleUrl, openSessionWindow } from '@/shared/utils/sessionWindow';

const WORKBENCH_TABS = ['ALL', 'FAV', 'SSH', 'RDP'] as const;
type WorkbenchFilter = (typeof WORKBENCH_TABS)[number];

/** 多账号资产：使用 Radix Portal 渲染（永不被表格 overflow 裁剪），支持悬停或点击即时展开账号列表直连 */
function ConnectActionButton({ grant }: { grant: UserAssetGrant }) {
  const [open, setOpen] = React.useState(false);
  const closeTimerRef = React.useRef<number | null>(null);
  const accounts =
    grant.allowed_accounts.length > 0
      ? grant.allowed_accounts
      : [grant.protocol === 'RDP' ? 'Administrator' : 'root'];

  const isMulti = accounts.length > 1;
  const Icon = grant.protocol === 'RDP' || grant.protocol === 'VNC' ? Monitor : TerminalIcon;

  const scheduleClose = () => {
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 140);
  };
  const cancelClose = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  if (!isMulti) {
    return (
      <Button
        variant="soft"
        onClick={() => openSessionWindow(buildAccessConsoleUrl(grant.asset_id, accounts[0]))}
      >
        <Icon className="size-4" />
        连接
      </Button>
    );
  }

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="soft"
          onMouseEnter={() => {
            cancelClose();
            setOpen(true);
          }}
          onMouseLeave={scheduleClose}
        >
          <Icon className="size-4" />
          连接
          <ChevronDown className="h-3 w-3 opacity-80" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          className="z-50 w-44 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 text-left shadow-lg"
        >
          <div className="px-2.5 py-1 text-[11px] text-[hsl(var(--muted-foreground))]">
            选择登录账号直连
          </div>
          {accounts.map((acc) => (
            <DropdownMenu.Item
              key={acc}
              onSelect={() => openSessionWindow(buildAccessConsoleUrl(grant.asset_id, acc))}
              className="flex cursor-pointer items-center justify-between rounded-[var(--radius)] px-2.5 py-1.5 font-mono text-xs text-[hsl(var(--foreground))] outline-none transition-colors hover:bg-[hsl(var(--primary)/0.1)] hover:text-[hsl(var(--primary))]"
            >
              <span className="truncate">{acc}</span>
              <Icon className="h-3 w-3 shrink-0 opacity-70" />
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function WorkbenchPage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);

  const [filterTab, setFilterTab] = useUrlTab<WorkbenchFilter>(WORKBENCH_TABS, 'ALL', 'tab');
  const [keyword, setKeyword] = React.useState('');
  const debouncedKeyword = useDebouncedValue(keyword, 250);
  const [pageNum, setPageNum] = React.useState(1);
  const [pageSize, setPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);

  const { data: grantsPageData, isLoading } = useQuery({
    queryKey: [
      'workbench',
      'assets',
      'page',
      { page: pageNum, pageSize, tab: filterTab, q: debouncedKeyword.trim() },
    ],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(pageNum),
        page_size: String(pageSize),
      });
      if (debouncedKeyword.trim()) qs.set('q', debouncedKeyword.trim());
      if (filterTab === 'FAV') qs.set('favorites_only', 'true');
      else if (filterTab === 'SSH' || filterTab === 'RDP') qs.set('protocol', filterTab);
      return apiRequest<{
        items: UserAssetGrant[];
        total: number;
        total_all: number;
        favorite_count: number;
        ssh_count: number;
        rdp_count: number;
        page: number;
        page_size: number;
      }>(`/workbench/assets/page?${qs.toString()}`);
    },
  });

  const grants = grantsPageData?.items ?? [];
  const totalGrants = grantsPageData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalGrants / pageSize));
  const totalAll = grantsPageData?.total_all ?? 0;
  const favCount = grantsPageData?.favorite_count ?? 0;
  const sshCount = grantsPageData?.ssh_count ?? 0;
  const rdpCount = grantsPageData?.rdp_count ?? 0;

  React.useEffect(() => {
    if (pageNum > totalPages) setPageNum(totalPages);
  }, [pageNum, totalPages]);

  const { data: favorites = [] } = useQuery({
    queryKey: ['favorites'],
    queryFn: () => apiRequest<string[]>('/favorites'),
  });

  const favSet = React.useMemo(() => new Set(favorites), [favorites]);

  const toggleFav = useMutation({
    mutationFn: async (assetId: string) => {
      if (favSet.has(assetId)) {
        await apiRequest(`/favorites/${assetId}`, { method: 'DELETE' });
      } else {
        await apiRequest(`/favorites/${assetId}`, { method: 'PUT' });
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['favorites'] });
      void queryClient.invalidateQueries({ queryKey: ['workbench', 'assets'] });
    },
  });

  const copyNativeCommand = async (grant: UserAssetGrant, account: string) => {
    const host = window.location.hostname;
    const cmd = `ssh "${user?.username ?? 'user'}#${account}#${grant.asset_name}"@${host} -p ${DEFAULT_PORTS.NATIVE_SSH_GATEWAY}`;
    await navigator.clipboard.writeText(cmd);
    toast.success(`已复制 ${grant.asset_name} (${account}) 原生 SSH 直连命令`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader
        title="工作台"
        description="展示当前账号已授权访问的主机资产，支持一键直连终端与桌面"
      />

      <PageTabs
        value={filterTab}
        onChange={(next) => {
          setFilterTab(next);
          setPageNum(1);
        }}
        items={[
          { key: 'ALL', label: '全部资产', count: totalAll },
          { key: 'FAV', label: '我的收藏', count: favCount },
          { key: 'SSH', label: 'SSH 主机', count: sshCount },
          { key: 'RDP', label: 'Windows RDP', count: rdpCount },
        ]}
        extra={
          <div className="relative w-72 2xl:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
            <Input
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value);
                setPageNum(1);
              }}
              placeholder="搜索资产名称、IP 或账号..."
              className="h-9 pl-9 text-sm"
            />
          </div>
        }
      />

      {isLoading ? (
        <p className="py-8 text-sm text-[hsl(var(--muted-foreground))]">加载中...</p>
      ) : grants.length === 0 ? (
        <EmptyState
          title="暂无匹配的已授权资产"
          description="请联系管理员在「访问授权」中为您分配主机访问权限"
        />
      ) : (
        <DataTableShell
          fillHeight
          footer={
            <DataPagination
              page={pageNum}
              pageSize={pageSize}
              total={totalGrants}
              totalPages={totalPages}
              onPageChange={setPageNum}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPageNum(1);
              }}
            />
          }
        >
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr>
                <th className="pl-20 pr-4">资产名称</th>
                <th className="px-4">主机地址</th>
                <th className="px-4">协议</th>
                <th className="px-4">可用账号</th>
                <th className="px-4">授权来源</th>
                <th className="w-40 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {grants.map((g) => {
                const isFav = favSet.has(g.asset_id);
                const accounts =
                  g.allowed_accounts.length > 0
                    ? g.allowed_accounts
                    : [g.protocol === 'RDP' ? 'Administrator' : 'root'];
                return (
                  <tr key={g.asset_id}>
                    <td className="px-4 font-semibold">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => toggleFav.mutate(g.asset_id)}
                          className={cn(
                            'inline-flex size-6 shrink-0 items-center justify-center rounded transition-colors',
                            isFav
                              ? 'text-amber-500'
                              : 'text-[hsl(var(--muted-foreground)/0.6)] hover:text-amber-500',
                          )}
                          data-tooltip={isFav ? '取消收藏' : '收藏资产'}
                        >
                          <Star className="h-4 w-4" fill={isFav ? 'currentColor' : 'none'} />
                        </button>
                        <AssetIcon
                          icon={g.icon}
                          protocol={g.protocol}
                          osType={g.os_type}
                          className="size-5 shrink-0"
                        />
                        <span className="[overflow-wrap:anywhere]">{g.asset_name}</span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 font-mono text-[13px] text-[hsl(var(--foreground)/0.85)]">
                      {g.address}
                    </td>
                    <td className="whitespace-nowrap px-4">
                      <Badge tone={g.protocol === 'SSH' ? 'primary' : 'neutral'}>
                        {g.protocol}
                      </Badge>
                    </td>
                    <td className="px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {accounts.map((acc) => (
                          <span
                            key={acc}
                            className="inline-flex min-w-0 max-w-full rounded bg-[hsl(var(--muted))] px-2 py-0.5 font-mono text-[13px] [overflow-wrap:anywhere]"
                          >
                            {acc}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 text-[hsl(var(--muted-foreground))] [overflow-wrap:anywhere]">
                      {g.policy_names.join('、')}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <ConnectActionButton grant={g} />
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
                              className="z-50 w-52 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 shadow-lg"
                            >
                              {g.protocol === 'SSH'
                                ? accounts.map((acc) => (
                                    <DropdownMenu.Item
                                      key={acc}
                                      onSelect={() => void copyNativeCommand(g, acc)}
                                      className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs outline-none hover:bg-[hsl(var(--muted))]"
                                    >
                                      <Copy className="h-3.5 w-3.5 shrink-0" />
                                      <span className="truncate">
                                        复制 SSH 命令{accounts.length > 1 ? ` (${acc})` : ''}
                                      </span>
                                    </DropdownMenu.Item>
                                  ))
                                : null}
                              <DropdownMenu.Item
                                onSelect={() => toggleFav.mutate(g.asset_id)}
                                className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs outline-none hover:bg-[hsl(var(--muted))]"
                              >
                                <Star className="h-3.5 w-3.5 shrink-0" />
                                {isFav ? '取消收藏' : '加入收藏'}
                              </DropdownMenu.Item>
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
    </div>
  );
}
