import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus } from 'lucide-react';
import { printersApi, deviceTerminal, type Printer, type PrintFunction } from '@/api';

const field = 'w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const label = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';

/** Print functions (Kitchen, Bar…) → printers per terminal. Each printer is a tab on the KDS screen. */
export default function PrintersEditor() {
  return (
    <div className="space-y-8 max-w-2xl">
      <DeviceTerminal />
      <FunctionsSection />
      <PrintersSection />
    </div>
  );
}

const chip = (on: boolean) => `min-h-[36px] px-3 rounded-full border text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`;

/** Which till is this device? Orders sent from here print on that terminal's printers. */
function DeviceTerminal() {
  const { t } = useTranslation();
  const { data: terms = [] } = useQuery({ queryKey: ['print-terminals'], queryFn: () => printersApi.terminals() });
  const [cur, setCur] = useState<number | null>(deviceTerminal.get());
  if (!terms.length) return null;
  return (
    <section className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 space-y-2">
      <h3 className="font-bold text-gray-900 dark:text-gray-100">{t('printers.thisDevice')}</h3>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('printers.thisDeviceHelp')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={cur === null} className={chip(cur === null)} onClick={() => { deviceTerminal.set(null); setCur(null); }}>{t('printers.allTerminals')}</button>
        {terms.map((x) => <button key={x.id} type="button" aria-pressed={cur === x.id} className={chip(cur === x.id)} onClick={() => { deviceTerminal.set(x.id); setCur(x.id); }}>{x.name}</button>)}
      </div>
    </section>
  );
}

function FunctionsSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  const { data: fns = [] } = useQuery({ queryKey: ['print-functions', 'all'], queryFn: () => printersApi.functions(true) });
  const { data: printers = [] } = useQuery({ queryKey: ['printers', 'all'], queryFn: () => printersApi.list(true) });
  const { data: terms = [] } = useQuery({ queryKey: ['print-terminals'], queryFn: () => printersApi.terminals() });
  const pname = (id: number) => printers.find((p) => p.id === id)?.name || '#' + id;
  const tname = (id: number | null) => (id === null ? t('printers.allTerminals') : terms.find((x) => x.id === id)?.name || '#' + id);
  const save = useMutation({
    mutationFn: () => printersApi.saveFunction(edit.id ?? null, { name: edit.name, nameSecondary: edit.nameSecondary || null, isDefault: !!edit.isDefault, isActive: edit.isActive !== false, sortOrder: Number(edit.sortOrder) || 0, mappings: (edit.mappings || []).filter((m: any) => m.printerIds.length) }),
    onSuccess: () => { setEdit(null); qc.invalidateQueries({ queryKey: ['print-functions'] }); qc.invalidateQueries({ queryKey: ['kitchen-printers'] }); },
    onError: () => toast.error(t('common.error')),
  });
  const setMap = (terminalId: number | null, printerIds: number[]) => {
    const rest = (edit.mappings || []).filter((m: any) => m.terminalId !== terminalId);
    setEdit({ ...edit, mappings: [...rest, { terminalId, printerIds }] });
  };
  const mapOf = (terminalId: number | null): number[] => (edit.mappings || []).find((m: any) => m.terminalId === terminalId)?.printerIds || [];
  const toggle = (terminalId: number | null, pid: number) => { const cur = mapOf(terminalId); setMap(terminalId, cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid]); };
  const rows: (number | null)[] = edit ? [null, ...terms.map((x) => x.id)] : [];

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <h3 className="flex-1 font-bold text-lg text-gray-900 dark:text-gray-100">{t('printers.functions')}</h3>
        <button onClick={() => setEdit({ isActive: true, name: '', mappings: [] })} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2"><Plus className="w-5 h-5" strokeWidth={2} /> {t('printers.addFunction')}</button>
      </div>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('printers.functionsHelp')}</p>
      {fns.map((f: PrintFunction) => (
        <button key={f.id} onClick={() => setEdit({ ...f })} className={`w-full text-start bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 ${f.isActive ? '' : 'opacity-50'}`}>
          <div className="flex items-center gap-3"><span className="flex-1 font-semibold text-gray-900 dark:text-gray-100">{f.name}</span>{f.isDefault && <span className="text-xs px-2 py-1 rounded-full bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">{t('printers.default')}</span>}</div>
          <div className="text-xs text-gray-500 dark:text-gray-400 mt-1 space-y-0.5">
            {f.mappings.length === 0 ? <div>{t('printers.noMapping')}</div> : f.mappings.map((m) => <div key={String(m.terminalId)}>{tname(m.terminalId)}: {m.printerIds.map(pname).join(' + ')}</div>)}
          </div>
        </button>
      ))}
      {edit && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={() => setEdit(null)}>
          <div className="bg-white dark:bg-gray-800 w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl p-5 space-y-3 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-gray-900 dark:text-gray-100">{edit.id ? t('printers.editFunction') : t('printers.addFunction')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <div><label className={label}>{t('printers.name')}</label><input className={field} dir="auto" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder={t('printers.functionPlaceholder')} /></div>
              <div><label className={label}>{t('printers.nameSecondary')}</label><input className={field} dir="auto" value={edit.nameSecondary || ''} onChange={(e) => setEdit({ ...edit, nameSecondary: e.target.value })} /></div>
            </div>
            <div>
              <span className={label}>{t('printers.printsOn')}</span>
              <div className="space-y-3">
                {rows.map((tid) => (
                  <div key={String(tid)} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                    <div className="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">{tname(tid)}{tid !== null && mapOf(tid).length === 0 && <span className="font-normal text-xs text-gray-400"> · {t('printers.sameAsAll')}</span>}</div>
                    <div className="flex flex-wrap gap-2">
                      {printers.filter((p) => p.isActive).map((p) => { const on = mapOf(tid).includes(p.id); return <button key={p.id} type="button" aria-pressed={on} onClick={() => toggle(tid, p.id)} className={chip(on)}>{on ? `${mapOf(tid).indexOf(p.id) + 1}. ` : ''}{p.name}</button>; })}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-gray-400 mt-1">{t('printers.printsOnHelp')}</p>
            </div>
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

function PrintersSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  const { data: list = [] } = useQuery({ queryKey: ['printers', 'all'], queryFn: () => printersApi.list(true) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['printers'] }); qc.invalidateQueries({ queryKey: ['print-functions'] }); qc.invalidateQueries({ queryKey: ['printers', 'all'] }); qc.invalidateQueries({ queryKey: ['kitchen-printers'] }); };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: edit.name, kind: edit.kind, address: edit.kind === 'network' ? edit.address : null, isDefault: !!edit.isDefault, isActive: edit.isActive !== false, sortOrder: Number(edit.sortOrder) || 0 };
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
          <div className="bg-white dark:bg-gray-800 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-gray-900 dark:text-gray-100">{edit.id ? t('printers.edit') : t('printers.add')}</h3>
            <div><label className={label}>{t('printers.name')}</label><input className={field} dir="auto" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder={t('printers.namePlaceholder')} /></div>
            <div className="flex gap-2">
              {(['kds', 'network'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={edit.kind === k} onClick={() => setEdit({ ...edit, kind: k })}
                  className={`flex-1 min-h-[44px] rounded-xl border font-semibold ${edit.kind === k ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(`printers.kind.${k}`)}</button>
              ))}
            </div>
            {edit.kind === 'network' && <div><label className={label}>{t('printers.address')}</label><input className={field} dir="ltr" placeholder="192.168.1.50:9100" value={edit.address || ''} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /><p className="text-xs text-gray-400 mt-1">{t('printers.addressHelp')}</p></div>}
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
