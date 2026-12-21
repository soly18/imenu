import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Delete } from 'lucide-react';

/** A quick change of the menu price of an item (long-press on its box in the POS). Managers and admins only; lines already in orders keep their price. */
export default function PriceModal({ name, price, perKg, per100, onClose, onOk }: { name: string; price: number; perKg?: boolean; per100?: boolean; onClose: () => void; onOk: (price: number, scope: 'now' | 'always') => Promise<void> | void }) {
  const { t } = useTranslation();
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);
  const press = (k: string) => setDigits((d) => {
    if (k === '\u232B') return d.slice(0, -1);
    if (k === '.') return d.includes('.') ? d : (d || '0') + '.';
    const next = (d === '0' ? '' : d) + k;
    if (next.replace('.', '').length > 7) return d;
    if (next.includes('.') && next.split('.')[1].length > 2) return d;
    return next;
  });
  const value = digits === '' ? null : Math.round(parseFloat(digits) * 100) / 100;
  const okNow = value != null && Number.isFinite(value) && !busy;
  const okAlways = okNow && value !== price;
  const submit = async (scope: 'now' | 'always') => { if (value == null || !Number.isFinite(value) || busy) return; setBusy(true); try { await onOk(value, scope); onClose(); } catch { /* the caller shows the error */ } finally { setBusy(false); } };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) press(e.key); else if (e.key === '.' || e.key === ',') press('.'); else if (e.key === 'Backspace') press('\u232B');
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  });
  const key = 'min-h-[46px] rounded-xl bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-lg font-semibold active:bg-gray-200 dark:active:bg-gray-600';
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-xs p-4 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('price.title')}>
        <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 truncate">{name}</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('price.current')}: <bdi dir="ltr">₪{price.toFixed(2)}{perKg ? ` ${per100 ? t('weight.per100Short') : t('weight.perKgShort')}` : ''}</bdi></p>
        <div className="my-2 rounded-2xl bg-gray-50 dark:bg-gray-900 px-3 py-2 text-center" dir="ltr">
          <div className="text-xs text-gray-500">{t('price.new')}</div>
          <div className="text-3xl font-bold text-brand-600 dark:text-brand-400">₪{digits || '0'}</div>
        </div>
        <div className="grid grid-cols-3 gap-1.5" dir="ltr">
          {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '\u232B'].map((k) => (
            <button key={k} type="button" onClick={() => press(k)} className={key} aria-label={k === '\u232B' ? 'backspace' : k}>{k === '\u232B' ? <Delete className="w-6 h-6 mx-auto" /> : k}</button>
          ))}
        </div>
        <p className="mt-2 text-[11px] leading-tight text-gray-500 dark:text-gray-400">{t('price.note')}</p>
        <div className="grid gap-2 mt-2">
          <button type="button" disabled={!okNow} onClick={() => submit('now')} className="min-h-[44px] rounded-xl border-2 border-brand-500 text-brand-700 dark:text-brand-200 font-semibold disabled:opacity-40">{t('price.onlyNow')}</button>
          <button type="button" disabled={!okAlways} onClick={() => submit('always')} className="min-h-[44px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-40">{t('price.always')}</button>
          <button type="button" onClick={onClose} className="min-h-[40px] rounded-xl text-gray-600 dark:text-gray-300 font-semibold">{t('common.cancel')}</button>
        </div>
      </div>
    </div>
  );
}
