import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  Copy,
  Download,
  FolderCog,
  FolderInput,
  PanelLeftOpen,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AssetAccountsDialog } from '@/features/assets/components/AssetAccountsDialog';
import { AssetDetailDrawer } from '@/features/assets/components/AssetDetailDrawer';
import { AssetGroupManagerDialog } from '@/features/assets/components/AssetGroupManagerDialog';
import { AssetImportCsvDialog } from '@/features/assets/components/AssetImportCsvDialog';
import { MoveAssetsGroupDialog } from '@/features/assets/components/MoveAssetsGroupDialog';
import { SortableAssetRow } from '@/features/assets/components/SortableAssetRow';
import { suggestCloneName, suggestNextIp } from '@/shared/utils/clone';
import {
  type AssetEndpoint,
  type AssetGroupItem,
  type AssetItem,
  type AssetProtocol,
  type ConnectivityTestResult,
  type CredentialOptionItem,
  PROTOCOL_TABS,
} from '@/features/assets/types';
import {
  QuickPolicyModal,
  type QuickPolicyModalProps,
} from '@/features/policies/components/QuickPolicyModal';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { AssetIconPicker } from '@/shared/components/AssetIcon';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { PageHeader } from '@/shared/components/PageHeader';
import { TableSearchBar } from '@/shared/components/TableSearchBar';
import { TreeCategorySidebar } from '@/shared/components/TreeCategorySidebar';
import { UsernameQuickInput } from '@/shared/components/UsernameQuickInput';
import { resolveAssetIconId } from '@/shared/constants/asset-icons';
import { DEFAULT_PAGE_SIZE, DEFAULT_PORTS } from '@/shared/constants/defaults';
import { CRED_TYPE_LABELS } from '@/shared/constants/labels';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useTableSelection } from '@/shared/hooks/useTableSelection';
import { useCrudPerms, useHasPerm } from '@/shared/hooks/usePermission';
import {
  INHERIT_VALUE,
  RDP_COLOR_DEPTH_OVERRIDE_OPTIONS,
  RDP_SECURITY_OVERRIDE_OPTIONS,
  RDP_TRISTATE_OPTIONS,
  TELNET_COLOR_SCHEME_OPTIONS,
  VNC_CURSOR_OPTIONS,
  type RdpAssetOverride,
  type TelnetAssetOptions,
  type VncAssetOptions,
} from '@/shared/constants/rdp';
import { TERMINAL_FONT_SIZE_OPTIONS } from '@/shared/constants/terminal-themes';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { buildAccessConsoleUrl, openSessionWindow } from '@/shared/utils/sessionWindow';
import { buildTree, flattenTree } from '@/shared/utils/tree';

type AssetFormSection =
  | 'basic'
  | 'rdp_security'
  | 'rdp_display'
  | 'rdp_device'
  | 'vnc_display'
  | 'telnet_terminal';

type InlineAuthMode = 'CREDENTIAL' | 'PASSWORD' | 'SSH_KEY' | 'NONE';

interface AssetFormErrors {
  group_id?: string;
  asset_name?: string;
  address?: string;
  port?: string;
  auth_account?: string;
  auth_credential?: string;
  auth_secret?: string;
}

