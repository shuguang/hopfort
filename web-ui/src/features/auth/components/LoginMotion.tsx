import { useEffect, useRef } from 'react';

// K 的原图取自 1500 × 900 画布右侧 800 单位，导出时横向缩放至 768。
const rackLights = [
  [254, 271],
  [119, 520],
  [523, 533],
  [338, 678],
];

const networkNodes = [
  [205, 365],
  [495, 455],
  [310, 680],
] as const;

const deepStars = [
  [190, 150, 2],
  [390, 110, 1.6],
  [1050, 140, 2.2],
  [1240, 280, 1.8],
  [260, 660, 1.8],
  [1160, 710, 2],
  [840, 790, 1.5],
] as const;

const rackFibers = [180, 385, 595] as const;

export function LoginMotion({ styleId }: { styleId: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = ref.current;
    const sync = () => layer?.toggleAttribute('data-paused', document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  return (
    <div ref={ref} className="login-motion" aria-hidden="true">
      {styleId === 'T' && (
        <svg className="login-fx-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
          <g fill="none" stroke="#2563eb" strokeOpacity="0.16" strokeWidth="1.2">
            <path d="M205 365 Q340 315 495 455" />
            <path d="M205 365 Q230 535 310 680" />
            <path d="M310 680 Q445 600 495 455" />
          </g>
          {networkNodes.map(([x, y], idx) => (
            <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
              <circle
                className={`lm-net-ring lm-delay-${idx + 1}`}
                r="18"
                fill="none"
                stroke="#2563eb"
                strokeOpacity="0.45"
                strokeWidth="1.5"
              />
              <circle r="3.5" fill="#2563eb" fillOpacity="0.7" />
            </g>
          ))}
          <circle className="lm-net-dot-1" cx="205" cy="365" r="3.5" fill="#3b82f6" />
          <circle className="lm-net-dot-2" cx="310" cy="680" r="3" fill="#60a5fa" />
        </svg>
      )}

      {styleId === 'U' && (
        <svg className="login-fx-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
          <defs>
            <radialGradient id="hf-u-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle className="lm-u-orb" cx="720" cy="430" r="360" fill="url(#hf-u-glow)" />
          <circle
            className="lm-u-ring-1"
            cx="720"
            cy="450"
            r="310"
            fill="none"
            stroke="#1e40af"
            strokeOpacity="0.07"
            strokeDasharray="6 10"
          />
          <circle
            className="lm-u-ring-2"
            cx="720"
            cy="450"
            r="430"
            fill="none"
            stroke="#1e40af"
            strokeOpacity="0.05"
            strokeDasharray="3 12"
          />
        </svg>
      )}

      {styleId === 'W' && (
        <svg className="login-fx-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
          <g className="lm-w-drift-1" fill="none" stroke="#1e3a5f" strokeOpacity="0.08" strokeWidth="1.2">
            <circle cx="150" cy="170" r="110" />
            <circle cx="150" cy="170" r="155" strokeDasharray="4 8" />
          </g>
          <g className="lm-w-drift-2" fill="none" stroke="#1e3a5f" strokeOpacity="0.07" strokeWidth="1.2">
            <circle cx="1290" cy="740" r="135" />
            <circle cx="1290" cy="740" r="185" strokeDasharray="5 9" />
          </g>
        </svg>
      )}

      {styleId === 'P' && (
        <svg className="login-fx-svg" viewBox="0 0 800 900" preserveAspectRatio="xMidYMid meet">
          <g className="lm-p-orbit">
            <circle
              cx="400"
              cy="450"
              r="175"
              fill="none"
              stroke="#0d9488"
              strokeOpacity="0.28"
              strokeWidth="1.5"
              strokeDasharray="8 10"
            />
            <circle cx="400" cy="275" r="4.5" fill="#0d9488" fillOpacity="0.85" />
            <circle cx="400" cy="625" r="3.5" fill="#14b8a6" fillOpacity="0.7" />
          </g>
          <circle
            className="lm-p-echo"
            cx="400"
            cy="450"
            r="110"
            fill="none"
            stroke="#0f766e"
            strokeOpacity="0.35"
            strokeWidth="1.5"
          />
        </svg>
      )}

      {styleId === 'O' && (
        <svg className="login-fx-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
          <defs>
            <radialGradient id="hf-o-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.24" />
              <stop offset="60%" stopColor="#1d4ed8" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#0a1627" stopOpacity="0" />
            </radialGradient>
          </defs>
          <ellipse className="lm-o-halo" cx="720" cy="260" rx="460" ry="240" fill="url(#hf-o-halo)" />
          {deepStars.map(([cx, cy, r], idx) => (
            <circle
              key={`${cx}-${cy}`}
              className={`lm-star lm-star-${(idx % 4) + 1}`}
              cx={cx}
              cy={cy}
              r={r}
              fill="#93c5fd"
            />
          ))}
        </svg>
      )}

      {styleId === 'B' && (
        <svg className="login-fx-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
          <defs>
            <linearGradient id="hf-b-ribbon" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity="0" />
              <stop offset="50%" stopColor="#3b82f6" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            className="lm-b-sheen-1"
            d="M-100 620 Q360 470 760 610 T1540 540"
            fill="none"
            stroke="url(#hf-b-ribbon)"
            strokeWidth="3"
          />
          <path
            className="lm-b-sheen-2"
            d="M-100 720 Q420 580 860 700 T1540 650"
            fill="none"
            stroke="url(#hf-b-ribbon)"
            strokeWidth="2"
          />
        </svg>
      )}

      {styleId === 'K' && (
        <svg viewBox="0 0 768 900">
          <defs>
            <linearGradient id="hf-k-fiber" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0" />
              <stop offset="70%" stopColor="#34d399" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#a7f3d0" stopOpacity="0.9" />
            </linearGradient>
          </defs>
          <g transform="scale(.96 1)">
            {rackLights.map(([x, y]) => (
              <g key={x} transform={`translate(${x} ${y})`}>
                <circle r="11" fill="#65ffaf" opacity=".4" />
                <circle r="5" fill="white" />
              </g>
            ))}
          </g>
          {rackFibers.map((x, idx) => (
            <rect
              key={x}
              className={`lm-k-fiber lm-delay-${idx + 1}`}
              x={x}
              y="780"
              width="2.5"
              height="110"
              rx="1.25"
              fill="url(#hf-k-fiber)"
            />
          ))}
        </svg>
      )}

      {styleId === 'G' && (
        <svg className="login-art-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
          <defs>
            <linearGradient id="hf-prism-1" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.04" />
            </linearGradient>
            <linearGradient id="hf-prism-2" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0.03" />
            </linearGradient>
          </defs>
          <g className="lm-prism-1">
            <polygon
              points="340,150 530,260 530,480 340,590 150,480 150,260"
              fill="url(#hf-prism-1)"
              stroke="#4f46e5"
              strokeOpacity="0.16"
              strokeWidth="1.5"
            />
          </g>
          <g className="lm-prism-2">
            <polygon
              points="520,420 650,495 650,645 520,720 390,645 390,495"
              fill="url(#hf-prism-2)"
              stroke="#0284c7"
              strokeOpacity="0.18"
              strokeWidth="1.5"
            />
          </g>
          <g className="lm-prism-3">
            <rect
              x="130"
              y="540"
              width="150"
              height="150"
              rx="28"
              fill="none"
              stroke="#6366f1"
              strokeOpacity="0.14"
              strokeWidth="1.5"
            />
          </g>
        </svg>
      )}
    </div>
  );
}
