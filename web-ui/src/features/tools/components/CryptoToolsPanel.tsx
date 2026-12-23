import { useMutation } from '@tanstack/react-query';
import { Copy, Download, KeyRound, RefreshCw } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AppSelect } from '@/shared/components/AppSelect';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { downloadTextFile } from '@/shared/utils/download';

interface GenSshKeyResp {
  algorithm: string;
  public_key: string;
  private_key: string;
  fingerprint: string;
}

interface GenPasswordResp {
  passwords: string[];
  charset_size: number;
  entropy_bits: number;
}

const LENGTH_PRESETS = [12, 16, 20, 24, 32] as const;
const SHELL_SAFE_SYMBOLS = '!@#%^&*_-+=';
const FULL_SYMBOLS = '!@#$%^&*()-_=+[]{}|:,.<>?';

function entropyBadge(bits: number): { label: string; tone: 'success' | 'primary' | 'warning' | 'danger' } {
  if (bits >= 100) return { label: '极强', tone: 'success' };
  if (bits >= 72) return { label: '强', tone: 'primary' };
  if (bits >= 50) return { label: '中等', tone: 'warning' };
  return { label: '偏弱', tone: 'danger' };
}

/** 按字符类型着色渲染密码：字母常规色、数字蓝色、特殊符号琥珀色，便于肉眼核对 */
function ColoredPassword({ value }: { value: string }) {
  return (
    <span className="select-all break-all font-mono text-[13px] tracking-wide">
      {Array.from(value).map((ch, i) => {
        if (ch >= '0' && ch <= '9') {
          return (
            <span key={i} className="text-blue-600 dark:text-blue-400">
              {ch}
            </span>
          );
        }
        if (!/[a-zA-Z0-9]/.test(ch)) {
          return (
            <span key={i} className="text-amber-600 dark:text-amber-400">
              {ch}
            </span>
          );
        }
        return <span key={i}>{ch}</span>;
      })}
    </span>
  );
}

