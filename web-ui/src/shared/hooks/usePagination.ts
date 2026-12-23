import * as React from 'react';

import { PAGINATION } from '@/shared/constants/defaults';

const ALLOWED_PAGE_SIZES: ReadonlySet<number> = new Set(PAGINATION.PAGE_SIZE_OPTIONS);
const PAGE_SIZE_SYNC_EVENT = 'hopfort:page-size-change';

function readPersistedPageSize(storageKey: string, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && ALLOWED_PAGE_SIZES.has(parsed)) {
      return parsed;
    }
  } catch {
    // 隐私模式或存储受限时静默回退默认值
  }
  return fallback;
}

/**
 * 持久化每页显示条数偏好（写入 localStorage，并在同页多 Tab 与跨标签页间实时同步）。
 */
export function usePersistedPageSize(
  defaultPageSize: number = PAGINATION.DEFAULT_PAGE_SIZE,
  storageKey: string = PAGINATION.PAGE_SIZE_STORAGE_KEY,
): [number, (nextSize: number) => void] {
  const [pageSize, setPageSizeState] = React.useState<number>(() =>
    readPersistedPageSize(storageKey, defaultPageSize),
  );

  React.useEffect(() => {
    const onCustomSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ key?: string; size?: number }>).detail;
      if (detail?.key === storageKey && typeof detail.size === 'number') {
        setPageSizeState(detail.size);
      }
    };
    const onStorageSync = (ev: StorageEvent) => {
      if (ev.key === storageKey) {
        setPageSizeState(readPersistedPageSize(storageKey, defaultPageSize));
      }
    };
    window.addEventListener(PAGE_SIZE_SYNC_EVENT, onCustomSync);
    window.addEventListener('storage', onStorageSync);
    return () => {
      window.removeEventListener(PAGE_SIZE_SYNC_EVENT, onCustomSync);
      window.removeEventListener('storage', onStorageSync);
    };
  }, [defaultPageSize, storageKey]);

  const setPageSize = React.useCallback(
    (nextSize: number) => {
      const normalized = ALLOWED_PAGE_SIZES.has(nextSize) ? nextSize : defaultPageSize;
      setPageSizeState(normalized);
      try {
        window.localStorage.setItem(storageKey, String(normalized));
      } catch {
        // 存储不可用时仅更新内存状态
      }
      window.dispatchEvent(
        new CustomEvent(PAGE_SIZE_SYNC_EVENT, {
          detail: { key: storageKey, size: normalized },
        }),
      );
    },
    [defaultPageSize, storageKey],
  );

  return [pageSize, setPageSize];
}

export function usePagination<T>(
  items: T[],
  defaultPageSize: number = PAGINATION.DEFAULT_PAGE_SIZE,
) {
  const [page, setPage] = React.useState(1);
  const [pageSize, setPersistedPageSize] = usePersistedPageSize(defaultPageSize);

  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);

  React.useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageItems = React.useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, safePage, pageSize]);

  return {
    page: safePage,
    pageSize,
    total,
    totalPages,
    pageItems,
    setPage,
    setPageSize: (nextSize: number) => {
      setPersistedPageSize(nextSize);
      setPage(1);
    },
  };
}

