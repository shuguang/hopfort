import { useAuthStore } from '@/features/auth/auth.store';
import { hasAnyPermission, hasPermission } from '@/shared/constants/permissions';

export function useHasPerm(perm: string): boolean {
  const user = useAuthStore((s) => s.user);
  return hasPermission(user?.role_code, user?.permissions, perm);
}

export function useHasAnyPerm(perms: string[]): boolean {
  const user = useAuthStore((s) => s.user);
  return hasAnyPermission(user?.role_code, user?.permissions, perms);
}

/**
 * 标准 CRUD 资源原子权限组合 Hook：
 * 传入资源前缀（如 `iam:ip_rule`、`asset:host`），一次返回 `{ canRead, canCreate, canUpdate, canDelete }`。
 */
export function useCrudPerms(resourcePrefix: string) {
  const user = useAuthStore((s) => s.user);
  return {
    canRead: hasPermission(user?.role_code, user?.permissions, `${resourcePrefix}:read`),
    canCreate: hasPermission(user?.role_code, user?.permissions, `${resourcePrefix}:create`),
    canUpdate: hasPermission(user?.role_code, user?.permissions, `${resourcePrefix}:update`),
    canDelete: hasPermission(user?.role_code, user?.permissions, `${resourcePrefix}:delete`),
  };
}
