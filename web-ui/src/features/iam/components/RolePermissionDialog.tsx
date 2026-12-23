import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import * as React from 'react';

import { apiRequest } from '@/api/client';
import { AppDialog } from '@/shared/components/AppDialog';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { FormFieldRow } from '@/shared/components/FormFieldRow';
import { Input } from '@/shared/components/Input';
import {
  ALL_MENU_NODES,
  ALL_PERMISSION_CODES,
  ALL_PERMISSION_POINTS,
  applyPermissionBatchWithDeps,
  PERMISSION_KIND_META,
  PERMISSION_MENU_TREE,
  PERMISSIONS,
  type PermissionActionKind,
  type PermissionMenuNode,
  togglePermissionWithDeps,
} from '@/shared/constants/permissions';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';
import { formatApiError } from '@/shared/utils/error';

export interface RoleRecord {
  id: string;
  role_code: string;
  role_name: string;
  description: string | null;
  is_builtin: boolean;
  permissions: string[];
  bound_user_count: number;
}

interface RolePermissionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingRole: RoleRecord | null;
  cloneSource?: RoleRecord | null;
  canSubmit: boolean;
}

type KindFilter = 'ALL' | 'UNSELECTED' | PermissionActionKind;

function TriCheckbox({
  checked,
  indeterminate,
  disabled,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  const ref = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = Boolean(indeterminate && !checked);
    }
  }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      className="h-3.5 w-3.5 shrink-0 accent-[hsl(var(--primary))]"
    />
  );
}

/**
 * 业界标准左右双栏联动 RBAC 权限配置弹窗：
 * - 左侧「菜单入口」1:1 映射后台侧边栏菜单树（含路径与「查看权限 N / 查看中」聚焦按钮）；
 * - 右侧「权限点清单」支持单菜单聚焦与全局汇总切换、按动作类型（只读/写入/删除/高危/未选）筛选与一键批量授权。
 */
