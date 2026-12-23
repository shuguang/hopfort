export interface AssetIconPreset {
  id: string;
  label: string;
  shortTag: string;
  colorClass: string;
  bgClass: string;
}

export const ASSET_ICON_PRESETS: AssetIconPreset[] = [
  { id: 'linux', label: 'Linux', shortTag: 'LNX', colorClass: 'text-emerald-600', bgClass: 'bg-emerald-500/12' },
  { id: 'ubuntu', label: 'Ubuntu', shortTag: 'UBU', colorClass: 'text-orange-600', bgClass: 'bg-orange-500/12' },
  { id: 'debian', label: 'Debian', shortTag: 'DEB', colorClass: 'text-rose-600', bgClass: 'bg-rose-500/12' },
  { id: 'rocky', label: 'Rocky', shortTag: 'RKY', colorClass: 'text-green-600', bgClass: 'bg-green-500/12' },
  { id: 'centos', label: 'CentOS', shortTag: 'COS', colorClass: 'text-purple-600', bgClass: 'bg-purple-500/12' },
  { id: 'alpine', label: 'Alpine', shortTag: 'ALP', colorClass: 'text-sky-600', bgClass: 'bg-sky-500/12' },
  { id: 'windows', label: 'Windows', shortTag: 'WIN', colorClass: 'text-blue-600', bgClass: 'bg-blue-500/12' },
  { id: 'macos', label: 'macOS', shortTag: 'MAC', colorClass: 'text-slate-600', bgClass: 'bg-slate-500/12' },
  { id: 'docker', label: 'Docker', shortTag: 'DCK', colorClass: 'text-cyan-600', bgClass: 'bg-cyan-500/12' },
  { id: 'database', label: '数据库', shortTag: 'DB', colorClass: 'text-indigo-600', bgClass: 'bg-indigo-500/12' },
  { id: 'network', label: '网络设备', shortTag: 'NET', colorClass: 'text-teal-600', bgClass: 'bg-teal-500/12' },
  { id: 'server', label: '通用主机', shortTag: 'SRV', colorClass: 'text-zinc-600', bgClass: 'bg-zinc-500/12' },
];

export function resolveAssetIconId(icon?: string | null, protocol?: string, osType?: string): string {
  if (icon && ASSET_ICON_PRESETS.some((p) => p.id === icon)) {
    return icon;
  }
  if (protocol === 'RDP' || osType === 'WINDOWS') {
    return 'windows';
  }
  return 'linux';
}

