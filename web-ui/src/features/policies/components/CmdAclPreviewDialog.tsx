import { Pencil } from 'lucide-react';

import type { CmdAclItem } from '@/features/policies/components/CmdAclDialog';
import { AppDialog } from '@/shared/components/AppDialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { CMD_ACL_OVERRIDE_LABELS } from '@/shared/constants/labels';
import { formatDateTime } from '@/shared/utils/format';

export interface CmdAclPreviewDialogProps {
  acl: CmdAclItem | null;
  onOpenChange: (open: boolean) => void;
  deptNameMap: Map<string, string>;
  groupNameMap: Map<string, string>;
  userNameMap: Map<string, string>;
  assetGroupNameMap: Map<string, string>;
  assetNameMap: Map<string, string>;
  cmdGroupNameMap: Map<string, string>;
  onEdit?: (acl: CmdAclItem) => void;
}

/**
 * 分级命令策略只读预览弹窗：完整展示优先级、处置动作、适用用户、适用主机/账号与关联命令库。
 */
export function CmdAclPreviewDialog({
  acl,
  onOpenChange,
  deptNameMap,
  groupNameMap,
  userNameMap,
  assetGroupNameMap,
  assetNameMap,
  cmdGroupNameMap,
  onEdit,
}: CmdAclPreviewDialogProps) {
  if (!acl) return null;

  const subjectTags: string[] =
    acl.subject_mode === 'ALL'
      ? []
      : [
          ...acl.subject_dept_ids.map((id) => `部门: ${deptNameMap.get(id) ?? '未知部门'}`),
          ...acl.subject_group_ids.map((id) => `用户组: ${groupNameMap.get(id) ?? '未知组'}`),
          ...acl.subject_user_ids.map((id) => userNameMap.get(id) ?? '未知用户'),
        ];

  const targetGroupTags =
    acl.target_mode === 'ALL'
      ? []
      : acl.target_asset_group_ids.map(
          (id) => `分组: ${assetGroupNameMap.get(id) ?? '未知分组'}`,
        );
  const targetAssetTags =
    acl.target_mode === 'ALL'
      ? []
      : acl.target_asset_ids.map((id) => assetNameMap.get(id) ?? '未知资产');
  const totalTargets = targetGroupTags.length + targetAssetTags.length;

  const cmdGroupTags = acl.cmd_rule_group_ids.map(
    (id) => cmdGroupNameMap.get(id) ?? '未知命令库',
  );

  const actMeta = CMD_ACL_OVERRIDE_LABELS[acl.override_action] ?? {
    label: acl.override_action,
    tone: 'neutral' as const,
  };

  return (
    <AppDialog
      open={Boolean(acl)}
      onOpenChange={onOpenChange}
      title={`策略预览 · ${acl.acl_name}`}
      description="完整查看该分级命令管控策略的优先级、处置动作、生效范围与关联命令库"
      size="LG"
      closeOnOutsideClick
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            最近更新：{formatDateTime(acl.updated_at)}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              关闭
            </Button>
            {onEdit ? (
              <Button
                onClick={() => {
                  onOpenChange(false);
                  onEdit(acl);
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
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[hsl(var(--muted-foreground))]">优先级</span>
              <span className="rounded-md bg-[hsl(var(--muted))] px-2 py-0.5 font-mono text-xs font-semibold">
                P{acl.priority}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[hsl(var(--muted-foreground))]">处置动作</span>
              <Badge tone={actMeta.tone}>{actMeta.label}</Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[hsl(var(--muted-foreground))]">状态</span>
              <Badge tone={acl.is_enabled ? 'success' : 'neutral'}>
                {acl.is_enabled ? '已启用' : '已停用'}
              </Badge>
            </div>
          </div>
          <div className="text-xs text-[hsl(var(--muted-foreground))]">
            创建于 {formatDateTime(acl.created_at)}
          </div>
        </div>

        {/* 备注说明 */}
        {acl.remark ? (
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              备注说明
            </div>
            <p className="text-xs leading-relaxed text-[hsl(var(--foreground)/0.85)]">
              {acl.remark}
            </p>
          </div>
        ) : null}

        {/* 2. 适用用户 */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
            适用用户{acl.subject_mode === 'SCOPED' ? `（${subjectTags.length}）` : ''}
          </div>
          {acl.subject_mode === 'ALL' ? (
            <Badge tone="neutral">全部用户</Badge>
          ) : subjectTags.length === 0 ? (
            <p className="text-xs text-[hsl(var(--muted-foreground))]">未指定适用用户</p>
          ) : (
            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {subjectTags.map((tag, idx) => (
                <Badge key={`${tag}-${idx}`} tone="neutral">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </div>

        {/* 3. 适用主机 */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
            适用主机与分组{acl.target_mode === 'SCOPED' ? `（${totalTargets}）` : ''}
          </div>
          {acl.target_mode === 'ALL' ? (
            <Badge tone="primary">全部主机</Badge>
          ) : totalTargets === 0 ? (
            <p className="text-xs text-[hsl(var(--muted-foreground))]">未指定适用主机</p>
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

        {/* 4. 适用账号 & 关联命令库 */}
        <div className="grid grid-cols-1 gap-4 border-t border-[hsl(var(--border))] pt-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              适用登录账号
            </div>
            {acl.account_mode === 'ALL' ? (
              <Badge tone="success">全部账号</Badge>
            ) : acl.allowed_account_names.length === 0 ? (
              <span className="text-xs text-[hsl(var(--muted-foreground))]">未指定账号</span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {acl.allowed_account_names.map((acc) => (
                  <Badge key={acc} tone="neutral" className="font-mono">
                    {acc}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              关联命令库（{cmdGroupTags.length}）
            </div>
            {cmdGroupTags.length === 0 ? (
              <span className="text-xs text-[hsl(var(--muted-foreground))]">未关联命令库</span>
            ) : (
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                {cmdGroupTags.map((tag, idx) => (
                  <Badge key={`${tag}-${idx}`} tone="warning">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppDialog>
  );
}

