import { useQuery } from '@tanstack/react-query';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  Play,
  Plus,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest, buildQueryString, type PageResponse } from '@/api/client';
import { AppDrawer } from '@/shared/components/AppDrawer';
import { AssetIcon } from '@/shared/components/AssetIcon';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { PageTabs, type PageTabItem } from '@/shared/components/PageTabs';
import {
  ACCOUNT_MODE_LABELS,
  HEALTH_STATUS_LABELS,
  SESSION_CLOSE_REASON_LABELS,
} from '@/shared/constants/labels';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasPerm } from '@/shared/hooks/usePermission';
import { cn } from '@/shared/utils/cn';
import { formatDateTime, formatDuration } from '@/shared/utils/format';
import {
  buildAccessConsoleUrl,
  buildReplayUrl,
  openSessionWindow,
} from '@/shared/utils/sessionWindow';

export interface DrawerAssetItem {
  id: string;
  group_id: string;
  asset_name: string;
  os_type: string;
  address: string;
  health_status: string;
  is_enabled: boolean;
  endpoints: Array<{ protocol: string; port: number }>;
  tags?: Record<string, string>;
}

interface AssetAccountItem {
  id: string;
  account_name: string;
  account_mode: string;
  credential_id: string | null;
}

interface AssetUserGrant {
  user_id: string;
  username: string;
  display_name: string;
  allowed_accounts: string[];
  policy_names: string[];
}

interface SessionLogItem {
  id: string;
  session_code: string;
  username: string;
  protocol: string;
  asset_name: string;
  account_name: string;
  started_at: string;
  ended_at: string | null;
  close_reason: string | null;
}

export interface AssetDetailDrawerProps {
  asset: DrawerAssetItem | null;
  groupName: string;
  credNameMap: Map<string, string>;
  onClose: () => void;
  onTestConnectivity: (assetId: string) => void;
  onManageAccounts: (asset: DrawerAssetItem) => void;
  onQuickAuthorize: (asset: DrawerAssetItem) => void;
}

type DrawerTab = 'overview' | 'accounts' | 'users' | 'sessions';

const OS_DISPLAY_LABELS: Record<string, string> = {
  LINUX: 'Linux',
  WINDOWS: 'Windows',
  NETWORK: '网络设备',
};

const RESERVED_TAG_KEYS = new Set(['icon', 'alias', 'remark']);

