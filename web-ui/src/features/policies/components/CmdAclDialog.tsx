import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, Search, Server, Shield, Users, X } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import type {
  PolicyAssetGroupOption,
  PolicyAssetOption,
  PolicyCmdGroupOption,
  PolicyDeptOption,
  PolicyGroupOption,
  PolicyUserOption,
} from '@/features/policies/components/AccessPolicyDialog';
import { AppDialog } from '@/shared/components/AppDialog';
import { AssetIcon } from '@/shared/components/AssetIcon';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { CMD_ACL_OVERRIDE_LABELS } from '@/shared/constants/labels';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { toggleId } from '@/shared/utils/collection';
import { buildTree, flattenTree } from '@/shared/utils/tree';

export interface CmdAclItem {
  id: string;
  acl_name: string;
  priority: number;
  is_enabled: boolean;
  subject_mode: 'ALL' | 'SCOPED';
  subject_user_ids: string[];
  subject_group_ids: string[];
  subject_dept_ids: string[];
  target_mode: 'ALL' | 'SCOPED';
  target_asset_ids: string[];
  target_asset_group_ids: string[];
  account_mode: 'ALL' | 'SPECIFIC';
  allowed_account_names: string[];
  cmd_rule_group_ids: string[];
  override_action: 'INHERIT' | 'ALLOW' | 'ALERT' | 'CONFIRM' | 'REJECT' | 'TERMINATE';
  remark: string | null;
  created_at: string;
  updated_at: string;
}

export interface CmdAclDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingAcl: CmdAclItem | null;
  users: PolicyUserOption[];
  userGroups: PolicyGroupOption[];
  depts: PolicyDeptOption[];
  assets: PolicyAssetOption[];
  assetGroups: PolicyAssetGroupOption[];
  cmdGroups: PolicyCmdGroupOption[];
}

type SectionKey = 'subjects' | 'targets' | 'commands';

