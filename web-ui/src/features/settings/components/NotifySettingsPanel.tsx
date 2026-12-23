import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Pencil, Save, Send } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { NotifyTemplateEditDialog } from '@/features/settings/components/NotifyTemplateEditDialog';
import type { NotifyTemplateItem, SmtpConfigView } from '@/features/settings/types';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { SettingSwitchRow, Switch } from '@/shared/components/Switch';
import { useUrlTab } from '@/shared/hooks/useUrlTab';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { formatApiError } from '@/shared/utils/error';

const SMTP_SECURITY_OPTIONS = [
  { value: 'STARTTLS', label: 'STARTTLS（587 端口推荐）' },
  { value: 'SSL', label: 'SSL / TLS（465 端口）' },
  { value: 'NONE', label: '不加密（25 端口内网中继）' },
];

const NOTIFY_SUB_TABS = ['smtp', 'templates'] as const;

export function NotifySettingsPanel({ disabled }: { disabled: boolean }) {
  const queryClient = useQueryClient();
  const [subTab, setSubTab] = useUrlTab(NOTIFY_SUB_TABS, 'smtp', 'sub');
  const [editingTemplate, setEditingTemplate] = React.useState<NotifyTemplateItem | null>(null);
  const [testEmail, setTestEmail] = React.useState('');
  const [testError, setTestError] = React.useState<string | undefined>(undefined);

  const { data: smtp } = useQuery({
    queryKey: ['notify', 'smtp'],
    queryFn: () => apiRequest<SmtpConfigView>('/notify/smtp'),
  });

  const { data: templates = [], isLoading: templatesLoading } = useQuery({
    queryKey: ['notify', 'templates'],
    queryFn: () => apiRequest<NotifyTemplateItem[]>('/notify/templates'),
  });

  const [enabled, setEnabled] = React.useState(false);
  const [host, setHost] = React.useState('');
  const [port, setPort] = React.useState('587');
  const [security, setSecurity] = React.useState('STARTTLS');
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [fromEmail, setFromEmail] = React.useState('');
  const [fromName, setFromName] = React.useState('HopFort 安全中心');
  const [globalRecipients, setGlobalRecipients] = React.useState('');

  React.useEffect(() => {
    if (!smtp) return;
    setEnabled(smtp.enabled);
    setHost(smtp.host);
    setPort(String(smtp.port || 587));
    setSecurity(smtp.security || 'STARTTLS');
    setUsername(smtp.username);
    setPassword('');
    setFromEmail(smtp.from_email);
    setFromName(smtp.from_name || 'HopFort 安全中心');
    setGlobalRecipients(smtp.global_recipients);
  }, [smtp]);

  const saveSmtpMut = useMutation({
    mutationFn: () =>
      apiRequest('/notify/smtp', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          host: host.trim(),
          port: Number(port) || 587,
          security,
          username: username.trim(),
          password: password || undefined,
          from_email: fromEmail.trim(),
          from_name: fromName.trim(),
          global_recipients: globalRecipients.trim(),
        }),
      }),
    onSuccess: () => {
      setPassword('');
      toast.success('SMTP 邮件配置已保存');
      void queryClient.invalidateQueries({ queryKey: ['notify', 'smtp'] });
    },
    onError: (err) => toast.error(formatApiError(err, '保存 SMTP 配置失败')),
  });

  const testMut = useMutation({
    mutationFn: () =>
      apiRequest('/notify/smtp/test', {
        method: 'POST',
        body: JSON.stringify({ to_email: testEmail.trim() }),
      }),
    onSuccess: () => {
      setTestError(undefined);
      toast.success(`测试邮件已发送至 ${testEmail.trim()}`);
    },
    onError: (err) => {
      setTestError(formatApiError(err, '测试邮件发送失败'));
    },
  });

  const toggleTplMut = useMutation({
    mutationFn: ({ id, is_enabled }: { id: string; is_enabled: boolean }) =>
      apiRequest(`/notify/templates/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_enabled }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notify', 'templates'] });
    },
    onError: (err) => toast.error(formatApiError(err, '更新模板状态失败')),
  });

  return (
    <div className="max-w-4xl space-y-6">
      {/* 顶部双分段切换 */}
      <div className="flex items-center gap-1 border-b border-[hsl(var(--border))]">
        {(
          [
            { key: 'smtp', label: 'SMTP 发信配置' },
            { key: 'templates', label: `通知模板与事件范围（${templates.length}）` },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSubTab(t.key)}
            className={cn(
              'relative px-3.5 py-2 text-sm font-medium transition-colors',
              subTab === t.key
                ? 'text-[hsl(var(--primary))]'
                : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
            )}
          >
            {t.label}
            {subTab === t.key ? (
              <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[hsl(var(--primary))]" />
            ) : null}
          </button>
        ))}
      </div>

      {subTab === 'smtp' ? (
        <div className="space-y-7">
          <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
            <SettingSwitchRow
              title="启用 SMTP 邮件告警通知"
              description="开启后，在「通知模板与事件范围」中勾选启用的安全与运维事件将自动发送邮件通知"
              checked={enabled}
              disabled={disabled}
              onCheckedChange={setEnabled}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <FormFieldRow id="smtp-host" label="SMTP 服务器地址">
                  <Input
                    id="smtp-host"
                    disabled={disabled}
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="例如：smtp.exmail.qq.com 或 smtp.qiye.163.com"
                  />
                </FormFieldRow>
              </div>
              <FormFieldRow id="smtp-port" label="端口">
                <Input
                  id="smtp-port"
                  type="number"
                  min={1}
                  max={65535}
                  disabled={disabled}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                />
              </FormFieldRow>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormFieldRow id="smtp-security" label="传输加密方式">
                <AppSelect
                  value={security}
                  disabled={disabled}
                  onValueChange={(v) => {
                    setSecurity(v);
                    if (v === 'SSL' && port === '587') setPort('465');
                    if (v === 'STARTTLS' && port === '465') setPort('587');
                  }}
                  options={SMTP_SECURITY_OPTIONS}
                />
              </FormFieldRow>
              <FormFieldRow id="smtp-user" label="发信认证账号">
                <Input
                  id="smtp-user"
                  disabled={disabled}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="通常为发件人邮箱"
                />
              </FormFieldRow>
              <FormFieldRow id="smtp-pwd" label="SMTP 密码 / 授权码">
                <Input
                  id="smtp-pwd"
                  type="password"
                  disabled={disabled}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={smtp?.has_password ? '已加密保存，留空保持不变' : '输入邮箱授权码'}
                />
              </FormFieldRow>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormFieldRow id="smtp-from-email" label="发件人邮箱地址">
                <Input
                  id="smtp-from-email"
                  disabled={disabled}
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  placeholder="noreply@company.com"
                />
              </FormFieldRow>
              <FormFieldRow id="smtp-from-name" label="发件人显示名称">
                <Input
                  id="smtp-from-name"
                  disabled={disabled}
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  placeholder="HopFort 安全中心"
                />
              </FormFieldRow>
            </div>

            <FormFieldRow id="smtp-global-rcpt" label="全局默认告警收件人（支持逗号或换行分隔）">
              <textarea
                id="smtp-global-rcpt"
                rows={3}
                disabled={disabled}
                value={globalRecipients}
                onChange={(e) => setGlobalRecipients(e.target.value)}
                placeholder={'每行输入一个邮箱，或用逗号分隔，例如：\nadmin@company.com\nops-team@company.com'}
                className="w-full rounded-[var(--radius)] border border-[hsl(var(--border))] bg-transparent p-2.5 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))]"
              />
              <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                所有启用通知的事件默认均会发送至此处配置的全局收件人；单个模板也可按需追加或覆盖专属收件人。
              </p>
            </FormFieldRow>

            {!disabled ? (
              <div className="pt-1">
                <Button onClick={() => saveSmtpMut.mutate()} disabled={saveSmtpMut.isPending}>
                  <Save className="h-3.5 w-3.5" />
                  {saveSmtpMut.isPending ? '保存中...' : '保存 SMTP 配置'}
                </Button>
              </div>
            ) : null}
          </section>

          {/* 一键测试发信 */}
          {!disabled ? (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Mail className="h-4 w-4 text-[hsl(var(--primary))]" />
                发送测试邮件
              </div>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                先点击上方「保存 SMTP 配置」，再输入目标邮箱验证真实发信连通性。
              </p>
              <div className="flex flex-wrap items-start gap-2.5">
                <div className="w-full max-w-sm">
                  <Input
                    id="smtp-test-to"
                    invalid={Boolean(testError)}
                    value={testEmail}
                    onChange={(e) => {
                      setTestEmail(e.target.value);
                      if (testError) setTestError(undefined);
                    }}
                    placeholder="输入接收测试邮件的邮箱地址"
                  />
                  {testError ? (
                    <p className="mt-1 text-xs text-[hsl(var(--danger))]">{testError}</p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="h-9"
                  disabled={testMut.isPending}
                  onClick={() => {
                    if (!testEmail.trim() || !testEmail.includes('@')) {
                      setTestError('请输入有效的测试收件人邮箱');
                      return;
                    }
                    setTestError(undefined);
                    testMut.mutate();
                  }}
                >
                  <Send className="h-3.5 w-3.5" />
                  {testMut.isPending ? '发送中...' : '发送测试邮件'}
                </Button>
              </div>
            </section>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            勾选启用需要发送邮件告警的事件范围，点击「编辑」可自定义标题/HTML 文案、插入动态变量或配置该事件的专属收件人。
          </p>

          <div className="overflow-x-auto rounded-lg border border-[hsl(var(--border))]">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] text-xs text-[hsl(var(--muted-foreground))]">
                  <th className="px-3 py-2.5 font-medium">通知事件 / 标识</th>
                  <th className="px-3 py-2.5 font-medium">分类</th>
                  <th className="px-3 py-2.5 font-medium">标题模板</th>
                  <th className="px-3 py-2.5 font-medium">收件人策略</th>
                  <th className="px-3 py-2.5 text-center font-medium">启用</th>
                  <th className="px-3 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--border))]">
                {templatesLoading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
                      加载通知模板中...
                    </td>
                  </tr>
                ) : (
                  templates.map((tpl) => (
                    <tr key={tpl.id} className="hover:bg-[hsl(var(--muted)/0.35)]">
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-[hsl(var(--foreground))]">
                          {tpl.template_name}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                          {tpl.template_code} · {tpl.locale}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge tone={tpl.category === 'SECURITY' ? 'danger' : 'primary'}>
                          {tpl.category === 'SECURITY' ? '安全风控' : '运维灾备'}
                        </Badge>
                      </td>
                      <td className="max-w-[260px] break-words px-3 py-2.5 text-xs text-[hsl(var(--muted-foreground))]">
                        {tpl.subject_tpl}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs text-[hsl(var(--muted-foreground))]">
                        {tpl.extra_recipients
                          ? tpl.recipient_mode === 'OVERRIDE'
                            ? '仅专属收件人'
                            : '全局 + 专属'
                          : '全局默认'}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Switch
                          checked={tpl.is_enabled}
                          disabled={disabled || toggleTplMut.isPending}
                          onCheckedChange={(v) =>
                            toggleTplMut.mutate({ id: tpl.id, is_enabled: v })
                          }
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditingTemplate(tpl)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          编辑
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <NotifyTemplateEditDialog
        template={editingTemplate}
        onClose={() => setEditingTemplate(null)}
        disabled={disabled}
      />
    </div>
  );
}

