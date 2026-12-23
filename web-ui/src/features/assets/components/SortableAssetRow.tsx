import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Copy,
  ExternalLink,
  Folder,
  GripVertical,
  Info,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Power,
  Trash2,
  Wifi,
} from 'lucide-react';
import * as React from 'react';

import type { AssetItem, AssetProtocol } from '@/features/assets/types';
import { AssetIcon } from '@/shared/components/AssetIcon';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { HEALTH_STATUS_LABELS } from '@/shared/constants/labels';
import { TOGGLE_ENABLED_ACTION_CLASS } from '@/shared/constants/page-styles';
import { cn } from '@/shared/utils/cn';

export interface SortableAssetRowProps {
  asset: AssetItem;
  groupPathLabel: string;
  selectable: boolean;
  selected: boolean;
  onToggleSelect: (assetId: string, shiftKey: boolean) => void;
  canDrag: boolean;
  dragDisabledHint?: string;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  testing: boolean;
  onOpenDetail: (asset: AssetItem) => void;
  onConnect: (asset: AssetItem) => void;
  onOpenAccounts: (asset: AssetItem) => void;
  onEdit: (asset: AssetItem) => void;
  onClone: (asset: AssetItem) => void;
  onTestConnectivity: (assetId: string) => void;
  onToggleEnabled: (asset: AssetItem) => void;
  onDelete: (asset: AssetItem) => void;
}

/**
 * 支持独立图标手柄拖拽排序的资产表格行（仅按住左侧 GripVertical 图标触发拖拽，不干扰行内文字选中与点击）。
 */
