import { AlertTriangle, Clock, RefreshCw, WifiOff, X } from 'lucide-react';

import { Button } from '@/shared/components/Button';
import { cn } from '@/shared/utils/cn';

export interface SessionDisconnectedOverlayProps {
  visible: boolean;
  protocol: 'SSH' | 'RDP' | 'VNC' | 'TELNET';
  assetName: string;
  account: string;
  errorMsg?: string | null;
  onReconnect: () => void;
  onClose?: () => void;
}

type DisconnectKind = 'timeout' | 'idle' | 'error' | 'normal';

function classifyDisconnect(errorMsg?: string | null): {
  kind: DisconnectKind;
  title: string;
  subtitle: string;
} {
  const raw = (errorMsg ?? '')
    .replace(/^连接异常[:：]\s*/, '')
    .replace(/^隧道断开[:：]\s*/, '')
    .trim();

  if (raw.includes('无操作') || raw.includes('空闲')) {
    return {
      kind: 'idle',
      title: '会话因空闲超时已断开',
      subtitle: raw,
    };
  }

  if (raw.includes('超时')) {
    const cleaned = raw
      .replace(/^连接目标主机超时[（(]/, '')
      .replace(/[）)][，,]\s*/, '，')
      .trim();
    return {
      kind: 'timeout',
      title: '连接目标主机超时',
      subtitle: cleaned || raw,
    };
  }

  if (raw.length > 0) {
    return {
      kind: 'error',
      title: '远程会话连接失败',
      subtitle: raw,
    };
  }

  return {
    kind: 'normal',
    title: '远程会话已断开',
    subtitle: '远端已注销、被管理员终止或因网络波动中断',
  };
}

/**
 * 极简无框风格的深色会话断线/超时提示遮罩（与 SessionConnectingOverlay 视觉同源，零框套框）。
 */
export function SessionDisconnectedOverlay({
  visible,
  protocol,
  assetName,
  account,
  errorMsg,
  onReconnect,
  onClose,
}: SessionDisconnectedOverlayProps) {
  if (!visible) return null;

  const { kind, title, subtitle } = classifyDisconnect(errorMsg);
  const cleanAccount = account && account !== '*' ? account : '托管账号';

  const glowColor =
    kind === 'error'
      ? 'rgba(244, 63, 94, 0.14)'
      : kind === 'timeout' || kind === 'idle'
        ? 'rgba(245, 158, 11, 0.13)'
        : 'rgba(148, 163, 184, 0.1)';

  const iconToneClass =
    kind === 'error'
      ? 'bg-rose-500/12 text-rose-400'
      : kind === 'timeout' || kind === 'idle'
        ? 'bg-amber-500/12 text-amber-400'
        : 'bg-slate-800/80 text-slate-300';

  const Icon =
    kind === 'timeout' || kind === 'idle'
      ? Clock
      : kind === 'error'
        ? AlertTriangle
        : WifiOff;

  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center overflow-hidden bg-[#080c14]/92 px-6 text-slate-200 backdrop-blur-[3px]"
      style={{
        backgroundImage: `radial-gradient(ellipse 55% 40% at 50% 0%, ${glowColor}, transparent 70%), radial-gradient(rgba(148, 163, 184, 0.1) 1px, transparent 1px)`,
        backgroundSize: '100% 100%, 22px 22px',
      }}
    >
      <div className="flex w-full max-w-lg flex-col items-center text-center">
        <div
          className={cn(
            'mb-5 flex h-12 w-12 items-center justify-center rounded-full',
            iconToneClass,
          )}
        >
          <Icon className="h-5 w-5" />
        </div>

        <h3 className="text-[17px] font-medium tracking-tight text-slate-100">{title}</h3>

        <p className="mt-3 text-[13px] leading-6 text-slate-400">{subtitle}</p>

        <p className="mt-4 font-mono text-xs tracking-wide text-slate-500">
          {assetName} &nbsp;·&nbsp; {protocol} &nbsp;·&nbsp; {cleanAccount}
        </p>

        <div className="mt-7 flex items-center justify-center gap-3">
          <Button onClick={onReconnect}>
            <RefreshCw className="h-3.5 w-3.5" />
            重新连接
          </Button>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[var(--radius)] bg-white/8 px-3.5 text-[13px] font-medium text-slate-300 transition-colors hover:bg-white/14 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
              关闭标签
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
