import * as Dialog from '@radix-ui/react-dialog';
import { Maximize2, Minimize2, X } from 'lucide-react';
import * as React from 'react';

import { DIALOG_WIDTH_CLASS } from '@/shared/constants/defaults';
import { cn } from '@/shared/utils/cn';

export interface AppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: keyof typeof DIALOG_WIDTH_CLASS;
  /** 是否在右上角提供全屏/还原切换按钮 */
  fullscreenable?: boolean;
  /** 受控或回调：通知子内容当前是否处于全屏状态（便于编辑器等自适应拉伸高度） */
  onFullscreenChange?: (fullscreen: boolean) => void;
  /** 默认禁止点击遮罩外围误关弹窗，防止已填表单丢失 */
  closeOnOutsideClick?: boolean;
  /** 固定底部栏（不随主体滚动） */
  footer?: React.ReactNode;
  /** 自定义弹窗外框样式（例如覆盖高度） */
  contentClassName?: string;
  /** 自定义主体容器样式（例如左右分栏弹窗可传 p-0 overflow-hidden） */
  bodyClassName?: string;
  children: React.ReactNode;
}

export function AppDialog({
  open,
  onOpenChange,
  title,
  description,
  size = 'MD',
  fullscreenable = false,
  onFullscreenChange,
  closeOnOutsideClick = false,
  footer,
  contentClassName,
  bodyClassName,
  children,
}: AppDialogProps) {
  const [isFullscreen, setIsFullscreen] = React.useState(false);

  React.useEffect(() => {
    if (!open && isFullscreen) {
      setIsFullscreen(false);
      onFullscreenChange?.(false);
    }
  }, [open, isFullscreen, onFullscreenChange]);

  const toggleFullscreen = () => {
    setIsFullscreen((prev) => {
      const next = !prev;
      onFullscreenChange?.(next);
      return next;
    });
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          onPointerDownOutside={(e) => {
            if (!closeOnOutsideClick) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (!closeOnOutsideClick) e.preventDefault();
          }}
          className={cn(
            'fixed left-1/2 top-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] shadow-xl transition-[width,height,max-height] duration-150',
            isFullscreen
              ? 'h-[calc(100vh-1.5rem)] max-h-none w-[calc(100vw-1.5rem)] max-w-none'
              : cn('max-h-[86vh] w-[calc(100%-2rem)]', DIALOG_WIDTH_CLASS[size], contentClassName),
          )}
        >
          {/* 固定头部 */}
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[hsl(var(--border))] px-6 py-4">
            <div className="min-w-0">
              <Dialog.Title className="text-base font-semibold leading-tight">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {fullscreenable ? (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? '退出全屏' : '全屏编辑'}
                  data-tooltip={isFullscreen ? '还原窗口' : '全屏放大'}
                  className="rounded-[var(--radius)] p-1 text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4" />
                  ) : (
                    <Maximize2 className="h-4 w-4" />
                  )}
                </button>
              ) : null}
              <Dialog.Close
                aria-label="关闭"
                className="rounded-[var(--radius)] p-1 text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
              >
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
          </div>

          {/* 独立滚动主体 */}
          <div className={cn('min-h-0 flex-1 overflow-y-auto px-6 py-5', bodyClassName)}>
            {children}
          </div>

          {/* 固定底部栏 */}
          {footer ? (
            <div className="shrink-0 border-t border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.18)] px-6 py-3.5">
              {footer}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
