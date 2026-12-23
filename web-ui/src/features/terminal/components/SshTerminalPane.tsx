import { useQuery } from '@tanstack/react-query';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Download,
  Eraser,
  Folder,
  FolderOpen,
  FolderPlus,
  Maximize2,
  Palette,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import * as React from 'react';

import { apiDownloadBlob, apiRequest, apiUpload } from '@/api/client';
import { issueWsTicket } from '@/api/ws-ticket';
import { useAuthStore } from '@/features/auth/auth.store';
import { HostMonitorCard } from '@/features/terminal/components/HostMonitorCard';
import { QuickCommandsDrawer } from '@/features/terminal/components/QuickCommandsDrawer';
import { AppSelect } from '@/shared/components/AppSelect';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { Input } from '@/shared/components/Input';
import { SecurityWatermark } from '@/shared/components/SecurityWatermark';
import { SessionConnectingOverlay } from '@/shared/components/SessionConnectingOverlay';
import { TerminalThemePickerModal } from '@/shared/components/TerminalThemePickerModal';
import { API_BASE_PATH } from '@/shared/constants/defaults';
import {
  buildWatermarkText,
  DEFAULT_PUBLIC_SETTINGS,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import { DEFAULT_SSH_GLOBAL_CONFIG, type SshGlobalConfig } from '@/shared/constants/ssh';
import {
  TERMINAL_FONT_SIZE_OPTIONS,
  TERMINAL_PREF_KEYS,
  TERMINAL_THEME_PRESETS,
} from '@/shared/constants/terminal-themes';
import type { EffectiveCapabilities } from '@/shared/types/workbench';

interface SftpEntry {
  file_name: string;
  is_dir: boolean;
  size: number;
}

export interface SshTerminalHandle {
  toggleSearch: () => void;
  toggleSftp: () => void;
  toggleSnippets: () => void;
  toggleMonitor: () => void;
  openThemePicker: () => void;
  clear: () => void;
  reconnect: () => void;
  toggleFullscreen: () => void;
}

export interface SshTerminalPaneProps {
  assetId: string;
  assetName: string;
  displayTitle?: string;
  account: string;
  capabilities?: EffectiveCapabilities;
  active?: boolean;
  compact?: boolean;
  /** 单窗口沉浸模式：隐藏内部顶栏，由运维台唯一顶栏承载操作 */
  headless?: boolean;
  showWatermark?: boolean;
  onStatusChange?: (connected: boolean) => void;
  onRegisterSender?: (sender: ((data: string) => void) | null) => void;
  onClose?: () => void;
}

export const SshTerminalPane = React.memo(
  React.forwardRef<SshTerminalHandle, SshTerminalPaneProps>(function SshTerminalPane(
    {
      assetId,
      assetName,
      displayTitle,
      account,
      capabilities,
      active = true,
      compact = false,
      headless = false,
      showWatermark = true,
      onStatusChange,
      onRegisterSender,
      onClose,
    },
    ref,
  ) {
  const user = useAuthStore((s) => s.user);
  const paneRef = React.useRef<HTMLDivElement | null>(null);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const termRef = React.useRef<Terminal | null>(null);
  const fitRef = React.useRef<FitAddon | null>(null);
  const searchRef = React.useRef<SearchAddon | null>(null);
  const wsRef = React.useRef<WebSocket | null>(null);

  const [connected, setConnected] = React.useState(false);
  const [sshFirstFrame, setSshFirstFrame] = React.useState(false);
  const [sshConnectStage, setSshConnectStage] = React.useState<0 | 1 | 2>(0);
  const [sshClosedEarly, setSshClosedEarly] = React.useState(false);
  const [reconnectSeq, setReconnectSeq] = React.useState(0);

  // SFTP 细粒度按钮权限（策略不允许时直接隐藏对应按钮，同时后端依然兜底拦截）
  const canUpload = capabilities ? capabilities.sftp_upload : true;
  const canDownload = capabilities ? capabilities.sftp_download : true;
  const canDelete = capabilities ? capabilities.sftp_delete_rename : true;

  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiRequest<{ ssh_config?: Partial<SshGlobalConfig> }>('/settings'),
  });
  const sshCfg: SshGlobalConfig = React.useMemo(
    () => ({ ...DEFAULT_SSH_GLOBAL_CONFIG, ...(settingsData?.ssh_config ?? {}) }),
    [settingsData],
  );
  const sshCfgRef = React.useRef(sshCfg);
  sshCfgRef.current = sshCfg;

  const [themeId, setThemeId] = React.useState(
    () =>
      window.localStorage.getItem(TERMINAL_PREF_KEYS.THEME) || DEFAULT_SSH_GLOBAL_CONFIG.theme_id,
  );
  const [fontSize, setFontSize] = React.useState(
    () =>
      window.localStorage.getItem(TERMINAL_PREF_KEYS.FONT_SIZE) ||
      String(DEFAULT_SSH_GLOBAL_CONFIG.font_size),
  );

  React.useEffect(() => {
    if (!settingsData?.ssh_config) return;
    if (!window.localStorage.getItem(TERMINAL_PREF_KEYS.THEME) && settingsData.ssh_config.theme_id) {
      setThemeId(settingsData.ssh_config.theme_id);
    }
    if (
      !window.localStorage.getItem(TERMINAL_PREF_KEYS.FONT_SIZE) &&
      settingsData.ssh_config.font_size
    ) {
      setFontSize(String(settingsData.ssh_config.font_size));
    }
  }, [settingsData]);

  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [snippetsOpen, setSnippetsOpen] = React.useState(false);
  const [monitorOpen, setMonitorOpen] = React.useState(false);
  const [themePickerOpen, setThemePickerOpen] = React.useState(false);

  const [sftpOpen, setSftpOpen] = React.useState(false);
  const [cwd, setCwd] = React.useState('/');
  const [entries, setEntries] = React.useState<SftpEntry[]>([]);
  const [sftpMsg, setSftpMsg] = React.useState<string | null>(null);
  const [newDirName, setNewDirName] = React.useState('');
  const [deleteFileTarget, setDeleteFileTarget] = React.useState<string | null>(null);
  const [deletingFile, setDeletingFile] = React.useState(false);

  const currentTheme = React.useMemo(
    () => TERMINAL_THEME_PRESETS.find((t) => t.id === themeId) ?? TERMINAL_THEME_PRESETS[0]!,
    [themeId],
  );

  const sendCommand = React.useCallback((cmd: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data: `${cmd}\r` }));
    }
  }, []);

  const sendRawInput = React.useCallback((text: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data: text }));
    }
  }, []);

  const toggleFullscreen = React.useCallback(() => {
    if (!document.fullscreenElement && paneRef.current) {
      void paneRef.current.requestFullscreen();
    } else if (document.fullscreenElement) {
      void document.exitFullscreen();
    }
  }, []);

  React.useImperativeHandle(
    ref,
    () => ({
      toggleSearch: () => setSearchOpen((v) => !v),
      toggleSftp: () => {
        setSnippetsOpen(false);
        setSftpOpen((v) => !v);
      },
      toggleSnippets: () => {
        setSftpOpen(false);
        setSnippetsOpen((v) => !v);
      },
      toggleMonitor: () => setMonitorOpen((v) => !v),
      openThemePicker: () => setThemePickerOpen(true),
      clear: () => termRef.current?.clear(),
      reconnect: () => setReconnectSeq((n) => n + 1),
      toggleFullscreen,
    }),
    [toggleFullscreen],
  );

  const syncTerminalSize = React.useCallback(() => {
    const fit = fitRef.current;
    const term = termRef.current;
    const ws = wsRef.current;
    if (!fit || !term) return;
    fit.fit();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
    }
  }, []);

  React.useEffect(() => {
    const term = termRef.current;
    if (term) {
      term.options.theme = currentTheme.theme;
      term.options.fontSize = Number(fontSize) || sshCfg.font_size;
      term.options.fontFamily = sshCfg.font_family;
      term.options.lineHeight = sshCfg.line_height;
      term.options.cursorStyle = sshCfg.cursor_style;
      term.options.cursorBlink = sshCfg.cursor_blink;
      term.options.scrollback = sshCfg.scrollback;
      term.options.minimumContrastRatio = sshCfg.minimum_contrast_ratio;
      term.options.scrollOnUserInput = sshCfg.scroll_on_user_input;
      term.options.macOptionIsMeta = sshCfg.mac_option_is_meta;
      term.options.macOptionClickForcesSelection = sshCfg.mac_option_click_forces_selection;
      syncTerminalSize();
    }
  }, [themeId, fontSize, currentTheme, sshCfg, syncTerminalSize]);

  React.useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      syncTerminalSize();
      termRef.current?.focus();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [active, sftpOpen, searchOpen, compact, syncTerminalSize]);

  const onStatusChangeRef = React.useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const onRegisterSenderRef = React.useRef(onRegisterSender);
  onRegisterSenderRef.current = onRegisterSender;

  React.useEffect(() => {
    if (!assetId || !containerRef.current) return;
    setSshFirstFrame(false);
    setSshConnectStage(0);
    setSshClosedEarly(false);

    const initCfg = sshCfgRef.current;
    const term = new Terminal({
      cursorBlink: initCfg.cursor_blink,
      cursorStyle: initCfg.cursor_style,
      fontSize: Number(fontSize) || initCfg.font_size,
      fontFamily: initCfg.font_family,
      lineHeight: initCfg.line_height,
      scrollback: initCfg.scrollback,
      minimumContrastRatio: initCfg.minimum_contrast_ratio,
      scrollOnUserInput: initCfg.scroll_on_user_input,
      macOptionIsMeta: initCfg.mac_option_is_meta,
      macOptionClickForcesSelection: initCfg.mac_option_click_forces_selection,
      theme: currentTheme.theme,
    });
    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.open(containerRef.current);
    fitAddon.fit();

    termRef.current = term;
    fitRef.current = fitAddon;
    searchRef.current = searchAddon;

    let cancelled = false;
    let ws: WebSocket | null = null;

    const sendRaw = (data: string) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    };

    let receivedAnyData = false;
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

    void issueWsTicket({ channel: 'SSH', asset_id: assetId, account })
      .then((ticket) => {
        if (cancelled) return;
        const wsUrl = `${wsProto}//${window.location.host}${API_BASE_PATH}/ws/ssh?ticket=${encodeURIComponent(ticket)}&cols=${term.cols}&rows=${term.rows}`;
        const socket = new WebSocket(wsUrl);
        ws = socket;
        wsRef.current = socket;

        socket.onopen = () => {
          setConnected(true);
          setSshConnectStage(1);
          onStatusChangeRef.current?.(true);
          onRegisterSenderRef.current?.(sendRaw);
          fitAddon.fit();
          socket.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
          term.focus();
        };
        socket.onmessage = (ev) => {
          if (typeof ev.data === 'string') {
            if (!receivedAnyData && ev.data.length > 0) {
              receivedAnyData = true;
              setSshConnectStage(2);
              setSshFirstFrame(true);
            }
            term.write(ev.data);
          }
        };
        socket.onclose = () => {
          setConnected(false);
          if (!receivedAnyData) {
            setSshClosedEarly(true);
          }
          onStatusChangeRef.current?.(false);
          onRegisterSenderRef.current?.(null);
          term.writeln('\r\n[HopFort] 连接已关闭');
        };
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setConnected(false);
        setSshClosedEarly(true);
        onStatusChangeRef.current?.(false);
        const msg = err instanceof Error ? err.message : '申请终端建连票据失败';
        term.writeln(`\r\n[HopFort] ${msg}`);
      });

    const dataDisposable = term.onData(sendRaw);

    const selectionDisposable = term.onSelectionChange(() => {
      if (!sshCfgRef.current.copy_on_select) return;
      const selected = term.getSelection();
      if (selected) {
        void navigator.clipboard.writeText(selected).catch(() => {});
      }
    });

    const hostEl = containerRef.current;
    const onContextMenu = (e: MouseEvent) => {
      if (!sshCfgRef.current.right_click_paste) return;
      e.preventDefault();
      void navigator.clipboard
        .readText()
        .then((text) => {
          if (text) sendRaw(text);
        })
        .catch(() => {});
    };
    hostEl.addEventListener('contextmenu', onContextMenu);

    const onResize = () => {
      if (hostEl.clientWidth === 0 || hostEl.clientHeight === 0) return;
      fitAddon.fit();
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    };
    const resizeObserver = new ResizeObserver(() => onResize());
    resizeObserver.observe(hostEl);
    window.addEventListener('resize', onResize);

    const pingTimer = window.setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, 25_000);

    return () => {
      cancelled = true;
      window.clearInterval(pingTimer);
      resizeObserver.disconnect();
      window.removeEventListener('resize', onResize);
      hostEl.removeEventListener('contextmenu', onContextMenu);
      selectionDisposable.dispose();
      dataDisposable.dispose();
      onRegisterSenderRef.current?.(null);
      ws?.close();
      wsRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetId, account, reconnectSeq]);

  const loadSftpDir = React.useCallback(
    async (targetPath: string) => {
      if (!assetId) return;
      setSftpMsg(null);
      try {
        const list = await apiRequest<SftpEntry[]>(
          `/sftp/${assetId}/list?account=${encodeURIComponent(account)}&path=${encodeURIComponent(targetPath)}`,
        );
        setEntries(list);
        setCwd(targetPath);
      } catch (err) {
        setSftpMsg(err instanceof Error ? err.message : '读取目录失败');
      }
    },
    [assetId, account],
  );

  React.useEffect(() => {
    if (sftpOpen) {
      void loadSftpDir(cwd);
    }
  }, [sftpOpen, cwd, loadSftpDir]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !assetId) return;
    const remotePath = cwd.endsWith('/') ? `${cwd}${file.name}` : `${cwd}/${file.name}`;
    const form = new FormData();
    form.append('file', file);

    try {
      await apiUpload(
        `/sftp/${assetId}/upload?account=${encodeURIComponent(account)}&path=${encodeURIComponent(remotePath)}`,
        form,
      );
      setSftpMsg(`已上传 ${file.name}`);
      void loadSftpDir(cwd);
    } catch (err) {
      setSftpMsg(err instanceof Error ? err.message : '上传失败或策略禁止上传');
    }
  };

  const handleCreateDir = async () => {
    const name = newDirName.trim();
    if (!name || !assetId) return;
    const remotePath = cwd.endsWith('/') ? `${cwd}${name}` : `${cwd}/${name}`;
    try {
      await apiRequest(`/sftp/${assetId}/mkdir`, {
        method: 'POST',
        body: JSON.stringify({ account, path: remotePath }),
      });
      setNewDirName('');
      void loadSftpDir(cwd);
    } catch (err) {
      setSftpMsg(err instanceof Error ? err.message : '新建目录失败');
    }
  };

  const handleDownload = (fileName: string) => {
    const remotePath = cwd.endsWith('/') ? `${cwd}${fileName}` : `${cwd}/${fileName}`;
    apiDownloadBlob(
      `/sftp/${assetId}/download?account=${encodeURIComponent(account)}&path=${encodeURIComponent(remotePath)}`,
    )
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch((err) => setSftpMsg(err instanceof Error ? err.message : '下载失败'));
  };

  const handleDeleteFile = async () => {
    if (!deleteFileTarget) return;
    const remotePath = cwd.endsWith('/') ? `${cwd}${deleteFileTarget}` : `${cwd}/${deleteFileTarget}`;
    setDeletingFile(true);
    try {
      await apiRequest(
        `/sftp/${assetId}/remove?account=${encodeURIComponent(account)}&path=${encodeURIComponent(remotePath)}`,
        { method: 'DELETE' },
      );
      setDeleteFileTarget(null);
      setSftpMsg(`已删除 ${deleteFileTarget}`);
      void loadSftpDir(cwd);
    } catch (err) {
      setDeleteFileTarget(null);
      setSftpMsg(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeletingFile(false);
    }
  };

  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const watermarkText = buildWatermarkText(publicSettings.watermark_config, {
    username: user?.username ?? 'user',
    assetName,
    clientIp: publicSettings.client_ip || undefined,
    siteName: publicSettings.site_name,
  });

  return (
    <div
      ref={paneRef}
      className="relative flex h-full w-full flex-col overflow-hidden bg-[hsl(var(--background))]"
    >
      <SecurityWatermark
        text={watermarkText}
        enabled={showWatermark && publicSettings.watermark_config.enabled}
      />

      {!headless ? (
        <header className="flex h-7 shrink-0 items-center justify-between gap-2 border-b border-[hsl(var(--border))] px-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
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

          <div className="flex shrink-0 items-center gap-0.5">
            {!compact ? (
              <>
                <div className="mr-1 w-18">
                  <AppSelect
                    value={fontSize}
                    onValueChange={(v) => {
                      window.localStorage.setItem(TERMINAL_PREF_KEYS.FONT_SIZE, v);
                      setFontSize(v);
                    }}
                    options={TERMINAL_FONT_SIZE_OPTIONS}
                    className="h-6 text-xs"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  data-tooltip="切换主题"
                  onClick={() => setThemePickerOpen(true)}
                >
                  <Palette className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  data-tooltip="搜索终端内容"
                  onClick={() => setSearchOpen((v) => !v)}
                >
                  <Search className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  data-tooltip="快捷命令"
                  onClick={() => {
                    setSftpOpen(false);
                    setSnippetsOpen((v) => !v);
                  }}
                >
                  <Zap className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  data-tooltip="实时资源监控"
                  onClick={() => setMonitorOpen((v) => !v)}
                >
                  <Activity className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  data-tooltip="清屏"
                  onClick={() => termRef.current?.clear()}
                >
                  <Eraser className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  data-tooltip="全屏"
                  onClick={toggleFullscreen}
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </Button>
              </>
            ) : null}

            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              data-tooltip="重连"
              onClick={() => setReconnectSeq((n) => n + 1)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              data-tooltip="SFTP 文件管理"
              onClick={() => {
                setSnippetsOpen(false);
                setSftpOpen((v) => !v);
              }}
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </Button>
            {onClose ? (
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                data-tooltip="关闭会话"
                onClick={onClose}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </div>
        </header>
      ) : null}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* 会话断开后悬浮一键重连胶囊（沉浸/分屏/全屏模式均可用） */}
        {!connected && sshFirstFrame ? (
          <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2 rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--background)/0.94)] px-3 py-1.5 text-xs shadow-lg backdrop-blur-md">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            <span className="text-[hsl(var(--muted-foreground))]">连接已断开</span>
            <Button
              size="sm"
              className="h-6 rounded-full px-2.5 text-xs"
              onClick={() => setReconnectSeq((v) => v + 1)}
            >
              <RefreshCw className="mr-1 h-3 w-3" />
              重新连接
            </Button>
          </div>
        ) : null}

        {/* 悬浮搜索条：不挤占终端纵向高度 */}
        {searchOpen ? (
          <div className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background)/0.96)] p-1.5 shadow-lg backdrop-blur-md">
            <Input
              id={`terminal-search-${assetId}`}
              autoFocus
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                searchRef.current?.findNext(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') searchRef.current?.findNext(searchQuery);
                if (e.key === 'Escape') setSearchOpen(false);
              }}
              placeholder="查找终端关键字..."
              className="h-7 w-48 text-xs"
            />
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              data-tooltip="上一个"
              onClick={() => searchRef.current?.findPrevious(searchQuery)}
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              data-tooltip="下一个"
              onClick={() => searchRef.current?.findNext(searchQuery)}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              data-tooltip="关闭搜索"
              onClick={() => setSearchOpen(false)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        ) : null}

        {/* 悬浮共享实时资源监控卡片 */}
        {monitorOpen ? (
          <HostMonitorCard
            assetId={assetId}
            assetName={assetName}
            account={account}
            onClose={() => setMonitorOpen(false)}
          />
        ) : null}

        <div
          className="relative h-full min-w-0 flex-1 overflow-hidden p-2"
          style={{ backgroundColor: currentTheme.theme.background }}
        >
          <div ref={containerRef} className="h-full w-full overflow-hidden" />
          <SessionConnectingOverlay
            visible={!sshFirstFrame && !sshClosedEarly}
            protocol="SSH"
            assetName={assetName}
            account={account}
            stage={sshConnectStage}
            statusDetail={connected ? '等待远端 Shell 就绪...' : '正在建立加密连接...'}
          />
        </div>

        {snippetsOpen ? (
          <QuickCommandsDrawer
            onRun={(cmd) => sendCommand(cmd)}
            onInsert={(cmd) => sendRawInput(cmd)}
            onClose={() => setSnippetsOpen(false)}
          />
        ) : null}

        {sftpOpen ? (
          <aside className="flex w-76 shrink-0 flex-col border-l border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3">
            <div className="flex items-center justify-between pb-2">
              <span className="text-xs font-medium">
                SFTP 文件管理
                {!canUpload && !canDelete ? '（只读）' : ''}
              </span>
              <Button variant="ghost" size="icon" onClick={() => setSftpOpen(false)}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="flex gap-1.5 pb-2">
              <Input
                id={`sftp-cwd-${assetId}`}
                value={cwd}
                onChange={(e) => setCwd(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void loadSftpDir(cwd)}
                className="h-8 font-mono text-xs"
              />
              {canUpload ? (
                <label className="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-[var(--radius)] border border-[hsl(var(--border))] px-2.5 text-xs hover:bg-[hsl(var(--muted))]">
                  <Upload className="mr-1 h-3.5 w-3.5" />
                  上传
                  <input type="file" className="hidden" onChange={(e) => void handleUpload(e)} />
                </label>
              ) : null}
            </div>
            {canUpload ? (
              <div className="flex gap-1.5 pb-2">
                <Input
                  id={`sftp-mkdir-${assetId}`}
                  value={newDirName}
                  onChange={(e) => setNewDirName(e.target.value)}
                  placeholder="新建目录名..."
                  className="h-8 text-xs"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  data-tooltip="新建目录"
                  onClick={() => void handleCreateDir()}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : null}
            {sftpMsg ? <p className="pb-2 text-xs text-amber-600">{sftpMsg}</p> : null}
            <div className="flex-1 divide-y divide-[hsl(var(--border))] overflow-auto text-xs">
              {cwd !== '/' ? (
                <button
                  type="button"
                  onClick={() => {
                    const parent = cwd.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
                    void loadSftpDir(parent);
                  }}
                  className="flex w-full items-center gap-1.5 py-1.5 text-left text-[hsl(var(--muted-foreground))] hover:underline"
                >
                  <Folder className="h-3.5 w-3.5" />
                  <span>.. (上级目录)</span>
                </button>
              ) : null}
              {entries.map((entry) => (
                <div key={entry.file_name} className="flex items-center justify-between py-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      entry.is_dir &&
                      void loadSftpDir(
                        cwd.endsWith('/') ? `${cwd}${entry.file_name}` : `${cwd}/${entry.file_name}`,
                      )
                    }
                    className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left hover:underline"
                  >
                    {entry.is_dir ? <Folder className="h-3.5 w-3.5 shrink-0" /> : null}
                    <span className="truncate font-mono">{entry.file_name}</span>
                  </button>
                  {!entry.is_dir ? (
                    <div className="flex items-center gap-1">
                      {canDownload ? (
                        <button
                          type="button"
                          onClick={() => handleDownload(entry.file_name)}
                          className="p-1 hover:text-[hsl(var(--primary))]"
                          data-tooltip="下载"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                      {canDelete ? (
                        <button
                          type="button"
                          onClick={() => setDeleteFileTarget(entry.file_name)}
                          className="p-1 hover:text-[hsl(var(--destructive))]"
                          data-tooltip="删除"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </aside>
        ) : null}
      </div>

      <TerminalThemePickerModal
        open={themePickerOpen}
        onOpenChange={setThemePickerOpen}
        value={themeId}
        onSelect={(nextId) => {
          window.localStorage.setItem(TERMINAL_PREF_KEYS.THEME, nextId);
          setThemeId(nextId);
        }}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteFileTarget)}
        onOpenChange={(open) => !open && setDeleteFileTarget(null)}
        title="删除远端文件"
        targetName={deleteFileTarget ?? ''}
        loading={deletingFile}
        onConfirm={() => void handleDeleteFile()}
      />
    </div>
  );
  }),
);

