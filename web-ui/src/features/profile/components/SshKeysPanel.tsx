import { Check, Copy, Save, Terminal } from 'lucide-react';
import * as React from 'react';

import { authApi, type UserProfile } from '@/features/auth/auth.api';
import { Button } from '@/shared/components/Button';
import {
  DEFAULT_PUBLIC_SETTINGS,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import { toast } from '@/shared/stores/toast.store';
import { formatApiError } from '@/shared/utils/error';

interface SshKeysPanelProps {
  user: UserProfile;
  onRefreshUser: () => Promise<void>;
}

export function SshKeysPanel({ user, onRefreshUser }: SshKeysPanelProps) {
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const [keysText, setKeysText] = React.useState(() => user.ssh_public_keys.join('\n'));
  const [saving, setSaving] = React.useState(false);
  const [copiedCmd, setCopiedCmd] = React.useState<string | null>(null);

  React.useEffect(() => {
    setKeysText(user.ssh_public_keys.join('\n'));
  }, [user.ssh_public_keys]);

  const gatewayHost = window.location.hostname || '127.0.0.1';
  const sshAddr = publicSettings.native_ssh_addr || '0.0.0.0:2222';
  const sshPort = sshAddr.split(':').pop() || '2222';
  const menuCmd = `ssh -p ${sshPort} ${user.username}@${gatewayHost}`;
  const directCmd = `ssh -p ${sshPort} "${user.username}#root#<资产名>"@${gatewayHost}`;

  const handleSave = async () => {
    setSaving(true);
    try {
      const keys = keysText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await authApi.updateSshKeys(keys);
      await onRefreshUser();
      toast.success('个人 SSH 公钥已保存');
    } catch (err) {
      toast.error(formatApiError(err, '保存公钥失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCmd(key);
      toast.success('命令已复制到剪贴板');
      window.setTimeout(() => setCopiedCmd(null), 1800);
    } catch {
      toast.error('复制失败');
    }
  };

  return (
    <div className="max-w-3xl space-y-8">
      <div className="space-y-3">
        <div>
          <label
            htmlFor="profile-ssh-keys"
            className="text-sm font-medium text-[hsl(var(--foreground))]"
          >
            已授权的个人 SSH 公钥
          </label>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            每行粘贴一条 OpenSSH 公钥（支持 <code>ssh-ed25519</code>、<code>ssh-rsa</code>、
            <code>ecdsa-sha2-*</code>），用于连接本堡垒机 <code>:2222</code> 原生 SSH 网关免密认证。
          </p>
        </div>

        <textarea
          id="profile-ssh-keys"
          rows={6}
          value={keysText}
          onChange={(e) => setKeysText(e.target.value)}
          placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... user@macbook"
          className="w-full rounded-lg border border-[hsl(var(--border))] bg-transparent p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))]"
        />

        <div>
          <Button disabled={saving} onClick={() => void handleSave()}>
            <Save className="h-3.5 w-3.5" />
            {saving ? '保存中...' : '保存公钥'}
          </Button>
        </div>
      </div>

      {/* :2222 原生 SSH 网关连接速查 */}
      <div className="space-y-3 border-t border-[hsl(var(--border))] pt-6">
        <div className="flex items-center gap-2 text-sm font-medium text-[hsl(var(--foreground))]">
          <Terminal className="h-4 w-4 text-[hsl(var(--primary))]" />
          原生 SSH 客户端（:2222）连接速查
        </div>
        {!publicSettings.native_ssh_enabled ? (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            管理员当前已关闭原生 SSH / SFTP 网关（:2222），暂时无法使用本地 SSH 客户端直连。您仍可提前维护个人公钥，网关重新开启后立即生效。
          </p>
        ) : publicSettings.native_ssh_disable_password_auth ? (
          <p className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
            当前网关已启用「仅公钥登录」策略（已禁用密码认证），连接前请确保上方已保存您的个人 SSH 公钥。
          </p>
        ) : null}
        {publicSettings.native_ssh_host_fingerprint ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <span>网关主机指纹（Ed25519）：</span>
            <code className="rounded bg-[hsl(var(--muted)/0.6)] px-1.5 py-0.5 font-mono text-[11px] text-[hsl(var(--foreground))]">
              {publicSettings.native_ssh_host_fingerprint}
            </code>
          </div>
        ) : null}
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          在本地 Terminal、iTerm2、Xshell、FinalShell 或 Tabby 中均可使用以下命令直连（所有会话同样受权限、命令拦截与审计录像管控）：
        </p>

        <div className="space-y-2.5">
          {[
            {
              key: 'menu',
              title: '方式一：交互式资产菜单（推荐，适用于所有客户端）',
              cmd: menuCmd,
            },
            {
              key: 'direct',
              title: '方式二：一步直达指定主机（支持 # / @ / + 三种分隔符）',
              cmd: directCmd,
            },
          ].map((item) => (
            <div
              key={item.key}
              className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] p-3"
            >
              <div className="mb-1.5 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                {item.title}
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="overflow-x-auto font-mono text-xs text-[hsl(var(--foreground))]">
                  {item.cmd}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleCopy(item.key, item.cmd)}
                >
                  {copiedCmd === item.key ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  复制
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

