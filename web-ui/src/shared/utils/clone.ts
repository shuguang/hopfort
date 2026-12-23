/**
 * 生成复制条目时的默认名称：
 * - 若原名称以数字结尾（如 `web-01`、`node9`），保留前导零宽度并自动 +1（`web-02`、`node10`）；
 * - 若原名称以 `-副本` 结尾，递进为 `-副本-2`；
 * - 否则追加 `-副本`。
 */
export function suggestCloneName(rawName: string): string {
  const name = rawName.trim();
  if (!name) return '';
  const trailingNum = /^(.*?)(\d+)$/.exec(name);
  if (trailingNum && trailingNum[2]) {
    const prefix = trailingNum[1] ?? '';
    const numStr = trailingNum[2];
    const next = String(Number(numStr) + 1).padStart(numStr.length, '0');
    return `${prefix}${next}`;
  }
  if (name.endsWith('-副本')) {
    return `${name}-2`;
  }
  return `${name}-副本`;
}

/**
 * 为「保存并继续复制」自动推导下一台同网段 IPv4 地址（末段 < 254 时 +1；域名或非 IPv4 保持原样）。
 */
export function suggestNextIp(rawAddress: string): string {
  const addr = rawAddress.trim();
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (!match) return addr;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return addr;
  }
  const last = octets[3]!;
  if (last >= 254) return addr;
  return `${octets[0]}.${octets[1]}.${octets[2]}.${last + 1}`;
}

