import type { SiteConfig } from '@/features/settings/types';
import { AppSelect } from '@/shared/components/AppSelect';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import { SettingSwitchRow } from '@/shared/components/Switch';
import { cn } from '@/shared/utils/cn';

const IDLE_PRESETS = [
  { label: '15 分钟', value: 900 },
  { label: '30 分钟（推荐）', value: 1800 },
  { label: '1 小时', value: 3600 },
  { label: '2 小时', value: 7200 },
  { label: '永不超时', value: 0 },
] as const;

const PASSWORD_MIN_LEN_OPTIONS = [
  { value: '8', label: '8 位（标准）' },
  { value: '10', label: '10 位（增强）' },
  { value: '12', label: '12 位（等保推荐）' },
  { value: '16', label: '16 位（高安全）' },
];

const PASSWORD_MAX_AGE_OPTIONS = [
  { value: '0', label: '永不过期' },
  { value: '30', label: '30 天' },
  { value: '60', label: '60 天' },
  { value: '90', label: '90 天（等保推荐）' },
  { value: '180', label: '180 天' },
  { value: '365', label: '365 天' },
];

const LOGIN_SESSION_TTL_OPTIONS = [
  { value: '2', label: '2 小时' },
  { value: '4', label: '4 小时' },
  { value: '8', label: '8 小时（推荐）' },
  { value: '24', label: '24 小时（1 天）' },
  { value: '72', label: '72 小时（3 天）' },
  { value: '168', label: '168 小时（7 天）' },
];

const LOGIN_IDLE_OPTIONS = [
  { value: '0', label: '不限制空闲超时' },
  { value: '15', label: '15 分钟' },
  { value: '30', label: '30 分钟' },
  { value: '60', label: '60 分钟' },
  { value: '120', label: '120 分钟' },
];

const MAX_LOGIN_FAILS_OPTIONS = [
  { value: '0', label: '关闭自动锁定' },
  { value: '3', label: '连续 3 次' },
  { value: '5', label: '连续 5 次（推荐）' },
  { value: '8', label: '连续 8 次' },
  { value: '10', label: '连续 10 次' },
];

const LOCK_DURATION_OPTIONS = [
  { value: '5', label: '5 分钟' },
  { value: '15', label: '15 分钟（推荐）' },
  { value: '30', label: '30 分钟' },
  { value: '60', label: '60 分钟' },
  { value: '1440', label: '24 小时' },
];

const MAX_SESSIONS_OPTIONS = [
  { value: '0', label: '不限制同时登录数' },
  { value: '1', label: '最多 1 台设备（单点互踢）' },
  { value: '3', label: '最多 3 台设备' },
  { value: '5', label: '最多 5 台设备' },
  { value: '10', label: '最多 10 台设备' },
];

