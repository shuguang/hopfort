/** 后端防自锁预检警告统一前缀 */
export const SELF_LOCKOUT_WARNING_PREFIX = 'SELF_LOCKOUT_WARNING:';

/** 若接口错误包含防自锁警告前缀，则提取纯净警告文案，否则返回 null */
export function extractSelfLockoutWarning(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : '';
  if (!msg.includes(SELF_LOCKOUT_WARNING_PREFIX)) return null;
  return msg.replace(SELF_LOCKOUT_WARNING_PREFIX, '').trim();
}

/** 统一格式化接口错误文案（自动剥离内部协议前缀） */
export function formatApiError(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback;
  return err.message.replace(SELF_LOCKOUT_WARNING_PREFIX, '').trim() || fallback;
}

