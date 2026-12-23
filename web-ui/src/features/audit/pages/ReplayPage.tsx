import * as AsciinemaPlayer from 'asciinema-player';
import 'asciinema-player/dist/bundle/asciinema-player.css';
import { Download, Loader2, Maximize2, Minimize2 } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { apiDownloadBlob, apiRequest } from '@/api/client';
import { RdpRecordingPlayer } from '@/features/audit/components/RdpRecordingPlayer';
import { SecurityWatermark } from '@/shared/components/SecurityWatermark';
import {
  buildWatermarkText,
  DEFAULT_PUBLIC_SETTINGS,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import { toast } from '@/shared/stores/toast.store';
import { formatDateTime } from '@/shared/utils/format';

const SPEED_OPTIONS = ['0.5', '1', '1.5', '2', '4'] as const;

export function ReplayPage() {
  const [params] = useSearchParams();
  const sessionId = params.get('session_id') ?? '';
  const sessionCode = params.get('session_code') ?? '';
  const protocol: 'SSH' | 'RDP' = params.get('protocol') === 'RDP' ? 'RDP' : 'SSH';
  const username = params.get('username') ?? '';
  const assetName = params.get('asset_name') ?? '';
  const accountName = params.get('account_name') ?? '';
  const startedAt = params.get('started_at') ?? '';
  const endedAt = params.get('ended_at') ?? '';
  const seekMs = Math.max(0, Number(params.get('seek_ms') ?? '0') || 0);

  const [speed, setSpeed] = React.useState<string>('1');
  const [skipIdle, setSkipIdle] = React.useState<boolean>(false);
  const [castData, setCastData] = React.useState<string | null>(null);
  const [downloading, setDownloading] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const sshContainerRef = React.useRef<HTMLDivElement | null>(null);
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const siteName = publicSettings.site_name || 'HopFort';

  const knownDurationMs = React.useMemo(() => {
    if (!startedAt || !endedAt) return 0;
    const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }, [startedAt, endedAt]);

  React.useEffect(() => {
    document.title = assetName ? `${assetName} · 会话回放 - ${siteName}` : `会话回放 - ${siteName}`;
  }, [assetName, siteName]);

  React.useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  React.useEffect(() => {
    if (!sessionId) {
      setErrorMsg('缺少会话 ID 参数，无法加载录像');
      return;
    }
    // RDP 录像交由 RdpRecordingPlayer 直接走流式渐进加载（边解压边解析边播放），无需阻塞等待全文下载
    if (protocol === 'RDP') {
      setCastData(null);
      setErrorMsg(null);
      return;
    }
    let cancelled = false;
    setCastData(null);
    setErrorMsg(null);
    void apiRequest<string>(`/audit/sessions/${sessionId}/recording`, { timeoutMs: 120_000 })
      .then((data) => {
        if (!cancelled) setCastData(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : '读取会话录像失败');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, protocol]);

  // 兼容旧录像：若 .cast 末尾时间戳早于实际会话结束时间，补齐空输出结束帧使时间轴与真实会话时长一致
  const normalizedCastData = React.useMemo(() => {
    if (!castData || protocol !== 'SSH' || !startedAt || !endedAt) return castData;
    const totalSecs = (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000;
    if (!Number.isFinite(totalSecs) || totalSecs <= 1) return castData;
    const trimmed = castData.trimEnd();
    const lastNl = trimmed.lastIndexOf('\n');
    if (lastNl <= 0) return castData;
    try {
      const lastEvent = JSON.parse(trimmed.slice(lastNl + 1)) as unknown;
      if (Array.isArray(lastEvent) && typeof lastEvent[0] === 'number' && lastEvent[0] < totalSecs - 0.5) {
        return `${trimmed}\n[${totalSecs.toFixed(3)},"o",""]\n`;
      }
    } catch {
      return castData;
    }
    return castData;
  }, [castData, protocol, startedAt, endedAt]);

  React.useEffect(() => {
    const el = sshContainerRef.current;
    if (!el || !normalizedCastData || protocol !== 'SSH') return;
    el.innerHTML = '';
    const startSecs = Math.max(0, Math.floor((seekMs - 3000) / 1000));
    const player = AsciinemaPlayer.create({ data: normalizedCastData }, el, {
      autoPlay: true,
      speed: Number(speed) || 1,
      idleTimeLimit: skipIdle ? 2 : undefined,
      startAt: startSecs,
      theme: 'dracula',
      fit: 'both',
      terminalFontFamily: "'JetBrains Mono', monospace",
    });
    return () => {
      player.dispose();
    };
  }, [normalizedCastData, protocol, seekMs, speed, skipIdle]);

  const handleToggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen();
    }
  };

  const handleDownload = async () => {
    if (!sessionId || downloading) return;
    const ext = protocol === 'RDP' ? 'guac' : 'cast';
    const baseName = assetName ? `${assetName}-${sessionId.slice(0, 8)}` : sessionId.slice(0, 8);
    try {
      setDownloading(true);
      const blob =
        protocol === 'SSH' && castData
          ? new Blob([castData], { type: 'text/plain;charset=utf-8' })
          : await apiDownloadBlob(`/audit/sessions/${sessionId}/recording`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hopfort-replay-${baseName}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : '下载录像文件失败');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#121212] text-slate-200">
      {/* 顶部极简深色元信息条 */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-4 border-b border-white/10 bg-[#1f1f1f] px-4 text-xs">
        <div className="flex min-w-0 items-center gap-4 truncate">
          {username ? (
            <span className="truncate">
              <span className="mr-1.5 text-slate-400">用户</span>
              <span className="font-medium text-slate-100">{username}</span>
            </span>
          ) : null}
          {assetName ? (
            <span className="truncate">
              <span className="mr-1.5 text-slate-400">资产</span>
              <span className="font-medium text-slate-100">{assetName}</span>
            </span>
          ) : null}
          {accountName ? (
            <span className="truncate">
              <span className="mr-1.5 text-slate-400">账号</span>
              <span className="font-mono text-slate-100">{accountName}</span>
            </span>
          ) : null}
          {startedAt ? (
            <span className="hidden truncate sm:inline">
              <span className="mr-1.5 text-slate-400">开始时间</span>
              <span className="font-mono text-slate-200">{formatDateTime(startedAt)}</span>
            </span>
          ) : null}
          {seekMs > 0 ? (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
              起始偏移 {Math.round(seekMs / 1000)}s
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {protocol === 'SSH' ? (
            <button
              type="button"
              onClick={() => setSkipIdle((v) => !v)}
              data-tooltip="开启后将自动把超过 2 秒的无操作停顿压缩为 2 秒"
              className={
                skipIdle
                  ? 'rounded bg-emerald-500/20 px-2 py-1 text-[11px] font-medium text-emerald-300'
                  : 'rounded bg-white/5 px-2 py-1 text-[11px] text-slate-400 transition-colors hover:text-slate-200'
              }
            >
              {skipIdle ? '已跳过空闲' : '跳过空闲'}
            </button>
          ) : null}
          <div className="flex items-center gap-1 rounded bg-white/5 p-0.5">
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setSpeed(opt)}
                className={
                  speed === opt
                    ? 'rounded bg-white/15 px-2 py-0.5 font-mono text-[11px] font-medium text-white'
                    : 'rounded px-2 py-0.5 font-mono text-[11px] text-slate-400 transition-colors hover:text-slate-200'
                }
              >
                {opt}x
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading || !sessionId || (protocol === 'SSH' && !castData)}
            data-tooltip="下载原始录像文件"
            className="flex h-7 items-center gap-1 rounded px-2 text-xs text-slate-300 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            {downloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{downloading ? '下载中...' : '下载录像'}</span>
          </button>
          <button
            type="button"
            onClick={handleToggleFullscreen}
            data-tooltip={isFullscreen ? '退出全屏' : '全屏播放'}
            className="flex h-7 w-7 items-center justify-center rounded text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </header>

      {/* 满屏沉浸式回放主体 */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#121212]">
        <SecurityWatermark
          text={buildWatermarkText(publicSettings.watermark_config, {
            username: username || 'audit',
            assetName: assetName || undefined,
            clientIp: publicSettings.client_ip || undefined,
            sessionCode: sessionCode || undefined,
            siteName,
          })}
          enabled={publicSettings.watermark_config.enabled}
        />
        {errorMsg ? (
          <div className="flex flex-1 items-center justify-center text-sm text-red-400">
            {errorMsg}
          </div>
        ) : protocol === 'RDP' ? (
          <RdpRecordingPlayer
            sessionId={sessionId}
            speed={Number(speed) || 1}
            knownDurationMs={knownDurationMs}
            fullScreen
          />
        ) : !castData ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--primary))]" />
            <span>正在加载会话录像...</span>
          </div>
        ) : (
          <div ref={sshContainerRef} className="h-full w-full overflow-hidden" />
        )}
      </main>
    </div>
  );
}