export function AssetDetailDrawer({
  asset,
  groupName,
  credNameMap,
  onClose,
  onTestConnectivity,
  onManageAccounts,
  onQuickAuthorize,
}: AssetDetailDrawerProps) {
  const [tab, setTab] = React.useState<DrawerTab>('overview');
  const [copiedAddress, setCopiedAddress] = React.useState(false);
  const canReadPolicies = useHasPerm(PERMISSIONS.POLICY_ACCESS_READ);
  const canReadAuditSessions = useHasPerm(PERMISSIONS.AUDIT_LOG_READ);

  React.useEffect(() => {
    if (asset) {
      setTab('overview');
      setCopiedAddress(false);
    }
  }, [asset]);

  const { data: accounts = [] } = useQuery({
    queryKey: ['assets', asset?.id, 'accounts'],
    enabled: Boolean(asset),
    queryFn: () => apiRequest<AssetAccountItem[]>(`/assets/${asset?.id}/accounts`),
  });

  const { data: userGrants = [], isLoading: loadingGrants } = useQuery({
    queryKey: ['policies', 'inspect', 'asset', asset?.id],
    enabled: Boolean(asset) && canReadPolicies,
    queryFn: () => apiRequest<AssetUserGrant[]>(`/policies/inspect/asset/${asset?.id}`),
  });

  const { data: assetSessionsRes } = useQuery({
    queryKey: ['audit', 'sessions', 'asset', asset?.asset_name],
    enabled: Boolean(asset) && canReadAuditSessions && tab === 'sessions',
    queryFn: () =>
      apiRequest<PageResponse<SessionLogItem>>(
        `/audit/sessions${buildQueryString({ asset_name: asset?.asset_name, page: 1, page_size: 20 })}`,
      ),
  });

  const assetSessions = assetSessionsRes?.items ?? [];

  if (!asset) return null;

  const primaryProto = asset.endpoints.some((e) => e.protocol === 'RDP')
    ? 'RDP'
    : asset.endpoints.some((e) => e.protocol === 'VNC')
      ? 'VNC'
      : asset.endpoints.some((e) => e.protocol === 'TELNET')
        ? 'TELNET'
        : 'SSH';

  const healthMeta = HEALTH_STATUS_LABELS[asset.health_status] ?? {
    label: asset.health_status,
    tone: 'neutral' as const,
  };

  const customTags = Object.entries(asset.tags ?? {}).filter(
    ([key, val]) => !RESERVED_TAG_KEYS.has(key) && Boolean(val?.trim()),
  );

  const tabItems: ReadonlyArray<PageTabItem<DrawerTab>> = [
    { key: 'overview', label: '概览' },
    { key: 'accounts', label: '登录账号', count: accounts.length },
    { key: 'users', label: '已授权用户', count: userGrants.length },
    { key: 'sessions', label: '近期会话' },
  ];

  const handleCopyAddress = () => {
    void navigator.clipboard.writeText(asset.address).then(() => {
      setCopiedAddress(true);
      window.setTimeout(() => setCopiedAddress(false), 1500);
    });
  };

  return (
    <AppDrawer
      open={Boolean(asset)}
      onOpenChange={(open) => !open && onClose()}
      widthClass="max-w-[580px]"
      title={asset.asset_name}
      titleIcon={
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[hsl(var(--muted)/0.65)]">
          <AssetIcon
            icon={asset.tags?.icon}
            protocol={primaryProto}
            osType={asset.os_type}
            className="h-4 w-4"
          />
        </div>
      }
      actions={
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            disabled={!asset.is_enabled}
            data-tooltip={!asset.is_enabled ? '资产已停用，启用后方可连接' : undefined}
            onClick={() => openSessionWindow(buildAccessConsoleUrl(asset.id))}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            连接
          </Button>
          <Button variant="outline" size="sm" onClick={() => onQuickAuthorize(asset)}>
            <Plus className="h-3.5 w-3.5" />
            授权用户
          </Button>
        </div>
      }
      tabs={<PageTabs items={tabItems} value={tab} onChange={setTab} className="-mx-6 px-6" />}
    >
      {tab === 'overview' ? (
        <dl className="divide-y divide-[hsl(var(--border)/0.55)] text-[13.5px]">
          <div className="flex items-center gap-4 py-3 first:pt-0">
            <dt className="w-24 shrink-0 text-xs text-[hsl(var(--muted-foreground))]">主机地址</dt>
            <dd className="flex min-w-0 items-center gap-1.5">
              <span className="font-mono font-medium text-[hsl(var(--foreground))]">
                {asset.address}
              </span>
              <button
                type="button"
                onClick={handleCopyAddress}
                data-tooltip="复制主机地址"
                className="inline-flex h-5 w-5 items-center justify-center rounded text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
              >
                {copiedAddress ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </dd>
          </div>

          <div className="flex items-center gap-4 py-3">
            <dt className="w-24 shrink-0 text-xs text-[hsl(var(--muted-foreground))]">所属分组</dt>
            <dd className="min-w-0 break-words font-medium">{groupName}</dd>
          </div>

          <div className="flex items-center gap-4 py-3">
            <dt className="w-24 shrink-0 text-xs text-[hsl(var(--muted-foreground))]">系统平台</dt>
            <dd className="flex items-center gap-1.5 font-medium">
              <AssetIcon
                icon={asset.tags?.icon}
                protocol={primaryProto}
                osType={asset.os_type}
                className="h-4 w-4 shrink-0"
              />
              <span>{OS_DISPLAY_LABELS[asset.os_type] ?? asset.os_type}</span>
            </dd>
          </div>

          <div className="flex items-center gap-4 py-3">
            <dt className="w-24 shrink-0 text-xs text-[hsl(var(--muted-foreground))]">协议与端口</dt>
            <dd className="flex flex-wrap gap-1.5">
              {asset.endpoints.map((ep) => (
                <span
                  key={`${ep.protocol}-${ep.port}`}
                  className="rounded-md bg-[hsl(var(--muted)/0.75)] px-2 py-0.5 font-mono text-xs text-[hsl(var(--foreground))]"
                >
                  {ep.protocol}:{ep.port}
                </span>
              ))}
            </dd>
          </div>

          <div className="flex items-center gap-4 py-3">
            <dt className="w-24 shrink-0 text-xs text-[hsl(var(--muted-foreground))]">健康状态</dt>
            <dd className="flex items-center gap-2.5">
              {asset.is_enabled ? (
                <>
                  <Badge tone={healthMeta.tone}>{healthMeta.label}</Badge>
                  <button
                    type="button"
                    onClick={() => onTestConnectivity(asset.id)}
                    className="inline-flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))] transition-colors hover:text-[hsl(var(--primary))]"
                  >
                    <Wifi className="h-3 w-3" />
                    重新探测
                  </button>
                </>
              ) : (
                <Badge tone="neutral">已停用</Badge>
              )}
            </dd>
          </div>

          {asset.tags?.alias ? (
            <div className="flex items-center gap-4 py-3">
              <dt className="w-24 shrink-0 text-xs text-[hsl(var(--muted-foreground))]">资产别名</dt>
              <dd className="min-w-0 break-words font-medium">{asset.tags.alias}</dd>
            </div>
          ) : null}

          {customTags.length > 0 ? (
            <div className="flex items-start gap-4 py-3">
              <dt className="w-24 shrink-0 pt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                自定义标签
              </dt>
              <dd className="flex flex-wrap gap-1.5">
                {customTags.map(([k, v]) => (
                  <Badge key={k} tone="neutral">
                    {k}: {v}
                  </Badge>
                ))}
              </dd>
            </div>
          ) : null}

          <div className="flex items-start gap-4 py-3">
            <dt className="w-24 shrink-0 pt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
              备注说明
            </dt>
            <dd className="min-w-0 break-words text-[13px] leading-relaxed text-[hsl(var(--foreground)/0.85)]">
              {asset.tags?.remark || (
                <span className="text-[hsl(var(--muted-foreground))]">暂无备注</span>
              )}
            </dd>
          </div>
        </dl>
      ) : tab === 'accounts' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              管理该主机的系统登录账号与凭据保险箱绑定关系
            </p>
            <Button size="sm" variant="outline" onClick={() => onManageAccounts(asset)}>
              <KeyRound className="h-3.5 w-3.5" />
              绑定 / 管理账号
            </Button>
          </div>
          {accounts.length === 0 ? (
            <EmptyState
              title="尚未绑定登录账号"
              description="点击上方按钮绑定托管凭据后即可一键免密连接"
            />
          ) : (
            <div className="divide-y divide-[hsl(var(--border))] border-y border-[hsl(var(--border))]">
              {accounts.map((acc) => {
                const credName = acc.credential_id
                  ? (credNameMap.get(acc.credential_id) ?? '未命名凭据')
                  : null;
                return (
                  <div
                    key={acc.id}
                    className="flex items-center justify-between gap-3 py-2.5 transition-colors hover:bg-[hsl(var(--muted)/0.25)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--muted)/0.65)] text-[hsl(var(--foreground))]">
                        <KeyRound className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-mono text-[13.5px] font-medium">
                            {acc.account_name}
                          </span>
                          <Badge tone={acc.account_mode === 'MANAGED' ? 'primary' : 'neutral'}>
                            {ACCOUNT_MODE_LABELS[acc.account_mode] ?? acc.account_mode}
                          </Badge>
                        </div>
                        <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-[hsl(var(--muted-foreground))]">
                          <ShieldCheck className="h-3 w-3 shrink-0" />
                          <span>{credName ? `绑定凭据：${credName}` : '连接时由用户手动输入'}</span>
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0"
                      disabled={!asset.is_enabled}
                      data-tooltip={!asset.is_enabled ? '资产已停用，启用后方可连接' : undefined}
                      onClick={() =>
                        openSessionWindow(buildAccessConsoleUrl(asset.id, acc.account_name))
                      }
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      直连
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : tab === 'users' ? (
        loadingGrants ? (
          <p className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
            正在计算已授权用户...
          </p>
        ) : userGrants.length === 0 ? (
          <EmptyState
            title="尚无任何用户获授权访问此主机"
            description="点击上方「授权用户」即可快速分配访问权限"
          />
        ) : (
          <div className="divide-y divide-[hsl(var(--border))] border-y border-[hsl(var(--border))]">
            {userGrants.map((u) => {
              const initial = (u.display_name || u.username || '?').slice(0, 1).toUpperCase();
              return (
                <div
                  key={u.user_id}
                  className="flex flex-wrap items-start justify-between gap-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary)/0.1)] text-xs font-semibold text-[hsl(var(--primary))]">
                      {initial}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13.5px] font-medium">
                          {u.display_name}
                        </span>
                        <span className="font-mono text-xs text-[hsl(var(--muted-foreground))]">
                          @{u.username}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
                        <span>账号：</span>
                        {u.allowed_accounts.map((accName) => (
                          <span
                            key={accName}
                            className="rounded bg-[hsl(var(--muted)/0.7)] px-1.5 py-0.5 font-mono text-[11px] text-[hsl(var(--foreground))]"
                          >
                            {accName}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1 pt-0.5">
                    {u.policy_names.map((name) => (
                      <Badge key={name} tone="neutral">
                        {name}
                      </Badge>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : assetSessions.length === 0 ? (
        <EmptyState title="该主机暂无历史会话记录" />
      ) : (
        <div className="divide-y divide-[hsl(var(--border))] border-y border-[hsl(var(--border))]">
          {assetSessions.map((s) => {
            const isActive = !s.ended_at && !s.close_reason;
            const sm = s.close_reason
              ? (SESSION_CLOSE_REASON_LABELS[s.close_reason] ?? {
                  label: s.close_reason,
                  tone: 'neutral' as const,
                })
              : { label: '进行中', tone: 'success' as const };
            const canReplay = !isActive && (s.protocol === 'SSH' || s.protocol === 'RDP');
            return (
              <div key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={cn(
                      'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                      isActive ? 'bg-emerald-500' : 'bg-[hsl(var(--muted-foreground)/0.4)]',
                    )}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                      <span className="font-medium">{s.username}</span>
                      <span className="text-[hsl(var(--muted-foreground))]">→</span>
                      <span className="font-mono text-xs">{s.account_name}</span>
                      <span className="rounded bg-[hsl(var(--muted)/0.7)] px-1.5 py-0.5 font-mono text-[10.5px] text-[hsl(var(--muted-foreground))]">
                        {s.protocol}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
                      <span className="font-mono">{formatDateTime(s.started_at)}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="h-3 w-3" />
                        {formatDuration(s.started_at, s.ended_at)}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge tone={sm.tone}>{sm.label}</Badge>
                  {canReplay ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() =>
                        openSessionWindow(
                          buildReplayUrl({
                            sessionId: s.id,
                            sessionCode: s.session_code,
                            protocol: s.protocol === 'SSH' ? 'SSH' : 'RDP',
                            username: s.username,
                            assetName: s.asset_name,
                            accountName: s.account_name,
                            startedAt: s.started_at,
                            endedAt: s.ended_at,
                          }),
                        )
                      }
                    >
                      <Play className="h-3 w-3" />
                      回放
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AppDrawer>
  );
}
