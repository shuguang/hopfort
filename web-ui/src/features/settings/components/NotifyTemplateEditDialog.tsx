import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Save } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import type { NotifyTemplateItem } from '@/features/settings/types';
import { AppDialog } from '@/shared/components/AppDialog';
import { AppSelect } from '@/shared/components/AppSelect';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { RichTextEditor, type RichTextEditorHandle } from '@/shared/components/RichTextEditor';
import { SettingSwitchRow } from '@/shared/components/Switch';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { formatApiError } from '@/shared/utils/error';

interface NotifyTemplateEditDialogProps {
  template: NotifyTemplateItem | null;
  onClose: () => void;
  disabled: boolean;
}

const FORMAT_OPTIONS = [
  { value: 'HTML', label: 'HTML 富文本（推荐）' },
  { value: 'TEXT', label: '纯文本（TEXT）' },
];

const RECIPIENT_MODE_OPTIONS = [
  { value: 'APPEND', label: '全局 + 专属同时发送（去重并集，推荐）' },
  { value: 'OVERRIDE', label: '仅发送给下方专属收件人（免打扰全局）' },
];

export function NotifyTemplateEditDialog({
  template,
  onClose,
  disabled,
}: NotifyTemplateEditDialogProps) {
  const queryClient = useQueryClient();
  const richRef = React.useRef<RichTextEditorHandle | null>(null);
  const plainRef = React.useRef<HTMLTextAreaElement | null>(null);

  const [name, setName] = React.useState('');
  const [subject, setSubject] = React.useState('');
  const [body, setBody] = React.useState('');
  const [format, setFormat] = React.useState('HTML');
  const [recipientMode, setRecipientMode] = React.useState('APPEND');
  const [extraRecipients, setExtraRecipients] = React.useState('');
  const [isEnabled, setIsEnabled] = React.useState(true);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [errors, setErrors] = React.useState<{ subject?: string; body?: string }>({});

  React.useEffect(() => {
    if (template) {
      setName(template.template_name);
      setSubject(template.subject_tpl);
      setBody(template.body_tpl);
      setFormat(template.content_format || 'HTML');
      setRecipientMode(template.recipient_mode || 'APPEND');
      setExtraRecipients(template.extra_recipients || '');
      setIsEnabled(template.is_enabled);
      setErrors({});
    }
  }, [template]);

  const saveMut = useMutation({
    mutationFn: () =>
      apiRequest(`/notify/templates/${template!.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          template_name: name.trim() || template!.template_name,
          subject_tpl: subject.trim(),
          body_tpl: body,
          content_format: format,
          extra_recipients: extraRecipients.trim(),
          recipient_mode: recipientMode,
          is_enabled: isEnabled,
        }),
      }),
    onSuccess: () => {
      toast.success('通知模板已保存');
      void queryClient.invalidateQueries({ queryKey: ['notify', 'templates'] });
      onClose();
    },
    onError: (err) => toast.error(formatApiError(err, '保存通知模板失败')),
  });

  const resetMut = useMutation({
    mutationFn: () =>
      apiRequest(`/notify/templates/${template!.id}/reset`, {
        method: 'POST',
      }),
    onSuccess: () => {
      toast.success('已恢复官方默认模板');
      void queryClient.invalidateQueries({ queryKey: ['notify', 'templates'] });
      onClose();
    },
    onError: (err) => toast.error(formatApiError(err, '恢复默认模板失败')),
  });

  const insertVar = (varName: string) => {
    const token = `{{${varName}}}`;
    if (format === 'HTML' && richRef.current) {
      richRef.current.insertText(token);
      return;
    }
    const el = plainRef.current;
    if (!el) {
      setBody((prev) => `${prev}${token}`);
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const next = `${body.slice(0, start)}${token}${body.slice(end)}`;
    setBody(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: { subject?: string; body?: string } = {};
    if (!subject.trim()) errs.subject = '请输入邮件标题模板';
    const plainBody = body.replace(/<[^>]*>/g, '').trim();
    if (!body.trim() || (format === 'HTML' && !plainBody)) {
      errs.body = '请输入邮件正文模板';
    }
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    setErrors({});
    saveMut.mutate();
  };

  const formId = 'notify-template-edit-form';

  return (
    <AppDialog
      open={Boolean(template)}
      onOpenChange={(open) => !open && onClose()}
      size="LG"
      fullscreenable
      onFullscreenChange={setIsFullscreen}
      contentClassName="h-[560px] max-h-[62vh]"
      bodyClassName="px-5 py-4"
      title={`编辑通知模板 · ${template?.template_code ?? ''}`}
      description={`语言区域：${template?.locale ?? 'zh-CN'} · 支持点击变量标签一键插入正文光标处`}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          {template?.is_builtin && !disabled ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={resetMut.isPending || saveMut.isPending}
              onClick={() => resetMut.mutate()}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              恢复默认文案
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              取消
            </Button>
            {!disabled ? (
              <Button type="submit" form={formId} disabled={saveMut.isPending}>
                <Save className="h-3.5 w-3.5" />
                {saveMut.isPending ? '保存中...' : '保存模板'}
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate className="space-y-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormFieldRow id="tpl-name" label="模板名称">
            <Input
              id="tpl-name"
              disabled={disabled}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </FormFieldRow>

          <FormFieldRow id="tpl-format" label="正文格式">
            <AppSelect
              value={format}
              disabled={disabled}
              onValueChange={setFormat}
              options={FORMAT_OPTIONS}
            />
          </FormFieldRow>
        </div>

        <FormFieldRow id="tpl-subject" label="邮件标题模板" required error={errors.subject}>
          <Input
            id="tpl-subject"
            disabled={disabled}
            invalid={Boolean(errors.subject)}
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              if (errors.subject) setErrors((p) => ({ ...p, subject: undefined }));
            }}
          />
        </FormFieldRow>

        {template && template.available_vars.length > 0 ? (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              可用变量（点击插入正文光标处）：
            </div>
            <div className="flex flex-wrap gap-1.5">
              {template.available_vars.map((v) => (
                <button
                  key={v.var}
                  type="button"
                  disabled={disabled}
                  onClick={() => insertVar(v.var)}
                  className="rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-2 py-1 text-[11px] text-[hsl(var(--foreground))] transition-colors hover:border-[hsl(var(--primary))] hover:text-[hsl(var(--primary))]"
                  data-tooltip={`插入 {{${v.var}}}`}
                >
                  <span className="font-mono text-[hsl(var(--primary))]">{`{{${v.var}}}`}</span>
                  <span className="ml-1 text-[hsl(var(--muted-foreground))]">{v.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <FormFieldRow id="tpl-body" label="邮件正文模板" required error={errors.body}>
          {format === 'HTML' ? (
            <RichTextEditor
              ref={richRef}
              id="tpl-body"
              value={body}
              disabled={disabled}
              invalid={Boolean(errors.body)}
              expanded={isFullscreen}
              onChange={(nextHtml) => {
                setBody(nextHtml);
                if (errors.body) setErrors((p) => ({ ...p, body: undefined }));
              }}
            />
          ) : (
            <textarea
              ref={plainRef}
              id="tpl-body"
              rows={isFullscreen ? 14 : 6}
              disabled={disabled}
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                if (errors.body) setErrors((p) => ({ ...p, body: undefined }));
              }}
              className={cn(
                'w-full rounded-[var(--radius)] border bg-transparent p-2.5 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2',
                errors.body
                  ? 'border-[hsl(var(--danger))] focus:ring-[hsl(var(--danger)/0.35)]'
                  : 'border-[hsl(var(--border))] focus:ring-[hsl(var(--primary))]',
              )}
            />
          )}
        </FormFieldRow>

        <div className="space-y-3 border-t border-[hsl(var(--border))] pt-3">
          <FormFieldRow id="tpl-rcpt-mode" label="收件人路由策略">
            <AppSelect
              value={recipientMode}
              disabled={disabled}
              onValueChange={setRecipientMode}
              options={RECIPIENT_MODE_OPTIONS}
            />
          </FormFieldRow>

          <FormFieldRow id="tpl-extra-rcpt" label="专属收件人（可选，支持每行一个或英文逗号分隔）">
            <textarea
              id="tpl-extra-rcpt"
              rows={3}
              disabled={disabled}
              value={extraRecipients}
              onChange={(e) => setExtraRecipients(e.target.value)}
              placeholder={'每行输入一个邮箱，或用逗号分隔，例如：\nsec@company.com\ndba@company.com'}
              className="w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent p-2.5 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))]"
            />
          </FormFieldRow>
        </div>

        <SettingSwitchRow
          title="启用此事件通知"
          description="关闭后该类事件将不再触发告警邮件"
          checked={isEnabled}
          disabled={disabled}
          onCheckedChange={setIsEnabled}
        />
      </form>
    </AppDialog>
  );
}
