import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import {
  ACCOUNT_MODE_OPTIONS,
  type AssetAccountItem,
  type AssetItem,
  type CredentialOptionItem,
} from '@/features/assets/types';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { EmptyState } from '@/shared/components/EmptyState';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { UsernameQuickInput } from '@/shared/components/UsernameQuickInput';
import { ACCOUNT_MODE_LABELS, CRED_TYPE_LABELS } from '@/shared/constants/labels';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';

interface AssetAccountsDialogProps {
  asset: AssetItem | null;
  onClose: () => void;
  credentials: CredentialOptionItem[];
  canUpdate: boolean;
}

/** 主机登录账号与托管凭据绑定弹窗（高内聚自管理状态与接口变更） */
export function AssetAccountsDialog({
  asset,
  onClose,
  credentials,
  canUpdate,
}: AssetAccountsDialogProps) {
  const queryClient = useQueryClient();
  const [accountMode, setAccountMode] = React.useState<'MANAGED' | 'MANUAL'>('MANAGED');
  const [credentialId, setCredentialId] = React.useState('');
  const [accountName, setAccountName] = React.useState('');
  const [errors, setErrors] = React.useState<{ accountName?: string; credentialId?: string }>({});
  const [deleteTarget, setDeleteTarget] = React.useState<AssetAccountItem | null>(null);

  React.useEffect(() => {
    if (!asset) return;
    setAccountMode('MANAGED');
    const first = credentials[0];
    setCredentialId(first?.id ?? '');
    setAccountName(first?.login_username ?? (asset.os_type === 'WINDOWS' ? 'Administrator' : 'root'));
    setErrors({});
  }, [asset, credentials]);

  const { data: accounts = [] } = useQuery({
    queryKey: ['asset-accounts', asset?.id],
    enabled: Boolean(asset?.id),
    queryFn: () => apiRequest<AssetAccountItem[]>(`/assets/${asset?.id}/accounts`),
  });

  const credOptions = React.useMemo(
    () =>
      credentials.map((c) => ({
        value: c.id,
        label: `${c.cred_name}${c.login_username ? ` · ${c.login_username}` : ''} (${
          CRED_TYPE_LABELS[c.cred_type] ?? c.cred_type
        })`,
      })),
    [credentials],
  );

  const handleSelectCred = (cid: string) => {
    setCredentialId(cid);
    if (errors.credentialId) setErrors((p) => ({ ...p, credentialId: undefined }));
    const found = credentials.find((c) => c.id === cid);
    if (found?.login_username) {
      setAccountName(found.login_username);
      if (errors.accountName) setErrors((p) => ({ ...p, accountName: undefined }));
    }
  };

  const createMut = useMutation({
    mutationFn: () =>
      apiRequest(`/assets/${asset?.id}/accounts`, {
        method: 'POST',
        body: JSON.stringify({
          account_name: accountName.trim(),
          account_mode: accountMode,
          credential_id: accountMode === 'MANAGED' ? credentialId || null : null,
        }),
      }),
    onSuccess: () => {
      toast.success('账号绑定已保存');
      setAccountName('');
      void queryClient.invalidateQueries({ queryKey: ['asset-accounts', asset?.id] });
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
    },
    onError: (err) => toast.error(formatApiError(err, '绑定账号失败')),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/asset-accounts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('已解除账号绑定');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['asset-accounts', asset?.id] });
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
    },
    onError: (err) => toast.error(formatApiError(err, '解绑失败')),
  });

  const handleBind = () => {
    const nextErrs: { accountName?: string; credentialId?: string } = {};
    if (!accountName.trim()) nextErrs.accountName = '请输入目标机登录账号名';
    if (accountMode === 'MANAGED' && !credentialId) nextErrs.credentialId = '请选择托管凭据';
    if (Object.keys(nextErrs).length > 0) {
      setErrors(nextErrs);
      return;
    }
    setErrors({});
    createMut.mutate();
  };

  return (
    <>
      <AppDialog
        open={Boolean(asset)}
        onOpenChange={(open) => {
          if (!open) {
            setErrors({});
            onClose();
          }
        }}
        title={`登录账号与凭据绑定 · ${asset?.asset_name ?? ''}`}
        description="将凭据保险箱中的密码或 SSH 私钥绑定到目标主机登录账号"
      >
        <div className="space-y-5">
          {canUpdate ? (
            <div className="space-y-3 border-b border-[hsl(var(--border))] pb-4">
              <div className="grid grid-cols-2 gap-3">
                <FormFieldRow id="bind-acc-mode" label="认证方式" required>
                  <AppSelect
                    value={accountMode}
                    onValueChange={(v) => setAccountMode(v === 'MANUAL' ? 'MANUAL' : 'MANAGED')}
                    options={ACCOUNT_MODE_OPTIONS}
                  />
                </FormFieldRow>
                {accountMode === 'MANAGED' ? (
                  <FormFieldRow
                    id="bind-acc-cred"
                    label="选择托管凭据（自动带入用户名）"
                    required
                    error={errors.credentialId}
                  >
                    <AppSelect
                      value={credentialId}
                      onValueChange={handleSelectCred}
                      options={credOptions}
                      searchable
                      searchPlaceholder="输入凭据名称、账号或类型搜索..."
                      placeholder={credOptions.length ? '选择凭据' : '请先在凭据保险箱新建凭据'}
                    />
                  </FormFieldRow>
                ) : (
                  <FormFieldRow
                    id="bind-acc-name"
                    label="目标机登录账号名"
                    required
                    error={errors.accountName}
                  >
                    <UsernameQuickInput
                      id="bind-acc-name"
                      invalid={Boolean(errors.accountName)}
                      value={accountName}
                      onChange={(val) => {
                        setAccountName(val);
                        if (errors.accountName) setErrors((p) => ({ ...p, accountName: undefined }));
                      }}
                      placeholder="例如 root / Administrator"
                    />
                  </FormFieldRow>
                )}
              </div>
              {accountMode === 'MANAGED' ? (
                <FormFieldRow
                  id="bind-acc-name"
                  label="目标机登录账号名（随凭据自动带入，如需覆盖可手输或快捷点选）"
                  required
                  error={errors.accountName}
                >
                  <UsernameQuickInput
                    id="bind-acc-name"
                    invalid={Boolean(errors.accountName)}
                    value={accountName}
                    onChange={(val) => {
                      setAccountName(val);
                      if (errors.accountName) setErrors((p) => ({ ...p, accountName: undefined }));
                    }}
                    placeholder="例如 root / ubuntu / Administrator"
                  />
                </FormFieldRow>
              ) : null}
              <div className="flex justify-end">
                <Button size="sm" onClick={handleBind} disabled={createMut.isPending}>
                  绑定账号
                </Button>
              </div>
            </div>
          ) : null}

          {accounts.length === 0 ? (
            <EmptyState title="尚未绑定登录账号" description="请先在上方绑定目标机登录账号与托管凭据" />
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="py-2 font-medium">账号名</th>
                  <th className="py-2 font-medium">模式</th>
                  <th className="py-2 font-medium">绑定凭据</th>
                  <th className="py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {accounts.map((acc) => {
                  const cred = credentials.find((c) => c.id === acc.credential_id);
                  return (
                    <tr key={acc.id}>
                      <td className="py-2 font-mono text-xs">{acc.account_name}</td>
                      <td className="py-2">
                        <Badge tone={acc.account_mode === 'MANAGED' ? 'primary' : 'neutral'}>
                          {ACCOUNT_MODE_LABELS[acc.account_mode] ?? acc.account_mode}
                        </Badge>
                      </td>
                      <td className="py-2 text-xs">{cred?.cred_name ?? '-'}</td>
                      <td className="py-2 text-right">
                        {canUpdate ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget(acc)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </AppDialog>

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="解除资产账号绑定"
        targetName={deleteTarget?.account_name ?? ''}
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />
    </>
  );
}

