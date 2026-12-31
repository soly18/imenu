import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus } from 'lucide-react';
import { printersApi, devicePrintApi, deviceTerminal, type Printer, type PrintFunction } from '@/api';
import ScaleSetup from '@/components/pos/ScaleSetup';
import ScaleFields from '@/components/pos/ScaleFields';
import { EMPTY_SCALE, SCALE_MODELS, modelDefaults, scaleSupportedFor, withModelDefaults } from '@/utils/scale';

import NumInput from '@/components/common/NumInput';
import BuiltinPrinterSetup from '@/components/common/BuiltinPrinterSetup';
import { builtinPrinterSupported } from '@/utils/builtinPrinter';
const field = 'w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const label = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';

/** Terminals (tills, tablets, payment terminals) → for each print function, the printer(s) its bon goes to. Each printer is a KDS tab. */
/** The print relay (a program in the restaurant) lets a server outside the restaurant print on the LAN printers. */
function RelayStatus() {
  const { t } = useTranslation();
  const { data } = useQuery({ queryKey: ['print-relay'], queryFn: () => printersApi.relay(), refetchInterval: 15000 });
  if (!data) return null;
  const on = data.online;
  return (
    <div className={`rounded-xl border px-3 py-2 text-sm ${on ? 'border-green-300 bg-green-50 text-green-800 dark:border-green-700 dark:bg-green-900/20 dark:text-green-200' : 'border-gray-200 bg-gray-50 text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'}`}>
      <span className="font-semibold">{t('printers.relay')}:</span> {on ? `${t('printers.relayOn')}${(data.copies || 0) > 1 ? ' ⚠️ ' + t('printers.relayMany') : ''}` : data.configured ? t('printers.relayOff') : t('printers.relayNone')}
    </div>
  );
}

/** The super admin's alerts: an SMS when printing breaks at any client, with the client's details. */
function AlertsBox() {
  const { t } = useTranslation(); const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['ops-alerts'], queryFn: () => printersApi.alerts() });
  const [on, setOn] = useState<boolean | null>(null); const [p1, setP1] = useState<string | null>(null); const [p2, setP2] = useState<string | null>(null);
  const enabled = on ?? data?.enabled ?? false, a = p1 ?? (data?.phones[0] || ''), b = p2 ?? (data?.phones[1] || '');
  const save = useMutation({
    mutationFn: () => printersApi.saveAlerts(enabled, [a, b].filter((x) => x.trim())),
    onSuccess: () => { toast.success(t('common.saved')); qc.invalidateQueries({ queryKey: ['ops-alerts'] }); },
    onError: () => toast.error(t('common.error')),
  });
  const test = useMutation({
    mutationFn: () => printersApi.testAlert(),
    onSuccess: (r) => (r.success ? toast.success(t('alerts.testSent')) : toast.error(r.response, { duration: 7000 })),
    onError: (e: any) => toast.error(e?.response?.data?.response || t('common.error'), { duration: 7000 }),
  });
  if (!data) return null;
  const open = data.alerts.filter((x) => !x.resolvedAt);
  return (
    <section className="rounded-2xl border border-gray-200 dark:border-gray-700 p-4 space-y-3">
      <h3 className="font-bold text-gray-900 dark:text-gray-100">{t('alerts.title')}</h3>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('alerts.help')}</p>
      <label className="flex items-center gap-3 min-h-[44px] text-gray-900 dark:text-gray-100"><input type="checkbox" className="w-6 h-6 accent-brand-500" checked={enabled} onChange={(e) => setOn(e.target.checked)} />{t('alerts.enable')}</label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={label}>{t('alerts.phone1')}</span><NumInput code dir="ltr" className={field} value={a} onChange={(e) => setP1(e.target.value)} /></label>
        <label className="block"><span className={label}>{t('alerts.phone2')}</span><NumInput code dir="ltr" className={field} value={b} onChange={(e) => setP2(e.target.value)} /></label>
      </div>
      <div className="flex gap-2">
        <button disabled={save.isPending} onClick={() => save.mutate()} className={btnMain}>{t('common.save')}</button>
        <button disabled={test.isPending || !data.phones.length} onClick={() => test.mutate()} className={btnGhost}>{t('alerts.test')}</button>
      </div>
      {open.length > 0 && <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-800 dark:text-red-200 space-y-1">{open.map((x) => <div key={x.id}>⚠️ {x.title}{x.branchName ? ` · ${x.branchName}` : ''}</div>)}</div>}
    </section>
  );
}

