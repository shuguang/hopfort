import * as React from 'react';

import { cn } from '@/shared/utils/cn';

export interface PageTabItem<T extends string = string> {
  key: T;
  label: string;
  count?: number | null;
}

export interface PageTabsProps<T extends string = string> {
  items: ReadonlyArray<PageTabItem<T>>;
  value: T;
  onChange: (key: T) => void;
  /** 可选右侧附属槽（如行内搜索框） */
  extra?: React.ReactNode;
  className?: string;
}

/**
 * 全站统一页面级 Tab 切换栏：统一字号、高度、间距与计数胶囊样式，
 * 避免各栏目手写样式导致字号、高度与计数格式不统一。
 */
export function PageTabs<T extends string>({
  items,
  value,
  onChange,
  extra,
  className,
}: PageTabsProps<T>) {
  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-[hsl(var(--border))]',
        className,
      )}
    >
      <div className="-mb-px flex items-center gap-7 overflow-x-auto text-sm">
        {items.map((item) => {
          const active = value === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onChange(item.key)}
              className={cn(
                'flex h-11 shrink-0 items-center whitespace-nowrap gap-2 border-b-2 font-medium transition-colors',
                active
                  ? 'border-[hsl(var(--primary))] text-[hsl(var(--primary))]'
                  : 'border-transparent text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
              )}
            >
              <span>{item.label}</span>
              {item.count !== undefined && item.count !== null ? (
                <span
                  className={cn(
                    'inline-flex h-[18px] min-w-[20px] items-center justify-center rounded px-1.5 text-[11px] font-semibold tabular-nums',
                    active
                      ? 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]'
                      : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
                  )}
                >
                  {item.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {extra ? <div className="mb-1.5 flex shrink-0 items-center gap-2">{extra}</div> : null}
    </div>
  );
}

