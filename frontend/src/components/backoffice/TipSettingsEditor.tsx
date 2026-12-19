import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { settingsApi, vatApi } from '@/api';
import type { TipSettings, UserRole } from '@imenu25/shared';
import NumInput from '@/components/common/NumInput';
import TouchDateTime from '@/components/common/TouchDateTime';
import QuickNotesEditor from '@/components/backoffice/QuickNotesEditor';
import TaresEditor from '@/components/backoffice/TaresEditor';

const ROLES: UserRole[] = ['waiter', 'cashier', 'kitchen', 'manager', 'admin'];

/** How tips are shared: the waiter of the order keeps a part, the rest is a pool for the chosen roles who worked in the period. */
/** VAT rate history: a date and a percent; the rate of an order is the latest one that started on or before the day. */
function VatRates() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['vat'], queryFn: vatApi.list });
  const [from, setFrom] = useState(''); const [pct, setPct] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['vat'] });
  const add = useMutation({ mutationFn: () => vatApi.add(from, Number(pct)), onSuccess: () => { setFrom(''); setPct(''); refresh(); toast.success(t('common.save')); }, onError: () => toast.error(t('common.error')) });
  const del = useMutation({ mutationFn: (id: number) => vatApi.remove(id), onSuccess: refresh, onError: () => toast.error(t('common.error')) });
  const inp = 'min-h-[44px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100';
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-xl">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('vatRates.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('vatRates.help')}</p>
      {data && <p className="text-sm font-semibold text-brand-700 dark:text-brand-300">{t('vatRates.current', { pct: data.current })}</p>}
      {data?.rates.map((r) => (
        <div key={r.id} className="flex items-center gap-3">
          <span dir="ltr" className="w-32 text-gray-800 dark:text-gray-100">{r.effectiveFrom}</span>
          <span dir="ltr" className="w-20 font-semibold text-gray-800 dark:text-gray-100">{r.percent}%</span>
          <button type="button" title={t('common.delete')} aria-label={t('common.delete')} onClick={() => window.confirm(t('vatRates.deleteConfirm')) && del.mutate(r.id)} className="min-h-[44px] min-w-[44px] rounded-xl text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20">🗑</button>
        </div>
      ))}
      <div className="flex gap-2 items-center flex-wrap">
        <TouchDateTime withTime={false} className={inp} value={from} onChange={setFrom} />
        <NumInput className={`${inp} w-24`} dir="ltr" inputMode="decimal" placeholder="%" value={pct} onChange={(e) => setPct(e.target.value)} />
        <button type="button" disabled={!from || pct === '' || add.isPending} onClick={() => add.mutate()} className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white font-semibold disabled:opacity-50">{t('vatRates.add')}</button>
      </div>
    </div>
  );
}

/** The tip buttons of the Pay window (imported from the old system's tips_values table when present). */
function TipButtons() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['tip-values'], queryFn: settingsApi.tipValues });
  const [list, setList] = useState<{ type: 'percent' | 'fixed'; value: string }[]>([]);
  useEffect(() => { if (data) setList(data.map((v) => ({ type: v.type, value: String(v.value) }))); }, [data]);
  const save = useMutation({
    mutationFn: () => settingsApi.saveTipValues(list.map((v) => ({ type: v.type, value: Number(v.value) })).filter((v) => v.value > 0)),
    onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['tip-values'] }); },
    onError: () => toast.error(t('common.error')),
  });
  const set = (i: number, patch: any) => setList((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-xl">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('tipSplit.buttons')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('tipSplit.buttonsHelp')}</p>
      {list.map((v, i) => (
        <div key={i} className="flex gap-2 items-center">
          <div className="flex rounded-xl overflow-hidden border border-gray-300 dark:border-gray-600">
            {(['percent', 'fixed'] as const).map((k) => <button key={k} type="button" onClick={() => set(i, { type: k })} className={`w-12 min-h-[44px] font-bold ${v.type === k ? 'bg-brand-500 text-white' : 'text-gray-800 dark:text-gray-100'}`}>{k === 'percent' ? '%' : '₪'}</button>)}
          </div>
          <NumInput inputMode="decimal" value={v.value} onChange={(e) => set(i, { value: e.target.value })} className="w-28 min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3 text-lg" />
          <button type="button" onClick={() => setList((p) => p.filter((_, j) => j !== i))} aria-label={t('common.delete')} className="w-11 h-11 text-red-600 text-xl">✕</button>
        </div>
      ))}
      <div className="flex gap-2">
        {list.length < 8 && <button type="button" onClick={() => setList((p) => [...p, { type: 'percent', value: '' }])} className="min-h-[44px] px-4 rounded-xl border border-dashed border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200">+ {t('tipSplit.addButton')}</button>}
        <button onClick={() => save.mutate()} disabled={save.isPending} className="min-h-[44px] px-6 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
      </div>
    </div>
  );
}

