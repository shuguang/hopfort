import { ClipboardCopy, Send, X } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/shared/components/Button';
import { toast } from '@/shared/stores/toast.store';

export interface RdpClipboardDrawerProps {
  open: boolean;
  onClose: () => void;
  remoteText: string;
  canClipUp: boolean;
  canClipDown: boolean;
  onSendToRemote: (text: string) => boolean;
}

export function RdpClipboardDrawer({
  open,
  onClose,
  remoteText,
  canClipUp,
  canClipDown,
  onSendToRemote,
}: RdpClipboardDrawerProps) {
  const [draft, setDraft] = React.useState('');

  if (!open) return null;

  const handleSend = () => {
    if (!canClipUp) {
      toast.error('当前授权策略未开放剪贴板上行');
      return;
    }
    if (!draft) return;
    if (onSendToRemote(draft)) {
      toast.success('已同步到远端剪贴板，可在远端直接按 Ctrl+V 粘贴');
    } else {
      toast.error('当前会话未连接，无法发送到远端剪贴板');
    }
  };

  const handleCopyRemote = async () => {
    if (!remoteText) return;
    try {
      await navigator.clipboard.writeText(remoteText);
      toast.success('已复制到本地剪贴板');
    } catch {
      toast.error('浏览器限制了自动写入剪贴板，请手动选中下方文本复制');
    }
  };

  return (
    <aside className="absolute right-0 top-0 z-30 flex h-full w-[320px] max-w-[90vw] flex-col border-l border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xl">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[hsl(var(--border))] px-3">
        <span className="text-xs font-semibold">剪贴板同步</span>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          data-tooltip="关闭"
          onClick={onClose}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="rdp-clip-up"
              className="text-xs font-medium text-[hsl(var(--foreground))]"
            >
              发送到远端（本地 → 远端）
            </label>
            {!canClipUp ? (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                策略已禁用
              </span>
            ) : null}
          </div>
          <textarea
            id="rdp-clip-up"
            rows={5}
            value={draft}
            disabled={!canClipUp}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              canClipUp
                ? '粘贴或输入要发送到远端剪贴板的文本…'
                : '当前授权策略禁止本地剪贴板发送到远端'
            }
            className="w-full resize-none rounded-[var(--radius)] border border-[hsl(var(--input))] bg-transparent p-2 font-mono text-xs outline-none focus:border-[hsl(var(--ring))] disabled:opacity-50"
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              className="h-7 px-2.5 text-xs"
              disabled={!canClipUp || !draft}
              onClick={handleSend}
            >
              <Send className="h-3.5 w-3.5" />
              发送到远端
            </Button>
          </div>
        </div>

        <div className="border-t border-[hsl(var(--border))] pt-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[hsl(var(--foreground))]">
              远端复制内容（远端 → 本地）
            </span>
            {!canClipDown ? (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                策略已禁用
              </span>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                disabled={!remoteText}
                onClick={() => void handleCopyRemote()}
              >
                <ClipboardCopy className="h-3 w-3" />
                复制
              </Button>
            )}
          </div>
          <textarea
            readOnly
            rows={6}
            value={canClipDown ? remoteText : ''}
            placeholder={
              canClipDown
                ? '在远端桌面按 Ctrl+C 复制文本后，内容会自动显示在此处…'
                : '当前授权策略禁止从远端复制文本到本地'
            }
            className="w-full resize-none rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] p-2 font-mono text-xs outline-none"
          />
        </div>
      </div>
    </aside>
  );
}

