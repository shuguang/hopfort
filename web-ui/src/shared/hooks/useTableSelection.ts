import * as React from 'react';

import { toggleAllIds, toggleId } from '@/shared/utils/collection';

/**
 * 统一表格/列表多选 Hook：封装全选/反选当前页、单选、移除与清空，消除各页面重复多选样板代码。
 */
export function useTableSelection(selectableIdsOnPage: string[]) {
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  const allPageSelected = React.useMemo(
    () =>
      selectableIdsOnPage.length > 0 &&
      selectableIdsOnPage.every((id) => selectedIds.includes(id)),
    [selectableIdsOnPage, selectedIds],
  );

  const toggleOne = React.useCallback((id: string) => {
    setSelectedIds((prev) => toggleId(prev, id));
  }, []);

  const toggleAllPage = React.useCallback(() => {
    setSelectedIds((prev) => toggleAllIds(prev, selectableIdsOnPage));
  }, [selectableIdsOnPage]);

  const removeId = React.useCallback((id: string) => {
    setSelectedIds((prev) => prev.filter((x) => x !== id));
  }, []);

  const clear = React.useCallback(() => {
    setSelectedIds([]);
  }, []);

  return {
    selectedIds,
    setSelectedIds,
    allPageSelected,
    toggleOne,
    toggleAllPage,
    removeId,
    clear,
  };
}

