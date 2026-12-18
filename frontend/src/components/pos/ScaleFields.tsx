import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SCALE_MODELS, chooseWebPort, isNativeApp, modelDefaults, scaleApi, type ScaleConfig } from '@/utils/scale';

const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const FORMATS = ['8none', '7even', '7odd', '8even', '8odd', '7none'];
const fmtName = (f: string) => `${f[0]}-${f.slice(1)[0].toUpperCase()}`;           // 8none → 8-N
const field = 'w-full border rounded-xl px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 border-gray-300 dark:border-gray-600';
const lab = 'block text-xs text-gray-500 mb-1';

/** How a scale is connected: model, built-in serial port or an external COM / USB port, and the port settings. */
export default function ScaleFields({ cfg, patch }: { cfg: ScaleConfig; patch: (p: Partial<ScaleConfig>) => void }) {
  const { t } = useTranslation();
  const native = isNativeApp();
  const ext = cfg.connection === 'external';
  const [ports, setPorts] = useState<{ path: string; read: boolean; write: boolean }[]>([]);
  const [usb, setUsb] = useState<{ id: string; name: string; serialDriver: boolean }[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!native) return;
    scaleApi.list().then((r) => setPorts(r.ports)).catch(() => {});
    scaleApi.listUsb().then((r) => setUsb(r.devices)).catch(() => {});
  }, [native]);
  const pick = async () => { setErr(''); try { patch({ usb: await chooseWebPort() }); } catch (e: any) { if (e?.name !== 'NotFoundError') setErr(String(e?.message || e)); } };

  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="col-span-2"><label className={lab}>{t('scale.model')}</label>
        <select className={field} value={cfg.model} onChange={(e) => patch(modelDefaults(e.target.value))}>
          {!SCALE_MODELS.some((m) => m.id === cfg.model) && <option value={cfg.model}>—</option>}
          {SCALE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
      <div className="col-span-2"><label className={lab}>{t('scale.connection')}</label>
        <div className="grid grid-cols-2 gap-2">
          {(['builtin', 'external'] as const).map((c) => (
            <button key={c} type="button" aria-pressed={cfg.connection === c} onClick={() => patch({ connection: c })}
              className={`min-h-[44px] rounded-xl border text-sm font-semibold ${cfg.connection === c ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(c === 'builtin' ? 'scale.builtin' : 'scale.external')}</button>
          ))}
        </div></div>
      {!ext && (
        <div className="col-span-2"><label className={lab}>{t('scale.port')}</label>
          <input className={field} dir="ltr" list="scale-ports" value={cfg.port} onChange={(e) => patch({ port: e.target.value })} />
          <datalist id="scale-ports">{ports.map((p) => <option key={p.path} value={p.path}>{p.read ? 'r' : '-'}{p.write ? 'w' : '-'}</option>)}</datalist></div>
      )}
      {ext && native && (
        <div className="col-span-2"><label className={lab}>{t('scale.usbDevice')}</label>
          <select className={field} dir="ltr" value={cfg.usb} onChange={(e) => patch({ usb: e.target.value })}>
            <option value="">{t('scale.usbFirst')}</option>
            {usb.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.id}){d.serialDriver ? '' : ' ✕'}</option>)}
            {cfg.usb && !usb.some((d) => d.id === cfg.usb) && <option value={cfg.usb}>{cfg.usb}</option>}
          </select>
          <p className="text-xs text-gray-400 mt-1">{t('scale.usbHelp')}</p></div>
      )}
      {ext && !native && (
        <div className="col-span-2">
          <label className={lab}>{t('scale.comPort')}</label>
          <div className="flex items-center gap-2">
            <button type="button" onClick={pick} className="min-h-[44px] px-4 rounded-xl border border-brand-500 text-brand-700 dark:text-brand-300 font-semibold">{t('scale.choosePort')}</button>
            {cfg.usb && <span className="text-sm text-gray-600 dark:text-gray-300" dir="ltr">USB {cfg.usb}</span>}
          </div>
          <p className="text-xs text-gray-400 mt-1">{t('scale.comHelp')}</p>
          {err && <p className="text-xs text-red-600 mt-1">{err}</p>}
        </div>
      )}
      <div><label className={lab}>{t('scale.baud')}</label>
        <select className={field} value={cfg.baud} onChange={(e) => patch({ baud: Number(e.target.value) })}>
          {!BAUDS.includes(cfg.baud) && <option value={cfg.baud}>{cfg.baud || '—'}</option>}{BAUDS.map((b) => <option key={b} value={b}>{b}</option>)}</select></div>
      <div><label className={lab}>{t('scale.format')}</label>
        <select className={field} value={cfg.format} onChange={(e) => patch({ format: e.target.value })}>
          {FORMATS.map((f) => <option key={f} value={f}>{fmtName(f)} · {t('scale.bitsParity')}</option>)}</select></div>
      <div><label className={lab}>{t('scale.stopBits')}</label>
        <select className={field} value={cfg.stopBits} onChange={(e) => patch({ stopBits: Number(e.target.value) === 2 ? 2 : 1 })}><option value={1}>1</option><option value={2}>2</option></select></div>
      {ext && !native && (
        <div><label className={lab}>{t('scale.flow')}</label>
          <select className={field} value={cfg.flow} onChange={(e) => patch({ flow: e.target.value === 'hardware' ? 'hardware' : 'none' })}><option value="none">{t('scale.flowNone')}</option><option value="hardware">RTS/CTS</option></select></div>
      )}
      <div><label className={lab}>{t('scale.query')}</label><input className={field} dir="ltr" placeholder="\r  /  W\r\n" value={cfg.query} onChange={(e) => patch({ query: e.target.value })} /></div>
      <div><label className={lab}>{t('scale.tareCmd')}</label><input className={field} dir="ltr" value={cfg.tareCmd} onChange={(e) => patch({ tareCmd: e.target.value })} /></div>
      <div><label className={lab}>{t('scale.zeroCmd')}</label><input className={field} dir="ltr" value={cfg.zeroCmd} onChange={(e) => patch({ zeroCmd: e.target.value })} /></div>
      <p className="col-span-2 text-xs text-gray-400">{t('scale.queryHelp')} {t('scale.cmdHelp')}</p>
    </div>
  );
}
