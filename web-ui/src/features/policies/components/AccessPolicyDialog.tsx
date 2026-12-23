import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  FolderTree,
  Plus,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AppDialog } from '@/shared/components/AppDialog';
import { AssetIcon } from '@/shared/components/AssetIcon';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { FIELD_ERROR_CLASS, Input } from '@/shared/components/Input';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { toggleId } from '@/shared/utils/collection';
import { buildTree, collectSubtreeIds, flattenTree } from '@/shared/utils/tree';

function toLocalDateTimeInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface PolicyCapabilities {
  ssh_shell: boolean;
  sftp_upload: boolean;
  sftp_download: boolean;
  sftp_delete_rename: boolean;
  max_transfer_file_bytes: number;
  ssh_port_forwarding: boolean;
  rdp_clipboard_up: boolean;
  rdp_clipboard_down: boolean;
  rdp_file_upload: boolean;
  rdp_file_download: boolean;
  rdp_readonly_input: boolean;
}

export interface AccessPolicyRecord {
  id: string;
  policy_name: string;
  subject_user_ids: string[];
  subject_group_ids: string[];
  subject_dept_ids: string[];
  target_asset_ids: string[];
  target_asset_group_ids: string[];
  allowed_account_names: string[];
  capabilities: PolicyCapabilities;
  cmd_rule_group_ids: string[];
  valid_from?: string | null;
  valid_until: string | null;
  is_enabled: boolean;
}

export interface PolicyUserOption {
  id: string;
  username: string;
  display_name?: string;
}

export interface PolicyGroupOption {
  id: string;
  group_name: string;
}

export interface PolicyDeptOption {
  id: string;
  parent_id: string | null;
  dept_name: string;
}

export interface PolicyAssetOption {
  id: string;
  group_id: string;
  os_type: string;
  asset_name: string;
  address: string;
  bound_account_names?: string[];
}

export interface PolicyAssetGroupOption {
  id: string;
  parent_id: string | null;
  group_name: string;
}

export interface PolicyCmdGroupOption {
  id: string;
  rule_group_name: string;
  scope_mode?: string;
  is_enabled?: boolean;
  rule_count: number;
}

export interface AccessPolicyPreset {
  userId?: string;
  groupId?: string;
  deptId?: string;
  assetId?: string;
  defaultPolicyName?: string;
}

export interface AccessPolicyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingPolicy: AccessPolicyRecord | null;
  preset?: AccessPolicyPreset;
  users: PolicyUserOption[];
  userGroups: PolicyGroupOption[];
  depts: PolicyDeptOption[];
  assets: PolicyAssetOption[];
  assetGroups: PolicyAssetGroupOption[];
  cmdGroups: PolicyCmdGroupOption[];
}

type SectionKey = 'subjects' | 'targets' | 'permissions';

const DEFAULT_MAX_TRANSFER_BYTES = 524_288_000;

function toggleAllIds(current: string[], visibleIds: string[]): string[] {
  if (visibleIds.length === 0) return current;
  const allSelected = visibleIds.every((id) => current.includes(id));
  if (allSelected) {
    const visibleSet = new Set(visibleIds);
    return current.filter((id) => !visibleSet.has(id));
  }
  const merged = new Set(current);
  for (const id of visibleIds) merged.add(id);
  return Array.from(merged);
}

