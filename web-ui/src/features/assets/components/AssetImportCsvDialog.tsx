import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';

interface AssetImportCsvDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupOptions: Array<{ value: string; label: string }>;
  defaultGroupId: string;
}

const DEFAULT_CSV_SAMPLE =
  'asset_name,os_type,address,port\nprod-web-01,LINUX,10.0.1.10,22\nwin-dc-01,WINDOWS,10.0.2.20,3389';

/** CSV 批量导入资产弹窗 */
export function AssetImportCsvDialog({
  open,
  onOpenChange,
  groupOptions,
  defaultGroupId,
}: AssetImportCsvDialogProps) {
  const queryClient = useQueryClient();
  const [groupId, setGroupId] = React.useState(defaultGroupId);
  const [csvText, setCsvText] = React.useState(DEFAULT_CSV_SAMPLE);
  const [importErrors, setImportErrors] = React.useState<string[]>([]);

  React.useEffect(() => {
    if (open) {
      setImportErrors([]);
      if (defaultGroupId) {
        setGroupId(defaultGroupId);
      }
    }
  }, [open, defaultGroupId]);

  const importMut = useMutation({
    mutationFn: () =>
      apiRequest<{ imported: number; errors: string[] }>('/assets/import-csv', {
        method: 'POST',
        body: JSON.stringify({
          group_id: groupId,
          csv_text: csvText,
        }),
      }),
    onSuccess: (res) => {
      const failedCount = res.errors?.length ?? 0;
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['asset-groups'] });
      if (failedCount > 0) {
        setImportErrors(res.errors);
        toast.info(`CSV 导入完成：成功 ${res.imported} 台，失败 ${failedCount} 行，请查看下方错误明细`);
      } else {
        toast.success(`CSV 导入完成：成功导入 ${res.imported} 台资产`);
        onOpenChange(false);
      }
    },
    onError: (err) => toast.error(formatApiError(err, 'CSV 导入失败')),
  });

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="CSV 批量导入资产"
      description="每行格式：asset_name,os_type(LINUX/WINDOWS),address,port"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          <Button onClick={() => importMut.mutate()} disabled={importMut.isPending || !groupId}>
            {importMut.isPending ? '导入中...' : '开始导入'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <FormFieldRow id="csv-group" label="导入目标分组" required>
          <AppSelect value={groupId} onValueChange={setGroupId} options={groupOptions} />
        </FormFieldRow>
        <textarea
          rows={6}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          className="w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent p-2.5 font-mono text-xs"
        />
        {importErrors.length > 0 && (
          <div className="max-h-36 overflow-auto rounded-[var(--radius)] border border-red-200 bg-red-50/70 p-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            <div className="mb-1 font-medium">以下 {importErrors.length} 行未导入：</div>
            <ul className="list-disc space-y-0.5 pl-4">
              {importErrors.map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </AppDialog>
  );
}

