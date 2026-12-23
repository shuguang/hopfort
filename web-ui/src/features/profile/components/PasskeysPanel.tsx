import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, Fingerprint, Plus, Trash2 } from 'lucide-react';
import * as React from 'react';

import { authApi, type PasskeyItem } from '@/features/auth/auth.api';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';
import { formatDateTime } from '@/shared/utils/format';
import {
  buildLocalhostEquivalentUrl,
  getPasskeyUnavailableReason,
  runPasskeyRegistration,
  suggestDefaultPasskeyName,
} from '@/shared/utils/webauthn';

export function PasskeysPanel() {
  const queryClient = useQueryClient();
  const unavailableReason = getPasskeyUnavailableReason();
  const canBind = unavailableReason === null;

  const [deviceName, setDeviceName] = React.useState(() => suggestDefaultPasskeyName());
  const [registering, setRegistering] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<PasskeyItem | null>(null);

  const { data: passkeys = [], isLoading } = useQuery({
    queryKey: ['auth', 'passkeys'],
    queryFn: () => authApi.listPasskeys(),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => authApi.deletePasskey(id),
    onSuccess: () => {
      setDeleteTarget(null);
      toast.success('已移除该 Passkey 密钥');
      void queryClient.invalidateQueries({ queryKey: ['auth', 'passkeys'] });
    },
    onError: (err) => toast.error(formatApiError(err, '移除 Passkey 失败')),
  });

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canBind) {
      toast.error(unavailableReason.title);
      return;
    }
    setRegistering(true);
    try {
      const startRes = await authApi.startPasskeyRegister();
      const credential = await runPasskeyRegistration(startRes.options);
      await authApi.finishPasskeyRegister(
        startRes.challenge_id,
        deviceName.trim() || suggestDefaultPasskeyName(),
        credential,
      );
      toast.success('Passkey 绑定成功！下次登录可直接通过指纹或面容免密登录');
      setDeviceName(suggestDefaultPasskeyName());
      void queryClient.invalidateQueries({ queryKey: ['auth', 'passkeys'] });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        toast.error('已取消或超时未完成设备指纹/面容验证');
      } else {
        toast.error(formatApiError(err, '绑定 Passkey 失败'));
      }
    } finally {
      setRegistering(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      {unavailableReason ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="text-xs leading-relaxed text-[hsl(var(--foreground))]">
              <div className="font-semibold">{unavailableReason.title}</div>
              <p className="mt-0.5 text-[hsl(var(--muted-foreground))]">
                {unavailableReason.description}
              </p>
            </div>
          </div>
          {unavailableReason.canSwitchLocalhost ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                window.location.href = buildLocalhostEquivalentUrl();
              }}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              切换至 localhost
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* 添加新 Passkey */}
      <form
        onSubmit={(e) => void handleRegister(e)}
        className="space-y-4 border-b border-[hsl(var(--border))] pb-6"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[hsl(var(--primary)/0.1)] text-[hsl(var(--primary))]">
            <Fingerprint className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[hsl(var(--foreground))]">
              绑定新的 Passkey（macOS Touch ID / Windows Hello / 硬件密钥）
            </h3>
            <p className="mt-0.5 text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
              基于 FIDO2 / WebAuthn 国际标准，私钥永不离开本机安全芯片，天然防钓鱼。绑定后可在登录页一键刷指纹或面容直接登录。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3 pl-13">
          <div className="w-full max-w-xs">
            <FormFieldRow id="passkey-device-name" label="设备备注名称">
              <Input
                id="passkey-device-name"
                value={deviceName}
                maxLength={120}
                disabled={registering || !canBind}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="例如：MacBook Touch ID"
              />
            </FormFieldRow>
          </div>
          <Button type="submit" disabled={registering || !canBind}>
            <Plus className="h-4 w-4" />
            {registering ? '请在设备上验证指纹/面容...' : '添加 Passkey'}
          </Button>
        </div>
      </form>

      {/* 已绑定列表 */}
      <div className="space-y-3">
        <h3 className="text-sm font-medium text-[hsl(var(--foreground))]">
          已绑定的 Passkey（{passkeys.length}）
        </h3>
        {isLoading ? (
          <div className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
            加载中...
          </div>
        ) : passkeys.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[hsl(var(--border))] py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
            尚未绑定任何 Passkey，点击上方「添加 Passkey」即可体验指纹/面容一键登录
          </div>
        ) : (
          <div className="divide-y divide-[hsl(var(--border))] border-y border-[hsl(var(--border))]">
            {passkeys.map((pk) => (
              <div key={pk.id} className="flex items-center justify-between gap-4 py-3.5">
                <div className="flex items-start gap-3">
                  <Fingerprint className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--primary))]" />
                  <div>
                    <div className="text-sm font-medium text-[hsl(var(--foreground))]">
                      {pk.passkey_name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-4 text-xs text-[hsl(var(--muted-foreground))]">
                      <span>绑定于 {formatDateTime(pk.created_at)}</span>
                      <span>
                        最近使用：{pk.last_used_at ? formatDateTime(pk.last_used_at) : '尚未使用'}
                      </span>
                    </div>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-[hsl(var(--destructive))] hover:bg-[hsl(var(--destructive)/0.08)]"
                  onClick={() => setDeleteTarget(pk)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  移除
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="移除 Passkey 密钥"
        targetName={deleteTarget?.passkey_name ?? ''}
        impactSummary="移除后将无法再使用该设备的 Passkey 免密登录，仍可使用账号密码或 OTP 登录。"
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />
    </div>
  );
}

