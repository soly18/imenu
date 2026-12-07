import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Delete } from 'lucide-react';

/**
 * A general ("open") item: an amount that is not a menu dish — with a numpad, a minus sign (a deduction), a remark, and with / without VAT.
 */
export default function GeneralItemModal({ onClose, onAdd }: { onClose: () => void; onAdd: (d: { amount: number; note: string; vat: boolean }) => Promise<void> | void }) {
  const { t } = useTranslation();
  const [digits, setDigits] = useState('');         // "12.5"
  const [negative, setNegative] = useState(false);
  const [note, setNote] = useState('');
  const [vat, setVat] = useState(true);
  const [busy, setBusy] = useState(false);

  const press = (k: string) => setDigits((d) => {
    if (k === '⌫') return d.slice(0, -1);
    if (k === 'C') return '';
    if (k === '.') return d.includes('.') ? d : (d || '0') + '.';
    const next = (d === '0' ? '' : d) + k;
    if (next.replace('.', '').length > 7) return d;
    if (next.includes('.') && next.split('.')[1].length > 2) return d;
    return next;
  });
  const amount = (negative ? -1 : 1) * (parseFloat(digits) || 0);
  const ok = amount !== 0 && !busy;
  const submit = async () => { if (!ok) return; setBusy(true); try { await onAdd({ amount, note: note.trim(), vat }); onClose(); } finally { setBusy(false); } };

  // a real keyboard works too (digits, dot, Backspace, "-" to flip the sign, Enter)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') { if (e.key === 'Escape') onClose(); return; }
      if (/^[0-9]$/.test(e.key)) press(e.key); else if (e.key === '.' || e.key === ',') press('.'); else if (e.key === 'Backspace') press('⌫');
      else if (e.key === '-') setNegative((n) => !n); else if (e.key === 'Enter') submit(); else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  });

  const key = 'min-h-[56px] rounded-xl bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-xl font-semibold active:bg-gray-200 dark:active:bg-gray-600';
  const shown = digits || '0';
  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end md:items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 w-full max-w-sm rounded-3xl p-4 space-y-3 max-h-[95vh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('general.title')}>
        <h3 className="font-bold text-gray-900 dark:text-gray-100">{t('general.title')}</h3>
        <div className={`rounded-2xl px-4 py-3 text-end text-4xl font-bold tabular-nums ${negative ? 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300' : 'bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100'}`} dir="ltr" aria-live="polite">
          {negative ? '−' : ''}₪{shown}
        </div>
        <div className="grid grid-cols-4 gap-2" dir="ltr">
          {['7', '8', '9'].map((k) => <button key={k} type="button" className={key} onClick={() => press(k)}>{k}</button>)}
          <button type="button" className={key} onClick={() => press('⌫')} aria-label={t('general.backspace')} title={t('general.backspace')}><Delete className="w-6 h-6 mx-auto" strokeWidth={2} /></button>
          {['4', '5', '6'].map((k) => <button key={k} type="button" className={key} onClick={() => press(k)}>{k}</button>)}
          <button type="button" aria-pressed={negative} onClick={() => setNegative((n) => !n)} title={t('general.minusHint')}
            className={`min-h-[56px] rounded-xl text-2xl font-bold border-2 ${negative ? 'bg-red-600 border-red-600 text-white' : 'border-red-300 dark:border-red-700 text-red-600 dark:text-red-300'}`}>−</button>
          {['1', '2', '3'].map((k) => <button key={k} type="button" className={key} onClick={() => press(k)}>{k}</button>)}
          <button type="button" className={key} onClick={() => press('C')} title={t('general.clear')}>C</button>
          <button type="button" className={key} onClick={() => press('0')}>0</button>
          <button type="button" className={key} onClick={() => { press('0'); press('0'); }}>00</button>
          <button type="button" className={key} onClick={() => press('.')}>.</button>
          <span />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('general.note')}</label>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} dir="auto" placeholder={t('general.notePlaceholder')}
            className="w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3" />
        </div>
        <div className="flex gap-2" role="group" aria-label="VAT">
          {[[true, t('general.withVat')], [false, t('general.noVat')]].map(([v, n]) => (
            <button key={String(v)} type="button" aria-pressed={vat === v} onClick={() => setVat(v as boolean)} title={v ? t('general.withVatHint') : t('general.noVatHint')}
              className={`flex-1 min-h-[44px] rounded-xl border text-sm font-semibold ${vat === v ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{n as string}</button>
          ))}
        </div>
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="flex-1 min-h-[52px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('common.cancel')}</button>
          <button type="button" onClick={submit} disabled={!ok} className="flex-1 min-h-[52px] rounded-xl bg-brand-500 text-white font-bold disabled:opacity-40">{t('general.add')}</button>
        </div>
      </div>
    </div>
  );
}
