import { useMutation } from '@tanstack/react-query';
import { Lock, ShieldCheck } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { toast } from '@/shared/stores/toast.store';
import { formatDateTime } from '@/shared/utils/format';

interface SshProbeResp {
  host: string;
  port: number;
  reachable: boolean;
  latency_ms: number | null;
  banner: string | null;
  host_key_algorithm: string | null;
  host_key_fingerprint_sha256: string | null;
  auth_methods: string[];
  error: string | null;
}

interface TlsInspectResp {
  host: string;
  port: number;
  latency_ms: number;
  tls_version: string;
  subject: string;
  issuer: string;
  san_dns: string[];
  not_before: string;
  not_after: string;
  days_remaining: number;
  is_expired: boolean;
  is_self_signed: boolean;
  serial_hex: string;
  chain_length: number;
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5 text-xs sm:flex-row sm:items-start sm:gap-4">
      <span className="w-32 shrink-0 text-[hsl(var(--muted-foreground))]">{label}</span>
      <div className="min-w-0 flex-1 break-all font-mono text-[hsl(var(--foreground))]">{value}</div>
    </div>
  );
}

export function SshProbeTool() {
  const [sshHost, setSshHost] = React.useState('');
  const [sshPort, setSshPort] = React.useState('22');
  const [sshUser, setSshUser] = React.useState('root');
  const [sshRes, setSshRes] = React.useState<SshProbeResp | null>(null);

  const sshProbeMut = useMutation({
    mutationFn: () =>
      apiRequest<SshProbeResp>('/tools/ssh-probe', {
        method: 'POST',
        body: JSON.stringify({
          host: sshHost.trim(),
          port: Number(sshPort) || 22,
          username: sshUser.trim() || 'root',
        }),
      }),
    onSuccess: (res) => setSshRes(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : 'SSH 探测失败'),
  });

  return (
    <div className="max-w-4xl space-y-5">
      <div className="max-w-xl space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5 sm:col-span-2">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              目标主机 / IP
            </label>
            <Input
              value={sshHost}
              onChange={(e) => setSshHost(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && sshHost.trim() && sshProbeMut.mutate()}
              placeholder="例如 10.0.0.6 或 host.example.com"
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              SSH 端口
            </label>
            <Input
              type="number"
              min={1}
              max={65535}
              value={sshPort}
              onChange={(e) => setSshPort(e.target.value)}
              placeholder="22"
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="w-60 space-y-1.5">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              探测用户名（用于检测认证方式）
            </label>
            <Input
              value={sshUser}
              onChange={(e) => setSshUser(e.target.value)}
              placeholder="root"
              className="font-mono text-xs"
            />
          </div>
          <div className="flex h-9 items-center">
            <Button
              onClick={() => sshProbeMut.mutate()}
              disabled={!sshHost.trim() || sshProbeMut.isPending}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {sshProbeMut.isPending ? '探测中...' : '开始探测'}
            </Button>
          </div>
        </div>
      </div>

      {sshRes ? (
        <div className="divide-y divide-[hsl(var(--border)/0.6)] rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.22)] px-4 py-1">
          <InfoRow
            label="连接状态"
            value={
              <div className="flex items-center gap-2">
                <Badge tone={sshRes.reachable && !sshRes.error ? 'success' : 'danger'}>
                  {sshRes.reachable && !sshRes.error ? '握手成功' : '握手异常'}
                </Badge>
                {sshRes.latency_ms !== null ? (
                  <span className="text-[hsl(var(--muted-foreground))]">
                    {sshRes.latency_ms} ms
                  </span>
                ) : null}
              </div>
            }
          />
          {sshRes.error ? (
            <InfoRow
              label="错误信息"
              value={<span className="text-[hsl(var(--destructive))]">{sshRes.error}</span>}
            />
          ) : null}
          <InfoRow label="SSH Banner" value={sshRes.banner ?? '-'} />
          <InfoRow label="主机密钥算法" value={sshRes.host_key_algorithm ?? '-'} />
          <InfoRow label="SHA256 指纹" value={sshRes.host_key_fingerprint_sha256 ?? '-'} />
          <InfoRow
            label="允许的认证方式"
            value={
              sshRes.auth_methods.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {sshRes.auth_methods.map((m) => (
                    <Badge key={m} tone="primary">
                      {m}
                    </Badge>
                  ))}
                </div>
              ) : (
                '-'
              )
            }
          />
        </div>
      ) : null}
    </div>
  );
}

export function TlsInspectTool() {
  const [tlsHost, setTlsHost] = React.useState('');
  const [tlsPort, setTlsPort] = React.useState('443');
  const [tlsRes, setTlsRes] = React.useState<TlsInspectResp | null>(null);

  const tlsInspectMut = useMutation({
    mutationFn: () =>
      apiRequest<TlsInspectResp>('/tools/tls-inspect', {
        method: 'POST',
        body: JSON.stringify({
          host: tlsHost.trim(),
          port: Number(tlsPort) || 443,
        }),
      }),
    onSuccess: (res) => setTlsRes(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : 'TLS 证书检测失败'),
  });

  return (
    <div className="max-w-4xl space-y-5">
      <div className="max-w-xl space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5 sm:col-span-2">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              目标域名 / IP
            </label>
            <Input
              value={tlsHost}
              onChange={(e) => setTlsHost(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && tlsHost.trim() && tlsInspectMut.mutate()}
              placeholder="例如 example.com 或 10.0.0.10"
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              TLS 端口
            </label>
            <Input
              type="number"
              min={1}
              max={65535}
              value={tlsPort}
              onChange={(e) => setTlsPort(e.target.value)}
              placeholder="443"
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div>
          <Button
            onClick={() => tlsInspectMut.mutate()}
            disabled={!tlsHost.trim() || tlsInspectMut.isPending}
          >
            <Lock className="h-3.5 w-3.5" />
            {tlsInspectMut.isPending ? '检测中...' : '检测证书'}
          </Button>
        </div>
      </div>

      {tlsRes ? (
        <div className="divide-y divide-[hsl(var(--border)/0.6)] rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.22)] px-4 py-1">
          <InfoRow
            label="证书状态"
            value={
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    tlsRes.is_expired
                      ? 'danger'
                      : tlsRes.days_remaining <= 15
                        ? 'warning'
                        : 'success'
                  }
                >
                  {tlsRes.is_expired ? '已过期' : `剩余 ${tlsRes.days_remaining} 天`}
                </Badge>
                {tlsRes.is_self_signed ? <Badge tone="warning">自签证书</Badge> : null}
                <Badge tone="neutral">{tlsRes.tls_version}</Badge>
                <span className="text-[hsl(var(--muted-foreground))]">
                  耗时 {tlsRes.latency_ms} ms · 证书链 {tlsRes.chain_length} 级
                </span>
              </div>
            }
          />
          <InfoRow label="颁发给 (Subject)" value={tlsRes.subject} />
          <InfoRow label="签发者 (Issuer)" value={tlsRes.issuer} />
          <InfoRow
            label="有效期"
            value={`${formatDateTime(tlsRes.not_before)} ~ ${formatDateTime(tlsRes.not_after)}`}
          />
          <InfoRow
            label="SAN 域名/IP"
            value={
              tlsRes.san_dns.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {tlsRes.san_dns.map((d) => (
                    <Badge key={d} tone="neutral">
                      {d}
                    </Badge>
                  ))}
                </div>
              ) : (
                '-'
              )
            }
          />
          <InfoRow label="序列号" value={tlsRes.serial_hex} />
        </div>
      ) : null}
    </div>
  );
}