export function CmdAclDialog({
  open,
  onOpenChange,
  editingAcl,
  users,
  userGroups,
  depts,
  assets,
  assetGroups,
  cmdGroups,
}: CmdAclDialogProps) {
  const queryClient = useQueryClient();

  const [section, setSection] = React.useState<SectionKey>('subjects');
  const [aclName, setAclName] = React.useState('');
  const [priority, setPriority] = React.useState('30');
  const [isEnabled, setIsEnabled] = React.useState(true);

  const [subjectMode, setSubjectMode] = React.useState<'ALL' | 'SCOPED'>('SCOPED');
  const [selectedUserIds, setSelectedUserIds] = React.useState<string[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = React.useState<string[]>([]);
  const [selectedDeptIds, setSelectedDeptIds] = React.useState<string[]>([]);
  const [subjectTab, setSubjectTab] = React.useState<'users' | 'groups' | 'depts'>('users');
  const [subjectSearch, setSubjectSearch] = React.useState('');

  const [targetMode, setTargetMode] = React.useState<'ALL' | 'SCOPED'>('ALL');
  const [selectedAssetIds, setSelectedAssetIds] = React.useState<string[]>([]);
  const [selectedAssetGroupIds, setSelectedAssetGroupIds] = React.useState<string[]>([]);
  const [targetTab, setTargetTab] = React.useState<'assets' | 'groups'>('assets');
  const [targetSearch, setTargetSearch] = React.useState('');

  const [accountMode, setAccountMode] = React.useState<'ALL' | 'SPECIFIC'>('ALL');
  const [accountNames, setAccountNames] = React.useState<string[]>([]);
  const [accountInput, setAccountInput] = React.useState('');

  const [selectedCmdGroupIds, setSelectedCmdGroupIds] = React.useState<string[]>([]);
  const [overrideAction, setOverrideAction] = React.useState<CmdAclItem['override_action']>('INHERIT');
  const [remark, setRemark] = React.useState('');

  const [errors, setErrors] = React.useState<{
    aclName?: string;
    subjects?: string;
    targets?: string;
    accounts?: string;
    cmdGroups?: string;
  }>({});

  React.useEffect(() => {
    if (!open) return;
    setSection('subjects');
    setSubjectSearch('');
    setTargetSearch('');
    setAccountInput('');
    setErrors({});
    if (editingAcl) {
      setAclName(editingAcl.acl_name);
      setPriority(String(editingAcl.priority));
      setIsEnabled(editingAcl.is_enabled);
      setSubjectMode(editingAcl.subject_mode === 'SCOPED' ? 'SCOPED' : 'ALL');
      setSelectedUserIds(editingAcl.subject_user_ids);
      setSelectedGroupIds(editingAcl.subject_group_ids);
      setSelectedDeptIds(editingAcl.subject_dept_ids);
      setTargetMode(editingAcl.target_mode === 'SCOPED' ? 'SCOPED' : 'ALL');
      setSelectedAssetIds(editingAcl.target_asset_ids);
      setSelectedAssetGroupIds(editingAcl.target_asset_group_ids);
      setAccountMode(editingAcl.account_mode === 'SPECIFIC' ? 'SPECIFIC' : 'ALL');
      setAccountNames(editingAcl.allowed_account_names);
      setSelectedCmdGroupIds(editingAcl.cmd_rule_group_ids);
      setOverrideAction(editingAcl.override_action);
      setRemark(editingAcl.remark ?? '');
    } else {
      setAclName('');
      setPriority('30');
      setIsEnabled(true);
      setSubjectMode('SCOPED');
      setSelectedUserIds([]);
      setSelectedGroupIds([]);
      setSelectedDeptIds([]);
      setTargetMode('ALL');
      setSelectedAssetIds([]);
      setSelectedAssetGroupIds([]);
      setAccountMode('ALL');
      setAccountNames([]);
      setSelectedCmdGroupIds([]);
      setOverrideAction('INHERIT');
      setRemark('');
    }
  }, [open, editingAcl]);

  const flatDepts = React.useMemo(() => flattenTree(buildTree(depts)), [depts]);
  const flatAssetGroups = React.useMemo(() => flattenTree(buildTree(assetGroups)), [assetGroups]);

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
      const body = {
        acl_name: aclName.trim(),
        priority: Math.min(100, Math.max(1, Number(priority) || 50)),
        is_enabled: isEnabled,
        subject_mode: subjectMode,
        subject_user_ids: subjectMode === 'SCOPED' ? selectedUserIds : [],
        subject_group_ids: subjectMode === 'SCOPED' ? selectedGroupIds : [],
        subject_dept_ids: subjectMode === 'SCOPED' ? selectedDeptIds : [],
        target_mode: targetMode,
        target_asset_ids: targetMode === 'SCOPED' ? selectedAssetIds : [],
        target_asset_group_ids: targetMode === 'SCOPED' ? selectedAssetGroupIds : [],
        account_mode: accountMode,
        allowed_account_names: accountMode === 'SPECIFIC' ? accountNames : [],
        cmd_rule_group_ids: selectedCmdGroupIds,
        override_action: overrideAction,
        remark: remark.trim() || null,
      };
      if (editingAcl) {
        return apiRequest(`/policies/cmd-acls/${editingAcl.id}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
      }
      return apiRequest('/policies/cmd-acls', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      toast.success(editingAcl ? '分级命令策略已更新（已实时热生效）' : '分级命令策略已创建（已实时热生效）');
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: ['policies', 'cmd-acls'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存分级策略失败'),
  });

  const handleAddAccount = () => {
    const val = accountInput.trim();
    if (!val) return;
    if (!accountNames.includes(val)) setAccountNames((prev) => [...prev, val]);
    setAccountInput('');
    if (errors.accounts) setErrors((prev) => ({ ...prev, accounts: undefined }));
  };

  const handleSubmit = () => {
    const nextErrs: typeof errors = {};
    if (!aclName.trim()) nextErrs.aclName = '请输入分级策略名称';
    if (
      subjectMode === 'SCOPED' &&
      selectedUserIds.length === 0 &&
      selectedGroupIds.length === 0 &&
      selectedDeptIds.length === 0
    ) {
      nextErrs.subjects = '按指定用户控制时，请至少选择 1 个用户、用户组或部门';
    }
    if (
      targetMode === 'SCOPED' &&
      selectedAssetIds.length === 0 &&
      selectedAssetGroupIds.length === 0
    ) {
      nextErrs.targets = '按指定主机控制时，请至少选择 1 台主机或资产分组';
    }
    if (accountMode === 'SPECIFIC' && accountNames.length === 0) {
      nextErrs.accounts = '按指定账号控制时，请至少添加 1 个账号名';
    }
    if (selectedCmdGroupIds.length === 0) {
      nextErrs.cmdGroups = '请至少关联 1 个命令库（命令组）';
    }
    if (Object.keys(nextErrs).length > 0) {
      setErrors(nextErrs);
      if (nextErrs.aclName || nextErrs.subjects) setSection('subjects');
      else if (nextErrs.targets || nextErrs.accounts) setSection('targets');
      else setSection('commands');
      return;
    }
    setErrors({});
    saveMut.mutate();
  };

  const subjectCount = selectedUserIds.length + selectedGroupIds.length + selectedDeptIds.length;
  const targetCount = selectedAssetIds.length + selectedAssetGroupIds.length;
  const overrideMeta = CMD_ACL_OVERRIDE_LABELS[overrideAction] ?? CMD_ACL_OVERRIDE_LABELS.INHERIT!;

  const navItems: Array<{
    key: SectionKey;
    label: string;
    sub: string;
    icon: React.ReactNode;
    hasError?: boolean;
  }> = [
    {
      key: 'subjects',
      label: '名称与用户等级',
      sub: subjectMode === 'ALL' ? '全部用户' : `指定 ${subjectCount} 项`,
      icon: <Users className="h-4 w-4" />,
      hasError: Boolean(errors.aclName || errors.subjects),
    },
    {
      key: 'targets',
      label: '目标主机与账号',
      sub: targetMode === 'ALL' ? '全部主机' : `指定 ${targetCount} 项`,
      icon: <Server className="h-4 w-4" />,
      hasError: Boolean(errors.targets || errors.accounts),
    },
    {
      key: 'commands',
      label: '关联命令库与动作',
      sub: `${selectedCmdGroupIds.length} 组 · ${overrideMeta.label}`,
      icon: <Shield className="h-4 w-4" />,
      hasError: Boolean(errors.cmdGroups),
    },
  ];

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editingAcl ? '编辑分级命令策略' : '新建分级命令策略'}
      description="按优先级（P1~P100，小优先；全局红线默认兜底 P80）实现高权限豁免、降级或针对特定主机收紧"
      size="LG"
      bodyClassName="p-0 overflow-hidden"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 truncate text-xs text-[hsl(var(--muted-foreground))]">
            <span className="font-mono font-semibold text-[hsl(var(--foreground))]">
              P{priority || 50}
            </span>
            <span className="mx-1.5">·</span>
            <span>{subjectMode === 'ALL' ? '全部用户' : `指定 ${subjectCount} 项`}</span>
            <span className="mx-1.5">×</span>
            <span>{targetMode === 'ALL' ? '全部主机' : `指定 ${targetCount} 项`}</span>
            <span className="mx-1.5">→</span>
            <span className="font-medium text-[hsl(var(--foreground))]">{overrideMeta.label}</span>
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="button" onClick={handleSubmit} disabled={saveMut.isPending}>
              {saveMut.isPending ? '保存中...' : '保存策略'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid h-[470px] grid-cols-[196px_1fr] overflow-hidden">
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
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] opacity-75">{item.sub}</p>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 overflow-y-auto px-6 py-5">
          {section === 'subjects' ? (
            <div className="space-y-5">
              <div className="grid grid-cols-[1fr_150px] items-start gap-3">
                <FormFieldRow id="cmd-acl-name" label="策略名称" required error={errors.aclName}>
                  <Input
                    id="cmd-acl-name"
                    invalid={Boolean(errors.aclName)}
                    value={aclName}
                    onChange={(e) => {
                      setAclName(e.target.value);
                      if (errors.aclName) setErrors((prev) => ({ ...prev, aclName: undefined }));
                    }}
                    placeholder="例如：SRE 负责人测试机允许重启（降级为二次确认）"
                  />
                </FormFieldRow>
                <FormFieldRow id="cmd-acl-prio" label="优先级 (1~100，小优先)">
                  <Input
                    id="cmd-acl-prio"
                    type="number"
                    min={1}
                    max={100}
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  />
                </FormFieldRow>
              </div>
              <p className="-mt-3 text-[11px] text-[hsl(var(--muted-foreground))]">
                提示：全局红线命令组的默认兜底优先级为 <span className="font-mono">P80</span>；设为{' '}
                <span className="font-mono">P1 ~ P79</span> 即可为高权限人员或特定主机覆盖全局红线。
              </p>

              <div className="space-y-3">
                <div className="inline-flex items-stretch overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))]">
                  <span className="flex items-center border-r border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-3 text-xs font-medium">
                    适用用户
                  </span>
                  <div className="flex items-center gap-0.5 p-1 text-xs">
                    {(
                      [
                        ['ALL', '全部用户'],
                        ['SCOPED', '指定用户 / 用户组 / 部门'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          setSubjectMode(val);
                          if (errors.subjects) setErrors((p) => ({ ...p, subjects: undefined }));
                        }}
                        className={cn(
                          'rounded-[calc(var(--radius)-2px)] px-3 py-1 font-medium transition-colors',
                          subjectMode === val
                            ? 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]'
                            : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {subjectMode === 'SCOPED' ? (
                  <div className="space-y-2">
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
                    <div className="max-h-48 divide-y divide-[hsl(var(--border)/0.6)] overflow-y-auto text-xs">
                      {subjectTab === 'users'
                        ? filteredUsers.map((u) => (
                            <label
                              key={u.id}
                              className="flex cursor-pointer items-center justify-between px-2 py-2 hover:bg-[hsl(var(--muted)/0.4)]"
                            >
                              <span className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={selectedUserIds.includes(u.id)}
                                  onChange={() => {
                                    setSelectedUserIds((p) => toggleId(p, u.id));
                                    if (errors.subjects) setErrors((e) => ({ ...e, subjects: undefined }));
                                  }}
                                  className="accent-[hsl(var(--primary))]"
                                />
                                <span className="font-medium">{u.username}</span>
                              </span>
                              {u.display_name && u.display_name !== u.username ? (
                                <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                                  {u.display_name}
                                </span>
                              ) : null}
                            </label>
                          ))
                        : subjectTab === 'groups'
                          ? filteredGroups.map((g) => (
                              <label
                                key={g.id}
                                className="flex cursor-pointer items-center gap-2 px-2 py-2 hover:bg-[hsl(var(--muted)/0.4)]"
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedGroupIds.includes(g.id)}
                                  onChange={() => {
                                    setSelectedGroupIds((p) => toggleId(p, g.id));
                                    if (errors.subjects) setErrors((e) => ({ ...e, subjects: undefined }));
                                  }}
                                  className="accent-[hsl(var(--primary))]"
                                />
                                <span>{g.group_name}</span>
                              </label>
                            ))
                          : filteredDepts.map(({ item, depth }) => (
                              <label
                                key={item.id}
                                style={{ paddingLeft: `${8 + depth * 18}px` }}
                                className="flex cursor-pointer items-center gap-2 py-2 pr-2 hover:bg-[hsl(var(--muted)/0.4)]"
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedDeptIds.includes(item.id)}
                                  onChange={() => {
                                    setSelectedDeptIds((p) => toggleId(p, item.id));
                                    if (errors.subjects) setErrors((e) => ({ ...e, subjects: undefined }));
                                  }}
                                  className="accent-[hsl(var(--primary))]"
                                />
                                {depth > 0 ? (
                                  <span className="text-[hsl(var(--muted-foreground))]">└</span>
                                ) : null}
                                <span>{item.dept_name}</span>
                              </label>
                            ))}
                    </div>
                    {errors.subjects ? (
                      <p className="text-xs text-[hsl(var(--destructive))]">{errors.subjects}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : section === 'targets' ? (
            <div className="space-y-5">
              <div className="space-y-3">
                <div className="inline-flex items-stretch overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))]">
                  <span className="flex items-center border-r border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-3 text-xs font-medium">
                    适用主机
                  </span>
                  <div className="flex items-center gap-0.5 p-1 text-xs">
                    {(
                      [
                        ['ALL', '全部主机'],
                        ['SCOPED', '指定主机 / 资产分组'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          setTargetMode(val);
                          if (errors.targets) setErrors((p) => ({ ...p, targets: undefined }));
                        }}
                        className={cn(
                          'rounded-[calc(var(--radius)-2px)] px-3 py-1 font-medium transition-colors',
                          targetMode === val
                            ? 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]'
                            : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {targetMode === 'SCOPED' ? (
                  <div className="space-y-2">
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
                      <div className="relative w-40">
                        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
                        <input
                          value={targetSearch}
                          onChange={(e) => setTargetSearch(e.target.value)}
                          placeholder="搜索主机..."
                          className="h-7 w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent pl-7 pr-2 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[hsl(var(--primary))]"
                        />
                      </div>
                    </div>
                    <div className="max-h-44 divide-y divide-[hsl(var(--border)/0.6)] overflow-y-auto text-xs">
                      {targetTab === 'assets'
                        ? filteredAssets.map((a) => (
                            <label
                              key={a.id}
                              className="flex cursor-pointer items-center justify-between gap-2 px-2 py-2 hover:bg-[hsl(var(--muted)/0.4)]"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={selectedAssetIds.includes(a.id)}
                                  onChange={() => {
                                    setSelectedAssetIds((p) => toggleId(p, a.id));
                                    if (errors.targets) setErrors((e) => ({ ...e, targets: undefined }));
                                  }}
                                  className="accent-[hsl(var(--primary))]"
                                />
                                <AssetIcon osType={a.os_type} className="h-3.5 w-3.5" />
                                <span className="truncate font-medium">{a.asset_name}</span>
                              </span>
                              <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                                {a.address}
                              </span>
                            </label>
                          ))
                        : filteredAssetGroups.map(({ item, depth }) => (
                            <label
                              key={item.id}
                              style={{ paddingLeft: `${8 + depth * 18}px` }}
                              className="flex cursor-pointer items-center gap-2 py-2 pr-2 hover:bg-[hsl(var(--muted)/0.4)]"
                            >
                              <input
                                type="checkbox"
                                checked={selectedAssetGroupIds.includes(item.id)}
                                onChange={() => {
                                  setSelectedAssetGroupIds((p) => toggleId(p, item.id));
                                  if (errors.targets) setErrors((e) => ({ ...e, targets: undefined }));
                                }}
                                className="accent-[hsl(var(--primary))]"
                              />
                              {depth > 0 ? (
                                <span className="text-[hsl(var(--muted-foreground))]">└</span>
                              ) : null}
                              <span>{item.group_name}</span>
                            </label>
                          ))}
                    </div>
                    {errors.targets ? (
                      <p className="text-xs text-[hsl(var(--destructive))]">{errors.targets}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="space-y-2.5 border-t border-[hsl(var(--border))] pt-4">
                <div className="inline-flex items-stretch overflow-hidden rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))]">
                  <span className="flex items-center border-r border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-3 text-xs font-medium">
                    目标账号
                  </span>
                  <div className="flex items-center gap-0.5 p-1 text-xs">
                    {(
                      [
                        ['ALL', '全部登录账号'],
                        ['SPECIFIC', '仅限指定账号'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          setAccountMode(val);
                          if (errors.accounts) setErrors((p) => ({ ...p, accounts: undefined }));
                        }}
                        className={cn(
                          'rounded-[calc(var(--radius)-2px)] px-3 py-1 font-medium transition-colors',
                          accountMode === val
                            ? 'bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]'
                            : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {accountMode === 'SPECIFIC' ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Input
                        value={accountInput}
                        onChange={(e) => setAccountInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddAccount();
                          }
                        }}
                        placeholder="如 root，按回车添加..."
                        className="h-8 max-w-xs font-mono text-xs"
                      />
                      <Button type="button" variant="outline" size="sm" onClick={handleAddAccount}>
                        <Plus className="h-3.5 w-3.5" />
                        添加
                      </Button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {accountNames.map((n) => (
                        <span
                          key={n}
                          className="inline-flex items-center gap-1 rounded bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 font-mono text-xs text-[hsl(var(--primary))]"
                        >
                          {n}
                          <button
                            type="button"
                            onClick={() => setAccountNames((p) => p.filter((x) => x !== n))}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    {errors.accounts ? (
                      <p className="text-xs text-[hsl(var(--destructive))]">{errors.accounts}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="space-y-5 text-xs">
              <div className="space-y-2">
                <label className="font-medium">
                  关联命令库（选择要管控或豁免的命令组）
                  <span className="ml-0.5 text-[hsl(var(--destructive))]">*</span>
                </label>
                {cmdGroups.length === 0 ? (
                  <p className="text-[hsl(var(--muted-foreground))]">
                    暂无命令库，请先在「命令库」标签页导入安全基线或新建命令组。
                  </p>
                ) : (
                  <div className="max-h-40 divide-y divide-[hsl(var(--border)/0.6)] overflow-y-auto rounded-[var(--radius)] border border-[hsl(var(--border))] px-2">
                    {cmdGroups.map((cg) => {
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
                              onChange={() => {
                                setSelectedCmdGroupIds((p) => toggleId(p, cg.id));
                                if (errors.cmdGroups) {
                                  setErrors((e) => ({ ...e, cmdGroups: undefined }));
                                }
                              }}
                              className="accent-[hsl(var(--primary))]"
                            />
                            <span className="font-medium">{cg.rule_group_name}</span>
                          </span>
                          <Badge tone="neutral">{cg.rule_count} 条规则</Badge>
                        </label>
                      );
                    })}
                  </div>
                )}
                {errors.cmdGroups ? (
                  <p className="text-xs text-[hsl(var(--destructive))]">{errors.cmdGroups}</p>
                ) : null}
              </div>

              <div className="space-y-2 border-t border-[hsl(var(--border))] pt-4">
                <label className="font-medium">策略级处置动作</label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    ['INHERIT', 'ALLOW', 'ALERT', 'CONFIRM', 'REJECT', 'TERMINATE'] as const
                  ).map((act) => {
                    const meta = CMD_ACL_OVERRIDE_LABELS[act]!;
                    const active = overrideAction === act;
                    return (
                      <button
                        key={act}
                        type="button"
                        onClick={() => setOverrideAction(act)}
                        className={cn(
                          'flex items-start gap-2 rounded-[var(--radius)] border p-2.5 text-left transition-colors',
                          active
                            ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.06)]'
                            : 'border-[hsl(var(--border))] hover:bg-[hsl(var(--muted)/0.35)]',
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            active
                              ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-white'
                              : 'border-[hsl(var(--border))]',
                          )}
                        >
                          {active ? <Check className="h-2.5 w-2.5" /> : null}
                        </span>
                        <div>
                          <p className="text-xs font-medium">{meta.label}</p>
                          <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                            {meta.desc}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-[1fr_auto] items-end gap-4 border-t border-[hsl(var(--border))] pt-4">
                <FormFieldRow id="cmd-acl-remark" label="备注说明">
                  <Input
                    id="cmd-acl-remark"
                    value={remark}
                    onChange={(e) => setRemark(e.target.value)}
                    placeholder="可选，记录豁免或收紧的审批依据"
                  />
                </FormFieldRow>
                <label className="flex h-9 cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={isEnabled}
                    onChange={(e) => setIsEnabled(e.target.checked)}
                    className="accent-[hsl(var(--primary))]"
                  />
                  立即启用
                </label>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppDialog>
  );
}

