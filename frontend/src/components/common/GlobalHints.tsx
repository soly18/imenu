import { useEffect, useState } from 'react';

/**
 * Hints for every icon: hover with the mouse (after a short moment) or press and hold on a touch screen, and a small bubble explains the control.
 * Text comes from the element's `title`, `data-hint`, or the `aria-label` of a button / link. The native tooltip is replaced by this one.
 */
export default function GlobalHints() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);

  useEffect(() => {
    let timer: number | undefined, hideTimer: number | undefined, shownByTouch = 0;
    const hide = () => { window.clearTimeout(timer); window.clearTimeout(hideTimer); setTip(null); };
    const find = (target: EventTarget | null): HTMLElement | null => {
      let el = target as HTMLElement | null;
      while (el && el !== document.body && el.nodeType === 1) {
        if (el.hasAttribute('title') || el.hasAttribute('data-hint')) return el;
        if ((el.tagName === 'BUTTON' || el.tagName === 'A') && el.getAttribute('aria-label')) return el;
        el = el.parentElement;
      }
      return null;
    };
    const textOf = (el: HTMLElement) => {
      const t = el.getAttribute('title');
      if (t) { el.setAttribute('data-hint', t); if (!el.getAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', t); el.removeAttribute('title'); }   // no double tooltip
      return el.getAttribute('data-hint') || el.getAttribute('aria-label') || '';
    };
    const show = (el: HTMLElement) => {
      const text = textOf(el); if (!text) return;
      const r = el.getBoundingClientRect(), below = r.top < 56;
      setTip({ text, x: Math.min(window.innerWidth - 12, Math.max(12, r.left + r.width / 2)), y: below ? r.bottom + 8 : r.top - 8, below });
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const el = find(e.target); window.clearTimeout(timer);
      if (!el) { setTip(null); return; }
      timer = window.setTimeout(() => show(el), 350);
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') { hide(); return; }
      const el = find(e.target); window.clearTimeout(timer); window.clearTimeout(hideTimer);
      if (!el) { setTip(null); return; }
      timer = window.setTimeout(() => { shownByTouch = Date.now(); show(el); hideTimer = window.setTimeout(() => setTip(null), 2600); }, 550);
    };
    const cancel = () => { window.clearTimeout(timer); };
    const move = (e: PointerEvent) => { if (e.pointerType !== 'mouse') window.clearTimeout(timer); };      // a finger that moves is scrolling, not pressing and holding
    const click = (e: MouseEvent) => { if (Date.now() - shownByTouch < 900) { e.preventDefault(); e.stopPropagation(); shownByTouch = 0; } };      // a long press only shows the hint
    const ctx = (e: Event) => { if (Date.now() - shownByTouch < 900) e.preventDefault(); };
    document.addEventListener('pointerover', over, true);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', cancel, true);
    document.addEventListener('pointercancel', cancel, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('click', click, true);
    document.addEventListener('contextmenu', ctx, true);
    window.addEventListener('scroll', hide, true);
    return () => {
      hide();
      document.removeEventListener('pointerover', over, true); document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', cancel, true); document.removeEventListener('pointercancel', cancel, true); document.removeEventListener('pointermove', move, true);
      document.removeEventListener('click', click, true); document.removeEventListener('contextmenu', ctx, true); window.removeEventListener('scroll', hide, true);
    };
  }, []);

  if (!tip) return null;
  return (
    <div role="tooltip" style={{ position: 'fixed', left: tip.x, top: tip.y, transform: tip.below ? 'translateX(-50%)' : 'translate(-50%, -100%)', zIndex: 9999, pointerEvents: 'none', maxWidth: 260 }}
      className="rounded-lg bg-gray-900 text-white text-xs font-medium px-3 py-2 shadow-xl text-center leading-snug">
      {tip.text}
    </div>
  );
}
