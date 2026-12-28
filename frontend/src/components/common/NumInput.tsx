import { useEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Delete } from 'lucide-react';

/** The app's own keypad is on everywhere (touch screens, POS terminals, desktops — a physical keyboard still works inside it); it can be switched off from the header. */
export const keypadOn = () => { try { return localStorage.getItem('imenu.keypad') !== 'off'; } catch { return true; } };
export const setKeypad = (on: boolean) => { try { localStorage.setItem('imenu.keypad', on ? 'on' : 'off'); } catch { /* ignore */ } };

/** Data-entry flow: inside an element marked data-flow, finishing a field (OK on the keypad, Enter on a text field) moves to the next field. */
export function advance(from: HTMLElement | null) {
  const root = from?.closest('[data-flow]'); if (!root || !from) return;
  const all = Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([disabled]):not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea:not([disabled])'));
  const nx = all[all.indexOf(from as any) + 1]; if (nx) setTimeout(() => nx.focus(), 60);
}
/** "2/5": the place of this field in its data-entry form (only inside data-flow). */
export function stepOf(el: HTMLElement | null): string {
  const root = el?.closest('[data-flow]'); if (!root || !el) return '';
  const all = Array.from(root.querySelectorAll<HTMLElement>('input:not([disabled]):not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea:not([disabled])'));
  const i = all.indexOf(el); return i >= 0 && all.length > 1 ? ` · ${i + 1}/${all.length}` : '';
}
export const flowKey = (e: { key: string; preventDefault: () => void; currentTarget: HTMLElement }) => { if (e.key === 'Enter') { e.preventDefault(); advance(e.currentTarget); } };

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value'> & {
  value: string | number;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;   // same shape as a normal input, so call sites keep using e.target.value
  /** digits only (counts, numbers) — no decimal point */
  integer?: boolean;
  /** a code, not a quantity (light address, 0015): leading zeros are kept, '#' is allowed, the value stays text */
  code?: boolean;
  /** a phone number: digits and a leading '+', kept as text (0501234567, +972501234567) */
  phone?: boolean;
  label?: string;
};

/**
 * A number field. With a mouse/keyboard it is a plain input; on a touch screen tapping it opens a big on-screen keypad made for
 * this field (decimal point only when the field takes decimals) and the OS keyboard is not used at all.
 */
