/** 管理页面和双栏工具、设置页共用的标题层级。 */
export const PAGE_STYLES = {
  title: 'text-2xl font-semibold tracking-normal text-[hsl(var(--foreground))]',
  description: 'mt-1.5 text-sm text-[hsl(var(--muted-foreground))]',
  sectionTitle: 'truncate text-xl font-semibold text-[hsl(var(--foreground))]',
} as const;

/** 全站「停用 / 启用」操作按钮统一语义配色（停用=琥珀提醒，启用=翠绿恢复） */
export const TOGGLE_ENABLED_ACTION_CLASS = {
  DISABLE:
    'text-amber-600 hover:bg-amber-500/10 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300',
  ENABLE:
    'text-emerald-600 hover:bg-emerald-500/10 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300',
} as const;
