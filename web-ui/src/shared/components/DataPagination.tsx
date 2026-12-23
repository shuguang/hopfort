import { ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import * as React from 'react';

import { AppSelect } from '@/shared/components/AppSelect';
import { PAGINATION } from '@/shared/constants/defaults';
import { cn } from '@/shared/utils/cn';

const PAGE_SIZE_OPTIONS = PAGINATION.PAGE_SIZE_OPTIONS.map((n) => ({
  value: String(n),
  label: `${n} 条/页`,
}));

export interface DataPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

/**
 * 计算最多展示 5 个连续页码窗口的分页序列（超过 7 页时自动保留首尾页与省略号）。
 */
function buildPageTokens(page: number, totalPages: number): PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const tokens: PageToken[] = [1];
  let start = Math.max(2, page - 2);
  let end = Math.min(totalPages - 1, page + 2);
  if (page <= 3) {
    start = 2;
    end = 5;
  } else if (page >= totalPages - 2) {
    start = totalPages - 4;
    end = totalPages - 1;
  }
  if (start > 2) tokens.push('ellipsis-left');
  for (let p = start; p <= end; p += 1) {
    tokens.push(p);
  }
  if (end < totalPages - 1) tokens.push('ellipsis-right');
  tokens.push(totalPages);
  return tokens;
}

export function DataPagination({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
}: DataPaginationProps) {
  if (total === 0) return null;

  const pageTokens = buildPageTokens(page, totalPages);

  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[hsl(var(--border)/0.6)] pt-3 text-[13px] text-[hsl(var(--muted-foreground))]">
      <span className="mr-1 tabular-nums">共 {total} 条</span>

      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        aria-label="上一页"
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[hsl(var(--foreground))] transition-colors hover:bg-[hsl(var(--muted))] disabled:pointer-events-none disabled:opacity-35"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>

      <div className="flex items-center gap-1">
        {pageTokens.map((token) =>
          typeof token === 'number' ? (
            <button
              key={token}
              type="button"
              onClick={() => onPageChange(token)}
              aria-current={token === page ? 'page' : undefined}
              className={cn(
                'inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-[13px] tabular-nums transition-colors',
                token === page
                  ? 'border border-[hsl(var(--primary))] bg-[hsl(var(--background))] font-semibold text-[hsl(var(--primary))]'
                  : 'border border-transparent text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]',
              )}
            >
              {token}
            </button>
          ) : (
            <span
              key={token}
              className="inline-flex h-8 w-7 items-center justify-center text-[hsl(var(--muted-foreground)/0.7)]"
            >
              <MoreHorizontal className="h-4 w-4" />
            </span>
          ),
        )}
      </div>

      <button
        type="button"
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
        aria-label="下一页"
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[hsl(var(--foreground))] transition-colors hover:bg-[hsl(var(--muted))] disabled:pointer-events-none disabled:opacity-35"
      >
        <ChevronRight className="h-4 w-4" />
      </button>

      <div className="ml-1 w-[104px]">
        <AppSelect
          value={String(pageSize)}
          onValueChange={(v) => onPageSizeChange(Number(v))}
          options={PAGE_SIZE_OPTIONS}
          className="h-8 text-[13px]"
        />
      </div>
    </div>
  );
}

/** 统一无框扁平数据表格容器（圆角浅灰表头 + 极细行分隔线 + 底部舒展分页；开启 fillHeight 时表头与分页冻结、仅表体纵向滚动；仅在真正产生横向溢出滚动时才显示左右冻结列阴影分隔线） */
export function DataTableShell({
  children,
  footer,
  fillHeight = false,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
  fillHeight?: boolean;
}) {
  const shellRef = React.useRef<HTMLDivElement | null>(null);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const shell = shellRef.current;
    const scroller = scrollRef.current;
    if (!shell || !scroller) return;

    const syncScrollEdges = () => {
      const hasOverflow = scroller.scrollWidth - scroller.clientWidth > 1;
      const pinnedLeft = hasOverflow && scroller.scrollLeft > 1;
      const pinnedRight =
        hasOverflow && scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 1;
      shell.dataset.pinnedLeft = pinnedLeft ? '1' : '0';
      shell.dataset.pinnedRight = pinnedRight ? '1' : '0';
    };

    syncScrollEdges();
    scroller.addEventListener('scroll', syncScrollEdges, { passive: true });

    const ro = new ResizeObserver(syncScrollEdges);
    ro.observe(scroller);
    if (scroller.firstElementChild) {
      ro.observe(scroller.firstElementChild);
    }

    return () => {
      scroller.removeEventListener('scroll', syncScrollEdges);
      ro.disconnect();
    };
  }, []);

  if (fillHeight) {
    return (
      <div ref={shellRef} className="hf-table-shell flex min-h-0 min-w-0 flex-1 flex-col">
        <div ref={scrollRef} className="min-h-0 min-w-0 flex-1 overflow-auto">
          {children}
        </div>
        {footer ? <div className="shrink-0">{footer}</div> : null}
      </div>
    );
  }
  return (
    <div ref={shellRef} className="hf-table-shell min-w-0">
      <div ref={scrollRef} className="overflow-x-auto">
        {children}
      </div>
      {footer}
    </div>
  );
}
