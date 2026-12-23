import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import * as React from 'react';

import { cn } from '@/shared/utils/cn';

export interface AppDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  titleIcon?: React.ReactNode;
  subtitle?: React.ReactNode;
  /** 独立成行的头部操作区（不与标题争抢宽度） */
  actions?: React.ReactNode;
  /** 兼容旧调用方的附加操作区 */
  headerExtra?: React.ReactNode;
  /** 无缝融合在头部底边的 Tab 栏，避免出现双横线 */
  tabs?: React.ReactNode;
  widthClass?: string;
  children: React.ReactNode;
}

/**
 * 基于 Radix Dialog 的右侧详情抽屉（Sheet），用于实体双向关联视图，不丢失当前列表分页与筛选上下文。
 */
export function AppDrawer({
  open,
  onOpenChange,
  title,
  titleIcon,
  subtitle,
  actions,
  headerExtra,
  tabs,
  widthClass = 'max-w-[720px]',
  children,
}: AppDrawerProps) {
  const actionBar = actions ?? headerExtra;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px]" />
        <Dialog.Content
          className={cn(
            'fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-[hsl(var(--border))] bg-[hsl(var(--background))] shadow-xl outline-none',
            widthClass,
          )}
        >
          <div
            className={cn(
              'shrink-0 px-6 pt-5',
              tabs ? 'border-b-0 pb-0' : 'border-b border-[hsl(var(--border))] pb-4',
            )}
          >
            {/* 第一行：标题独占整行宽度，仅与最右侧关闭按钮同行 */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                {titleIcon ? <div className="mt-0.5 shrink-0">{titleIcon}</div> : null}
                <div className="min-w-0 flex-1">
                  <Dialog.Title className="break-words text-[16px] font-semibold leading-snug text-[hsl(var(--foreground))]">
                    {title}
                  </Dialog.Title>
                  {subtitle ? (
                    <Dialog.Description className="mt-1 break-words text-xs text-[hsl(var(--muted-foreground))]">
                      {subtitle}
                    </Dialog.Description>
                  ) : null}
                </div>
              </div>
              <Dialog.Close
                aria-label="关闭抽屉"
                className="-mr-1.5 -mt-1 shrink-0 rounded-[var(--radius)] p-1.5 text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
              >
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>

            {/* 第二行：操作栏独立成行，不挤压长标题 */}
            {actionBar ? (
              <div className={cn('mt-3.5 flex flex-wrap items-center gap-2', tabs ? 'pb-2' : '')}>
                {actionBar}
              </div>
            ) : null}

            {/* 可选：无缝贴合头部底边的 Tab 栏 */}
            {tabs ? <div className="mt-2">{tabs}</div> : null}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
