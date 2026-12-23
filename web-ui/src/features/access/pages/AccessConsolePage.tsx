import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Eraser,
  ExternalLink,
  Folder,
  FolderOpen,
  GripVertical,
  Keyboard as KeyboardIcon,
  Layers,
  LayoutGrid,
  Maximize2,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Square,
  Star,
  Sun,
  Terminal as TerminalIcon,
  X,
  Zap,
} from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { apiRequest } from '@/api/client';
import { useThemeStore } from '@/app/theme.store';
import { useAuthStore } from '@/features/auth/auth.store';
import { BatchSnippetPicker } from '@/features/ops/components/BatchSnippetPicker';
import { SnippetFormDialog } from '@/features/ops/components/SnippetFormDialog';
import { type RdpSessionHandle, RdpSessionPane } from '@/features/rdp/components/RdpSessionPane';
import {
  type SshTerminalHandle,
  SshTerminalPane,
} from '@/features/terminal/components/SshTerminalPane';
import { AppDialog } from '@/shared/components/AppDialog';
import { AssetIcon } from '@/shared/components/AssetIcon';
import { BrandMark } from '@/shared/components/BrandMark';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { SecurityWatermark } from '@/shared/components/SecurityWatermark';
import { ACCESS_SIDEBAR, APP_NAME } from '@/shared/constants/defaults';
import {
  buildWatermarkText,
  DEFAULT_PUBLIC_SETTINGS,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import { RDP_KEY_COMBOS } from '@/shared/constants/rdp';
import type {
  EffectiveCapabilities,
  UserAssetGrant,
  WorkbenchAssetGroupNode,
} from '@/shared/types/workbench';
import { cn } from '@/shared/utils/cn';
import { buildAccessConsoleUrl, openSessionWindow } from '@/shared/utils/sessionWindow';
import { buildTree, type TreeNode } from '@/shared/utils/tree';

const TAB_SLOT_WIDTH_PX = 148;

/** 右侧工具轨专用按钮：零延迟即时左侧气泡提示（替代延迟 ~700ms 的浏览器原生 title） */
function RailToolButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="group relative flex items-center justify-center">
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClick} aria-label={label}>
        {children}
      </Button>
      <div className="pointer-events-none absolute right-full top-1/2 z-50 mr-2 -translate-y-1/2 whitespace-nowrap rounded-[var(--radius)] bg-[hsl(var(--foreground))] px-2.5 py-1 text-[11px] font-medium text-[hsl(var(--background))] opacity-0 shadow-md transition-opacity duration-75 group-hover:opacity-100">
        {label}
      </div>
    </div>
  );
}

interface OpenSessionTab {
  tabId: string;
  assetId: string;
  assetName: string;
  customTitle?: string;
  address: string;
  protocol: 'SSH' | 'RDP' | 'VNC' | 'TELNET';
  icon?: string | null;
  account: string;
  capabilities?: EffectiveCapabilities;
  connected: boolean;
}

