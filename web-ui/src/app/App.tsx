import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import { AppLayout } from '@/app/AppLayout';
import { useAuthStore } from '@/features/auth/auth.store';
import { LoginPage } from '@/features/auth/pages/LoginPage';
import { GlobalTooltip } from '@/shared/components/GlobalTooltip';
import { MfaStepupDialog } from '@/shared/components/MfaStepupDialog';
import { ToastHost } from '@/shared/components/ToastHost';
import { hasAnyPermission, PERMISSIONS } from '@/shared/constants/permissions';

// 按路由级懒加载核心业务模块，显著降低首屏 JS 体积
const AccessConsolePage = React.lazy(() =>
  import('@/features/access/pages/AccessConsolePage').then((m) => ({
    default: m.AccessConsolePage,
  })),
);
const AssetsPage = React.lazy(() =>
  import('@/features/assets/pages/AssetsPage').then((m) => ({ default: m.AssetsPage })),
);
const AuditPage = React.lazy(() =>
  import('@/features/audit/pages/AuditPage').then((m) => ({ default: m.AuditPage })),
);
const DashboardPage = React.lazy(() =>
  import('@/features/dashboard/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const IamPage = React.lazy(() =>
  import('@/features/iam/pages/IamPage').then((m) => ({ default: m.IamPage })),
);
const CmdSnippetsPage = React.lazy(() =>
  import('@/features/ops/pages/CmdSnippetsPage').then((m) => ({ default: m.CmdSnippetsPage })),
);
const PoliciesPage = React.lazy(() =>
  import('@/features/policies/pages/PoliciesPage').then((m) => ({ default: m.PoliciesPage })),
);
const SystemMonitorPage = React.lazy(() =>
  import('@/features/monitor/pages/SystemMonitorPage').then((m) => ({
    default: m.SystemMonitorPage,
  })),
);
const OpsToolsPage = React.lazy(() =>
  import('@/features/tools/pages/OpsToolsPage').then((m) => ({ default: m.OpsToolsPage })),
);
const RdpPage = React.lazy(() =>
  import('@/features/rdp/pages/RdpPage').then((m) => ({ default: m.RdpPage })),
);
const SessionsPage = React.lazy(() =>
  import('@/features/sessions/pages/SessionsPage').then((m) => ({ default: m.SessionsPage })),
);
const WatchPage = React.lazy(() =>
  import('@/features/sessions/pages/WatchPage').then((m) => ({ default: m.WatchPage })),
);
const ReplayPage = React.lazy(() =>
  import('@/features/audit/pages/ReplayPage').then((m) => ({ default: m.ReplayPage })),
);
const SettingsPage = React.lazy(() =>
  import('@/features/settings/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const ProfilePage = React.lazy(() =>
  import('@/features/profile/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
);
const TerminalPage = React.lazy(() =>
  import('@/features/terminal/pages/TerminalPage').then((m) => ({ default: m.TerminalPage })),
);
const VaultPage = React.lazy(() =>
  import('@/features/vault/pages/VaultPage').then((m) => ({ default: m.VaultPage })),
);
const WorkbenchPage = React.lazy(() =>
  import('@/features/workbench/pages/WorkbenchPage').then((m) => ({ default: m.WorkbenchPage })),
);

function RouteLoadingFallback() {
  return (
    <div className="flex h-full min-h-[240px] items-center justify-center text-xs text-[hsl(var(--muted-foreground))]">
      页面加载中...
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
    },
  },
});

function RequireAuth({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const initialized = useAuthStore((s) => s.initialized);
  const bootstrap = useAuthStore((s) => s.bootstrap);

  React.useEffect(() => {
    if (!initialized) {
      void bootstrap();
    }
  }, [initialized, bootstrap]);

  if (!initialized) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-[hsl(var(--muted-foreground))]">
        初始化会话中...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function RequirePerm({
  anyPerms,
  children,
}: {
  anyPerms: string[];
  children: React.ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  if (!hasAnyPermission(user?.role_code, user?.permissions, anyPerms)) {
    return (
      <div className="py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
        当前角色无权访问该页面，请联系管理员在「用户与安全 → 角色与菜单权限」中分配权限。
      </div>
    );
  }
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastHost />
      <GlobalTooltip />
      <MfaStepupDialog />
      <BrowserRouter>
        <React.Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
          <Route path="/login" element={<LoginPage />} />
          {/* 会话类页面（多窗口运维台 / SSH / RDP / 实时监看）均在新窗口独立全屏承载，无管理侧边栏 */}
          <Route
            path="/access"
            element={
              <RequireAuth>
                <RequirePerm anyPerms={[PERMISSIONS.WORKBENCH_ACCESS]}>
                  <AccessConsolePage />
                </RequirePerm>
              </RequireAuth>
            }
          />
          <Route
            path="/terminal"
            element={
              <RequireAuth>
                <RequirePerm anyPerms={[PERMISSIONS.WORKBENCH_ACCESS]}>
                  <TerminalPage />
                </RequirePerm>
              </RequireAuth>
            }
          />
          <Route
            path="/rdp"
            element={
              <RequireAuth>
                <RequirePerm anyPerms={[PERMISSIONS.WORKBENCH_ACCESS]}>
                  <RdpPage />
                </RequirePerm>
              </RequireAuth>
            }
          />
          <Route
            path="/watch"
            element={
              <RequireAuth>
                <RequirePerm anyPerms={[PERMISSIONS.SESSION_LIVE_WATCH]}>
                  <WatchPage />
                </RequirePerm>
              </RequireAuth>
            }
          />
          <Route
            path="/replay"
            element={
              <RequireAuth>
                <RequirePerm anyPerms={[PERMISSIONS.AUDIT_RECORDING_REPLAY]}>
                  <ReplayPage />
                </RequirePerm>
              </RequireAuth>
            }
          />
          <Route
            path="/"
            element={
              <RequireAuth>
                <AppLayout />
              </RequireAuth>
            }
          >
            <Route index element={<Navigate to="/workbench" replace />} />
            <Route path="workbench" element={<WorkbenchPage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route
              path="dashboard"
              element={
                <RequirePerm anyPerms={[PERMISSIONS.DASHBOARD_READ]}>
                  <DashboardPage />
                </RequirePerm>
              }
            />
            <Route
              path="assets"
              element={
                <RequirePerm
                  anyPerms={[
                    PERMISSIONS.ASSET_HOST_READ,
                    PERMISSIONS.ASSET_HOST_CREATE,
                    PERMISSIONS.ASSET_HOST_UPDATE,
                    PERMISSIONS.ASSET_HOST_DELETE,
                    PERMISSIONS.ASSET_HOST_IMPORT,
                    PERMISSIONS.ASSET_GROUP_CREATE,
                    PERMISSIONS.ASSET_GROUP_UPDATE,
                    PERMISSIONS.ASSET_GROUP_DELETE,
                  ]}
                >
                  <AssetsPage />
                </RequirePerm>
              }
            />
            <Route
              path="vault"
              element={
                <RequirePerm
                  anyPerms={[
                    PERMISSIONS.VAULT_CRED_READ,
                    PERMISSIONS.VAULT_CRED_CREATE,
                    PERMISSIONS.VAULT_CRED_UPDATE,
                    PERMISSIONS.VAULT_CRED_DELETE,
                  ]}
                >
                  <VaultPage />
                </RequirePerm>
              }
            />
            <Route path="ops/snippets" element={<CmdSnippetsPage />} />
            <Route
              path="iam"
              element={
                <RequirePerm
                  anyPerms={[
                    PERMISSIONS.IAM_USER_READ,
                    PERMISSIONS.IAM_GROUP_READ,
                    PERMISSIONS.IAM_ROLE_READ,
                    PERMISSIONS.IAM_IP_RULE_READ,
                  ]}
                >
                  <IamPage />
                </RequirePerm>
              }
            />
            <Route
              path="policies"
              element={
                <RequirePerm
                  anyPerms={[
                    PERMISSIONS.POLICY_ACCESS_READ,
                    PERMISSIONS.POLICY_CMD_FILTER_READ,
                    PERMISSIONS.POLICY_INSPECT_READ,
                  ]}
                >
                  <PoliciesPage />
                </RequirePerm>
              }
            />
            <Route
              path="sessions"
              element={
                <RequirePerm
                  anyPerms={[
                    PERMISSIONS.SESSION_LIVE_READ,
                    PERMISSIONS.SESSION_LIVE_WATCH,
                    PERMISSIONS.SESSION_LIVE_KILL,
                  ]}
                >
                  <SessionsPage />
                </RequirePerm>
              }
            />
            <Route
              path="audit"
              element={
                <RequirePerm
                  anyPerms={[PERMISSIONS.AUDIT_LOG_READ, PERMISSIONS.AUDIT_RECORDING_REPLAY]}
                >
                  <AuditPage />
                </RequirePerm>
              }
            />
            <Route
              path="system-monitor"
              element={
                <RequirePerm anyPerms={[PERMISSIONS.SETTING_SYSTEM_READ]}>
                  <SystemMonitorPage />
                </RequirePerm>
              }
            />
            <Route
              path="tools"
              element={
                <RequirePerm
                  anyPerms={[PERMISSIONS.ASSET_HOST_READ, PERMISSIONS.SETTING_SYSTEM_READ]}
                >
                  <OpsToolsPage />
                </RequirePerm>
              }
            />
            <Route
              path="settings"
              element={
                <RequirePerm
                  anyPerms={[PERMISSIONS.SETTING_SYSTEM_READ, PERMISSIONS.SETTING_SYSTEM_UPDATE]}
                >
                  <SettingsPage />
                </RequirePerm>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/workbench" replace />} />
          </Routes>
        </React.Suspense>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
