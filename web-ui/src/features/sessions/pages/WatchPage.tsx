import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import Guacamole from 'guacamole-common-js';
import { Eye, Loader2, X } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { issueWsTicket } from '@/api/ws-ticket';
import { Button } from '@/shared/components/Button';
import { API_BASE_PATH, APP_NAME } from '@/shared/constants/defaults';
import { TERMINAL_THEME_PRESETS } from '@/shared/constants/terminal-themes';

export function WatchPage() {
  const [params] = useSearchParams();
  const sessionId = params.get('session_id') ?? '';
  const sessionCode = params.get('session_code') ?? '';
  const assetName = params.get('asset_name') ?? 'Session';
  const protocol = (params.get('protocol') ?? 'SSH').toUpperCase();

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = React.useState('连接监看流...');
  const [frameReady, setFrameReady] = React.useState(protocol === 'SSH');
  const [ended, setEnded] = React.useState(false);

  React.useEffect(() => {
    document.title = `监看 ${sessionCode || assetName} (${protocol}) - ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [sessionCode, assetName, protocol]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!sessionId || !container) return;
    container.innerHTML = '';

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

    if (protocol !== 'SSH') {
      setFrameReady(false);
      setEnded(false);
      setStatus(`正在接入 ${protocol} 实时监看画面...`);
      const initWidth = Math.max(1024, Math.floor(container.clientWidth || 1280));
      const initHeight = Math.max(640, Math.floor(container.clientHeight || 720));
      const wsBaseUrl = `${wsProto}//${window.location.host}${API_BASE_PATH}/ws/sessions/${sessionId}/watch-rdp`;

      const tunnel = new Guacamole.WebSocketTunnel(wsBaseUrl);
      const client = new Guacamole.Client(tunnel);
      const display = client.getDisplay();
      const displayEl = display.getElement();
      container.appendChild(displayEl);

      const fitDisplay = () => {
        const dw = display.getWidth();
        const dh = display.getHeight();
        const cw = container.clientWidth;
        const ch = container.clientHeight;
        if (dw > 0 && dh > 0 && cw > 0 && ch > 0) {
          display.scale(Math.min(cw / dw, ch / dh));
        }
      };

      display.onresize = (w, h) => {
        fitDisplay();
        if (w > 0 && h > 0) {
          setFrameReady(true);
        }
      };

      client.onstatechange = (state) => {
        if (state === 3) {
          setStatus('实时监看中（只读）');
          fitDisplay();
          if (display.getWidth() > 0 && display.getHeight() > 0) {
            setFrameReady(true);
          }
        } else if (state === 5) {
          setStatus('原会话已结束或监看断开');
          setEnded(true);
        }
      };
      client.onerror = (err) => {
        setStatus(err.message ? `监看异常: ${err.message}` : `监看异常 (${err.code})`);
        setEnded(true);
      };
      const prevTunnelStateChange = tunnel.onstatechange;
      tunnel.onstatechange = (state) => {
        prevTunnelStateChange?.(state);
        if (state === Guacamole.Tunnel.State.CLOSED) {
          setStatus('原会话已结束或监看断开');
          setEnded(true);
        }
      };
      const prevTunnelError = tunnel.onerror;
      tunnel.onerror = (err) => {
        prevTunnelError?.(err);
        setStatus(err.message ? `监看连接断开: ${err.message}` : `监看连接断开 (${err.code})`);
        setEnded(true);
      };

      let cancelled = false;
      void issueWsTicket({ channel: 'WATCH_RDP', session_id: sessionId })
        .then((ticket) => {
          if (cancelled) return;
          const connectQuery = new URLSearchParams({
            ticket,
            width: String(initWidth),
            height: String(initHeight),
            dpi: '96',
          }).toString();
          client.connect(connectQuery);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setStatus(err instanceof Error ? err.message : '申请图形监看票据失败');
          setEnded(true);
        });

      const resizeObserver = new ResizeObserver(() => fitDisplay());
      resizeObserver.observe(container);

      return () => {
        cancelled = true;
        resizeObserver.disconnect();
        client.disconnect();
      };
    }

    // SSH 实时只读监看：按主会话真实 PTY 行列数对齐，防止 top/vim 等全屏程序错位乱码
    const preset = TERMINAL_THEME_PRESETS[0]!;
    const term = new Terminal({
      disableStdin: true,
      cursorBlink: false,
      fontSize: 13,
      fontFamily: "'JetBrains Mono', Menlo, Monaco, Consolas, monospace",
      theme: preset.theme,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    fitAddon.fit();

    let hasSyncedMasterSize = false;
    let cancelled = false;
    let ws: WebSocket | null = null;

    void issueWsTicket({ channel: 'WATCH_SSH', session_id: sessionId })
      .then((ticket) => {
        if (cancelled) return;
        const socket = new WebSocket(
          `${wsProto}//${window.location.host}${API_BASE_PATH}/ws/sessions/${sessionId}/watch?ticket=${encodeURIComponent(ticket)}`,
        );
        ws = socket;

        socket.onopen = () => setStatus('实时监看中（只读）');
        socket.onmessage = (ev) => {
          if (typeof ev.data !== 'string') return;
          try {
            const msg = JSON.parse(ev.data) as {
              type?: string;
              cols?: number;
              rows?: number;
              data?: string;
            };
            if (msg.type === 'resize' && msg.cols && msg.rows) {
              hasSyncedMasterSize = true;
              term.resize(msg.cols, msg.rows);
              return;
            }
            if (msg.type === 'data' && typeof msg.data === 'string') {
              term.write(msg.data);
              return;
            }
          } catch {
            // 兼容纯文本流
          }
          term.write(ev.data);
        };
        socket.onclose = () => {
          setStatus('会话已结束或监看断开');
          term.writeln('\r\n[HopFort] 监看流已关闭');
        };
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '申请监看票据失败';
        setStatus(msg);
        term.writeln(`\r\n[HopFort] ${msg}`);
      });

    const onResize = () => {
      if (!hasSyncedMasterSize) {
        fitAddon.fit();
      }
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelled = true;
      window.removeEventListener('resize', onResize);
      ws?.close();
      term.dispose();
    };
  }, [sessionId, protocol]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[hsl(var(--background))]">
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-[hsl(var(--border))] px-3">
        <div className="flex items-center gap-2 text-xs">
          <Eye className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
          <span className="font-medium">{assetName}</span>
          {sessionCode ? (
            <span className="font-mono text-[hsl(var(--muted-foreground))]">({sessionCode})</span>
          ) : null}
          <span className="text-[hsl(var(--muted-foreground))]">· {status}</span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => window.close()}>
          <X className="h-3.5 w-3.5" />
          关闭窗口
        </Button>
      </header>
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {protocol !== 'SSH' ? (
          <div
            ref={containerRef}
            className="flex h-full w-full items-center justify-center overflow-hidden bg-black"
          />
        ) : (
          <div
            className="h-full w-full overflow-auto p-2"
            style={{ backgroundColor: TERMINAL_THEME_PRESETS[0]!.theme.background }}
          >
            <div ref={containerRef} className="h-full w-full" />
          </div>
        )}
        {protocol !== 'SSH' && (!frameReady || ended) ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-xs text-slate-300">
            {!ended ? (
              <Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--primary))]" />
            ) : null}
            <span>{status}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
