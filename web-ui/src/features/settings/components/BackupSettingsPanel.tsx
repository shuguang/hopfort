import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseBackup, Download, RefreshCw, RotateCcw, Trash2, Upload } from 'lucide-react';
import * as React from 'react';
import { useNavigate } from 'react-router-dom';

import { apiDownloadBlob, apiRequest, apiUpload, AUTH_TOKEN_STORAGE_KEY } from '@/api/client';
import { useAuthStore } from '@/features/auth/auth.store';
import type { BackupFileItem, BackupScheduleConfig } from '@/features/settings/types';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { ConfirmDeleteDialog } from '@/shared/components/ConfirmDeleteDialog';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { SettingSwitchRow } from '@/shared/components/Switch';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';
import { formatBytes, formatDateTime } from '@/shared/utils/format';

const BACKUP_INTERVAL_OPTIONS = [
  { value: '6', label: '每 6 小时' },
  { value: '12', label: '每 12 小时' },
  { value: '24', label: '每天（24 小时，推荐）' },
  { value: '72', label: '每 3 天（72 小时）' },
  { value: '168', label: '每周（168 小时）' },
];

const TRIGGER_KIND_META: Record<string, { label: string; tone: 'primary' | 'success' | 'warning' | 'neutral' }> = {
  MANUAL: { label: '手动备份', tone: 'primary' },
  AUTO: { label: '定时自动', tone: 'success' },
  PRE_RESTORE: { label: '恢复前快照', tone: 'warning' },
};

interface RestoreResult {
  restored_tables: number;
  restored_rows: number;
  pre_restore_backup: string;
}

