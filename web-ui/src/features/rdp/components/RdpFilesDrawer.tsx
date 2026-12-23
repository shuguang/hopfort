import Guacamole from 'guacamole-common-js';
import {
  ArrowUp,
  ChevronRight,
  Download,
  File as FileIcon,
  Folder,
  HardDrive,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import * as React from 'react';

import { Button } from '@/shared/components/Button';
import { toast } from '@/shared/stores/toast.store';
import { cn } from '@/shared/utils/cn';

export interface RdpFilesDrawerProps {
  open: boolean;
  onClose: () => void;
  filesystem: InstanceType<typeof Guacamole.Object> | null;
  driveName: string;
  canUpload: boolean;
  canDownload: boolean;
}

interface DriveEntry {
  name: string;
  path: string;
  mimetype: string;
  isDir: boolean;
}

interface TransferItem {
  id: string;
  direction: 'upload' | 'download';
  name: string;
  transferred: number;
  total?: number;
  status: 'running' | 'done' | 'error';
  error?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeFilename(raw: string): string {
  const leaf = raw.split(/[\\/]/).pop() ?? '';
  let cleaned = '';
  for (const ch of leaf) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  cleaned = cleaned.trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'download';
  return cleaned;
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  // 强制使用 application/octet-stream，防止远端返回 text/html 或 image/svg+xml 在浏览器内执行脚本
  const safeBlob = new Blob([blob], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(safeBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeFilename(filename);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RdpFilesDrawer({
  open,
  onClose,
  filesystem,
  driveName,
  canUpload,
  canDownload,
}: RdpFilesDrawerProps) {
  const [currentPath, setCurrentPath] = React.useState('/');
  const [entries, setEntries] = React.useState<DriveEntry[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [dragOver, setDragOver] = React.useState(false);
  const [transfers, setTransfers] = React.useState<TransferItem[]>([]);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const loadTimerRef = React.useRef<number>(0);

  const clearLoadTimer = React.useCallback(() => {
    if (loadTimerRef.current) {
      window.clearTimeout(loadTimerRef.current);
      loadTimerRef.current = 0;
    }
  }, []);

  const loadDirectory = React.useCallback(
    (targetPath: string) => {
      clearLoadTimer();
      if (!filesystem) {
        setEntries([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      let settled = false;
      loadTimerRef.current = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          setLoading(false);
          toast.error('读取虚拟磁盘目录超时，请点击刷新重试');
        }
      }, 10_000);

      const normalized = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
      filesystem.requestInputStream(normalized, (stream, mimetype) => {
        if (mimetype !== Guacamole.Object.STREAM_INDEX_MIMETYPE) {
          stream.sendAck('Unexpected stream type', 0x0200);
          if (!settled) {
            settled = true;
            clearLoadTimer();
            setLoading(false);
          }
          return;
        }
        const reader = new Guacamole.JSONReader(stream);
        reader.onend = () => {
          try {
            const raw = reader.getJSON();
            const map =
              raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
            const list: DriveEntry[] = Object.entries(map).map(([fullPath, mime]) => {
              const segments = fullPath.split('/').filter(Boolean);
              const name = segments[segments.length - 1] ?? fullPath;
              return {
                name,
                path: fullPath,
                mimetype: mime,
                isDir: mime === Guacamole.Object.STREAM_INDEX_MIMETYPE,
              };
            });
            list.sort((a, b) => {
              if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
              return a.name.localeCompare(b.name, 'zh-CN');
            });
            setEntries(list);
          } catch {
            setEntries([]);
          } finally {
            if (!settled) {
              settled = true;
              clearLoadTimer();
              setLoading(false);
            }
          }
        };
        stream.sendAck('OK', 0x0000);
      });
    },
    [filesystem, clearLoadTimer],
  );

  React.useEffect(() => {
    if (open && filesystem) {
      loadDirectory(currentPath);
    }
    return () => clearLoadTimer();
  }, [open, filesystem, currentPath, loadDirectory, clearLoadTimer]);

  // 虚拟磁盘断开/重建时复位目录
  React.useEffect(() => {
    if (!filesystem) {
      clearLoadTimer();
      setLoading(false);
      setCurrentPath('/');
      setEntries([]);
    }
  }, [filesystem, clearLoadTimer]);

  const updateTransfer = React.useCallback(
    (id: string, patch: Partial<TransferItem>) => {
      setTransfers((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const uploadFile = React.useCallback(
    (file: File) => {
      if (!filesystem) {
        toast.error('远端虚拟磁盘尚未就绪，请等待 Windows 桌面加载完成');
        return;
      }
      if (!canUpload) {
        toast.error('当前授权策略未开放文件上传权限');
        return;
      }
      const safeName = sanitizeFilename(file.name);
      const base = currentPath === '/' ? '' : currentPath.replace(/\/$/, '');
      const fullPath = `${base}/${safeName}`;
      const id = `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setTransfers((prev) => [
        {
          id,
          direction: 'upload',
          name: file.name,
          transferred: 0,
          total: file.size,
          status: 'running',
        },
        ...prev.slice(0, 7),
      ]);

      const stream = filesystem.createOutputStream(
        file.type || 'application/octet-stream',
        fullPath,
      );
      const writer = new Guacamole.BlobWriter(stream);
      let failed = false;
      let started = false;

      writer.onprogress = (_blob, offset) => {
        if (!failed) {
          updateTransfer(id, { transferred: Math.min(offset, file.size) });
        }
      };

      writer.oncomplete = () => {
        if (failed) return;
        writer.sendEnd();
        updateTransfer(id, { transferred: file.size, status: 'done' });
        toast.success(`已上传至虚拟磁盘：${file.name}`);
        loadDirectory(currentPath);
      };

      writer.onerror = () => {
        if (failed) return;
        failed = true;
        updateTransfer(id, { status: 'error', error: '本地读取文件失败' });
        toast.error(`读取文件失败：${file.name}`);
      };

      // 先等待 guacd 对 put 建流指令的首个 ack，再开始分块发送，避免首个 ack 与 blob ack 并发触发 FileReader 忙冲突
      writer.onack = (status) => {
        if (status.isError()) {
          if (!failed) {
            failed = true;
            const msg = status.message || `上传失败 (code ${status.code})`;
            updateTransfer(id, { status: 'error', error: msg });
            toast.error(`${file.name}：${msg}`);
          }
          return;
        }
        if (!started) {
          started = true;
          writer.sendBlob(file);
        }
      };
    },
    [filesystem, canUpload, currentPath, loadDirectory, updateTransfer],
  );

  const handleFilesSelected = React.useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      Array.from(fileList).forEach((f) => uploadFile(f));
    },
    [uploadFile],
  );

  const downloadFile = React.useCallback(
    (entry: DriveEntry) => {
      if (!filesystem) return;
      if (!canDownload) {
        toast.error('当前授权策略未开放文件下载权限');
        return;
      }
      const id = `down-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setTransfers((prev) => [
        {
          id,
          direction: 'download',
          name: entry.name,
          transferred: 0,
          status: 'running',
        },
        ...prev.slice(0, 7),
      ]);

      filesystem.requestInputStream(entry.path, (stream, mimetype) => {
        const reader = new Guacamole.BlobReader(stream, mimetype);
        reader.onprogress = () => {
          updateTransfer(id, { transferred: reader.getLength() });
        };
        reader.onend = () => {
          const blob = reader.getBlob();
          triggerBrowserDownload(blob, entry.name);
          updateTransfer(id, {
            transferred: blob.size,
            total: blob.size,
            status: 'done',
          });
          toast.success(`已下载：${entry.name}`);
        };
        stream.sendAck('OK', 0x0000);
      });
    },
    [filesystem, canDownload, updateTransfer],
  );

  const pathSegments = React.useMemo(
    () => currentPath.split('/').filter(Boolean),
    [currentPath],
  );

  const goParent = React.useCallback(() => {
    if (pathSegments.length === 0) return;
    const next = `/${pathSegments.slice(0, -1).join('/')}`;
    setCurrentPath(next);
  }, [pathSegments]);

  if (!open) return null;

  return (
    <aside
      className={cn(
        'absolute right-0 top-0 z-30 flex h-full w-[360px] max-w-[90vw] flex-col border-l border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-xl',
        dragOver && 'ring-2 ring-inset ring-[hsl(var(--primary))]',
      )}
      onDragOver={(e) => {
        if (!canUpload || !filesystem) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (!canUpload || !filesystem) return;
        handleFilesSelected(e.dataTransfer.files);
      }}
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[hsl(var(--border))] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <HardDrive className="h-4 w-4 shrink-0 text-[hsl(var(--primary))]" />
          <span className="truncate text-xs font-semibold">
            文件传输 · {driveName || 'HopFort'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={!filesystem || loading}
            data-tooltip="刷新目录"
            onClick={() => loadDirectory(currentPath)}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            data-tooltip="关闭"
            onClick={onClose}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* 工具栏与面包屑 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-xs">
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 shrink-0"
            disabled={pathSegments.length === 0 || !filesystem}
            data-tooltip="返回上级"
            onClick={goParent}
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
          <button
            type="button"
            className="shrink-0 rounded px-1 py-0.5 font-mono text-[11px] hover:bg-[hsl(var(--muted))]"
            onClick={() => setCurrentPath('/')}
          >
            /
          </button>
          {pathSegments.map((seg, idx) => {
            const segPath = `/${pathSegments.slice(0, idx + 1).join('/')}`;
            return (
              <React.Fragment key={segPath}>
                <ChevronRight className="h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))]" />
                <button
                  type="button"
                  className="max-w-[110px] truncate rounded px-1 py-0.5 text-[11px] hover:bg-[hsl(var(--muted))]"
                  onClick={() => setCurrentPath(segPath)}
                >
                  {seg}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <Button
          size="sm"
          className="h-7 shrink-0 px-2.5 text-xs"
          disabled={!filesystem || !canUpload}
          data-tooltip={!canUpload ? '当前授权策略未开放文件上传' : '上传文件到当前目录'}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload className="h-3.5 w-3.5" />
          上传
        </Button>
      </div>

      {/* 目录与文件列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!filesystem ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <HardDrive className="h-8 w-8 text-[hsl(var(--muted-foreground)/0.45)]" />
            <p className="text-xs font-medium">等待远端挂载虚拟磁盘…</p>
            <p className="text-[11px] leading-relaxed text-[hsl(var(--muted-foreground))]">
              Windows 桌面登录完成后会自动挂载虚拟磁盘；若当前授权策略同时关闭了文件上传与下载，则不会启用虚拟磁盘。
            </p>
          </div>
        ) : loading && entries.length === 0 ? (
          <div className="flex h-36 items-center justify-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <Loader2 className="h-4 w-4 animate-spin" />
            读取目录中…
          </div>
        ) : entries.length === 0 ? (
          <div className="flex h-40 flex-col items-center justify-center gap-1.5 px-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
            <span>当前目录为空</span>
            {canUpload ? (
              <span className="text-[11px]">
                可点击右上角「上传」或将本地文件直接拖拽到此处
              </span>
            ) : null}
          </div>
        ) : (
          <ul className="divide-y divide-[hsl(var(--border)/0.6)]">
            {entries.map((entry) => (
              <li
                key={entry.path}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-[hsl(var(--muted)/0.5)]"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => {
                    if (entry.isDir) {
                      setCurrentPath(entry.path);
                    } else if (canDownload) {
                      downloadFile(entry);
                    }
                  }}
                >
                  {entry.isDir ? (
                    <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                  ) : (
                    <FileIcon className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
                  )}
                  <span className="truncate font-medium">{entry.name}</span>
                  {entry.isDir && entry.path === '/Download' ? (
                    <span className="shrink-0 rounded bg-[hsl(var(--muted))] px-1.5 py-0.5 text-[10px] text-[hsl(var(--muted-foreground))]">
                      拖入自动下载
                    </span>
                  ) : null}
                </button>
                {!entry.isDir ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    disabled={!canDownload}
                    data-tooltip={
                      canDownload ? '下载到本地' : '当前授权策略未开放文件下载'
                    }
                    onClick={() => downloadFile(entry)}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 近期传输记录 */}
      {transfers.length > 0 ? (
        <div className="max-h-36 shrink-0 overflow-y-auto border-t border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] px-3 py-2">
          <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
            <span>传输任务</span>
            <button
              type="button"
              className="hover:text-[hsl(var(--foreground))]"
              onClick={() => setTransfers([])}
            >
              清空
            </button>
          </div>
          <div className="space-y-1.5">
            {transfers.map((item) => {
              const pct =
                item.total && item.total > 0
                  ? Math.min(100, Math.round((item.transferred / item.total) * 100))
                  : null;
              return (
                <div key={item.id} className="text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      {item.direction === 'upload' ? '↑ ' : '↓ '}
                      {item.name}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 font-mono',
                        item.status === 'error'
                          ? 'text-rose-500'
                          : item.status === 'done'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[hsl(var(--muted-foreground))]',
                      )}
                    >
                      {item.status === 'error'
                        ? '失败'
                        : item.status === 'done'
                          ? '完成'
                          : pct !== null
                            ? `${pct}%`
                            : formatBytes(item.transferred)}
                    </span>
                  </div>
                  {item.error ? (
                    <p className="truncate text-[10px] text-rose-500">{item.error}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* 使用说明 */}
      <div className="shrink-0 border-t border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] px-3 py-2 text-[11px] leading-relaxed text-[hsl(var(--muted-foreground))]">
        上传的文件会立即出现在 Windows 资源管理器的{' '}
        <span className="font-medium text-[hsl(var(--foreground))]">
          HopFort on Guacamole RDP
        </span>{' '}
        虚拟盘中；在 Windows 内将文件拖入该盘的{' '}
        <span className="font-mono text-[hsl(var(--foreground))]">Download</span>{' '}
        目录即可自动下载到浏览器。
      </div>
    </aside>
  );
}

