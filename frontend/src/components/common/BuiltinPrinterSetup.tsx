import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { deviceTerminal, printersApi, devicePrintApi, type Terminal } from '@/api';
import { useAuthStore } from '@/store/authStore';
import { builtinPrinterSupported, diagnosePrinter, loadBuiltinPrinter, printLocalTest, probeAllPorts, getAgentStatus, onAgentStatus, saveBuiltinPrinter, closePrinter, type BuiltinPrinterConfig, type PrinterDiag } from '@/utils/builtinPrinter';

const BAUDS = [9600, 19200, 38400, 57600, 115200, 230400];

/** Set up the printer built into this terminal: scan what it has, choose how it is connected, test, switch on. Touch only. */
export default function BuiltinPrinterSetup({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [cfg, setCfg] = useState<BuiltinPrinterConfig>(() => { const c = loadBuiltinPrinter(); return { ...c, terminalId: c.terminalId ?? deviceTerminal.get() }; });
  const [diag, setDiag] = useState<PrinterDiag | null>(null);
  const [terms, setTerms] = useState<Terminal[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const employee = useAuthStore((st) => st.employee);
  const [, tick] = useState(0);
  useEffect(() => { const off = onAgentStatus(() => tick((n) => n + 1)); const iv = setInterval(() => tick((n) => n + 1), 2000); return () => { off(); clearInterval(iv); }; }, []);
  const tid = cfg.terminalId;
  const tname = terms.find((x) => x.id === tid)?.name || cfg.terminalName;
  const ag = getAgentStatus();
  const connected = ag.running && Date.now() - ag.lastOk < 45000 && !ag.error;
  const reason = !employee ? t('bprinter.stNotSigned') : !cfg.enabled ? t('bprinter.stDisabled') : !tid ? t('bprinter.stNoTerminal') : ag.error || (ag.running ? '…' : t('bprinter.stNotRunning'));
  const set = (p: Partial<BuiltinPrinterConfig>) => { setCfg({ ...cfg, ...p }); setMsg(null); };
  useEffect(() => { printersApi.terminals(true).then((r) => setTerms(r.terminals)).catch(() => undefined); }, []);
  const chip = (on: boolean) => `min-h-[44px] px-3 rounded-xl border text-sm font-semibold ${on ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`;
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(null); try { await f(); } catch (e: any) { setMsg({ ok: false, text: String(e?.message || e) }); } finally { setBusy(false); } };

  if (!builtinPrinterSupported()) return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-sm p-6 space-y-3 text-gray-900 dark:text-gray-100 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">🖨️ {t('bprinter.title')}</h2><p className="text-sm text-gray-500">{t('bprinter.appOnly')}</p>
        <button onClick={onClose} className="w-full min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold">{t('common.close')}</button>
      </div>
    </div>);

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-lg max-h-[94dvh] overflow-y-auto p-5 space-y-3 text-gray-900 dark:text-gray-100" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">🖨️ {t('bprinter.title')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('bprinter.help')}</p>

        <div className="rounded-2xl border border-gray-200 dark:border-gray-600 p-3 text-sm space-y-1">
          <p>🖥️ <b>{t('bprinter.stThis')}:</b> {tid ? <bdi dir="auto"><b>{tname || '?'}</b> <span dir="ltr">(#{tid})</span></bdi> : <span className="text-red-600">{t('bprinter.stNone')}</span>}</p>
          <p>👤 {employee ? <>{t('bprinter.stSigned')}: <bdi>{employee.firstName} {employee.lastName}</bdi></> : <span className="text-red-600">{t('bprinter.stNotSigned')}</span>}</p>
          <p>🖨️ {connected ? <span className="text-green-700 dark:text-green-300 font-semibold">✅ {t('bprinter.stOn')}{ag.printed ? ` · ${ag.printed}` : ''}</span> : <span className="text-red-600" dir="auto">❌ {t('bprinter.stOff')}: {reason}</span>}</p>
        </div>

        <label className="flex items-center gap-2 min-h-[44px] font-semibold"><input type="checkbox" className="w-5 h-5" checked={cfg.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> {t('bprinter.enable')}</label>

        {terms.length === 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{t('bprinter.signInFirst')}</p>}
        {terms.length > 0 && <div><p className="text-sm font-semibold mb-1">{t('bprinter.terminal')}</p>
          <div className="flex flex-wrap gap-2">{terms.map((x) => <button key={x.id} type="button" className={chip(cfg.terminalId === x.id)} onClick={() => set({ terminalId: x.id, terminalName: x.name })}>{x.name} <span className="text-[10px]" dir="ltr">#{x.id}</span></button>)}</div></div>}

        <button type="button" disabled={busy} className={`${chip(false)} w-full`} onClick={() => run(async () => { setDiag(await diagnosePrinter()); })}>🔍 {t('bprinter.scan')}</button>

        {diag && <>
          <button type="button" disabled={busy} className={`${chip(false)} w-full`} onClick={() => run(async () => {
            const sent = await probeAllPorts(diag, [115200, 9600], (l) => setMsg({ ok: true, text: `${t('bprinter.probing')} ${l}` }));
            setMsg({ ok: true, text: `${t('bprinter.probeDone')}\n${sent.join('\n')}` });
          })}>🎯 {t('bprinter.probe')}</button>
          <div><p className="text-sm font-semibold mb-1">{t('bprinter.how')}</p>
            <div className="flex flex-wrap gap-2" dir="ltr">
              {diag.ports.map((p) => <button key={p.path} type="button" className={chip(cfg.kind === 'serial' && cfg.path === p.path)} onClick={() => set({ kind: 'serial', path: p.path })}>{p.path}{p.write ? '' : ' 🔒'}</button>)}
              {diag.usb.map((u) => <button key={u.id} type="button" className={chip(cfg.kind === 'usb' && cfg.usb === u.id)} onClick={() => set({ kind: 'usb', usb: u.id })}>USB {u.id}{u.printerClass ? ' 🖨️' : ''}</button>)}
            </div></div>
          <details className="text-xs"><summary className="cursor-pointer min-h-[32px] text-gray-500">{t('bprinter.details')}</summary>
            <pre className="whitespace-pre-wrap break-all bg-gray-100 dark:bg-gray-900 rounded-lg p-2 max-h-64 overflow-auto select-text" dir="ltr">{diag.text}</pre></details>
        </>}

        {cfg.kind === 'serial' && <div><p className="text-sm font-semibold mb-1">{t('bprinter.speed')}: <bdi dir="ltr">{cfg.path || '—'}</bdi></p>
          <div className="flex flex-wrap gap-2" dir="ltr">{BAUDS.map((b) => <button key={b} type="button" className={chip(cfg.baud === b)} onClick={() => set({ baud: b })}>{b}</button>)}</div></div>}

        <div className="flex gap-2 flex-wrap">
          <button type="button" disabled={busy || (cfg.kind === 'serial' ? !cfg.path : !cfg.usb)} className={`${chip(false)} flex-1`} onClick={() => run(async () => { await printLocalTest(cfg); setMsg({ ok: true, text: t('bprinter.sent') }); })}>🧾 {t('bprinter.test')}</button>
          <button type="button" disabled={busy || !employee || !cfg.enabled || !cfg.terminalId} className={`${chip(false)} flex-1 disabled:opacity-40`} onClick={() => run(async () => {
            saveBuiltinPrinter(cfg); await new Promise((r) => setTimeout(r, 2500));
            const r = await devicePrintApi.test(cfg.terminalId!, localStorage.getItem('i18nextLng')?.slice(0, 2) || 'he'); setMsg({ ok: !!r.success, text: r.success ? t('bprinter.sent') : (/NOT_SIGNED_IN/.test(String(r.message)) ? t('bprinter.stNotSigned') : String(r.message || 'failed')) });
          })}>🇮🇱 {t('bprinter.testServer')}</button>
        </div>
        {msg && <p className={`text-sm rounded-lg p-2 ${msg.ok ? 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300' : 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300'}`} dir="ltr" style={{ whiteSpace: 'pre-line' }}>{msg.ok ? '✅ ' : '❌ '}{msg.text}</p>}
        <p className="text-xs text-gray-400">{t('bprinter.next')}</p>

        <div className="flex gap-2 pt-1">
          <button type="button" className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold" onClick={() => { saveBuiltinPrinter(cfg); if (!cfg.enabled) void closePrinter(); onClose(); }}>{t('common.save')}</button>
          <button type="button" className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold" onClick={onClose}>{t('common.cancel')}</button>
        </div>
      </div>
    </div>);
}
