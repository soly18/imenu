import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { cardApi, type CardProvider, type CardTerminal } from '@/api';
import { cardPrefs } from '@/utils/cardPrefs';
import NumInput from '@/components/common/NumInput';

const box = 'rounded-2xl bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 p-4 mb-4';
const chip = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
const inp = 'w-full min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100';

export default function CardTerminalsEditor() {
  const [pwBusy, setPwBusy] = useState(false);
  const [pwShow, setPwShow] = useState(false);
  const [pwLog, setPwLog] = useState(false);
  const { t } = useTranslation();
  const qc = useQueryClient();
  const providers = useQuery({ queryKey: ['card-providers'], queryFn: cardApi.providers });
  const list = useQuery({ queryKey: ['card-terminals'], queryFn: cardApi.list });
  const [prefs, setPrefs] = useState(cardPrefs.get());
  const setP = (p: typeof prefs) => { setPrefs(p); cardPrefs.set(p); toast.success(t('card.saved')); };
  const [edit, setEdit] = useState<{ id: number | null; provider: string; name: string; isActive: boolean; config: Record<string, any> } | null>(null);
  const [testing, setTesting] = useState<number | null>(null);
  const [pw, setPw] = useState<{ id: number; v: string } | null>(null);
  const [newKey, setNewKey] = useState<{ terminalId: number; key: string } | null>(null);
  const makeKey = async (id: number) => { if (!window.confirm(t('card.keyConfirm', { defaultValue: 'Create a new key? The card program on the restaurant PC must be given the new key.' }))) return; try { setNewKey(await cardApi.agentKey(id)); } catch { toast.error(t('common.error')); } };
  const prov = (k: string) => providers.data?.find((p) => p.key === k);
  const terminals = list.data ?? [];

  const start = (p: CardProvider) => setEdit({ id: null, provider: p.key, name: p.label.split(' (')[0].split(' — ')[0], isActive: true, config: Object.fromEntries(p.fields.filter((f) => f.default !== undefined).map((f) => [f.key, f.default])) });
  const save = async () => {
    if (!edit || !edit.name.trim()) return;
    try { await cardApi.save(edit.id, { name: edit.name, provider: edit.provider, config: edit.config, isActive: edit.isActive }); toast.success(t('card.saved')); setEdit(null); qc.invalidateQueries({ queryKey: ['card-terminals'] }); }
    catch { toast.error(t('common.error')); }
  };
  const sendShva = async (x: CardTerminal) => { setTesting(x.id); const n = await cardApi.shvaPending(x.id).then((r) => r.pending).catch(() => -1); if (n === 0) { toast(t('card.shvaNone', { defaultValue: 'Nothing is waiting to be sent to Shva' })); setTesting(null); return; } const r = await cardApi.shvaDeposit(x.id); setTesting(null); (r.ok ? toast.success : toast.error)(r.message, { duration: 6000 }); };
  const changePw = async () => { if (!pw || pwBusy) return; setPwBusy(true); const r = await cardApi.shvaPassword(pw.id, pw.v); setPwBusy(false); (r.ok ? toast.success : toast.error)(r.message, { duration: 8000 }); setPwLog(true); if (r.ok) setPw(null); };
  const test = async (x: CardTerminal) => { setTesting(x.id); try { const r = await cardApi.test(x.id); (r.ok ? toast.success : toast.error)(`${r.ok ? t('card.testOk') : t('card.testFail')} — ${r.message}`); } catch { toast.error(t('card.testFail')); } finally { setTesting(null); } };
  const act = async (x: CardTerminal, a: 'setup' | 'eod' | 'status') => {
    if (a !== 'status' && !window.confirm(a === 'setup' ? t('card.setupConfirm', { defaultValue: 'Prepare the terminal (first time only): sets its device ID and downloads the Shva parameters. Continue?' }) : t('card.eodConfirm', { defaultValue: 'Run the end of day (deposit) on the terminal?' }))) return;
    setTesting(x.id); const r = await cardApi.action(x.id, a); setTesting(null); (r.ok ? toast.success : toast.error)(r.message || (r.ok ? 'OK' : t('common.error')), { duration: 6000 });
  };
  const remove = async (x: CardTerminal) => { if (!window.confirm(t('card.confirmDelete'))) return; await cardApi.remove(x.id); if (prefs.defaultId === x.id) setP({ ...prefs, defaultId: null }); qc.invalidateQueries({ queryKey: ['card-terminals'] }); };
  useEffect(() => { if (prefs.defaultId && list.data && !list.data.some((x) => x.id === prefs.defaultId && x.isActive)) setPrefs((p) => ({ ...p, defaultId: null })); }, [list.data]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="max-w-3xl">
      {/* this device */}
      <section className={box}>
        <h2 className="font-bold text-gray-900 dark:text-gray-100 mb-1">📱 {t('card.thisDevice')}</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">{t('card.deviceHelp')}</p>
        <div className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">{t('card.defaultTerminal')}</div>
        <div className="flex flex-wrap gap-2 mb-3">
          <button type="button" className={chip(prefs.defaultId === null)} onClick={() => setP({ ...prefs, defaultId: null })}>{t('card.noDefault')}</button>
          {terminals.filter((x) => x.isActive).map((x) => <button key={x.id} type="button" className={chip(prefs.defaultId === x.id)} onClick={() => setP({ ...prefs, defaultId: x.id })}>💳 {x.name}</button>)}
        </div>
        <label className="flex items-center gap-3 min-h-[48px] font-semibold text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-6 h-6" checked={prefs.askWhenMany} onChange={(e) => setP({ ...prefs, askWhenMany: e.target.checked })} /> {t('card.askWhich')}</label>
        <label className="flex items-center gap-3 min-h-[48px] font-semibold text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-6 h-6" checked={prefs.askSms} onChange={(e) => setP({ ...prefs, askSms: e.target.checked })} /> {t('card.askSms')}</label>
      </section>

      {/* the branch's terminals */}
      <section className={box}>
        <h2 className="font-bold text-gray-900 dark:text-gray-100 mb-3">💳 {t('card.terminals')}</h2>
        {!terminals.length && <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">{t('card.none')}</p>}
        <div className="space-y-2 mb-4">
          {terminals.map((x) => (
            <div key={x.id} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[160px]"><div className="font-bold text-gray-900 dark:text-gray-100">{x.name}{!x.isActive && <span className="ms-2 text-xs text-gray-400">({t('common.inactive', { defaultValue: '—' })})</span>}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{prov(x.provider)?.label ?? x.provider}</div></div>
              <span className={`text-xs px-2 py-1 rounded-full ${x.ready ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{x.ready ? t('card.ready') : t('card.statusPending')}</span>
              {x.transport === 'agent' && <><button type="button" disabled={testing === x.id} className={chip(false)} onClick={() => act(x, 'status')}>{t('card.check', { defaultValue: 'Check terminal' })}</button>
                <button type="button" disabled={testing === x.id} className={chip(false)} onClick={() => act(x, 'setup')}>{t('card.prepare', { defaultValue: 'Prepare terminal' })}</button>
                <button type="button" disabled={testing === x.id} className={chip(false)} onClick={() => act(x, 'eod')}>{t('card.eod', { defaultValue: 'End of day' })}</button></>}
              {x.provider === 'shva_web' && <><button type="button" disabled={testing === x.id} className={chip(false)} onClick={() => { setPwLog(false); setPw({ id: x.id, v: '' }); }}>{t('card.shvaPw', { defaultValue: '🔑 Change Shva password' })}</button>
              <button type="button" className={chip(false)} onClick={async () => { if (!(await cardApi.shvaChargeLog(x.id))) toast.error(t('card.noChargeLog', { defaultValue: 'No payment log yet' })); }}>{t('card.shvaChargeLog', { defaultValue: '📄 Download Shva log (last payment attempt)' })}</button>
                <button type="button" disabled={testing === x.id} className={chip(false)} onClick={() => sendShva(x)}>{t('card.shvaSend', { defaultValue: 'Send to Shva' })}</button></>}
              {prov(x.provider)?.canTest && <button type="button" disabled={testing === x.id} className={chip(false)} onClick={() => test(x)}>{testing === x.id ? '…' : t('card.test')}</button>}
              <button type="button" className={chip(false)} onClick={() => setEdit({ id: x.id, provider: x.provider, name: x.name, isActive: x.isActive, config: x.config })}>✏️</button>
              <button type="button" className="min-h-[44px] px-3 rounded-xl border-2 border-red-300 text-red-600" onClick={() => remove(x)}>🗑️</button>
            </div>))}
        </div>
        <div className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">{t('card.add')} — {t('card.provider')}</div>
        <div className="grid sm:grid-cols-2 gap-2">
          {providers.data?.filter((p) => p.key !== 'manual').map((p) => (
            <button key={p.key} type="button" onClick={() => start(p)} className="text-start rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-600 p-3 hover:border-brand-500 min-h-[64px]">
              <div className="font-semibold text-gray-900 dark:text-gray-100 text-sm">{p.label}</div>
              <div className="text-xs text-gray-500 dark:text-gray-400">{p.status === 'ready' ? `✅ ${t('card.ready')}` : `⏳ ${t('card.needsIntegration')}`}</div>
            </button>))}
        </div>
      </section>

      {pw && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center p-3 pt-[6vh]" onClick={() => setPw(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="font-bold text-gray-900 dark:text-gray-100">{t('card.shvaPw', { defaultValue: 'Change Shva password' })}</div>
            <p className="text-sm text-gray-600 dark:text-gray-300">{t('card.shvaPwHelp', { defaultValue: 'New password: digits mixed with letters and/or ! @ # $ * ^ (nothing else). It is sent to Shva and kept in the settings.' })}</p>
            <div className="flex gap-2"><input type={pwShow ? 'text' : 'password'} autoFocus dir="ltr" autoComplete="new-password" className="flex-1 min-h-[44px] rounded-xl border-2 border-gray-300 px-3 dark:bg-gray-900 dark:text-gray-100" value={pw.v} onChange={(e) => setPw({ ...pw, v: e.target.value.replace(/[^A-Za-z0-9!@#$*^]/g, '') })} /><button type="button" className="min-h-[44px] min-w-[44px] rounded-xl border-2 border-gray-300" onMouseDown={(e) => e.preventDefault()} onClick={() => setPwShow(!pwShow)}>👁</button></div>
            {pwLog && <button type="button" className="w-full min-h-[44px] rounded-xl border-2 border-blue-500 text-blue-700 dark:text-blue-300 font-bold" onClick={async () => { if (!(await cardApi.shvaLog(pw.id))) toast.error(t('common.error')); }}>{t('card.shvaLog', { defaultValue: '📄 Download the log for Shva' })}</button>}
            <div className="flex gap-2"><button type="button" className="flex-1 min-h-[44px] rounded-xl border-2 border-gray-300 dark:text-gray-100" onClick={() => setPw(null)}>{t('common.cancel', { defaultValue: 'Cancel' })}</button>
              <button type="button" disabled={pw.v.length < 2 || pwBusy} onMouseDown={(e) => e.preventDefault()} className="flex-1 min-h-[44px] rounded-xl bg-blue-600 text-white font-bold disabled:opacity-40" onClick={changePw}>{pwBusy ? '⏳ …' : t('common.save', { defaultValue: 'Save' })}</button></div>
          </div>
        </div>)}

      {newKey && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-3" onClick={() => setNewKey(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-lg p-5 space-y-3 text-gray-900 dark:text-gray-100" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold">🔑 {t('card.createKey', { defaultValue: 'Create key' })}</h2>
            <p className="text-sm text-amber-700 dark:text-amber-300">{t('card.keyOnce', { defaultValue: 'Shown only once. Put it in the card program settings on the restaurant PC (agent.config.json). Do not share it.' })}</p>
            <div className="text-xs text-gray-500">terminalId</div><div className="font-mono text-lg" dir="ltr">{newKey.terminalId}</div>
            <div className="text-xs text-gray-500">agentKey</div><div className="font-mono text-sm break-all bg-gray-100 dark:bg-gray-900 rounded-xl p-3 select-all" dir="ltr">{newKey.key}</div>
            <button type="button" className="w-full min-h-[52px] rounded-xl bg-brand-500 text-white font-bold" onClick={() => setNewKey(null)}>OK</button>
          </div>
        </div>)}

      {edit && (() => {
        const p = prov(edit.provider); if (!p) return null;
        const set = (k: string, v: any) => setEdit({ ...edit, config: { ...edit.config, [k]: v } });
        return (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3" onClick={() => setEdit(null)}>
            <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-lg max-h-[94dvh] overflow-y-auto p-5 space-y-4 text-gray-900 dark:text-gray-100" onClick={(e) => e.stopPropagation()}>
              <h2 className="text-lg font-bold">{p.label}</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400">{p.description}</p>
              <div><div className="text-sm font-semibold mb-1">{t('card.name')}</div><input className={inp} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
              {p.fields.map((f) => (
                <div key={f.key}>
                  <div className="text-sm font-semibold mb-1">{f.label}</div>
                  {f.type === 'select' ? <div className="flex flex-wrap gap-2">{f.options?.map((o) => <button key={o} type="button" className={chip(edit.config[f.key] === o)} onClick={() => set(f.key, o)}>{o}</button>)}</div>
                    : f.type === 'bool' ? <label className="flex items-center gap-3 min-h-[44px]"><input type="checkbox" className="w-6 h-6" checked={edit.config[f.key] !== false && !!(edit.config[f.key] ?? f.default)} onChange={(e) => set(f.key, e.target.checked)} /></label>
                    : f.type === 'number' ? <NumInput integer inputMode="numeric" className={inp} value={String(edit.config[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} />
                    : <input className={inp} dir="ltr" type={f.type === 'password' ? 'password' : 'text'} autoComplete="off" value={edit.config[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />}
                  {f.secret && edit.id && <div className="text-xs text-gray-400 mt-1">{t('card.secretKept')}</div>}
                  {f.key === 'agentToken' && (edit.id ? <button type="button" className={`${chip(false)} mt-2`} onClick={() => makeKey(edit.id!)}>🔑 {t('card.createKey', { defaultValue: 'Create key' })}</button> : <div className="text-xs text-gray-400 mt-1">{t('card.saveFirst', { defaultValue: 'Save the terminal first, then create the key.' })}</div>)}
                </div>))}
              <label className="flex items-center gap-3 min-h-[44px] font-semibold"><input type="checkbox" className="w-6 h-6" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> {t('card.active')}</label>
              <div className="flex gap-2">
                <button type="button" className="flex-1 min-h-[52px] rounded-xl bg-brand-500 text-white font-bold" onClick={save}>{t('card.save')}</button>
                <button type="button" className="min-h-[52px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={() => setEdit(null)}>{t('card.back')}</button>
              </div>
            </div>
          </div>);
      })()}
    </div>
  );
}
