import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Braces, Lock, Users } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AppDialog } from '@/shared/components/AppDialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { FIELD_ERROR_CLASS, Input } from '@/shared/components/Input';
import { PERMISSIONS } from '@/shared/constants/permissions';
import { useHasPerm } from '@/shared/hooks/usePermission';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import {
  type CmdSnippetItem,
  extractTemplateVariables,
  SNIPPET_CATEGORY_PRESETS,
} from '@/shared/utils/snippetTemplate';

interface SnippetFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingSnippet?: CmdSnippetItem | null;
  initialCommand?: string;
  initialTitle?: string;
  initialCategory?: string;
  initialRemark?: string;
  dialogTitle?: string;
  forcePrivate?: boolean;
  onSaved?: (item: CmdSnippetItem) => void;
}

export function SnippetFormDialog({
  open,
  onOpenChange,
  editingSnippet = null,
  initialCommand = '',
  initialTitle = '',
  initialCategory = '日常巡检',
  initialRemark = '',
  dialogTitle,
  forcePrivate = false,
  onSaved,
}: SnippetFormDialogProps) {
  const queryClient = useQueryClient();
  const canShare = useHasPerm(
    editingSnippet
      ? PERMISSIONS.OPS_SNIPPET_SHARED_UPDATE
      : PERMISSIONS.OPS_SNIPPET_SHARED_CREATE,
  );

  const [title, setTitle] = React.useState('');
  const [category, setCategory] = React.useState<string>('日常巡检');
  const [scopeType, setScopeType] = React.useState<'PRIVATE' | 'SHARED'>('PRIVATE');
  const [commandBody, setCommandBody] = React.useState('');
  const [remark, setRemark] = React.useState('');
  const [errors, setErrors] = React.useState<{ title?: string; commandBody?: string }>({});

  React.useEffect(() => {
    if (!open) return;
    setErrors({});
    if (editingSnippet) {
      setTitle(editingSnippet.snippet_title);
      setCategory(editingSnippet.category_label || '默认分组');
      setScopeType(editingSnippet.scope_type);
      setCommandBody(editingSnippet.command_body);
      setRemark(editingSnippet.remark || '');
    } else {
      setTitle(initialTitle);
      setCategory(initialCategory || '日常巡检');
      setScopeType('PRIVATE');
      setCommandBody(initialCommand);
      setRemark(initialRemark);
    }
  }, [open, editingSnippet, initialCommand, initialTitle, initialCategory, initialRemark]);

  const detectedVars = React.useMemo(() => extractTemplateVariables(commandBody), [commandBody]);

  const saveMut = useMutation({
    mutationFn: () => {
      const payload = {
        snippet_title: title.trim(),
        category_label: category.trim() || '默认分组',
        command_body: commandBody.trim(),
        scope_type: !forcePrivate && canShare ? scopeType : 'PRIVATE',
        remark: remark.trim(),
      };
      if (editingSnippet) {
        return apiRequest<CmdSnippetItem>(`/ops/snippets/${editingSnippet.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest<CmdSnippetItem>('/ops/snippets', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (saved) => {
      toast.success(editingSnippet ? '命令集已更新' : '已保存到命令集');
      void queryClient.invalidateQueries({ queryKey: ['ops', 'snippets'] });
      onSaved?.(saved);
      onOpenChange(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存命令失败'),
  });

  const handleSubmit = () => {
    const nextErrs: { title?: string; commandBody?: string } = {};
    if (!title.trim()) nextErrs.title = '请输入命令名称';
    if (!commandBody.trim()) nextErrs.commandBody = '请输入 Shell 命令内容';
    if (Object.keys(nextErrs).length > 0) {
      setErrors(nextErrs);
      return;
    }
    setErrors({});
    saveMut.mutate();
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={dialogTitle ?? (editingSnippet ? '编辑命令集条目' : '新建常用命令')}
      description="支持多行 Shell 脚本与 {{变量名:默认值}} 动态参数占位符，可在单终端与批量广播中一键调用"
      size="MD"
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={saveMut.isPending}>
            {saveMut.isPending ? '保存中...' : '保存命令'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <FormFieldRow id="snip-title" label="命令名称" required error={errors.title}>
            <Input
              id="snip-title"
              invalid={Boolean(errors.title)}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (errors.title) setErrors((p) => ({ ...p, title: undefined }));
              }}
              placeholder="例如：查看 Nginx 最近错误日志"
            />
          </FormFieldRow>

          <FormFieldRow id="snip-cat" label="分类分组">
            <Input
              id="snip-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="输入或点选下方常用分类"
            />
          </FormFieldRow>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[hsl(var(--muted-foreground))]">常用分类：</span>
          {SNIPPET_CATEGORY_PRESETS.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={cn(
                'rounded px-2 py-0.5 transition-colors',
                category === cat
                  ? 'bg-[hsl(var(--primary)/0.15)] font-medium text-[hsl(var(--primary))]'
                  : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
              )}
            >
              {cat}
            </button>
          ))}
        </div>

        {canShare && !forcePrivate ? (
          <div className="flex items-center gap-2 text-xs">
            <span className="shrink-0 font-medium text-[hsl(var(--foreground))]">可见作用域</span>
            <div className="inline-flex rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] p-0.5">
              <button
                type="button"
                onClick={() => setScopeType('PRIVATE')}
                className={cn(
                  'flex items-center gap-1.5 rounded-[calc(var(--radius)-2px)] px-3 py-1 font-medium transition-colors',
                  scopeType === 'PRIVATE'
                    ? 'bg-[hsl(var(--background))] text-[hsl(var(--primary))] shadow-xs'
                    : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                )}
              >
                <Lock className="h-3 w-3" />
                我的命令（仅自己可见）
              </button>
              <button
                type="button"
                onClick={() => setScopeType('SHARED')}
                className={cn(
                  'flex items-center gap-1.5 rounded-[calc(var(--radius)-2px)] px-3 py-1 font-medium transition-colors',
                  scopeType === 'SHARED'
                    ? 'bg-[hsl(var(--background))] text-[hsl(var(--primary))] shadow-xs'
                    : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                )}
              >
                <Users className="h-3 w-3" />
                团队共享（全员可一键调用）
              </button>
            </div>
          </div>
        ) : null}

        <FormFieldRow
          id="snip-body"
          label="Shell 命令内容（支持 {{变量名}} 或 {{变量名:默认值}}）"
          required
          error={errors.commandBody}
        >
          <textarea
            id="snip-body"
            rows={4}
            value={commandBody}
            onChange={(e) => {
              setCommandBody(e.target.value);
              if (errors.commandBody) setErrors((p) => ({ ...p, commandBody: undefined }));
            }}
            placeholder="例如：journalctl -u {{service:nginx}} -n {{lines:100}} --no-pager"
            className={cn(
              'w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-[hsl(var(--primary))] focus:ring-2 focus:ring-[hsl(var(--primary)/0.15)]',
              errors.commandBody && FIELD_ERROR_CLASS,
            )}
          />
        </FormFieldRow>

        {detectedVars.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] px-3 py-2 text-xs">
            <Braces className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary))]" />
            <span className="text-[hsl(var(--muted-foreground))]">检测到动态参数：</span>
            {detectedVars.map((v) => (
              <Badge key={v.name} tone="primary" className="font-mono">
                {v.name}
                {v.defaultValue ? ` = ${v.defaultValue}` : ''}
              </Badge>
            ))}
          </div>
        ) : null}

        <FormFieldRow id="snip-remark" label="说明备注（可选）">
          <Input
            id="snip-remark"
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            placeholder="简要说明适用场景或注意事项"
          />
        </FormFieldRow>
      </div>
    </AppDialog>
  );
}

