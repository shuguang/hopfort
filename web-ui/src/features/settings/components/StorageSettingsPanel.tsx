import type { StorageConfig } from '@/features/settings/types';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { cn } from '@/shared/utils/cn';

const RETENTION_PRESETS = [
  { label: '30 天', value: 30 },
  { label: '90 天', value: 90 },
  { label: '180 天（等保要求）', value: 180 },
  { label: '365 天', value: 365 },
  { label: '永不清理', value: 0 },
] as const;

export function StorageSettingsPanel({
  storageCfg,
  onStorageChange,
  disabled,
}: {
  storageCfg: StorageConfig;
  onStorageChange: (next: StorageConfig) => void;
  disabled: boolean;
}) {
  return (
    <div className="max-w-4xl space-y-6">
      <section className="space-y-4">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">录像与审计日志保留策略</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            内置定时任务每日自动清理超期录像文件与审计日志（填 0 表示永久保留）
          </span>
        </div>

        <FormFieldRow id="set-rec-dir" label="本地录像存储目录（只读）">
          <div className="max-w-md">
            <Input
              id="set-rec-dir"
              value={storageCfg.recording_dir}
              readOnly
              className="bg-[hsl(var(--muted)/0.45)] font-mono text-xs text-[hsl(var(--muted-foreground))]"
            />
          </div>
          <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
            通过环境变量 HOPFORT_RECORDING_DIR 指定，防止运行期修改导致历史索引失效。
          </p>
        </FormFieldRow>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <FormFieldRow id="set-ret-days" label="录像文件保留天数">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {RETENTION_PRESETS.map((p) => {
                const active = storageCfg.retention_days === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    disabled={disabled}
                    onClick={() => onStorageChange({ ...storageCfg, retention_days: p.value })}
                    className={cn(
                      'h-7 rounded-md border px-2.5 text-xs transition-colors disabled:opacity-50',
                      active
                        ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
                        : 'border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <Input
              id="set-ret-days"
              type="number"
              min={0}
              disabled={disabled}
              value={String(storageCfg.retention_days)}
              onChange={(e) =>
                onStorageChange({
                  ...storageCfg,
                  retention_days: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              作用于本地磁盘 SSH（.cast）与 RDP（.guac）会话录像文件。
            </p>
          </FormFieldRow>

          <FormFieldRow id="set-audit-ret-days" label="审计与操作日志保留天数">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {RETENTION_PRESETS.map((p) => {
                const active = storageCfg.audit_log_retention_days === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onStorageChange({ ...storageCfg, audit_log_retention_days: p.value })
                    }
                    className={cn(
                      'h-7 rounded-md border px-2.5 text-xs transition-colors disabled:opacity-50',
                      active
                        ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.1)] font-medium text-[hsl(var(--primary))]'
                        : 'border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <Input
              id="set-audit-ret-days"
              type="number"
              min={0}
              disabled={disabled}
              value={String(storageCfg.audit_log_retention_days)}
              onChange={(e) =>
                onStorageChange({
                  ...storageCfg,
                  audit_log_retention_days: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              覆盖登录日志、变更日志、历史会话/命令与文件传输审计（等保要求 ≥ 180 天）。
            </p>
          </FormFieldRow>
        </div>
      </section>
    </div>
  );
}
