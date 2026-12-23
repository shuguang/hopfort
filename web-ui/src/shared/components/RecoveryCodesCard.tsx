import { AlertTriangle, Check, Copy, Download } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/shared/components/Button';
import { APP_NAME } from '@/shared/constants/defaults';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';

export interface RecoveryCodesCardProps {
  codes: string[];
  username?: string;
  compact?: boolean;
  onDismiss?: () => void;
  dismissLabel?: string;
}

/**
 * 一次性应急恢复码展示卡片（支持一键复制与导出 .txt 文件）。
 */
export function RecoveryCodesCard({
  codes,
  username,
  compact = false,
  onDismiss,
  dismissLabel = '我已妥善保存',
}: RecoveryCodesCardProps) {
  const [copied, setCopied] = React.useState(false);

  const handleCopyAll = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
      toast.success('已复制全部应急恢复码');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('复制失败，请手动选中复制');
    }
  };

  const handleDownload = () => {
    const header = [
      `${APP_NAME} 应急恢复码（Recovery Codes）`,
      username ? `账号：${username}` : null,
      `生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
      '说明：每条恢复码仅可使用一次，请在手机丢失或更换验证器时使用。',
      '----------------------------------------',
    ]
      .filter(Boolean)
      .join('\n');
    const blob = new Blob([`${header}\n${codes.join('\n')}\n`], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hopfort-recovery-codes${username ? `-${username}` : ''}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('恢复码文件已下载');
  };

  return (
    <div
      className={cn(
        'rounded-xl border border-amber-500/35 bg-amber-500/[0.06] dark:bg-amber-500/[0.09]',
        compact ? 'p-4' : 'p-5',
      )}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-[hsl(var(--foreground))]">
            请立即妥善保存您的应急恢复码
          </h4>
          <p className="mt-1 text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
            以下 {codes.length} 组恢复码<strong>仅显示这一次</strong>，服务端仅保存不可逆哈希。
            当手机遗失或无法获取动态码时，可任选一组代替 6 位验证码登录（用后即废）。
          </p>
        </div>
      </div>

      <div
        className={cn(
          'mt-3.5 grid gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3',
          compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4',
        )}
      >
        {codes.map((code) => (
          <div
            key={code}
            className="select-all rounded-md bg-[hsl(var(--muted)/0.55)] px-2.5 py-1.5 text-center font-mono text-xs font-semibold tracking-wider text-[hsl(var(--foreground))]"
          >
            {code}
          </div>
        ))}
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyAll()}>
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? '已复制' : '复制全部'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleDownload}>
            <Download className="h-3.5 w-3.5" />
            下载 .txt
          </Button>
        </div>
        {onDismiss ? (
          <Button type="button" size="sm" onClick={onDismiss}>
            {dismissLabel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

