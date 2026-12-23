import { Search } from 'lucide-react';
import * as React from 'react';

import { AppDialog } from '@/shared/components/AppDialog';
import { AssetIcon } from '@/shared/components/AssetIcon';
import { Button } from '@/shared/components/Button';
import { DataPagination } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { Input } from '@/shared/components/Input';
import { usePagination } from '@/shared/hooks/usePagination';

export interface CredentialRefItem {
  account_id: string;
  asset_id: string;
  asset_name: string;
  asset_address: string;
  os_type: string;
  account_name: string;
}

/** 超过该数量时自动显示搜索过滤框 */
const SEARCH_THRESHOLD = 5;

export interface CredentialRefsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  credName: string;
  refs: CredentialRefItem[];
  loading?: boolean;
}

export function CredentialRefsDialog({
  open,
  onOpenChange,
  credName,
  refs,
  loading = false,
}: CredentialRefsDialogProps) {
  const [keyword, setKeyword] = React.useState('');

  const trimmedKeyword = keyword.trim().toLowerCase();
  const filteredRefs = React.useMemo(() => {
    if (!trimmedKeyword) return refs;
    return refs.filter(
      (r) =>
        r.asset_name.toLowerCase().includes(trimmedKeyword) ||
        r.asset_address.toLowerCase().includes(trimmedKeyword) ||
        r.account_name.toLowerCase().includes(trimmedKeyword),
    );
  }, [refs, trimmedKeyword]);

  const pagination = usePagination(filteredRefs);
  const { setPage } = pagination;

  React.useEffect(() => {
    if (!open) {
      setKeyword('');
      setPage(1);
    }
  }, [open, setPage]);

  const handleKeywordChange = (value: string) => {
    setKeyword(value);
    pagination.setPage(1);
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`引用详情 · ${credName}`}
      description="以下主机账号正在引用该托管凭据，销毁凭据前需先在对应主机解绑"
      size="MD"
      closeOnOutsideClick
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            {trimmedKeyword
              ? `匹配 ${filteredRefs.length} / ${refs.length} 个关联账号`
              : `共 ${refs.length} 个关联账号`}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      }
    >
      {loading ? (
        <div className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">
          正在加载引用列表...
        </div>
      ) : refs.length === 0 ? (
        <EmptyState
          title="暂无资产引用该凭据"
          description="当前凭据未被任何主机账号绑定，可安全销毁。"
        />
      ) : (
        <div className="space-y-3">
          {refs.length > SEARCH_THRESHOLD ? (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
              <Input
                value={keyword}
                onChange={(e) => handleKeywordChange(e.target.value)}
                placeholder="搜索主机名称、IP 地址或绑定账号..."
                className="h-9 pl-9"
              />
            </div>
          ) : null}

          <div className="max-h-[420px] overflow-y-auto rounded-[var(--radius)] border border-[hsl(var(--border))]">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.65)] text-xs font-medium text-[hsl(var(--muted-foreground))] backdrop-blur-sm">
                <tr>
                  <th className="px-4 py-2.5 font-medium">主机资产</th>
                  <th className="px-4 py-2.5 font-medium">主机地址</th>
                  <th className="px-4 py-2.5 text-right font-medium">绑定账号</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {pagination.pageItems.length === 0 ? (
                  <tr>
                    <td
                      colSpan={3}
                      className="px-4 py-8 text-center text-xs text-[hsl(var(--muted-foreground))]"
                    >
                      未找到匹配的主机或账号
                    </td>
                  </tr>
                ) : (
                  pagination.pageItems.map((r) => (
                    <tr
                      key={r.account_id}
                      className="transition-colors hover:bg-[hsl(var(--muted)/0.3)]"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <AssetIcon
                            osType={r.os_type === 'WINDOWS' ? 'WINDOWS' : 'LINUX'}
                            className="h-4 w-4 shrink-0"
                          />
                          <span className="font-medium text-[hsl(var(--foreground))]">
                            {r.asset_name}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                        {r.asset_address}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span className="inline-flex items-center rounded bg-[hsl(var(--muted))] px-2 py-0.5 font-mono text-xs font-medium text-[hsl(var(--foreground))]">
                          {r.account_name}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <DataPagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
          />
        </div>
      )}
    </AppDialog>
  );
}
