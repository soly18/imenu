import { TOPPINGS } from '@/utils/pizza';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus, Trash2 } from 'lucide-react';
import { menuApi } from '@/api';
import { localName } from '@/utils/localName';
import OptionPicture from './OptionPicture';
import PrinterPicker, { parseIds } from './PrinterPicker';
import NumInput from '@/components/common/NumInput';

const field = 'w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const label = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';
const blankOpt = () => ({ namePrimary: '', nameSecondary: '', nameAr: '', nameRu: '', extraPrice: '0', isActive: true });

export default function ChoiceGroupsEditor() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<any | null>(null);
  const { data: groups = [] } = useQuery({ queryKey: ['choice-groups'], queryFn: () => menuApi.choiceGroups() });
  const done = () => { setEditing(null); qc.invalidateQueries({ queryKey: ['choice-groups'] }); qc.invalidateQueries({ queryKey: ['menu-items-all'] }); qc.invalidateQueries({ queryKey: ['items'] }); };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button onClick={() => setEditing({})} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2">
          <Plus className="w-5 h-5" strokeWidth={2} /> {t('choices.newGroup')}
        </button>
        <span className="text-sm text-gray-400">{groups.length}</span>
      </div>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('choices.help')}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {groups.map((g: any) => (
          <button key={g.id} onClick={() => setEditing(g)}
            className={`min-w-0 text-start rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 hover:border-brand-400 ${g.isActive ? '' : 'opacity-50'}`}>
            <span className="block font-semibold text-gray-900 dark:text-gray-100 truncate">{localName(g, i18n.language)}</span>
            <span className="block text-xs text-gray-500 dark:text-gray-400 truncate">
              {g.options.filter((o: any) => o.isActive).map((o: any) => localName(o, i18n.language)).join(', ') || '—'}
            </span>
            <span className="block text-xs text-gray-400 mt-1">
              {g.isMandatory ? t('choices.required') : t('choices.optional')}
              {g.maxAllowed > 0 && ` · ${t('choices.max')} ${g.maxAllowed}`} · {t('choices.usedBy', { count: g.itemCount })}
            </span>
          </button>
        ))}
        {!groups.length && <p className="text-gray-400 col-span-full py-8 text-center">{t('menuEditor.empty')}</p>}
      </div>
      {editing && <GroupDialog row={editing} onClose={() => setEditing(null)} onSaved={done} />}
    </div>
  );
}