export function RolePermissionDialog({
  open,
  onOpenChange,
  editingRole,
  cloneSource = null,
  canSubmit,
}: RolePermissionDialogProps) {
  const queryClient = useQueryClient();

  const [roleCode, setRoleCode] = React.useState('');
  const [roleName, setRoleName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [selectedPerms, setSelectedPerms] = React.useState<string[]>([
    PERMISSIONS.WORKBENCH_ACCESS,
  ]);
  const [focusedMenuId, setFocusedMenuId] = React.useState<string | null>(null);
  const [kindFilter, setKindFilter] = React.useState<KindFilter>('ALL');
  const [searchText, setSearchText] = React.useState('');
  const [collapsedGroups, setCollapsedGroups] = React.useState<Set<string>>(() => new Set());
  const [errors, setErrors] = React.useState<{ roleCode?: string; roleName?: string }>({});

  React.useEffect(() => {
    if (!open) return;
    setFocusedMenuId(null);
    setKindFilter('ALL');
    setSearchText('');
    setCollapsedGroups(new Set());
    setErrors({});
    if (editingRole) {
      setRoleCode(editingRole.role_code);
      setRoleName(editingRole.role_name);
      setDescription(editingRole.description ?? '');
      setSelectedPerms(
        editingRole.role_code === 'ADMIN'
          ? [...ALL_PERMISSION_CODES]
          : [...editingRole.permissions],
      );
    } else if (cloneSource) {
      setRoleCode(`${cloneSource.role_code}_COPY`);
      setRoleName(`${cloneSource.role_name}（副本）`);
      setDescription(cloneSource.description ?? '');
      setSelectedPerms(
        cloneSource.role_code === 'ADMIN'
          ? [...ALL_PERMISSION_CODES]
          : [...cloneSource.permissions],
      );
    } else {
      setRoleCode('');
      setRoleName('');
      setDescription('');
      setSelectedPerms([PERMISSIONS.WORKBENCH_ACCESS]);
    }
  }, [open, editingRole, cloneSource]);

  const isBuiltinAdmin = editingRole?.role_code === 'ADMIN';
  const readonly = isBuiltinAdmin || !canSubmit;

  const selectedSet = React.useMemo(() => new Set(selectedPerms), [selectedPerms]);

  // 判断左侧某个菜单是否至少有 1 项权限被勾选
  const isMenuChecked = React.useCallback(
    (menu: PermissionMenuNode) => menu.points.some((p) => selectedSet.has(p.code)),
    [selectedSet],
  );

  // 勾选左侧菜单：默认勾上该菜单的 entryPerm（若无 entryPerm 则勾上全部非删除项）；取消则清空该菜单全部权限
  const handleToggleMenu = (menu: PermissionMenuNode) => {
    const currentlyOn = isMenuChecked(menu);
    if (currentlyOn) {
      const codes = menu.points.map((p) => p.code);
      setSelectedPerms((prev) => applyPermissionBatchWithDeps(prev, codes, 'remove'));
    } else {
      const toAdd = menu.entryPerm
        ? [menu.entryPerm]
        : menu.points.filter((p) => p.kind !== 'DELETE').map((p) => p.code);
      setSelectedPerms((prev) => applyPermissionBatchWithDeps(prev, toAdd, 'add'));
    }
  };

  // 右侧当前作用域下的权限点集合（聚焦单菜单 vs 已选菜单汇总）
  const focusedMenu = React.useMemo(
    () => (focusedMenuId ? ALL_MENU_NODES.find((m) => m.id === focusedMenuId) ?? null : null),
    [focusedMenuId],
  );

  const scopedPoints = React.useMemo(() => {
    if (focusedMenu) {
      return ALL_PERMISSION_POINTS.filter((p) => p.menuId === focusedMenu.id);
    }
    const activeMenuIds = new Set(
      ALL_MENU_NODES.filter((m) => isMenuChecked(m)).map((m) => m.id),
    );
    if (activeMenuIds.size === 0) return ALL_PERMISSION_POINTS;
    return ALL_PERMISSION_POINTS.filter((p) => activeMenuIds.has(p.menuId));
  }, [focusedMenu, isMenuChecked]);

  const scopedCodes = React.useMemo(() => scopedPoints.map((p) => p.code), [scopedPoints]);
  const scopedSelectedCount = React.useMemo(
    () => scopedPoints.filter((p) => selectedSet.has(p.code)).length,
    [scopedPoints, selectedSet],
  );
  const scopedUnselectedCount = scopedPoints.length - scopedSelectedCount;

  const visiblePoints = React.useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return scopedPoints.filter((p) => {
      if (kindFilter === 'UNSELECTED' && selectedSet.has(p.code)) return false;
      if (kindFilter !== 'ALL' && kindFilter !== 'UNSELECTED' && p.kind !== kindFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.label.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.menuName.toLowerCase().includes(q)
      );
    });
  }, [scopedPoints, kindFilter, searchText, selectedSet]);

  const saveMut = useMutation({
    mutationFn: () => {
      if (editingRole) {
        return apiRequest(`/roles/${editingRole.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            role_name: roleName.trim(),
            description: description.trim() || null,
            permissions: selectedPerms,
          }),
        });
      }
      return apiRequest('/roles', {
        method: 'POST',
        body: JSON.stringify({
          role_code: roleCode.trim().toUpperCase(),
          role_name: roleName.trim(),
          description: description.trim() || null,
          permissions: selectedPerms,
        }),
      });
    },
    onSuccess: () => {
      toast.success(editingRole ? '角色权限已保存并实时生效' : '自定义角色已创建');
      void queryClient.invalidateQueries({ queryKey: ['iam', 'roles'] });
      onOpenChange(false);
    },
    onError: (err) => toast.error(formatApiError(err, '保存角色失败')),
  });

  const handleSubmit = () => {
    const nextErrs: { roleCode?: string; roleName?: string } = {};
    if (!editingRole) {
      if (!roleCode.trim()) nextErrs.roleCode = '请输入角色编码';
      else if (!/^[A-Z0-9_]+$/.test(roleCode.trim().toUpperCase())) {
        nextErrs.roleCode = '仅允许大写字母、数字与下划线';
      }
    }
    if (!roleName.trim()) nextErrs.roleName = '请输入角色名称';
    if (Object.keys(nextErrs).length > 0) {
      setErrors(nextErrs);
      return;
    }
    setErrors({});
    saveMut.mutate();
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editingRole ? `配置角色权限 · ${editingRole.role_name}` : '新建自定义角色'}
      description={
        isBuiltinAdmin
          ? '内置系统管理员默认保有全部菜单与全量原子权限，防止误操作自锁'
          : '左侧控制菜单可见入口，右侧按动作风险分类（只读/写入/删除/高危）精准勾选原子权限点'
      }
      size="XL"
      bodyClassName="p-0"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">
            累计已授权{' '}
            <strong className="font-mono text-[hsl(var(--foreground))]">
              {selectedPerms.length}
            </strong>{' '}
            / {ALL_PERMISSION_CODES.length} 项原子权限
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            {canSubmit ? (
              <Button type="button" onClick={handleSubmit} disabled={saveMut.isPending}>
                {saveMut.isPending ? '保存中...' : '保存角色'}
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="flex flex-col">
        {/* 顶部角色基础信息条 */}
        <div className="grid grid-cols-3 gap-3 border-b border-[hsl(var(--border))] px-5 py-3.5">
          <FormFieldRow
            id="rbac-role-code"
            label="角色编码（大写/数字/下划线）"
            required
            error={errors.roleCode}
          >
            <Input
              id="rbac-role-code"
              invalid={Boolean(errors.roleCode)}
              value={roleCode}
              disabled={Boolean(editingRole) || !canSubmit}
              onChange={(e) => {
                setRoleCode(e.target.value);
                if (errors.roleCode) setErrors((p) => ({ ...p, roleCode: undefined }));
              }}
              placeholder="例如 ASSET_OPS"
            />
          </FormFieldRow>
          <FormFieldRow id="rbac-role-name" label="角色名称" required error={errors.roleName}>
            <Input
              id="rbac-role-name"
              invalid={Boolean(errors.roleName)}
              value={roleName}
              disabled={!canSubmit}
              onChange={(e) => {
                setRoleName(e.target.value);
                if (errors.roleName) setErrors((p) => ({ ...p, roleName: undefined }));
              }}
              placeholder="例如 资产运维专员"
            />
          </FormFieldRow>
          <FormFieldRow id="rbac-role-desc" label="角色描述">
            <Input
              id="rbac-role-desc"
              value={description}
              disabled={!canSubmit}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简要说明职责边界"
            />
          </FormFieldRow>
        </div>

        {/* 主体左右双栏联动区 */}
        <div className="grid h-[470px] grid-cols-1 divide-y divide-[hsl(var(--border))] lg:grid-cols-[330px_1fr] lg:divide-x lg:divide-y-0">
          {/* 左栏：菜单入口树 */}
          <div className="flex min-h-0 flex-col">
            <div className="flex items-center justify-between border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] px-4 py-2.5">
              <div>
                <p className="text-xs font-semibold">菜单入口</p>
                <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                  控制后台左侧菜单与页面入口
                </p>
              </div>
              {!readonly ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      const entryCodes = ALL_MENU_NODES.map(
                        (m) => m.entryPerm ?? m.points[0]?.code,
                      ).filter((c): c is string => Boolean(c));
                      setSelectedPerms((prev) =>
                        applyPermissionBatchWithDeps(prev, entryCodes, 'add'),
                      );
                    }}
                  >
                    全选
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setSelectedPerms([])}
                  >
                    清空
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              {PERMISSION_MENU_TREE.map((group) => {
                const groupMenuCheckedCount = group.menus.filter((m) => isMenuChecked(m)).length;
                const groupAll = groupMenuCheckedCount === group.menus.length;
                const groupIndet =
                  groupMenuCheckedCount > 0 && groupMenuCheckedCount < group.menus.length;
                const collapsed = collapsedGroups.has(group.id);

                return (
                  <div key={group.id} className="mb-1">
                    <div className="flex items-center gap-1.5 rounded-[var(--radius)] px-2 py-1.5 text-xs font-semibold text-[hsl(var(--foreground))]">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => {
                            const next = new Set(prev);
                            if (next.has(group.id)) next.delete(group.id);
                            else next.add(group.id);
                            return next;
                          })
                        }
                        className="text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
                      >
                        {collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <TriCheckbox
                        checked={groupAll}
                        indeterminate={groupIndet}
                        disabled={readonly}
                        onChange={() => {
                          if (groupAll) {
                            const allCodes = group.menus.flatMap((m) =>
                              m.points.map((p) => p.code),
                            );
                            setSelectedPerms((prev) =>
                              applyPermissionBatchWithDeps(prev, allCodes, 'remove'),
                            );
                          } else {
                            const entryCodes = group.menus
                              .map((m) => m.entryPerm ?? m.points[0]?.code)
                              .filter((c): c is string => Boolean(c));
                            setSelectedPerms((prev) =>
                              applyPermissionBatchWithDeps(prev, entryCodes, 'add'),
                            );
                          }
                        }}
                      />
                      <span>{group.name}</span>
                    </div>

                    {!collapsed ? (
                      <div className="space-y-0.5 pl-5">
                        {group.menus.map((menu) => {
                          const menuOn = isMenuChecked(menu);
                          const menuSelCnt = menu.points.filter((p) =>
                            selectedSet.has(p.code),
                          ).length;
                          const menuAll = menuSelCnt === menu.points.length;
                          const isFocused = focusedMenuId === menu.id;

                          return (
                            <div
                              key={menu.id}
                              className={cn(
                                'flex items-center justify-between gap-2 rounded-[var(--radius)] px-2 py-1.5 text-xs transition-colors',
                                isFocused
                                  ? 'bg-[hsl(var(--primary)/0.1)]'
                                  : 'hover:bg-[hsl(var(--muted)/0.45)]',
                              )}
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                <TriCheckbox
                                  checked={menuAll}
                                  indeterminate={menuOn && !menuAll}
                                  disabled={readonly}
                                  onChange={() => handleToggleMenu(menu)}
                                />
                                <span
                                  className={cn(
                                    'truncate',
                                    isFocused && 'font-semibold text-[hsl(var(--primary))]',
                                  )}
                                >
                                  {menu.name}
                                  <span className="ml-1 font-mono text-[10px] font-normal text-[hsl(var(--muted-foreground))]">
                                    ({menu.routePath})
                                  </span>
                                </span>
                              </label>
                              <button
                                type="button"
                                onClick={() => setFocusedMenuId(isFocused ? null : menu.id)}
                                className={cn(
                                  'shrink-0 rounded px-2 py-0.5 font-mono text-[11px] transition-colors',
                                  isFocused
                                    ? 'bg-[hsl(var(--primary))] font-medium text-[hsl(var(--primary-foreground))]'
                                    : 'border border-[hsl(var(--primary)/0.35)] bg-[hsl(var(--primary)/0.06)] text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.14)]',
                                )}
                              >
                                {isFocused
                                  ? '查看中'
                                  : `权限 ${menuSelCnt}/${menu.points.length}`}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 右栏：权限点清单（支持聚焦单菜单 + 动作类型筛选 + 一键快捷授权） */}
          <div className="flex min-h-0 flex-col">
            <div className="space-y-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold">权限点清单</span>
                  {focusedMenu ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--primary)/0.12)] px-2.5 py-0.5 text-[11px] font-medium text-[hsl(var(--primary))]">
                      当前聚焦：{focusedMenu.name}（已授权 {scopedSelectedCount}/
                      {scopedPoints.length} 项）
                      <button
                        type="button"
                        onClick={() => setFocusedMenuId(null)}
                        className="ml-0.5 hover:opacity-75"
                        data-tooltip="返回查看全部已选菜单"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ) : (
                    <span className="rounded-full bg-[hsl(var(--primary)/0.1)] px-2.5 py-0.5 text-[11px] font-medium text-[hsl(var(--primary))]">
                      已选菜单（已授权 {scopedSelectedCount}/{scopedPoints.length} 项）
                    </span>
                  )}
                </div>

                {!readonly ? (
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() =>
                        setSelectedPerms((prev) =>
                          applyPermissionBatchWithDeps(prev, scopedCodes, 'add'),
                        )
                      }
                    >
                      {focusedMenu ? '当前全部' : '全部'}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => {
                        const nonDelete = scopedPoints
                          .filter((p) => p.kind !== 'DELETE' && p.kind !== 'DANGER')
                          .map((p) => p.code);
                        const dangerCodes = scopedPoints
                          .filter((p) => p.kind === 'DELETE' || p.kind === 'DANGER')
                          .map((p) => p.code);
                        setSelectedPerms((prev) => {
                          const removed = applyPermissionBatchWithDeps(prev, dangerCodes, 'remove');
                          return applyPermissionBatchWithDeps(removed, nonDelete, 'add');
                        });
                      }}
                    >
                      读写不含删除
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => {
                        const readCodes = scopedPoints
                          .filter((p) => p.kind === 'READ')
                          .map((p) => p.code);
                        const nonReadCodes = scopedPoints
                          .filter((p) => p.kind !== 'READ')
                          .map((p) => p.code);
                        setSelectedPerms((prev) => {
                          const removed = applyPermissionBatchWithDeps(
                            prev,
                            nonReadCodes,
                            'remove',
                          );
                          return applyPermissionBatchWithDeps(removed, readCodes, 'add');
                        });
                      }}
                    >
                      {focusedMenu ? '当前只读' : '仅只读'}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() =>
                        setSelectedPerms((prev) =>
                          applyPermissionBatchWithDeps(prev, scopedCodes, 'remove'),
                        )
                      }
                    >
                      {focusedMenu ? '清空当前' : '清空'}
                    </Button>
                  </div>
                ) : null}
              </div>

              {/* 动作类型筛选胶囊 + 搜索 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  {(
                    [
                      ['ALL', `全部 (${scopedPoints.length})`],
                      ['UNSELECTED', `未选 (${scopedUnselectedCount})`],
                      ['READ', '只读'],
                      ['WRITE', '写入'],
                      ['DELETE', '删除'],
                      ['DANGER', '高危'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setKindFilter(key)}
                      className={cn(
                        'rounded-full px-2.5 py-0.5 font-medium transition-colors',
                        kindFilter === key
                          ? 'bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]'
                          : 'bg-[hsl(var(--background))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative w-48">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
                  <Input
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="搜权限名或权限码..."
                    className="h-7 pl-7 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* 权限点列表 */}
            <div className="min-h-0 flex-1 divide-y divide-[hsl(var(--border)/0.7)] overflow-y-auto">
              {visiblePoints.length === 0 ? (
                <p className="py-12 text-center text-xs text-[hsl(var(--muted-foreground))]">
                  当前筛选条件下暂无权限点
                </p>
              ) : (
                visiblePoints.map((pt) => {
                  const checked = selectedSet.has(pt.code);
                  const kindMeta = PERMISSION_KIND_META[pt.kind];
                  return (
                    <label
                      key={pt.code}
                      className={cn(
                        'grid cursor-pointer grid-cols-[20px_1fr_64px_190px_110px] items-center gap-2 px-4 py-2.5 text-xs hover:bg-[hsl(var(--muted)/0.35)]',
                        checked && 'bg-[hsl(var(--primary)/0.03)]',
                      )}
                    >
                      <input
                        type="checkbox"
                        disabled={readonly}
                        checked={checked}
                        onChange={() =>
                          setSelectedPerms((prev) => togglePermissionWithDeps(prev, pt.code))
                        }
                        className={cn(
                          'h-3.5 w-3.5',
                          pt.kind === 'DELETE'
                            ? 'accent-[hsl(var(--destructive))]'
                            : 'accent-[hsl(var(--primary))]',
                        )}
                      />
                      <span
                        className={cn(
                          'truncate font-medium',
                          pt.kind === 'DELETE' && checked && 'text-[hsl(var(--destructive))]',
                        )}
                      >
                        {pt.label}
                      </span>
                      <span>
                        <Badge tone={kindMeta.tone} className="px-1.5 py-0 text-[10px]">
                          {kindMeta.label}
                        </Badge>
                      </span>
                      <code className="truncate font-mono text-[11px] text-[hsl(var(--muted-foreground))]">
                        {pt.code}
                      </code>
                      <span className="truncate text-right text-[11px] text-[hsl(var(--muted-foreground))]">
                        {pt.menuName}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </AppDialog>
  );
}

