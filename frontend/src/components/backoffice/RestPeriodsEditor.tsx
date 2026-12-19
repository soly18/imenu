import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { attendanceApi, type RestPeriod } from '@/api';
import { inp, card } from './EmployeesEditor';

const pad = (n: number) => String(n).padStart(2, '0');
const toLocal = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const day = (iso: string, lng: string) => new Date(iso).toLocaleDateString(lng, { weekday: 'short', day: '2-digit', month: '2-digit' });

function Row({ r, onChanged }: { r: RestPeriod; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const [s, setS] = useState(toLocal(r.startsAt)), [e, setE] = useState(toLocal(r.endsAt)), [label, setLabel] = useState(r.label ?? '');
  useEffect(() => { setS(toLocal(r.startsAt)); setE(toLocal(r.endsAt)); setLabel(r.label ?? ''); }, [r]);
  const dirty = s !== toLocal(r.startsAt) || e !== toLocal(r.endsAt) || label !== (r.label ?? '');
  const save = useMutation({
    mutationFn: () => attendanceApi.updateRest(r.id, { kind: r.kind, label, startsAt: new Date(s).toISOString(), endsAt: new Date(e).toISOString() }),
    onSuccess: () => { toast.success(t('common.save')); onChanged(); }, onError: () => toast.error(t('att.badTimes')),
  });
  const del = useMutation({ mutationFn: () => attendanceApi.deleteRest(r.id), onSuccess: onChanged });
  return (
    <div className="flex flex-wrap items-center gap-2 py-2 border-b border-gray-100 dark:border-gray-700 last:border-0">
      <div className="w-28 text-sm font-semibold text-gray-900 dark:text-gray-100">{day(r.startsAt, i18n.language)}<div className="text-xs font-normal text-gray-500">{r.kind === 'holiday' ? t('att.holiday') : t('att.shabbat')}</div></div>
      <input type="datetime-local" className={`${inp} !w-auto`} value={s} onChange={(x) => setS(x.target.value)} aria-label={t('att.starts')} />
      <span className="text-gray-400">→</span>
      <input type="datetime-local" className={`${inp} !w-auto`} value={e} onChange={(x) => setE(x.target.value)} aria-label={t('att.ends')} />
      {r.kind === 'holiday' && <input className={`${inp} !w-40`} value={label} placeholder={t('att.holidayName')} onChange={(x) => setLabel(x.target.value)} />}
      <button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()} className="min-h-[44px] px-3 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-30">{t('common.save')}</button>
      <button type="button" onClick={() => { if (window.confirm(t('att.deleteRestAsk'))) del.mutate(); }} className="min-h-[44px] px-2 text-red-600" aria-label={t('common.delete')}>🗑</button>
    </div>
  );
}

/** Shabbat (and holiday) periods: the pay rules treat every hour inside one as a rest-day hour. */
export default function RestPeriodsEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [year, setYear] = useState(new Date().getFullYear());
  const [adding, setAdding] = useState(false);
  const [nu, setNu] = useState({ s: '', e: '', label: '' });
  const { data = [] } = useQuery({ queryKey: ['rest', year], queryFn: () => attendanceApi.restPeriods(year) });
  const st = useQuery({ queryKey: ['pay-settings'], queryFn: attendanceApi.settings });
  const refresh = () => qc.invalidateQueries({ queryKey: ['rest'] });
  const gen = useMutation({
    mutationFn: (overwrite: boolean) => attendanceApi.generateRest(year, overwrite),
    onSuccess: (r) => { toast.success(t('att.generated', { added: r.added, kept: r.kept })); refresh(); }, onError: () => toast.error(t('common.error')),
  });
  const add = useMutation({
    mutationFn: () => attendanceApi.addRest({ kind: 'holiday', label: nu.label, startsAt: new Date(nu.s).toISOString(), endsAt: new Date(nu.e).toISOString() }),
    onSuccess: () => { setNu({ s: '', e: '', label: '' }); setAdding(false); refresh(); }, onError: (e: any) => toast.error(e?.response?.data?.code === 'DUPLICATE' ? t('att.duplicate') : t('att.badTimes')),
  });
  const shab = data.filter((x) => x.kind === 'shabbat').length;
  return (
    <div className="space-y-3">
      <div className={card}>
        <p className="text-sm text-gray-600 dark:text-gray-300">{t('att.restHelp')}</p>
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <div className="flex items-center gap-1">
            <button type="button" className="min-h-[44px] min-w-[44px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100" onClick={() => setYear(year - 1)}>‹</button>
            <span className="px-3 font-bold text-gray-900 dark:text-gray-100 tabular-nums">{year}</span>
            <button type="button" className="min-h-[44px] min-w-[44px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100" onClick={() => setYear(year + 1)}>›</button>
          </div>
          <button type="button" disabled={gen.isPending} onClick={() => gen.mutate(false)} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('att.generate', { year })}</button>
          {shab > 0 && <button type="button" disabled={gen.isPending} onClick={() => { if (window.confirm(t('att.regenAsk'))) gen.mutate(true); }} className="min-h-[44px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100">{t('att.regen')}</button>}
          <button type="button" onClick={() => setAdding((a) => !a)} className="min-h-[44px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100">+ {t('att.addHoliday')}</button>
        </div>
        {st.data && <p className="text-xs text-gray-500 mt-2">{t('att.genInfo', { city: t(`att.cities.${st.data.city}`), candle: st.data.candleMinutes, havdalah: st.data.havdalahMinutes })}</p>}
        {adding && (
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <input className={`${inp} !w-44`} placeholder={t('att.holidayName')} value={nu.label} onChange={(x) => setNu({ ...nu, label: x.target.value })} />
            <input type="datetime-local" className={`${inp} !w-auto`} value={nu.s} onChange={(x) => setNu({ ...nu, s: x.target.value })} />
            <span className="text-gray-400">→</span>
            <input type="datetime-local" className={`${inp} !w-auto`} value={nu.e} onChange={(x) => setNu({ ...nu, e: x.target.value })} />
            <button type="button" disabled={!nu.s || !nu.e || add.isPending} onClick={() => add.mutate()} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('emp.add')}</button>
          </div>
        )}
      </div>
      <div className={card}>
        {data.length === 0 && <p className="text-center text-gray-400 py-4">{t('att.noRest', { year })}</p>}
        {data.map((r) => <Row key={r.id} r={r} onChanged={refresh} />)}
      </div>
    </div>
  );
}
