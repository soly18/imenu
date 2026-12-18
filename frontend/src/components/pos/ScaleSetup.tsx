import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ScaleFields from './ScaleFields';
import { saveLocalScale, startScale, stopScale, onRaw, scaleState, subscribeScale, type ScaleConfig } from '@/utils/scale';


/** Settings of the built-in scale of this terminal + a live view of what the port sends (for setting it up or finding the protocol). */
export default function ScaleSetup({ initial, onClose, onSave }: { initial: ScaleConfig; onClose: () => void; onSave?: (c: ScaleConfig) => void }) {
  const { t } = useTranslation();
  const [s, setS] = useState<ScaleConfig>({ ...initial, on: true });
  const [log, setLog] = useState('');
  const [msg, setMsg] = useState('');
  const [kg, setKg] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const logRef = useRef<HTMLPreElement>(null), runRef = useRef(false), offRef = useRef<() => void>(() => {});

  useEffect(() => () => { offRef.current(); if (runRef.current) { runRef.current = false; stopScale(); } }, []);
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [log]);

  const test = async () => {
    setMsg(''); setLog(''); setKg(null);
    if (runRef.current) await stop();
    try {
      const r = await startScale(s); runRef.current = true; setRunning(true);
      setMsg(r.stty ? `stty: ${r.stty}` : t('scale.opened'));
      const off1 = onRaw((hex, text) => setLog((l) => (l + `${text.replace(/[\r\n]/g, '↵')}   [${hex}]\n`).slice(-4000)));
      const off2 = subscribeScale(() => { const st = scaleState(); setKg(st.gross); if (st.status === 'error') setMsg(st.error); });
      offRef.current = () => { off1(); off2(); };
    } catch (e: any) { setMsg(`${e?.code || ''} ${e?.message || e}`.trim()); }
  };
  const stop = async () => { offRef.current(); offRef.current = () => {}; if (runRef.current) { runRef.current = false; await stopScale(); } setRunning(false); };
  const save = async () => { await stop(); if (onSave) { saveLocalScale(s); onSave(s); } onClose(); };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-[60] p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-lg p-5 max-h-[92dvh] overflow-y-auto space-y-3" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">⚖️ {t('scale.title')}</h2>
        <ScaleFields cfg={s} patch={(p) => setS((x) => ({ ...x, ...p }))} />
        <div className="flex gap-2">
          <button onClick={running ? stop : test} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold">{running ? t('scale.stop') : t('scale.test')}</button>
          {kg !== null && <div className="flex-1 text-center text-2xl font-bold text-gray-900 dark:text-gray-100 self-center" dir="ltr">{kg.toFixed(3)} kg</div>}
        </div>
        {msg && <p className="text-xs text-amber-700 dark:text-amber-300 break-words" dir="ltr">{msg}</p>}
        <pre ref={logRef} dir="ltr" className="h-40 overflow-auto text-xs bg-gray-50 dark:bg-gray-900 text-gray-700 dark:text-gray-200 rounded-xl p-2 whitespace-pre-wrap break-all">{log || t('scale.rawHint')}</pre>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={async () => { await stop(); onClose(); }} className="min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">{t('common.cancel')}</button>
          {onSave
            ? <button onClick={save} className="min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold">{t('scale.saveHere')}</button>
            : <button onClick={async () => { await stop(); onClose(); }} className="min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold">{t('scale.close')}</button>}
        </div>
      </div>
    </div>
  );
}
