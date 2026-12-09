import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronLeft, ChevronRight, Minus, Plus, X } from 'lucide-react';

const pad = (n: number) => String(n).padStart(2, '0');
const toStr = (d: Date, withTime: boolean) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}${withTime ? `T${pad(d.getHours())}:${pad(d.getMinutes())}` : ''}`;
const parse = (s: string) => { const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/); return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null; };

/**
 * Date (and optionally time) picker made for fingers: a big month grid and big hour / minute steppers in a dialog.
 * value / onChange use the same strings as <input type="datetime-local"> ("2026-12-10T14:30") or type="date" ("2026-12-10").
 */
export default function TouchDateTime({ value, onChange, withTime = true, className, label }: { value: string; onChange: (v: string) => void; withTime?: boolean; className?: string; label?: string }) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const [open, setOpen] = useState(false);
  const cur = parse(value);
  const [draft, setDraft] = useState<Date>(cur || new Date());
  const [month, setMonth] = useState<Date>(new Date((cur || new Date()).getFullYear(), (cur || new Date()).getMonth(), 1));
  const show = cur ? cur.toLocaleString(lng, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }) : '';
  const openIt = () => { const d = parse(value) || (() => { const n = new Date(); if (withTime) { n.setHours(0, 0, 0, 0); } return n; })(); setDraft(d); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setOpen(true); };

  const firstDow = lng.startsWith('he') || lng.startsWith('ar') ? 0 : 1;     // week starts Sunday (he/ar) or Monday
  const lead = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() - firstDow + 7) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + ((i + firstDow) % 7)).toLocaleDateString(lng, { weekday: 'short' }));
  const rtl = lng.startsWith('he') || lng.startsWith('ar');
  const pick = (day: number) => setDraft((d) => new Date(month.getFullYear(), month.getMonth(), day, d.getHours(), d.getMinutes()));
  const addH = (n: number) => setDraft((d) => { const x = new Date(d); x.setHours((x.getHours() + n + 24) % 24); return x; });
  const addM = (n: number) => setDraft((d) => { const x = new Date(d); x.setMinutes((x.getMinutes() + n + 60) % 60); return x; });
  const today = new Date();
  const btn = 'min-h-[56px] rounded-2xl font-semibold touch-manipulation select-none';
  const step = 'w-14 h-14 rounded-2xl bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 flex items-center justify-center active:bg-gray-200 touch-manipulation';

  return (
    <>
      <div className="flex gap-1">
        <button type="button" aria-label={label} onClick={openIt} className={`${className || ''} flex items-center gap-2 text-start ${show ? '' : 'text-gray-400'}`}>
          <CalendarDays className="w-5 h-5 shrink-0 text-gray-500" /><span className="truncate">{show || t('picker.pick')}</span>
        </button>
        {value && <button type="button" onClick={() => onChange('')} aria-label={t('picker.clear')} className="w-12 min-h-[48px] rounded-xl text-gray-500 hover:text-red-600 flex items-center justify-center"><X className="w-5 h-5" /></button>}
      </div>
      {open && createPortal(
        <div className="fixed inset-0 z-[90] bg-black/50 flex items-end md:items-center justify-center p-3" onClick={() => setOpen(false)}>
          <div className="bg-white dark:bg-gray-800 w-full max-w-md rounded-3xl p-4 space-y-3 max-h-[96vh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={label || t('picker.pick')}>
            <div className="flex items-center justify-between gap-2">
              <button type="button" className={`${step}`} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label={t('picker.prev')}>{rtl ? <ChevronRight className="w-6 h-6" /> : <ChevronLeft className="w-6 h-6" />}</button>
              <div className="font-bold text-lg text-gray-900 dark:text-gray-100">{month.toLocaleDateString(lng, { month: 'long', year: 'numeric' })}</div>
              <button type="button" className={`${step}`} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label={t('picker.next')}>{rtl ? <ChevronLeft className="w-6 h-6" /> : <ChevronRight className="w-6 h-6" />}</button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-gray-500 dark:text-gray-400">{weekdays.map((w, i) => <div key={i}>{w}</div>)}</div>
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
              {Array.from({ length: days }, (_, i) => {
                const day = i + 1, sel = draft.getFullYear() === month.getFullYear() && draft.getMonth() === month.getMonth() && draft.getDate() === day;
                const isToday = today.getFullYear() === month.getFullYear() && today.getMonth() === month.getMonth() && today.getDate() === day;
                return <button key={day} type="button" onClick={() => pick(day)}
                  className={`${btn} text-lg ${sel ? 'bg-brand-500 text-white' : isToday ? 'bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300 ring-1 ring-brand-400' : 'bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100'}`}>{day}</button>;
              })}
            </div>
            {withTime && (
              <div className="flex items-center justify-center gap-4 pt-1" dir="ltr">
                <div className="flex flex-col items-center gap-1">
                  <button type="button" className={step} onClick={() => addH(1)} aria-label="+"><Plus className="w-6 h-6" /></button>
                  <div className="text-4xl font-bold tabular-nums text-gray-900 dark:text-gray-100 w-16 text-center">{pad(draft.getHours())}</div>
                  <button type="button" className={step} onClick={() => addH(-1)} aria-label="−"><Minus className="w-6 h-6" /></button>
                </div>
                <div className="text-4xl font-bold text-gray-400">:</div>
                <div className="flex flex-col items-center gap-1">
                  <button type="button" className={step} onClick={() => addM(5)} aria-label="+"><Plus className="w-6 h-6" /></button>
                  <div className="text-4xl font-bold tabular-nums text-gray-900 dark:text-gray-100 w-16 text-center">{pad(draft.getMinutes())}</div>
                  <button type="button" className={step} onClick={() => addM(-5)} aria-label="−"><Minus className="w-6 h-6" /></button>
                </div>
                <div className="flex flex-col gap-2 ms-2">
                  <button type="button" className={`${btn} px-3 bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-sm`} onClick={() => setDraft((d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; })}>00:00</button>
                  <button type="button" className={`${btn} px-3 bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-sm`} onClick={() => setDraft((d) => { const x = new Date(d); x.setHours(23, 59, 0, 0); return x; })}>23:59</button>
                  <button type="button" className={`${btn} px-3 bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-sm`} onClick={() => { const n = new Date(); setDraft(n); setMonth(new Date(n.getFullYear(), n.getMonth(), 1)); }}>{t('picker.now')}</button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button type="button" onClick={() => setOpen(false)} className="min-h-[60px] rounded-2xl bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-semibold text-lg">{t('common.cancel')}</button>
              <button type="button" onClick={() => { onChange(toStr(draft, withTime)); setOpen(false); }} className="min-h-[60px] rounded-2xl bg-brand-500 text-white font-bold text-lg">{t('keypad.ok')}</button>
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}
