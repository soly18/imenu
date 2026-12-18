import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveLocalScale, scaleApi, startScale, stopScale, onRaw, scaleState, subscribeScale, SCALE_MODELS, type ScaleConfig } from '@/utils/scale';

const field = 'w-full border rounded-xl px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 border-gray-300 dark:border-gray-600';
const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];

/** Settings of the built-in scale of this terminal + a live view of what the port sends (for setting it up or finding the protocol). */
export default function ScaleSetup({ initial, onClose, onSave }: { initial: ScaleConfig; onClose: () => void; onSave?: (c: ScaleConfig) => void }) {
  const { t } = useTranslation();
  const [s, setS] = useState<ScaleConfig>({ ...initial, on: true });
  const [ports, setPorts] = useState<{ path: string; read: boolean; write: boolean }[]>([]);
  const [log, setLog] = useState('');
  const [msg, setMsg] = useState('');
  const [kg, setKg] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const logRef = useRef<HTMLPreElement>(null), runRef = useRef(false), offRef = useRef<() => void>(() => {});
  const set = (k: keyof ScaleConfig, v: any) => setS((x) => ({ ...x, [k]: v }));

  useEffect(() => { scaleApi.list().then((r) => setPorts(r.ports)).catch(() => {}); }, []);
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
        <div><span className="block text-xs text-gray-500 mb-1">{t('scale.model')}</span>
          <select className={field} value={s.model} onChange={(e) => { const m = SCALE_MODELS.find((x) => x.id === e.target.value); setS((x) => ({ ...x, model: e.target.value, ...(m ? { port: m.port, baud: m.baud, format: m.format } : {}) })); }}>
            <option value="">—</option>{SCALE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><span className="block text-xs text-gray-500 mb-1">{t('scale.port')}</span>
            <input className={field} dir="ltr" list="scale-ports" value={s.port} onChange={(e) => set('port', e.target.value)} />
            <datalist id="scale-ports">{ports.map((p) => <option key={p.path} value={p.path}>{p.read ? 'r' : '-'}{p.write ? 'w' : '-'}</option>)}</datalist></div>
          <div><span className="block text-xs text-gray-500 mb-1">{t('scale.baud')}</span>
            <select className={field} value={s.baud} onChange={(e) => set('baud', Number(e.target.value))}>{BAUDS.map((b) => <option key={b} value={b}>{b}</option>)}</select></div>
          <div><span className="block text-xs text-gray-500 mb-1">{t('scale.format')}</span>
            <select className={field} value={s.format} onChange={(e) => set('format', e.target.value)}>
              <option value="8none">8-N-1</option><option value="7even">7-E-1</option><option value="7odd">7-O-1</option><option value="8even">8-E-1</option></select></div>
          <div className="col-span-2"><span className="block text-xs text-gray-500 mb-1">{t('scale.query')}</span>
            <input className={field} dir="ltr" placeholder="\r  /  W\r\n" value={s.query} onChange={(e) => set('query', e.target.value)} />
            <p className="text-xs text-gray-400 mt-1">{t('scale.queryHelp')}</p></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><span className="block text-xs text-gray-500 mb-1">{t('scale.tareCmd')}</span><input className={field} dir="ltr" value={s.tareCmd} onChange={(e) => set('tareCmd', e.target.value)} /></div>
          <div><span className="block text-xs text-gray-500 mb-1">{t('scale.zeroCmd')}</span><input className={field} dir="ltr" value={s.zeroCmd} onChange={(e) => set('zeroCmd', e.target.value)} /></div>
          <p className="col-span-2 text-xs text-gray-400 -mt-1">{t('scale.cmdHelp')}</p>
        </div>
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