const KEY_ALGS = [
  { value: 'ED25519', label: 'Ed25519（推荐）' },
  { value: 'RSA_2048', label: 'RSA 2048（兼容老系统）' },
  { value: 'RSA_4096', label: 'RSA 4096（高强度）' },
];

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制${label}`);
  } catch {
    toast.error('复制失败，请手动选中复制');
  }
}

export function SshKeygenTool() {
  const [alg, setAlg] = React.useState('ED25519');
  const [comment, setComment] = React.useState('hopfort');
  const [keypair, setKeypair] = React.useState<GenSshKeyResp | null>(null);

  const keyMut = useMutation({
    mutationFn: () =>
      apiRequest<GenSshKeyResp>('/tools/generate-ssh-key', {
        method: 'POST',
        body: JSON.stringify({ algorithm: alg, comment: comment.trim() || 'hopfort' }),
      }),
    onSuccess: (res) => {
      setKeypair(res);
      toast.success(`已生成 ${res.algorithm} 密钥对`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '生成密钥对失败'),
  });

  const fileBase = `${(comment.trim() || 'hopfort').replace(/[^a-zA-Z0-9_-]/g, '_')}_${(keypair?.algorithm ?? alg).toLowerCase()}`;

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-6 xl:grid-cols-12">
      {/* 左侧：密钥参数配置 */}
      <div className="space-y-5 overflow-y-auto pr-1 xl:col-span-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
            密钥算法
          </label>
          <AppSelect value={alg} onValueChange={setAlg} options={KEY_ALGS} />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
            公钥备注
          </label>
          <Input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="例如 ops@hopfort"
            className="font-mono text-xs"
          />
          <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
            将写入公钥末尾，便于在目标服务器的 authorized_keys 中辨识来源。
          </p>
        </div>

        <div className="pt-1">
          <Button onClick={() => keyMut.mutate()} disabled={keyMut.isPending}>
            <KeyRound className="h-3.5 w-3.5" />
            {keyMut.isPending ? '生成中...' : '生成密钥对'}
          </Button>
        </div>
      </div>

      {/* 右侧：密钥结果与自适应高度展示区 */}
      <div className="flex min-h-0 flex-col xl:col-span-8">
        {keypair ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-4 py-2.5 text-xs">
              <span className="truncate font-mono text-[hsl(var(--muted-foreground))]">
                指纹：{keypair.fingerprint}
              </span>
              <div className="flex flex-wrap gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText(keypair.public_key, '公钥')}
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制公钥
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText(keypair.private_key, '私钥')}
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制私钥
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void copyText(
                      `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${keypair.public_key.trim()}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`,
                      '一键部署命令',
                    )
                  }
                >
                  <Copy className="h-3.5 w-3.5" />
                  写入命令
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => downloadTextFile(`${fileBase}.pub`, keypair.public_key)}
                >
                  <Download className="h-3.5 w-3.5" />
                  .pub
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    downloadTextFile(
                      `${fileBase}.pem`,
                      keypair.private_key,
                      'application/x-pem-file',
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  .pem
                </Button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
              <div className="shrink-0 space-y-1.5">
                <div className="text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                  公钥（authorized_keys）
                </div>
                <textarea
                  readOnly
                  rows={3}
                  value={keypair.public_key}
                  className="w-full resize-none rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] p-2.5 font-mono text-xs leading-relaxed"
                />
              </div>

              <div className="flex min-h-0 flex-1 flex-col space-y-1.5">
                <div className="shrink-0 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                  私钥（PEM / OpenSSH）
                </div>
                <textarea
                  readOnly
                  value={keypair.private_key}
                  className="min-h-[180px] w-full flex-1 resize-none rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] p-2.5 font-mono text-xs leading-relaxed"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex h-full min-h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-[hsl(var(--border))] px-6 text-center">
            <p className="text-sm font-medium text-[hsl(var(--foreground))]">尚未生成密钥对</p>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
              在左侧选择算法与备注后，点击「生成密钥对」即可在此查看、复制或下载 .pub / .pem 文件
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export function StrongPasswordTool() {
  const [length, setLength] = React.useState(20);
  const [count, setCount] = React.useState(5);
  const [includeUpper, setIncludeUpper] = React.useState(true);
  const [includeLower, setIncludeLower] = React.useState(true);
  const [includeDigits, setIncludeDigits] = React.useState(true);
  const [includeSymbols, setIncludeSymbols] = React.useState(true);
  const [customSymbols, setCustomSymbols] = React.useState(SHELL_SAFE_SYMBOLS);
  const [excludeAmbiguous, setExcludeAmbiguous] = React.useState(true);
  const [alphanumericEdges, setAlphanumericEdges] = React.useState(true);
  const [excludeChars, setExcludeChars] = React.useState('');
  const [result, setResult] = React.useState<GenPasswordResp | null>(null);

  const pwdMut = useMutation({
    mutationFn: () =>
      apiRequest<GenPasswordResp>('/tools/generate-password', {
        method: 'POST',
        body: JSON.stringify({
          length: Math.min(128, Math.max(6, length)),
          count: Math.min(20, Math.max(1, count)),
          include_upper: includeUpper,
          include_lower: includeLower,
          include_digits: includeDigits,
          include_symbols: includeSymbols,
          custom_symbols: customSymbols,
          exclude_ambiguous: excludeAmbiguous,
          alphanumeric_edges: alphanumericEdges,
          exclude_chars: excludeChars,
        }),
      }),
    onSuccess: (res) => setResult(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : '生成强密码失败'),
  });

  const strength = result ? entropyBadge(result.entropy_bits) : null;

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-6 xl:grid-cols-12">
      {/* 左侧：生成参数配置 */}
      <div className="space-y-5 overflow-y-auto pr-1 xl:col-span-5">
        {/* 长度与数量 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <label className="font-medium text-[hsl(var(--muted-foreground))]">
              密码长度（6 ~ 128 位）
            </label>
            <span className="font-mono font-semibold text-[hsl(var(--primary))]">{length} 位</span>
          </div>
          <input
            type="range"
            min={6}
            max={64}
            value={Math.min(64, length)}
            onChange={(e) => setLength(Number(e.target.value))}
            className="w-full accent-[hsl(var(--primary))]"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {LENGTH_PRESETS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setLength(n)}
                className={cn(
                  'h-6 rounded-md border px-2 font-mono text-[11px] transition-colors',
                  length === n
                    ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.1)] font-semibold text-[hsl(var(--primary))]'
                    : 'border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                )}
              >
                {n}位
              </button>
            ))}
            <Input
              type="number"
              min={6}
              max={128}
              value={String(length)}
              onChange={(e) => setLength(Math.min(128, Math.max(6, Number(e.target.value) || 6)))}
              className="h-6 w-16 px-2 font-mono text-[11px]"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
            生成数量（1 ~ 20 条）
          </label>
          <Input
            type="number"
            min={1}
            max={20}
            value={String(count)}
            onChange={(e) => setCount(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
            className="w-32 font-mono text-xs"
          />
        </div>

        {/* 字符集勾选 */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-[hsl(var(--muted-foreground))]">包含字符类型</div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {[
              { label: '大写字母 (A-Z)', checked: includeUpper, onChange: setIncludeUpper },
              { label: '小写字母 (a-z)', checked: includeLower, onChange: setIncludeLower },
              { label: '数字 (0-9)', checked: includeDigits, onChange: setIncludeDigits },
              { label: '特殊符号', checked: includeSymbols, onChange: setIncludeSymbols },
            ].map((item) => (
              <label key={item.label} className="inline-flex cursor-pointer select-none items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => item.onChange(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </div>

        {/* 自定义符号集 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label className="font-medium text-[hsl(var(--muted-foreground))]">
              允许的特殊符号集
            </label>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setCustomSymbols(SHELL_SAFE_SYMBOLS)}
                className="text-[hsl(var(--primary))] hover:underline"
              >
                Shell 安全
              </button>
              <button
                type="button"
                onClick={() => setCustomSymbols(FULL_SYMBOLS)}
                className="text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:underline"
              >
                全符号
              </button>
            </div>
          </div>
          <Input
            value={customSymbols}
            disabled={!includeSymbols}
            onChange={(e) => setCustomSymbols(e.target.value)}
            placeholder={SHELL_SAFE_SYMBOLS}
            className="font-mono text-xs"
          />
        </div>

        {/* 额外排除字符 */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
            额外排除字符（可选，如连接串禁用 @ :）
          </label>
          <Input
            value={excludeChars}
            onChange={(e) => setExcludeChars(e.target.value)}
            placeholder="输入不希望出现的字符..."
            className="font-mono text-xs"
          />
        </div>

        {/* 高级防坑开关 */}
        <div className="space-y-2 text-xs">
          <label className="flex cursor-pointer select-none items-center gap-1.5">
            <input
              type="checkbox"
              checked={excludeAmbiguous}
              onChange={(e) => setExcludeAmbiguous(e.target.checked)}
              className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
            />
            <span>排除易混淆字符（0 / O / o / 1 / l / I）</span>
          </label>
          <label className="flex cursor-pointer select-none items-center gap-1.5">
            <input
              type="checkbox"
              checked={alphanumericEdges}
              onChange={(e) => setAlphanumericEdges(e.target.checked)}
              className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
            />
            <span>首尾必须为字母或数字（防命令行解析冲突）</span>
          </label>
        </div>

        <div className="pt-1">
          <Button onClick={() => pwdMut.mutate()} disabled={pwdMut.isPending} className="w-full sm:w-auto">
            <RefreshCw className={cn('h-3.5 w-3.5', pwdMut.isPending && 'animate-spin')} />
            {pwdMut.isPending ? '生成中...' : '生成强密码'}
          </Button>
        </div>
      </div>

      {/* 右侧：生成结果与自适应浏览器高度的独立滚动列表 */}
      <div className="flex min-h-0 flex-col xl:col-span-7">
        {result && result.passwords.length > 0 ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">共 {result.passwords.length} 条</span>
                {strength ? <Badge tone={strength.tone}>{strength.label}</Badge> : null}
                <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                  {result.entropy_bits} bit · 字符池 {result.charset_size}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText(result.passwords.join('\n'), '全部密码')}
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制全部
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => downloadTextFile('hopfort-passwords.txt', result.passwords.join('\n'))}
                >
                  <Download className="h-3.5 w-3.5" />
                  TXT
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    downloadTextFile(
                      'hopfort-passwords.csv',
                      [
                        'index,password,length,entropy_bits',
                        ...result.passwords.map(
                          (p, i) =>
                            `${i + 1},"${p.replace(/"/g, '""')}",${p.length},${result.entropy_bits}`,
                        ),
                      ].join('\n'),
                      'text/csv;charset=utf-8',
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </Button>
              </div>
            </div>

            <div className="min-h-0 flex-1 divide-y divide-[hsl(var(--border)/0.6)] overflow-y-auto px-4">
              {result.passwords.map((pwd, idx) => (
                <div key={`${pwd}-${idx}`} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-6 shrink-0 font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                      #{idx + 1}
                    </span>
                    <ColoredPassword value={pwd} />
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void copyText(pwd, `第 ${idx + 1} 条密码`)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制
                  </Button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex h-full min-h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-[hsl(var(--border))] px-6 text-center">
            <p className="text-sm font-medium text-[hsl(var(--foreground))]">尚未生成密码</p>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
              在左侧调整长度、字符集与安全规则后，点击「生成强密码」即可在此查看与导出
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
