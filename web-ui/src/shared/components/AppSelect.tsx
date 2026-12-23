import { autoUpdate, computePosition, offset, shift, size } from '@floating-ui/dom';
import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import * as React from 'react';
import { createPortal } from 'react-dom';

import { cn } from '@/shared/utils/cn';

export interface SelectOption {
  value: string;
  label: string;
}

export interface AppSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  /** 开启后下拉面板顶部内置搜索框，支持输入关键词实时过滤并键盘上下选择 */
  searchable?: boolean;
  searchPlaceholder?: string;
  className?: string;
}

function SearchableSelect({
  value,
  onValueChange,
  options,
  placeholder = '请选择',
  disabled = false,
  searchPlaceholder = '输入关键词搜索...',
  className,
}: Omit<AppSelectProps, 'searchable'>) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const selectedOption = React.useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  );

  const filteredOptions = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q),
    );
  }, [options, query]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  React.useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const triggerEl = triggerRef.current;
    const panelEl = panelRef.current;
    if (!triggerEl || !panelEl) return;

    // 展开瞬间按实际裁剪边界（若在弹窗内则为弹窗自身边界，否则为视口）锁定展开方向，
    // 既避免被弹窗 overflow-hidden 遮挡，也保证搜索过程中结果增减绝不上下乱跳
    const dialogEl = triggerEl.closest('[role="dialog"]') as HTMLElement | null;
    const boundaryRect = dialogEl
      ? dialogEl.getBoundingClientRect()
      : { top: 0, bottom: window.innerHeight };
    const rect = triggerEl.getBoundingClientRect();
    const spaceBelow = boundaryRect.bottom - rect.bottom - 12;
    const spaceAbove = rect.top - boundaryRect.top - 12;
    const lockedPlacement =
      spaceBelow >= 280 || spaceBelow >= spaceAbove ? 'bottom-start' : 'top-start';
    const maxListHeight = Math.max(
      120,
      Math.min(240, Math.floor((lockedPlacement === 'bottom-start' ? spaceBelow : spaceAbove) - 44)),
    );

    const cleanup = autoUpdate(triggerEl, panelEl, () => {
      void computePosition(triggerEl, panelEl, {
        strategy: 'fixed',
        placement: lockedPlacement,
        middleware: [
          offset(4),
          shift({ padding: 8 }),
          size({
            padding: 8,
            apply({ rects, elements }) {
              elements.floating.style.minWidth = `${rects.reference.width}px`;
              elements.floating.style.maxWidth = `${Math.max(rects.reference.width, 320)}px`;
            },
          }),
        ],
      }).then(({ x, y }) => {
        panelEl.style.left = `${x}px`;
        panelEl.style.top = `${y}px`;
        const listEl = panelEl.querySelector<HTMLElement>('[data-select-list]');
        if (listEl) {
          listEl.style.maxHeight = `${maxListHeight}px`;
        }
      });
    });

    // 下一帧聚焦搜索框，确保浮层已挂载
    const rafId = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerEl.contains(target) || panelEl.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerEl.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      cleanup();
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  const handleSelect = (val: string) => {
    onValueChange(val);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filteredOptions.length === 0 ? 0 : (prev + 1) % filteredOptions.length,
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filteredOptions.length === 0
          ? 0
          : (prev - 1 + filteredOptions.length) % filteredOptions.length,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredOptions[activeIndex];
      if (target) handleSelect(target.value);
    }
  };

  const portalContainer =
    (triggerRef.current?.closest('[role="dialog"]') as HTMLElement | null) ?? document.body;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'inline-flex h-9 w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-left text-sm focus:border-[hsl(var(--primary))] focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[hsl(var(--primary))] disabled:opacity-50',
          className,
        )}
      >
        <span
          className={cn(
            'min-w-0 flex-1 truncate whitespace-nowrap',
            !selectedOption && 'text-[hsl(var(--muted-foreground))]',
          )}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))] transition-transform',
            open && 'rotate-180',
          )}
        />
      </button>

      {open
        ? createPortal(
            <div
              ref={panelRef}
              className="fixed z-[70] flex flex-col overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] shadow-lg"
            >
              <div className="flex items-center gap-2 border-b border-[hsl(var(--border))] px-2.5 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder={searchPlaceholder}
                  className="h-6 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[hsl(var(--muted-foreground))]"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      inputRef.current?.focus();
                    }}
                    aria-label="清空搜索"
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              <div data-select-list className="max-h-60 overflow-y-auto p-1">
                {filteredOptions.length === 0 ? (
                  <div className="py-5 text-center text-xs text-[hsl(var(--muted-foreground))]">
                    未找到匹配项
                  </div>
                ) : (
                  filteredOptions.map((opt, idx) => {
                    const isSelected = opt.value === value;
                    const isHighlighted = idx === activeIndex;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleSelect(opt.value)}
                        className={cn(
                          'relative flex w-full cursor-pointer select-none items-center rounded-[var(--radius)] py-1.5 pl-8 pr-3 text-left text-sm transition-colors',
                          isHighlighted
                            ? 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]'
                            : 'hover:bg-[hsl(var(--muted)/0.7)]',
                          isSelected && 'font-medium text-[hsl(var(--primary))]',
                        )}
                      >
                        {isSelected ? (
                          <span className="absolute left-2 inline-flex items-center">
                            <Check className="h-3.5 w-3.5" />
                          </span>
                        ) : null}
                        <span className="break-words leading-snug">{opt.label}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>,
            portalContainer,
          )
        : null}
    </>
  );
}

/**
 * 基于 Radix Select / Floating UI 的真实展开下拉菜单组件（传入 searchable 可启用内置搜索过滤）。
 */
export function AppSelect({
  value,
  onValueChange,
  options,
  placeholder = '请选择',
  disabled = false,
  searchable = false,
  searchPlaceholder,
  className,
}: AppSelectProps) {
  if (searchable) {
    return (
      <SearchableSelect
        value={value}
        onValueChange={onValueChange}
        options={options}
        placeholder={placeholder}
        disabled={disabled}
        searchPlaceholder={searchPlaceholder}
        className={className}
      />
    );
  }

  return (
    <Select.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <Select.Trigger
        className={cn(
          'inline-flex h-9 w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-left text-sm focus:border-[hsl(var(--primary))] focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[hsl(var(--primary))] disabled:opacity-50 [&>span]:truncate [&>span]:whitespace-nowrap',
          className,
        )}
      >
        <Select.Value placeholder={placeholder} />
        <Select.Icon className="shrink-0">
          <ChevronDown className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-64 min-w-[var(--radix-select-trigger-width)] overflow-auto rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 shadow-md"
        >
          <Select.Viewport>
            {options.map((opt) => (
              <Select.Item
                key={opt.value}
                value={opt.value}
                className="relative flex cursor-pointer select-none items-center rounded-[var(--radius)] py-1.5 pl-8 pr-3 text-sm outline-none hover:bg-[hsl(var(--muted))] focus:bg-[hsl(var(--muted))]"
              >
                <Select.ItemIndicator className="absolute left-2 inline-flex items-center">
                  <Check className="h-3.5 w-3.5" />
                </Select.ItemIndicator>
                <Select.ItemText>{opt.label}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

