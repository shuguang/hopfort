import { Check, Copy, Terminal } from 'lucide-react';
import * as React from 'react';

import type { SshGatewayConfig } from '@/features/settings/types';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { SettingSwitchRow } from '@/shared/components/Switch';
import { DEFAULT_PORTS } from '@/shared/constants/defaults';
import {
  DEFAULT_PUBLIC_SETTINGS,
  usePublicSettings,
} from '@/shared/hooks/usePublicSettings';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';

const SAMPLE_BANNER =
  '欢迎登录 HopFort 运维安全堡垒机。本系统所有操作均受全程录像与指令审计，未经授权禁止访问。';

function extractPort(addr: string): string {
  const idx = addr.lastIndexOf(':');
  if (idx > 0) {
    const port = addr.slice(idx + 1).trim();
    if (/^\d+$/.test(port)) return port;
  }
  return String(DEFAULT_PORTS.NATIVE_SSH_GATEWAY);
}

export function SshGatewaySettingsPanel({
  gwCfg,
  onChange,
  disabled,
}: {
  gwCfg: SshGatewayConfig;
  onChange: (next: SshGatewayConfig) => void;
  disabled: boolean;
}) {
  const { data: publicSettings = DEFAULT_PUBLIC_SETTINGS } = usePublicSettings();
  const [copiedFp, setCopiedFp] = React.useState(false);
  const [copiedCmd, setCopiedCmd] = React.useState<string | null>(null);

  const envSshDisabled = !publicSettings.native_ssh_env_enabled;
  const sshAddr = publicSettings.native_ssh_addr || `0.0.0.0:${DEFAULT_PORTS.NATIVE_SSH_GATEWAY}`;
  const sshPort = extractPort(sshAddr);
  const gatewayHost = window.location.hostname || '127.0.0.1';
  const fingerprint = publicSettings.native_ssh_host_fingerprint;

  const usageExamples = [
    {
      key: 'tui',
      title: '方式一：交互式资产菜单（推荐，输入 /关键词 搜索、输入编号回车连接）',
      cmd: `ssh -p ${sshPort} <用户名>@${gatewayHost}`,
    },
    {
      key: 'direct',
      title: '方式二：一步直达目标主机（支持 # / @ / + 三种分隔符，资产支持名称或 IP）',
      cmd: `ssh -p ${sshPort} "<用户名>#<目标账号>#<资产名或IP>"@${gatewayHost}`,
    },
    {
      key: 'forward',
      title: '方式三：本地端口转发（需开启上方转发开关、命中白名单且授权策略允许；文件传输请使用 Web 控制台 SFTP）',
      cmd: `ssh -p ${sshPort} -N -L 13306:127.0.0.1:3306 "<用户名>#<目标账号>#<资产名或IP>"@${gatewayHost}`,
    },
  ];

  const handleCopyCmd = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(key);
      toast.success('示例命令已复制');
      window.setTimeout(() => setCopiedCmd(null), 1800);
    } catch {
      toast.error('复制失败，请手动复制');
    }
  };

  const handleCopyFingerprint = async () => {
    if (!fingerprint) return;
    try {
      await navigator.clipboard.writeText(fingerprint);
      setCopiedFp(true);
      toast.success('已复制主机密钥指纹');
      window.setTimeout(() => setCopiedFp(false), 1800);
    } catch {
      toast.error('复制失败，请手动复制');
    }
  };

  return (
    <div className="max-w-4xl space-y-7">
      {/* 1. 服务开关与网络标识 */}
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">服务状态与主机标识</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            供本地 Terminal / iTerm2 / Xshell / WinSCP / VS Code Remote-SSH 直连
          </span>
        </div>

        <SettingSwitchRow
          title="启用原生 SSH / SFTP 网关"
          description={
            envSshDisabled
              ? '当前已由部署环境变量 HOPFORT_SSH_ENABLED=false 强制禁用，如需开启请修改服务启动配置并重启'
              : `开启后实时绑定监听 ${sshAddr}，允许已授权用户通过本地客户端接入；关闭后立即释放监听端口，不再接受新连接`
          }
          checked={!envSshDisabled && gwCfg.enabled}
          disabled={disabled || envSshDisabled}
          onCheckedChange={(v) => onChange({ ...gwCfg, enabled: v })}
        />

        <div className="grid grid-cols-1 gap-5 pt-1 sm:grid-cols-2">
          <FormFieldRow id="ssh-gw-addr" label="监听地址（只读）">
            <Input
              id="ssh-gw-addr"
              value={sshAddr}
              readOnly
              className="bg-[hsl(var(--muted)/0.45)] font-mono text-xs text-[hsl(var(--muted-foreground))]"
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              通过环境变量 <code>HOPFORT_SSH_ADDR</code> 指定，避免容器端口映射与监听配置不一致。
            </p>
          </FormFieldRow>

          <FormFieldRow id="ssh-gw-fp" label="服务端主机密钥指纹（Ed25519 · 只读）">
            <div className="flex items-center gap-2">
              <Input
                id="ssh-gw-fp"
                value={fingerprint || '服务启动后自动生成'}
                readOnly
                className="bg-[hsl(var(--muted)/0.45)] font-mono text-xs text-[hsl(var(--muted-foreground))]"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!fingerprint}
                onClick={() => void handleCopyFingerprint()}
              >
                {copiedFp ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedFp ? '已复制' : '复制'}
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              持久化于数据目录 <code>ssh_host_ed25519.key</code>，供运维首次连接时核验以防中间人攻击。
            </p>
          </FormFieldRow>
        </div>
      </section>

      {/* 2. 认证策略与登录合规横幅 */}
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">认证策略与合规横幅</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            控制原生 SSH 入口的认证方式与等保合规提示，保存后对新连接即时生效
          </span>
        </div>

        <SettingSwitchRow
          title="禁用密码认证（仅允许 SSH 公钥登录）"
          description="开启后，原生 SSH 网关仅接受用户在「个人中心 → SSH 公钥」中配置的 OpenSSH 公钥认证（已开启 OTP 时仍需校验动态码），有效防范密码暴力破解"
          checked={gwCfg.disable_password_auth}
          disabled={disabled}
          onCheckedChange={(v) => onChange({ ...gwCfg, disable_password_auth: v })}
        />

        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="ssh-gw-banner"
              className="text-[13px] font-medium text-[hsl(var(--foreground))]"
            >
              登录合规横幅（SSH Banner）
            </label>
            {!disabled ? (
              <button
                type="button"
                onClick={() => onChange({ ...gwCfg, login_banner: SAMPLE_BANNER })}
                className="text-xs text-[hsl(var(--primary))] hover:underline"
              >
                填入推荐合规文案
              </button>
            ) : null}
          </div>
          <textarea
            id="ssh-gw-banner"
            rows={3}
            disabled={disabled}
            value={gwCfg.login_banner}
            onChange={(e) => onChange({ ...gwCfg, login_banner: e.target.value })}
            placeholder="留空则不发送横幅；填写后将在 SSH 客户端认证阶段自动展示给用户"
            className="w-full rounded-lg border border-[hsl(var(--border))] bg-transparent p-3 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))] disabled:opacity-50"
          />
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            通过标准 SSH <code>USERAUTH_BANNER</code> 协议消息下发，适用于等保合规与安全警示。
          </p>
        </div>
      </section>

      {/* 3. 端口转发管控 */}
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">SSH 端口转发（-L / -D）</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            默认关闭以防私搭隧道绕过审计；远程端口转发（-R）始终禁止
          </span>
        </div>

        <SettingSwitchRow
          title="允许 SSH 本地端口转发"
          description="开启后仍实行双重门禁：仅当全局开启、目标命中下方白名单、且用户在「访问授权策略」中被授予 SSH 端口转发权限（直连语法）时才放行"
          checked={gwCfg.allow_port_forwarding}
          disabled={disabled}
          onCheckedChange={(v) => onChange({ ...gwCfg, allow_port_forwarding: v })}
        />

        <div
          className={cn(
            'space-y-2 pt-1',
            !gwCfg.allow_port_forwarding && 'pointer-events-none opacity-50',
          )}
        >
          <label
            htmlFor="ssh-gw-forward-targets"
            className="text-[13px] font-medium text-[hsl(var(--foreground))]"
          >
            允许转发的目标地址白名单
          </label>
          <textarea
            id="ssh-gw-forward-targets"
            rows={3}
            disabled={disabled || !gwCfg.allow_port_forwarding}
            value={gwCfg.forward_allowed_targets}
            onChange={(e) => onChange({ ...gwCfg, forward_allowed_targets: e.target.value })}
            placeholder="127.0.0.1:*,172.16.0.1:3306,10.10.0.3:5432"
            className="w-full rounded-lg border border-[hsl(var(--border))] bg-transparent p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))] disabled:opacity-50"
          />
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            多个目标用英文逗号或换行分隔，格式为 <code>host:port</code>（端口可写 <code>*</code>{' '}
            表示任意端口；留空则拒绝全部转发）。VS Code Remote-SSH 需要允许{' '}
            <code>127.0.0.1:*</code>。
          </p>
        </div>
      </section>

      {/* 4. 连接命令与语法说明 */}
      <section className="space-y-3.5">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-[hsl(var(--primary))]" />
          <h3 className="text-[14px] font-semibold">使用说明与连接语法</h3>
        </div>
        <p className="text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
          原生 SSH / SFTP 网关与 Web 控制台共享同一套认证、OTP 动态口令、IP 黑白名单、命令拦截与录像审计策略。直连用户名格式为{' '}
          <code>堡垒机用户名 + 分隔符 + 目标账号 + 分隔符 + 资产名或 IP</code>，分隔符支持{' '}
          <code>#</code>、<code>@</code>、<code>+</code>（若含 <code>#</code> 建议用双引号包裹）；使用公钥免密登录请前往「个人中心 → SSH 公钥」维护个人公钥。
        </p>

        <div className="divide-y divide-[hsl(var(--border)/0.65)] rounded-lg border border-[hsl(var(--border)/0.8)] bg-[hsl(var(--muted)/0.25)]">
          {usageExamples.map((item) => (
            <div key={item.key} className="space-y-1 px-3.5 py-2.5">
              <div className="text-[11.5px] font-medium text-[hsl(var(--muted-foreground))]">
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
                  onClick={() => void handleCopyCmd(item.key, item.cmd)}
                >
                  {copiedCmd === item.key ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedCmd === item.key ? '已复制' : '复制'}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

