import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Settings2 } from 'lucide-react';
import ScaleSetup from './ScaleSetup';
import { useScale, useDeviceScale } from '@/hooks/useScale';
import { chooseWebPort, clearTare, netOf, saveLocalScale, tareScale, zeroScale, type ScaleConfig, type ScaleStatus } from '@/utils/scale';

const DOT: Record<ScaleStatus, string> = { off: 'bg-gray-400', connecting: 'bg-amber-400 animate-pulse', waiting: 'bg-amber-400 animate-pulse', ok: 'bg-green-500', nodata: 'bg-red-500', error: 'bg-red-500' };

/** The status of the built-in scale, always visible next to the weight: connection, weight (net), tare and stability, with Tare / Zero keys. */
export function ScaleStatusBar({ cfg, compact = false }: { cfg: ScaleConfig; compact?: boolean }) {
  const { t } = useTranslation();
  const [setup, setSetup] = useState(false);
  const s = useScale(setup ? null : cfg);          // the setup window opens the port itself to test it
  const net = netOf(s);
  const label = s.status === 'error' ? (s.error || t('scale.status.error')) : t(`scale.status.${s.status}`);
  const btn = 'px-2.5 min-h-[36px] rounded-lg border border-gray-300 dark:border-gray-600 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40';
  const ok = s.status === 'ok';
  return (
    <>
      <div className={`flex items-center gap-2 flex-wrap rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 ${compact ? 'px-2 py-1.5' : 'px-3 py-2'}`} dir="ltr" role="status" aria-label={t('scale.title')}>
        <span className={`w-3 h-3 rounded-full flex-shrink-0 ${DOT[s.status]}`} title={label} />
        <span className="text-sm font-semibold text-gray-600 dark:text-gray-300 max-w-[40%] truncate" title={label}>{ok ? t('scale.title') : label}</span>
        <span className={`font-bold tabular-nums ${compact ? 'text-xl' : 'text-2xl'} ${ok ? 'text-gray-900 dark:text-gray-100' : 'text-gray-300 dark:text-gray-600'}`}>{net == null ? '—' : net.toFixed(3)}<span className="text-sm font-semibold text-gray-500 ms-1">kg</span></span>
        {ok && (
          <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${s.stable ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' : 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'}`}>
            {s.stable ? '● ' + t('scale.stable') : '~ ' + t('scale.unstable')}
          </span>
        )}
        {ok && (s.tare > 0 || s.hwNet) && <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300">{t('scale.tare')} {s.tare > 0 ? s.tare.toFixed(3) : 'NET'}</span>}
        {s.needsPort && (
          <button type="button" className={btn} onClick={async () => { try { const usb = await chooseWebPort(); saveLocalScale({ ...cfg, on: true, usb }); window.dispatchEvent(new Event('imenu-scale')); } catch { /* cancelled */ } }}>{t('scale.connect')}</button>
        )}
        <span className="flex-1" />
        <button type="button" className={btn} disabled={!ok} onClick={() => tareScale()}>{t('scale.tareKey')}</button>
        <button type="button" className={btn} disabled={!ok} onClick={() => zeroScale()}>{t('scale.zeroKey')}</button>
        {s.tare > 0 && <button type="button" className={btn} onClick={clearTare}>{t('scale.clearTare')}</button>}
        <button type="button" aria-label={t('scale.setup')} title={t('scale.setup')} onClick={() => setSetup(true)} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"><Settings2 className="w-5 h-5" /></button>
      </div>
      {setup && <ScaleSetup initial={cfg} onClose={() => setSetup(false)} onSave={(c) => { window.dispatchEvent(new Event('imenu-scale')); void c; }} />}
    </>
  );
}

/** Shows the bar on a terminal that is set up as a scale terminal (nothing otherwise). */
export default function ScaleBar({ compact = false }: { compact?: boolean }) {
  const cfg = useDeviceScale();
  return cfg ? <ScaleStatusBar cfg={cfg} compact={compact} /> : null;
}
