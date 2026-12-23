import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Container, Database, Network, Server, Terminal } from 'lucide-react';

import { ASSET_ICON_PRESETS, resolveAssetIconId } from '@/shared/constants/asset-icons';
import { cn } from '@/shared/utils/cn';

function WindowsLogoSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="1.5" y="1.5" width="5.8" height="5.8" rx="0.8" fill="#F25022" />
      <rect x="8.7" y="1.5" width="5.8" height="5.8" rx="0.8" fill="#7FBA00" />
      <rect x="1.5" y="8.7" width="5.8" height="5.8" rx="0.8" fill="#00A4EF" />
      <rect x="8.7" y="8.7" width="5.8" height="5.8" rx="0.8" fill="#FFB900" />
    </svg>
  );
}

function UbuntuLogoSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" stroke="#E95420" strokeWidth="1.8" />
      <circle cx="12.5" cy="5.5" r="1.5" fill="#E95420" />
      <circle cx="12.5" cy="10.5" r="1.5" fill="#E95420" />
      <circle cx="3" cy="8" r="1.5" fill="#E95420" />
    </svg>
  );
}

function DebianLogoSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M9.5 13.5C5.8 14 2.5 11.3 2.5 7.7C2.5 4.5 5 2 8.2 2C11.2 2 13.3 4.1 13.3 6.8C13.3 9.1 11.6 10.7 9.5 10.7C7.8 10.7 6.5 9.5 6.5 8C6.5 6.8 7.4 6 8.5 6C9.4 6 10 6.6 10 7.4"
        stroke="#D70A53"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

function RockyLogoSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="#10B981" fillOpacity="0.16" stroke="#10B981" strokeWidth="1.5" />
      <path d="M4.5 11L7.8 6.5L10 9.2L11.8 7.2L13 11" stroke="#059669" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CentosLogoSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2" width="5" height="5" rx="0.8" fill="#932279" />
      <rect x="9" y="2" width="5" height="5" rx="0.8" fill="#EFA724" />
      <rect x="2" y="9" width="5" height="5" rx="0.8" fill="#262577" />
      <rect x="9" y="9" width="5" height="5" rx="0.8" fill="#9CCD2A" />
    </svg>
  );
}

function AlpineLogoSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M2 12L6.5 4.5L9.5 9.5L11.5 6.8L14 12H2Z" stroke="#0D597F" strokeWidth="1.6" strokeLinejoin="round" fill="#0EA5E9" fillOpacity="0.15" />
    </svg>
  );
}

function MacosLogoSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="6" cy="7" r="0.9" fill="currentColor" />
      <circle cx="10" cy="7" r="0.9" fill="currentColor" />
      <path d="M5.5 10C6.3 11 9.7 11 10.5 10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function AssetIcon({
  icon,
  protocol,
  osType,
  className = 'h-4 w-4',
}: {
  icon?: string | null;
  protocol?: string;
  osType?: string;
  className?: string;
}) {
  const id = resolveAssetIconId(icon, protocol, osType);
  switch (id) {
    case 'windows':
      return <WindowsLogoSvg className={cn('shrink-0', className)} />;
    case 'ubuntu':
      return <UbuntuLogoSvg className={cn('shrink-0', className)} />;
    case 'debian':
      return <DebianLogoSvg className={cn('shrink-0', className)} />;
    case 'rocky':
      return <RockyLogoSvg className={cn('shrink-0', className)} />;
    case 'centos':
      return <CentosLogoSvg className={cn('shrink-0', className)} />;
    case 'alpine':
      return <AlpineLogoSvg className={cn('shrink-0', className)} />;
    case 'macos':
      return <MacosLogoSvg className={cn('shrink-0 text-slate-600 dark:text-slate-300', className)} />;
    case 'docker':
      return <Container className={cn('shrink-0 text-cyan-600', className)} />;
    case 'database':
      return <Database className={cn('shrink-0 text-indigo-600', className)} />;
    case 'network':
      return <Network className={cn('shrink-0 text-teal-600', className)} />;
    case 'server':
      return <Server className={cn('shrink-0 text-zinc-500', className)} />;
    default:
      return <Terminal className={cn('shrink-0 text-emerald-600', className)} />;
  }
}

export function AssetIconPicker({
  value,
  onChange,
  variant = 'standalone',
}: {
  value: string;
  onChange: (next: string) => void;
  variant?: 'standalone' | 'addon';
}) {
  const current = ASSET_ICON_PRESETS.find((p) => p.id === value) ?? ASSET_ICON_PRESETS[0]!;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          data-tooltip={`主机图标：${current.label}（点击切换）`}
          className={
            variant === 'addon'
              ? 'flex h-full shrink-0 items-center justify-center gap-1 rounded-l-[calc(var(--radius)-1px)] border-r border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-2.5 transition-colors hover:bg-[hsl(var(--muted))] focus-visible:outline-none'
              : 'flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius)] border border-dashed border-[hsl(var(--border))] bg-[hsl(var(--background))] transition-colors hover:border-[hsl(var(--primary))] hover:bg-[hsl(var(--muted))]'
          }
        >
          <AssetIcon icon={value} className={variant === 'addon' ? 'h-4 w-4' : 'h-5 w-5'} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          className="z-50 w-64 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-2 shadow-lg"
        >
          <p className="mb-1.5 px-1 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
            选择主机 / 发行版图标
          </p>
          <div className="grid grid-cols-4 gap-1">
            {ASSET_ICON_PRESETS.map((preset) => (
              <DropdownMenu.Item
                key={preset.id}
                onSelect={() => onChange(preset.id)}
                className={cn(
                  'flex cursor-pointer flex-col items-center gap-1 rounded-[var(--radius)] p-2 text-[11px] outline-none transition-colors',
                  value === preset.id
                    ? 'bg-[hsl(var(--primary)/0.12)] font-medium text-[hsl(var(--primary))]'
                    : 'hover:bg-[hsl(var(--muted))]',
                )}
              >
                <AssetIcon icon={preset.id} className="h-5 w-5" />
                <span className="truncate">{preset.label}</span>
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
