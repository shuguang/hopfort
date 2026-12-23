import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQuery } from '@tanstack/react-query';
import Guacamole from 'guacamole-common-js';
import {
  ChevronDown,
  Clipboard,
  FolderOpen,
  Keyboard as KeyboardIcon,
  Maximize2,
  RefreshCw,
  X,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { issueWsTicket } from '@/api/ws-ticket';
import { useAuthStore } from '@/features/auth/auth.store';
import { RdpClipboardDrawer } from '@/features/rdp/components/RdpClipboardDrawer';
import { RdpFilesDrawer } from '@/features/rdp/components/RdpFilesDrawer';
import { Button } from '@/shared/components/Button';
import { toast } from '@/shared/stores/toast.store';
import { SecurityWatermark } from '@/shared/components/SecurityWatermark';
import { SessionConnectingOverlay } from '@/shared/components/SessionConnectingOverlay';
import { SessionDisconnectedOverlay } from '@/shared/components/SessionDisconnectedOverlay';
import { API_BASE_PATH, TIMEOUT_MS } from '@/shared/constants/defaults';
import {
  buildWatermarkText,
  DEFAULT_PUBLIC_SETTINGS,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import {
  DEFAULT_RDP_GLOBAL_CONFIG,
  RDP_KEY_COMBOS,
  type RdpGlobalConfig,
} from '@/shared/constants/rdp';
import type { EffectiveCapabilities } from '@/shared/types/workbench';

export interface RdpSessionHandle {
  sendCombo: (keysyms: number[]) => void;
  toggleFiles: () => void;
  toggleClipboard: () => void;
  reconnect: () => void;
  toggleFullscreen: () => void;
}

export interface RdpSessionPaneProps {
  assetId: string;
  assetName: string;
  displayTitle?: string;
  protocol?: 'RDP' | 'VNC' | 'TELNET';
  account: string;
  capabilities?: EffectiveCapabilities;
  active?: boolean;
  compact?: boolean;
  /** 单窗口沉浸模式：隐藏内部顶栏，由运维台唯一顶栏承载操作 */
  headless?: boolean;
  showWatermark?: boolean;
  onStatusChange?: (connected: boolean) => void;
  onClose?: () => void;
}

export const RdpSessionPane = React.memo(
  React.forwardRef<RdpSessionHandle, RdpSessionPaneProps>(function RdpSessionPane(
    {
      assetId,
      assetName,
      displayTitle,
      protocol = 'RDP',
      account,
      capabilities,
      active = true,
      compact = false,
      headless = false,
      showWatermark = true,
      onStatusChange,
      onClose,
    },
    ref,
  ) {
  const user = useAuthStore((s) => s.user);
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const clientRef = React.useRef<InstanceType<typeof Guacamole.Client> | null>(null);
  const connectedRef = React.useRef(false);
  const activeRef = React.useRef(active);
  activeRef.current = active;
  const onStatusChangeRef = React.useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const [statusText, setStatusText] = React.useState('连接中...');
  const [connectStage, setConnectStage] = React.useState<0 | 1 | 2>(0);
  const [frameReady, setFrameReady] = React.useState(false);
  const [disconnected, setDisconnected] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [reconnectSeq, setReconnectSeq] = React.useState(0);
  const [filesystem, setFilesystem] = React.useState<InstanceType<typeof Guacamole.Object> | null>(
    null,
  );
  const [driveName, setDriveName] = React.useState('HopFort');
  const [filesOpen, setFilesOpen] = React.useState(false);
  const [clipboardOpen, setClipboardOpen] = React.useState(false);
  const [remoteClipboard, setRemoteClipboard] = React.useState('');

  const canUpload = capabilities ? capabilities.rdp_file_upload : true;
  const canDownload = capabilities ? capabilities.rdp_file_download : true;
  const canClipUp = capabilities ? capabilities.rdp_clipboard_up : true;
  const canClipDown = capabilities ? capabilities.rdp_clipboard_down : true;

  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiRequest<{ rdp_config?: Partial<RdpGlobalConfig> }>('/settings'),
  });
  const showRemoteCursor =
    settingsData?.rdp_config?.show_remote_cursor ?? DEFAULT_RDP_GLOBAL_CONFIG.show_remote_cursor;
  const showRemoteCursorRef = React.useRef(showRemoteCursor);
  showRemoteCursorRef.current = showRemoteCursor;

  React.useEffect(() => {
    if (!assetId || !hostRef.current) return;
    const container = hostRef.current;
    container.innerHTML = '';
    setStatusText('连接中...');
    setConnectStage(0);
    setFrameReady(false);
    setDisconnected(false);
    setErrorMsg(null);
    setFilesystem(null);
    onStatusChangeRef.current?.(false);

    // RDP 协议要求分辨率为偶数像素，避免部分 FreeRDP/guacd 版本因奇数宽高异常
    const initWidth = Math.max(1024, Math.floor(container.clientWidth || 1280)) & ~1;
    const initHeight = Math.max(640, Math.floor(container.clientHeight || 720)) & ~1;
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsBaseUrl = `${wsProto}//${window.location.host}${API_BASE_PATH}/ws/rdp`;

    const tunnel = new Guacamole.WebSocketTunnel(wsBaseUrl);
    const client = new Guacamole.Client(tunnel);
    clientRef.current = client;

    const display = client.getDisplay();
    display.showCursor(showRemoteCursorRef.current);
    const displayEl = display.getElement();
    displayEl.tabIndex = 0;
    displayEl.style.outline = 'none';
    displayEl.style.cursor = 'default';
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

    let cancelled = false;
    let frameReceived = false;
    let isConnected = false;
    let connectTimer = 0;
    let resizeSendTimer = 0;
    let lastSentW = initWidth;
    let lastSentH = initHeight;

    const clearConnectTimer = () => {
      if (connectTimer) {
        window.clearTimeout(connectTimer);
        connectTimer = 0;
      }
    };

    const clearResizeSendTimer = () => {
      if (resizeSendTimer) {
        window.clearTimeout(resizeSendTimer);
        resizeSendTimer = 0;
      }
    };

    const markFrameReady = () => {
      if (frameReceived) return;
      frameReceived = true;
      clearConnectTimer();
      setFrameReady(true);
    };

    connectTimer = window.setTimeout(() => {
      if (cancelled || frameReceived) return;
      const secs = Math.round(TIMEOUT_MS.SESSION_CONNECT / 1000);
      const msg = `连接目标主机超时（${secs} 秒内未收到远程桌面画面），请检查目标主机网络与 RDP 服务`;
      setStatusText(msg);
      setErrorMsg(msg);
      setDisconnected(true);
      onStatusChangeRef.current?.(false);
      client.disconnect();
    }, TIMEOUT_MS.SESSION_CONNECT);

    display.onresize = (w, h) => {
      fitDisplay();
      if (w > 0 && h > 0) {
        markFrameReady();
      }
    };

    const preventContextMenu = (e: MouseEvent) => e.preventDefault();
    displayEl.addEventListener('contextmenu', preventContextMenu);

    const mouse = new Guacamole.Mouse(displayEl);
    const sendScaledMouse = (state: InstanceType<typeof Guacamole.Mouse.State>) => {
      const scale = display.getScale() || 1;
      const scaled = new Guacamole.Mouse.State(
        Math.round(state.x / scale),
        Math.round(state.y / scale),
        state.left,
        state.middle,
        state.right,
        state.up,
        state.down,
      );
      client.sendMouseState(scaled);
    };

    mouse.onmousedown = (state) => {
      if (document.activeElement !== displayEl) {
        displayEl.focus({ preventScroll: true });
      }
      sendScaledMouse(state);
    };
    mouse.onmouseup = sendScaledMouse;
    mouse.onmousemove = sendScaledMouse;

    // 仅在当前 RDP 面板聚焦且激活时发送键盘事件，防止多标签页按键串台
    const keyboard = new Guacamole.Keyboard(displayEl);
    keyboard.onkeydown = (keysym) => {
      if (!activeRef.current) return true;
      client.sendKeyEvent(1, keysym);
      return false;
    };
    keyboard.onkeyup = (keysym) => {
      if (!activeRef.current) return;
      client.sendKeyEvent(0, keysym);
    };

    client.onstatechange = (state) => {
      if (state === 1) {
        setStatusText('正在握手...');
        setConnectStage(0);
      } else if (state === 2) {
        setStatusText('等待远程桌面响应...');
        setConnectStage(1);
      } else if (state === 3) {
        isConnected = true;
        connectedRef.current = true;
        setStatusText('等待首帧画面...');
        setConnectStage(2);
        onStatusChangeRef.current?.(true);
        fitDisplay();
        if (display.getWidth() > 0 && display.getHeight() > 0) {
          markFrameReady();
        }
      } else if (state === 5) {
        isConnected = false;
        connectedRef.current = false;
        clearConnectTimer();
        clearResizeSendTimer();
        setFilesystem(null);
        setStatusText('已断开');
        setDisconnected(true);
        onStatusChangeRef.current?.(false);
      }
    };
    client.onerror = (err) => {
      connectedRef.current = false;
      clearConnectTimer();
      setFilesystem(null);
      const msg = err.message ? `连接异常: ${err.message}` : `连接异常 (${err.code})`;
      setStatusText(msg);
      setErrorMsg(msg);
      setDisconnected(true);
      onStatusChangeRef.current?.(false);
    };

    client.onfilesystem = (fsObj, name) => {
      if (cancelled) return;
      setFilesystem(fsObj);
      setDriveName(name || 'HopFort');
    };

    client.onfile = (stream, mimetype, filename) => {
      const reader = new Guacamole.BlobReader(stream, mimetype);
      reader.onend = () => {
        const rawBlob = reader.getBlob();
        const safeBlob = new Blob([rawBlob], { type: 'application/octet-stream' });
        const leaf = (filename || 'download').split(/[\\/]/).pop() ?? 'download';
        const safeName =
          Array.from(leaf)
            .filter((ch) => {
              const code = ch.charCodeAt(0);
              return code >= 0x20 && code !== 0x7f;
            })
            .join('')
            .trim() || 'download';
        const url = URL.createObjectURL(safeBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = safeName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.success(`已接收远端文件：${safeName}`);
      };
      stream.sendAck('OK', 0x0000);
    };

    client.onclipboard = (stream, mimetype) => {
      if (!mimetype.startsWith('text/')) {
        stream.sendAck('Unsupported mimetype', 0x0100);
        return;
      }
      const reader = new Guacamole.StringReader(stream);
      let fullText = '';
      reader.ontext = (chunk) => {
        fullText += chunk;
      };
      reader.onend = () => {
        if (cancelled) return;
        setRemoteClipboard(fullText);
        if (fullText && document.hasFocus() && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(fullText).catch(() => {
            // 浏览器策略限制静默写入时，用户可在剪贴板抽屉手动复制
          });
        }
      };
      stream.sendAck('OK', 0x0000);
    };

    const prevTunnelStateChange = tunnel.onstatechange;
    tunnel.onstatechange = (state) => {
      prevTunnelStateChange?.(state);
      if (state === Guacamole.Tunnel.State.UNSTABLE) {
        setStatusText('连接不稳定...');
      } else if (state === Guacamole.Tunnel.State.CLOSED) {
        connectedRef.current = false;
        clearConnectTimer();
        setFilesystem(null);
        setStatusText('已断开');
        setDisconnected(true);
        onStatusChangeRef.current?.(false);
      }
    };
    const prevTunnelError = tunnel.onerror;
    tunnel.onerror = (err) => {
      prevTunnelError?.(err);
      clearConnectTimer();
      const msg = err.message ? `隧道断开: ${err.message}` : `隧道断开 (${err.code})`;
      setStatusText(msg);
      setErrorMsg(msg);
      setDisconnected(true);
      onStatusChangeRef.current?.(false);
    };

    void issueWsTicket({ channel: 'RDP', asset_id: assetId, account })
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
        clearConnectTimer();
        const msg = err instanceof Error ? err.message : '申请图形终端票据失败';
        setStatusText(msg);
        setErrorMsg(msg);
        setDisconnected(true);
        onStatusChangeRef.current?.(false);
      });

    // 容器尺寸变化时先即时本地缩放，450ms 防抖后再按 4 像素对齐下发远端分辨率调整（RDP display-update / VNC ExtendedDesktopSize / Telnet 行列）
    const scheduleRemoteResize = () => {
      clearResizeSendTimer();
      resizeSendTimer = window.setTimeout(() => {
        resizeSendTimer = 0;
        if (cancelled || !isConnected || !frameReceived) return;
        const targetW = Math.max(640, Math.floor(container.clientWidth)) & ~3;
        const targetH = Math.max(480, Math.floor(container.clientHeight)) & ~3;
        if (targetW < 640 || targetH < 480) return;
        if (Math.abs(targetW - lastSentW) < 8 && Math.abs(targetH - lastSentH) < 8) return;
        lastSentW = targetW;
        lastSentH = targetH;
        client.sendSize(targetW, targetH);
      }, 450);
    };

    const resizeObserver = new ResizeObserver(() => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      fitDisplay();
      scheduleRemoteResize();
    });
    resizeObserver.observe(container);

    return () => {
      cancelled = true;
      isConnected = false;
      connectedRef.current = false;
      clearConnectTimer();
      clearResizeSendTimer();
      resizeObserver.disconnect();
      displayEl.removeEventListener('contextmenu', preventContextMenu);
      keyboard.onkeydown = null;
      keyboard.onkeyup = null;
      keyboard.reset();
      client.onfilesystem = null;
      client.onfile = null;
      client.onclipboard = null;
      client.disconnect();
      clientRef.current = null;
      setFilesystem(null);
    };
  }, [assetId, account, protocol, reconnectSeq]);

  const sendClipboard = React.useCallback((text: string): boolean => {
    const client = clientRef.current;
    if (!client || !connectedRef.current) return false;
    const stream = client.createClipboardStream('text/plain');
    const writer = new Guacamole.StringWriter(stream);
    writer.sendText(text);
    writer.sendEnd();
    return true;
  }, []);

  const toggleFiles = React.useCallback(() => {
    setFilesOpen((prev) => {
      const next = !prev;
      if (next) setClipboardOpen(false);
      return next;
    });
  }, []);

  const toggleClipboard = React.useCallback(() => {
    setClipboardOpen((prev) => {
      const next = !prev;
      if (next) setFilesOpen(false);
      return next;
    });
  }, []);

  const sendCombo = React.useCallback((keysyms: number[]) => {
    const client = clientRef.current;
    if (!client || keysyms.length === 0) return;
    for (const sym of keysyms) {
      client.sendKeyEvent(1, sym);
    }
    for (let i = keysyms.length - 1; i >= 0; i -= 1) {
      client.sendKeyEvent(0, keysyms[i]!);
    }
  }, []);

  const toggleFullscreen = React.useCallback(() => {
    if (!document.fullscreenElement && hostRef.current) {
      void hostRef.current.requestFullscreen();
    } else if (document.fullscreenElement) {
      void document.exitFullscreen();
    }
  }, []);

  const reconnect = React.useCallback(() => {
    setReconnectSeq((n) => n + 1);
  }, []);

  React.useImperativeHandle(
    ref,
    () => ({
      sendCombo,
      toggleFiles,
      toggleClipboard,
      reconnect,
      toggleFullscreen,
    }),
    [sendCombo, toggleFiles, toggleClipboard, reconnect, toggleFullscreen],
  );

  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const watermarkText = buildWatermarkText(publicSettings.watermark_config, {
    username: user?.username ?? 'user',
    assetName,
    clientIp: publicSettings.client_ip || undefined,
    siteName: publicSettings.site_name,
  });

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-black">
      <SecurityWatermark
        text={watermarkText}
        enabled={showWatermark && publicSettings.watermark_config.enabled}
      />

      {!headless ? (
        <header className="flex h-7 shrink-0 items-center justify-between border-b border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${statusText === '已连接' ? 'bg-emerald-500' : 'bg-amber-500'}`}
            />
            {displayTitle ? (
              <>
                <span className="truncate font-medium text-[hsl(var(--primary))]">
                  {displayTitle}
                </span>
                <span className="truncate text-[hsl(var(--muted-foreground))]">· {assetName}</span>
              </>
            ) : (
              <span className="truncate font-medium">{assetName}</span>
            )}
            <span className="truncate font-mono text-[hsl(var(--muted-foreground))]">
              ({account})
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!compact && protocol === 'RDP' ? (
              <Button
                variant={filesOpen ? 'soft' : 'ghost'}
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={toggleFiles}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                文件传输
              </Button>
            ) : null}
            {!compact && protocol !== 'TELNET' ? (
              <Button
                variant={clipboardOpen ? 'soft' : 'ghost'}
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={toggleClipboard}
              >
                <Clipboard className="h-3.5 w-3.5" />
                剪贴板
              </Button>
            ) : null}
            {!compact && protocol !== 'TELNET' ? (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button variant="ghost" size="sm" className="h-6 px-2 text-xs">
                    <KeyboardIcon className="h-3.5 w-3.5" />
                    组合键
                    <ChevronDown className="h-3 w-3 opacity-60" />
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="end"
                    sideOffset={4}
                    className="z-50 w-52 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 shadow-md"
                  >
                    {RDP_KEY_COMBOS.map((combo) => (
                      <DropdownMenu.Item
                        key={combo.id}
                        onSelect={() => sendCombo(combo.keysyms)}
                        className="flex cursor-pointer items-center justify-between rounded-[var(--radius)] px-2 py-1.5 text-xs outline-none hover:bg-[hsl(var(--muted))]"
                      >
                        <span className="font-mono font-medium">{combo.label}</span>
                        <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                          {combo.hint}
                        </span>
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            ) : null}
            <Button variant="ghost" size="icon" className="h-6 w-6" data-tooltip="全屏" onClick={toggleFullscreen}>
              <Maximize2 className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="icon" className="h-6 w-6" data-tooltip="重连" onClick={reconnect}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            {onClose ? (
              <Button variant="ghost" size="icon" className="h-6 w-6" data-tooltip="关闭会话" onClick={onClose}>
                <X className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </div>
        </header>
      ) : null}

      <div className="relative flex min-h-0 flex-1 overflow-hidden bg-black">
        <div
          ref={hostRef}
          className="flex h-full w-full items-center justify-center overflow-hidden"
        />
        <SessionConnectingOverlay
          visible={!frameReady && !disconnected && !errorMsg}
          protocol={protocol}
          assetName={assetName}
          account={account}
          stage={connectStage}
          statusDetail={statusText}
        />
        <SessionDisconnectedOverlay
          visible={Boolean(disconnected || errorMsg)}
          protocol={protocol}
          assetName={assetName}
          account={account}
          errorMsg={errorMsg}
          onReconnect={() => setReconnectSeq((n) => n + 1)}
          onClose={onClose}
        />
        {protocol === 'RDP' ? (
          <RdpFilesDrawer
            open={filesOpen}
            onClose={() => setFilesOpen(false)}
            filesystem={filesystem}
            driveName={driveName}
            canUpload={canUpload}
            canDownload={canDownload}
          />
        ) : null}
        {protocol !== 'TELNET' ? (
          <RdpClipboardDrawer
            open={clipboardOpen}
            onClose={() => setClipboardOpen(false)}
            remoteText={remoteClipboard}
            canClipUp={canClipUp}
            canClipDown={canClipDown}
            onSendToRemote={sendClipboard}
          />
        ) : null}
      </div>
    </div>
  );
  }),
);