export function SecuritySettingsPanel({
  siteCfg,
  onSiteChange,
  disabled,
}: {
  siteCfg: SiteConfig;
  onSiteChange: (next: SiteConfig) => void;
  disabled: boolean;
}) {
  return (
    <div className="max-w-4xl space-y-7">
      {/* 1. 密码安全策略 */}
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">密码安全策略</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            由后端在新建用户、管理员重置密码与个人改密时强制校验
          </span>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <FormFieldRow id="set-pwd-min-len" label="用户密码最小长度">
            <AppSelect
              value={String(siteCfg.password_min_len)}
              disabled={disabled}
              onValueChange={(v) => onSiteChange({ ...siteCfg, password_min_len: Number(v) || 8 })}
              options={PASSWORD_MIN_LEN_OPTIONS}
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              在新建用户、管理员重置密码与个人改密时强制生效。
            </p>
          </FormFieldRow>
        </div>

        <SettingSwitchRow
          title="启用强密码复杂度校验"
          description="开启后，新建用户与修改密码需包含大小写/数字/特殊字符中至少 3 种，且禁止包含用户名或 4 位以上连续/重复/键盘顺子"
          checked={siteCfg.password_require_complex}
          disabled={disabled}
          onCheckedChange={(v) => onSiteChange({ ...siteCfg, password_require_complex: v })}
        />

        <div className="grid grid-cols-1 gap-5 pt-1 sm:grid-cols-2">
          <FormFieldRow id="set-pwd-max-age" label="密码有效期">
            <AppSelect
              value={String(siteCfg.password_max_age_days)}
              disabled={disabled}
              onValueChange={(v) =>
                onSiteChange({ ...siteCfg, password_max_age_days: Number(v) || 0 })
              }
              options={PASSWORD_MAX_AGE_OPTIONS}
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              超期后登录将原地引导强制设置新密码（不会锁定无法登录）。
            </p>
          </FormFieldRow>

          <FormFieldRow id="set-pwd-warn-days" label="密码到期提前提醒（天）">
            <Input
              id="set-pwd-warn-days"
              type="number"
              min={1}
              max={90}
              disabled={disabled || siteCfg.password_max_age_days === 0}
              value={String(siteCfg.password_expiry_warn_days)}
              onChange={(e) =>
                onSiteChange({
                  ...siteCfg,
                  password_expiry_warn_days: Math.min(90, Math.max(1, Number(e.target.value) || 7)),
                })
              }
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              距过期不足设定天数时，在顶栏温和提醒用户及时更新密码。
            </p>
          </FormFieldRow>
        </div>
      </section>

      {/* 2. OTP 认证、防爆破锁定与 Web 登录会话 */}
      <section className="space-y-4 border-b border-[hsl(var(--border)/0.7)] pb-6">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">OTP 认证、防爆破锁定与登录会话</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            全局强制 OTP、敏感操作二次确认、错误次数锁定及同时在线设备数控制
          </span>
        </div>

        <div className="space-y-2.5">
          <SettingSwitchRow
            title="全局强制开启 OTP 动态口令认证"
            description="开启后，全站所有用户登录时均须校验 6 位 OTP 动态码；尚未绑定的用户将在登录页自动进入扫码引导向导完成首次绑定"
            checked={siteCfg.mfa_force_global}
            disabled={disabled}
            onCheckedChange={(v) => onSiteChange({ ...siteCfg, mfa_force_global: v })}
          />
          <SettingSwitchRow
            title="敏感操作启用 OTP 二次验证（10 分钟免重复）"
            description="开启后，已绑定 OTP 的用户在修改系统设置、个人密码/SSH 公钥、恢复备份、重置他人 OTP 或删除用户前需校验一次 OTP（通过后 10 分钟内免重复输入）"
            checked={siteCfg.mfa_stepup_enabled}
            disabled={disabled}
            onCheckedChange={(v) => onSiteChange({ ...siteCfg, mfa_stepup_enabled: v })}
          />
        </div>

        <div className="grid grid-cols-1 gap-5 pt-1 sm:grid-cols-2">
          <FormFieldRow id="set-max-fails" label="登录连续错误锁定阈值">
            <AppSelect
              value={String(siteCfg.max_login_fails)}
              disabled={disabled}
              onValueChange={(v) => onSiteChange({ ...siteCfg, max_login_fails: Number(v) || 0 })}
              options={MAX_LOGIN_FAILS_OPTIONS}
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              同时作用于 Web 登录与原生 SSH（:2222）密码/OTP 认证。
            </p>
          </FormFieldRow>

          <FormFieldRow id="set-lock-mins" label="账号自动锁定时长">
            <AppSelect
              value={String(siteCfg.lock_duration_mins)}
              disabled={disabled || siteCfg.max_login_fails === 0}
              onValueChange={(v) =>
                onSiteChange({ ...siteCfg, lock_duration_mins: Number(v) || 15 })
              }
              options={LOCK_DURATION_OPTIONS}
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              到期自动恢复登录，管理员也可在「用户与部门」提前手动解锁。
            </p>
          </FormFieldRow>

          <FormFieldRow id="set-login-ttl" label="Web 登录会话有效期">
            <AppSelect
              value={String(siteCfg.login_session_ttl_hours)}
              disabled={disabled}
              onValueChange={(v) =>
                onSiteChange({ ...siteCfg, login_session_ttl_hours: Number(v) || 8 })
              }
              options={LOGIN_SESSION_TTL_OPTIONS}
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              新签发登录令牌的绝对最长有效时间，到期后需重新认证。
            </p>
          </FormFieldRow>

          <FormFieldRow id="set-login-idle" label="Web 登录空闲超时">
            <AppSelect
              value={String(siteCfg.login_idle_timeout_mins)}
              disabled={disabled}
              onValueChange={(v) =>
                onSiteChange({ ...siteCfg, login_idle_timeout_mins: Number(v) || 0 })
              }
              options={LOGIN_IDLE_OPTIONS}
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              超过指定分钟无任何页面操作时自动失效当前浏览器会话。
            </p>
          </FormFieldRow>

          <FormFieldRow id="set-max-sessions" label="单用户最大同时登录设备数">
            <AppSelect
              value={String(siteCfg.max_login_sessions_per_user)}
              disabled={disabled}
              onValueChange={(v) =>
                onSiteChange({ ...siteCfg, max_login_sessions_per_user: Number(v) || 0 })
              }
              options={MAX_SESSIONS_OPTIONS}
            />
            <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
              用户可在「个人中心 → 登录会话与设备」实时查看并下线其他设备。
            </p>
          </FormFieldRow>

          <FormFieldRow id="set-session-policy" label="超出最大登录数处理策略">
            <AppSelect
              value={siteCfg.login_session_kick_oldest ? 'KICK' : 'DENY'}
              disabled={disabled || siteCfg.max_login_sessions_per_user === 0}
              onValueChange={(v) =>
                onSiteChange({ ...siteCfg, login_session_kick_oldest: v === 'KICK' })
              }
              options={[
                { value: 'KICK', label: '自动挤掉最早登录的设备（推荐）' },
                { value: 'DENY', label: '拒绝新设备登录' },
              ]}
            />
          </FormFieldRow>
        </div>
      </section>

      {/* 3. 资产会话空闲自动断开 */}
      <section className="space-y-3">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[14px] font-semibold">资产会话空闲自动断开</h3>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            同时作用于 Web SSH、Web RDP 与原生 SSH 网关（:2222）
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {IDLE_PRESETS.map((p) => {
            const active = siteCfg.session_idle_timeout_secs === p.value;
            return (
              <button
                key={p.value}
                type="button"
                disabled={disabled}
                onClick={() => onSiteChange({ ...siteCfg, session_idle_timeout_secs: p.value })}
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

        <div className="flex flex-wrap items-center gap-3 pt-0.5">
          <div className="w-48">
            <Input
              id="set-idle-secs"
              type="number"
              min={0}
              disabled={disabled}
              value={String(siteCfg.session_idle_timeout_secs)}
              onChange={(e) =>
                onSiteChange({
                  ...siteCfg,
                  session_idle_timeout_secs: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            单位：秒（填 0 关闭自动断开；非 0 时后端自动启用最低 60 秒防误断保护）
          </span>
        </div>
      </section>
    </div>
  );
}
