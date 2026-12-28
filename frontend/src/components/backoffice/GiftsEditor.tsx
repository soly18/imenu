import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { compApi } from '@/api';
import NumInput from '@/components/common/NumInput';

const chip = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`;

/** Back Office → Gifts: what a teller may give without a manager, and the report of everything given. */
export default function GiftsEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [days, setDays] = useState(30);
  const st = useQuery({ queryKey: ['comp-settings'], queryFn: compApi.settings });
  const rep = useQuery({ queryKey: ['comp-report', days], queryFn: () => compApi.report(days) });
  const [limit, setLimit] = useState<string | null>(null);
  const shown = limit ?? String(st.data?.limit ?? '');
  const save = async () => { try { await compApi.setLimit(Number(shown)); toast.success(t('card.saved')); setLimit(null); qc.invalidateQueries({ queryKey: ['comp-settings'] }); } catch { toast.error(t('common.error')); } };
  const R = rep.data;
  const row = 'flex justify-between py-1 border-b border-gray-100 dark:border-gray-700 text-sm';
  return (
    <div className="space-y-5 text-gray-900 dark:text-gray-100">
      <section className="rounded-2xl border border-gray-200 dark:border-gray-700 p-4 space-y-2">
        <div className="font-bold">{t('comp.limitTitle')}</div>
        <p className="text-sm text-gray-500">{t('comp.limitHelp')}</p>
        <div className="flex gap-2 items-center max-w-xs"><NumInput className="w-full min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl text-center" dir="ltr" label={t('comp.limitTitle')} value={shown} onChange={(e) => setLimit(e.target.value)} />
          <button type="button" disabled={limit == null} className="min-h-[48px] px-5 rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={save}>{t('common.save', { defaultValue: 'Save' })}</button></div>
      </section>
      <section className="rounded-2xl border border-gray-200 dark:border-gray-700 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2"><div className="font-bold flex-1">{t('comp.report')}</div>{[7, 30, 90].map((d) => <button key={d} type="button" className={chip(days === d)} onClick={() => setDays(d)}>{d} {t('comp.days')}</button>)}</div>
        {R && <>
          <div className="text-lg font-bold">{R.count} · ₪{R.total.toFixed(2)}</div>
          <div className="grid md:grid-cols-2 gap-4">
            <div><div className="text-xs font-bold uppercase text-gray-500 mb-1">{t('comp.byReason')}</div>{R.byReason.map((x) => <div key={x.reason} className={row}><span>{t(`comp.reasons.${x.reason}`, { defaultValue: x.reason })} ({x.n})</span><span dir="ltr">₪{x.v.toFixed(2)}</span></div>)}</div>
            <div><div className="text-xs font-bold uppercase text-gray-500 mb-1">{t('comp.byTeller')}</div>{R.byEmployee.map((x) => <div key={x.name} className={row}><span>{x.name} ({x.n})</span><span dir="ltr">₪{x.v.toFixed(2)}</span></div>)}</div>
          </div>
          <div><div className="text-xs font-bold uppercase text-gray-500 mb-1">{t('comp.latest')}</div>
            {R.rows.map((x) => <div key={x.id} className={row}><span>{new Date(x.at).toLocaleDateString()} · {t(`comp.kinds.${x.kind}`, { defaultValue: x.kind })} · {t(`comp.reasons.${x.reason}`, { defaultValue: x.reason })} · {x.employee}{x.mgr ? ' ✔' : ''}{x.phone ? ` · ${x.phone}` : ''}</span><span dir="ltr">₪{x.value.toFixed(2)}</span></div>)}</div>
        </>}
      </section>
    </div>
  );
}
