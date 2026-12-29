import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { recipesApi, salesApi } from '@/api';

const chip = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold text-sm whitespace-nowrap ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
const card = 'bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-4';
const money = (n: number) => `₪${n.toLocaleString('en', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const money2 = (n: number) => `₪${n.toFixed(2)}`;
type Sort = 'profit' | 'qty' | 'margin' | 'revenue';

/** What was sold and what it earned: revenue, recipe cost and gross profit, by dish and by day. */
export default function ProfitPanel({ goRecipes }: { goRecipes: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [days, setDays] = useState(7);
  const [sort, setSort] = useState<Sort>('profit');
  const q = useQuery({ queryKey: ['sales-report', days], queryFn: () => salesApi.report(days) });
  const target = useQuery({ queryKey: ['rec-dishes'], queryFn: recipesApi.dishes }).data?.target ?? 30;
  const refresh = () => qc.invalidateQueries({ queryKey: ['sales-report'] });
  const demo = useMutation({ mutationFn: salesApi.demo, onSuccess: () => { refresh(); toast.success(t('profit.demoLoaded')); }, onError: (e: any) => toast.error(e?.response?.data?.code === 'NO_RECIPES' ? t('profit.needRecipes') : e?.response?.data?.code === 'NOT_EMPTY' ? t('profit.demoNotEmpty') : t('common.error')) });
  const clear = useMutation({ mutationFn: salesApi.clearDemo, onSuccess: refresh, onError: () => toast.error(t('common.error')) });
  const r = q.data; const tt = r?.totals;
  const dishes = [...(r?.dishes ?? [])].sort((a, b) => sort === 'qty' ? b.qty - a.qty : sort === 'revenue' ? b.revenue - a.revenue : sort === 'margin' ? (a.foodCostPct ?? 999) - (b.foodCostPct ?? 999) : (b.profit ?? -1e9) - (a.profit ?? -1e9));
  const maxDay = Math.max(1, ...(r?.daily ?? []).map((d) => d.revenue));
  const fcColor = (p: number | null) => (p === null ? 'text-gray-500' : p <= target ? 'text-green-600' : p <= target + 5 ? 'text-amber-600' : 'text-red-600');
  const empty = !!r && r.totals.revenue === 0;
  return (
    <div className="space-y-3">
      <div className="flex gap-2 overflow-x-auto pb-1">{[[1, 'today'], [7, 'days7'], [30, 'days30'], [90, 'days90']].map(([d, k]) => <button key={d} type="button" className={chip(days === d)} onClick={() => setDays(d as number)}>{t(`profit.${k}`)}</button>)}</div>
      {empty && <div className={`${card} space-y-3`}>
        <div className="text-gray-700 dark:text-gray-200">{t('profit.emptyHelp')}</div>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={demo.isPending} className="min-h-[48px] px-5 rounded-xl bg-amber-500 text-white font-bold disabled:opacity-50" onClick={() => demo.mutate()}>✨ {t('profit.loadDemo')}</button></div>
      </div>}
      {r && !empty && tt && <>
        {r.sample && <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 dark:bg-amber-900/20 px-4 py-2 flex flex-wrap items-center gap-3 text-sm font-semibold text-amber-900 dark:text-amber-200"><span className="flex-1">✨ {t('profit.sampleBanner')}</span><button type="button" className="min-h-[44px] px-4 rounded-xl border-2 border-amber-400" onClick={() => clear.mutate()}>{t('profit.clearSample')}</button></div>}
        <div className={`${card} grid grid-cols-2 sm:grid-cols-4 gap-3 text-center`}>
          <div><div className="text-xs text-gray-500">{t('profit.revenue')}</div><div className="text-2xl font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{money(tt.revenue)}</div></div>
          <div><div className="text-xs text-gray-500">{t('profit.cost')}</div><div className="text-2xl font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{money(tt.cost)}</div></div>
          <div><div className="text-xs text-gray-500">{t('profit.grossProfit')}</div><div className="text-2xl font-extrabold text-green-600" dir="ltr">{money(tt.profit)}</div></div>
          <div><div className="text-xs text-gray-500">{t('rec.foodCost')}</div><div className={`text-2xl font-extrabold ${fcColor(tt.foodCostPct)}`} dir="ltr">{tt.foodCostPct === null ? '—' : `${tt.foodCostPct}%`}</div></div>
        </div>
        {tt.coveragePct !== null && tt.coveragePct < 100 && <button type="button" className="w-full text-start rounded-2xl border-2 border-amber-300 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-900 dark:text-amber-200" onClick={goRecipes}>
          <span className="font-bold">⚠ {t('profit.coverage', { pct: tt.coveragePct })}</span> {t('profit.coverageHelp', { amount: money(tt.noRecipeRevenue) })} <span className="font-bold underline">{t('profit.addRecipes')}</span></button>}
        <div className="flex gap-2 overflow-x-auto pb-1">{(['profit', 'qty', 'revenue', 'margin'] as Sort[]).map((k) => <button key={k} type="button" className={chip(sort === k)} onClick={() => setSort(k)}>{t(`profit.sort.${k}`)}</button>)}</div>
        <div className="space-y-2">{dishes.map((d) => <div key={d.id} className={`${card} !p-3 flex items-center gap-3`}>
          <div className="flex-1 min-w-0"><div className="font-bold text-gray-900 dark:text-gray-100 truncate">{d.name}</div><div className="text-xs text-gray-500" dir="ltr">{d.qty} × · {t('profit.revenue')} {money(d.revenue)}{d.cost !== null ? ` · ${t('profit.cost')} ${money(d.cost)}` : ''}</div></div>
          {d.noRecipe ? <button type="button" className="px-3 py-1 rounded-full text-xs font-bold bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 min-h-[36px]" onClick={goRecipes}>＋ {t('rec.addRecipe')}</button> : <>
            <div className="text-end"><div className="font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{money2(d.profit ?? 0)}</div><div className={`text-xs font-bold ${fcColor(d.foodCostPct)}`} dir="ltr">{d.foodCostPct}%</div></div></>}
        </div>)}</div>
        <div className={`${card} space-y-2`}><div className="font-bold text-gray-700 dark:text-gray-200">{t('profit.byDay')}</div>
          {r.daily.map((d) => <div key={d.day} className="flex items-center gap-3 text-sm"><span className="w-24 text-gray-500" dir="ltr">{d.day.slice(5)}</span><div className="flex-1 h-5 rounded bg-gray-100 dark:bg-gray-900 overflow-hidden"><div className="h-full bg-brand-500" style={{ width: `${(d.revenue / maxDay) * 100}%` }} /></div><span className="w-28 text-end font-semibold text-gray-900 dark:text-gray-100" dir="ltr">{money(d.revenue)} · {money(d.profit)}</span></div>)}
        </div>
      </>}
    </div>);
}
