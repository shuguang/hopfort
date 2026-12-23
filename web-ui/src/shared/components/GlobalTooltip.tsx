import { computePosition, flip, offset, shift, type Placement } from '@floating-ui/dom';
import * as React from 'react';
import { createPortal } from 'react-dom';

import { TOOLTIP_CONFIG } from '@/shared/constants/defaults';

const TOOLTIP_ID = 'hopfort-global-tooltip';
const VALID_PLACEMENTS = new Set<Placement>(['top', 'bottom', 'left', 'right']);

interface ActiveTooltip {
  target: HTMLElement;
  text: string;
  placement: Placement;
}

function findTooltipHost(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const host = node.closest<HTMLElement>('[data-tooltip]');
  if (!host) return null;
  const text = host.getAttribute('data-tooltip')?.trim();
  if (!text) return null;
  if (host.getAttribute('data-tooltip-truncate') === '1') {
    if (host.scrollWidth <= host.clientWidth + 1) return null;
  }
  return host;
}

function resolvePlacement(host: HTMLElement): Placement {
  const raw = host.getAttribute('data-tooltip-placement') as Placement | null;
  return raw && VALID_PLACEMENTS.has(raw) ? raw : 'top';
}

/**
 * 全站单例无障碍 Tooltip（基于 Floating UI 定位引擎）：
 * - O(1) 内存与零列表包装开销，大表格 100+ 行无额外 React 实例
 * - 支持悬停与键盘聚焦、150ms 快速响应 + 300ms 相邻瞬切、自动视口防裁切与 Escape 关闭
 */
export function GlobalTooltip() {
  const [active, setActive] = React.useState<ActiveTooltip | null>(null);
  const [coords, setCoords] = React.useState<{ x: number; y: number } | null>(null);
  const tooltipRef = React.useRef<HTMLDivElement>(null);
  const activeRef = React.useRef<ActiveTooltip | null>(null);
  const openTimerRef = React.useRef<number | null>(null);
  const lastClosedAtRef = React.useRef<number>(0);

  activeRef.current = active;

  const clearOpenTimer = React.useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  }, []);

  const hideTooltip = React.useCallback(
    (recordCloseTime: boolean) => {
      clearOpenTimer();
      const prev = activeRef.current;
      if (prev) {
        if (prev.target.getAttribute('aria-describedby') === TOOLTIP_ID) {
          prev.target.removeAttribute('aria-describedby');
        }
        if (recordCloseTime) {
          lastClosedAtRef.current = Date.now();
        }
      }
      setActive(null);
      setCoords(null);
    },
    [clearOpenTimer],
  );

  const scheduleShow = React.useCallback(
    (host: HTMLElement, immediate = false) => {
      const text = host.getAttribute('data-tooltip')?.trim();
      if (!text) return;
      if (activeRef.current?.target === host && activeRef.current.text === text) return;

      clearOpenTimer();
      const placement = resolvePlacement(host);
      const show = () => {
        const prev = activeRef.current;
        if (prev && prev.target !== host && prev.target.getAttribute('aria-describedby') === TOOLTIP_ID) {
          prev.target.removeAttribute('aria-describedby');
        }
        if (!host.isConnected) return;
        host.setAttribute('aria-describedby', TOOLTIP_ID);
        setActive({ target: host, text, placement });
      };

      const isWarm =
        immediate ||
        activeRef.current !== null ||
        Date.now() - lastClosedAtRef.current < TOOLTIP_CONFIG.SKIP_DELAY_MS;

      if (isWarm) {
        show();
      } else {
        openTimerRef.current = window.setTimeout(show, TOOLTIP_CONFIG.OPEN_DELAY_MS);
      }
    },
    [clearOpenTimer],
  );

  React.useEffect(() => {
    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const host = findTooltipHost(e.target);
      if (host) {
        scheduleShow(host);
      } else if (activeRef.current) {
        hideTooltip(true);
      }
    };

    const onPointerOut = (e: PointerEvent) => {
      const current = activeRef.current;
      if (!current) {
        clearOpenTimer();
        return;
      }
      const nextHost = findTooltipHost(e.relatedTarget);
      if (nextHost === current.target) return;
      if (nextHost) {
        scheduleShow(nextHost, true);
      } else {
        hideTooltip(true);
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      const host = findTooltipHost(e.target);
      if (host) scheduleShow(host, true);
    };

    const onFocusOut = () => {
      hideTooltip(false);
    };

    const onDismiss = () => {
      if (activeRef.current || openTimerRef.current !== null) {
        hideTooltip(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('pointerdown', onDismiss, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('resize', onDismiss);

    return () => {
      clearOpenTimer();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('pointerdown', onDismiss, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
    };
  }, [clearOpenTimer, hideTooltip, scheduleShow]);

  React.useLayoutEffect(() => {
    if (!active || !tooltipRef.current) return;
    let cancelled = false;
    void computePosition(active.target, tooltipRef.current, {
      placement: active.placement,
      strategy: 'fixed',
      middleware: [
        offset(TOOLTIP_CONFIG.OFFSET_PX),
        flip({ padding: TOOLTIP_CONFIG.VIEWPORT_PADDING_PX }),
        shift({ padding: TOOLTIP_CONFIG.VIEWPORT_PADDING_PX }),
      ],
    }).then(({ x, y }) => {
      if (!cancelled) {
        setCoords({ x: Math.round(x), y: Math.round(y) });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [active]);

  if (!active || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={tooltipRef}
      id={TOOLTIP_ID}
      role="tooltip"
      style={{
        position: 'fixed',
        left: coords ? `${coords.x}px` : '-9999px',
        top: coords ? `${coords.y}px` : '-9999px',
        opacity: coords ? 1 : 0,
      }}
      className="pointer-events-none z-[120] max-w-[320px] break-words rounded-md bg-[hsl(var(--foreground))] px-2.5 py-1.5 text-[11.5px] font-medium leading-snug text-[hsl(var(--background))] shadow-lg transition-opacity duration-100"
    >
      {active.text}
    </div>,
    document.body,
  );
}

