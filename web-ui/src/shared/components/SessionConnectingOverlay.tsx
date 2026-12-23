import { CheckCircle2, Lock, Monitor, Shield } from 'lucide-react';
import * as React from 'react';

import { AssetIcon } from '@/shared/components/AssetIcon';
import { cn } from '@/shared/utils/cn';

export interface SessionConnectingOverlayProps {
  /** 是否显示连接过渡层（首帧到达后置为 false，触发 300ms 丝滑淡出） */
  visible: boolean;
  protocol: 'SSH' | 'RDP' | 'VNC' | 'TELNET';
  assetName: string;
  account: string;
  /** 0 = 校验授权与凭据，1 = 建立加密隧道握手，2 = 等待远端首帧画面/终端就绪 */
  stage: 0 | 1 | 2;
  statusDetail?: string;
}

/**
 * 统一的远程会话连接过渡遮罩（SSH / RDP / VNC / Telnet 共用）：
 * 加密隧道脉冲拓扑 + 真实 3 步状态推进 + 实时耗时计时器，首帧到达瞬间丝滑淡出。
 */
export function SessionConnectingOverlay({
  visible,
  protocol,
  assetName,
  account,
  stage,
  statusDetail,
}: SessionConnectingOverlayProps) {
  const [rendered, setRendered] = React.useState(visible);
  const [elapsedMs, setElapsedMs] = React.useState(0);

  React.useEffect(() => {
    if (visible) {
      setRendered(true);
      setElapsedMs(0);
      const started = performance.now();
      const timer = window.setInterval(() => {
        setElapsedMs(Math.max(0, performance.now() - started));
      }, 100);
      return () => window.clearInterval(timer);
    }
    const hideTimer = window.setTimeout(() => setRendered(false), 320);
    return () => window.clearTimeout(hideTimer);
  }, [visible]);

  if (!rendered) return null;

  const steps = [
    '校验访问授权策略与托管凭据',
    `建立加密协议隧道（${protocol} 握手）`,
    protocol === 'SSH' ? '初始化远端交互式 Shell 终端' : '渲染远端桌面首帧画面',
  ];

  const elapsedSec = (elapsedMs / 1000).toFixed(1);
  const cleanAccount = account && account !== '*' ? account : '托管账号';

  return (
    <div
      className={cn(
        'absolute inset-0 z-20 flex flex-col items-center justify-center overflow-hidden bg-[#080c14]/92 px-6 text-slate-200 backdrop-blur-[3px] transition-opacity duration-300',
        visible ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
      style={{
        backgroundImage:
          'radial-gradient(ellipse 60% 45% at 50% 0%, rgba(59, 130, 246, 0.16), transparent 70%), radial-gradient(rgba(148, 163, 184, 0.12) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 22px 22px',
      }}
    >
      <div className="flex w-full max-w-md flex-col items-center gap-6">
        {/* 顶部加密隧道链路拓扑图 */}
        <div className="flex w-full items-center justify-between gap-2 px-2">
          {/* 节点 1：本地终端 */}
          <div className="flex flex-col items-center gap-2">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/90 text-slate-300 shadow-inner">
              <Monitor className="h-5 w-5" />
            </div>
            <span className="text-[11px] text-slate-400">本地控制台</span>
          </div>

          {/* 链路 1：浏览器 -> HopFort 网关 */}
          <div className="relative mb-5 h-[2px] flex-1 overflow-hidden rounded-full bg-slate-800">
            <div
              className={cn(
                'absolute inset-y-0 left-0 rounded-full transition-all duration-500',
                stage >= 1 ? 'w-full bg-emerald-500/60' : 'w-1/2 bg-blue-500/40',
              )}
            />
            <div
              className={cn(
                'jg-tunnel-beam absolute inset-y-0 left-0 w-1/3 rounded-full bg-gradient-to-r from-transparent via-blue-400 to-transparent',
                stage >= 1 && 'via-emerald-400',
              )}
            />
          </div>

          {/* 节点 2：HopFort 堡垒机核心节点 */}
          <div className="flex flex-col items-center gap-2">
            <div className="relative flex h-12 w-12 items-center justify-center">
              <span className="jg-radar-ring absolute inset-0 rounded-xl border border-blue-400/50" />
              <div className="relative flex h-12 w-12 items-center justify-center rounded-xl border border-blue-500/60 bg-blue-500/15 text-blue-400 shadow-[0_0_24px_rgba(59,130,246,0.28)]">
                <Shield className="h-5 w-5" />
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-300">
              <Lock className="h-3 w-3" />
              HopFort
            </span>
          </div>

          {/* 链路 2：HopFort 网关 -> 目标主机 */}
          <div className="relative mb-5 h-[2px] flex-1 overflow-hidden rounded-full bg-slate-800">
            <div
              className={cn(
                'absolute inset-y-0 left-0 rounded-full transition-all duration-500',
                stage >= 2 ? 'w-full bg-blue-500/70' : stage >= 1 ? 'w-2/3 bg-blue-500/40' : 'w-0',
              )}
            />
            {stage >= 1 ? (
              <div className="jg-tunnel-beam absolute inset-y-0 left-0 w-1/3 rounded-full bg-gradient-to-r from-transparent via-sky-300 to-transparent" />
            ) : null}
          </div>

          {/* 节点 3：目标主机 */}
          <div className="flex flex-col items-center gap-2">
            <div className="relative flex h-11 w-11 items-center justify-center">
              {stage >= 1 ? (
                <span className="jg-radar-ring absolute inset-0 rounded-xl border border-sky-400/45" />
              ) : null}
              <div
                className={cn(
                  'relative flex h-11 w-11 items-center justify-center rounded-xl border bg-slate-900/90 transition-colors duration-300',
                  stage >= 2
                    ? 'border-sky-400/70 shadow-[0_0_20px_rgba(56,189,248,0.25)]'
                    : 'border-slate-700/80',
                )}
              >
                <AssetIcon protocol={protocol} className="h-5 w-5" />
              </div>
            </div>
            <span className="max-w-[96px] truncate text-[11px] font-medium text-slate-200">
              {assetName}
            </span>
          </div>
        </div>

        {/* 中部：真实 3 步连接进度 */}
        <div className="w-full rounded-xl border border-slate-800/90 bg-slate-900/65 px-4 py-3.5 shadow-lg">
          <div className="space-y-2.5">
            {steps.map((label, idx) => {
              const done = idx < stage;
              const current = idx === stage;
              return (
                <div key={label} className="flex items-center gap-2.5 text-xs">
                  {done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : current ? (
                    <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                      <span className="absolute h-3 w-3 animate-ping rounded-full bg-blue-400/50" />
                      <span className="relative h-2 w-2 rounded-full bg-blue-400" />
                    </span>
                  ) : (
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                      <span className="h-1.5 w-1.5 rounded-full bg-slate-600" />
                    </span>
                  )}
                  <span
                    className={cn(
                      'transition-colors',
                      done
                        ? 'text-slate-400'
                        : current
                          ? 'font-medium text-slate-100'
                          : 'text-slate-500',
                    )}
                  >
                    {label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 底部等宽字体实时状态条 */}
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 font-mono text-[11px] text-slate-400">
          <span>协议: {protocol}</span>
          <span className="text-slate-700">|</span>
          <span>账号: {cleanAccount}</span>
          <span className="text-slate-700">|</span>
          <span>已用时 {elapsedSec}s</span>
          {statusDetail ? (
            <>
              <span className="text-slate-700">|</span>
              <span className="text-sky-300/90">{statusDetail}</span>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

