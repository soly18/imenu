import { useRef, type PointerEvent as RPointerEvent } from 'react';

/**
 * Long press for touch and mouse: holding for `ms` calls onLong; a normal tap calls onTap.
 * Moving more than 10px (scrolling / dragging the map) cancels it, and the click that follows a long press is swallowed.
 */
export function useLongPress<T>(onLong: (x: T) => void, onTap: (x: T) => void, ms = 600) {
  const timer = useRef<number | null>(null), fired = useRef(false), start = useRef<[number, number]>([0, 0]);
  const clear = () => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; } };
  return (x: T) => ({
    onPointerDown: (e: RPointerEvent) => { fired.current = false; start.current = [e.clientX, e.clientY]; clear(); timer.current = window.setTimeout(() => { fired.current = true; timer.current = null; try { navigator.vibrate?.(30); } catch { /* ignore */ } onLong(x); }, ms); },
    onPointerMove: (e: RPointerEvent) => { if (timer.current !== null && Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 10) clear(); },
    onPointerUp: clear, onPointerLeave: clear, onPointerCancel: clear,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),          // the touch screen's own long-press menu would sit on top
    onClick: () => { if (fired.current) { fired.current = false; return; } onTap(x); },
  });
}