export function BackupSettingsPanel({
  backupCfg,
  onChange,
  disabled,
}: {
  backupCfg: BackupScheduleConfig;
  onChange: (next: BackupScheduleConfig) => void;
  disabled: boolean;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const setUser = useAuthStore((s) => s.setUser);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [restoreTarget, setRestoreTarget] = React.useState<BackupFileItem | null>(null);
  const [uploadRestoreFile, setUploadRestoreFile] = React.useState<File | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<BackupFileItem | null>(null);

  const { data: backups = [], isLoading, isFetching, refetch } = useQuery({
    queryKey: ['settings', 'backups'],
    queryFn: () => apiRequest<BackupFileItem[]>('/backup/list'),
  });

  const handleRestoreDone = (res: RestoreResult) => {
    toast.success(
      `恢复成功（${res.restored_tables} 张表 / ${res.restored_rows} 行，已自动留存恢复前快照 ${res.pre_restore_backup}），请重新登录`,
    );
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    setUser(null);
    navigate('/login', { replace: true });
  };

  const createMut = useMutation({
    mutationFn: () =>
      apiRequest<BackupFileItem>('/backup/create', {
        method: 'POST',
        body: JSON.stringify({ include_audit_logs: backupCfg.include_audit_logs }),
      }),
    onSuccess: (info) => {
      toast.success(`备份已生成：${info.filename}（${info.table_count} 张表 / ${info.total_rows} 行）`);
      void queryClient.invalidateQueries({ queryKey: ['settings', 'backups'] });
    },
    onError: (err) => toast.error(formatApiError(err, '创建备份失败')),
  });

  const restoreFileMut = useMutation({
    mutationFn: (filename: string) =>
      apiRequest<RestoreResult>(`/backup/${encodeURIComponent(filename)}/restore`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setRestoreTarget(null);
      handleRestoreDone(res);
    },
    onError: (err) => toast.error(formatApiError(err, '恢复备份失败')),
  });

  const uploadRestoreMut = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return apiUpload<RestoreResult>('/backup/upload-restore', fd);
    },
    onSuccess: (res) => {
      setUploadRestoreFile(null);
      handleRestoreDone(res);
    },
    onError: (err) => toast.error(formatApiError(err, '上传恢复失败')),
  });

  const deleteMut = useMutation({
    mutationFn: (filename: string) =>
      apiRequest(`/backup/${encodeURIComponent(filename)}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleteTarget(null);
      toast.success('备份文件已删除');
      void queryClient.invalidateQueries({ queryKey: ['settings', 'backups'] });
    },
    onError: (err) => toast.error(formatApiError(err, '删除备份失败')),
  });

  const handleDownload = async (filename: string) => {
    try {
      const blob = await apiDownloadBlob(`/backup/${encodeURIComponent(filename)}/download`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(formatApiError(err, '下载备份失败'));
    }
  };

  return (
    <div className="max-w-4xl space-y-8">
      {/* 1. 定时自动备份策略 */}
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">定时自动备份策略</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            纯逻辑一致性事务快照 + Zstd 压缩 + AES-256-GCM 加密，修改后点击右上角「保存配置」生效
          </span>
        </div>

        <SettingSwitchRow
          title="启用定时自动备份"
          description="开启后由内置调度器按设定周期自动生成加密 .hfbak 快照，并可在「系统定时任务」中实时观测"
          checked={backupCfg.enabled}
          disabled={disabled}
          onCheckedChange={(v) => onChange({ ...backupCfg, enabled: v })}
        />

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <FormFieldRow id="backup-interval" label="自动备份周期">
            <AppSelect
              value={String(backupCfg.interval_hours)}
              disabled={disabled || !backupCfg.enabled}
              onValueChange={(v) => onChange({ ...backupCfg, interval_hours: Number(v) || 24 })}
              options={BACKUP_INTERVAL_OPTIONS}
            />
          </FormFieldRow>

          <FormFieldRow id="backup-retention" label="自动备份最大保留份数">
            <Input
              id="backup-retention"
              type="number"
              min={1}
              max={90}
              disabled={disabled || !backupCfg.enabled}
              value={String(backupCfg.retention_count)}
              onChange={(e) =>
                onChange({
                  ...backupCfg,
                  retention_count: Math.min(90, Math.max(1, Number(e.target.value) || 7)),
                })
              }
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              超出份数后自动清理最旧的定时备份（手动备份与恢复前快照永不自动删除）。
            </p>
          </FormFieldRow>
        </div>

        <SettingSwitchRow
          title="备份时包含审计日志表（tb_aud_*）"
          description="默认仅备份资产、凭据、IAM、授权策略与系统配置；开启后将一并备份登录/命令/会话审计记录（体积会显著增大）"
          checked={backupCfg.include_audit_logs}
          disabled={disabled}
          onCheckedChange={(v) => onChange({ ...backupCfg, include_audit_logs: v })}
        />
      </section>

      {/* 2. 手动备份与历史恢复 */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-semibold">备份归档与恢复（{backups.length}）</h3>
            <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
              执行恢复前系统会自动创建一份「恢复前快照」并在单事务内原子回灌，失败自动回滚。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              刷新
            </Button>
            {!disabled ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".hfbak"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) setUploadRestoreFile(file);
                    e.target.value = '';
                  }}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadRestoreMut.isPending}
                >
                  <Upload className="h-3.5 w-3.5" />
                  上传 .hfbak 恢复
                </Button>
                <Button
                  size="sm"
                  onClick={() => createMut.mutate()}
                  disabled={createMut.isPending}
                >
                  <DatabaseBackup className="h-3.5 w-3.5" />
                  {createMut.isPending ? '正在备份...' : '立即备份'}
                </Button>
              </>
            ) : null}
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-[hsl(var(--border))]">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead>
              <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                <th className="px-3 py-2.5 font-medium">备份文件</th>
                <th className="px-3 py-2.5 font-medium">来源</th>
                <th className="px-3 py-2.5 font-medium">数据规模</th>
                <th className="px-3 py-2.5 font-medium">文件大小</th>
                <th className="px-3 py-2.5 font-medium">创建时间</th>
                <th className="px-3 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[hsl(var(--border))]">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
                    正在加载备份列表...
                  </td>
                </tr>
              ) : backups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
                    暂无本地备份归档，点击右上角「立即备份」生成首个加密快照
                  </td>
                </tr>
              ) : (
                backups.map((b) => {
                  const meta = TRIGGER_KIND_META[b.trigger_kind] ?? {
                    label: b.trigger_kind,
                    tone: 'neutral' as const,
                  };
                  return (
                    <tr key={b.filename} className="hover:bg-[hsl(var(--muted)/0.35)]">
                      <td className="px-3 py-2.5">
                        <div className="font-mono text-xs font-medium text-[hsl(var(--foreground))]">
                          {b.filename}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                          SHA-256: {b.sha256_short}…
                          {b.include_audit_logs ? ' · 含审计日志' : ''}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs text-[hsl(var(--muted-foreground))]">
                        {b.table_count} 张表 · {b.total_rows.toLocaleString()} 行
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                        {formatBytes(b.size_bytes)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs text-[hsl(var(--muted-foreground))]">
                        {formatDateTime(b.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {!disabled ? (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                data-tooltip="下载加密备份归档到本地"
                                onClick={() => void handleDownload(b.filename)}
                              >
                                <Download className="h-3.5 w-3.5" />
                                下载
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
                                onClick={() => setRestoreTarget(b)}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                恢复
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleteTarget(b)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-[hsl(var(--destructive))]" />
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDeleteDialog
        open={Boolean(restoreTarget)}
        onOpenChange={(open) => !open && setRestoreTarget(null)}
        title="从备份恢复系统数据"
        targetName={restoreTarget?.filename ?? ''}
        impactSummary="恢复将覆盖当前数据库中的业务数据（系统会自动先生成一份恢复前快照）。恢复完成后所有在线账号需重新登录。"
        confirmLabel="确认恢复"
        loading={restoreFileMut.isPending}
        onConfirm={() => restoreTarget && restoreFileMut.mutate(restoreTarget.filename)}
      />

      <ConfirmDeleteDialog
        open={Boolean(uploadRestoreFile)}
        onOpenChange={(open) => !open && setUploadRestoreFile(null)}
        title="上传备份并恢复系统数据"
        targetName={uploadRestoreFile?.name ?? ''}
        impactSummary="将校验文件 SHA-256 与加密签名，自动先创建恢复前快照并在单事务内覆盖当前数据。恢复完成后需重新登录。"
        confirmLabel="确认上传并恢复"
        loading={uploadRestoreMut.isPending}
        onConfirm={() => uploadRestoreFile && uploadRestoreMut.mutate(uploadRestoreFile)}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除备份文件"
        targetName={deleteTarget?.filename ?? ''}
        impactSummary="删除后将永久移除磁盘上的该份加密备份文件，不可撤销。"
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.filename)}
      />
    </div>
  );
}

