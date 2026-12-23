import { RefreshCw } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/shared/components/Button';

const CHUNK_RELOAD_STORAGE_KEY = 'hopfort_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 10_000;

/** 判断是否为发版更新后旧标签页拉取失效分包导致的动态模块加载失败 */
export function isChunkLoadError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = `${err.name} ${err.message}`.toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('chunkloaderror')
  );
}

/** 受冷却时间保护的自动刷新，防止极端网络故障下出现无限刷新循环 */
export function tryAutoReloadForNewBuild(): boolean {
  try {
    const now = Date.now();
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY) ?? '0');
    if (Number.isFinite(last) && now - last < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

interface AppErrorBoundaryState {
  hasError: boolean;
  isChunkMismatch: boolean;
  message: string;
}

/** 全局 React 错误边界：分包过期自动刷新恢复，其余异常展示友好恢复页，杜绝白屏。 */
export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    hasError: false,
    isChunkMismatch: false,
    message: '',
  };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const chunkErr = isChunkLoadError(error);
    return {
      hasError: true,
      isChunkMismatch: chunkErr,
      message: error instanceof Error ? error.message : '页面渲染发生未知错误',
    };
  }

  componentDidCatch(error: unknown): void {
    if (isChunkLoadError(error)) {
      tryAutoReloadForNewBuild();
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-[hsl(var(--background))] p-6 text-[hsl(var(--foreground))]">
        <div className="w-full max-w-md space-y-4 rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-6 text-center shadow-sm">
          <div className="space-y-1.5">
            <h1 className="text-base font-semibold">
              {this.state.isChunkMismatch ? '检测到系统已更新新版本' : '页面加载出现异常'}
            </h1>
            <p className="text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
              {this.state.isChunkMismatch
                ? '当前标签页停留在旧版本资源，刷新页面即可加载最新功能并恢复访问。'
                : this.state.message || '请刷新页面重试，如持续出现请检查网络连接。'}
            </p>
          </div>
          <div className="flex justify-center">
            <Button onClick={() => window.location.reload()}>
              <RefreshCw className="h-3.5 w-3.5" />
              立即刷新页面
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

