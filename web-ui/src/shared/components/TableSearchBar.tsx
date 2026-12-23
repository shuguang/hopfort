import { Search, X } from 'lucide-react';
import * as React from 'react';

import { cn } from '@/shared/utils/cn';

export interface TableSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  /**
   * 传入时切换为「手动提交查库模式」：输入框右侧内置「搜索」按钮，仅在按 Enter、点击按钮或点击清空时触发；
   * 不传时为前端内存实时过滤模式。
   */
  onSearch?: (value: string) => void;
  /** 手动提交模式下的按钮文案，默认「搜索」 */
  searchLabel?: string;
  placeholder: string;
  /** 可选右侧附属控件（如状态筛选分段按钮） */
  extra?: React.ReactNode;
  className?: string;
}

/**
 * 全站统一的列表搜索工具条（一体化边框容器，支持前端即时过滤与后端手动提交查库两种模式）。
 */
export function TableSearchBar({
  value,
  onChange,
  onSearch,
  searchLabel = '搜索',
  placeholder,
  extra,
  className,
}: TableSearchBarProps) {
  const handleClear = () => {
    onChange('');
    onSearch?.('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!onSearch) return;
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSearch(value);
    }
  };

  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-between gap-2.5',
        className,
      )}
    >
      <div
        className={cn(
          'flex h-9 w-full items-center overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent transition-colors focus-within:border-[hsl(var(--primary))] focus-within:ring-1 focus-within:ring-inset focus-within:ring-[hsl(var(--primary))]',
          onSearch ? 'max-w-sm' : 'max-w-xs',
        )}
      >
        <Search className="ml-3 h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          data-tooltip={value || placeholder || undefined}
          data-tooltip-truncate="1"
          data-tooltip-hover-only="1"
          className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-sm outline-none placeholder:text-[hsl(var(--muted-foreground))]"
        />
        {value ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="清空搜索"
            data-tooltip="清空搜索"
            className="mr-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
        {onSearch ? (
          <button
            type="button"
            onClick={() => onSearch(value)}
            className="flex h-full shrink-0 items-center border-l border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-3 text-xs font-medium text-[hsl(var(--foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))] active:bg-[hsl(var(--muted)/0.85)]"
          >
            {searchLabel}
          </button>
        ) : null}
      </div>
      {extra ? <div className="flex flex-wrap items-center gap-2">{extra}</div> : null}
    </div>
  );
}

