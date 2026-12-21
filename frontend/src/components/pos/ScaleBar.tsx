import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Settings2 } from 'lucide-react';
import ScaleSetup from './ScaleSetup';
import { useScale, useDeviceScale } from '@/hooks/useScale';
import { chooseWebPort, clearTare, netOf, saveLocalScale, tareScale, zeroScale, type ScaleConfig } from '@/utils/scale';

// Day mode (light app): a dark glass display with glowing digits.  Night mode (`dark:`): the panel turns light, so it still stands out against the dark screen.
type Tone = { ring: string; glow: string; led: string; digits: string; pill: string };
const TONE: Record<'ok' | 'moving' | 'wait' | 'bad', Tone> = {
  ok:     { ring: 'border-emerald-400/50 dark:border-emerald-600/60', glow: 'shadow-[0_0_28px_-6px_rgba(52,211,153,0.55)] dark:shadow-[0_0_28px_-8px_rgba(5,150,105,0.5)]', led: 'bg-emerald-400 shadow-[0_0_10px_2px_rgba(52,211,153,0.8)] dark:bg-emerald-500 dark:shadow-[0_0_10px_2px_rgba(16,185,129,0.6)]', digits: 'text-emerald-300 dark:text-emerald-700', pill: 'bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/40 dark:bg-emerald-100 dark:text-emerald-800 dark:ring-emerald-600/40' },
  moving: { ring: 'border-amber-400/50 dark:border-amber-500/70',     glow: 'shadow-[0_0_28px_-6px_rgba(251,191,36,0.45)] dark:shadow-[0_0_28px_-8px_rgba(217,119,6,0.45)]',  led: 'bg-amber-400 shadow-[0_0_10px_2px_rgba(251,191,36,0.7)] animate-pulse dark:bg-amber-500', digits: 'text-amber-200 dark:text-amber-700', pill: 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/40 dark:bg-amber-100 dark:text-amber-800 dark:ring-amber-600/40' },
  wait:   { ring: 'border-slate-500/40 dark:border-slate-400/70',     glow: '', led: 'bg-slate-400 animate-pulse', digits: 'text-slate-500 dark:text-slate-400', pill: 'bg-slate-400/15 text-slate-300 ring-1 ring-slate-400/30 dark:bg-slate-200 dark:text-slate-700 dark:ring-slate-400/50' },
  bad:    { ring: 'border-rose-400/50 dark:border-rose-500/70',       glow: 'shadow-[0_0_28px_-6px_rgba(251,113,133,0.45)] dark:shadow-[0_0_28px_-8px_rgba(225,29,72,0.4)]', led: 'bg-rose-500 shadow-[0_0_10px_2px_rgba(244,63,94,0.7)]', digits: 'text-rose-300/60 dark:text-rose-600/60', pill: 'bg-rose-400/15 text-rose-200 ring-1 ring-rose-400/40 dark:bg-rose-100 dark:text-rose-800 dark:ring-rose-500/40' },
};

/** The status of the built-in / external scale, always visible next to the weight: a digital display with connection LED, net weight, tare and stability, and the Tare / Zero keys. */
export function ScaleStatusBar({ cfg, compact = false, inline = false }: { cfg: ScaleConfig; compact?: boolean; inline?: boolean }) {
  const { t } = useTranslation();
  const [setup, setSetup] = useState(false);
  const s = useScale(setup ? null : cfg);          // the setup window opens the port itself to test it
  const net = netOf(s);
  const ok = s.status === 'ok';
  const tone = TONE[s.status === 'error' || s.status === 'nodata' ? 'bad' : ok ? (s.stable ? 'ok' : 'moving') : 'wait'];
  const label = s.status === 'error' ? (s.error || t('scale.status.error')) : t(`scale.status.${s.status}`);
  const key = 'px-3 min-h-[34px] rounded-lg text-xs whitespace-nowrap font-bold tracking-wide text-slate-200 bg-white/5 ring-1 ring-white/15 hover:bg-white/15 active:scale-95 transition disabled:opacity-30 disabled:hover:bg-white/5 dark:text-slate-700 dark:bg-slate-900/5 dark:ring-slate-400/60 dark:hover:bg-slate-900/10 dark:disabled:hover:bg-slate-900/5';
  return (
    <>
      <div dir="ltr" role="status" aria-label={t('scale.title')}
        className={`relative overflow-hidden rounded-2xl border ${tone.ring} ${tone.glow} bg-gradient-to-br from-slate-900 via-slate-900 to-slate-800 dark:from-slate-50 dark:via-white dark:to-slate-200 transition-all duration-300 ${inline ? 'px-3 h-[52px] flex items-center' : compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/30 dark:via-slate-400/50 to-transparent" />
        <div className={`flex items-center w-full ${inline ? 'gap-x-3 flex-nowrap' : 'gap-x-4 gap-y-2 flex-wrap'}`}>
          {/* connection LED + name */}
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-3 h-3 rounded-full flex-shrink-0 ${tone.led}`} title={label} />
            <span className={`text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500 truncate max-w-[9rem] ${inline && ok ? 'hidden' : ''}`} title={label}>{ok ? t('scale.title') : label}</span>
          </div>
          {/* the display */}
          <div className="flex items-baseline gap-2">
            <span className={`font-mono font-bold tabular-nums leading-none transition-colors duration-300 [text-shadow:0_0_18px_currentColor] dark:[text-shadow:none] ${inline ? 'text-3xl' : compact ? 'text-4xl' : 'text-6xl lg:text-7xl'} ${tone.digits}`}
              style={ok ? undefined : { textShadow: 'none' }}>
              {net == null ? '–.–––' : net.toFixed(3)}
            </span>
            <span className={`font-semibold text-slate-400 dark:text-slate-500 ${inline ? 'text-base' : compact ? 'text-lg' : 'text-2xl'}`}>kg</span>
          </div>
          {/* stability + tare */}
          <div className="flex items-center gap-2 flex-wrap">
            {ok && <span className={`text-xs font-bold px-3 py-1 rounded-full ${tone.pill}`}>{inline ? (s.stable ? '●' : '≈') : (s.stable ? '● ' + t('scale.stable') : '≈ ' + t('scale.unstable'))}</span>}
            {ok && (s.tare > 0 || s.hwTare > 0 || s.hwNet) && <span className="text-xs font-bold px-3 py-1 rounded-full bg-sky-400/15 text-sky-300 ring-1 ring-sky-400/40 dark:bg-sky-100 dark:text-sky-800 dark:ring-sky-500/40">{t('scale.tare')} {s.tare > 0 ? s.tare.toFixed(3) : s.hwTare > 0 ? s.hwTare.toFixed(3) : 'NET'}</span>}
          </div>
          <span className="flex-1" />
          {/* keys */}
          <div className="flex items-center gap-1.5">
            {s.needsPort && (
              <button type="button" className={`${key} !text-brand-300 !ring-brand-400/50 dark:!text-brand-700 dark:!ring-brand-500/60`} onClick={async () => { try { const usb = await chooseWebPort(); saveLocalScale({ ...cfg, on: true, usb }); window.dispatchEvent(new Event('imenu-scale')); } catch { /* cancelled */ } }}>{t('scale.connect')}</button>
            )}
            <button type="button" className={key} disabled={!ok} onClick={() => tareScale()}>{t('scale.tareKey')}</button>
            <button type="button" className={key} disabled={!ok} onClick={() => zeroScale()}>{t('scale.zeroKey')}</button>
            {s.tare > 0 && <button type="button" className={key} onClick={clearTare}>{t('scale.clearTare')}</button>}
            <button type="button" aria-label={t('scale.setup')} title={t('scale.setup')} onClick={() => setSetup(true)} className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 dark:text-slate-500 dark:hover:text-slate-900 dark:hover:bg-slate-900/10 transition"><Settings2 className="w-4 h-4" /></button>
          </div>
        </div>
      </div>
      {setup && <ScaleSetup initial={cfg} onClose={() => setSetup(false)} onSave={() => { window.dispatchEvent(new Event('imenu-scale')); }} />}
    </>
  );
}

/** Shows the bar on a terminal that is set up as a scale terminal (nothing otherwise). */
export default function ScaleBar({ compact = false, inline = false }: { compact?: boolean; inline?: boolean }) {
  const cfg = useDeviceScale();
  if (!cfg) return null;
  const bar = <ScaleStatusBar cfg={cfg} compact={compact} inline={inline} />;
  return inline ? <div className="flex-[1.4] min-w-0 flex"><div className="w-full">{bar}</div></div> : bar;
}
