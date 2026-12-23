import { Check, Minus, Pencil } from 'lucide-react';

import type { AccessPolicyRecord } from '@/features/policies/components/AccessPolicyDialog';
import { AppDialog } from '@/shared/components/AppDialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { cn } from '@/shared/utils/cn';
import { formatBytes, formatDateTime } from '@/shared/utils/format';

export interface AccessPolicyPreviewDialogProps {
  policy: AccessPolicyRecord | null;
  onOpenChange: (open: boolean) => void;
  deptNameMap: Map<string, string>;
  groupNameMap: Map<string, string>;
  userNameMap: Map<string, string>;
  assetGroupNameMap: Map<string, string>;
  assetNameMap: Map<string, string>;
  cmdGroupNameMap: Map<string, string>;
  onEdit?: (policy: AccessPolicyRecord) => void;
}

function CapabilityItem({ label, enabled }: { label: string; enabled: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-[hsl(var(--border)/0.55)] py-1.5 text-xs">
      <span className="text-[hsl(var(--foreground)/0.85)]">{label}</span>
      <span
        className={cn(
          'inline-flex items-center gap-1 font-medium',
          enabled
            ? 'text-emerald-600 dark:text-emerald-400'
            : 'text-[hsl(var(--muted-foreground))]',
        )}
      >
        {enabled ? <Check className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
        {enabled ? '允许' : '禁止'}
      </span>
    </div>
  );
}

/**
 * 授权策略只读预览弹窗：完整展示主体、目标主机、账号范围、命令管控与 SSH/RDP 操作能力。
 */
export function AccessPolicyPreviewDialog({
  policy,
  onOpenChange,
  deptNameMap,
  groupNameMap,
  userNameMap,
  assetGroupNameMap,
  assetNameMap,
  cmdGroupNameMap,
  onEdit,
}: AccessPolicyPreviewDialogProps) {
  if (!policy) return null;

  const subjectTags: string[] = [
    ...policy.subject_dept_ids.map((id) => `部门: ${deptNameMap.get(id) ?? '未知部门'}`),
    ...policy.subject_group_ids.map((id) => `用户组: ${groupNameMap.get(id) ?? '未知组'}`),
    ...policy.subject_user_ids.map((id) => userNameMap.get(id) ?? '未知用户'),
  ];

  const targetGroupTags = policy.target_asset_group_ids.map(
    (id) => `分组: ${assetGroupNameMap.get(id) ?? '未知分组'}`,
  );
  const targetAssetTags = policy.target_asset_ids.map(
    (id) => assetNameMap.get(id) ?? '未知资产',
  );
  const totalTargets = targetGroupTags.length + targetAssetTags.length;

  const cmdTags = policy.cmd_rule_group_ids.map(
    (id) => cmdGroupNameMap.get(id) ?? '未知规则组',
  );
  const isAllAccounts =
    policy.allowed_account_names.length === 0 || policy.allowed_account_names.includes('*');

  const caps = policy.capabilities;

  return (
    <AppDialog
      open={Boolean(policy)}
      onOpenChange={onOpenChange}
      title={`策略预览 · ${policy.policy_name}`}
      description="完整查看该访问授权策略的作用范围、账号限制、命令管控与操作能力"
      size="LG"
      closeOnOutsideClick
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            有效期：{policy.valid_until ? formatDateTime(policy.valid_until) : '长期有效'}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              关闭
            </Button>
            {onEdit ? (
              <Button
                onClick={() => {
                  onOpenChange(false);
                  onEdit(policy);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                编辑策略
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="space-y-5 text-sm">
        {/* 1. 基础摘要 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[hsl(var(--border))] pb-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-[hsl(var(--muted-foreground))]">当前状态</span>
            <Badge tone={policy.is_enabled ? 'success' : 'neutral'}>
              {policy.is_enabled ? '已启用' : '已停用'}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <span>授权主体 {subjectTags.length} 项</span>
            <span>·</span>
            <span>目标范围 {totalTargets} 项</span>
            <span>·</span>
            <span>
              文件传输上限{' '}
              {caps.max_transfer_file_bytes > 0
                ? formatBytes(caps.max_transfer_file_bytes)
                : '不限'}
            </span>
          </div>
        </div>

        {/* 2. 授权对象 */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
            授权对象（{subjectTags.length}）
          </div>
          {subjectTags.length === 0 ? (
            <p className="text-xs text-[hsl(var(--muted-foreground))]">未指定授权对象</p>
          ) : (
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {subjectTags.map((tag, idx) => (
                <Badge key={`${tag}-${idx}`} tone="neutral">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </div>

        {/* 3. 目标主机 */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
            目标主机与分组（{totalTargets}）
          </div>
          {totalTargets === 0 ? (
            <p className="text-xs text-[hsl(var(--muted-foreground))]">未指定目标主机</p>
          ) : (
            <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-[hsl(var(--border)/0.7)] bg-[hsl(var(--muted)/0.22)] p-2.5">
              {targetGroupTags.map((tag, idx) => (
                <Badge key={`g-${tag}-${idx}`} tone="primary">
                  {tag}
                </Badge>
              ))}
              {targetAssetTags.map((tag, idx) => (
                <Badge key={`a-${tag}-${idx}`} tone="primary">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </div>

        {/* 4. 允许账号 & 命令管控 */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              允许登录账号
            </div>
            {isAllAccounts ? (
              <Badge tone="success">全部已绑定账号</Badge>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {policy.allowed_account_names.map((acc) => (
                  <Badge key={acc} tone="neutral" className="font-mono">
                    {acc}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              命令过滤规则组
            </div>
            {cmdTags.length === 0 ? (
              <span className="text-xs text-[hsl(var(--muted-foreground))]">
                仅生效全局红线规则
              </span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {cmdTags.map((tag, idx) => (
                  <Badge key={`${tag}-${idx}`} tone="warning">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 5. 操作能力权限 */}
        <div className="grid grid-cols-1 gap-6 border-t border-[hsl(var(--border))] pt-4 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              SSH / SFTP 能力
            </div>
            <CapabilityItem label="交互式终端（Shell）" enabled={caps.ssh_shell} />
            <CapabilityItem label="SFTP 文件上传" enabled={caps.sftp_upload} />
            <CapabilityItem label="SFTP 文件下载" enabled={caps.sftp_download} />
            <CapabilityItem label="SFTP 删除与重命名" enabled={caps.sftp_delete_rename} />
            <CapabilityItem label="SSH 端口转发" enabled={caps.ssh_port_forwarding} />
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              图形与远程终端能力
            </div>
            <CapabilityItem label="剪贴板上行（RDP / VNC）" enabled={caps.rdp_clipboard_up} />
            <CapabilityItem label="剪贴板下行（RDP / VNC）" enabled={caps.rdp_clipboard_down} />
            <CapabilityItem label="虚拟盘上传（仅 RDP）" enabled={caps.rdp_file_upload} />
            <CapabilityItem label="虚拟盘下载（仅 RDP）" enabled={caps.rdp_file_download} />
            <CapabilityItem label="只读观察 / 禁止键鼠输入（RDP / VNC / Telnet）" enabled={caps.rdp_readonly_input} />
          </div>
        </div>
      </div>
    </AppDialog>
  );
}

