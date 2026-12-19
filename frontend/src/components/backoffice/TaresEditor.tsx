import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { taresApi, type Tare, type TareMode } from '@/api';
import NumInput from '@/components/common/NumInput';

const inp = 'min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';

type Draft = { id: number; name: string; tareKg: string; price: string; isActive: boolean };
const toDraft = (x: Tare): Draft => ({ id: x.id, name: x.name, tareKg: String(x.tareKg), price: String(x.price), isActive: x.isActive });
const same = (d: Draft, x: Tare) => d.name === x.name && Number(d.tareKg) === x.tareKg && Number(d.price) === x.price && d.isActive === x.isActive;

/** Packages (tares) of items sold by weight, and how the package is taken off the order. */
export default function TaresEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['tares', 'all'], queryFn: () => taresApi.list(true) });
  const [rows, setRows] = useState<Draft[]>([]);
  const [nu, setNu] = useState({ name: '', tareKg: '', price: '' });
  useEffect(() => { if (data) setRows(data.tares.map(toDraft)); }, [data]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['tares'] }); };
  const fail = (e: any) => toast.error(e?.response?.data?.code === 'DUPLICATE_NAME' ? t('tares.duplicate') : e?.response?.data?.code === 'BAD_TARE' ? t('tares.bad') : t('common.error'));
  const mode = data?.mode ?? 'weight';
  const enabled = !!data?.enabled;
  const saveEnabled = useMutation({ mutationFn: (v: boolean) => taresApi.saveEnabled(v), onSuccess: refresh, onError: fail });
  const saveMode = useMutation({ mutationFn: (m: TareMode) => taresApi.saveMode(m), onSuccess: () => { toast.success(t('common.save')); refresh(); }, onError: fail });
  const add = useMutation({
    mutationFn: () => taresApi.create({ name: nu.name.trim(), tareKg: Number(nu.tareKg) || 0, price: Number(nu.price) || 0 }),
    onSuccess: () => { setNu({ name: '', tareKg: '', price: '' }); refresh(); }, onError: fail,
  });
  const save = useMutation({
    mutationFn: (d: Draft) => taresApi.update(d.id, { name: d.name.trim(), tareKg: Number(d.tareKg) || 0, price: Number(d.price) || 0, isActive: d.isActive }),
    onSuccess: () => { toast.success(t('common.save')); refresh(); }, onError: fail,
  });
  const del = useMutation({ mutationFn: (id: number) => taresApi.remove(id), onSuccess: refresh, onError: fail });
  const set = (id: number, patch: Partial<Draft>) => setRows((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const canAdd = nu.name.trim() && ((Number(nu.tareKg) || 0) > 0 || (Number(nu.price) || 0) > 0) && !add.isPending;
  const modeBtn = (m: TareMode) => `text-start p-3 rounded-xl border-2 ${mode === m ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : 'border-gray-200 dark:border-gray-600'}`;

  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-4 max-w-xl">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('tares.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('tares.help')}</p>

      <button type="button" role="switch" aria-checked={enabled} disabled={!data || saveEnabled.isPending} onClick={() => saveEnabled.mutate(!enabled)}
        className="w-full flex items-center justify-between gap-3 min-h-[52px] px-4 rounded-xl border-2 border-gray-200 dark:border-gray-600 text-start">
        <span>
          <span className="block font-semibold text-gray-900 dark:text-gray-100">{t('tares.enabled')}</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400">{enabled ? t('tares.enabledOn') : t('tares.enabledOff')}</span>
        </span>
        <span className={`relative w-12 h-7 rounded-full flex-shrink-0 transition-colors ${enabled ? 'bg-brand-600' : 'bg-gray-300 dark:bg-gray-600'}`}>
          <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${enabled ? 'start-[1.375rem]' : 'start-0.5'}`} />
        </span>
      </button>

      {enabled && <>
      <div>
        <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('tares.mode')}</div>
        <div className="grid sm:grid-cols-2 gap-2">
          {(['price', 'weight'] as TareMode[]).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} disabled={saveMode.isPending} onClick={() => mode !== m && saveMode.mutate(m)} className={modeBtn(m)}>
              <span className="block font-semibold text-gray-900 dark:text-gray-100">{t(`tares.mode_${m}`)}</span>
              <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{t(`tares.mode_${m}_help`)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_10.5rem] gap-2 text-xs font-medium text-gray-500 dark:text-gray-400">
          <span className="px-3 text-start">{t('tares.name')}</span><span className="px-3 text-left">{t('tares.weightKg')}</span><span className="px-3 text-left">{t('tares.price')}</span><span />
        </div>
        {rows.map((r) => {
          const orig = data?.tares.find((x) => x.id === r.id);
          const dirty = !!orig && !same(r, orig);
          return (
            <div key={r.id} className={`grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_10.5rem] gap-2 items-center ${r.isActive ? '' : 'opacity-60'}`}>
              <input className={`${inp} min-w-0`} value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} maxLength={60} />
              <NumInput inputMode="decimal" dir="ltr" className={`${inp} w-full`} value={r.tareKg} onChange={(e) => set(r.id, { tareKg: e.target.value })} />
              <NumInput inputMode="decimal" dir="ltr" className={`${inp} w-full`} value={r.price} onChange={(e) => set(r.id, { price: e.target.value })} />
              <div className="flex gap-1 justify-end">
                <button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate(r)} className="min-h-[44px] px-3 rounded-xl bg-brand-600 text-white font-semibold disabled:opacity-30">{t('common.save')}</button>
                <button type="button" title={r.isActive ? t('tares.hide') : t('tares.show')} aria-label={r.isActive ? t('tares.hide') : t('tares.show')} onClick={() => save.mutate({ ...r, isActive: !r.isActive })} className="min-h-[44px] min-w-[44px] rounded-xl text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700">{r.isActive ? '👁' : '🚫'}</button>
                <button type="button" title={t('common.delete')} aria-label={t('common.delete')} onClick={() => window.confirm(t('tares.deleteConfirm', { name: r.name })) && del.mutate(r.id)} className="min-h-[44px] min-w-[44px] rounded-xl text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20">🗑</button>
              </div>
            </div>
          );
        })}
        {data && !rows.length && <p className="text-sm text-gray-500 dark:text-gray-400 px-1">{t('tares.empty')}</p>}
        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_10.5rem] gap-2 items-center pt-2 border-t border-gray-100 dark:border-gray-700">
          <input className={`${inp} min-w-0`} placeholder={t('tares.namePh')} value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} maxLength={60} />
          <NumInput inputMode="decimal" dir="ltr" className={`${inp} w-full`} placeholder="0.050" value={nu.tareKg} onChange={(e) => setNu({ ...nu, tareKg: e.target.value })} />
          <NumInput inputMode="decimal" dir="ltr" className={`${inp} w-full`} placeholder="0.00" value={nu.price} onChange={(e) => setNu({ ...nu, price: e.target.value })} />
          <button type="button" disabled={!canAdd} onClick={() => add.mutate()} className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white font-semibold disabled:opacity-50 justify-self-end">{t('tares.add')}</button>
        </div>
      </div>
      </>}
    </div>
  );
}