function GroupDialog({ row, onClose, onSaved }: { row: any; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const { data: allItems = [] } = useQuery({ queryKey: ['menu-items-all'], queryFn: () => menuApi.items(undefined, true) });
  const [itemIds, setItemIds] = useState<number[]>(() => String(row.itemIds || '').split(',').filter(Boolean).map(Number));
  const [q, setQ] = useState('');
  const [f, setF] = useState({
    namePrimary: row.namePrimary || '', nameSecondary: row.nameSecondary || '', nameAr: row.nameAr || '', nameRu: row.nameRu || '',
    isMandatory: !!row.isMandatory, maxAllowed: String(row.maxAllowed ?? 0), isActive: row.isActive !== false,
  });
  const [opts, setOpts] = useState<any[]>((row.options || []).filter((o: any) => o.isActive).map((o: any) => ({ ...o, extraPrice: String(o.extraPrice) })).concat(row.id ? [] : [blankOpt()]));
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const setOpt = (i: number, k: string, v: any) => setOpts((p) => p.map((o, j) => (j === i ? { ...o, [k]: v } : o)));

  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, itemIds, maxAllowed: Number(f.maxAllowed) || 0, options: opts.filter((o) => o.namePrimary.trim()).map((o) => ({ ...o, icon: o.icon || null, extraPrice: Number(String(o.extraPrice).replace(',', '.')) || 0 })) };
      return row.id ? menuApi.updateChoiceGroup(row.id, body) : menuApi.createChoiceGroup(body);
    },
    onSuccess: () => { toast.success(t('menuEditor.saved')); onSaved(); },
    onError: (e: any) => toast.error(t(`menuEditor.err.${e?.response?.data?.code}`, { defaultValue: t('menuEditor.err.generic') })),
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 w-full sm:max-w-2xl max-h-[100dvh] sm:max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-3 sm:p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{row.id ? f.namePrimary : t('choices.newGroup')}</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <div><span className={label}>{t('menuEditor.nameHe')}</span><input className={field} dir="rtl" value={f.namePrimary} onChange={(e) => set('namePrimary', e.target.value)} /></div>
          <div><span className={label}>{t('menuEditor.nameEn')}</span><input className={field} dir="ltr" value={f.nameSecondary} onChange={(e) => set('nameSecondary', e.target.value)} /></div>
          <div><span className={label}>{t('menuEditor.nameAr')}</span><input className={field} dir="rtl" value={f.nameAr} onChange={(e) => set('nameAr', e.target.value)} /></div>
          <div><span className={label}>{t('menuEditor.nameRu')}</span><input className={field} dir="ltr" value={f.nameRu} onChange={(e) => set('nameRu', e.target.value)} /></div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3 items-end">
          <label className="flex items-center gap-3 min-h-[44px] text-gray-800 dark:text-gray-100">
            <input type="checkbox" className="w-5 h-5" checked={f.isMandatory} onChange={(e) => set('isMandatory', e.target.checked)} /> {t('choices.mandatory')}
          </label>
          <div><span className={label}>{t('choices.maxAllowed')}</span>
            <NumInput className={field} dir="ltr" integer value={f.maxAllowed} onChange={(e) => set('maxAllowed', e.target.value.replace(/\D/g, ''))} /></div>
        </div>

        <div className="space-y-2">
          <span className={label}>{t('choices.options')}</span>
          {opts.map((o, i) => (
            <div key={o.id ?? `n${i}`} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-start p-2 rounded-xl bg-gray-50 dark:bg-gray-900/40">
              <OptionPicture query={o.nameSecondary || o.namePrimary} value={o} onChange={(v) => setOpts((p) => p.map((x, j) => (j === i ? { ...x, ...v } : x)))} />
              <div className="flex-1 min-w-0 grid grid-cols-2 sm:grid-cols-[1fr_1fr_1fr_1fr_5rem_auto] gap-2 items-center">
              <input className={`${field} col-span-2 sm:col-span-1`} dir="rtl" placeholder={t('menuEditor.nameHe')} value={o.namePrimary} onChange={(e) => setOpt(i, 'namePrimary', e.target.value)} />
              <input className={`${field} col-span-2 sm:col-span-1`} dir="ltr" placeholder={t('menuEditor.nameEn')} value={o.nameSecondary || ''} onChange={(e) => setOpt(i, 'nameSecondary', e.target.value)} />
              <input className={`${field} col-span-2 sm:col-span-1`} dir="rtl" placeholder={t('menuEditor.nameAr')} value={o.nameAr || ''} onChange={(e) => setOpt(i, 'nameAr', e.target.value)} />
              <input className={`${field} col-span-2 sm:col-span-1`} dir="ltr" placeholder={t('menuEditor.nameRu')} value={o.nameRu || ''} onChange={(e) => setOpt(i, 'nameRu', e.target.value)} />
              <NumInput className={field} dir="ltr" inputMode="decimal" aria-label={t('choices.extraPrice')} placeholder="+₪" value={o.extraPrice} onChange={(e) => setOpt(i, 'extraPrice', e.target.value)} />
              <button type="button" aria-label={t('common.delete')} onClick={() => setOpts((p) => p.filter((_, j) => j !== i))} className="w-11 h-11 justify-self-end flex items-center justify-center text-red-600"><Trash2 className="w-5 h-5" strokeWidth={1.75} /></button>
              <div className="col-span-full grid grid-cols-2 sm:grid-cols-3 gap-2 items-end rounded-xl border border-dashed border-gray-300 dark:border-gray-600 p-2">
                <p className="col-span-full text-xs font-semibold text-gray-500 dark:text-gray-400">🍕 {t('choices.pizzaFields')}</p>
                <div><span className="block text-xs text-gray-500 mb-1">{t('choices.priceHalf')}</span><NumInput className={field} dir="ltr" inputMode="decimal" placeholder="₪" value={o.priceHalf ?? ''} onChange={(e) => setOpt(i, 'priceHalf', e.target.value)} /></div>
                <div><span className="block text-xs text-gray-500 mb-1">{t('choices.priceQuarter')}</span><NumInput className={field} dir="ltr" inputMode="decimal" placeholder="₪" value={o.priceQuarter ?? ''} onChange={(e) => setOpt(i, 'priceQuarter', e.target.value)} /></div>
                <div className="col-span-2 sm:col-span-1"><span className="block text-xs text-gray-500 mb-1">{t('choices.topping')}</span>
                  <select className={field} value={o.topping || ''} onChange={(e) => setOpt(i, 'topping', e.target.value)}>
                    <option value="">{t('choices.toppingAuto')}</option>{TOPPINGS.map((k) => <option key={k} value={k}>{t(`choices.toppings.${k}`)}</option>)}
                  </select></div>
              </div>
              <div className="col-span-full"><PrinterPicker value={parseIds(o.functionIds)} onChange={(v) => setOpt(i, 'functionIds', v)} followLabel={t('printers.followItem')} /></div>
              </div>
            </div>
          ))}
          <button type="button" onClick={() => setOpts((p) => [...p, blankOpt()])} className="min-h-[44px] px-4 rounded-xl border border-dashed border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 flex items-center gap-2">
            <Plus className="w-4 h-4" strokeWidth={2} /> {t('choices.addOption')}
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className={label}>{t('choices.itemsUsing')} ({itemIds.length})</span>
            <input className="min-h-[36px] w-40 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-2 text-sm" placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="max-h-56 overflow-y-auto rounded-xl border border-gray-200 dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-700">
            {allItems.filter((it: any) => !q || [it.namePrimary, it.nameSecondary, it.nameAr, it.nameRu].some((n) => (n || '').toLowerCase().includes(q.toLowerCase()))).map((it: any) => (
              <label key={it.id} className="flex items-center gap-3 px-3 min-h-[40px] text-sm text-gray-800 dark:text-gray-100">
                <input type="checkbox" className="w-4 h-4" checked={itemIds.includes(it.id)}
                  onChange={() => setItemIds((p) => p.includes(it.id) ? p.filter((x) => x !== it.id) : [...p, it.id])} />
                {localName(it, i18n.language)}
              </label>
            ))}
          </div>
        </div>

        {row.id && <label className="flex items-center gap-3 min-h-[44px] text-gray-800 dark:text-gray-100">
          <input type="checkbox" className="w-5 h-5" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} /> {t('menuEditor.visible')}
        </label>}

        <div className="flex gap-2 pt-1 sticky bottom-0 bg-white dark:bg-gray-800 py-2 -mb-2">
          <button onClick={onClose} className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('common.cancel')}</button>
          <button onClick={() => save.mutate()} disabled={save.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
        </div>
      </div>
    </div>
  );
}