export function SortableAssetRow({
  asset,
  groupPathLabel,
  selectable,
  selected,
  onToggleSelect,
  canDrag,
  dragDisabledHint,
  canCreate,
  canUpdate,
  canDelete,
  testing,
  onOpenDetail,
  onConnect,
  onOpenAccounts,
  onEdit,
  onClone,
  onTestConnectivity,
  onToggleEnabled,
  onDelete,
}: SortableAssetRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: asset.id,
    disabled: !canDrag,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const primaryProto: AssetProtocol = asset.endpoints.some((e) => e.protocol === 'RDP')
    ? 'RDP'
    : asset.endpoints.some((e) => e.protocol === 'VNC')
      ? 'VNC'
      : asset.endpoints.some((e) => e.protocol === 'TELNET')
        ? 'TELNET'
        : 'SSH';
  const healthMeta = HEALTH_STATUS_LABELS[asset.health_status] ?? {
    label: asset.health_status,
    tone: 'neutral' as const,
  };

  return (
    <tr
      ref={setNodeRef}
      style={style}
      data-selected={selected ? '1' : undefined}
      className={cn(
        'transition-colors hover:bg-[hsl(var(--muted)/0.35)]',
        selected && 'bg-[hsl(var(--primary)/0.06)] hover:bg-[hsl(var(--primary)/0.09)]',
        !asset.is_enabled && 'opacity-65',
        isDragging && 'relative z-20 bg-[hsl(var(--background))] shadow-md ring-1 ring-[hsl(var(--primary)/0.35)]',
      )}
    >
      {selectable ? (
        <td className="hf-sticky-col left-0 w-9 py-3 pl-3 pr-1">
          <input
            type="checkbox"
            checked={selected}
            aria-label={`选择资产 ${asset.asset_name}`}
            onChange={() => undefined}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(asset.id, e.shiftKey);
            }}
            className="h-3.5 w-3.5 cursor-pointer rounded border-[hsl(var(--border))] accent-[hsl(var(--primary))]"
          />
        </td>
      ) : null}

      <td
        className={cn(
          'hf-sticky-col w-9 py-3 pr-1',
          selectable ? 'left-9 pl-1' : 'left-0 pl-2.5',
        )}
      >
        <button
          type="button"
          {...(canDrag ? attributes : {})}
          {...(canDrag ? listeners : {})}
          disabled={!canDrag}
          data-tooltip={canDrag ? '按住上下拖拽调整主机排序' : dragDisabledHint}
          aria-label="拖拽排序"
          className={cn(
            'inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors',
            canDrag
              ? 'cursor-grab text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--foreground))] active:cursor-grabbing'
              : 'cursor-not-allowed text-[hsl(var(--muted-foreground)/0.35)]',
          )}
        >
          <GripVertical className="h-4 w-4" />
        </button>
      </td>

      <td
        className={cn(
          'hf-sticky-col hf-sticky-left-edge px-3 py-3 font-medium',
          selectable ? 'left-[72px]' : 'left-9',
        )}
      >
        <div className="flex w-full min-w-0 items-start gap-2.5">
          <AssetIcon
            icon={asset.tags?.icon}
            protocol={primaryProto}
            osType={asset.os_type}
            className="mt-0.5 size-5 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 leading-snug">
              <div className="min-w-0 break-words">
                <span className="font-semibold text-[hsl(var(--foreground))]">
                  {asset.asset_name}
                </span>
                {asset.tags?.alias ? (
                  <span className="ml-1.5 text-xs font-normal text-[hsl(var(--muted-foreground))]">
                    ({asset.tags.alias})
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => onOpenDetail(asset)}
                data-tooltip="查看资产详情与授权用户"
                aria-label="查看资产详情"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[hsl(var(--muted-foreground)/0.75)] transition-colors hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--primary))]"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </div>
            <div
              className="mt-1 flex items-start gap-1 text-xs font-normal leading-snug text-[hsl(var(--muted-foreground))]"
              data-tooltip={groupPathLabel}
            >
              <Folder className="mt-0.5 h-3 w-3 shrink-0 opacity-70" />
              <span className="min-w-0 break-words">{groupPathLabel}</span>
            </div>
          </div>
        </div>
      </td>

      <td className="px-2.5 py-3 font-mono">
        <div
          className="truncate text-[13px] leading-snug text-[hsl(var(--foreground)/0.9)]"
          data-tooltip={asset.address}
        >
          {asset.address}
        </div>
        <div className="mt-1 truncate text-xs leading-snug text-[hsl(var(--muted-foreground))]">
          {asset.endpoints.map((e) => `${e.protocol}:${e.port}`).join(' / ')}
        </div>
      </td>

      <td className="px-2 py-3">
        <Badge tone={primaryProto === 'SSH' ? 'primary' : 'neutral'}>{primaryProto}</Badge>
      </td>

      <td className="px-2 py-3">
        {asset.is_enabled ? (
          <Badge tone={healthMeta.tone}>{healthMeta.label}</Badge>
        ) : (
          <Badge tone="neutral">已停用</Badge>
        )}
      </td>

      <td className="hf-sticky-col hf-sticky-right-edge right-0 py-3 pl-2 pr-3 text-right">
        <div className="inline-flex items-center gap-1">
          <Button
            variant="soft"
            disabled={!asset.is_enabled}
            data-tooltip={!asset.is_enabled ? '资产已停用，启用后方可连接' : undefined}
            onClick={() => onConnect(asset)}
          >
            <ExternalLink className="size-4" />
            连接
          </Button>
          {canUpdate ? (
            <Button variant="ghost" size="sm" onClick={() => onOpenAccounts(asset)}>
              <KeyRound className="h-3.5 w-3.5" />
              账号
            </Button>
          ) : null}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" data-tooltip="更多操作">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className="z-50 min-w-[148px] rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--popover))] p-1 text-[hsl(var(--popover-foreground))] shadow-lg"
              >
                {canUpdate ? (
                  <DropdownMenu.Item
                    onSelect={() => onEdit(asset)}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none hover:bg-[hsl(var(--accent))]"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                    <span>编辑资产</span>
                  </DropdownMenu.Item>
                ) : null}
                {canCreate ? (
                  <DropdownMenu.Item
                    onSelect={() => onClone(asset)}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none hover:bg-[hsl(var(--accent))]"
                  >
                    <Copy className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                    <span>复制资产</span>
                  </DropdownMenu.Item>
                ) : null}
                <DropdownMenu.Item
                  disabled={testing || !asset.is_enabled}
                  onSelect={() => onTestConnectivity(asset.id)}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none hover:bg-[hsl(var(--accent))] data-[disabled]:opacity-50"
                >
                  <Wifi className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                  <span>连通性探测</span>
                </DropdownMenu.Item>
                {canUpdate ? (
                  <DropdownMenu.Item
                    onSelect={() => onToggleEnabled(asset)}
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none',
                      asset.is_enabled
                        ? TOGGLE_ENABLED_ACTION_CLASS.DISABLE
                        : TOGGLE_ENABLED_ACTION_CLASS.ENABLE,
                    )}
                  >
                    <Power className="h-3.5 w-3.5" />
                    <span>{asset.is_enabled ? '停用资产' : '启用资产'}</span>
                  </DropdownMenu.Item>
                ) : null}
                {canDelete ? (
                  <>
                    <DropdownMenu.Separator className="my-1 h-px bg-[hsl(var(--border))]" />
                    <DropdownMenu.Item
                      onSelect={() => onDelete(asset)}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-[hsl(var(--destructive))] outline-none hover:bg-[hsl(var(--destructive)/0.08)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>删除资产</span>
                    </DropdownMenu.Item>
                  </>
                ) : null}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </td>
    </tr>
  );
}
