import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Delete, Settings2 } from 'lucide-react';
import ScaleSetup from './ScaleSetup';
import { loadScale, onReading, scaleSupported, startScale, stopScale, type Reading } from '@/utils/scale';

/** The weight of an item sold by weight (its price is for 1 kg): a numpad in kilograms, the total updates as you type. */
export default function WeightModal({ name, pricePerKg, initial, onClose, onOk }: {
  name: string; pricePerKg: number; initial?: number; onClose: () => void; onOk: (kg: number) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [digits, setDigits] = useState(initial ? String(initial) : '');
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState(loadScale), [setup, setSetup] = useState(false);
  const [live, setLive] = useState<Reading | null>(null), [scaleErr, setScaleErr] = useState('');
  const touched = useRef(false);        // the person typed a weight: the scale no longer overwrites it
  const native = scaleSupported();

  // the built-in scale (if this terminal has one and it is switched on): the weight on the plate fills the field once it is stable
  useEffect(() => {
    if (!native || !cfg.on || setup) return;
    let off = () => {}, started = false, dead = false;
    setScaleErr('');
    startScale(cfg).then(() => {
      if (dead) { stopScale(); return; }
      started = true;
      off = onReading((r) => {
        setLive(r);
        if (r.stable && r.kg > 0 && !touched.current) setDigits(String(r.kg));
      });
    }).catch((e) => setScaleErr(String(e?.message || e)));
    return () => { dead = true; off(); if (started) stopScale(); };
  }, [native, cfg, setup]);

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
  const ok = kg > 0 && !busy;
  const submit = async () => { if (!ok) return; setBusy(true); try { await onOk(kg); onClose(); } finally { setBusy(false); } };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (setup || (e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (/^[0-9]$/.test(e.key)) press(e.key); else if (e.key === '.' || e.key === ',') press('.'); else if (e.key === 'Backspace') press('\u232B');
      else if (e.key === 'Enter') submit(); else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  });
  const key = 'min-h-[56px] rounded-xl bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-xl font-semibold active:bg-gray-200 dark:active:bg-gray-600';
  return (
    <>
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('weight.title')}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 truncate">{name}</h2>
        <p className="text-sm text-gray-500">{t('weight.perKg', { price: pricePerKg.toFixed(2) })}</p>
        {native && (
          <div className="flex items-center gap-2 text-sm mt-2" dir="ltr">
            {cfg.on
              ? <span className={`flex-1 font-semibold ${scaleErr ? 'text-red-600' : live?.stable ? 'text-green-600' : 'text-gray-500'}`}>
                  ⚖️ {scaleErr ? scaleErr : live ? `${live.kg.toFixed(3)} ${t('weight.kg')} ${live.stable ? '●' : '…'}` : t('weight.waitingScale')}
                </span>
              : <span className="flex-1 text-gray-400">{t('weight.manual')}</span>}
            {cfg.on && live && live.kg > 0 && <button type="button" onClick={() => { touched.current = false; setDigits(String(live.kg)); }} className="px-2 min-h-[36px] rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200">{t('weight.take')}</button>}
            <button type="button" aria-label={t('scale.title')} onClick={() => setSetup(true)} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"><Settings2 className="w-5 h-5" /></button>
          </div>
        )}
        <div className="my-3 rounded-2xl bg-gray-50 dark:bg-gray-900 p-3 text-center" dir="ltr">
          <div className="text-4xl font-bold text-gray-900 dark:text-gray-100">{digits || '0'} <span className="text-lg font-semibold text-gray-500">{t('weight.kg')}</span></div>
          <div className="text-xl font-bold text-brand-600 dark:text-brand-400 mt-1">₪{total.toFixed(2)}</div>
        </div>
        <div className="grid grid-cols-3 gap-2" dir="ltr">
          {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '\u232B'].map((k) => (
            <button key={k} type="button" onClick={() => press(k)} className={key} aria-label={k === '\u232B' ? 'backspace' : k}>{k === '\u232B' ? <Delete className="w-6 h-6 mx-auto" /> : k}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3">
          <button type="button" onClick={onClose} className="min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">{t('common.cancel')}</button>
          <button type="button" disabled={!ok} onClick={submit} className="min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('weight.add')}</button>
        </div>
      </div>
    </div>
    {setup && <ScaleSetup onClose={() => { setSetup(false); setCfg(loadScale()); }} />}
    </>
  );
}
