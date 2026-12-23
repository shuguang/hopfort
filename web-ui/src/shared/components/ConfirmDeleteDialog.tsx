import * as AlertDialog from '@radix-ui/react-alert-dialog';

import { Button } from '@/shared/components/Button';
import { DIALOG_WIDTH_CLASS } from '@/shared/constants/defaults';
import { cn } from '@/shared/utils/cn';

export interface ConfirmDeleteDialogProps {
  open: boolean;
  title: string;
  targetName: string;
  impactSummary?: string;
  confirmLabel?: string;
  confirmDisabled?: boolean;
  loading?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export function ConfirmDeleteDialog({
  open,
  title,
  targetName,
  impactSummary,
  confirmLabel = '确认删除',
  confirmDisabled = false,
  loading = false,
  onOpenChange,
  onConfirm,
}: ConfirmDeleteDialogProps) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <AlertDialog.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 w-full -translate-x-1/2 -translate-y-1/2 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-6 shadow-lg',
            DIALOG_WIDTH_CLASS.SM,
          )}
        >
          <AlertDialog.Title className="text-base font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">
            确定要永久删除 <span className="font-medium text-[hsl(var(--foreground))]">{targetName}</span> 吗？此操作不可撤销。
          </AlertDialog.Description>
          {impactSummary ? (
            <p
              className={cn(
                'mt-3 rounded-[var(--radius)] px-3 py-2 text-xs',
                confirmDisabled
                  ? 'bg-[hsl(var(--destructive)/0.08)] text-[hsl(var(--destructive))]'
                  : 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]',
              )}
            >
              {impactSummary}
            </p>
          ) : null}
          <div className="mt-6 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="ghost" disabled={loading}>
                取消
              </Button>
            </AlertDialog.Cancel>
            <Button
              variant="destructive"
              disabled={loading || confirmDisabled}
              onClick={onConfirm}
            >
              {loading ? '删除中...' : confirmLabel}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

