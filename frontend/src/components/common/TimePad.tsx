import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';

const pad = (n: number) => String(n).padStart(2, '0');

/** A time of day for fingers: big hour and minute buttons in a dialog (no keyboard needed). value / onOk use "HH:MM"; `allowEnd` also offers 24:00 (end of the day). */
export default function TimePad({ value, title, allowEnd, onOk, onCancel }: { value: string; title?: string; allowEnd?: boolean; onOk: (v: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const m = /^(\d{1,2}):(\d{2})$/.exec(value || '');
  const [h, setH] = useState(m ? Math.min(24, Number(m[1])) : 0), [mi, setMi] = useState(m && Number(m[1]) < 24 ? Number(m[2]) : 0);
  const end = h === 24;
  const cell = (on: boolean) => `min-h-[52px] rounded-xl text-lg font-bold touch-manipulation select-none tabular-nums ${on ? 'bg-brand-500 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-gray-100 active:bg-gray-200 dark:active:bg-gray-600'}`;
  const step = (d: number) => { if (end) return; const tot = (h * 60 + mi + d + 1440) % 1440; setH(Math.floor(tot / 60)); setMi(tot % 60); };
  return createPortal(
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-end md:items-center justify-center p-3" onClick={onCancel}>
      <div className="bg-white dark:bg-gray-800 w-full max-w-md rounded-3xl p-4 space-y-3 max-h-[95dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title || t('picker.time')}>
        {title && <div className="text-sm font-semibold text-gray-500 dark:text-gray-400">{title}</div>}
        <div className="flex items-center justify-center gap-3" dir="ltr">
          <button type="button" aria-label="−1" onClick={() => step(-1)} className="w-14 h-14 rounded-2xl bg-gray-100 dark:bg-gray-700 grid place-items-center text-gray-800 dark:text-gray-100"><Minus className="w-6 h-6" /></button>
          <div className="text-5xl font-extrabold tabular-nums text-gray-900 dark:text-gray-100 w-40 text-center" aria-live="polite">{pad(h)}:{pad(end ? 0 : mi)}</div>
          <button type="button" aria-label="+1" onClick={() => step(1)} className="w-14 h-14 rounded-2xl bg-gray-100 dark:bg-gray-700 grid place-items-center text-gray-800 dark:text-gray-100"><Plus className="w-6 h-6" /></button>
        </div>
        <div className="grid grid-cols-6 gap-1.5" dir="ltr">
          {Array.from({ length: 24 }, (_, i) => <button key={i} type="button" className={cell(h === i)} onClick={() => setH(i)}>{pad(i)}</button>)}
        </div>
        {allowEnd && <button type="button" className={`${cell(end)} w-full`} onClick={() => setH(24)}>24:00</button>}
        <div className="grid grid-cols-6 gap-1.5" dir="ltr">
          {Array.from({ length: 12 }, (_, i) => i * 5).map((x) => <button key={x} type="button" className={cell(!end && mi === x)} onClick={() => { if (end) setH(23); setMi(x); }}>:{pad(x)}</button>)}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onCancel} className="min-h-[56px] rounded-2xl bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-semibold text-lg">{t('common.cancel')}</button>
          <button type="button" onClick={() => onOk(`${pad(h)}:${pad(end ? 0 : mi)}`)} className="min-h-[56px] rounded-2xl bg-brand-500 text-white font-bold text-lg">{t('keypad.ok')}</button>
        </div>
      </div>
    </div>, document.body);
}
