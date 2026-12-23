import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * 将页面或子面板的标签页状态同步到 URL 查询参数（默认 `tab`，二级标签可用 `sub`），
 * 确保刷新页面或直接打开链接时始终保留当前选中的标签。
 */
export function useUrlTab<T extends string>(
  validTabs: readonly T[],
  defaultTab: T,
  paramKey = 'tab',
): [T, (next: T) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get(paramKey);
  const current: T =
    raw && (validTabs as readonly string[]).includes(raw) ? (raw as T) : defaultTab;

  const setTab = React.useCallback(
    (next: T) => {
      setSearchParams(
        (prev) => {
          const updated = new URLSearchParams(prev);
          if (next === defaultTab) {
            updated.delete(paramKey);
          } else {
            updated.set(paramKey, next);
          }
          return updated;
        },
        { replace: true },
      );
    },
    [defaultTab, paramKey, setSearchParams],
  );

  return [current, setTab];
}
