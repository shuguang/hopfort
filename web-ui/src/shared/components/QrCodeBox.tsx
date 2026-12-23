import QRCode from 'qrcode';
import * as React from 'react';

import { cn } from '@/shared/utils/cn';

export interface QrCodeBoxProps {
  value: string;
  size?: number;
  className?: string;
}

/**
 * 纯前端离线二维码渲染组件（零外部请求，始终保留白色静音区确保深色模式下也能清晰扫码）。
 */
export function QrCodeBox({ value, size = 188, className }: QrCodeBoxProps) {
  const [dataUrl, setDataUrl] = React.useState<string | null>(null);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    setError(false);
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div
      className={cn(
        'inline-flex items-center justify-center rounded-xl border border-[hsl(var(--border))] bg-white p-3 shadow-xs',
        className,
      )}
      style={{ width: size + 24, height: size + 24 }}
    >
      {error ? (
        <span className="text-xs text-slate-500">二维码生成失败</span>
      ) : dataUrl ? (
        <img
          src={dataUrl}
          alt="TOTP 二维码"
          width={size}
          height={size}
          className="block rounded-sm"
        />
      ) : (
        <div
          className="animate-pulse rounded-md bg-slate-100"
          style={{ width: size, height: size }}
        />
      )}
    </div>
  );
}