export default function PrintersEditor() {
  return (
    <div className="space-y-8 max-w-2xl">
      <AlertsBox />
      <TerminalsSection />
      <FunctionsSection />
      <PrintersSection />
    </div>
  );
}

const chip = (on: boolean) => `min-h-[36px] px-3 rounded-full border text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`;
const overlay = 'fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center';
const sheet = 'bg-white dark:bg-gray-800 w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl p-5 space-y-3 max-h-[90vh] overflow-y-auto';
const btnGhost = 'flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold';
const btnMain = 'flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50';

function TerminalsSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);       // { id (0 = defaults, null = new), name, ip, isActive, map }
  const [device, setDevice] = useState<number | null>(deviceTerminal.get());
  const [bpOpen, setBpOpen] = useState(false);
  const { data: setup } = useQuery({ queryKey: ['print-terminals', 'all'], queryFn: () => printersApi.terminals(true) });
  const { data: fns = [] } = useQuery({ queryKey: ['print-functions'], queryFn: () => printersApi.functions() });
  const { data: printers = [] } = useQuery({ queryKey: ['printers', 'all'], queryFn: () => printersApi.list(true) });
  const pname = (id: number) => printers.find((p) => p.id === id)?.name || '#' + id;
  const refresh = () => { qc.invalidateQueries({ queryKey: ['print-terminals'] }); qc.invalidateQueries({ queryKey: ['kitchen-printers'] }); };
  const save = useMutation({
    mutationFn: async () => {
      let id = edit.id;
      if (id !== 0) { const r = await printersApi.saveTerminal(id || null, { name: edit.name, ip: edit.ip || null, isActive: edit.isActive !== false, scale: edit.scale }); id = id || r.id; }
      await printersApi.saveTerminalMap(id, edit.map);
      return id as number;
    },
    onSuccess: (id) => { if (edit.thisDevice) { deviceTerminal.set(id); setDevice(id); } else if (device === id) { deviceTerminal.set(null); setDevice(null); } setEdit(null); refresh(); },
    onError: () => toast.error(t('common.error')),
  });
  const toggle = (fid: number, pid: number) => { const cur: number[] = edit.map[fid] || []; setEdit({ ...edit, map: { ...edit.map, [fid]: cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid] } }); };
  const open = (x: any) => setEdit({ ...x, map: { ...x.map }, scale: { ...EMPTY_SCALE, ...(x.scale || {}) }, thisDevice: x.id !== 0 && x.id === device });
  const [scaleTest, setScaleTest] = useState(false);
  const setScale = (p: any) => setEdit((e: any) => ({ ...e, scale: { ...e.scale, ...p } }));

  const card = (id: number, title: string, sub: string | null, map: Record<number, number[]>, configured: boolean, active = true, scale = EMPTY_SCALE) => (
    <button key={id} onClick={() => open({ id, name: title, ip: sub || '', isActive: active, map, scale })} className={`w-full text-start bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 ${active ? '' : 'opacity-50'}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold text-gray-900 dark:text-gray-100">{title}</span>
        {sub && id !== 0 && <span className="text-xs text-gray-400" dir="ltr">{sub}</span>}
        {scale.on && <span className="text-xs px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300">⚖️ {SCALE_MODELS.find((m) => m.id === scale.model)?.name.split(' (')[0] || t('scale.scaleTerminal')}</span>}
        {id !== 0 && id === device && <span className="text-xs px-2 py-0.5 rounded-full bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">{t('printers.thisDeviceBadge')}</span>}
        {id !== 0 && !configured && <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300">{t('printers.usesDefault')}</span>}
      </div>
      {configured && (
        <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
          {fns.map((f) => { const ps = map[f.id] || []; return (<Fragment key={f.id}><span className="text-gray-500 dark:text-gray-400">{f.name}</span><span className={ps.length ? 'text-gray-900 dark:text-gray-100' : 'text-gray-300 dark:text-gray-600'}>{ps.length ? ps.map(pname).join(' + ') : t('printers.nowhere')}</span></Fragment>); })}
        </div>
      )}
    </button>
  );

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <h3 className="flex-1 font-bold text-lg text-gray-900 dark:text-gray-100">{t('printers.terminals')}</h3>
        <button onClick={() => setEdit({ id: null, name: '', ip: '', isActive: true, map: { ...(setup?.defaults || {}) }, thisDevice: false, scale: { ...EMPTY_SCALE } })} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2"><Plus className="w-5 h-5" strokeWidth={2} /> {t('printers.addTerminal')}</button>
      </div>
      {builtinPrinterSupported() && <button type="button" onClick={() => setBpOpen(true)} className="w-full min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">🖨️ {t('bprinter.title')}</button>}
      {bpOpen && <BuiltinPrinterSetup onClose={() => setBpOpen(false)} />}
      <RelayStatus />
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('printers.terminalsHelp')}</p>
      <div className={`rounded-2xl border p-3 space-y-2 ${device ? 'border-brand-300 dark:border-brand-700 bg-brand-50 dark:bg-brand-900/20' : 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20'}`}>
        <div className="text-sm font-semibold text-gray-900 dark:text-gray-100">{t('printers.thisDeviceIs')}: {device ? ((setup?.terminals || []).find((x) => x.id === device)?.name || '#' + device) : <span className="text-amber-700 dark:text-amber-300">{t('printers.thisDeviceNone')}</span>}</div>
        <div className="flex flex-wrap gap-2">
          {(setup?.terminals || []).filter((x) => x.isActive).map((x) => <button key={x.id} type="button" aria-pressed={device === x.id} className={chip(device === x.id)} onClick={() => { deviceTerminal.set(x.id); setDevice(x.id); }}>{x.name} <span className="text-[10px]" dir="ltr">#{x.id}</span></button>)}
          {device && <button type="button" className={chip(false)} onClick={() => { deviceTerminal.set(null); setDevice(null); }}>{t('printers.thisDeviceClear')}</button>}
        </div>
        {!device && <p className="text-xs text-gray-500 dark:text-gray-400">{t('printers.thisDeviceNoneHelp')}</p>}
      </div>
      {(setup?.terminals || []).map((x) => card(x.id, x.name, x.ip, x.map, x.configured, x.isActive, x.scale))}
      {card(0, t('printers.defaults'), null, setup?.defaults || {}, true)}
      <p className="text-xs text-gray-400">{t('printers.defaultsHelp')}</p>
      {scaleTest && edit?.scale && <ScaleSetup initial={withModelDefaults(edit.scale)} onClose={() => setScaleTest(false)} />}
      {edit && (
        <div className={overlay} onClick={() => setEdit(null)}>
          <div className={sheet} onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-gray-900 dark:text-gray-100">{edit.id === 0 ? t('printers.defaults') : edit.id ? t('printers.editTerminal') : t('printers.addTerminal')}</h3>
            {edit.id !== 0 && (
              <div className="grid grid-cols-2 gap-2">
                <div><label className={label}>{t('printers.name')}</label><input className={field} dir="auto" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder={t('printers.terminalPlaceholder')} /></div>
                <div><label className={label}>IP</label><input className={field} dir="ltr" value={edit.ip || ''} onChange={(e) => setEdit({ ...edit, ip: e.target.value })} placeholder="192.168.1.20" /></div>
              </div>
            )}
            <div>
              <span className={label}>{t('printers.sendsTo')}</span>
              <div className="space-y-2">
                {fns.map((f) => (
                  <div key={f.id} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                    <div className="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">{f.name}</div>
                    <div className="flex flex-wrap gap-2">
                      {printers.filter((p) => p.isActive).map((p) => { const cur: number[] = edit.map[f.id] || []; const on = cur.includes(p.id); return <button key={p.id} type="button" aria-pressed={on} onClick={() => toggle(f.id, p.id)} className={chip(on)}>{on && cur.length > 1 ? `${cur.indexOf(p.id) + 1}. ` : ''}{p.name}</button>; })}
                    </div>
                    {!(edit.map[f.id] || []).length && <p className="text-xs text-gray-400 mt-1">{t('printers.nowhereHelp')}</p>}
                  </div>
                ))}
              </div>
              {edit.id !== 0 && <button type="button" onClick={() => setEdit({ ...edit, map: { ...(setup?.defaults || {}) } })} className="mt-2 text-sm text-brand-600 dark:text-brand-300 underline">{t('printers.copyDefaults')}</button>}
            </div>
            {edit.id !== 0 && (
              <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
                <label className="flex items-center gap-2 min-h-[44px] font-semibold text-gray-900 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={!!edit.scale?.on} onChange={(e) => setScale(e.target.checked ? { on: true, ...(edit.scale.model ? {} : modelDefaults(SCALE_MODELS[0].id)) } : { on: false })} /> ⚖️ {t('scale.scaleTerminal')}</label>
                {edit.scale?.on && (
                  <>
                    <ScaleFields cfg={{ ...EMPTY_SCALE, ...edit.scale }} patch={setScale} />
                    <button type="button" onClick={() => setScaleTest(true)} disabled={!scaleSupportedFor(edit.scale) || !edit.thisDevice} className="min-h-[44px] px-4 rounded-xl border border-brand-500 text-brand-700 dark:text-brand-300 font-semibold disabled:opacity-40">⚖️ {t('scale.testConnection')}</button>
                    {(!scaleSupportedFor(edit.scale) || !edit.thisDevice) && <p className="text-xs text-amber-700 dark:text-amber-300">{scaleSupportedFor(edit.scale) ? t('scale.testNeedsThisDevice') : t(edit.scale.connection === 'external' ? 'scale.testNeedsBrowser' : 'scale.testNeedsApp')}</p>}
                  </>
                )}
              </div>
            )}
            {edit.id !== 0 && <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={!!edit.thisDevice} onChange={(e) => setEdit({ ...edit, thisDevice: e.target.checked })} /> {t('printers.thisDevice')} <span className="text-xs text-gray-400">({t('printers.thisDeviceHelp')})</span></label>}
            {!!edit.id && <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={edit.isActive !== false} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> {t('menuEditor.visible')}</label>}
            <div className="flex gap-2 pt-1">
              <button onClick={() => setEdit(null)} className={btnGhost}>{t('common.cancel')}</button>
              <button onClick={() => save.mutate()} disabled={(edit.id !== 0 && !edit.name?.trim()) || save.isPending} className={btnMain}>{t('common.save')}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function FunctionsSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  const { data: fns = [] } = useQuery({ queryKey: ['print-functions', 'all'], queryFn: () => printersApi.functions(true) });
  const save = useMutation({
    mutationFn: () => printersApi.saveFunction(edit.id ?? null, { name: edit.name, nameSecondary: edit.nameSecondary || null, isDefault: !!edit.isDefault, isActive: edit.isActive !== false, sortOrder: Number(edit.sortOrder) || 0 }),
    onSuccess: () => { setEdit(null); qc.invalidateQueries({ queryKey: ['print-functions'] }); qc.invalidateQueries({ queryKey: ['print-terminals'] }); },
    onError: () => toast.error(t('common.error')),
  });
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <h3 className="flex-1 font-bold text-lg text-gray-900 dark:text-gray-100">{t('printers.functions')}</h3>
        <button onClick={() => setEdit({ isActive: true, name: '' })} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2"><Plus className="w-5 h-5" strokeWidth={2} /> {t('printers.addFunction')}</button>
      </div>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('printers.functionsHelp')}</p>
      <div className="flex flex-wrap gap-2">
        {fns.map((f: PrintFunction) => (
          <button key={f.id} onClick={() => setEdit({ ...f })} className={`min-h-[44px] px-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 font-semibold ${f.isActive ? '' : 'opacity-50'}`}>
            {f.name}{f.isDefault && <span className="ms-2 text-xs px-2 py-0.5 rounded-full bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">{t('printers.default')}</span>}
          </button>
        ))}
      </div>
      {edit && (
        <div className={overlay} onClick={() => setEdit(null)}>
          <div className={sheet} onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-gray-900 dark:text-gray-100">{edit.id ? t('printers.editFunction') : t('printers.addFunction')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <div><label className={label}>{t('printers.name')}</label><input className={field} dir="auto" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder={t('printers.functionPlaceholder')} /></div>
              <div><label className={label}>{t('printers.nameSecondary')}</label><input className={field} dir="auto" value={edit.nameSecondary || ''} onChange={(e) => setEdit({ ...edit, nameSecondary: e.target.value })} /></div>
            </div>
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={!!edit.isDefault} onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} /> {t('printers.default')} <span className="text-xs text-gray-400">({t('printers.defaultHelp')})</span></label>
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={edit.isActive !== false} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> {t('menuEditor.visible')}</label>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setEdit(null)} className={btnGhost}>{t('common.cancel')}</button>
              <button onClick={() => save.mutate()} disabled={!edit.name?.trim() || save.isPending} className={btnMain}>{t('common.save')}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function PrintersSection() {
  const { t } = useTranslation();
  const [testing, setTesting] = useState(false);
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  const { data: list = [] } = useQuery({ queryKey: ['printers', 'all'], queryFn: () => printersApi.list(true) });
  const { data: termSetup } = useQuery({ queryKey: ['terminals-for-printers'], queryFn: () => printersApi.terminals(true) });
  const { data: online = [] } = useQuery({ queryKey: ['device-print-online'], queryFn: () => devicePrintApi.online(), refetchInterval: 10000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['printers'] }); qc.invalidateQueries({ queryKey: ['print-functions'] }); qc.invalidateQueries({ queryKey: ['printers', 'all'] }); qc.invalidateQueries({ queryKey: ['kitchen-printers'] }); };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: edit.name, kind: edit.kind, address: edit.kind === 'network' ? edit.address : null, paperDots: Number(edit.paperDots) || 576, lang: edit.lang || null, clearAfterDays: edit.clearAfterDays === '' || edit.clearAfterDays == null ? 1 : Number(edit.clearAfterDays), isDefault: !!edit.isDefault, isActive: edit.isActive !== false, sortOrder: Number(edit.sortOrder) || 0 };
      return edit.id ? printersApi.update(edit.id, body) : printersApi.create(body);
    },
    onSuccess: () => { setEdit(null); refresh(); },
    onError: () => toast.error(t('common.error')),
  });

  return (
    <section className="space-y-3">
      <h3 className="font-bold text-lg text-gray-900 dark:text-gray-100">{t('printers.printers')}</h3>
      <button onClick={() => setEdit({ kind: 'kds', isActive: true, name: '' })} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2">
        <Plus className="w-5 h-5" strokeWidth={2} /> {t('printers.add')}
      </button>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('printers.help')}</p>
      <div className="space-y-2">
        {list.map((p: Printer) => (
          <button key={p.id} onClick={() => setEdit({ ...p })} className={`w-full text-start bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 flex items-center gap-3 ${p.isActive ? '' : 'opacity-50'}`}>
            <span className="flex-1 font-semibold text-gray-900 dark:text-gray-100">{p.name}{p.address ? <span className="text-xs font-normal text-gray-400" dir="ltr"> · {p.address}</span> : null}</span>
            <span className="text-xs px-2 py-1 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">{t(`printers.kind.${p.kind}`)}</span>
          </button>
        ))}
      </div>
      {edit && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={() => setEdit(null)}>
          <div className="bg-white dark:bg-gray-800 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-3 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-gray-900 dark:text-gray-100">{edit.id ? t('printers.edit') : t('printers.add')}</h3>
            <div><label className={label}>{t('printers.name')}</label><input className={field} dir="auto" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder={t('printers.namePlaceholder')} /></div>
            <div className="flex gap-2">
              {(['kds', 'network'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={edit.kind === k} onClick={() => setEdit({ ...edit, kind: k })}
                  className={`flex-1 min-h-[44px] rounded-xl border font-semibold ${edit.kind === k ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(`printers.kind.${k}`)}</button>
              ))}
            </div>
            {edit.kind === 'network' && <div><label className={label}>{t('printers.address')}</label><input className={field} dir="ltr" placeholder="192.168.1.50:9100  |  terminal:2" value={edit.address || ''} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /><p className="text-xs text-gray-400 mt-1">{t('printers.addressHelp')}</p>
              {!!edit.address && !/^(terminal:\d+|[\w.-]+:\d{2,5})$/i.test(edit.address.trim()) && <p className="mt-1 text-sm text-red-600 dark:text-red-400" dir="auto">⚠️ {t('printers.addressHint')}</p>}
              {(termSetup?.terminals?.length ?? 0) > 0 && <div className="mt-2"><p className="text-xs text-gray-500 mb-1">🖨️ {t('printers.builtinOf')}</p>
                <div className="flex flex-wrap gap-2">{termSetup!.terminals.map((x) => (
                  <button key={x.id} type="button" onClick={() => setEdit({ ...edit, address: `terminal:${x.id}`, paperDots: 384 })}
                    className={`min-h-[40px] px-3 rounded-xl border text-sm font-semibold ${edit.address === `terminal:${x.id}` ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>
                    {x.name} <span className="text-[10px]" dir="ltr">· terminal:{x.id}{online.includes(x.id) ? ' ●' : ''}</span></button>))}</div></div>}
            </div>}
            {edit.kind === 'network' && (
              <div>
                <label className={label}>{t('printers.paper')}</label>
                <div className="flex gap-2 flex-wrap">
                  {[[576, '80 mm'], [512, '72 mm'], [384, '58 mm']].map(([d, n]) => <button key={d} type="button" aria-pressed={(edit.paperDots || 576) === d} onClick={() => setEdit({ ...edit, paperDots: d })} className={chip((edit.paperDots || 576) === d)}>{n}</button>)}
                </div>
                <label className={`${label} mt-3`}>{t('printers.bonLang')}</label>
                <div className="flex gap-2 flex-wrap">
                  {[[null, t('printers.langApp')], ['he', 'עברית'], ['en', 'English'], ['ar', 'العربية'], ['ru', 'Русский']].map(([c, n]) => <button key={String(c)} type="button" aria-pressed={(edit.lang || null) === c} onClick={() => setEdit({ ...edit, lang: c })} className={chip((edit.lang || null) === c)}>{n}</button>)}
                </div>
                <p className="text-xs text-gray-400 mt-1">{t('printers.bonLangHelp')}</p>
                {edit.id ? <button type="button" disabled={testing} onClick={async () => {
                  setTesting(true);
                  try { await printersApi.update(edit.id, { name: edit.name, kind: edit.kind, address: edit.address, paperDots: Number(edit.paperDots) || 576, lang: edit.lang || null, isActive: edit.isActive !== false } as any); await printersApi.test(edit.id); toast.success(t('printers.testSent')); }
                  catch (e: any) { toast.error(e?.response?.data?.error || t('printers.testFailed')); } finally { setTesting(false); }
                }} className="mt-2 min-h-[44px] px-4 rounded-xl border border-brand-500 text-brand-700 dark:text-brand-300 font-semibold disabled:opacity-50">{t('printers.testPrint')}</button> : <p className="text-xs text-gray-400 mt-1">{t('printers.testAfterSave')}</p>}
              </div>
            )}
            <label className="block"><span className="block text-sm mb-1 text-gray-600 dark:text-gray-300">{t('printers.clearAfter')}</span>
              <NumInput integer inputMode="numeric" min={0} max={365} dir="ltr" className="w-28 min-h-[44px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100" value={edit.clearAfterDays ?? 1} onChange={(e) => setEdit({ ...edit, clearAfterDays: e.target.value })} />
              <span className="block text-xs text-gray-400 mt-1">{t('printers.clearAfterHelp')}</span></label>
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={!!edit.isDefault} onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} /> {t('printers.default')} <span className="text-xs text-gray-400">({t('printers.defaultHelp')})</span></label>
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={edit.isActive !== false} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> {t('menuEditor.visible')}</label>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setEdit(null)} className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('common.cancel')}</button>
              <button onClick={() => save.mutate()} disabled={!edit.name?.trim() || save.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
