import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, KeyRound, Link2, Pencil, Plus, Power, Trash2, Upload } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import {
  CredentialRefsDialog,
  type CredentialRefItem,
} from '@/features/vault/components/CredentialRefsDialog';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { DataPagination, DataTableShell } from '@/shared/components/DataPagination';
import { EmptyState } from '@/shared/components/EmptyState';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { FIELD_ERROR_CLASS, Input } from '@/shared/components/Input';
import { PageHeader } from '@/shared/components/PageHeader';
import { TableSearchBar } from '@/shared/components/TableSearchBar';
import { UsernameQuickInput } from '@/shared/components/UsernameQuickInput';
import { DEFAULT_PAGE_SIZE } from '@/shared/constants/defaults';
import { CRED_TYPE_LABELS, SSH_KEY_ALGORITHM_OPTIONS } from '@/shared/constants/labels';
import { TOGGLE_ENABLED_ACTION_CLASS } from '@/shared/constants/page-styles';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useCrudPerms } from '@/shared/hooks/usePermission';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { formatDateTime } from '@/shared/utils/format';

interface CredentialItem {
  id: string;
  cred_name: string;
  login_username: string;
  cred_type: 'PASSWORD' | 'SSH_KEY';
  public_key: string | null;
  remark: string;
  is_enabled: boolean;
  ref_count: number;
  created_at: string;
}

interface GeneratedKeypairResponse {
  algorithm: string;
  private_key: string;
  public_key: string;
  fingerprint: string;
}

const CRED_TYPE_OPTIONS = [
  { value: 'PASSWORD', label: '静态密码' },
  { value: 'SSH_KEY', label: 'SSH 私钥' },
];

type CredTypeFilter = 'ALL' | 'PASSWORD' | 'SSH_KEY';

const CRED_TYPE_FILTER_TABS: ReadonlyArray<{ value: CredTypeFilter; label: string }> = [
  { value: 'ALL', label: '全部类型' },
  { value: 'PASSWORD', label: CRED_TYPE_LABELS.PASSWORD ?? '静态密码' },
  { value: 'SSH_KEY', label: CRED_TYPE_LABELS.SSH_KEY ?? 'SSH 私钥' },
];

/** 导入本地私钥文件的最大允许体积（256 KiB） */
const MAX_KEY_FILE_BYTES = 256 * 1024;

