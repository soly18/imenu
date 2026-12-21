import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Delete } from 'lucide-react';
import { ScaleStatusBar } from './ScaleBar';
import { useDeviceScale } from '@/hooks/useScale';
import { netOf, scaleState, subscribeScale } from '@/utils/scale';
import { tareDeduction } from '@/utils/tare';
import type { Tare, TareMode } from '@/api';

/** The smallest weight (kg) the scale terminal puts into the order by itself; below it the plate counts as empty. */
const AUTO_MIN_KG = 0.005;

// After an automatic add the goods are still on the plate: the next automatic add waits until the plate has been emptied.
let waitEmpty = false;
function markAdded() {
  waitEmpty = true;
  const off = subscribeScale(() => {
    const s = scaleState(), n = netOf(s);
    if (s.status !== 'ok' || n == null || n < AUTO_MIN_KG) { waitEmpty = false; off(); }
  });
}

/**
 * The weight of an item sold by weight (its price is for 1 kg): a numpad in kilograms, the total updates as you type.
 * With a scale terminal the weight comes from the scale and the item goes into the order by itself as soon as the weight is stable.
 * When packages (tares) are defined, the package is chosen first; its value is taken off the order as a minus line.
 */
export default function WeightModal({ name, pricePerKg, per100 = false, initial, tares = [], tareMode = 'weight', onClose, onOk }: {
  name: string; pricePerKg: number; per100?: boolean; initial?: number; tares?: Tare[]; tareMode?: TareMode;
  onClose: () => void; onOk: (kg: number, tareId: number | null) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [digits, setDigits] = useState(initial ? String(initial) : '');
  const [busy, setBusy] = useState(false);
  const cfg = useDeviceScale();
  const sc = useSyncExternalStore(subscribeScale, scaleState);
  const [manual, setManual] = useState(false);     // scale terminal: the numpad is folded away until the person wants to type the weight
  const touched = useRef(false);        // the person typed a weight: the scale no longer overwrites it and nothing is added by itself
  const done = useRef(false);           // already added (by the scale or by OK)
  const editing = initial != null;      // changing the weight of a line that is already in the order: no package, no automatic add
  const askTare = !editing && tares.length > 0;
  const [tareSel, setTareSel] = useState<number | null>(null);          // null = not chosen yet, 0 = no package
  const tare = tares.find((x) => x.id === tareSel) ?? null;
  const tareReady = !askTare || tareSel !== null;
  // the built-in scale (a scale terminal): the net weight on the plate fills the field once it is stable
  const net = netOf(sc);
  useEffect(() => {
    if (cfg && sc.status === 'ok' && sc.stable && net != null && net > 0 && !touched.current) setDigits(String(net));
  }, [cfg, sc.status, sc.stable, net]);

  const press = (k: string) => { touched.current = true; pressKey(k); };
  const pressKey = (k: string) => setDigits((d) => {
    if (k === '\u232B') return d.slice(0, -1);
    if (k === 'C') return '';
    if (k === '.') return d.includes('.') ? d : (d || '0') + '.';
    const next = (d === '0' ? '' : d) + k;
    if (next.replace('.', '').length > 6) return d;
    if (next.includes('.') && next.split('.')[1].length > 3) return d;      // grams
    return next;
  });
  const kg = Math.round((parseFloat(digits) || 0) * 1000) / 1000;
  const total = Math.round(kg * pricePerKg * 100) / 100;
  const minus = tareDeduction(tareMode, tare, pricePerKg);
  const ok = kg > 0 && !busy && tareReady;
  const add = async (w: number, auto = false) => {
    if (done.current) return;
    done.current = true; setBusy(true);
    try { await onOk(w, tare ? tare.id : null); if (auto) markAdded(); onClose(); } catch { done.current = false; } finally { setBusy(false); }
  };
  const submit = () => { if (ok) void add(kg); };

  // Scale terminal: a stable weight above zero goes into the order by itself (once the package is chosen, when there are packages)
  useEffect(() => {
    if (!cfg || editing || done.current || busy || touched.current || !tareReady || waitEmpty) return;
    if (sc.status === 'ok' && sc.stable && net != null && net >= AUTO_MIN_KG) {
      void add(Math.round(net * 1000) / 1000, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, editing, busy, tareReady, sc.status, sc.stable, net]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (/^[0-9]$/.test(e.key)) press(e.key); else if (e.key === '.' || e.key === ',') press('.'); else if (e.key === 'Backspace') press('\u232B');
      else if (e.key === 'Enter') submit(); else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  });
  const key = 'min-h-[34px] rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-sm font-semibold active:bg-gray-200 dark:active:bg-gray-600';
  const showPad = !cfg || manual;
  const chip = (on: boolean) => `min-h-[36px] px-2.5 py-0.5 rounded-xl border-2 text-sm font-semibold text-start ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-200' : 'border-gray-200 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-[15.5rem] p-2.5 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('weight.title')}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100 truncate">{name}</h2>
          <p className="text-xs text-gray-500 flex-shrink-0">{per100 ? t('weight.per100', { price: (pricePerKg / 10).toFixed(2) }) : t('weight.perKg', { price: pricePerKg.toFixed(2) })}</p>
        </div>
        {cfg && (
          <div className="mt-2">
            <ScaleStatusBar cfg={cfg} compact />
            {sc.status === 'ok' && net != null && net > 0 && <button type="button" onClick={() => { touched.current = false; setDigits(String(net)); }} className="mt-1 text-xs text-brand-600 dark:text-brand-300 underline">{t('weight.take')}</button>}
            {!editing && <p className="mt-1 text-[11px] leading-tight text-gray-500 dark:text-gray-400">{askTare && tareSel === null ? t('weight.autoNeedTare') : t('weight.autoHint')}</p>}
          </div>
        )}
        {askTare && (
          <div className="mt-2">
            <div className={`text-xs font-semibold mb-1 ${tareSel === null ? 'text-amber-700 dark:text-amber-300' : 'text-gray-500 dark:text-gray-400'}`}>{t('weight.tareAsk')}</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" aria-pressed={tareSel === 0} onClick={() => setTareSel(0)} className={chip(tareSel === 0)}>{t('weight.noTare')}</button>
              {tares.map((x) => (
                <button key={x.id} type="button" aria-pressed={tareSel === x.id} onClick={() => setTareSel(x.id)} className={chip(tareSel === x.id)}>
                  <span className="block truncate">{x.name}</span>
                  <span className="block text-xs font-normal opacity-80" dir="ltr">{tareMode === 'price' ? `−₪${x.price.toFixed(2)}` : `${(x.tareKg * 1000).toFixed(0)} g · −₪${tareDeduction('weight', x, pricePerKg).toFixed(2)}`}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="my-1 rounded-xl bg-gray-50 dark:bg-gray-900 px-2 py-0.5 text-center" dir="ltr">
          <div className="text-lg font-bold leading-tight text-gray-900 dark:text-gray-100">{digits || '0'} <span className="text-xs font-semibold text-gray-500">{t('weight.kg')}</span></div>
          <div className="text-sm font-bold leading-tight text-brand-600 dark:text-brand-400">₪{total.toFixed(2)}</div>
          {minus > 0 && kg > 0 && (
            <div className="text-xs font-semibold text-red-600 dark:text-red-400">{t('weight.tareLine', { name: tare?.name })}: −₪{minus.toFixed(2)} <span className="text-gray-700 dark:text-gray-200">= ₪{Math.max(0, Math.round((total - minus) * 100) / 100).toFixed(2)}</span></div>
          )}
        </div>
        {cfg && <button type="button" onClick={() => setManual((m) => !m)} className="w-full mb-1 text-xs font-semibold text-brand-600 dark:text-brand-300 underline">{manual ? t('weight.hidePad') : t('weight.typeByHand')}</button>}
        {showPad && <div className="grid grid-cols-3 gap-1" dir="ltr">
          {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '\u232B'].map((k) => (
            <button key={k} type="button" onClick={() => press(k)} className={key} aria-label={k === '\u232B' ? 'backspace' : k}>{k === '\u232B' ? <Delete className="w-6 h-6 mx-auto" /> : k}</button>
          ))}
        </div>}
        <div className="grid grid-cols-2 gap-2 mt-2">
          <button type="button" onClick={onClose} className="min-h-[36px] text-sm rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">{t('common.cancel')}</button>
          <button type="button" disabled={!ok} onClick={submit} className="min-h-[36px] text-sm rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('weight.add')}</button>
        </div>
      </div>
    </div>
  );
}
