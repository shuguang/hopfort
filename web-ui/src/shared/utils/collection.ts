/** 切换数组中的单个 ID（存在则移除，不存在则追加），返回新数组 */
export function toggleId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** 批量全选/反选目标 ID 集合：若目标集已全部选中则移除，否则合并补齐 */
export function toggleAllIds(list: string[], targetIds: string[]): string[] {
  if (targetIds.length === 0) return list;
  const allSelected = targetIds.every((id) => list.includes(id));
  if (allSelected) {
    const removeSet = new Set(targetIds);
    return list.filter((id) => !removeSet.has(id));
  }
  return Array.from(new Set([...list, ...targetIds]));
}