export function VaultPage() {
  const queryClient = useQueryClient();
  const {
    canCreate: canCreateCred,
    canUpdate: canUpdateCred,
    canDelete: canDeleteCred,
  } = useCrudPerms('vault:cred');
  const keyFileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editingCred, setEditingCred] = React.useState<CredentialItem | null>(null);
  const [credName, setCredName] = React.useState('');
  const [loginUsername, setLoginUsername] = React.useState('');
  const [credType, setCredType] = React.useState<'PASSWORD' | 'SSH_KEY'>('PASSWORD');
  const [secretValue, setSecretValue] = React.useState('');
  const [passphrase, setPassphrase] = React.useState('');
  const [remark, setRemark] = React.useState('');
  const [keyAlgorithm, setKeyAlgorithm] = React.useState('ED25519');
  const [generatedPubKey, setGeneratedPubKey] = React.useState('');
  const [generatedFingerprint, setGeneratedFingerprint] = React.useState('');
  const [deleteTarget, setDeleteTarget] = React.useState<CredentialItem | null>(null);
  const [refsTarget, setRefsTarget] = React.useState<CredentialItem | null>(null);
  const [searchKeyword, setSearchKeyword] = React.useState('');
  const debouncedSearch = useDebouncedValue(searchKeyword, 250);
  const [credTypeFilter, setCredTypeFilter] = React.useState<CredTypeFilter>('ALL');
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState<number>(DEFAULT_PAGE_SIZE);
  const [credErrors, setCredErrors] = React.useState<{
    credName?: string;
    secretValue?: string;
  }>({});

  const { data: credsPageData, isLoading } = useQuery({
    queryKey: [
      'vault',
      'credentials',
      'page',
      { page, pageSize, q: debouncedSearch.trim(), credType: credTypeFilter },
    ],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      if (debouncedSearch.trim()) qs.set('q', debouncedSearch.trim());
      if (credTypeFilter !== 'ALL') qs.set('cred_type', credTypeFilter);
      return apiRequest<{
        items: CredentialItem[];
        total: number;
        page: number;
        page_size: number;
      }>(`/vault/credentials/page?${qs.toString()}`);
    },
  });
  const credentials = credsPageData?.items ?? [];
  const totalCreds = credsPageData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCreds / pageSize));

  React.useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const toggleCredStatusMut = useMutation({
    mutationFn: (cred: CredentialItem) =>
      apiRequest<{ ok: boolean; is_enabled: boolean }>(`/vault/credentials/${cred.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_enabled: !cred.is_enabled }),
      }),
    onSuccess: (res, cred) => {
      toast.success(
        res.is_enabled ? `已启用凭据「${cred.cred_name}」` : `已停用凭据「${cred.cred_name}」`,
      );
      void queryClient.invalidateQueries({ queryKey: ['vault', 'credentials'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新凭据状态失败'),
  });

  const { data: refs = [], isLoading: refsLoading } = useQuery({
    queryKey: ['vault', 'refs', refsTarget?.id],
    enabled: Boolean(refsTarget),
    queryFn: () => apiRequest<CredentialRefItem[]>(`/vault/credentials/${refsTarget?.id}/refs`),
  });

  const keygenMut = useMutation({
    mutationFn: () =>
      apiRequest<GeneratedKeypairResponse>('/vault/ssh-keygen', {
        method: 'POST',
        body: JSON.stringify({
          algorithm: keyAlgorithm,
          comment: credName.trim() || loginUsername.trim() || 'hopfort',
        }),
      }),
    onSuccess: (res) => {
      setSecretValue(res.private_key);
      setPassphrase('');
      setGeneratedPubKey(res.public_key);
      setGeneratedFingerprint(res.fingerprint);
      setCredErrors((prev) => ({ ...prev, secretValue: undefined }));
      toast.success(`已生成 ${res.algorithm} 密钥对，请记得复制公钥部署至目标机`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '生成 SSH 密钥对失败'),
  });

  const saveMut = useMutation({
    mutationFn: () => {
      if (editingCred) {
        return apiRequest(`/vault/credentials/${editingCred.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            cred_name: credName.trim(),
            login_username: loginUsername.trim(),
            secret_value: secretValue || null,
            passphrase: passphrase.trim() || null,
            remark: remark.trim(),
          }),
        });
      }
      return apiRequest('/vault/credentials', {
        method: 'POST',
        body: JSON.stringify({
          cred_name: credName.trim(),
          login_username: loginUsername.trim(),
          cred_type: credType,
          secret_value: secretValue,
          passphrase: passphrase.trim() || null,
          remark: remark.trim(),
        }),
      });
    },
    onSuccess: () => {
      toast.success(editingCred ? '凭据已更新' : '凭据已加密保存');
      setCredName('');
      setLoginUsername('');
      setSecretValue('');
      setPassphrase('');
      setRemark('');
      setGeneratedPubKey('');
      setGeneratedFingerprint('');
      setEditingCred(null);
      setCredErrors({});
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['vault', 'credentials'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存凭据失败'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/vault/credentials/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('凭据已销毁');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['vault', 'credentials'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除凭据失败'),
  });

  const copyPublicKey = async (pubKey: string) => {
    try {
      await navigator.clipboard.writeText(pubKey);
      toast.success('OpenSSH 公钥已复制，可粘贴至目标机 ~/.ssh/authorized_keys');
    } catch {
      toast.error('剪贴板写入失败，请手动选中复制');
    }
  };

  const downloadPrivateKey = () => {
    if (!secretValue.trim()) return;
    const baseName = (credName.trim() || 'hopfort-ssh-key').replace(/[^\w.-]+/g, '_');
    const blob = new Blob([secretValue], { type: 'application/x-pem-file;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}.pem`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`已导出私钥文件 ${baseName}.pem，请妥善保管`);
  };

  const handleImportKeyFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_KEY_FILE_BYTES) {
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
      setSecretValue(content);
      setGeneratedPubKey('');
      setGeneratedFingerprint('');
      setCredErrors((prev) => ({ ...prev, secretValue: undefined }));
      if (!credName.trim()) {
        const stem = file.name.replace(/\.[^.]+$/, '');
        if (stem) setCredName(stem);
      }
      toast.success(`已从文件「${file.name}」导入私钥内容`);
    };
    reader.onerror = () => toast.error('读取本地私钥文件失败');
    reader.readAsText(file);
  };

  const handleSubmitCred = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: { credName?: string; secretValue?: string } = {};
    if (!credName.trim()) {
      errs.credName = '请输入凭据名称';
    }
    if (!editingCred && !secretValue.trim()) {
      errs.secretValue =
        credType === 'SSH_KEY' ? '请粘贴、导入或在线生成 SSH 私钥' : '请输入凭据密码';
    }
    if (Object.keys(errs).length > 0) {
      setCredErrors(errs);
      return;
    }
    setCredErrors({});
    saveMut.mutate();
  };

  const displayPublicKey = generatedPubKey || editingCred?.public_key || '';

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader
        title="凭据保险箱"
        description="所有密码与 SSH 私钥均采用 KEK/DEK 双层 AES-256-GCM 加密存储，接口永不返回私钥明文"
        actions={
          canCreateCred ? (
            <Button
              onClick={() => {
                setEditingCred(null);
                setCredName('');
                setLoginUsername('');
                setCredType('PASSWORD');
                setSecretValue('');
                setPassphrase('');
                setRemark('');
                setGeneratedPubKey('');
                setGeneratedFingerprint('');
                setCredErrors({});
                setCreateOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              新建凭据
            </Button>
          ) : undefined
        }
      />

      <TableSearchBar
        value={searchKeyword}
        onChange={(v) => {
          setSearchKeyword(v);
          setPage(1);
        }}
        placeholder="搜索凭据名称、默认登录用户名、备注或类型..."
        extra={
          <div
            role="tablist"
            aria-label="凭据类型筛选"
            className="inline-flex w-fit shrink-0 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-0.5 text-xs"
          >
            {CRED_TYPE_FILTER_TABS.map((tab) => {
              const active = credTypeFilter === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setCredTypeFilter(tab.value);
                    setPage(1);
                  }}
                  className={cn(
                    'rounded-[calc(var(--radius)-2px)] px-2.5 py-1 font-medium transition-colors',
                    active
                      ? 'bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xs'
                      : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        }
      />

      {isLoading ? (
        <p className="py-8 text-xs text-[hsl(var(--muted-foreground))]">加载中...</p>
      ) : credentials.length === 0 ? (
        <EmptyState
          title={
            searchKeyword.trim() || credTypeFilter !== 'ALL'
              ? '未找到匹配的托管凭据'
              : '暂无托管凭据'
          }
          description={
            searchKeyword.trim() || credTypeFilter !== 'ALL'
              ? '请尝试更换关键词或切换类型筛选条件'
              : '点击右上角「新建凭据」录入密码或 SSH 私钥'
          }
        />
      ) : (
        <DataTableShell
          fillHeight
          footer={
            <DataPagination
              page={page}
              pageSize={pageSize}
              total={totalCreds}
              totalPages={totalPages}
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
            />
          }
        >
          <table className="w-full min-w-[960px] table-fixed text-left text-sm">
            <thead>
              <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                <th className="hf-sticky-col hf-sticky-left-edge left-0 w-[220px] px-4 py-2.5 font-medium">
                  凭据名称
                </th>
                <th className="w-[128px] px-3 py-2.5 font-medium">默认登录用户名</th>
                <th className="w-[120px] px-3 py-2.5 font-medium">类型</th>
                <th className="w-[82px] px-3 py-2.5 font-medium">状态</th>
                <th className="w-[88px] px-3 py-2.5 font-medium">关联资产数</th>
                <th className="w-[164px] px-3 py-2.5 font-medium">创建时间</th>
                <th className="hf-sticky-col hf-sticky-right-edge right-0 w-[216px] px-3 py-2.5 text-right font-medium">
                  操作
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[hsl(var(--border))]">
              {credentials.map((c) => (
                <tr
                  key={c.id}
                  className={cn('hover:bg-[hsl(var(--muted)/0.35)]', !c.is_enabled && 'opacity-65')}
                >
                  <td className="hf-sticky-col hf-sticky-left-edge left-0 break-words px-4 py-2.5 leading-snug">
                    <div className="font-semibold">{c.cred_name}</div>
                    {c.remark ? (
                      <p
                        title={c.remark}
                        className="mt-0.5 line-clamp-1 text-xs font-normal text-[hsl(var(--muted-foreground))]"
                      >
                        {c.remark}
                      </p>
                    ) : null}
                  </td>
                  <td className="break-words px-3 py-2.5 font-mono text-[13px] leading-snug text-[hsl(var(--muted-foreground))]">
                    {c.login_username || '-'}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="inline-flex items-center gap-1.5">
                      <Badge tone={c.cred_type === 'SSH_KEY' ? 'primary' : 'neutral'}>
                        {CRED_TYPE_LABELS[c.cred_type] ?? c.cred_type}
                      </Badge>
                      {c.cred_type === 'SSH_KEY' && c.public_key ? (
                        <button
                          type="button"
                          onClick={() => void copyPublicKey(c.public_key ?? '')}
                          data-tooltip="复制 SSH 公钥"
                          aria-label="复制 SSH 公钥"
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <Badge tone={c.is_enabled ? 'success' : 'neutral'}>
                      {c.is_enabled ? '已启用' : '已停用'}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{c.ref_count} 个</td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[13px] text-[hsl(var(--muted-foreground))]">
                    {formatDateTime(c.created_at)}
                  </td>
                  <td className="hf-sticky-col hf-sticky-right-edge right-0 whitespace-nowrap px-3 py-2.5 text-right">
                    <div className="inline-flex items-center gap-0.5">
                      {canUpdateCred ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className={
                            c.is_enabled
                              ? TOGGLE_ENABLED_ACTION_CLASS.DISABLE
                              : TOGGLE_ENABLED_ACTION_CLASS.ENABLE
                          }
                          disabled={toggleCredStatusMut.isPending}
                          onClick={() => toggleCredStatusMut.mutate(c)}
                          data-tooltip={
                            c.is_enabled ? '停用后禁止新建终端会话' : '重新启用该凭据'
                          }
                        >
                          <Power className="h-3.5 w-3.5" />
                          {c.is_enabled ? '停用' : '启用'}
                        </Button>
                      ) : null}
                      {canUpdateCred ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingCred(c);
                            setCredName(c.cred_name);
                            setLoginUsername(c.login_username ?? '');
                            setCredType(c.cred_type);
                            setSecretValue('');
                            setPassphrase('');
                            setRemark(c.remark ?? '');
                            setGeneratedPubKey('');
                            setGeneratedFingerprint('');
                            setCredErrors({});
                            setCreateOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          编辑
                        </Button>
                      ) : null}
                      <Button
                        variant="soft"
                        size="sm"
                        data-tooltip="查看关联资产引用"
                        onClick={() => setRefsTarget(c)}
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        引用
                      </Button>
                      {canDeleteCred ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          data-tooltip="删除凭据"
                          onClick={() => setDeleteTarget(c)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTableShell>
      )}

      <AppDialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) {
            setEditingCred(null);
            setGeneratedPubKey('');
            setGeneratedFingerprint('');
            setCredErrors({});
          }
        }}
        title={editingCred ? '编辑托管凭据' : '新建托管凭据'}
        description={
          editingCred
            ? '留空密码或私钥将保留原有加密凭据不变；重新生成或导入将覆盖原私钥'
            : '支持静态密码、粘贴私钥、从本地文件导入私钥或一键在线生成 OpenSSH 密钥对'
        }
        size="LG"
      >
        <form onSubmit={handleSubmitCred} noValidate className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <FormFieldRow id="cred-name" label="凭据名称" required error={credErrors.credName}>
              <Input
                id="cred-name"
                invalid={Boolean(credErrors.credName)}
                value={credName}
                onChange={(e) => {
                  setCredName(e.target.value);
                  if (credErrors.credName) {
                    setCredErrors((prev) => ({ ...prev, credName: undefined }));
                  }
                }}
                placeholder="例如 生产 Linux 通用密钥"
              />
            </FormFieldRow>
            <FormFieldRow id="cred-type" label="凭据类型" required>
              <AppSelect
                value={credType}
                disabled={Boolean(editingCred)}
                onValueChange={(v) => {
                  setCredType(v === 'SSH_KEY' ? 'SSH_KEY' : 'PASSWORD');
                  setCredErrors((prev) => ({ ...prev, secretValue: undefined }));
                }}
                options={CRED_TYPE_OPTIONS}
              />
            </FormFieldRow>
          </div>

          <FormFieldRow
            id="cred-username"
            label="默认登录用户名（绑定主机时自动带入，可手输或点击下方常用项）"
          >
            <UsernameQuickInput
              id="cred-username"
              value={loginUsername}
              onChange={setLoginUsername}
            />
          </FormFieldRow>

          {credType === 'PASSWORD' ? (
            <FormFieldRow
              id="cred-secret"
              label="密码"
              required={!editingCred}
              error={credErrors.secretValue}
            >
              <Input
                id="cred-secret"
                type="password"
                invalid={Boolean(credErrors.secretValue)}
                value={secretValue}
                onChange={(e) => {
                  setSecretValue(e.target.value);
                  if (credErrors.secretValue) {
                    setCredErrors((prev) => ({ ...prev, secretValue: undefined }));
                  }
                }}
                placeholder={editingCred ? '留空则保留原密码不变' : '请输入登录密码'}
              />
            </FormFieldRow>
          ) : (
            <div className="space-y-3">
              {/* SSH 私钥快捷工具栏：导入文件 / 在线生成密钥对 / 导出私钥 */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={keyFileInputRef}
                    type="file"
                    accept=".pem,.key,.ppk,.txt,*"
                    className="hidden"
                    onChange={handleImportKeyFile}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => keyFileInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    导入私钥文件
                  </Button>
                  <div className="h-4 w-px bg-[hsl(var(--border))]" />
                  <div className="w-44">
                    <AppSelect
                      value={keyAlgorithm}
                      onValueChange={setKeyAlgorithm}
                      options={SSH_KEY_ALGORITHM_OPTIONS}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={keygenMut.isPending}
                    onClick={() => keygenMut.mutate()}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {keygenMut.isPending ? '生成中...' : '一键生成密钥对'}
                  </Button>
                </div>
                {secretValue.trim() ? (
                  <Button type="button" variant="ghost" size="sm" onClick={downloadPrivateKey}>
                    <Download className="h-3.5 w-3.5" />
                    下载私钥 (.pem)
                  </Button>
                ) : null}
              </div>

              <FormFieldRow
                id="cred-key"
                label="SSH 私钥内容 (OpenSSH / PEM，支持直接粘贴、文件导入或一键生成)"
                required={!editingCred}
                error={credErrors.secretValue}
              >
                <textarea
                  id="cred-key"
                  rows={5}
                  value={secretValue}
                  onChange={(e) => {
                    setSecretValue(e.target.value);
                    setGeneratedPubKey('');
                    setGeneratedFingerprint('');
                    if (credErrors.secretValue) {
                      setCredErrors((prev) => ({ ...prev, secretValue: undefined }));
                    }
                  }}
                  placeholder={
                    editingCred
                      ? '留空则保留原私钥不变；如需轮换可粘贴、导入或重新生成'
                      : '-----BEGIN OPENSSH PRIVATE KEY-----\n...'
                  }
                  className={cn(
                    'w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent p-2.5 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))]',
                    credErrors.secretValue && FIELD_ERROR_CLASS,
                  )}
                />
              </FormFieldRow>

              {displayPublicKey ? (
                <div className="space-y-1.5 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium">
                      <span>对应 OpenSSH 公钥（部署到目标机 ~/.ssh/authorized_keys）</span>
                      {generatedFingerprint ? (
                        <span className="font-mono text-[11px] font-normal text-[hsl(var(--muted-foreground))]">
                          {generatedFingerprint}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void copyPublicKey(displayPublicKey)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制公钥
                    </Button>
                  </div>
                  <p className="break-all font-mono text-[11px] leading-relaxed text-[hsl(var(--muted-foreground))]">
                    {displayPublicKey}
                  </p>
                </div>
              ) : null}

              <FormFieldRow id="cred-passphrase" label="私钥口令 (Passphrase，无加密可留空)">
                <Input
                  id="cred-passphrase"
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="若导入的私钥带有口令保护，请在此填写"
                />
              </FormFieldRow>
            </div>
          )}
          <FormFieldRow id="cred-remark" label="备注">
            <textarea
              id="cred-remark"
              rows={2}
              maxLength={500}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="可选，记录凭据用途、适用环境或到期提醒等"
              className="w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent p-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))]"
            />
          </FormFieldRow>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button type="submit" disabled={saveMut.isPending}>
              加密保存
            </Button>
          </div>
        </form>
      </AppDialog>

      <CredentialRefsDialog
        open={Boolean(refsTarget)}
        onOpenChange={(open) => !open && setRefsTarget(null)}
        credName={refsTarget?.cred_name ?? ''}
        refs={refs}
        loading={refsLoading}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="销毁托管凭据"
        targetName={deleteTarget?.cred_name ?? ''}
        impactSummary={
          deleteTarget && deleteTarget.ref_count > 0
            ? `当前凭据正被 ${deleteTarget.ref_count} 个主机账号引用，请先在对应主机解绑后再删除。`
            : undefined
        }
        confirmDisabled={Boolean(deleteTarget && deleteTarget.ref_count > 0)}
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />
    </div>
  );
}