export default function NumInput({ value, onChange, integer, code, phone, label, inputMode, min, max, className, placeholder, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const touch = keypadOn();
  const int = integer || code || phone || inputMode === 'numeric';
  if (phone) code = true;
  const commit = (v: string) => {
    let out = v;
    if (!code && out !== '' && min !== undefined && Number(out) < Number(min)) out = String(min);
    if (!code && out !== '' && max !== undefined && Number(out) > Number(max)) out = String(max);
    onChange({ target: { value: out }, currentTarget: { value: out } } as unknown as ChangeEvent<HTMLInputElement>);
  };
  if (!touch) return <input {...rest} onKeyDown={(e) => { rest.onKeyDown?.(e); flowKey(e); }} className={className} placeholder={placeholder} inputMode={int ? 'numeric' : 'decimal'} value={value} onChange={code ? (e) => { const v = phone ? e.target.value.replace(/(?!^)\+|[^\d+]/g, '') : e.target.value.replace(/[^\d#]/g, ''); return onChange({ ...e, target: { value: v }, currentTarget: { value: v } } as unknown as ChangeEvent<HTMLInputElement>); } : onChange} />;
  return (
    <>
      <input {...rest} ref={ref} readOnly inputMode="none" className={`${className || ''} cursor-pointer`} placeholder={placeholder} value={value}
        onClick={() => setOpen(true)} onFocus={(e) => { rest.onFocus?.(e); setOpen(true); }} />
      {open && <NumPad initial={String(value ?? '')} integer={int} code={code} phone={phone} title={(label || rest['aria-label'] || placeholder || (ref.current?.previousElementSibling?.textContent || '').trim() || (ref.current?.closest('label')?.textContent || '').trim()) + stepOf(ref.current)} onCancel={() => setOpen(false)} onOk={(v) => { commit(v); setOpen(false); advance(ref.current); }} />}
    </>
  );
}

/** The keypad itself (also usable on its own). */
export function NumPad({ initial, integer, code, phone, title, onOk, onCancel }: { initial: string; integer?: boolean; code?: boolean; phone?: boolean; title?: string; onOk: (v: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState(initial);
  const fresh = useRef(true);                      // the first key replaces the old value (like a calculator)
  const press = (k: string) => {
    setV((d) => {
      const base = fresh.current && k !== '⌫' ? '' : d;
      fresh.current = false;
      if (k === '⌫') return d.slice(0, -1);
      if (k === 'C') return '';
      if (k === '.') return integer || base.includes('.') ? base : (base || '0') + '.';
      if (phone) return /^\d$/.test(k) || (k === '+' && base === '') ? (base.length < 16 ? base + k : base) : base;          // a phone number: digits, '+' only first
      if (code) return k === '#' || /^\d$/.test(k) ? (base.length < 20 ? base + k : base) : base;          // a code keeps every digit, zeros first
      const next = (base === '0' ? '' : base) + k;
      if (next.replace('.', '').length > 9) return base;
      if (next.includes('.') && next.split('.')[1].length > 2) return base;
      return next;
    });
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) press(e.key); else if (code && !phone && e.key === '#') press('#'); else if (phone && e.key === '+') press('+'); else if (e.key === '.' || e.key === ',') press('.'); else if (e.key === 'Backspace') press('⌫');
      else if (e.key === 'Enter') onOk(v); else if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  });
  const key = 'min-h-[64px] rounded-2xl bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-2xl font-semibold active:bg-gray-200 dark:active:bg-gray-600 touch-manipulation select-none';
  return createPortal(
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-end md:items-center justify-center p-3" onClick={onCancel}>
      <div className="bg-white dark:bg-gray-800 w-full max-w-sm rounded-3xl p-4 space-y-3 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title || t('keypad.title')}>
        {title && <div className="text-xl font-bold text-brand-700 dark:text-brand-300 text-center border-b border-gray-200 dark:border-gray-700 pb-2">{title}</div>}
        <div className="rounded-2xl px-4 py-3 text-end text-4xl font-bold tabular-nums bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 min-h-[64px]" dir="ltr" aria-live="polite">{v || '0'}</div>
        <div className="grid grid-cols-3 gap-2" dir="ltr">
          {['7', '8', '9', '4', '5', '6', '1', '2', '3'].map((k) => <button key={k} type="button" className={key} onClick={() => press(k)}>{k}</button>)}
          {phone ? <button type="button" className={key} onClick={() => press('+')}>+</button> : code ? <button type="button" className={key} onClick={() => press('#')}>#</button> : integer ? <button type="button" className={key} onClick={() => press('C')}>C</button> : <button type="button" className={key} onClick={() => press('.')}>.</button>}
          <button type="button" className={key} onClick={() => press('0')}>0</button>
          <button type="button" className={key} onClick={() => press('⌫')} aria-label={t('keypad.backspace')}><Delete className="w-7 h-7 mx-auto" /></button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button type="button" onClick={onCancel} className="min-h-[60px] rounded-2xl bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-semibold text-lg">{t('common.cancel')}</button>
          {!integer || code ? <button type="button" onClick={() => setV('')} className="min-h-[60px] rounded-2xl bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-semibold text-lg">C</button> : <span />}
          <button type="button" onClick={() => onOk(v)} className="min-h-[60px] rounded-2xl bg-brand-500 text-white font-bold text-lg">{t('keypad.ok')}</button>
        </div>
      </div>
    </div>, document.body);
}
