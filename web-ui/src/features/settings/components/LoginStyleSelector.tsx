import { Check } from 'lucide-react';

import { LOGIN_STYLES, type LoginStyle } from '@/shared/constants/login-styles';
import { cn } from '@/shared/utils/cn';

/** 按各套登录页真实布局与明暗基调绘制的轻量轮廓预览图 */
function LoginStyleThumb({ style }: { style: LoginStyle }) {
  switch (style.id) {
    // A · 浅色网络（浅蓝网格渐变 + 居中悬浮白卡）
    case 'T':
      return (
        <div
          className="relative flex h-16 w-full items-center justify-center overflow-hidden rounded-[6px] border border-slate-200/80"
          style={{
            background:
              'radial-gradient(circle at 20% 20%, #dbeafe 0%, #eff6ff 45%, #f8fafc 100%)',
          }}
        >
          <div
            className="pointer-events-none absolute inset-0 opacity-35"
            style={{
              backgroundImage:
                'linear-gradient(to right, #93c5fd 1px, transparent 1px), linear-gradient(to bottom, #93c5fd 1px, transparent 1px)',
              backgroundSize: '12px 12px',
            }}
          />
          <div className="relative flex w-14 flex-col gap-1 rounded bg-white p-1.5 shadow-sm ring-1 ring-slate-200/90">
            <div className="mx-auto h-1 w-6 rounded-full bg-slate-700/70" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-100 ring-1 ring-slate-200" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-100 ring-1 ring-slate-200" />
            <div className="h-2 w-full rounded-[2px] bg-blue-600" />
          </div>
        </div>
      );

    // B · 极简留白（纯白画布 + 极简无框居中表单）
    case 'U':
      return (
        <div className="flex h-16 w-full items-center justify-center rounded-[6px] border border-slate-200/80 bg-white">
          <div className="flex w-14 flex-col gap-1">
            <div className="mx-auto mb-0.5 h-2 w-2 rounded-full bg-slate-900" />
            <div className="h-1.5 w-full rounded-[2px] border border-slate-200 bg-slate-50" />
            <div className="h-1.5 w-full rounded-[2px] border border-slate-200 bg-slate-50" />
            <div className="h-2 w-full rounded-[2px] bg-slate-900" />
          </div>
        </div>
      );

    // C · 横向双栏（浅灰底 + 居中左右拼接双栏卡片）
    case 'W':
      return (
        <div className="flex h-16 w-full items-center justify-center rounded-[6px] border border-slate-200/80 bg-slate-100">
          <div className="flex h-11 w-24 overflow-hidden rounded bg-white shadow-sm ring-1 ring-slate-200">
            <div className="flex w-10 flex-col justify-between bg-slate-900 p-1.5">
              <div className="h-1.5 w-4 rounded-full bg-blue-400" />
              <div className="space-y-0.5">
                <div className="h-1 w-6 rounded-full bg-white/40" />
                <div className="h-1 w-4 rounded-full bg-white/25" />
              </div>
            </div>
            <div className="flex flex-1 flex-col justify-center gap-1 p-1.5">
              <div className="h-1.5 w-full rounded-[2px] bg-slate-100 ring-1 ring-slate-200" />
              <div className="h-1.5 w-full rounded-[2px] bg-slate-100 ring-1 ring-slate-200" />
              <div className="h-2 w-full rounded-[2px] bg-blue-600" />
            </div>
          </div>
        </div>
      );

    // D · 访问节点（左右全屏分栏：左侧浅色节点拓扑 + 右侧白底登录列）
    case 'P':
      return (
        <div className="flex h-16 w-full overflow-hidden rounded-[6px] border border-slate-200/80 bg-white">
          <div className="relative flex flex-1 items-center justify-center bg-gradient-to-br from-sky-50 to-blue-100">
            <svg viewBox="0 0 60 40" className="h-9 w-12 text-blue-500/55" fill="none">
              <path d="M10 28 L26 14 L46 24 M26 14 L38 8" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="10" cy="28" r="2.5" fill="currentColor" />
              <circle cx="26" cy="14" r="3" fill="currentColor" />
              <circle cx="46" cy="24" r="2.5" fill="currentColor" />
              <circle cx="38" cy="8" r="2" fill="currentColor" />
            </svg>
          </div>
          <div className="flex w-12 flex-col justify-center gap-1 border-l border-slate-200/80 bg-white px-1.5">
            <div className="h-1 w-5 rounded-full bg-slate-700/70" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-100 ring-1 ring-slate-200" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-100 ring-1 ring-slate-200" />
            <div className="h-2 w-full rounded-[2px] bg-blue-600" />
          </div>
        </div>
      );

    // E · 深色居中（深邃暗色底 + 居中暗色发光卡片）
    case 'O':
      return (
        <div
          className="flex h-16 w-full items-center justify-center rounded-[6px] border border-slate-700/80"
          style={{
            background:
              'radial-gradient(circle at 50% 25%, #1e293b 0%, #0f172a 70%, #090d16 100%)',
          }}
        >
          <div className="flex w-14 flex-col gap-1 rounded bg-slate-800/90 p-1.5 ring-1 ring-slate-600/60">
            <div className="mx-auto h-1 w-6 rounded-full bg-slate-300/80" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-900/90 ring-1 ring-slate-600/70" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-900/90 ring-1 ring-slate-600/70" />
            <div className="h-2 w-full rounded-[2px] bg-blue-500" />
          </div>
        </div>
      );

    // F · 层叠曲面（深蓝层叠波浪背景 + 居中亮色/暗色表单）
    case 'B':
      return (
        <div className="relative flex h-16 w-full items-center justify-center overflow-hidden rounded-[6px] border border-slate-700/70 bg-[#0d1b38]">
          <svg
            viewBox="0 0 120 64"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            <path d="M0 44 Q35 28 70 42 T120 36 L120 64 L0 64 Z" fill="#1d4ed8" fillOpacity="0.45" />
            <path d="M0 52 Q40 40 85 52 T120 46 L120 64 L0 64 Z" fill="#3b82f6" fillOpacity="0.4" />
          </svg>
          <div className="relative flex w-14 flex-col gap-1 rounded bg-slate-900/85 p-1.5 ring-1 ring-blue-400/30">
            <div className="mx-auto h-1 w-6 rounded-full bg-white/80" />
            <div className="h-1.5 w-full rounded-[2px] bg-white/10" />
            <div className="h-1.5 w-full rounded-[2px] bg-white/10" />
            <div className="h-2 w-full rounded-[2px] bg-blue-500" />
          </div>
        </div>
      );

    // G · 云端机房（深色科技机房左侧主视觉 + 右侧登录栏）
    case 'K':
      return (
        <div className="flex h-16 w-full overflow-hidden rounded-[6px] border border-slate-700/70 bg-slate-900">
          <div className="flex flex-1 flex-col items-center justify-center gap-1 bg-gradient-to-br from-[#0b132b] to-[#1c2541] px-2">
            <div className="h-1.5 w-9 rounded-[2px] border border-cyan-400/40 bg-cyan-400/15" />
            <div className="h-1.5 w-9 rounded-[2px] border border-cyan-400/40 bg-cyan-400/15" />
            <div className="h-1.5 w-9 rounded-[2px] border border-cyan-400/40 bg-cyan-400/15" />
          </div>
          <div className="flex w-12 flex-col justify-center gap-1 border-l border-slate-700/70 bg-slate-950/90 px-1.5">
            <div className="h-1 w-5 rounded-full bg-slate-300/70" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-800 ring-1 ring-slate-700" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-800 ring-1 ring-slate-700" />
            <div className="h-2 w-full rounded-[2px] bg-cyan-500" />
          </div>
        </div>
      );

    // H · 几何棱镜（柔和几何棱镜渐变背景 + 居中白卡）
    default:
      return (
        <div
          className="relative flex h-16 w-full items-center justify-center overflow-hidden rounded-[6px] border border-indigo-200/70"
          style={{
            background:
              'linear-gradient(135deg, #eef2ff 0%, #e0e7ff 45%, #dbeafe 100%)',
          }}
        >
          <svg
            viewBox="0 0 120 64"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            <polygon points="0,0 52,0 24,64 0,64" fill="#6366f1" fillOpacity="0.14" />
            <polygon points="88,0 120,0 120,64 68,64" fill="#3b82f6" fillOpacity="0.14" />
          </svg>
          <div className="relative flex w-14 flex-col gap-1 rounded bg-white/95 p-1.5 shadow-sm ring-1 ring-indigo-200/80">
            <div className="mx-auto h-1 w-6 rounded-full bg-indigo-900/70" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-100 ring-1 ring-slate-200" />
            <div className="h-1.5 w-full rounded-[2px] bg-slate-100 ring-1 ring-slate-200" />
            <div className="h-2 w-full rounded-[2px] bg-indigo-600" />
          </div>
        </div>
      );
  }
}

export function LoginStyleSelector({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {LOGIN_STYLES.map((style) => {
        const active = style.id === value;
        return (
          <button
            key={style.id}
            type="button"
            disabled={disabled}
            onClick={() => onChange(style.id)}
            className={cn(
              'group flex flex-col gap-2 rounded-[var(--radius)] border p-2 text-left transition-all disabled:opacity-50',
              active
                ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.06)] ring-1 ring-[hsl(var(--primary)/0.35)]'
                : 'border-[hsl(var(--border))] bg-[hsl(var(--background))] hover:border-[hsl(var(--primary)/0.45)] hover:bg-[hsl(var(--muted)/0.35)]',
            )}
          >
            <LoginStyleThumb style={style} />
            <div className="flex items-center justify-between gap-1 px-0.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className={cn(
                    'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-semibold',
                    active
                      ? 'bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]'
                      : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
                  )}
                >
                  {style.code}
                </span>
                <span className="truncate text-xs font-medium text-[hsl(var(--foreground))]">
                  {style.label}
                </span>
              </div>
              {active ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary))]" />
              ) : null}
            </div>
          </button>
        );
      })}
    </div>
  );
}