const ROUND_STEPS = [0.01, 0.1, 0.5, 1];
function RoundingSetting() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['rounding'], queryFn: settingsApi.rounding });
  const save = useMutation({
    mutationFn: (step: number) => settingsApi.saveRounding(step),
    onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['rounding'] }); },
    onError: () => toast.error(t('common.error')),
  });
  const cur = data?.step ?? 0.01;
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-xl">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('rounding.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('rounding.help')}</p>
      <div className="flex flex-wrap gap-2">
        {ROUND_STEPS.map((v) => (
          <button key={v} type="button" aria-pressed={cur === v} disabled={save.isPending} onClick={() => save.mutate(v)}
            className={`min-h-[48px] min-w-[84px] px-4 rounded-xl border-2 font-semibold ${cur === v ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>
            {v === 0.01 ? t('rounding.none') : v === 1 ? '1.00' : v.toFixed(2)}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function TipSettingsEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['tip-settings'], queryFn: settingsApi.tips });
  const [f, setF] = useState<TipSettings>({ serverPercent: 100, poolRoles: [], poolMethod: 'hours' });
  useEffect(() => { if (data) setF(data); }, [data]);
  const save = useMutation({
    mutationFn: () => settingsApi.saveTips(f),
    onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['tip-settings'] }); },
    onError: () => toast.error(t('common.error')),
  });
  const toggle = (r: UserRole) => setF({ ...f, poolRoles: f.poolRoles.includes(r) ? f.poolRoles.filter((x) => x !== r) : [...f.poolRoles, r] });
  const pool = Math.round((100 - f.serverPercent) * 100) / 100;

  return (
    <div className="space-y-4">
    <TipButtons />
    <RoundingSetting />
    <TaresEditor />
    <QuickNotesEditor />
    <VatRates />
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-4 max-w-xl">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('tipSplit.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('tipSplit.help')}</p>
      <div>
        <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('tipSplit.serverPercent')}</label>
        <div className="flex items-center gap-3">
          <NumInput inputMode="decimal" min="0" max="100" value={f.serverPercent} onChange={(e) => setF({ ...f, serverPercent: Math.min(100, Math.max(0, Number(e.target.value))) })}
            className="w-28 min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3 text-lg" />
          <span className="text-gray-700 dark:text-gray-200">% · {t('tipSplit.poolShare')}: <strong>{pool}%</strong></span>
        </div>
      </div>
      <div>
        <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('tipSplit.poolRoles')}</div>
        <div className="flex flex-wrap gap-2">
          {ROLES.map((r) => (
            <button key={r} type="button" aria-pressed={f.poolRoles.includes(r)} onClick={() => toggle(r)}
              className={`min-h-[44px] px-4 rounded-xl border font-semibold ${f.poolRoles.includes(r) ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(`roles.${r}`)}</button>
          ))}
        </div>
      </div>
      <div>
        <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('tipSplit.method')}</div>
        <div className="flex gap-2">
          {(['hours', 'equal'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={f.poolMethod === m} onClick={() => setF({ ...f, poolMethod: m })}
              className={`min-h-[44px] px-4 rounded-xl border font-semibold ${f.poolMethod === m ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(`tipSplit.${m}`)}</button>
          ))}
        </div>
      </div>
      {f.poolRoles.length === 0 && pool > 0 && <p className="text-sm text-amber-700 dark:text-amber-400">{t('tipSplit.noRoles')}</p>}
      <button onClick={() => save.mutate()} disabled={save.isPending} className="min-h-[48px] px-6 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
    </div>
    </div>
  );
}
