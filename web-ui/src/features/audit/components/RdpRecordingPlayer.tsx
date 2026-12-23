import { Loader2, Pause, Play, RotateCcw } from 'lucide-react';
import * as React from 'react';

import { apiStreamText } from '@/api/client';
import { GuacStreamPlayer } from '@/features/audit/utils/GuacStreamPlayer';
import { Button } from '@/shared/components/Button';

interface RdpRecordingPlayerProps {
  /** 会话 ID：启用后端流式解压 + 前端渐进式边下边播 */
  sessionId?: string;
  /** 兼容已完整加载的 .guac 文本直接播放 */
  guacData?: string;
  /** 播放倍速（默认 1） */
  speed?: number;
  /** 已知会话总时长（ms，由审计记录 ended_at - started_at 传入），用于流式缓冲期固定进度条总长度 */
  knownDurationMs?: number;
  /** 独立全屏回放页模式：铺满整个父容器并采用深色底部控制栏 */
  fullScreen?: boolean;
}

/** 流式加载期间进度条缓冲时长 UI 刷新的最小节流间隔（ms） */
const BUFFER_UI_THROTTLE_MS = 200;

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function RdpRecordingPlayer({
  sessionId,
  guacData,
  speed = 1,
  knownDurationMs = 0,
  fullScreen = false,
}: RdpRecordingPlayerProps) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const sliderRef = React.useRef<HTMLInputElement | null>(null);
  const playedBarRef = React.useRef<HTMLDivElement | null>(null);
  const thumbRef = React.useRef<HTMLDivElement | null>(null);
  const playerRef = React.useRef<GuacStreamPlayer | null>(null);

  const isDraggingRef = React.useRef(false);
  const wasPlayingBeforeDragRef = React.useRef(false);
  const autoStartedRef = React.useRef(false);
  const bufferedDurationRef = React.useRef(0);
  const totalDurationRef = React.useRef(knownDurationMs);
  const lastDisplayedSecRef = React.useRef(-1);
  const speedRef = React.useRef(speed);

  const [loaded, setLoaded] = React.useState(false);
  const [fullyLoaded, setFullyLoaded] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [bufferedDuration, setBufferedDuration] = React.useState(0);
  const [displaySeconds, setDisplaySeconds] = React.useState(0);
  const [aspectRatio, setAspectRatio] = React.useState<number | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // 总时长：流式缓冲期取 max(已知会话总时长, 已缓冲时长) 防止进度条终点反复拉长；加载完毕后锁定为实际录像总时长
  const totalDuration = fullyLoaded
    ? bufferedDuration
    : Math.max(knownDurationMs, bufferedDuration);
  totalDurationRef.current = totalDuration;

  // 实时切换倍速（无需重载或跳转）
  React.useEffect(() => {
    speedRef.current = speed;
    playerRef.current?.setPlaybackRate(speed);
  }, [speed]);

  const updateProgressDom = React.useCallback((posMs: number) => {
    const total = Math.max(totalDurationRef.current, 1);
    const clamped = Math.max(0, Math.min(total, posMs));
    const pct = `${Math.min(100, (clamped / total) * 100)}%`;
    if (sliderRef.current) {
      sliderRef.current.value = String(Math.round(clamped));
    }
    if (playedBarRef.current) {
      playedBarRef.current.style.width = pct;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = pct;
    }
    const sec = Math.floor(clamped / 1000);
    if (sec !== lastDisplayedSecRef.current) {
      lastDisplayedSecRef.current = sec;
      setDisplaySeconds(sec);
    }
  }, []);

  React.useEffect(() => {
    const container = hostRef.current;
    if (!container || (!sessionId && !guacData)) return;
    container.innerHTML = '';
    setLoaded(false);
    setFullyLoaded(false);
    setPlaying(false);
    setBufferedDuration(0);
    setDisplaySeconds(0);
    setAspectRatio(null);
    setErrorMsg(null);
    autoStartedRef.current = false;
    bufferedDurationRef.current = 0;
    lastDisplayedSecRef.current = 0;
    if (sliderRef.current) sliderRef.current.value = '0';
    if (playedBarRef.current) playedBarRef.current.style.width = '0%';
    if (thumbRef.current) thumbRef.current.style.left = '0%';

    const abortController = new AbortController();
    let lastBufferUiUpdate = 0;

    const fitDisplay = (display: ReturnType<GuacStreamPlayer['getDisplay']>) => {
      const dw = display.getWidth();
      const dh = display.getHeight();
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (dw > 0 && dh > 0) {
        const ratio = dw / dh;
        setAspectRatio((prev) => (prev && Math.abs(prev - ratio) < 0.001 ? prev : ratio));
        if (cw > 0 && ch > 0) {
          display.scale(Math.min(cw / dw, ch / dh));
        }
      }
    };

    const player = new GuacStreamPlayer({
      onProgress: (bufferedMs, frameCount) => {
        bufferedDurationRef.current = bufferedMs;
        const now = performance.now();
        if (now - lastBufferUiUpdate >= BUFFER_UI_THROTTLE_MS) {
          lastBufferUiUpdate = now;
          setBufferedDuration(bufferedMs);
        }
        // 首帧到达即可秒开画面，无需等待整段录像或 256 KiB 缓冲块
        if (!autoStartedRef.current && frameCount >= 1) {
          autoStartedRef.current = true;
          lastBufferUiUpdate = now;
          setBufferedDuration(bufferedMs);
          setLoaded(true);
          player.setPlaybackRate(speedRef.current);
          player.play();
          fitDisplay(player.getDisplay());
        }
      },
      onLoad: (totalMs) => {
        bufferedDurationRef.current = totalMs;
        setBufferedDuration(totalMs);
        setFullyLoaded(true);
        if (!autoStartedRef.current) {
          autoStartedRef.current = true;
          setLoaded(true);
          player.setPlaybackRate(speedRef.current);
          player.play();
          fitDisplay(player.getDisplay());
        }
      },
      onTimeUpdate: (posMs) => {
        if (!isDraggingRef.current) {
          updateProgressDom(posMs);
        }
      },
      onPlayStateChange: (isPlaying) => {
        setPlaying(isPlaying);
      },
      onError: (msg) => {
        setErrorMsg(msg || '录像解析失败');
      },
    });
    playerRef.current = player;

    const display = player.getDisplay();
    container.appendChild(display.getElement());
    display.onresize = () => fitDisplay(display);

    const resizeObserver = new ResizeObserver(() => fitDisplay(display));
    resizeObserver.observe(container);

    if (sessionId) {
      void apiStreamText(`/audit/sessions/${sessionId}/recording`, {
        signal: abortController.signal,
        onChunk: (chunk) => {
          player.appendChunk(chunk);
        },
      })
        .then(() => {
          if (!abortController.signal.aborted) {
            player.finishStream();
          }
        })
        .catch((err: unknown) => {
          if (abortController.signal.aborted) return;
          setErrorMsg(err instanceof Error ? err.message : '读取会话录像失败');
        });
    } else if (guacData) {
      player.appendChunk(guacData);
      player.finishStream();
    }

    return () => {
      abortController.abort();
      resizeObserver.disconnect();
      player.dispose();
      playerRef.current = null;
    };
  }, [sessionId, guacData, updateProgressDom]);

  const togglePlay = () => {
    const player = playerRef.current;
    if (!player) return;
    if (player.isPlaying()) {
      player.pause();
    } else {
      player.play();
    }
  };

  const handleRestart = () => {
    const player = playerRef.current;
    if (!player) return;
    updateProgressDom(0);
    void player.seek(0, true);
  };

  const beginDrag = () => {
    const player = playerRef.current;
    isDraggingRef.current = true;
    wasPlayingBeforeDragRef.current = Boolean(player?.isPlaying());
    if (player?.isPlaying()) {
      player.pause();
    }
  };

  const commitSeek = (rawTargetPos: number) => {
    const player = playerRef.current;
    const shouldResume = wasPlayingBeforeDragRef.current;
    isDraggingRef.current = false;
    wasPlayingBeforeDragRef.current = false;
    const targetPos = Math.min(rawTargetPos, bufferedDurationRef.current);
    updateProgressDom(targetPos);
    if (player) {
      void player.seek(targetPos, shouldResume);
    }
  };

  const bufferedPct =
    totalDuration > 0 ? Math.min(100, (bufferedDuration / totalDuration) * 100) : 0;

  if (errorMsg) {
    return (
      <div
        className={
          fullScreen
            ? 'flex h-full w-full items-center justify-center bg-[#121212] text-xs text-red-400'
            : 'flex h-[60vh] items-center justify-center rounded-[var(--radius)] bg-black text-xs text-red-400'
        }
      >
        {errorMsg}
      </div>
    );
  }

  if (fullScreen) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col bg-[#121212]">
        <div className="relative min-h-0 flex-1 overflow-hidden bg-[#121212]">
          <div
            ref={hostRef}
            className="flex h-full w-full items-center justify-center overflow-hidden"
          />
          {!loaded ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-xs text-slate-300">
              <Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--primary))]" />
              <span>正在缓冲录像首帧...</span>
            </div>
          ) : null}
        </div>
        <div className="flex h-11 shrink-0 items-center gap-3 border-t border-white/10 bg-[#1f1f1f] px-4 text-slate-200">
          <button
            type="button"
            onClick={togglePlay}
            disabled={!loaded}
            data-tooltip={playing ? '暂停' : '播放'}
            className="flex h-7 w-7 items-center justify-center rounded text-slate-200 transition-colors hover:bg-white/10 disabled:opacity-40"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={handleRestart}
            disabled={!loaded}
            data-tooltip="重播"
            className="flex h-7 w-7 items-center justify-center rounded text-slate-300 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <span className="shrink-0 font-mono text-xs tabular-nums text-slate-300">
            {formatDuration(displaySeconds * 1000)} / {formatDuration(totalDuration)}
          </span>
          {loaded && !fullyLoaded ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-slate-300">
              <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
              缓冲 {Math.round(bufferedPct)}%
            </span>
          ) : null}
          {/* 双层进度条：底轨 + 浅色缓冲条 + 绿色播放进度条 + 拖拽圆点 + 透明交互滑块 */}
          <div className="group relative flex h-5 flex-1 items-center">
            <div className="pointer-events-none relative h-1 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className="absolute inset-y-0 left-0 bg-white/35 transition-[width] duration-150"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                ref={playedBarRef}
                className="absolute inset-y-0 left-0 bg-emerald-400"
                style={{ width: '0%' }}
              />
            </div>
            <div
              ref={thumbRef}
              className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-400 shadow transition-transform group-hover:scale-125"
              style={{ left: '0%' }}
            />
            <input
              ref={sliderRef}
              type="range"
              min={0}
              max={Math.max(totalDuration, 1)}
              defaultValue={0}
              onPointerDown={beginDrag}
              onChange={(e) => {
                const nextPos = Math.min(Number(e.target.value), bufferedDurationRef.current);
                updateProgressDom(nextPos);
                if (!isDraggingRef.current) {
                  commitSeek(nextPos);
                }
              }}
              onPointerUp={(e) => commitSeek(Number(e.currentTarget.value))}
              onKeyUp={(e) => commitSeek(Number(e.currentTarget.value))}
              disabled={!loaded || totalDuration === 0}
              aria-label="录像进度条"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div
        className="relative mx-auto w-full overflow-hidden rounded-[var(--radius)] bg-black"
        style={
          aspectRatio
            ? {
                aspectRatio: String(aspectRatio),
                maxWidth: `calc(70vh * ${aspectRatio})`,
              }
            : { aspectRatio: '16 / 10', maxWidth: 'calc(70vh * 1.6)' }
        }
      >
        <div
          ref={hostRef}
          className="flex h-full w-full items-center justify-center overflow-hidden"
        />
        {!loaded ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-xs text-slate-300">
            <Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--primary))]" />
            <span>正在缓冲录像首帧...</span>
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        <Button variant="outline" size="sm" onClick={togglePlay} disabled={!loaded}>
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {playing ? '暂停' : '播放'}
        </Button>
        <Button variant="ghost" size="sm" onClick={handleRestart} disabled={!loaded}>
          <RotateCcw className="h-3.5 w-3.5" />
          重播
        </Button>
        <div className="relative flex h-5 flex-1 items-center">
          <div className="pointer-events-none relative h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
            <div
              className="absolute inset-y-0 left-0 bg-[hsl(var(--primary)/0.3)] transition-[width] duration-150"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              ref={playedBarRef}
              className="absolute inset-y-0 left-0 bg-[hsl(var(--primary))]"
              style={{ width: '0%' }}
            />
          </div>
          <input
            ref={sliderRef}
            type="range"
            min={0}
            max={Math.max(totalDuration, 1)}
            defaultValue={0}
            onPointerDown={beginDrag}
            onChange={(e) => {
              const nextPos = Math.min(Number(e.target.value), bufferedDurationRef.current);
              updateProgressDom(nextPos);
              if (!isDraggingRef.current) {
                commitSeek(nextPos);
              }
            }}
            onPointerUp={(e) => commitSeek(Number(e.currentTarget.value))}
            onKeyUp={(e) => commitSeek(Number(e.currentTarget.value))}
            disabled={!loaded || totalDuration === 0}
            aria-label="录像进度条"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />
        </div>
        <span className="shrink-0 text-right font-mono text-xs text-[hsl(var(--muted-foreground))]">
          {formatDuration(displaySeconds * 1000)} / {formatDuration(totalDuration)}
          {loaded && !fullyLoaded ? ` · 缓冲 ${Math.round(bufferedPct)}%` : ''}
        </span>
      </div>
    </div>
  );
}
