import * as React from 'react';

export interface SecurityWatermarkProps {
  text: string;
  enabled: boolean;
}

export function SecurityWatermark({ text, enabled }: SecurityWatermarkProps) {
  const [bgUrl, setBgUrl] = React.useState<string | undefined>(undefined);

  React.useEffect(() => {
    if (!enabled) {
      setBgUrl(undefined);
      return;
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = 280;
    const height = 160;
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    ctx.font = '12px JetBrains Mono, monospace';
    ctx.fillStyle = 'rgba(120, 130, 145, 0.16)';
    ctx.translate(width / 2, height / 2);
    ctx.rotate(-Math.PI / 8);
    ctx.textAlign = 'center';
    ctx.fillText(text, 0, 0);
    setBgUrl(canvas.toDataURL('image/png'));
  }, [text, enabled]);

  if (!enabled || !bgUrl) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
      style={{ backgroundImage: `url(${bgUrl})`, backgroundRepeat: 'repeat' }}
    />
  );
}