export function AccessConsolePage() {
  const user = useAuthStore((s) => s.user);
  const adminThemeMode = useThemeStore((s) => s.mode);
  const themeMode = useThemeStore((s) => s.consoleMode);
  const setThemeMode = useThemeStore((s) => s.setConsoleMode);
  const [params] = useSearchParams();
  const initialAssetId = params.get('asset_id');
  const initialAccount = params.get('account');
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const isPureMode =
    Boolean(initialAssetId) &&
    (params.get('pure') === '1' || publicSettings.console_open_mode === 'PURE');
  const siteName = publicSettings.site_name || APP_NAME;

  // Web 运维台独立应用自身明暗主题（默认深色沉浸），离开页面时自动恢复后台管理端主题
  React.useEffect(() => {
    document.documentElement.classList.toggle('dark', themeMode === 'dark');
    return () => {
      document.documentElement.classList.toggle('dark', adminThemeMode === 'dark');
    };
  }, [themeMode, adminThemeMode]);

  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [sidebarWidth, setSidebarWidth] = React.useState<number>(() => {
    const saved = Number(window.localStorage.getItem(ACCESS_SIDEBAR.STORAGE_KEY));
    if (saved >= ACCESS_SIDEBAR.MIN_WIDTH && saved <= ACCESS_SIDEBAR.MAX_WIDTH) {
      return saved;
    }
    return ACCESS_SIDEBAR.DEFAULT_WIDTH;
  });
  const [isResizingSidebar, setIsResizingSidebar] = React.useState(false);
  const [keyword, setKeyword] = React.useState('');
  const [sidebarFilter, setSidebarFilter] = React.useState<'all' | 'fav'>('all');
  const [collapsedGroups, setCollapsedGroups] = React.useState<Set<string>>(() => new Set());
  const [tabs, setTabs] = React.useState<OpenSessionTab[]>([]);
  const [activeTabId, setActiveTabId] = React.useState<string | null>(null);
  const [selectedAssetId, setSelectedAssetId] = React.useState<string | null>(null);
  const [hoverPopover, setHoverPopover] = React.useState<{
    x: number;
    y: number;
    placement: 'right' | 'bottom';
    title: string;
    subtitle?: string;
  } | null>(null);
  const [layoutMode, setLayoutMode] = React.useState<'single' | 'grid'>('single');

  const openCountByAssetId = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tabs) {
      map.set(t.assetId, (map.get(t.assetId) ?? 0) + 1);
    }
    return map;
  }, [tabs]);
  const [batchOpen, setBatchOpen] = React.useState(false);
  const [batchCommand, setBatchCommand] = React.useState('');
  const [batchHistory, setBatchHistory] = React.useState<string[]>([]);
  const [batchHistoryIdx, setBatchHistoryIdx] = React.useState(-1);
  const [saveSnippetOpen, setSaveSnippetOpen] = React.useState(false);
  const pendingSnippetIdsRef = React.useRef<string[]>([]);
  const [renamingTabId, setRenamingTabId] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState('');
  const [renameModalTab, setRenameModalTab] = React.useState<OpenSessionTab | null>(null);
  const [renameModalDraft, setRenameModalDraft] = React.useState('');
  const [maxVisibleTabs, setMaxVisibleTabs] = React.useState(6);
  const [hostContextMenu, setHostContextMenu] = React.useState<{
    x: number;
    y: number;
    grant: UserAssetGrant;
  } | null>(null);
  const [rdpDupConfirm, setRdpDupConfirm] = React.useState<{
    grant: UserAssetGrant;
    account: string;
    existingTabId: string;
  } | null>(null);

  React.useEffect(() => {
    if (!hostContextMenu) return;
    const close = () => setHostContextMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('contextmenu', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('contextmenu', close);
    };
  }, [hostContextMenu]);

  const sshSendersRef = React.useRef<Map<string, (data: string) => void>>(new Map());
  const sshHandlesRef = React.useRef<Map<string, SshTerminalHandle>>(new Map());
  const rdpHandlesRef = React.useRef<Map<string, RdpSessionHandle>>(new Map());
  const tabStripRef = React.useRef<HTMLDivElement | null>(null);
  const autoOpenedRef = React.useRef(false);

  const { data: grants = [], isLoading } = useQuery({
    queryKey: ['workbench', 'assets'],
    queryFn: () => apiRequest<UserAssetGrant[]>('/workbench/assets'),
  });

  const { data: assetGroups = [] } = useQuery({
    queryKey: ['workbench', 'asset-groups'],
    queryFn: () => apiRequest<WorkbenchAssetGroupNode[]>('/workbench/asset-groups'),
  });

  const { data: favorites = [] } = useQuery({
    queryKey: ['favorites'],
    queryFn: () => apiRequest<string[]>('/favorites'),
  });
  const favSet = React.useMemo(() => new Set(favorites), [favorites]);

  const openAssetTab = React.useCallback(
    (grant: UserAssetGrant, chosenAccount?: string, forceNew = false, skipRdpWarn = false) => {
      const proto: OpenSessionTab['protocol'] =
        grant.protocol === 'RDP' || grant.protocol === 'VNC' || grant.protocol === 'TELNET'
          ? grant.protocol
          : 'SSH';
      const isRdp = proto === 'RDP';
      const account =
        chosenAccount ?? grant.allowed_accounts[0] ?? (isRdp ? 'Administrator' : 'root');

      setTabs((prev) => {
        const existing = prev.find(
          (t) => t.assetId === grant.asset_id && t.account === account,
        );
        // 普通单击：优先切换到已有活跃标签
        if (existing && !forceNew) {
          setActiveTabId(existing.tabId);
          return prev;
        }
        // Windows RDP 同账号强制新开：先弹防误踢提示，允许用户确认后继续（兼容 RDS 多会话）
        if (existing && isRdp && forceNew && !skipRdpWarn) {
          setRdpDupConfirm({ grant, account, existingTabId: existing.tabId });
          return prev;
        }
        const tabId = `${grant.asset_id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const nextTab: OpenSessionTab = {
          tabId,
          assetId: grant.asset_id,
          assetName: grant.asset_name,
          address: grant.address,
          protocol: proto,
          icon: grant.icon,
          account,
          capabilities: grant.capabilities,
          connected: false,
        };
        setActiveTabId(tabId);
        return [...prev, nextTab];
      });
    },
    [],
  );

  // 若 URL 携带 asset_id（从工作台直连），加载授权列表后自动打开首个会话
  React.useEffect(() => {
    if (autoOpenedRef.current || !initialAssetId || grants.length === 0) return;
    const target = grants.find((g) => g.asset_id === initialAssetId);
    if (target) {
      autoOpenedRef.current = true;
      openAssetTab(target, initialAccount ?? undefined);
    }
  }, [grants, initialAssetId, initialAccount, openAssetTab]);

  React.useEffect(() => {
    const active = tabs.find((t) => t.tabId === activeTabId);
    if (!active) {
      document.title = `${siteName} Web 运维台`;
    } else {
      const label = active.customTitle
        ? `${active.customTitle} · ${active.assetName}`
        : active.assetName;
      document.title = isPureMode
        ? `${label} (${active.account}) · ${siteName}`
        : `${label} (${active.account}) · ${siteName} 运维台`;
    }
    return () => {
      document.title = siteName;
    };
  }, [tabs, activeTabId, isPureMode, siteName]);

  const startRenameTab = (tab: OpenSessionTab) => {
    setRenamingTabId(tab.tabId);
    setRenameDraft(tab.customTitle ?? tab.assetName);
  };

  const openRenameModal = (tab: OpenSessionTab) => {
    setRenameModalTab(tab);
    setRenameModalDraft(tab.customTitle ?? tab.assetName);
  };

  const commitRenameTab = (tabId: string, rawDraft?: string) => {
    const next = (rawDraft ?? renameDraft).trim();
    setTabs((prev) =>
      prev.map((t) => {
        if (t.tabId !== tabId) return t;
        // 清空或改回原资产名时恢复默认显示
        const customTitle = next && next !== t.assetName ? next : undefined;
        return { ...t, customTitle };
      }),
    );
    setRenamingTabId(null);
    setRenameDraft('');
    setRenameModalTab(null);
    setRenameModalDraft('');
  };

  // 动态测量顶栏标签容器可用宽度，只渲染完整放得下的固定宽标签，杜绝半截截断
  React.useEffect(() => {
    const el = tabStripRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setMaxVisibleTabs(Math.max(1, Math.floor(w / TAB_SLOT_WIDTH_PX)));
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleTabs = React.useMemo(() => {
    if (tabs.length <= maxVisibleTabs) return tabs;
    const sliced = tabs.slice(0, maxVisibleTabs);
    if (activeTabId && !sliced.some((t) => t.tabId === activeTabId)) {
      const activeObj = tabs.find((t) => t.tabId === activeTabId);
      if (activeObj) {
        sliced[sliced.length - 1] = activeObj;
      }
    }
    return sliced;
  }, [tabs, maxVisibleTabs, activeTabId]);
  const overflowCount = Math.max(0, tabs.length - visibleTabs.length);

  const closeTab = (tabId: string) => {
    sshSendersRef.current.delete(tabId);
    setTabs((prev) => {
      const remaining = prev.filter((t) => t.tabId !== tabId);
      if (activeTabId === tabId) {
        setActiveTabId(remaining[remaining.length - 1]?.tabId ?? null);
      }
      return remaining;
    });
  };

  const closeOtherTabs = () => {
    if (!activeTabId) return;
    setTabs((prev) => {
      for (const t of prev) {
        if (t.tabId !== activeTabId) sshSendersRef.current.delete(t.tabId);
      }
      return prev.filter((t) => t.tabId === activeTabId);
    });
  };

  const closeAllTabs = () => {
    sshSendersRef.current.clear();
    setTabs([]);
    setActiveTabId(null);
  };

  const updateTabStatus = React.useCallback((tabId: string, connected: boolean) => {
    setTabs((prev) =>
      prev.map((t) => (t.tabId === tabId && t.connected !== connected ? { ...t, connected } : t)),
    );
  }, []);

  const filteredGrants = React.useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const list = grants.filter((g) => {
      if (sidebarFilter === 'fav' && !favSet.has(g.asset_id)) return false;
      if (!q) return true;
      return (
        g.asset_name.toLowerCase().includes(q) ||
        g.address.toLowerCase().includes(q) ||
        g.os_type.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => Number(favSet.has(b.asset_id)) - Number(favSet.has(a.asset_id)));
  }, [grants, keyword, sidebarFilter, favSet]);

  // 按资产分组组装无限级目录树，自动过滤掉无匹配主机的空分支
  const groupTree = React.useMemo(() => buildTree(assetGroups), [assetGroups]);
  const grantsByGroup = React.useMemo(() => {
    const map = new Map<string, UserAssetGrant[]>();
    for (const g of filteredGrants) {
      const arr = map.get(g.group_id) ?? [];
      arr.push(g);
      map.set(g.group_id, arr);
    }
    return map;
  }, [filteredGrants]);
  const knownGroupIds = React.useMemo(() => new Set(assetGroups.map((g) => g.id)), [assetGroups]);
  const orphanGrants = React.useMemo(
    () => filteredGrants.filter((g) => !knownGroupIds.has(g.group_id)),
    [filteredGrants, knownGroupIds],
  );

  const toggleGroupCollapse = (id: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const activeTab = React.useMemo(
    () => tabs.find((t) => t.tabId === activeTabId) ?? null,
    [tabs, activeTabId],
  );
  const connectedSshCount = tabs.filter((t) => t.protocol === 'SSH' && t.connected).length;

  const handleSidebarResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    setIsResizingSidebar(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const next = Math.min(
        ACCESS_SIDEBAR.MAX_WIDTH,
        Math.max(ACCESS_SIDEBAR.MIN_WIDTH, Math.round(startWidth + (ev.clientX - startX))),
      );
      setSidebarWidth(next);
    };

    const onUp = (ev: PointerEvent) => {
      const finalWidth = Math.min(
        ACCESS_SIDEBAR.MAX_WIDTH,
        Math.max(ACCESS_SIDEBAR.MIN_WIDTH, Math.round(startWidth + (ev.clientX - startX))),
      );
      window.localStorage.setItem(ACCESS_SIDEBAR.STORAGE_KEY, String(finalWidth));
      setIsResizingSidebar(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetSidebarWidth = () => {
    setSidebarWidth(ACCESS_SIDEBAR.DEFAULT_WIDTH);
    window.localStorage.removeItem(ACCESS_SIDEBAR.STORAGE_KEY);
  };

  const broadcastRawCommand = (cmd: string) => {
    if (!cmd.trim()) return;
    for (const sender of sshSendersRef.current.values()) {
      sender(`${cmd}\r`);
    }
    setBatchHistory((prev) => [cmd.trim(), ...prev.filter((c) => c !== cmd.trim())].slice(0, 30));
    setBatchHistoryIdx(-1);
  };

  const handleBatchSend = () => {
    const cmd = batchCommand;
    if (!cmd.trim()) return;
    broadcastRawCommand(cmd);
    if (pendingSnippetIdsRef.current.length > 0) {
      const ids = pendingSnippetIdsRef.current;
      pendingSnippetIdsRef.current = [];
      void apiRequest('/ops/snippets/record-usage', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }).catch(() => undefined);
    }
    setBatchCommand('');
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[hsl(var(--background))]">
      {/* 顶部运维台栏：纯净模式下彻底隐藏，专注当前会话 */}
      {!isPureMode ? (
        <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[hsl(var(--border))] px-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="flex shrink-0 items-center gap-1.5 pr-1">
            <BrandMark className="size-4 [color-scheme:var(--app-scheme)]" />
            <span className="text-xs font-semibold">{siteName} 运维台</span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <div className="group relative flex items-center justify-center">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={sidebarOpen ? '收起主机列表' : '展开主机列表'}
                onClick={() => setSidebarOpen((v) => !v)}
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="h-4 w-4" />
                ) : (
                  <PanelLeftOpen className="h-4 w-4" />
                )}
              </Button>
              <div className="pointer-events-none absolute left-1/2 top-full z-50 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-[var(--radius)] bg-[hsl(var(--foreground))] px-2 py-1 text-[11px] font-medium text-[hsl(var(--background))] opacity-0 shadow-md transition-opacity duration-75 group-hover:opacity-100">
                {sidebarOpen ? '收起主机列表' : '展开主机列表'}
              </div>
            </div>
            <div className="group relative flex items-center justify-center">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={themeMode === 'dark' ? '切换运维台为亮色外观' : '切换运维台为暗色外观'}
                onClick={() => setThemeMode(themeMode === 'dark' ? 'light' : 'dark')}
              >
                {themeMode === 'dark' ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </Button>
              <div className="pointer-events-none absolute left-1/2 top-full z-50 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-[var(--radius)] bg-[hsl(var(--foreground))] px-2 py-1 text-[11px] font-medium text-[hsl(var(--background))] opacity-0 shadow-md transition-opacity duration-75 group-hover:opacity-100">
                {themeMode === 'dark' ? '切换运维台为亮色外观' : '切换运维台为暗色外观'}
              </div>
            </div>
          </div>

          {/* 自适应完整标签栏：按可用宽度固定宽展示，超出部分自动收敛至右侧下拉菜单，绝不截断半个标签 */}
          <div
            ref={tabStripRef}
            className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"
          >
            {visibleTabs.map((t) => {
              const isActive = layoutMode === 'single' && t.tabId === activeTabId;
              const isRenaming = renamingTabId === t.tabId;
              const tabLabel = t.customTitle || t.assetName;
              return (
                <div
                  key={t.tabId}
                  onClick={() => {
                    if (isRenaming) return;
                    setHoverPopover(null);
                    setActiveTabId(t.tabId);
                    if (layoutMode === 'grid') setLayoutMode('single');
                  }}
                  onDoubleClick={() => {
                    setHoverPopover(null);
                    startRenameTab(t);
                  }}
                  onMouseEnter={(e) => {
                    if (isRenaming) return;
                    const nameEl = e.currentTarget.querySelector<HTMLElement>('[data-tab-name]');
                    if (!nameEl || nameEl.scrollWidth <= nameEl.clientWidth) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHoverPopover({
                      x: rect.left,
                      y: rect.bottom + 6,
                      placement: 'bottom',
                      title: tabLabel,
                      subtitle: `${t.address} · ${t.account}`,
                    });
                  }}
                  onMouseLeave={() => setHoverPopover(null)}
                  className={cn(
                    'flex w-[144px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius)] border px-2 py-1 text-xs transition-colors',
                    isActive
                      ? 'border-[hsl(var(--primary)/0.4)] bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
                      : 'border-transparent text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]',
                  )}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  />
                  <AssetIcon icon={t.icon} protocol={t.protocol} className="h-3.5 w-3.5" />
                  {isRenaming ? (
                    <input
                      autoFocus
                      value={renameDraft}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => commitRenameTab(t.tabId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitRenameTab(t.tabId);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setRenamingTabId(null);
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                      placeholder={t.assetName}
                      className="min-w-0 flex-1 rounded border border-[hsl(var(--primary))] bg-[hsl(var(--background))] px-1 py-0 text-xs text-[hsl(var(--foreground))] outline-none"
                    />
                  ) : (
                    <span data-tab-name className="min-w-0 flex-1 truncate">
                      {tabLabel}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.tabId);
                    }}
                    className="shrink-0 rounded p-0.5 hover:bg-black/10"
                    data-tooltip="关闭会话"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {tabs.length > 0 ? (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button
                  variant={overflowCount > 0 ? 'outline' : 'ghost'}
                  size="sm"
                  className="h-7 shrink-0 px-2 text-xs"
                  data-tooltip="纵向查看或管理全部已打开会话"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>
                    {overflowCount > 0 ? `会话 (${tabs.length} · +${overflowCount})` : `会话 (${tabs.length})`}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={4}
                  className="z-50 max-h-80 w-64 overflow-y-auto rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 shadow-md"
                >
                  <div className="px-2 py-1 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                    已打开会话（{tabs.length}）
                  </div>
                  {tabs.map((t) => {
                    const isActive = t.tabId === activeTabId;
                    return (
                      <DropdownMenu.Item
                        key={t.tabId}
                        onSelect={() => {
                          setActiveTabId(t.tabId);
                          if (layoutMode === 'grid') setLayoutMode('single');
                        }}
                        className={cn(
                          'flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius)] px-2 py-1.5 text-xs outline-none',
                          isActive
                            ? 'bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
                            : 'hover:bg-[hsl(var(--muted))]',
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
                          />
                          <AssetIcon icon={t.icon} protocol={t.protocol} className="h-3.5 w-3.5" />
                          <span className="truncate">{t.customTitle || t.assetName}</span>
                          <span className="truncate font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                            ({t.customTitle ? `${t.assetName}·${t.account}` : t.account})
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openRenameModal(t);
                            }}
                            className="rounded p-0.5 text-[hsl(var(--muted-foreground))] hover:bg-black/10 hover:text-[hsl(var(--foreground))]"
                            data-tooltip="临时重命名标签"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              closeTab(t.tabId);
                            }}
                            className="rounded p-0.5 text-[hsl(var(--muted-foreground))] hover:bg-black/10 hover:text-[hsl(var(--foreground))]"
                            data-tooltip="关闭"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </DropdownMenu.Item>
                    );
                  })}
                  {tabs.length > 1 ? (
                    <>
                      <DropdownMenu.Separator className="my-1 h-px bg-[hsl(var(--border))]" />
                      <DropdownMenu.Item
                        onSelect={closeOtherTabs}
                        className="cursor-pointer rounded-[var(--radius)] px-2 py-1.5 text-xs text-[hsl(var(--muted-foreground))] outline-none hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
                      >
                        关闭其他会话
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        onSelect={closeAllTabs}
                        className="cursor-pointer rounded-[var(--radius)] px-2 py-1.5 text-xs text-[hsl(var(--destructive))] outline-none hover:bg-[hsl(var(--destructive)/0.1)]"
                      >
                        关闭全部会话
                      </DropdownMenu.Item>
                    </>
                  ) : null}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant={batchOpen ? 'default' : 'ghost'}
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => setBatchOpen((v) => !v)}
            data-tooltip="底部浮出批量广播指令条（向全部已连接的 SSH 终端同步发送命令）"
          >
            <TerminalIcon className="h-3.5 w-3.5" />
            批量
          </Button>
          <Button
            variant={layoutMode === 'grid' ? 'default' : 'ghost'}
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => setLayoutMode((m) => (m === 'grid' ? 'single' : 'grid'))}
            data-tooltip="在单窗口沉浸模式与多窗口分屏网格间切换"
          >
            {layoutMode === 'grid' ? (
              <>
                <Square className="h-3.5 w-3.5" />
                单窗口
              </>
            ) : (
              <>
                <LayoutGrid className="h-3.5 w-3.5" />
                分屏
              </>
            )}
          </Button>
        </div>
      </header>
      ) : null}

      {/* 主体：左侧已授权主机列表 + 右侧多会话区（纯净模式隐藏左侧主机列表） */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!isPureMode && sidebarOpen ? (
          <>
            <aside
              style={{ width: `${sidebarWidth}px` }}
              className="flex shrink-0 flex-col bg-[hsl(var(--background))]"
            >
              <div className="space-y-2 border-b border-[hsl(var(--border))] p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                  <Input
                    id="access-asset-search"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="搜索已授权主机..."
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <div className="inline-flex rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setSidebarFilter('all')}
                      className={cn(
                        'rounded-[calc(var(--radius)-2px)] px-2 py-0.5 font-medium transition-colors',
                        sidebarFilter === 'all'
                          ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                          : 'text-[hsl(var(--muted-foreground))]',
                      )}
                    >
                      全部 ({grants.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarFilter('fav')}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-[calc(var(--radius)-2px)] px-2 py-0.5 font-medium transition-colors',
                        sidebarFilter === 'fav'
                          ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                          : 'text-[hsl(var(--muted-foreground))]',
                      )}
                    >
                      <Star className="h-2.5 w-2.5 text-amber-500" fill="currentColor" />
                      收藏
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedGroups((prev) =>
                        prev.size > 0 ? new Set() : new Set(assetGroups.map((g) => g.id)),
                      )
                    }
                    className="text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
                  >
                    {collapsedGroups.size > 0 ? '全部展开' : '全部收起'}
                  </button>
                </div>
              </div>
              <div
                className="flex-1 overflow-y-auto p-1.5"
                onScroll={() => {
                  if (hoverPopover) setHoverPopover(null);
                }}
              >
                {isLoading ? (
                  <p className="px-2 py-4 text-xs text-[hsl(var(--muted-foreground))]">加载中...</p>
                ) : filteredGrants.length === 0 ? (
                  <p className="px-2 py-4 text-xs text-[hsl(var(--muted-foreground))]">
                    暂无匹配已授权主机
                  </p>
                ) : (
                  (() => {
                    const countSubtreeHosts = (
                      node: TreeNode<WorkbenchAssetGroupNode>,
                    ): number =>
                      (grantsByGroup.get(node.item.id)?.length ?? 0) +
                      node.children.reduce((acc, c) => acc + countSubtreeHosts(c), 0);

                    const renderHostLeaf = (g: UserAssetGrant, depth: number) => {
                      const openCount = openCountByAssetId.get(g.asset_id) ?? 0;
                      const isSelected = selectedAssetId === g.asset_id;
                      return (
                        <div
                          key={g.asset_id}
                          style={{ paddingLeft: `${depth * 14 + 6}px` }}
                          className="group relative flex items-center"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setHoverPopover(null);
                              setSelectedAssetId(g.asset_id);
                              const existing = tabs.find((t) => t.assetId === g.asset_id);
                              if (existing) {
                                setActiveTabId(existing.tabId);
                                if (layoutMode === 'grid') setLayoutMode('single');
                              }
                            }}
                            onDoubleClick={() => {
                              setHoverPopover(null);
                              setSelectedAssetId(g.asset_id);
                              openAssetTab(g, undefined, true);
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setHoverPopover(null);
                              setSelectedAssetId(g.asset_id);
                              setHostContextMenu({ x: e.clientX, y: e.clientY, grant: g });
                            }}
                            onMouseEnter={(e) => {
                              const nameEl = e.currentTarget.querySelector<HTMLElement>('[data-host-name]');
                              if (!nameEl || nameEl.scrollWidth <= nameEl.clientWidth) return;
                              const rect = e.currentTarget.getBoundingClientRect();
                              setHoverPopover({
                                x: rect.right + 10,
                                y: rect.top + rect.height / 2,
                                placement: 'right',
                                title: g.asset_name,
                                subtitle: `${g.address} · ${g.protocol}`,
                              });
                            }}
                            onMouseLeave={() => setHoverPopover(null)}
                            className={cn(
                              'flex w-full min-w-0 items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left text-xs transition-colors',
                              isSelected
                                ? 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--foreground))]'
                                : 'hover:bg-[hsl(var(--muted))]',
                            )}
                          >
                            <AssetIcon
                              icon={g.icon}
                              protocol={g.protocol}
                              osType={g.os_type}
                              className="h-3.5 w-3.5 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1 truncate font-medium">
                                {favSet.has(g.asset_id) ? (
                                  <Star
                                    className="h-2.5 w-2.5 shrink-0 text-amber-500"
                                    fill="currentColor"
                                  />
                                ) : null}
                                <span data-host-name className="truncate">
                                  {g.asset_name}
                                </span>
                              </div>
                              <div className="truncate font-mono text-[10px] text-[hsl(var(--muted-foreground))]">
                                {g.address}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {openCount > 0 ? (
                                <span
                                  className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[hsl(var(--primary)/0.16)] px-1.5 font-mono text-[10px] font-semibold tabular-nums text-[hsl(var(--primary))]"
                                  data-tooltip={`已打开 ${openCount} 个会话窗口`}
                                >
                                  {openCount}
                                </span>
                              ) : null}
                              <span
                                role="button"
                                tabIndex={-1}
                                data-tooltip="打开新会话"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedAssetId(g.asset_id);
                                  openAssetTab(g, undefined, true);
                                }}
                                onDoubleClick={(e) => e.stopPropagation()}
                                className="flex h-5 w-5 items-center justify-center rounded text-[hsl(var(--muted-foreground))] opacity-0 transition-opacity hover:bg-[hsl(var(--background))] hover:text-[hsl(var(--primary))] group-hover:opacity-100"
                              >
                                <Plus className="h-3 w-3" />
                              </span>
                            </div>
                          </button>
                        </div>
                      );
                    };

                    const renderGroupBranch = (
                      node: TreeNode<WorkbenchAssetGroupNode>,
                    ): React.ReactNode => {
                      const total = countSubtreeHosts(node);
                      if (total === 0) return null;
                      const isSearching = Boolean(keyword.trim());
                      const isCollapsed = !isSearching && collapsedGroups.has(node.item.id);
                      const directHosts = grantsByGroup.get(node.item.id) ?? [];

                      return (
                        <div key={node.item.id}>
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapse(node.item.id)}
                            className="flex w-full items-center gap-1.5 rounded-[var(--radius)] py-1.5 pr-2 text-left text-xs font-medium text-[hsl(var(--foreground)/0.85)] transition-colors hover:bg-[hsl(var(--muted))]"
                            style={{ paddingLeft: `${node.depth * 14 + 6}px` }}
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))]" />
                            ) : (
                              <ChevronDown className="h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))]" />
                            )}
                            {isCollapsed ? (
                              <Folder className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" />
                            ) : (
                              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary)/0.8)]" />
                            )}
                            <span className="min-w-0 flex-1 truncate">{node.item.group_name}</span>
                            <span className="shrink-0 tabular-nums text-[10px] text-[hsl(var(--muted-foreground))]">
                              {total}
                            </span>
                          </button>
                          {!isCollapsed ? (
                            <div>
                              {node.children.map((child) => renderGroupBranch(child))}
                              {directHosts.map((g) => renderHostLeaf(g, node.depth + 1))}
                            </div>
                          ) : null}
                        </div>
                      );
                    };

                    return (
                      <div className="space-y-0.5">
                        {groupTree.map((root) => renderGroupBranch(root))}
                        {orphanGrants.map((g) => renderHostLeaf(g, 0))}
                      </div>
                    );
                  })()
                )}
              </div>
            </aside>

            {/* 可拖拽分隔条（按住左右拖动调节宽度，双击中间把手恢复默认宽度） */}
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={handleSidebarResizeStart}
              onDoubleClick={resetSidebarWidth}
              className={cn(
                'group relative z-40 flex w-1.5 shrink-0 cursor-col-resize items-center justify-center border-x border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] transition-colors hover:bg-[hsl(var(--primary)/0.2)]',
                isResizingSidebar && 'bg-[hsl(var(--primary)/0.3)]',
              )}
            >
              <div className="flex h-8 w-3.5 items-center justify-center rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--muted-foreground))] shadow-xs group-hover:border-[hsl(var(--primary)/0.5)] group-hover:text-[hsl(var(--primary))]">
                <GripVertical className="h-3 w-3" />
              </div>
              {!isResizingSidebar ? (
                <div className="pointer-events-none absolute left-full top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap rounded-[var(--radius)] bg-[hsl(var(--foreground))] px-2 py-1 text-[11px] text-[hsl(var(--background))] opacity-0 shadow-md transition-opacity duration-150 group-hover:opacity-100">
                  拖动调节宽度 · 双击恢复默认
                </div>
              ) : null}
            </div>
          </>
        ) : null}

        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[hsl(var(--muted)/0.3)]">
          {/* 多窗口运维台统一只铺一层水印，限定在右侧会话区，彻底避免多窗口叠黑 */}
          {tabs.length > 0 ? (
            <SecurityWatermark
              text={buildWatermarkText(publicSettings.watermark_config, {
                username: user?.username ?? 'user',
                clientIp: publicSettings.client_ip || undefined,
                siteName,
              })}
              enabled={publicSettings.watermark_config.enabled}
            />
          ) : null}

          {/* 底部居中悬浮批量指令胶囊：零挤压、零终端重排抖动，内嵌命令集多选下拉、存为命令、↑/↓ 历史与 Esc 收起 */}
          {batchOpen ? (
            <div className="absolute bottom-5 left-1/2 z-30 flex w-[min(680px,94%)] -translate-x-1/2 items-center gap-2 rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--background)/0.96)] px-3 py-2 shadow-xl backdrop-blur-md">
              <BatchSnippetPicker
                connectedSshCount={connectedSshCount}
                onFillCommand={(cmd, ids) => {
                  setBatchCommand(cmd);
                  pendingSnippetIdsRef.current = ids;
                }}
                onBroadcastCommand={(cmd) => {
                  broadcastRawCommand(cmd);
                }}
              />
              <Input
                id="access-batch-command"
                autoFocus
                value={batchCommand}
                onChange={(e) => {
                  setBatchCommand(e.target.value);
                  setBatchHistoryIdx(-1);
                  pendingSnippetIdsRef.current = [];
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleBatchSend();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setBatchOpen(false);
                  } else if (e.key === 'ArrowUp' && batchHistory.length > 0) {
                    e.preventDefault();
                    const nextIdx = Math.min(batchHistoryIdx + 1, batchHistory.length - 1);
                    setBatchHistoryIdx(nextIdx);
                    setBatchCommand(batchHistory[nextIdx] ?? '');
                  } else if (e.key === 'ArrowDown' && batchHistoryIdx >= 0) {
                    e.preventDefault();
                    const nextIdx = batchHistoryIdx - 1;
                    setBatchHistoryIdx(nextIdx);
                    setBatchCommand(nextIdx >= 0 ? (batchHistory[nextIdx] ?? '') : '');
                  }
                }}
                placeholder={`广播命令至 ${connectedSshCount} 台已连接 SSH（Enter 发送 · ↑↓ 历史 · Esc 收起）`}
                className="h-7 flex-1 border-0 bg-transparent px-1 font-mono text-xs shadow-none focus-visible:ring-0"
              />
              {batchCommand.trim() ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 rounded-full"
                  data-tooltip="将当前命令存入「我的命令集」"
                  onClick={() => setSaveSnippetOpen(true)}
                >
                  <BookmarkPlus className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
                </Button>
              ) : null}
              <Button
                size="sm"
                className="h-7 rounded-full px-3 text-xs"
                onClick={handleBatchSend}
                disabled={connectedSshCount === 0}
              >
                <Send className="h-3 w-3" />
                发送 ({connectedSshCount})
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 rounded-full"
                data-tooltip="收起 (Esc)"
                onClick={() => setBatchOpen(false)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : null}

          {tabs.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <TerminalIcon className="h-8 w-8 text-[hsl(var(--muted-foreground)/0.5)]" />
              <p className="text-sm font-medium">点击左侧任意已授权主机即可建立会话</p>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                支持同时打开多台 Linux SSH 与 Windows RDP 会话、分屏同屏查看及 SSH 批量广播执行
              </p>
            </div>
          ) : (
            <div
              className={cn(
                'min-h-0 flex-1',
                layoutMode === 'grid'
                  ? tabs.length === 1
                    ? 'grid grid-cols-1 gap-2.5 overflow-y-auto p-2.5'
                    : 'grid grid-cols-2 auto-rows-[minmax(380px,46vh)] gap-2.5 overflow-y-auto p-2.5'
                  : 'relative h-full w-full overflow-hidden',
              )}
            >
              {tabs.map((t) => {
                const isVisible = layoutMode === 'grid' || t.tabId === activeTabId;
                return (
                  <div
                    key={t.tabId}
                    className={cn(
                      layoutMode === 'grid'
                        ? 'min-h-[380px] overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))]'
                        : 'absolute inset-0',
                      !isVisible && 'hidden',
                    )}
                  >
                    {t.protocol !== 'SSH' ? (
                      <RdpSessionPane
                        ref={(h) => {
                          if (h) rdpHandlesRef.current.set(t.tabId, h);
                          else rdpHandlesRef.current.delete(t.tabId);
                        }}
                        assetId={t.assetId}
                        assetName={t.assetName}
                        displayTitle={t.customTitle}
                        protocol={t.protocol}
                        account={t.account}
                        capabilities={t.capabilities}
                        active={isVisible}
                        compact={layoutMode === 'grid'}
                        headless={layoutMode === 'single'}
                        showWatermark={false}
                        onStatusChange={(ok) => updateTabStatus(t.tabId, ok)}
                        onClose={() => closeTab(t.tabId)}
                      />
                    ) : (
                      <SshTerminalPane
                        ref={(h) => {
                          if (h) sshHandlesRef.current.set(t.tabId, h);
                          else sshHandlesRef.current.delete(t.tabId);
                        }}
                        assetId={t.assetId}
                        assetName={t.assetName}
                        displayTitle={t.customTitle}
                        account={t.account}
                        capabilities={t.capabilities}
                        active={isVisible}
                        compact={layoutMode === 'grid'}
                        headless={layoutMode === 'single'}
                        showWatermark={false}
                        onStatusChange={(ok) => updateTabStatus(t.tabId, ok)}
                        onRegisterSender={(sender) => {
                          if (sender) {
                            sshSendersRef.current.set(t.tabId, sender);
                          } else {
                            sshSendersRef.current.delete(t.tabId);
                          }
                        }}
                        onClose={() => closeTab(t.tabId)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </main>

        {/* 右侧 40px 纤细会话工具轨：把顶栏空间彻底让给标签页，悬停零延迟即时弹出左侧气泡提示 */}
        {layoutMode === 'single' && activeTab ? (
          <aside className="relative z-30 flex w-10 shrink-0 flex-col items-center gap-1 border-l border-[hsl(var(--border))] bg-[hsl(var(--background))] py-2">
            {activeTab.protocol === 'SSH' ? (
              <>
                <RailToolButton
                  label="搜索终端内容"
                  onClick={() => sshHandlesRef.current.get(activeTab.tabId)?.toggleSearch()}
                >
                  <Search className="h-4 w-4" />
                </RailToolButton>
                <RailToolButton
                  label="SFTP 文件管理"
                  onClick={() => sshHandlesRef.current.get(activeTab.tabId)?.toggleSftp()}
                >
                  <FolderOpen className="h-4 w-4" />
                </RailToolButton>
                <RailToolButton
                  label="快捷命令"
                  onClick={() => sshHandlesRef.current.get(activeTab.tabId)?.toggleSnippets()}
                >
                  <Zap className="h-4 w-4" />
                </RailToolButton>
                <RailToolButton
                  label="共享实时资源监控"
                  onClick={() => sshHandlesRef.current.get(activeTab.tabId)?.toggleMonitor()}
                >
                  <Activity className="h-4 w-4" />
                </RailToolButton>
                <RailToolButton
                  label="切换终端主题"
                  onClick={() => sshHandlesRef.current.get(activeTab.tabId)?.openThemePicker()}
                >
                  <Palette className="h-4 w-4" />
                </RailToolButton>
                <div className="my-1 h-px w-5 bg-[hsl(var(--border))]" />
                <RailToolButton
                  label="清屏"
                  onClick={() => sshHandlesRef.current.get(activeTab.tabId)?.clear()}
                >
                  <Eraser className="h-4 w-4" />
                </RailToolButton>
                <RailToolButton
                  label="重新连接"
                  onClick={() => sshHandlesRef.current.get(activeTab.tabId)?.reconnect()}
                >
                  <RefreshCw className="h-4 w-4" />
                </RailToolButton>
                <RailToolButton
                  label="全屏"
                  onClick={() => sshHandlesRef.current.get(activeTab.tabId)?.toggleFullscreen()}
                >
                  <Maximize2 className="h-4 w-4" />
                </RailToolButton>
              </>
            ) : (
              <>
                {activeTab.protocol !== 'TELNET' ? (
                  <DropdownMenu.Root>
                    <div className="group relative flex items-center justify-center">
                      <DropdownMenu.Trigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          aria-label="发送 Windows 组合键"
                        >
                          <KeyboardIcon className="h-4 w-4" />
                        </Button>
                      </DropdownMenu.Trigger>
                      <div className="pointer-events-none absolute right-full top-1/2 z-50 mr-2 -translate-y-1/2 whitespace-nowrap rounded-[var(--radius)] bg-[hsl(var(--foreground))] px-2.5 py-1 text-[11px] font-medium text-[hsl(var(--background))] opacity-0 shadow-md transition-opacity duration-75 group-hover:opacity-100">
                        发送组合键
                      </div>
                    </div>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content
                        side="left"
                        align="start"
                        sideOffset={6}
                        className="z-50 w-52 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 shadow-md"
                      >
                        {RDP_KEY_COMBOS.map((combo) => (
                          <DropdownMenu.Item
                            key={combo.id}
                            onSelect={() =>
                              rdpHandlesRef.current
                                .get(activeTab.tabId)
                                ?.sendCombo(combo.keysyms)
                            }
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
                {activeTab.protocol === 'RDP' ? (
                  <RailToolButton
                    label="文件传输"
                    onClick={() => rdpHandlesRef.current.get(activeTab.tabId)?.toggleFiles()}
                  >
                    <FolderOpen className="h-4 w-4" />
                  </RailToolButton>
                ) : null}
                {activeTab.protocol !== 'TELNET' ? (
                  <RailToolButton
                    label="剪贴板"
                    onClick={() => rdpHandlesRef.current.get(activeTab.tabId)?.toggleClipboard()}
                  >
                    <Clipboard className="h-4 w-4" />
                  </RailToolButton>
                ) : null}
                <RailToolButton
                  label="重新连接"
                  onClick={() => rdpHandlesRef.current.get(activeTab.tabId)?.reconnect()}
                >
                  <RefreshCw className="h-4 w-4" />
                </RailToolButton>
                <RailToolButton
                  label="全屏"
                  onClick={() => rdpHandlesRef.current.get(activeTab.tabId)?.toggleFullscreen()}
                >
                  <Maximize2 className="h-4 w-4" />
                </RailToolButton>
              </>
            )}
          </aside>
        ) : null}
      </div>

      {/* 从下拉菜单触发的重命名小弹窗：无论标签是否溢出，始终居中清晰可编辑 */}
      <AppDialog
        open={Boolean(renameModalTab)}
        onOpenChange={(open) => {
          if (!open) setRenameModalTab(null);
        }}
        title="重命名会话标签"
        description={
          renameModalTab
            ? `主机：${renameModalTab.assetName} (${renameModalTab.address} · ${renameModalTab.account})，仅当前页面生效`
            : undefined
        }
        size="SM"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (renameModalTab) commitRenameTab(renameModalTab.tabId, renameModalDraft);
          }}
          className="space-y-4"
        >
          <FormFieldRow id="rename-tab-input" label="自定义标签名称（留空则恢复默认主机名）">
            <Input
              id="rename-tab-input"
              autoFocus
              value={renameModalDraft}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setRenameModalDraft(e.target.value)}
              placeholder={renameModalTab?.assetName ?? ''}
            />
          </FormFieldRow>
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                if (renameModalTab) commitRenameTab(renameModalTab.tabId, '');
              }}
            >
              恢复默认名称
            </Button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={() => setRenameModalTab(null)}>
                取消
              </Button>
              <Button type="submit">确定</Button>
            </div>
          </div>
        </form>
      </AppDialog>

      {/* 左侧主机右键菜单：统一支持「切换/连接」「新开独立会话」及多账号切换 */}
      {hostContextMenu ? (
        <div
          style={{ left: `${hostContextMenu.x}px`, top: `${hostContextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 text-xs shadow-lg"
        >
          <div className="truncate px-2 py-1 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
            {hostContextMenu.grant.asset_name}
          </div>
          <button
            type="button"
            onClick={() => {
              openAssetTab(hostContextMenu.grant, undefined, false);
              setHostContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left hover:bg-[hsl(var(--muted))]"
          >
            <TerminalIcon className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
            打开 / 切换到会话
          </button>
          <button
            type="button"
            onClick={() => {
              openAssetTab(hostContextMenu.grant, undefined, true);
              setHostContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left hover:bg-[hsl(var(--muted))]"
          >
            <Plus className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
            新开独立会话
          </button>
          <button
            type="button"
            onClick={() => {
              openSessionWindow(
                buildAccessConsoleUrl(hostContextMenu.grant.asset_id, undefined, { pure: true }),
              );
              setHostContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left hover:bg-[hsl(var(--muted))]"
          >
            <ExternalLink className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
            在纯净新标签打开
          </button>
          {hostContextMenu.grant.allowed_accounts.length > 1 ? (
            <>
              <div className="my-1 h-px bg-[hsl(var(--border))]" />
              <div className="px-2 py-1 text-[10px] text-[hsl(var(--muted-foreground))]">
                指定登录账号新开
              </div>
              {hostContextMenu.grant.allowed_accounts.map((acc) => (
                <button
                  key={acc}
                  type="button"
                  onClick={() => {
                    openAssetTab(hostContextMenu.grant, acc, true);
                    setHostContextMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded-[var(--radius)] px-2 py-1.5 text-left font-mono hover:bg-[hsl(var(--muted))]"
                >
                  <span className="truncate">{acc}</span>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : null}

      {/* Windows RDP 同账号重复新开防误踢提示 */}
      <AppDialog
        open={Boolean(rdpDupConfirm)}
        onOpenChange={(open) => {
          if (!open) setRdpDupConfirm(null);
        }}
        title="重复打开 Windows 会话"
        description={
          rdpDupConfirm
            ? `主机 ${rdpDupConfirm.grant.asset_name} 的账号 ${rdpDupConfirm.account} 当前已有活跃窗口。除非目标机开启了 RDS 多会话，否则重复登录会将原窗口挤下线。`
            : undefined
        }
        size="SM"
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={() => {
              if (rdpDupConfirm) setActiveTabId(rdpDupConfirm.existingTabId);
              setRdpDupConfirm(null);
            }}
          >
            切换到已有窗口
          </Button>
          <Button
            onClick={() => {
              if (rdpDupConfirm) {
                openAssetTab(rdpDupConfirm.grant, rdpDupConfirm.account, true, true);
              }
              setRdpDupConfirm(null);
            }}
          >
            仍要新开窗口
          </Button>
        </div>
      </AppDialog>
      <SnippetFormDialog
        open={saveSnippetOpen}
        onOpenChange={setSaveSnippetOpen}
        initialCommand={batchCommand}
      />

      {/* 超长主机名/标签名即时悬浮层（无浏览器原生 title 延迟，不被滚动容器裁切） */}
      {hoverPopover ? (
        <div
          className={cn(
            'pointer-events-none fixed z-[80] max-w-sm rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--popover))] px-3 py-2 text-[hsl(var(--popover-foreground))] shadow-lg',
            hoverPopover.placement === 'right' && '-translate-y-1/2',
          )}
          style={{ left: hoverPopover.x, top: hoverPopover.y }}
        >
          <div className="break-all text-xs font-medium leading-snug">{hoverPopover.title}</div>
          {hoverPopover.subtitle ? (
            <div className="mt-0.5 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
              {hoverPopover.subtitle}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