export function AssetsPage() {
  const queryClient = useQueryClient();
  const {
    canCreate: canCreateAsset,
    canUpdate: canUpdateAsset,
    canDelete: canDeleteAsset,
  } = useCrudPerms('asset:host');
  const {
    canCreate: canCreateGroup,
    canUpdate: canUpdateGroup,
    canDelete: canDeleteGroup,
  } = useCrudPerms('asset:group');
  const canManageGroups = canCreateGroup || canUpdateGroup || canDeleteGroup;
  const canImportAsset = useHasPerm(PERMISSIONS.ASSET_HOST_IMPORT);
  const [groupSidebarOpen, setGroupSidebarOpen] = React.useState(true);
  const [selectedGroupId, setSelectedGroupId] = React.useState<string>('ALL');
  const [searchKeyword, setSearchKeyword] = React.useState('');
  const debouncedSearch = useDebouncedValue(searchKeyword, 250);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);
  const [statusFilter, setStatusFilter] = React.useState<
    'ALL' | 'ONLINE' | 'OFFLINE' | 'DISABLED' | 'UNAUTH'
  >('ALL');
  const [detailAsset, setDetailAsset] = React.useState<AssetItem | null>(null);
  const [quickPolicyPreset, setQuickPolicyPreset] = React.useState<
    QuickPolicyModalProps['preset'] | null
  >(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editingAssetId, setEditingAssetId] = React.useState<string | null>(null);
  const [cloneSourceName, setCloneSourceName] = React.useState<string | null>(null);
  const [groupDialogOpen, setGroupDialogOpen] = React.useState(false);
  const [csvOpen, setCsvOpen] = React.useState(false);
  const [deleteAssetTarget, setDeleteAssetTarget] = React.useState<AssetItem | null>(null);
  const [accountsAsset, setAccountsAsset] = React.useState<AssetItem | null>(null);

  // 新建/编辑资产表单状态（按协议驱动 + 发行版/设备图标 + 别名/备注）
  const [assetName, setAssetName] = React.useState('');
  const [alias, setAlias] = React.useState('');
  const [remark, setRemark] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [protocol, setProtocol] = React.useState<AssetProtocol>('SSH');
  const [iconId, setIconId] = React.useState('linux');
  const [editingTags, setEditingTags] = React.useState<Record<string, string>>({});
  const [port, setPort] = React.useState(String(DEFAULT_PORTS.SSH));
  const [formSection, setFormSection] = React.useState<AssetFormSection>('basic');
  const [formErrors, setFormErrors] = React.useState<AssetFormErrors>({});
  // 主机直配登录认证（支持复用公共凭据或主机专属密码/私钥，随主机生命周期自动清理）
  const [authMode, setAuthMode] = React.useState<InlineAuthMode>('CREDENTIAL');
  const [authAccountName, setAuthAccountName] = React.useState('root');
  const [authCredentialId, setAuthCredentialId] = React.useState('');
  const [authSecret, setAuthSecret] = React.useState('');
  const [authPassphrase, setAuthPassphrase] = React.useState('');
  const [overrideCredUsername, setOverrideCredUsername] = React.useState(false);
  const [editingOriginalAuthMode, setEditingOriginalAuthMode] = React.useState<string | null>(null);
  const inlineKeyFileRef = React.useRef<HTMLInputElement | null>(null);
  const [formGroupId, setFormGroupId] = React.useState('');
  const [rdpSecurity, setRdpSecurity] = React.useState(INHERIT_VALUE);
  const [rdpDomain, setRdpDomain] = React.useState('');
  const [rdpColorDepth, setRdpColorDepth] = React.useState(INHERIT_VALUE);
  const [rdpIgnoreCert, setRdpIgnoreCert] = React.useState(INHERIT_VALUE);
  const [rdpFontSmoothing, setRdpFontSmoothing] = React.useState(INHERIT_VALUE);
  const [rdpWallpaper, setRdpWallpaper] = React.useState(INHERIT_VALUE);
  const [rdpDisableAudio, setRdpDisableAudio] = React.useState(INHERIT_VALUE);
  const [rdpConsole, setRdpConsole] = React.useState(false);
  const [vncColorDepth, setVncColorDepth] = React.useState(INHERIT_VALUE);
  const [vncCursor, setVncCursor] = React.useState('remote');
  const [vncSwapRedBlue, setVncSwapRedBlue] = React.useState(false);
  const [vncReadOnly, setVncReadOnly] = React.useState(false);
  const [telnetUserRegex, setTelnetUserRegex] = React.useState('');
  const [telnetPwdRegex, setTelnetPwdRegex] = React.useState('');
  const [telnetColorScheme, setTelnetColorScheme] = React.useState('gray-black');
  const [telnetFontSize, setTelnetFontSize] = React.useState('14');

  const { data: groups = [] } = useQuery({
    queryKey: ['asset-groups'],
    queryFn: () => apiRequest<AssetGroupItem[]>('/asset-groups'),
  });

  const assetsPageQueryKey = React.useMemo(
    () => [
      'assets',
      'page',
      {
        page,
        pageSize,
        groupId: selectedGroupId,
        q: debouncedSearch.trim(),
        status: statusFilter,
      },
    ],
    [page, pageSize, selectedGroupId, debouncedSearch, statusFilter],
  );

  const { data: assetsPageData, isLoading } = useQuery({
    queryKey: assetsPageQueryKey,
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
        status: statusFilter,
      });
      if (selectedGroupId !== 'ALL') qs.set('group_id', selectedGroupId);
      if (debouncedSearch.trim()) qs.set('q', debouncedSearch.trim());
      return apiRequest<{
        items: AssetItem[];
        total: number;
        page: number;
        page_size: number;
        status_counts: {
          all: number;
          online: number;
          offline: number;
          disabled: number;
          unauthorized: number;
        };
      }>(`/assets/page?${qs.toString()}`);
    },
  });

  const assets = React.useMemo(() => assetsPageData?.items ?? [], [assetsPageData]);
  const totalAssets = assetsPageData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalAssets / pageSize));
  const statusCounts = assetsPageData?.status_counts ?? {
    all: 0,
    online: 0,
    offline: 0,
    disabled: 0,
    unauthorized: 0,
  };

  React.useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const { data: credentials = [] } = useQuery({
    queryKey: ['vault', 'credentials'],
    queryFn: () => apiRequest<CredentialOptionItem[]>('/vault/credentials'),
  });

  const groupNameMap = React.useMemo(() => new Map(groups.map((g) => [g.id, g.group_name])), [groups]);
  const groupPathLabelMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const g of groups) {
      const names = g.path_ids
        .map((pid) => groupNameMap.get(pid))
        .filter((n): n is string => Boolean(n));
      map.set(g.id, names.length > 0 ? names.join(' / ') : g.group_name);
    }
    return map;
  }, [groups, groupNameMap]);
  const credNameMap = React.useMemo(
    () => new Map(credentials.map((c) => [c.id, c.cred_name])),
    [credentials],
  );

  const credOptions = React.useMemo(
    () =>
      credentials.map((c) => ({
        value: c.id,
        label: `${c.cred_name}${c.login_username ? ` · 账号: ${c.login_username}` : ''} (${CRED_TYPE_LABELS[c.cred_type] ?? c.cred_type})`,
      })),
    [credentials],
  );

  /** 解析新建资产时的默认分组：优先当前左侧选中分组，否则优先「默认分组」，再退回首个顶级分组 */
  const resolveDefaultGroupId = React.useCallback((): string => {
    if (selectedGroupId !== 'ALL' && groups.some((g) => g.id === selectedGroupId)) {
      return selectedGroupId;
    }
    const defaultGrp = groups.find((g) => g.group_name === '默认分组' && !g.parent_id);
    if (defaultGrp) return defaultGrp.id;
    const firstRoot = groups.find((g) => !g.parent_id);
    return firstRoot?.id ?? groups[0]?.id ?? '';
  }, [groups, selectedGroupId]);

  React.useEffect(() => {
    if (!formGroupId && groups.length > 0) {
      setFormGroupId(resolveDefaultGroupId());
    }
  }, [groups, formGroupId, resolveDefaultGroupId]);

  const groupOptions = React.useMemo(
    () =>
      flattenTree(buildTree(groups)).map(({ item, depth }) => ({
        value: item.id,
        label: `${depth > 0 ? `${'　'.repeat(depth)}└─ ` : ''}${item.group_name}`,
      })),
    [groups],
  );

  const groupTreeItems = React.useMemo(
    () =>
      groups.map((g) => ({
        ...g,
        label: g.group_name,
        count: g.asset_count,
      })),
    [groups],
  );

  const isFilterActive =
    selectedGroupId !== 'ALL' || statusFilter !== 'ALL' || searchKeyword.trim().length > 0;
  const canDragSort = canUpdateAsset && !isFilterActive;
  const dragDisabledHint = !canUpdateAsset
    ? '当前账号无主机编辑权限，无法调整排序'
    : '清空分组/状态/搜索筛选后可按住手柄上下拖拽排序';

  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const reorderAssetsMut = useMutation({
    mutationFn: ({ orderedIds, offset }: { orderedIds: string[]; offset: number }) =>
      apiRequest('/assets/reorder', {
        method: 'PUT',
        body: JSON.stringify({ ordered_ids: orderedIds, offset }),
      }),
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '保存排序失败');
    },
    onSuccess: () => {
      toast.success('主机排序已保存');
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['workbench', 'assets'] });
    },
  });

  const [moveDialogOpen, setMoveDialogOpen] = React.useState(false);
  const lastClickedAssetIdRef = React.useRef<string | null>(null);
  const pageAssetIds = React.useMemo(() => assets.map((a) => a.id), [assets]);
  const {
    selectedIds: selectedAssetIds,
    setSelectedIds: setSelectedAssetIds,
    allPageSelected,
    toggleOne: toggleOneAsset,
    toggleAllPage: toggleAllPageAssets,
    clear: clearAssetSelection,
  } = useTableSelection(pageAssetIds);

  const selectedAssetIdSet = React.useMemo(
    () => new Set(selectedAssetIds),
    [selectedAssetIds],
  );
  const somePageSelected =
    selectedAssetIds.length > 0 && !allPageSelected;
  const selectAllRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = somePageSelected;
    }
  }, [somePageSelected]);

  // 切换分组、搜索、状态筛选或翻页时自动清空多选，防止跨页误操作
  React.useEffect(() => {
    clearAssetSelection();
    lastClickedAssetIdRef.current = null;
  }, [selectedGroupId, debouncedSearch, statusFilter, page, pageSize, clearAssetSelection]);

  // 当前页资产列表变化（如行内删除已勾选资产）时自动剔除已不存在的 ID
  React.useEffect(() => {
    const idSet = new Set(pageAssetIds);
    setSelectedAssetIds((prev) => {
      const next = prev.filter((id) => idSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [pageAssetIds, setSelectedAssetIds]);

  const handleToggleAssetSelect = React.useCallback(
    (assetId: string, shiftKey: boolean) => {
      if (shiftKey && lastClickedAssetIdRef.current) {
        const startIdx = pageAssetIds.indexOf(lastClickedAssetIdRef.current);
        const endIdx = pageAssetIds.indexOf(assetId);
        if (startIdx >= 0 && endIdx >= 0) {
          const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          const rangeIds = pageAssetIds.slice(from, to + 1);
          setSelectedAssetIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
          lastClickedAssetIdRef.current = assetId;
          return;
        }
      }
      toggleOneAsset(assetId);
      lastClickedAssetIdRef.current = assetId;
    },
    [pageAssetIds, setSelectedAssetIds, toggleOneAsset],
  );

  const batchMoveGroupMut = useMutation({
    mutationFn: ({ assetIds, groupId }: { assetIds: string[]; groupId: string }) =>
      apiRequest<{ updated: number; group_name?: string }>('/assets/batch-group', {
        method: 'PUT',
        body: JSON.stringify({ asset_ids: assetIds, group_id: groupId }),
      }),
    onSuccess: (res, vars) => {
      const targetName =
        res.group_name ?? groupNameMap.get(vars.groupId) ?? '目标分组';
      if (res.updated === 0) {
        toast.info(`所选资产均已在「${targetName}」中，无需移动`);
      } else {
        toast.success(`已将 ${res.updated} 台资产移动至「${targetName}」`);
      }
      setMoveDialogOpen(false);
      clearAssetSelection();
      void queryClient.invalidateQueries({ queryKey: ['assets-page'] });
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['asset-groups'] });
      void queryClient.invalidateQueries({ queryKey: ['workbench', 'assets'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '批量移动分组失败');
    },
  });

  const handleDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      if (!canDragSort) return;
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const oldIndex = assets.findIndex((a) => a.id === active.id);
      const newIndex = assets.findIndex((a) => a.id === over.id);
      if (oldIndex < 0 || newIndex < 0) return;
      const reordered = arrayMove(assets, oldIndex, newIndex);
      reorderAssetsMut.mutate({
        orderedIds: reordered.map((a) => a.id),
        offset: (page - 1) * pageSize,
      });
    },
    [assets, canDragSort, page, pageSize, reorderAssetsMut],
  );

  const resetProtocolOptions = (
    rdpOv?: RdpAssetOverride,
    vncOpt?: VncAssetOptions,
    telnetOpt?: TelnetAssetOptions,
  ) => {
    setRdpSecurity(rdpOv?.security ?? INHERIT_VALUE);
    setRdpDomain(rdpOv?.domain ?? '');
    setRdpColorDepth(rdpOv?.color_depth ? String(rdpOv.color_depth) : INHERIT_VALUE);
    setRdpIgnoreCert(rdpOv?.ignore_cert === undefined ? INHERIT_VALUE : String(rdpOv.ignore_cert));
    setRdpFontSmoothing(
      rdpOv?.enable_font_smoothing === undefined
        ? INHERIT_VALUE
        : String(rdpOv.enable_font_smoothing),
    );
    setRdpWallpaper(
      rdpOv?.enable_wallpaper === undefined ? INHERIT_VALUE : String(rdpOv.enable_wallpaper),
    );
    setRdpDisableAudio(
      rdpOv?.disable_audio === undefined ? INHERIT_VALUE : String(rdpOv.disable_audio),
    );
    setRdpConsole(Boolean(rdpOv?.console));

    setVncColorDepth(vncOpt?.color_depth ? String(vncOpt.color_depth) : INHERIT_VALUE);
    setVncCursor(vncOpt?.cursor ?? 'remote');
    setVncSwapRedBlue(Boolean(vncOpt?.swap_red_blue));
    setVncReadOnly(Boolean(vncOpt?.read_only));

    setTelnetUserRegex(telnetOpt?.username_regex ?? '');
    setTelnetPwdRegex(telnetOpt?.password_regex ?? '');
    setTelnetColorScheme(telnetOpt?.color_scheme ?? 'gray-black');
    setTelnetFontSize(telnetOpt?.font_size ? String(telnetOpt.font_size) : '14');
  };

  const buildVncOptions = (): VncAssetOptions | undefined => {
    const opt: VncAssetOptions = {
      color_depth: vncColorDepth === INHERIT_VALUE ? undefined : Number(vncColorDepth),
      cursor: vncCursor !== 'remote' ? vncCursor : undefined,
      swap_red_blue: vncSwapRedBlue ? true : undefined,
      read_only: vncReadOnly ? true : undefined,
    };
    return Object.values(opt).some((v) => v !== undefined) ? opt : undefined;
  };

  const buildTelnetOptions = (): TelnetAssetOptions | undefined => {
    const opt: TelnetAssetOptions = {
      username_regex: telnetUserRegex.trim() || undefined,
      password_regex: telnetPwdRegex.trim() || undefined,
      color_scheme: telnetColorScheme !== 'gray-black' ? telnetColorScheme : undefined,
      font_size: Number(telnetFontSize) !== 14 ? Number(telnetFontSize) : undefined,
    };
    return Object.values(opt).some((v) => v !== undefined) ? opt : undefined;
  };

  const buildRdpOverride = (): RdpAssetOverride | undefined => {
    const parseTri = (val: string): boolean | undefined =>
      val === INHERIT_VALUE ? undefined : val === 'true';
    const ov: RdpAssetOverride = {
      security: rdpSecurity === INHERIT_VALUE ? undefined : rdpSecurity,
      domain: rdpDomain.trim() || undefined,
      color_depth: rdpColorDepth === INHERIT_VALUE ? undefined : Number(rdpColorDepth),
      ignore_cert: parseTri(rdpIgnoreCert),
      enable_font_smoothing: parseTri(rdpFontSmoothing),
      enable_wallpaper: parseTri(rdpWallpaper),
      disable_audio: parseTri(rdpDisableAudio),
      console: rdpConsole ? true : undefined,
    };
    return Object.values(ov).some((v) => v !== undefined) ? ov : undefined;
  };

  const saveAssetMut = useMutation({
    mutationFn: async (opts?: { keepCloning?: boolean }) => {
      const defaultPort =
        PROTOCOL_TABS.find((p) => p.value === protocol)?.defaultPort ?? DEFAULT_PORTS.SSH;
      const parsedPort = Number(port) || defaultPort;
      const endpoints: AssetEndpoint[] =
        protocol === 'RDP'
          ? [{ protocol: 'RDP', port: parsedPort, rdp_options: buildRdpOverride() }]
          : protocol === 'VNC'
            ? [{ protocol: 'VNC', port: parsedPort, vnc_options: buildVncOptions() }]
            : protocol === 'TELNET'
              ? [{ protocol: 'TELNET', port: parsedPort, telnet_options: buildTelnetOptions() }]
              : [
                { protocol: 'SSH', port: parsedPort },
                { protocol: 'SFTP', port: parsedPort },
              ];
      const derivedOsType = protocol === 'RDP' || iconId === 'windows' ? 'WINDOWS' : 'LINUX';
      const nextTags: Record<string, string> = { ...editingTags, icon: iconId };
      if (alias.trim()) {
        nextTags.alias = alias.trim();
      } else {
        delete nextTags.alias;
      }
      if (remark.trim()) {
        nextTags.remark = remark.trim();
      } else {
        delete nextTags.remark;
      }
      const pickedCred =
        authMode === 'CREDENTIAL' ? credentials.find((c) => c.id === authCredentialId) : undefined;
      const credHasDefaultUser = Boolean(pickedCred?.login_username?.trim());
      const defaultAuth =
        authMode === 'NONE'
          ? { mode: 'NONE' }
          : authMode === 'CREDENTIAL'
            ? {
              mode: 'CREDENTIAL',
              account_name:
                !credHasDefaultUser || overrideCredUsername
                  ? authAccountName.trim() || null
                  : null,
              credential_id: authCredentialId || null,
            }
            : {
              mode: authMode,
              account_name: authAccountName.trim(),
              secret_value: authSecret || null,
              passphrase: authPassphrase.trim() || null,
            };
      const savedName = assetName.trim();
      const savedAddress = address.trim();
      const payload = {
        group_id: formGroupId,
        os_type: derivedOsType,
        asset_name: savedName,
        address: savedAddress,
        endpoints,
        tags: nextTags,
        default_auth: defaultAuth,
      };
      if (editingAssetId) {
        await apiRequest(`/assets/${editingAssetId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/assets', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      return { keepCloning: Boolean(opts?.keepCloning), savedName, savedAddress };
    },
    onSuccess: ({ keepCloning, savedName, savedAddress }) => {
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['asset-groups'] });
      if (keepCloning && !editingAssetId) {
        setCloneSourceName(savedName);
        setAssetName(suggestCloneName(savedName));
        setAddress(suggestNextIp(savedAddress));
        setFormErrors({});
        toast.success(`已创建「${savedName}」，已自动预填下一台配置`);
        return;
      }
      toast.success(editingAssetId ? '资产已更新' : '资产已创建');
      setAssetName('');
      setAddress('');
      setEditingAssetId(null);
      setCloneSourceName(null);
      setFormErrors({});
      setCreateOpen(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存资产失败'),
  });

  const handleSubmitAsset = (keepCloning = false) => {
    const errors: AssetFormErrors = {};
    if (!formGroupId) {
      errors.group_id = '请选择所属分组';
    }
    if (!assetName.trim()) {
      errors.asset_name = '请输入资产名称';
    }
    if (!address.trim()) {
      errors.address = '请输入主机 IP 或域名';
    }
    const portNum = Number(port);
    if (!port.trim() || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      errors.port = '端口须为 1 ~ 65535 之间的整数';
    }
    if (authMode !== 'NONE') {
      const pickedCred =
        authMode === 'CREDENTIAL' ? credentials.find((c) => c.id === authCredentialId) : undefined;
      const effectiveCredUsername =
        authMode === 'CREDENTIAL'
          ? overrideCredUsername
            ? authAccountName.trim()
            : pickedCred?.login_username?.trim() || authAccountName.trim()
          : authAccountName.trim();
      if (authMode === 'CREDENTIAL' && !authCredentialId) {
        errors.auth_credential = '请选择要绑定的访问凭据';
      } else if (!effectiveCredUsername) {
        errors.auth_account = '请输入目标机登录用户名';
      }
      if (authMode === 'PASSWORD' || authMode === 'SSH_KEY') {
        const canKeepExisting = Boolean(editingAssetId && editingOriginalAuthMode === authMode);
        if (!canKeepExisting && !authSecret.trim()) {
          errors.auth_secret =
            authMode === 'SSH_KEY' ? '请粘贴或导入 SSH 私钥内容' : '请输入登录密码';
        }
      }
    }
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      setFormSection('basic');
      return;
    }
    setFormErrors({});
    saveAssetMut.mutate({ keepCloning });
  };

  const populateFormFromAsset = (asset: AssetItem, mode: 'edit' | 'clone') => {
    const primaryProto: AssetProtocol = asset.endpoints.some((e) => e.protocol === 'RDP')
      ? 'RDP'
      : asset.endpoints.some((e) => e.protocol === 'VNC')
        ? 'VNC'
        : asset.endpoints.some((e) => e.protocol === 'TELNET')
          ? 'TELNET'
          : 'SSH';
    const isClone = mode === 'clone';
    setEditingAssetId(isClone ? null : asset.id);
    setCloneSourceName(isClone ? asset.asset_name : null);
    setFormGroupId(asset.group_id);
    setProtocol(primaryProto);
    setIconId(resolveAssetIconId(asset.tags?.icon, primaryProto, asset.os_type));
    setEditingTags(asset.tags ?? {});
    setAssetName(isClone ? suggestCloneName(asset.asset_name) : asset.asset_name);
    setAlias(asset.tags?.alias ?? '');
    setRemark(asset.tags?.remark ?? '');
    setAddress(asset.address);
    setPort(
      String(
        asset.endpoints[0]?.port ??
        PROTOCOL_TABS.find((p) => p.value === primaryProto)?.defaultPort ??
        DEFAULT_PORTS.SSH,
      ),
    );
    resetProtocolOptions(
      asset.endpoints.find((e) => e.protocol === 'RDP')?.rdp_options,
      asset.endpoints.find((e) => e.protocol === 'VNC')?.vnc_options,
      asset.endpoints.find((e) => e.protocol === 'TELNET')?.telnet_options,
    );
    const pa = asset.primary_auth;
    if (pa && pa.auth_mode === 'CREDENTIAL') {
      setAuthMode('CREDENTIAL');
      setAuthAccountName(pa.account_name);
      setAuthCredentialId(pa.credential_id ?? '');
      const linkedCred = credentials.find((c) => c.id === pa.credential_id);
      setOverrideCredUsername(
        Boolean(
          linkedCred?.login_username?.trim() &&
          linkedCred.login_username.trim() !== pa.account_name,
        ),
      );
      setEditingOriginalAuthMode(isClone ? null : 'CREDENTIAL');
    } else if (pa && (pa.auth_mode === 'PASSWORD' || pa.auth_mode === 'SSH_KEY')) {
      setAuthMode(pa.auth_mode);
      setAuthAccountName(pa.account_name);
      setAuthCredentialId('');
      setOverrideCredUsername(false);
      // 复制模式下不保留原主机专属密码/私钥，强制重新输入或切换公共凭据
      setEditingOriginalAuthMode(isClone ? null : pa.auth_mode);
    } else {
      setAuthMode('NONE');
      setAuthAccountName(primaryProto === 'RDP' ? 'Administrator' : 'root');
      setAuthCredentialId('');
      setOverrideCredUsername(false);
      setEditingOriginalAuthMode(null);
    }
    setAuthSecret('');
    setAuthPassphrase('');
    setFormSection('basic');
    setFormErrors({});
    setCreateOpen(true);
  };

  const handleSelectInlineCredential = (credId: string) => {
    setAuthCredentialId(credId);
    setOverrideCredUsername(false);
    if (formErrors.auth_credential) {
      setFormErrors((prev) => ({ ...prev, auth_credential: undefined }));
    }
    const cred = credentials.find((c) => c.id === credId);
    if (cred?.login_username?.trim()) {
      setAuthAccountName(cred.login_username.trim());
      if (formErrors.auth_account) {
        setFormErrors((prev) => ({ ...prev, auth_account: undefined }));
      }
    } else {
      setAuthAccountName('');
    }
  };

  const handleImportInlineKeyFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 256 * 1024) {
      toast.error('所选文件过大，请确认选择的是标准 SSH 私钥文件');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result.trim() : '';
      if (!content) {
        toast.error('私钥文件内容为空');
        return;
      }
      setAuthSecret(content);
      setFormErrors((prev) => ({ ...prev, auth_secret: undefined }));
      toast.success(`已导入私钥文件「${file.name}」`);
    };
    reader.onerror = () => toast.error('读取私钥文件失败');
    reader.readAsText(file);
  };

  const deleteAssetMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/assets/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('主机资产已删除');
      setDeleteAssetTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['asset-groups'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除主机资产失败'),
  });

  const toggleAssetStatusMut = useMutation({
    mutationFn: (asset: AssetItem) =>
      apiRequest<{ ok: boolean; is_enabled: boolean }>(`/assets/${asset.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_enabled: !asset.is_enabled }),
      }),
    onSuccess: (res, asset) => {
      toast.success(
        res.is_enabled ? `已启用资产「${asset.asset_name}」` : `已停用资产「${asset.asset_name}」`,
      );
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['workbench', 'assets'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新资产状态失败'),
  });

  const testAssetMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest<ConnectivityTestResult>(`/assets/${id}/test`, { method: 'POST' }),
    onSuccess: (res) => {
      if (res.health_status === 'ONLINE') {
        toast.success(res.detail);
      } else {
        toast.error(res.detail);
      }
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '连通性探测失败'),
  });

  const handleExportCsv = async () => {
    const csv = await apiRequest<string>('/assets/export-csv');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hopfort-assets.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader
        title="资产管理"
        description="统一纳管 Linux（SSH / SFTP）与 Windows（RDP）主机资产及树形分组"
        actions={
          <>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="outline">
                  更多操作
                  <ChevronDown className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={6}
                  className="z-50 min-w-[172px] rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--popover))] p-1 text-[hsl(var(--popover-foreground))] shadow-lg"
                >
                  {canManageGroups ? (
                    <>
                      <DropdownMenu.Item
                        onSelect={() => setGroupDialogOpen(true)}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm outline-none hover:bg-[hsl(var(--accent))]"
                      >
                        <FolderCog className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                        <span>管理资产分组</span>
                      </DropdownMenu.Item>
                      <DropdownMenu.Separator className="my-1 h-px bg-[hsl(var(--border))]" />
                    </>
                  ) : null}
                  {canImportAsset ? (
                    <DropdownMenu.Item
                      onSelect={() => setCsvOpen(true)}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm outline-none hover:bg-[hsl(var(--accent))]"
                    >
                      <Upload className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                      <span>CSV 批量导入</span>
                    </DropdownMenu.Item>
                  ) : null}
                  <DropdownMenu.Item
                    onSelect={() => void handleExportCsv()}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm outline-none hover:bg-[hsl(var(--accent))]"
                  >
                    <Download className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
                    <span>导出 CSV 清单</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
            {canCreateAsset ? (
              <Button
                onClick={() => {
                  setEditingAssetId(null);
                  setCloneSourceName(null);
                  setFormGroupId(resolveDefaultGroupId());
                  setAssetName('');
                  setAlias('');
                  setRemark('');
                  setAddress('');
                  setProtocol('SSH');
                  setIconId('linux');
                  setEditingTags({});
                  setPort(String(DEFAULT_PORTS.SSH));
                  setFormSection('basic');
                  setFormErrors({});
                  setEditingOriginalAuthMode(null);
                  const firstCred = credentials[0];
                  setOverrideCredUsername(false);
                  if (firstCred) {
                    setAuthMode('CREDENTIAL');
                    setAuthCredentialId(firstCred.id);
                    setAuthAccountName(firstCred.login_username?.trim() || '');
                  } else {
                    setAuthMode('PASSWORD');
                    setAuthCredentialId('');
                    setAuthAccountName('root');
                  }
                  setAuthSecret('');
                  setAuthPassphrase('');
                  resetProtocolOptions();
                  setCreateOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                新建资产
              </Button>
            ) : null}
          </>
        }
      />

      <div className="flex min-h-0 min-w-0 flex-1 gap-5">
        {groupSidebarOpen ? (
          <TreeCategorySidebar
            className="hidden shrink-0 lg:flex"
            resizableKey="asset_groups"
            title="资产分组"
            searchable
            items={groupTreeItems}
            allLabel="全部资产"
            allCount={statusCounts.all}
            selectedId={selectedGroupId}
            onSelect={(id) => {
              setSelectedGroupId(id);
              setPage(1);
            }}
            onManage={canManageGroups ? () => setGroupDialogOpen(true) : undefined}
            onCollapse={() => setGroupSidebarOpen(false)}
          />
        ) : null}

        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-1 flex-wrap items-center gap-2.5">
              {!groupSidebarOpen ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="hidden lg:inline-flex"
                  onClick={() => setGroupSidebarOpen(true)}
                  data-tooltip="展开左侧分组栏"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                  分组
                </Button>
              ) : null}
              <TableSearchBar
                value={searchKeyword}
                onChange={(v) => {
                  setSearchKeyword(v);
                  setPage(1);
                }}
                placeholder="搜索资产名称、IP 或系统类型..."
                className="w-full max-w-xs"
              />
            </div>
            <div className="inline-flex rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-0.5 text-xs">
              {(
                [
                  ['ALL', `全部 (${statusCounts.all})`],
                  ['ONLINE', `在线 (${statusCounts.online})`],
                  ['OFFLINE', `离线 (${statusCounts.offline})`],
                  ['DISABLED', `已停用 (${statusCounts.disabled})`],
                  ['UNAUTH', `未授权 (${statusCounts.unauthorized})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(key);
                    setPage(1);
                  }}
                  className={cn(
                    'rounded-[calc(var(--radius)-2px)] px-2.5 py-1 font-medium transition-colors',
                    statusFilter === key
                      ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                      : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {isLoading ? (
            <p className="py-8 text-xs text-[hsl(var(--muted-foreground))]">加载中...</p>
          ) : assets.length === 0 ? (
            <EmptyState
              title="当前条件下暂无资产"
              description="点击右上角「新建资产」或在「更多操作」中使用 CSV 批量导入"
            />
          ) : (
            <DataTableShell
              fillHeight
              footer={
                <DataPagination
                  page={page}
                  pageSize={pageSize}
                  total={totalAssets}
                  totalPages={totalPages}
                  onPageChange={setPage}
                  onPageSizeChange={(nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                  }}
                />
              }
            >
              <DndContext
                sensors={dndSensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <table className="w-full min-w-[820px] table-fixed text-left text-sm">
                  <thead>
                    <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                      {canUpdateAsset ? (
                        <th className="hf-sticky-col left-0 w-9 py-2.5 pl-3 pr-1 font-medium">
                          <input
                            ref={selectAllRef}
                            type="checkbox"
                            checked={allPageSelected}
                            onChange={toggleAllPageAssets}
                            aria-label="全选当前页资产"
                            className="h-3.5 w-3.5 cursor-pointer rounded border-[hsl(var(--border))] accent-[hsl(var(--primary))]"
                          />
                        </th>
                      ) : null}
                      <th
                        className={cn(
                          'hf-sticky-col w-9 py-2.5 pr-1 font-medium',
                          canUpdateAsset ? 'left-9 pl-1' : 'left-0 pl-2.5',
                        )}
                        aria-label="排序"
                      />
                      <th
                        className={cn(
                          'hf-sticky-col hf-sticky-left-edge px-3 py-2.5 font-medium',
                          canUpdateAsset ? 'left-[72px]' : 'left-9',
                        )}
                      >
                        资产名称 / 所属分组
                      </th>
                      <th className="w-[28%] px-2.5 py-2.5 font-medium">地址 / 端口</th>
                      <th className="w-[76px] px-2 py-2.5 font-medium">协议</th>
                      <th className="w-[88px] px-2 py-2.5 font-medium">健康状态</th>
                      <th className="hf-sticky-col hf-sticky-right-edge right-0 w-[196px] py-2.5 pl-2 pr-3 text-right font-medium">
                        操作
                      </th>
                    </tr>
                  </thead>
                  <SortableContext
                    items={assets.map((a) => a.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <tbody className="divide-y divide-[hsl(var(--border))]">
                      {assets.map((a) => (
                        <SortableAssetRow
                          key={a.id}
                          asset={a}
                          groupPathLabel={groupPathLabelMap.get(a.group_id) ?? '默认分组'}
                          selectable={canUpdateAsset}
                          selected={selectedAssetIdSet.has(a.id)}
                          onToggleSelect={handleToggleAssetSelect}
                          canDrag={canDragSort}
                          dragDisabledHint={dragDisabledHint}
                          canCreate={canCreateAsset}
                          canUpdate={canUpdateAsset}
                          canDelete={canDeleteAsset}
                          testing={testAssetMut.isPending}
                          onOpenDetail={setDetailAsset}
                          onConnect={(asset) =>
                            openSessionWindow(buildAccessConsoleUrl(asset.id))
                          }
                          onOpenAccounts={setAccountsAsset}
                          onTestConnectivity={(id) => testAssetMut.mutate(id)}
                          onToggleEnabled={(asset) => toggleAssetStatusMut.mutate(asset)}
                          onDelete={setDeleteAssetTarget}
                          onEdit={(asset) => populateFormFromAsset(asset, 'edit')}
                          onClone={(asset) => populateFormFromAsset(asset, 'clone')}
                        />
                      ))}
                    </tbody>
                  </SortableContext>
                </table>
              </DndContext>
            </DataTableShell>
          )}

          {/* 底部悬浮批量操作胶囊（仅勾选资产时浮现，不挤动页面布局） */}
          {canUpdateAsset && selectedAssetIds.length > 0 ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-14 z-30 flex justify-center px-4">
              <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--background)/0.96)] px-4 py-2 text-xs shadow-lg backdrop-blur-md">
                <span className="font-medium text-[hsl(var(--foreground))]">
                  已选 <span className="font-mono text-[hsl(var(--primary))]">{selectedAssetIds.length}</span> 台资产
                </span>
                <span className="h-3.5 w-px bg-[hsl(var(--border))]" />
                <Button
                  type="button"
                  size="sm"
                  className="h-7 rounded-full px-3 text-xs"
                  onClick={() => setMoveDialogOpen(true)}
                >
                  <FolderInput className="h-3.5 w-3.5" />
                  移动到分组
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 rounded-full px-2.5 text-xs text-[hsl(var(--muted-foreground))]"
                  onClick={clearAssetSelection}
                >
                  <X className="h-3.5 w-3.5" />
                  取消选择
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <AppDialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) {
            setEditingAssetId(null);
            setCloneSourceName(null);
            setFormErrors({});
          }
        }}
        title={
          editingAssetId
            ? '编辑主机资产'
            : cloneSourceName
              ? '复制主机资产'
              : '新建主机资产'
        }
        size="LG"
      >
        <div className="flex flex-col">
          {cloneSourceName && !editingAssetId ? (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-[hsl(var(--primary)/0.25)] bg-[hsl(var(--primary)/0.05)] px-3 py-2 text-xs text-[hsl(var(--foreground))]">
              <Copy className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary))]" />
              <span>
                已基于「<strong>{cloneSourceName}</strong>」载入配置，修改名称、主机地址与所需参数后保存为新资产
                {authMode === 'PASSWORD' || authMode === 'SSH_KEY'
                  ? '（出于安全规范，主机专属密码/私钥不自动复制，请重新填写或切换公共凭据）'
                  : ''}
                。
              </span>
            </div>
          ) : null}
          {/* 顶部协议切换栏：前缀标题与协议选项一体式拼接 */}
          <div className="mb-3 flex items-center">
            <div className="inline-flex h-9 items-stretch overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))]">
              <span className="flex items-center border-r border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-3 text-xs font-medium text-[hsl(var(--foreground))]">
                连接协议
              </span>
              <div className="flex items-center gap-0.5 p-1">
                {PROTOCOL_TABS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => {
                      const prevDefault =
                        PROTOCOL_TABS.find((p) => p.value === protocol)?.defaultPort ??
                        DEFAULT_PORTS.SSH;
                      setProtocol(item.value);
                      setFormSection('basic');
                      if (!port || port === String(prevDefault)) {
                        setPort(String(item.defaultPort));
                      }
                      if (item.value === 'RDP' && iconId === 'linux') {
                        setIconId('windows');
                        if (!editingAssetId && authAccountName === 'root') {
                          setAuthAccountName('Administrator');
                        }
                      } else if (item.value === 'SSH' && iconId === 'windows') {
                        setIconId('linux');
                        if (!editingAssetId && authAccountName === 'Administrator') {
                          setAuthAccountName('root');
                        }
                      }
                      if (item.value !== 'SSH' && authMode === 'SSH_KEY') {
                        setAuthMode('PASSWORD');
                      }
                    }}
                    className={cn(
                      'rounded-[calc(var(--radius)-2px)] px-3 py-1 text-xs font-medium transition-colors',
                      protocol === item.value
                        ? 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]'
                        : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted)/0.5)] hover:text-[hsl(var(--foreground))]',
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 左右式固定高度布局，切换协议或左侧栏目时零上下抖动 */}
          <div className="grid h-[480px] grid-cols-[140px_1fr] overflow-hidden border-t border-b border-[hsl(var(--border))]">
            <nav className="flex flex-col gap-1 border-r border-[hsl(var(--border))] py-3 pr-2.5">
              {(protocol === 'RDP'
                ? ([
                  ['basic', '常规信息'],
                  ['rdp_security', '安全与域'],
                  ['rdp_display', '显示与画质'],
                  ['rdp_device', '音频与控制台'],
                ] as const)
                : protocol === 'VNC'
                  ? ([
                    ['basic', '常规信息'],
                    ['vnc_display', '显示设置'],
                  ] as const)
                  : protocol === 'TELNET'
                    ? ([
                      ['basic', '常规信息'],
                      ['telnet_terminal', '终端设置'],
                    ] as const)
                    : ([['basic', '常规信息']] as const)
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFormSection(key)}
                  className={cn(
                    'flex items-center justify-between rounded-[var(--radius)] px-3 py-2 text-left text-xs font-medium transition-colors',
                    formSection === key
                      ? 'bg-[hsl(var(--primary)/0.1)] text-[hsl(var(--primary))]'
                      : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]',
                  )}
                >
                  <span>{label}</span>
                  {key === 'basic' && Object.keys(formErrors).length > 0 ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-[hsl(var(--destructive))]" />
                  ) : null}
                </button>
              ))}
            </nav>

            <div className="overflow-y-auto px-5 py-4">
              {formSection === 'basic' ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 items-start gap-3">
                    <FormFieldRow
                      id="asset-name"
                      label="资产名称"
                      required
                      error={formErrors.asset_name}
                    >
                      <div
                        className={cn(
                          'flex h-9 w-full items-stretch rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] transition-colors focus-within:ring-2 focus-within:ring-[hsl(var(--primary))]',
                          formErrors.asset_name &&
                          'border-[hsl(var(--destructive))] focus-within:ring-[hsl(var(--destructive))]',
                        )}
                      >
                        <AssetIconPicker variant="addon" value={iconId} onChange={setIconId} />
                        <input
                          id="asset-name"
                          value={assetName}
                          onChange={(e) => {
                            setAssetName(e.target.value);
                            if (formErrors.asset_name) {
                              setFormErrors((prev) => ({ ...prev, asset_name: undefined }));
                            }
                          }}
                          placeholder="例如 prod-web-01"
                          className="min-w-0 flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-[hsl(var(--muted-foreground))]"
                        />
                      </div>
                    </FormFieldRow>
                    <FormFieldRow id="asset-alias" label="主机别名">
                      <Input
                        id="asset-alias"
                        value={alias}
                        onChange={(e) => setAlias(e.target.value)}
                        placeholder="可选，如 生产主库"
                      />
                    </FormFieldRow>
                  </div>

                  <div className="grid grid-cols-2 items-start gap-3">
                    <FormFieldRow
                      id="asset-addr"
                      label="网络地址（IP 或域名）"
                      required
                      error={formErrors.address}
                    >
                      <Input
                        id="asset-addr"
                        value={address}
                        onChange={(e) => {
                          setAddress(e.target.value);
                          if (formErrors.address) {
                            setFormErrors((prev) => ({ ...prev, address: undefined }));
                          }
                        }}
                        placeholder="10.0.1.20"
                        className={cn(
                          formErrors.address &&
                          'border-[hsl(var(--destructive))] focus-visible:ring-[hsl(var(--destructive))]',
                        )}
                      />
                    </FormFieldRow>
                    <div className="grid grid-cols-[88px_1fr] items-start gap-3">
                      <FormFieldRow id="asset-port" label="端口" required error={formErrors.port}>
                        <Input
                          id="asset-port"
                          type="number"
                          value={port}
                          onChange={(e) => {
                            setPort(e.target.value);
                            if (formErrors.port) {
                              setFormErrors((prev) => ({ ...prev, port: undefined }));
                            }
                          }}
                          className={cn(
                            formErrors.port &&
                            'border-[hsl(var(--destructive))] focus-visible:ring-[hsl(var(--destructive))]',
                          )}
                        />
                      </FormFieldRow>
                      <FormFieldRow
                        id="asset-group"
                        label="所属分组"
                        required
                        error={formErrors.group_id}
                      >
                        <AppSelect
                          value={formGroupId}
                          onValueChange={(v) => {
                            setFormGroupId(v);
                            if (formErrors.group_id) {
                              setFormErrors((prev) => ({ ...prev, group_id: undefined }));
                            }
                          }}
                          options={groupOptions}
                        />
                      </FormFieldRow>
                    </div>
                  </div>

                  {/* 登录认证方式：与顶部连接协议统一采用一体式前缀标题 + 选项组 */}
                  <div className="space-y-3 border-t border-[hsl(var(--border))] pt-3.5">
                    <div className="inline-flex max-w-full flex-wrap items-stretch overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))]">
                      <span className="flex items-center border-r border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-3 text-xs font-medium text-[hsl(var(--foreground))]">
                        登录认证
                      </span>
                      <div className="flex flex-wrap items-center gap-0.5 p-1 text-xs">
                        {(
                          [
                            ['CREDENTIAL', '访问凭据（复用）'],
                            ['PASSWORD', '密码（主机专属）'],
                            ...(protocol === 'SSH'
                              ? ([['SSH_KEY', 'SSH 私钥（主机专属）']] as const)
                              : []),
                            ['NONE', '暂不配置'],
                          ] as const
                        ).map(([modeVal, label]) => (
                          <button
                            key={modeVal}
                            type="button"
                            onClick={() => {
                              setAuthMode(modeVal);
                              setFormErrors((prev) => ({
                                ...prev,
                                auth_account: undefined,
                                auth_credential: undefined,
                                auth_secret: undefined,
                              }));
                            }}
                            className={cn(
                              'rounded-[calc(var(--radius)-2px)] px-2.5 py-1 text-xs font-medium transition-colors',
                              authMode === modeVal
                                ? 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]'
                                : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted)/0.5)] hover:text-[hsl(var(--foreground))]',
                            )}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {authMode === 'CREDENTIAL' ? (
                      (() => {
                        const selectedCred = credentials.find((c) => c.id === authCredentialId);
                        const credDefaultUser = selectedCred?.login_username?.trim() ?? '';
                        const needUsernameInput = !credDefaultUser || overrideCredUsername;
                        return (
                          <div className="space-y-2.5">
                            <FormFieldRow
                              id="asset-inline-cred"
                              label="选择访问凭据（改凭据密码将自动同步所有引用主机）"
                              required
                              error={formErrors.auth_credential}
                            >
                              <AppSelect
                                value={authCredentialId}
                                onValueChange={handleSelectInlineCredential}
                                options={credOptions}
                                searchable
                                searchPlaceholder="输入凭据名称、账号或类型搜索..."
                                placeholder={
                                  credOptions.length > 0
                                    ? '选择托管凭据'
                                    : '暂无公共凭据，可切换为「密码/私钥（主机专属）」直接填写'
                                }
                              />
                            </FormFieldRow>
                            {credDefaultUser && !overrideCredUsername ? (
                              <div className="flex items-center justify-between rounded-[var(--radius)] bg-[hsl(var(--muted)/0.35)] px-3 py-1.5 text-xs">
                                <span className="text-[hsl(var(--muted-foreground))]">
                                  将直接使用该凭据的默认登录账号：
                                  <span className="ml-1 font-mono font-medium text-[hsl(var(--foreground))]">
                                    {credDefaultUser}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAuthAccountName(credDefaultUser);
                                    setOverrideCredUsername(true);
                                  }}
                                  className="text-[11px] text-[hsl(var(--primary))] hover:underline"
                                >
                                  单独覆盖账号
                                </button>
                              </div>
                            ) : null}
                            {needUsernameInput ? (
                              <FormFieldRow
                                id="asset-inline-acc"
                                label={
                                  credDefaultUser
                                    ? '覆盖登录用户名（留空或点恢复则使用凭据默认账号）'
                                    : '目标机登录用户名（该凭据未设默认用户名，请指定）'
                                }
                                required={!credDefaultUser}
                                error={formErrors.auth_account}
                              >
                                <div className="space-y-1">
                                  <UsernameQuickInput
                                    id="asset-inline-acc"
                                    invalid={Boolean(formErrors.auth_account)}
                                    value={authAccountName}
                                    onChange={(val) => {
                                      setAuthAccountName(val);
                                      if (formErrors.auth_account) {
                                        setFormErrors((prev) => ({
                                          ...prev,
                                          auth_account: undefined,
                                        }));
                                      }
                                    }}
                                  />
                                  {credDefaultUser ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAuthAccountName(credDefaultUser);
                                        setOverrideCredUsername(false);
                                      }}
                                      className="text-[11px] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]"
                                    >
                                      恢复使用凭据默认账号（{credDefaultUser}）
                                    </button>
                                  ) : null}
                                </div>
                              </FormFieldRow>
                            ) : null}
                          </div>
                        );
                      })()
                    ) : authMode === 'PASSWORD' ? (
                      <div className="space-y-3">
                        <FormFieldRow
                          id="asset-inline-acc"
                          label="登录用户名"
                          required
                          error={formErrors.auth_account}
                        >
                          <UsernameQuickInput
                            id="asset-inline-acc"
                            invalid={Boolean(formErrors.auth_account)}
                            value={authAccountName}
                            onChange={(val) => {
                              setAuthAccountName(val);
                              if (formErrors.auth_account) {
                                setFormErrors((prev) => ({ ...prev, auth_account: undefined }));
                              }
                            }}
                          />
                        </FormFieldRow>
                        <FormFieldRow
                          id="asset-inline-pwd"
                          label="登录密码（AES-256-GCM 加密随主机存储，删主机时自动销毁，不污染凭据保险箱）"
                          required={!(editingAssetId && editingOriginalAuthMode === 'PASSWORD')}
                          error={formErrors.auth_secret}
                        >
                          <Input
                            id="asset-inline-pwd"
                            type="password"
                            invalid={Boolean(formErrors.auth_secret)}
                            value={authSecret}
                            onChange={(e) => {
                              setAuthSecret(e.target.value);
                              if (formErrors.auth_secret) {
                                setFormErrors((prev) => ({ ...prev, auth_secret: undefined }));
                              }
                            }}
                            placeholder={
                              editingAssetId && editingOriginalAuthMode === 'PASSWORD'
                                ? '留空则保留当前已加密保存的密码不变'
                                : '请输入主机登录密码'
                            }
                          />
                        </FormFieldRow>
                      </div>
                    ) : authMode === 'SSH_KEY' ? (
                      <div className="space-y-3">
                        <FormFieldRow
                          id="asset-inline-acc"
                          label="登录用户名"
                          required
                          error={formErrors.auth_account}
                        >
                          <UsernameQuickInput
                            id="asset-inline-acc"
                            invalid={Boolean(formErrors.auth_account)}
                            value={authAccountName}
                            onChange={(val) => {
                              setAuthAccountName(val);
                              if (formErrors.auth_account) {
                                setFormErrors((prev) => ({ ...prev, auth_account: undefined }));
                              }
                            }}
                          />
                        </FormFieldRow>
                        <FormFieldRow
                          id="asset-inline-key"
                          label="SSH 私钥（主机专属加密存储，删主机时自动销毁）"
                          required={!(editingAssetId && editingOriginalAuthMode === 'SSH_KEY')}
                          error={formErrors.auth_secret}
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                                支持直接粘贴或从本地文件导入 PEM / OpenSSH 私钥
                              </span>
                              <input
                                ref={inlineKeyFileRef}
                                type="file"
                                accept=".pem,.key,.ppk,.txt,*"
                                className="hidden"
                                onChange={handleImportInlineKeyFile}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => inlineKeyFileRef.current?.click()}
                              >
                                <Upload className="h-3.5 w-3.5" />
                                导入私钥文件
                              </Button>
                            </div>
                            <textarea
                              id="asset-inline-key"
                              rows={3}
                              value={authSecret}
                              onChange={(e) => {
                                setAuthSecret(e.target.value);
                                if (formErrors.auth_secret) {
                                  setFormErrors((prev) => ({ ...prev, auth_secret: undefined }));
                                }
                              }}
                              placeholder={
                                editingAssetId && editingOriginalAuthMode === 'SSH_KEY'
                                  ? '留空则保留当前已加密保存的私钥不变'
                                  : '-----BEGIN OPENSSH PRIVATE KEY-----'
                              }
                              className={cn(
                                'w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent p-2 font-mono text-xs outline-none focus-visible:ring-1 focus-visible:ring-[hsl(var(--ring))]',
                                formErrors.auth_secret &&
                                'border-[hsl(var(--destructive))] focus-visible:ring-[hsl(var(--destructive))]',
                              )}
                            />
                          </div>
                        </FormFieldRow>
                        <FormFieldRow id="asset-inline-pass" label="私钥口令（无加密可留空）">
                          <Input
                            id="asset-inline-pass"
                            type="password"
                            value={authPassphrase}
                            onChange={(e) => setAuthPassphrase(e.target.value)}
                            placeholder="若私钥带有口令保护请填写"
                          />
                        </FormFieldRow>
                      </div>
                    ) : (
                      <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                        暂不修改或绑定主账号，后续可随时在资产列表点击「账号」按钮管理一个或多个登录账号。
                      </p>
                    )}
                  </div>

                  <FormFieldRow id="asset-remark" label="备注">
                    <textarea
                      id="asset-remark"
                      rows={2}
                      value={remark}
                      onChange={(e) => setRemark(e.target.value)}
                      placeholder="可选，记录业务用途、责任人或机房位置..."
                      className="w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent px-3 py-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-[hsl(var(--ring))]"
                    />
                  </FormFieldRow>

                  <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                    {protocol === 'RDP'
                      ? '可在左侧「安全与域 / 显示与画质 / 音频与控制台」按需覆盖全局 RDP 默认参数；剪贴板、文件传输与只读权限由「访问授权」策略统一控制。'
                      : protocol === 'VNC'
                        ? 'VNC 通过 guacd 代理接入，自动支持录屏回放与实时只读监看；可在左侧「显示设置」调整色深、光标与红蓝通道反转。'
                        : protocol === 'TELNET'
                          ? 'Telnet 通过 guacd 代理接入，自动支持录屏回放与实时监看；可在左侧「终端设置」配置登录提示正则与配色。'
                          : 'SSH 终端的外观与交互参数默认继承「系统设置 → SSH 终端」，支持在终端工具栏实时微调。'}
                  </p>
                </div>
              ) : formSection === 'rdp_security' ? (
                <div className="space-y-4">
                  <p className="text-xs text-[hsl(var(--muted-foreground))]">
                    仅覆盖当前 Windows 主机的连接认证参数，未修改项自动继承系统全局设置。
                  </p>
                  <FormFieldRow id="asset-rdp-security" label="安全模式">
                    <AppSelect
                      value={rdpSecurity}
                      onValueChange={setRdpSecurity}
                      options={RDP_SECURITY_OVERRIDE_OPTIONS}
                    />
                  </FormFieldRow>
                  <FormFieldRow id="asset-rdp-cert" label="忽略证书校验">
                    <AppSelect
                      value={rdpIgnoreCert}
                      onValueChange={setRdpIgnoreCert}
                      options={RDP_TRISTATE_OPTIONS}
                    />
                  </FormFieldRow>
                  <FormFieldRow id="asset-rdp-domain" label="AD 域（Domain）">
                    <Input
                      id="asset-rdp-domain"
                      value={rdpDomain}
                      onChange={(e) => setRdpDomain(e.target.value)}
                      placeholder="可选，非域环境留空，如 CORP"
                    />
                  </FormFieldRow>
                </div>
              ) : formSection === 'rdp_display' ? (
                <div className="space-y-4">
                  <p className="text-xs text-[hsl(var(--muted-foreground))]">
                    按需覆盖当前主机的色彩深度、字体平滑与桌面壁纸设置。
                  </p>
                  <FormFieldRow id="asset-rdp-color" label="色彩深度">
                    <AppSelect
                      value={rdpColorDepth}
                      onValueChange={setRdpColorDepth}
                      options={RDP_COLOR_DEPTH_OVERRIDE_OPTIONS}
                    />
                  </FormFieldRow>
                  <FormFieldRow id="asset-rdp-font" label="字体平滑（ClearType）">
                    <AppSelect
                      value={rdpFontSmoothing}
                      onValueChange={setRdpFontSmoothing}
                      options={RDP_TRISTATE_OPTIONS}
                    />
                  </FormFieldRow>
                  <FormFieldRow id="asset-rdp-wallpaper" label="桌面壁纸">
                    <AppSelect
                      value={rdpWallpaper}
                      onValueChange={setRdpWallpaper}
                      options={RDP_TRISTATE_OPTIONS}
                    />
                  </FormFieldRow>
                </div>
              ) : formSection === 'vnc_display' ? (
                <div className="space-y-4">
                  <p className="text-xs text-[hsl(var(--muted-foreground))]">
                    配置 VNC 远程桌面的色彩深度、光标渲染与兼容性选项。
                  </p>
                  <FormFieldRow id="asset-vnc-color" label="色彩深度">
                    <AppSelect
                      value={vncColorDepth}
                      onValueChange={setVncColorDepth}
                      options={RDP_COLOR_DEPTH_OVERRIDE_OPTIONS}
                    />
                  </FormFieldRow>
                  <FormFieldRow id="asset-vnc-cursor" label="鼠标光标模式">
                    <AppSelect
                      value={vncCursor}
                      onValueChange={setVncCursor}
                      options={VNC_CURSOR_OPTIONS}
                    />
                  </FormFieldRow>
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={vncSwapRedBlue}
                      onChange={(e) => setVncSwapRedBlue(e.target.checked)}
                      className="h-4 w-4 accent-[hsl(var(--primary))]"
                    />
                    <span>红蓝通道反转（swap-red-blue，修复部分 VNC 偏色）</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={vncReadOnly}
                      onChange={(e) => setVncReadOnly(e.target.checked)}
                      className="h-4 w-4 accent-[hsl(var(--primary))]"
                    />
                    <span>仅允许只读观看（禁止键鼠操作）</span>
                  </label>
                </div>
              ) : formSection === 'telnet_terminal' ? (
                <div className="space-y-4">
                  <p className="text-xs text-[hsl(var(--muted-foreground))]">
                    配置 Telnet 自动代填匹配正则与终端配色字号（留空则走默认交互登录）。
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <FormFieldRow id="asset-telnet-color" label="终端配色">
                      <AppSelect
                        value={telnetColorScheme}
                        onValueChange={setTelnetColorScheme}
                        options={TELNET_COLOR_SCHEME_OPTIONS}
                      />
                    </FormFieldRow>
                    <FormFieldRow id="asset-telnet-font" label="字体大小">
                      <AppSelect
                        value={telnetFontSize}
                        onValueChange={setTelnetFontSize}
                        options={TERMINAL_FONT_SIZE_OPTIONS}
                      />
                    </FormFieldRow>
                  </div>
                  <FormFieldRow id="asset-telnet-user-re" label="用户名提示正则（username-regex）">
                    <Input
                      id="asset-telnet-user-re"
                      value={telnetUserRegex}
                      onChange={(e) => setTelnetUserRegex(e.target.value)}
                      placeholder="可选，如 login:|Username:"
                    />
                  </FormFieldRow>
                  <FormFieldRow id="asset-telnet-pwd-re" label="密码提示正则（password-regex）">
                    <Input
                      id="asset-telnet-pwd-re"
                      value={telnetPwdRegex}
                      onChange={(e) => setTelnetPwdRegex(e.target.value)}
                      placeholder="可选，如 Password:"
                    />
                  </FormFieldRow>
                </div>
              ) : (
                <div className="space-y-4">
                  <p className="text-xs text-[hsl(var(--muted-foreground))]">
                    配置音频回传与管理员控制台模式。
                  </p>
                  <FormFieldRow id="asset-rdp-audio" label="禁用远端音频输出">
                    <AppSelect
                      value={rdpDisableAudio}
                      onValueChange={setRdpDisableAudio}
                      options={RDP_TRISTATE_OPTIONS}
                    />
                  </FormFieldRow>
                  <label className="flex cursor-pointer items-center gap-2 pt-2 text-xs">
                    <input
                      type="checkbox"
                      checked={rdpConsole}
                      onChange={(e) => setRdpConsole(e.target.checked)}
                      className="h-4 w-4 accent-[hsl(var(--primary))]"
                    />
                    <span>启用管理员控制台模式（等同 mstsc /admin）</span>
                  </label>
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            {cloneSourceName && !editingAssetId ? (
              <Button
                variant="outline"
                onClick={() => handleSubmitAsset(true)}
                disabled={saveAssetMut.isPending}
              >
                <Copy className="h-3.5 w-3.5" />
                {saveAssetMut.isPending ? '保存中...' : '保存并继续复制'}
              </Button>
            ) : null}
            <Button onClick={() => handleSubmitAsset(false)} disabled={saveAssetMut.isPending}>
              {saveAssetMut.isPending ? '保存中...' : '保存'}
            </Button>
          </div>
        </div>
      </AppDialog>

      <AssetGroupManagerDialog
        open={groupDialogOpen}
        onOpenChange={setGroupDialogOpen}
        groups={groups}
        canCreate={canCreateGroup}
        canUpdate={canUpdateGroup}
        canDelete={canDeleteGroup}
        onDeletedGroup={(deletedId) => {
          if (selectedGroupId === deletedId) {
            setSelectedGroupId('ALL');
          }
        }}
      />

      <AssetImportCsvDialog
        open={csvOpen}
        onOpenChange={setCsvOpen}
        groupOptions={groupOptions}
        defaultGroupId={resolveDefaultGroupId()}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteAssetTarget)}
        onOpenChange={(open) => !open && setDeleteAssetTarget(null)}
        title="删除主机资产"
        targetName={deleteAssetTarget?.asset_name ?? ''}
        impactSummary="删除后将同时清理该资产绑定的登录账号与收藏记录。"
        loading={deleteAssetMut.isPending}
        onConfirm={() => deleteAssetTarget && deleteAssetMut.mutate(deleteAssetTarget.id)}
      />

      <AssetAccountsDialog
        asset={accountsAsset}
        onClose={() => setAccountsAsset(null)}
        credentials={credentials}
        canUpdate={canUpdateAsset}
      />

      <AssetDetailDrawer
        asset={detailAsset}
        groupName={detailAsset ? (groupNameMap.get(detailAsset.group_id) ?? '默认分组') : ''}
        credNameMap={credNameMap}
        onClose={() => setDetailAsset(null)}
        onTestConnectivity={(id) => testAssetMut.mutate(id)}
        onManageAccounts={(a) => {
          const full = assets.find((x) => x.id === a.id);
          if (full) {
            setAccountsAsset(full);
          }
        }}
        onQuickAuthorize={(a) => {
          setQuickPolicyPreset({
            assetId: a.id,
            defaultPolicyName: `${a.asset_name}-访问授权`,
            defaultAccount: a.endpoints.some((e) => e.protocol === 'RDP') ? 'Administrator' : 'root',
          });
        }}
      />

      <QuickPolicyModal
        open={Boolean(quickPolicyPreset)}
        onOpenChange={(open) => !open && setQuickPolicyPreset(null)}
        preset={quickPolicyPreset ?? undefined}
      />

      <MoveAssetsGroupDialog
        open={moveDialogOpen}
        onOpenChange={setMoveDialogOpen}
        selectedCount={selectedAssetIds.length}
        groups={groups}
        groupPathLabelMap={groupPathLabelMap}
        initialGroupId={selectedGroupId}
        submitting={batchMoveGroupMut.isPending}
        onConfirm={(groupId) =>
          batchMoveGroupMut.mutate({ assetIds: selectedAssetIds, groupId })
        }
      />
    </div>
  );
}