export function AccessPolicyDialog({
  open,
  onOpenChange,
  editingPolicy,
  preset,
  users,
  userGroups,
  depts,
  assets,
  assetGroups,
  cmdGroups,
}: AccessPolicyDialogProps) {
  const queryClient = useQueryClient();

  const [section, setSection] = React.useState<SectionKey>('subjects');
  const [policyName, setPolicyName] = React.useState('');
  const [selectedUserIds, setSelectedUserIds] = React.useState<string[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = React.useState<string[]>([]);
  const [selectedDeptIds, setSelectedDeptIds] = React.useState<string[]>([]);
  const [selectedAssetIds, setSelectedAssetIds] = React.useState<string[]>([]);
  const [selectedAssetGroupIds, setSelectedAssetGroupIds] = React.useState<string[]>([]);

  const [accountScope, setAccountScope] = React.useState<'ALL' | 'SPECIFIC'>('ALL');
  const [selectedAccountNames, setSelectedAccountNames] = React.useState<string[]>([]);
  const [customAccountInput, setCustomAccountInput] = React.useState('');

  const [sshShell, setSshShell] = React.useState(true);
  const [sshPortForwarding, setSshPortForwarding] = React.useState(false);
  const [maxTransferMb, setMaxTransferMb] = React.useState(
    Math.round(DEFAULT_MAX_TRANSFER_BYTES / (1024 * 1024)),
  );
  const [validUntil, setValidUntil] = React.useState('');
  const [sftpUpload, setSftpUpload] = React.useState(true);
  const [sftpDownload, setSftpDownload] = React.useState(true);
  const [sftpDelete, setSftpDelete] = React.useState(false);
  const [rdpClipUp, setRdpClipUp] = React.useState(true);
  const [rdpClipDown, setRdpClipDown] = React.useState(true);
  const [rdpFileUp, setRdpFileUp] = React.useState(false);
  const [rdpFileDown, setRdpFileDown] = React.useState(false);
  const [rdpReadonly, setRdpReadonly] = React.useState(false);
  const [selectedCmdGroupIds, setSelectedCmdGroupIds] = React.useState<string[]>([]);

  const [subjectTab, setSubjectTab] = React.useState<'users' | 'groups' | 'depts'>('users');
  const [subjectSearch, setSubjectSearch] = React.useState('');
  const [targetTab, setTargetTab] = React.useState<'assets' | 'groups'>('assets');
  const [targetSearch, setTargetSearch] = React.useState('');

  const [errors, setErrors] = React.useState<{
    policyName?: string;
    subjects?: string;
    targets?: string;
    accounts?: string;
  }>({});

  React.useEffect(() => {
    if (!open) return;
    setSubjectSearch('');
    setTargetSearch('');
    setCustomAccountInput('');
    setErrors({});
    if (editingPolicy) {
      setSection('subjects');
      setPolicyName(editingPolicy.policy_name);
      setSelectedUserIds(editingPolicy.subject_user_ids);
      setSelectedGroupIds(editingPolicy.subject_group_ids);
      setSelectedDeptIds(editingPolicy.subject_dept_ids);
      setSelectedAssetIds(editingPolicy.target_asset_ids);
      setSelectedAssetGroupIds(editingPolicy.target_asset_group_ids);
      setSubjectTab(
        editingPolicy.subject_user_ids.length > 0
          ? 'users'
          : editingPolicy.subject_group_ids.length > 0
            ? 'groups'
            : 'depts',
      );
      setTargetTab(editingPolicy.target_asset_ids.length > 0 ? 'assets' : 'groups');
      const isAll =
        editingPolicy.allowed_account_names.length === 0 ||
        editingPolicy.allowed_account_names.includes('*');
      setAccountScope(isAll ? 'ALL' : 'SPECIFIC');
      setSelectedAccountNames(
        isAll ? [] : editingPolicy.allowed_account_names.filter((n) => n && n !== '*'),
      );
      setSshShell(editingPolicy.capabilities.ssh_shell);
      setSshPortForwarding(editingPolicy.capabilities.ssh_port_forwarding);
      setMaxTransferMb(
        Math.max(
          1,
          Math.round(
            (editingPolicy.capabilities.max_transfer_file_bytes || DEFAULT_MAX_TRANSFER_BYTES) /
              (1024 * 1024),
          ),
        ),
      );
      setValidUntil(toLocalDateTimeInputValue(editingPolicy.valid_until));
      setSftpUpload(editingPolicy.capabilities.sftp_upload);
      setSftpDownload(editingPolicy.capabilities.sftp_download);
      setSftpDelete(editingPolicy.capabilities.sftp_delete_rename);
      setRdpClipUp(editingPolicy.capabilities.rdp_clipboard_up);
      setRdpClipDown(editingPolicy.capabilities.rdp_clipboard_down);
      setRdpFileUp(editingPolicy.capabilities.rdp_file_upload);
      setRdpFileDown(editingPolicy.capabilities.rdp_file_download);
      setRdpReadonly(editingPolicy.capabilities.rdp_readonly_input);
      setSelectedCmdGroupIds(editingPolicy.cmd_rule_group_ids);
    } else {
      // 从用户/用户组入口点快捷授权时，如果已预填主体，直接切到「目标主机」省一次点击
      const hasPresetSubject = Boolean(preset?.userId || preset?.groupId || preset?.deptId);
      setSection(hasPresetSubject && preset?.defaultPolicyName ? 'targets' : 'subjects');
      setPolicyName(preset?.defaultPolicyName ?? '');
      setSelectedUserIds(preset?.userId ? [preset.userId] : []);
      setSelectedGroupIds(preset?.groupId ? [preset.groupId] : []);
      setSelectedDeptIds(preset?.deptId ? [preset.deptId] : []);
      setSelectedAssetIds(preset?.assetId ? [preset.assetId] : []);
      setSelectedAssetGroupIds([]);
      setSubjectTab(preset?.groupId ? 'groups' : preset?.deptId ? 'depts' : 'users');
      setTargetTab('assets');
      setAccountScope('ALL');
      setSelectedAccountNames([]);
      setSshShell(true);
      setSshPortForwarding(false);
      setMaxTransferMb(Math.round(DEFAULT_MAX_TRANSFER_BYTES / (1024 * 1024)));
      setValidUntil('');
      setSftpUpload(true);
      setSftpDownload(true);
      setSftpDelete(false);
      setRdpClipUp(true);
      setRdpClipDown(true);
      setRdpFileUp(false);
      setRdpFileDown(false);
      setRdpReadonly(false);
      setSelectedCmdGroupIds([]);
    }
  }, [open, editingPolicy, preset]);

  const userNameMap = React.useMemo(() => new Map(users.map((u) => [u.id, u.username])), [users]);
  const groupNameMap = React.useMemo(
    () => new Map(userGroups.map((g) => [g.id, g.group_name])),
    [userGroups],
  );
  const deptNameMap = React.useMemo(() => new Map(depts.map((d) => [d.id, d.dept_name])), [depts]);
  const assetNameMap = React.useMemo(
    () => new Map(assets.map((a) => [a.id, a.asset_name])),
    [assets],
  );
  const assetGroupNameMap = React.useMemo(
    () => new Map(assetGroups.map((g) => [g.id, g.group_name])),
    [assetGroups],
  );

  const flatDepts = React.useMemo(() => flattenTree(buildTree(depts)), [depts]);
  const flatAssetGroups = React.useMemo(() => flattenTree(buildTree(assetGroups)), [assetGroups]);

  const discoveredAccountNames = React.useMemo(() => {
    const coveredGroupIds = new Set<string>();
    for (const gid of selectedAssetGroupIds) {
      for (const id of collectSubtreeIds(assetGroups, gid)) {
        coveredGroupIds.add(id);
      }
    }
    const coveredAssetIds = new Set(selectedAssetIds);
    const names = new Set<string>();
    for (const asset of assets) {
      if (coveredAssetIds.has(asset.id) || coveredGroupIds.has(asset.group_id)) {
        for (const acc of asset.bound_account_names ?? []) {
          if (acc) names.add(acc);
        }
      }
    }
    return Array.from(names).sort();
  }, [assets, assetGroups, selectedAssetIds, selectedAssetGroupIds]);

  const globalCmdGroups = React.useMemo(
    () => cmdGroups.filter((g) => g.scope_mode === 'GLOBAL' && g.is_enabled !== false),
    [cmdGroups],
  );
  const policyCmdGroups = React.useMemo(
    () => cmdGroups.filter((g) => g.scope_mode !== 'GLOBAL'),
    [cmdGroups],
  );

  const subQ = subjectSearch.trim().toLowerCase();
  const filteredUsers = React.useMemo(
    () =>
      users.filter(
        (u) =>
          !subQ ||
          u.username.toLowerCase().includes(subQ) ||
          (u.display_name ?? '').toLowerCase().includes(subQ),
      ),
    [users, subQ],
  );
  const filteredGroups = React.useMemo(
    () => userGroups.filter((g) => !subQ || g.group_name.toLowerCase().includes(subQ)),
    [userGroups, subQ],
  );
  const filteredDepts = React.useMemo(
    () => flatDepts.filter((d) => !subQ || d.item.dept_name.toLowerCase().includes(subQ)),
    [flatDepts, subQ],
  );

  const tgtQ = targetSearch.trim().toLowerCase();
  const filteredAssets = React.useMemo(
    () =>
      assets.filter(
        (a) =>
          !tgtQ ||
          a.asset_name.toLowerCase().includes(tgtQ) ||
          a.address.toLowerCase().includes(tgtQ),
      ),
    [assets, tgtQ],
  );
  const filteredAssetGroups = React.useMemo(
    () => flatAssetGroups.filter((g) => !tgtQ || g.item.group_name.toLowerCase().includes(tgtQ)),
    [flatAssetGroups, tgtQ],
  );

  const saveMut = useMutation({
    mutationFn: () => {
      const allowedAccountNames = accountScope === 'ALL' ? ['*'] : selectedAccountNames;
      const body = {
        policy_name: policyName.trim(),
        subject_user_ids: selectedUserIds,
        subject_group_ids: selectedGroupIds,
        subject_dept_ids: selectedDeptIds,
        target_asset_ids: selectedAssetIds,
        target_asset_group_ids: selectedAssetGroupIds,
        allowed_account_names: allowedAccountNames,
        capabilities: {
          ssh_shell: sshShell,
          sftp_upload: sftpUpload,
          sftp_download: sftpDownload,
          sftp_delete_rename: sftpDelete,
          max_transfer_file_bytes: Math.max(1, maxTransferMb) * 1024 * 1024,
          ssh_port_forwarding: sshPortForwarding,
          rdp_clipboard_up: rdpClipUp,
          rdp_clipboard_down: rdpClipDown,
          rdp_file_upload: rdpFileUp,
          rdp_file_download: rdpFileDown,
          rdp_readonly_input: rdpReadonly,
        },
        valid_from: editingPolicy?.valid_from ?? null,
        valid_until: validUntil ? new Date(validUntil).toISOString() : null,
        cmd_rule_group_ids: selectedCmdGroupIds.filter((id) =>
          policyCmdGroups.some((g) => g.id === id),
        ),
      };
      if (editingPolicy) {
        return apiRequest(`/policies/access/${editingPolicy.id}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
      }
      return apiRequest('/policies/access', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      toast.success(editingPolicy ? '访问授权已更新' : '访问授权已创建');
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: ['policies'] });
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['iam'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存访问授权失败'),
  });

  const handleAddCustomAccount = () => {
    const val = customAccountInput.trim();
    if (!val) return;
    if (!selectedAccountNames.includes(val)) {
      setSelectedAccountNames((prev) => [...prev, val]);
    }
    setCustomAccountInput('');
    if (errors.accounts) setErrors((prev) => ({ ...prev, accounts: undefined }));
  };

  const applyPreset = (mode: 'normal' | 'readonly') => {
    if (mode === 'readonly') {
      setSftpUpload(false);
      setSftpDownload(true);
      setSftpDelete(false);
      setRdpClipUp(false);
      setRdpClipDown(false);
      setRdpFileUp(false);
      setRdpFileDown(false);
      setRdpReadonly(true);
    } else {
      setSshShell(true);
      setSshPortForwarding(false);
      setMaxTransferMb(Math.round(DEFAULT_MAX_TRANSFER_BYTES / (1024 * 1024)));
      setValidUntil('');
      setSftpUpload(true);
      setSftpDownload(true);
      setSftpDelete(false);
      setRdpClipUp(true);
      setRdpClipDown(true);
      setRdpFileUp(false);
      setRdpFileDown(false);
      setRdpReadonly(false);
    }
  };

  const handleSubmit = () => {
    const nextErrors: {
      policyName?: string;
      subjects?: string;
      targets?: string;
      accounts?: string;
    } = {};
    if (!policyName.trim()) {
      nextErrors.policyName = '请输入授权名称';
    }
    if (
      selectedUserIds.length === 0 &&
      selectedGroupIds.length === 0 &&
      selectedDeptIds.length === 0
    ) {
      nextErrors.subjects = '请至少选择 1 个用户、用户组或部门';
    }
    if (selectedAssetIds.length === 0 && selectedAssetGroupIds.length === 0) {
      nextErrors.targets = '请至少选择 1 台主机资产或资产分组';
    }
    if (accountScope === 'SPECIFIC' && selectedAccountNames.length === 0) {
      nextErrors.accounts = '请至少勾选或添加 1 个允许登录的账号名';
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      // 自动跳到首个报错的分区，确保红框立刻可见
      if (nextErrors.policyName || nextErrors.subjects) {
        setSection('subjects');
      } else if (nextErrors.targets || nextErrors.accounts) {
        setSection('targets');
      }
      return;
    }
    setErrors({});
    saveMut.mutate();
  };

  const subjectCount = selectedUserIds.length + selectedGroupIds.length + selectedDeptIds.length;
  const targetCount = selectedAssetIds.length + selectedAssetGroupIds.length;
  const enabledCapCount = [
    sftpUpload,
    sftpDownload,
    sftpDelete,
    rdpClipUp,
    rdpClipDown,
    rdpFileUp,
    rdpFileDown,
    rdpReadonly,
  ].filter(Boolean).length;

  const subjectLabels = [
    ...selectedDeptIds.map((id) => `部门:${deptNameMap.get(id) ?? '未知'}`),
    ...selectedGroupIds.map((id) => `组:${groupNameMap.get(id) ?? '未知'}`),
    ...selectedUserIds.map((id) => userNameMap.get(id) ?? '未知'),
  ];
  const targetLabels = [
    ...selectedAssetGroupIds.map((id) => `分组:${assetGroupNameMap.get(id) ?? '未知'}`),
    ...selectedAssetIds.map((id) => assetNameMap.get(id) ?? '未知'),
  ];

  const summarize = (arr: string[], empty: string) =>
    arr.length === 0
      ? empty
      : arr.length <= 2
        ? arr.join('、')
        : `${arr.slice(0, 2).join('、')} 等${arr.length}项`;

  const navItems: Array<{
    key: SectionKey;
    label: string;
    sub: string;
    icon: React.ReactNode;
    count?: number;
    hasError?: boolean;
  }> = [
    {
      key: 'subjects',
      label: '名称与授权对象',
      sub: '谁可以访问',
      icon: <Users className="h-4 w-4" />,
      count: subjectCount,
      hasError: Boolean(errors.policyName || errors.subjects),
    },
    {
      key: 'targets',
      label: '目标主机与账号',
      sub: '连哪台、用谁登',
      icon: <Server className="h-4 w-4" />,
      count: targetCount,
      hasError: Boolean(errors.targets || errors.accounts),
    },
    {
      key: 'permissions',
      label: '操作权限与管控',
      sub: '传文件与高危命令',
      icon: <Shield className="h-4 w-4" />,
      count: enabledCapCount,
    },
  ];

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editingPolicy ? '编辑访问授权' : '新建访问授权'}
      description="配置用户/组/部门对目标主机的访问通行证与操作红线"
      size="LG"
      bodyClassName="p-0 overflow-hidden"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 truncate text-xs text-[hsl(var(--muted-foreground))]">
            <span className="font-medium text-[hsl(var(--foreground))]">
              {summarize(subjectLabels, '未选对象')}
            </span>
            <span className="mx-1.5">→</span>
            <span className="font-medium text-[hsl(var(--foreground))]">
              {summarize(targetLabels, '未选主机')}
            </span>
            <span className="mx-1.5">·</span>
            <span>
              {accountScope === 'ALL'
                ? '全部已绑定账号'
                : summarize(selectedAccountNames, '未选账号')}
            </span>
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="button" onClick={handleSubmit} disabled={saveMut.isPending}>
              {saveMut.isPending ? '保存中...' : '保存授权'}
            </Button>
          </div>
        </div>
      }
    >
      {/* 固定高度左右分栏主体：左侧导航，右侧独立滚动，彻底告别整页乱滚 */}
      <div className="grid h-[470px] grid-cols-[196px_1fr] overflow-hidden">
        {/* 左侧步骤导航 */}
        <nav className="flex flex-col gap-1 border-r border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.22)] p-3">
          {navItems.map((item) => {
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSection(item.key)}
                className={cn(
                  'flex items-start gap-2.5 rounded-[var(--radius)] px-3 py-2.5 text-left transition-colors',
                  active
                    ? 'bg-[hsl(var(--background))] text-[hsl(var(--primary))] shadow-xs ring-1 ring-[hsl(var(--border))]'
                    : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted)/0.6)] hover:text-[hsl(var(--foreground))]',
                )}
              >
                <span className="mt-0.5 shrink-0">{item.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-xs font-medium">{item.label}</span>
                    {item.hasError ? (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[hsl(var(--destructive))]" />
                    ) : item.count !== undefined && item.count > 0 ? (
                      <span
                        className={cn(
                          'rounded-full px-1.5 py-0.2 text-[10px] tabular-nums',
                          active
                            ? 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]'
                            : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
                        )}
                      >
                        {item.count}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] opacity-75">{item.sub}</p>
                </div>
              </button>
            );
          })}
        </nav>

        {/* 右侧专注内容区 */}
        <div className="min-w-0 overflow-y-auto px-6 py-5">
          {section === 'subjects' ? (
            <div className="space-y-5">
              <FormFieldRow id="pol-name" label="授权名称" required error={errors.policyName}>
                <Input
                  id="pol-name"
                  invalid={Boolean(errors.policyName)}
                  value={policyName}
                  onChange={(e) => {
                    setPolicyName(e.target.value);
                    if (errors.policyName) {
                      setErrors((prev) => ({ ...prev, policyName: undefined }));
                    }
                  }}
                  placeholder="例如：研发部测试环境日常运维授权"
                />
              </FormFieldRow>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium">
                    授权给谁（用户 / 用户组 / 部门，任一命中即生效）
                    <span className="ml-0.5 text-[hsl(var(--destructive))]">*</span>
                  </label>
                  <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                    已选 {subjectCount} 项
                  </span>
                </div>

                {/* 已选标签条 */}
                {subjectCount > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedDeptIds.map((id) => (
                      <span
                        key={`d-${id}`}
                        className="inline-flex items-center gap-1 rounded bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px]"
                      >
                        部门: {deptNameMap.get(id) ?? '未知'}
                        <button
                          type="button"
                          onClick={() => setSelectedDeptIds((prev) => prev.filter((x) => x !== id))}
                          className="opacity-65 hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    {selectedGroupIds.map((id) => (
                      <span
                        key={`g-${id}`}
                        className="inline-flex items-center gap-1 rounded bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px]"
                      >
                        组: {groupNameMap.get(id) ?? '未知'}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedGroupIds((prev) => prev.filter((x) => x !== id))
                          }
                          className="opacity-65 hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    {selectedUserIds.map((id) => (
                      <span
                        key={`u-${id}`}
                        className="inline-flex items-center gap-1 rounded bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 text-[11px] text-[hsl(var(--primary))]"
                      >
                        {userNameMap.get(id) ?? '未知'}
                        <button
                          type="button"
                          onClick={() => setSelectedUserIds((prev) => prev.filter((x) => x !== id))}
                          className="opacity-70 hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* 扁平 Tab + 搜索（无框套框） */}
                <div
                  className={cn(
                    'flex items-center justify-between gap-2 border-b border-[hsl(var(--border))] pb-2',
                    errors.subjects && 'border-[hsl(var(--destructive))]',
                  )}
                >
                  <div className="flex items-center gap-4 text-xs">
                    {(
                      [
                        ['users', '指定用户', selectedUserIds.length, users.length],
                        ['groups', '用户组', selectedGroupIds.length, userGroups.length],
                        ['depts', '部门', selectedDeptIds.length, depts.length],
                      ] as const
                    ).map(([key, label, selectedCount, totalCount]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setSubjectTab(key)}
                        className={cn(
                          '-mb-[9px] inline-flex items-center gap-1.5 border-b-2 pb-2 font-medium transition-colors',
                          subjectTab === key
                            ? 'border-[hsl(var(--primary))] text-[hsl(var(--primary))]'
                            : 'border-transparent text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                        )}
                      >
                        <span>{label}</span>
                        <span
                          className={cn(
                            'rounded-full px-1.5 py-0.5 font-mono text-[10.5px] leading-none',
                            selectedCount > 0
                              ? 'bg-[hsl(var(--primary)/0.14)] font-semibold text-[hsl(var(--primary))]'
                              : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
                          )}
                          data-tooltip={`已选 ${selectedCount} 项，共 ${totalCount} 项可选`}
                        >
                          {selectedCount}/{totalCount}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    {(() => {
                      const visibleIds =
                        subjectTab === 'users'
                          ? filteredUsers.map((u) => u.id)
                          : subjectTab === 'groups'
                            ? filteredGroups.map((g) => g.id)
                            : filteredDepts.map((d) => d.item.id);
                      const currentIds =
                        subjectTab === 'users'
                          ? selectedUserIds
                          : subjectTab === 'groups'
                            ? selectedGroupIds
                            : selectedDeptIds;
                      const allChecked =
                        visibleIds.length > 0 && visibleIds.every((id) => currentIds.includes(id));
                      return visibleIds.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (subjectTab === 'users') {
                              setSelectedUserIds((prev) => toggleAllIds(prev, visibleIds));
                            } else if (subjectTab === 'groups') {
                              setSelectedGroupIds((prev) => toggleAllIds(prev, visibleIds));
                            } else {
                              setSelectedDeptIds((prev) => toggleAllIds(prev, visibleIds));
                            }
                            if (errors.subjects) {
                              setErrors((prev) => ({ ...prev, subjects: undefined }));
                            }
                          }}
                          className="shrink-0 rounded px-2 py-1 text-[11px] font-medium text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.08)]"
                        >
                          {allChecked ? '取消全选' : '全选'}
                        </button>
                      ) : null;
                    })()}
                    <div className="relative w-40">
                      <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
                      <input
                        value={subjectSearch}
                        onChange={(e) => setSubjectSearch(e.target.value)}
                        placeholder="筛选..."
                        className="h-7 w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent pl-7 pr-2 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[hsl(var(--primary))]"
                      />
                    </div>
                  </div>
                </div>

                {/* 清爽扁平勾选列表：用户与用户组双列排布，部门保留树形单列 */}
                <div className="text-xs">
                  {subjectTab === 'users' ? (
                    filteredUsers.length === 0 ? (
                      <p className="py-6 text-center text-[hsl(var(--muted-foreground))]">
                        无匹配用户
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-x-3">
                        {filteredUsers.map((u) => {
                          const checked = selectedUserIds.includes(u.id);
                          return (
                            <label
                              key={u.id}
                              className={cn(
                                'flex min-w-0 cursor-pointer items-center justify-between gap-2 border-b border-[hsl(var(--border)/0.55)] px-2 py-2 transition-colors',
                                checked
                                  ? 'bg-[hsl(var(--primary)/0.06)]'
                                  : 'hover:bg-[hsl(var(--muted)/0.4)]',
                              )}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    setSelectedUserIds((prev) => toggleId(prev, u.id));
                                    if (errors.subjects) {
                                      setErrors((prev) => ({ ...prev, subjects: undefined }));
                                    }
                                  }}
                                  className="shrink-0 accent-[hsl(var(--primary))]"
                                />
                                <span className="truncate font-medium">{u.username}</span>
                              </span>
                              {u.display_name && u.display_name !== u.username ? (
                                <span className="shrink-0 truncate text-[11px] text-[hsl(var(--muted-foreground))]">
                                  {u.display_name}
                                </span>
                              ) : null}
                            </label>
                          );
                        })}
                      </div>
                    )
                  ) : subjectTab === 'groups' ? (
                    filteredGroups.length === 0 ? (
                      <p className="py-6 text-center text-[hsl(var(--muted-foreground))]">
                        暂无用户组
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-x-3">
                        {filteredGroups.map((g) => {
                          const checked = selectedGroupIds.includes(g.id);
                          return (
                            <label
                              key={g.id}
                              className={cn(
                                'flex min-w-0 cursor-pointer items-center gap-2 border-b border-[hsl(var(--border)/0.55)] px-2 py-2 transition-colors',
                                checked
                                  ? 'bg-[hsl(var(--primary)/0.06)]'
                                  : 'hover:bg-[hsl(var(--muted)/0.4)]',
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setSelectedGroupIds((prev) => toggleId(prev, g.id));
                                  if (errors.subjects) {
                                    setErrors((prev) => ({ ...prev, subjects: undefined }));
                                  }
                                }}
                                className="shrink-0 accent-[hsl(var(--primary))]"
                              />
                              <span className="truncate">{g.group_name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )
                  ) : filteredDepts.length === 0 ? (
                    <p className="py-6 text-center text-[hsl(var(--muted-foreground))]">暂无部门</p>
                  ) : (
                    <div className="divide-y divide-[hsl(var(--border)/0.6)]">
                      <p className="pb-1.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                        勾选上级部门自动覆盖其下全部子部门成员
                      </p>
                      {filteredDepts.map(({ item, depth }) => {
                        const checked = selectedDeptIds.includes(item.id);
                        return (
                          <label
                            key={item.id}
                            style={{ paddingLeft: `${8 + depth * 18}px` }}
                            className={cn(
                              'flex cursor-pointer items-center gap-2 py-2 pr-2 transition-colors',
                              checked
                                ? 'bg-[hsl(var(--primary)/0.06)]'
                                : 'hover:bg-[hsl(var(--muted)/0.4)]',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setSelectedDeptIds((prev) => toggleId(prev, item.id));
                                if (errors.subjects) {
                                  setErrors((prev) => ({ ...prev, subjects: undefined }));
                                }
                              }}
                              className="accent-[hsl(var(--primary))]"
                            />
                            {depth > 0 ? (
                              <span className="text-[hsl(var(--muted-foreground))]">└</span>
                            ) : null}
                            <span>{item.dept_name}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
                {errors.subjects ? (
                  <p className="text-xs text-[hsl(var(--destructive))]">{errors.subjects}</p>
                ) : null}
              </div>
            </div>
          ) : section === 'targets' ? (
            <div className="space-y-5">
              {/* 主机与分组选择 */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium">
                    允许访问哪些主机（指定主机 / 资产分组，任一命中即生效）
                    <span className="ml-0.5 text-[hsl(var(--destructive))]">*</span>
                  </label>
                  <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                    已选 {targetCount} 项
                  </span>
                </div>

                {targetCount > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedAssetGroupIds.map((id) => (
                      <span
                        key={`ag-${id}`}
                        className="inline-flex items-center gap-1 rounded bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px]"
                      >
                        <FolderTree className="h-3 w-3 opacity-70" />
                        分组: {assetGroupNameMap.get(id) ?? '未知'}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedAssetGroupIds((prev) => prev.filter((x) => x !== id))
                          }
                          className="opacity-65 hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    {selectedAssetIds.map((id) => (
                      <span
                        key={`a-${id}`}
                        className="inline-flex items-center gap-1 rounded bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 text-[11px] text-[hsl(var(--primary))]"
                      >
                        {assetNameMap.get(id) ?? '未知'}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedAssetIds((prev) => prev.filter((x) => x !== id))
                          }
                          className="opacity-70 hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}

                <div
                  className={cn(
                    'flex items-center justify-between gap-2 border-b border-[hsl(var(--border))] pb-2',
                    errors.targets && 'border-[hsl(var(--destructive))]',
                  )}
                >
                  <div className="flex items-center gap-4 text-xs">
                    {(
                      [
                        ['assets', '指定主机', selectedAssetIds.length, assets.length],
                        ['groups', '资产分组', selectedAssetGroupIds.length, assetGroups.length],
                      ] as const
                    ).map(([key, label, selectedCount, totalCount]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTargetTab(key)}
                        className={cn(
                          '-mb-[9px] inline-flex items-center gap-1.5 border-b-2 pb-2 font-medium transition-colors',
                          targetTab === key
                            ? 'border-[hsl(var(--primary))] text-[hsl(var(--primary))]'
                            : 'border-transparent text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                        )}
                      >
                        <span>{label}</span>
                        <span
                          className={cn(
                            'rounded-full px-1.5 py-0.5 font-mono text-[10.5px] leading-none',
                            selectedCount > 0
                              ? 'bg-[hsl(var(--primary)/0.14)] font-semibold text-[hsl(var(--primary))]'
                              : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
                          )}
                          data-tooltip={`已选 ${selectedCount} 项，共 ${totalCount} 项可选`}
                        >
                          {selectedCount}/{totalCount}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    {(() => {
                      const visibleIds =
                        targetTab === 'assets'
                          ? filteredAssets.map((a) => a.id)
                          : filteredAssetGroups.map((g) => g.item.id);
                      const currentIds =
                        targetTab === 'assets' ? selectedAssetIds : selectedAssetGroupIds;
                      const allChecked =
                        visibleIds.length > 0 && visibleIds.every((id) => currentIds.includes(id));
                      return visibleIds.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (targetTab === 'assets') {
                              setSelectedAssetIds((prev) => toggleAllIds(prev, visibleIds));
                            } else {
                              setSelectedAssetGroupIds((prev) => toggleAllIds(prev, visibleIds));
                            }
                            if (errors.targets) {
                              setErrors((prev) => ({ ...prev, targets: undefined }));
                            }
                          }}
                          className="shrink-0 rounded px-2 py-1 text-[11px] font-medium text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.08)]"
                        >
                          {allChecked ? '取消全选' : '全选'}
                        </button>
                      ) : null;
                    })()}
                    <div className="relative w-40">
                      <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
                      <input
                        value={targetSearch}
                        onChange={(e) => setTargetSearch(e.target.value)}
                        placeholder="搜索主机或 IP..."
                        className="h-7 w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent pl-7 pr-2 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[hsl(var(--primary))]"
                      />
                    </div>
                  </div>
                </div>

                <div className="max-h-48 divide-y divide-[hsl(var(--border)/0.6)] overflow-y-auto text-xs">
                  {targetTab === 'assets' ? (
                    filteredAssets.length === 0 ? (
                      <p className="py-5 text-center text-[hsl(var(--muted-foreground))]">
                        无匹配主机
                      </p>
                    ) : (
                      filteredAssets.map((a) => {
                        const checked = selectedAssetIds.includes(a.id);
                        const accs = a.bound_account_names ?? [];
                        return (
                          <label
                            key={a.id}
                            className={cn(
                              'flex cursor-pointer items-center justify-between gap-2 px-2 py-2 transition-colors',
                              checked
                                ? 'bg-[hsl(var(--primary)/0.06)]'
                                : 'hover:bg-[hsl(var(--muted)/0.4)]',
                            )}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setSelectedAssetIds((prev) => toggleId(prev, a.id));
                                  if (errors.targets) {
                                    setErrors((prev) => ({ ...prev, targets: undefined }));
                                  }
                                }}
                                className="accent-[hsl(var(--primary))]"
                              />
                              <AssetIcon osType={a.os_type} className="h-3.5 w-3.5" />
                              <span className="truncate font-medium">{a.asset_name}</span>
                              <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                                {a.address}
                              </span>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                              {accs.length > 0 ? accs.join(', ') : '未绑账号'}
                            </span>
                          </label>
                        );
                      })
                    )
                  ) : filteredAssetGroups.length === 0 ? (
                    <p className="py-5 text-center text-[hsl(var(--muted-foreground))]">
                      暂无资产分组
                    </p>
                  ) : (
                    <>
                      <p className="pb-1.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                        勾选上级分组将自动覆盖其下全部子分组内的主机
                      </p>
                      {filteredAssetGroups.map(({ item, depth }) => {
                        const checked = selectedAssetGroupIds.includes(item.id);
                        return (
                          <label
                            key={item.id}
                            style={{ paddingLeft: `${8 + depth * 18}px` }}
                            className={cn(
                              'flex cursor-pointer items-center gap-2 py-2 pr-2 transition-colors',
                              checked
                                ? 'bg-[hsl(var(--primary)/0.06)]'
                                : 'hover:bg-[hsl(var(--muted)/0.4)]',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setSelectedAssetGroupIds((prev) => toggleId(prev, item.id));
                                if (errors.targets) {
                                  setErrors((prev) => ({ ...prev, targets: undefined }));
                                }
                              }}
                              className="accent-[hsl(var(--primary))]"
                            />
                            {depth > 0 ? (
                              <span className="text-[hsl(var(--muted-foreground))]">└</span>
                            ) : null}
                            <span>{item.group_name}</span>
                          </label>
                        );
                      })}
                    </>
                  )}
                </div>
                {errors.targets ? (
                  <p className="text-xs text-[hsl(var(--destructive))]">{errors.targets}</p>
                ) : null}
              </div>

              {/* 允许使用的登录账号 */}
              <div className="space-y-2.5 border-t border-[hsl(var(--border))] pt-4">
                <label className="text-xs font-medium">
                  允许使用的目标机登录账号
                  <span className="ml-0.5 text-[hsl(var(--destructive))]">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAccountScope('ALL');
                      if (errors.accounts) setErrors((prev) => ({ ...prev, accounts: undefined }));
                    }}
                    className={cn(
                      'flex items-start gap-2 rounded-[var(--radius)] border p-2.5 text-left transition-colors',
                      accountScope === 'ALL'
                        ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.06)]'
                        : 'border-[hsl(var(--border))] hover:bg-[hsl(var(--muted)/0.35)]',
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                        accountScope === 'ALL'
                          ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-white'
                          : 'border-[hsl(var(--border))]',
                      )}
                    >
                      {accountScope === 'ALL' ? <Check className="h-2.5 w-2.5" /> : null}
                    </span>
                    <div>
                      <p className="text-xs font-medium">全部已绑定账号（推荐）</p>
                      <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                        各主机直接用自身绑定的账号登录
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAccountScope('SPECIFIC')}
                    className={cn(
                      'flex items-start gap-2 rounded-[var(--radius)] border p-2.5 text-left transition-colors',
                      accountScope === 'SPECIFIC'
                        ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.06)]'
                        : 'border-[hsl(var(--border))] hover:bg-[hsl(var(--muted)/0.35)]',
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                        accountScope === 'SPECIFIC'
                          ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-white'
                          : 'border-[hsl(var(--border))]',
                      )}
                    >
                      {accountScope === 'SPECIFIC' ? <Check className="h-2.5 w-2.5" /> : null}
                    </span>
                    <div>
                      <p className="text-xs font-medium">仅限指定账号</p>
                      <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                        多账号主机按账号名做更细隔离
                      </p>
                    </div>
                  </button>
                </div>

                {accountScope === 'SPECIFIC' ? (
                  <div
                    className={cn(
                      'space-y-2.5 rounded-[var(--radius)] bg-[hsl(var(--muted)/0.3)] p-3 text-xs',
                      errors.accounts && FIELD_ERROR_CLASS,
                    )}
                  >
                    {discoveredAccountNames.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                          所选主机已绑账号：
                        </span>
                        {discoveredAccountNames.map((name) => {
                          const active = selectedAccountNames.includes(name);
                          return (
                            <button
                              key={name}
                              type="button"
                              onClick={() => {
                                setSelectedAccountNames((prev) => toggleId(prev, name));
                                if (errors.accounts) {
                                  setErrors((prev) => ({ ...prev, accounts: undefined }));
                                }
                              }}
                              className={cn(
                                'inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-xs transition-colors',
                                active
                                  ? 'bg-[hsl(var(--primary))] text-white'
                                  : 'border border-[hsl(var(--border))] bg-[hsl(var(--background))] hover:bg-[hsl(var(--muted))]',
                              )}
                            >
                              {active ? <Check className="h-3 w-3" /> : null}
                              {name}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                    <div className="flex items-center gap-2">
                      <Input
                        value={customAccountInput}
                        onChange={(e) => setCustomAccountInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomAccount();
                          }
                        }}
                        placeholder="手动补充账号名，按回车添加..."
                        className="h-8 max-w-xs text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleAddCustomAccount}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        添加
                      </Button>
                    </div>
                  </div>
                ) : null}
                {errors.accounts ? (
                  <p className="text-xs text-[hsl(var(--destructive))]">{errors.accounts}</p>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="space-y-5 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-medium text-[hsl(var(--foreground))]">会话操作能力红线</h3>
                  <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                    控制文件传输、剪贴板双向复制（RDP / VNC）与远程画面/终端只读观察（RDP / VNC / Telnet）
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => applyPreset('normal')}
                  >
                    常规运维
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => applyPreset('readonly')}
                  >
                    仅只读查看
                  </Button>
                </div>
              </div>

              <div className="divide-y divide-[hsl(var(--border))] border-t border-b border-[hsl(var(--border))]">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3.5">
                  <span className="w-28 shrink-0 font-medium text-[hsl(var(--muted-foreground))]">
                    Linux (SSH/SFTP)
                  </span>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={sshShell}
                      onChange={(e) => setSshShell(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    SSH 交互终端
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={sftpUpload}
                      onChange={(e) => setSftpUpload(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    SFTP 上传
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={sftpDownload}
                      onChange={(e) => setSftpDownload(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    SFTP 下载
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={sftpDelete}
                      onChange={(e) => setSftpDelete(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    SFTP 删除/改名
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={sshPortForwarding}
                      onChange={(e) => setSshPortForwarding(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    SSH 端口转发
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3.5">
                  <span className="w-28 shrink-0 font-medium text-[hsl(var(--muted-foreground))]">
                    传输与有效期
                  </span>
                  <label className="flex items-center gap-2 text-xs">
                    <span className="text-[hsl(var(--muted-foreground))]">单文件上限 (MB)</span>
                    <input
                      type="number"
                      min={1}
                      max={10240}
                      value={maxTransferMb}
                      onChange={(e) =>
                        setMaxTransferMb(Math.max(1, Math.min(10240, Number(e.target.value) || 1)))
                      }
                      className="h-7 w-24 rounded-md border border-[hsl(var(--border))] bg-transparent px-2 text-xs"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    <span className="text-[hsl(var(--muted-foreground))]">有效期截止（留空永久）</span>
                    <input
                      type="datetime-local"
                      value={validUntil}
                      onChange={(e) => setValidUntil(e.target.value)}
                      className="h-7 rounded-md border border-[hsl(var(--border))] bg-transparent px-2 text-xs"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3.5">
                  <span className="w-28 shrink-0 font-medium text-[hsl(var(--muted-foreground))]">
                    图形与远程终端
                  </span>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={rdpClipUp}
                      onChange={(e) => setRdpClipUp(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    剪贴板上行（RDP/VNC）
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={rdpClipDown}
                      onChange={(e) => setRdpClipDown(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    剪贴板下行（RDP/VNC）
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={rdpFileUp}
                      onChange={(e) => setRdpFileUp(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    文件上传（仅 RDP）
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={rdpFileDown}
                      onChange={(e) => setRdpFileDown(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    文件下载（仅 RDP）
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={rdpReadonly}
                      onChange={(e) => setRdpReadonly(e.target.checked)}
                      className="accent-[hsl(var(--primary))]"
                    />
                    只读观察（RDP/VNC/Telnet）
                  </label>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[hsl(var(--foreground))]">
                    附加高危命令过滤规则组（可选）
                  </span>
                  {globalCmdGroups.length > 0 ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                      已有 {globalCmdGroups.length} 组全局红线自动生效
                    </span>
                  ) : null}
                </div>
                {policyCmdGroups.length > 0 ? (
                  <div className="divide-y divide-[hsl(var(--border)/0.6)]">
                    {policyCmdGroups.map((cg) => {
                      const checked = selectedCmdGroupIds.includes(cg.id);
                      return (
                        <label
                          key={cg.id}
                          className="flex cursor-pointer items-center justify-between py-2"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedCmdGroupIds((prev) =>
                                  e.target.checked
                                    ? [...prev, cg.id]
                                    : prev.filter((id) => id !== cg.id),
                                )
                              }
                              className="accent-[hsl(var(--primary))]"
                            />
                            <span>{cg.rule_group_name}</span>
                          </span>
                          <Badge tone="neutral">{cg.rule_count} 条规则</Badge>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                    暂无策略绑定型规则组（如需针对特定人/主机额外收紧命令限制，可在「命令过滤规则」中新建）
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </AppDialog>
  );
}
