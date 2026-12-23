import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ChevronDown,
  ChevronRight,
  LayoutGrid,
  LogOut,
  Moon,
  PanelLeft,
  Search,
  Sun,
  UserRound,
} from 'lucide-react';
import * as React from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';

import {
  ADMIN_SIDEBAR_STORAGE_KEY,
  SIDEBAR_NAV_GROUPS,
  type NavItem,
} from '@/app/nav-config';
import { AppearancePopover } from '@/app/AppearancePopover';
import { useThemeStore } from '@/app/theme.store';
import { useAuthStore } from '@/features/auth/auth.store';
import { AboutSystemPanel } from '@/features/settings/components/AboutSystemPanel';
import { AppDialog } from '@/shared/components/AppDialog';
import { BrandMark } from '@/shared/components/BrandMark';
import { Button } from '@/shared/components/Button';
import { APP_BRAND_CN, APP_NAME, APP_TAGLINE } from '@/shared/constants/defaults';
import { hasAnyPermission, PERMISSIONS } from '@/shared/constants/permissions';
import {
  DEFAULT_PUBLIC_SETTINGS,
  formatOfficialCopyrightText,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import { useVersionCheck } from '@/shared/hooks/useVersionCheck';
import { cn } from '@/shared/utils/cn';
import { buildAccessConsoleUrl, openSessionWindow } from '@/shared/utils/sessionWindow';

export function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const mode = useThemeStore((s) => s.mode);
  const setMode = useThemeStore((s) => s.setMode);
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const { data: versionInfo } = useVersionCheck(Boolean(user));
  const hasNewVersion = Boolean(versionInfo?.has_update && versionInfo.latest_version);
  const [aboutOpen, setAboutOpen] = React.useState(false);
  const canOpenSettingsAbout = hasAnyPermission(user?.role_code, user?.permissions, [
    PERMISSIONS.SETTING_SYSTEM_READ,
    PERMISSIONS.SETTING_SYSTEM_UPDATE,
  ]);
  const officialCopyright = formatOfficialCopyrightText();

  const handleOpenAbout = () => {
    if (canOpenSettingsAbout) {
      navigate('/settings?tab=about');
    } else {
      setAboutOpen(true);
    }
  };

  React.useEffect(() => {
    document.title = `${publicSettings.site_name || APP_NAME} · 步哨`;
  }, [publicSettings.site_name]);

  const [collapsed, setCollapsed] = React.useState<boolean>(
    () => window.localStorage.getItem(ADMIN_SIDEBAR_STORAGE_KEY) === '1',
  );
  const [openMenus, setOpenMenus] = React.useState<Record<string, boolean>>({
    iam: false,
    policies: false,
    audit: false,
    settings: false,
  });
  const [cmdOpen, setCmdOpen] = React.useState(false);
  const [cmdQuery, setCmdQuery] = React.useState('');

  // 根据当前用户权限动态过滤一二级菜单分组
  const visibleGroups = React.useMemo(
    () =>
      SIDEBAR_NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items
          .filter((item) => hasAnyPermission(user?.role_code, user?.permissions, item.anyPerms))
          .map((item) =>
            item.children
              ? {
                  ...item,
                  children: item.children.filter((sub) =>
                    sub.anyPerms
                      ? hasAnyPermission(user?.role_code, user?.permissions, sub.anyPerms)
                      : true,
                  ),
                }
              : item,
          )
          .filter((item) => !item.children || item.children.length > 0),
      })).filter((g) => g.items.length > 0),
    [user?.role_code, user?.permissions],
  );

  // 路由切换时自动展开当前命中的二级菜单父项
  React.useEffect(() => {
    for (const g of SIDEBAR_NAV_GROUPS) {
      for (const item of g.items) {
        if (item.children && location.pathname.startsWith(item.to)) {
          setOpenMenus((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: true }));
        }
      }
    }
  }, [location.pathname]);

  // 全局 ⌘K / Ctrl+K 快捷命令面板
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem(ADMIN_SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      return next;
    });
  };

  const toggleMenu = (id: string) => {
    setOpenMenus((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // 计算当前唯一命中的菜单项（按路由前缀最长匹配，避免 /vault 与 /vault/rotation 同时高亮及面包屑错位）
  const activeNavMatch = React.useMemo(() => {
    let best: { groupLabel: string; item: NavItem } | null = null;
    for (const group of visibleGroups) {
      for (const item of group.items) {
        const matched =
          location.pathname === item.to || location.pathname.startsWith(`${item.to}/`);
        if (matched && (!best || item.to.length > best.item.to.length)) {
          best = { groupLabel: group.label, item };
        }
      }
    }
    return best;
  }, [visibleGroups, location.pathname]);

  // 计算顶部动态面包屑（分组 / 一级菜单 / 二级子页面）
  const activeTabParam = new URLSearchParams(location.search).get('tab');
  const breadcrumbs = React.useMemo(() => {
    if (location.pathname === '/profile') {
      const tabLabelMap: Record<string, string> = {
        account: '基本资料',
        password: '登录密码',
        mfa: 'OTP 动态口令',
        passkeys: 'Passkey 密钥',
        sessions: '登录会话与设备',
        ssh_keys: 'SSH 公钥与直连',
      };
      return ['个人中心', tabLabelMap[activeTabParam ?? 'account'] ?? '基本资料'];
    }
    if (!activeNavMatch) return [APP_NAME];
    const { groupLabel, item } = activeNavMatch;
    const crumbs = [groupLabel, item.title];
    if (item.children && item.children.length > 0) {
      const sub = item.children.find((c) => c.tab === activeTabParam) ?? item.children[0];
      if (sub) crumbs.push(sub.title);
    }
    return crumbs;
  }, [activeNavMatch, activeTabParam, location.pathname]);

  // 供 ⌘K 命令面板检索的扁平菜单项
  const commandEntries = React.useMemo(() => {
    const entries: Array<{ label: string; group: string; to: string; external?: boolean }> = [
      {
        label: '打开 Web 运维台（多窗口 SSH / RDP / VNC / Telnet）',
        group: '快捷操作',
        to: buildAccessConsoleUrl(),
        external: true,
      },
      {
        label: '个人中心 / 多因素认证 (MFA) 与密码安全',
        group: '账号安全',
        to: '/profile',
      },
    ];
    for (const g of visibleGroups) {
      for (const item of g.items) {
        if (item.children && item.children.length > 0) {
          for (const sub of item.children) {
            entries.push({
              label: `${item.title} / ${sub.title}`,
              group: g.label,
              to: sub.to,
            });
          }
        } else {
          entries.push({ label: item.title, group: g.label, to: item.to });
        }
      }
    }
    const q = cmdQuery.trim().toLowerCase();
    return q
      ? entries.filter(
          (e) => e.label.toLowerCase().includes(q) || e.group.toLowerCase().includes(q),
        )
      : entries;
  }, [visibleGroups, cmdQuery]);

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const isItemActive = (item: NavItem) => activeNavMatch?.item.id === item.id;

  const userInitial = (user?.display_name || user?.username || 'U').slice(0, 1).toUpperCase();

  return (
    <div className="flex h-full bg-[hsl(var(--background))]">
      {/* HopFort 商业级深蓝/浅灰双态侧边栏 */}
      <aside
        className={cn(
          'flex shrink-0 flex-col border-r border-[var(--rail-border)] bg-[var(--rail-bg)] text-[var(--rail-fg)] transition-[width] duration-200',
          collapsed ? 'w-16' : 'w-[248px]',
        )}
      >
        {/* 品牌头部：76px 舒展高度 + C 方案双语并排（HopFort | 步哨 / 运维安全堡垒机） */}
        <div
          className={cn(
            'flex h-[76px] shrink-0 items-center text-[var(--rail-brand)]',
            collapsed ? 'justify-center px-2' : 'gap-3 px-5',
          )}
        >
          <BrandMark className="size-10 shrink-0 [color-scheme:var(--rail-scheme)]" />
          {!collapsed ? (
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="truncate text-[19.5px] font-bold leading-none tracking-tight text-[var(--rail-brand)]">
                  {APP_NAME}
                </span>
                <span
                  aria-hidden="true"
                  className="h-3.5 w-px shrink-0 bg-current opacity-25"
                />
                <span className="shrink-0 text-[15.5px] font-medium leading-none tracking-[0.5px] text-[var(--rail-brand)] opacity-90">
                  {APP_BRAND_CN}
                </span>
              </div>
              <div className="mt-1.5 truncate text-[12px] leading-none tracking-[1.4px] text-[var(--rail-dim)]">
                {APP_TAGLINE}
              </div>
            </div>
          ) : null}
        </div>

        {/* 分组一二级菜单 */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-3.5 pb-5 pt-1">
          {visibleGroups.map((group) => (
            <div key={group.id} className="space-y-0.5">
              {!collapsed ? (
                <div className="px-3.5 pb-2 pt-1 text-[12px] font-medium tracking-wider text-[var(--rail-dim)]">
                  {group.label}
                </div>
              ) : (
                <div className="mx-auto my-2 h-px w-6 bg-[var(--rail-border)]" />
              )}

              {group.items.map((item) => {
                const Icon = item.icon;
                const active = isItemActive(item);
                const hasChildren = Boolean(item.children && item.children.length > 0);
                const expanded = Boolean(openMenus[item.id]);

                // 收起为图标模式时：有子菜单用右侧弹出菜单，无子菜单直接跳转
                if (collapsed) {
                  if (hasChildren && item.children) {
                    return (
                      <DropdownMenu.Root key={item.id}>
                        <DropdownMenu.Trigger asChild>
                          <button
                            type="button"
                            data-tooltip={item.title}
                            className={cn(
                              'mx-auto flex h-10 w-10 items-center justify-center rounded-[var(--radius)] transition-colors',
                              active
                                ? 'bg-[var(--rail-active-bg)] text-[var(--rail-active-fg)]'
                                : 'text-[var(--rail-fg)] hover:bg-[var(--rail-hover)]',
                            )}
                          >
                            <Icon className="h-[18px] w-[18px]" />
                          </button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.Content
                            side="right"
                            align="start"
                            sideOffset={8}
                            className="z-50 w-44 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 shadow-md"
                          >
                            <div className="px-2 py-1 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                              {item.title}
                            </div>
                            {item.children.map((sub) => (
                              <DropdownMenu.Item
                                key={sub.to}
                                onSelect={() => navigate(sub.to)}
                                className={cn(
                                  'cursor-pointer rounded-[var(--radius)] px-2 py-1.5 text-xs outline-none',
                                  active && (activeTabParam === sub.tab || (!activeTabParam && sub === item.children?.[0]))
                                    ? 'bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
                                    : 'hover:bg-[hsl(var(--muted))]',
                                )}
                              >
                                {sub.title}
                              </DropdownMenu.Item>
                            ))}
                          </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Root>
                    );
                  }
                  return (
                    <Link
                      key={item.id}
                      to={item.to}
                      data-tooltip={item.title}
                      className={cn(
                        'mx-auto flex h-10 w-10 items-center justify-center rounded-[var(--radius)] transition-colors',
                        active
                          ? 'bg-[var(--rail-active-bg)] text-[var(--rail-active-fg)]'
                          : 'text-[var(--rail-fg)] hover:bg-[var(--rail-hover)]',
                      )}
                    >
                      <Icon className="h-[18px] w-[18px]" />
                    </Link>
                  );
                }

                // 展开态：42px 舒展行高 + 实心蓝激活胶囊
                if (hasChildren && item.children) {
                  return (
                    <div key={item.id} className="space-y-0.5">
                      <button
                        type="button"
                        onClick={() => toggleMenu(item.id)}
                        className={cn(
                          'flex h-[42px] w-full items-center justify-between rounded-[var(--radius)] px-3.5 text-[14px] font-medium transition-colors',
                          active
                            ? 'text-[var(--rail-brand)]'
                            : 'text-[var(--rail-fg)] hover:bg-[var(--rail-hover)]',
                        )}
                      >
                        <span className="flex items-center gap-3.5">
                          <Icon className="h-[18px] w-[18px] shrink-0 opacity-85" />
                          <span>{item.title}</span>
                        </span>
                        <ChevronRight
                          className={cn(
                            'h-4 w-4 text-[var(--rail-dim)] transition-transform duration-150',
                            expanded && 'rotate-90',
                          )}
                        />
                      </button>

                      {expanded ? (
                        <div className="ml-5 space-y-0.5 border-l border-[var(--rail-border)] pl-3 pt-0.5">
                          {item.children.map((sub, idx) => {
                            const subActive =
                              active &&
                              (activeTabParam === sub.tab || (!activeTabParam && idx === 0));
                            return (
                              <Link
                                key={sub.to}
                                to={sub.to}
                                className={cn(
                                  'flex h-9 items-center rounded-[var(--radius)] px-3 text-[13.5px] transition-colors',
                                  subActive
                                    ? 'hf-rail-item-active bg-[var(--rail-active-bg)] font-medium text-[var(--rail-active-fg)]'
                                    : 'text-[var(--rail-fg)] opacity-85 hover:bg-[var(--rail-hover)] hover:opacity-100',
                                )}
                              >
                                {sub.title}
                              </Link>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                }

                return (
                  <Link
                    key={item.id}
                    to={item.to}
                    className={cn(
                      'flex h-[42px] items-center gap-3.5 rounded-[var(--radius)] px-3.5 text-[14px] font-medium transition-colors',
                      active
                        ? 'hf-rail-item-active bg-[var(--rail-active-bg)] text-[var(--rail-active-fg)] shadow-xs'
                        : 'text-[var(--rail-fg)] hover:bg-[var(--rail-hover)]',
                    )}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0 opacity-90" />
                    <span>{item.title}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* 侧边栏底部极简版权与版本入口（点击打开关于页，发现新版本时显示轻提醒） */}
        <div className="shrink-0 border-t border-[var(--rail-border)] px-3 py-2.5">
          <button
            type="button"
            onClick={handleOpenAbout}
            data-tooltip={
              hasNewVersion && versionInfo?.latest_version
                ? `发现新版本 v${versionInfo.latest_version}（当前 v${publicSettings.app_version}，点击查看更新）`
                : `${officialCopyright} · v${publicSettings.app_version}（点击查看关于）`
            }
            className={cn(
              'flex w-full items-center rounded-[var(--radius)] text-[11px] text-[var(--rail-dim)] transition-colors hover:bg-[var(--rail-hover)] hover:text-[var(--rail-fg)]',
              collapsed ? 'justify-center px-1 py-1.5 font-mono' : 'justify-between gap-2 px-2 py-1.5',
            )}
          >
            {collapsed ? (
              <span className="relative inline-flex items-center">
                <span>v{publicSettings.app_version}</span>
                {hasNewVersion ? (
                  <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-[hsl(var(--primary))]" />
                ) : null}
              </span>
            ) : (
              <>
                <span className="truncate">{officialCopyright}</span>
                <span className="inline-flex shrink-0 items-center gap-1.5 font-mono opacity-90">
                  <span>v{publicSettings.app_version}</span>
                  {hasNewVersion ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--primary)/0.16)] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[hsl(var(--primary))]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[hsl(var(--primary))]" />
                      新版本
                    </span>
                  ) : null}
                </span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* 右侧主容器：64px 舒展顶栏 + 与顶栏严格左右齐平的内容画布 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="hf-topbar flex h-16 shrink-0 items-center justify-between gap-4 border-b border-[hsl(var(--border))] bg-[hsl(var(--background))] px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleCollapsed}
              data-tooltip={collapsed ? '展开侧边栏' : '收起侧边栏'}
            >
              <PanelLeft className="h-[18px] w-[18px]" />
            </Button>
            <div className="h-4 w-px bg-[hsl(var(--border))]" />
            <nav aria-label="面包屑" className="flex min-w-0 items-center gap-2 text-[13.5px]">
              {breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={`${crumb}-${idx}`}>
                  {idx > 0 ? (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground)/0.55)]" />
                  ) : null}
                  <span
                    className={cn(
                      'truncate',
                      idx === breadcrumbs.length - 1
                        ? 'font-medium text-[hsl(var(--foreground))]'
                        : 'text-[hsl(var(--muted-foreground))]',
                    )}
                  >
                    {crumb}
                  </span>
                </React.Fragment>
              ))}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {user?.password_expires_in_days !== null &&
            user?.password_expires_in_days !== undefined ? (
              <button
                type="button"
                onClick={() => navigate('/profile?tab=password')}
                className="hidden items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-1 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-400 xl:inline-flex"
                data-tooltip="点击前往个人中心更新密码"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                {user.password_expires_in_days === 0
                  ? '密码即将过期，请立即修改'
                  : `密码将在 ${user.password_expires_in_days} 天后过期`}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setCmdQuery('');
                setCmdOpen(true);
              }}
              className="hidden h-9 w-56 items-center justify-between rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.55)] px-3 text-[13px] text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] sm:flex"
            >
              <span className="flex items-center gap-2">
                <Search className="h-4 w-4" />
                快捷跳转...
              </span>
              <kbd className="rounded border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-1.5 py-0.5 font-mono text-[10px]">
                ⌘K
              </kbd>
            </button>

            <Button
              variant="ghost"
              size="sm"
              className="h-9 px-3 text-[13.5px] font-medium"
              onClick={() => openSessionWindow(buildAccessConsoleUrl())}
            >
              <LayoutGrid className="h-4 w-4" />
              Web 运维台
            </Button>

            <AppearancePopover />

            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              data-tooltip={mode === 'dark' ? '切换浅色主题' : '切换深色主题'}
              onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}
            >
              {mode === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </Button>

            <div className="h-4 w-px bg-[hsl(var(--border))]" />

            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="flex h-9 items-center gap-2 rounded-[var(--radius)] px-2 text-left transition-colors hover:bg-[hsl(var(--muted))]"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary)/0.14)] text-xs font-semibold text-[hsl(var(--primary))]">
                    {userInitial}
                  </div>
                  <span className="hidden max-w-[120px] truncate text-[13.5px] font-medium text-[hsl(var(--foreground))] sm:inline">
                    {user?.display_name ?? user?.username}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  side="bottom"
                  align="end"
                  sideOffset={6}
                  className="z-50 w-52 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-1 text-[hsl(var(--foreground))] shadow-lg"
                >
                  <div className="px-2.5 py-1.5">
                    <p className="truncate text-xs font-medium">
                      {user?.display_name ?? user?.username}
                    </p>
                    <p className="truncate font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                      @{user?.username} · {user?.role_code}
                    </p>
                  </div>
                  <DropdownMenu.Separator className="my-1 h-px bg-[hsl(var(--border))]" />
                  <DropdownMenu.Item
                    onSelect={() => navigate('/profile')}
                    className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs outline-none hover:bg-[hsl(var(--muted))]"
                  >
                    <UserRound className="h-3.5 w-3.5" />
                    个人中心
                  </DropdownMenu.Item>
                  <DropdownMenu.Separator className="my-1 h-px bg-[hsl(var(--border))]" />
                  <DropdownMenu.Item
                    onSelect={() => void handleLogout()}
                    className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2.5 py-1.5 text-xs text-[hsl(var(--destructive))] outline-none hover:bg-[hsl(var(--destructive)/0.1)]"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    退出登录
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </header>

        <main className="flex flex-1 flex-col overflow-auto bg-[hsl(var(--background))] px-6 pb-5 pt-4">
          <Outlet />
        </main>
      </div>

      {/* ⌘K 全局命令快捷跳转面板 */}
      <Dialog.Root open={cmdOpen} onOpenChange={setCmdOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
          <Dialog.Content className="fixed left-1/2 top-[18%] z-50 w-full max-w-lg -translate-x-1/2 overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] shadow-xl">
            <Dialog.Title className="sr-only">全局快捷跳转</Dialog.Title>
            <div className="flex items-center border-b border-[hsl(var(--border))] px-3">
              <Search className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="输入菜单名称或功能关键字快速跳转..."
                className="h-11 w-full bg-transparent px-2.5 text-sm outline-none"
              />
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5">
              {commandEntries.length === 0 ? (
                <p className="py-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
                  未找到匹配的菜单项
                </p>
              ) : (
                commandEntries.map((entry) => (
                  <button
                    key={entry.to}
                    type="button"
                    onClick={() => {
                      setCmdOpen(false);
                      if (entry.external) {
                        openSessionWindow(entry.to);
                      } else {
                        navigate(entry.to);
                      }
                    }}
                    className="flex w-full items-center justify-between rounded-[var(--radius)] px-3 py-2 text-left text-xs transition-colors hover:bg-[hsl(var(--muted))]"
                  >
                    <span className="font-medium">{entry.label}</span>
                    <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                      {entry.group}
                    </span>
                  </button>
                ))
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {/* 非管理员点击侧边栏版本信息时的轻量「关于」弹窗 */}
      <AppDialog
        open={aboutOpen}
        onOpenChange={setAboutOpen}
        size="MD"
        title={`关于 ${publicSettings.site_name || APP_NAME}`}
        description="系统版本、核心能力与开源许可声明"
        closeOnOutsideClick
      >
        <AboutSystemPanel compact />
      </AppDialog>
    </div>
  );
}
