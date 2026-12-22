import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { attendanceApi, employeesApi, type ShiftRow } from '@/api';
import { inp, card } from './EmployeesEditor';

import TouchDateTime from '@/components/common/TouchDateTime';
const pad = (n: number) => String(n).padStart(2, '0');
/** ISO instant -> value of <input type="datetime-local"> in this device's time */
const toLocal = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const toIso = (v: string) => (v ? new Date(v).toISOString() : null);
const hm = (iso: string) => new Date(iso).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const hours = (a: string, b: string | null) => { if (!b) return '—'; const m = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000); return `${Math.floor(m / 60)}:${pad(m % 60)}`; };
const monthStr = () => new Date().toLocaleDateString('sv-SE').slice(0, 7);

function ShiftForm({ shift, onClose }: { shift: Partial<ShiftRow> & { employeeId?: number }; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: emps = [] } = useQuery({ queryKey: ['employees'], queryFn: employeesApi.list });
  const [eid, setEid] = useState<number>(shift.employeeId ?? 0);
  const [cin, setCin] = useState(toLocal(shift.clockIn ?? null));
  const [cout, setCout] = useState(toLocal(shift.clockOut ?? null));
  const [notes, setNotes] = useState(shift.notes ?? '');
  const isNew = !shift.id;
  const save = useMutation({
    mutationFn: () => (isNew ? attendanceApi.addShift({ employeeId: eid, clockIn: toIso(cin)!, clockOut: toIso(cout), notes }) : attendanceApi.updateShift(shift.id!, { clockIn: toIso(cin)!, clockOut: toIso(cout), notes })),
    onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['shifts'] }); qc.invalidateQueries({ queryKey: ['employees'] }); onClose(); },
    onError: (e: any) => toast.error(e?.response?.data?.code === 'OVERLAP' ? t('att.overlap') : e?.response?.data?.code === 'BAD_TIMES' ? t('att.badTimes') : t('common.error')),
  });
  const lab = 'block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1';
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-md p-5 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 mb-3">{isNew ? t('att.addShift') : t('att.editShift')}</h2>
        <div className="space-y-3">
          <label className="block"><span className={lab}>{t('emp.name')}</span>
            <select className={inp} value={eid} disabled={!isNew} onChange={(e) => setEid(Number(e.target.value))}>
              <option value={0}>—</option>{emps.filter((x) => x.isActive || x.id === eid).map((x) => <option key={x.id} value={x.id}>{x.firstName} {x.lastName}</option>)}
            </select></label>
          <label className="block"><span className={lab}>{t('att.in')}</span><TouchDateTime className={inp} value={cin} onChange={(v) => setCin(v)} /></label>
          <label className="block"><span className={lab}>{t('att.out')}</span><TouchDateTime className={inp} value={cout} onChange={(v) => setCout(v)} />
            {!cout && <span className="block text-xs text-gray-500 mt-1">{t('att.openHint')}</span>}</label>
          <label className="block"><span className={lab}>{t('att.notes')}</span><input className={inp} maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          {shift.autoClosed && <p className="text-xs text-amber-700 dark:text-amber-300">{t('att.autoClosedHint')}</p>}
        </div>
        <div className="grid grid-cols-2 gap-2 mt-4">
          <button type="button" onClick={onClose} className="min-h-[46px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">{t('common.cancel')}</button>
          <button type="button" disabled={!cin || (isNew && !eid) || save.isPending} onClick={() => save.mutate()} className="min-h-[46px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{shift.autoClosed ? t('att.confirm') : t('common.save')}</button>
        </div>
      </div>
    </div>
  );
}

/** Who is in now, and every shift of a month: correct a time, close a forgotten shift, add one by hand. */
export default function ShiftsEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [month, setMonth] = useState(monthStr());
  const [eid, setEid] = useState(0);
  const [edit, setEdit] = useState<(Partial<ShiftRow> & { employeeId?: number }) | null>(null);
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const { data: emps = [] } = useQuery({ queryKey: ['employees'], queryFn: employeesApi.list });
  const now = useQuery({ queryKey: ['shifts-now'], queryFn: attendanceApi.now, refetchInterval: 30_000 });
  const list = useQuery({ queryKey: ['shifts', month, eid], queryFn: () => attendanceApi.shifts({ from: `${month}-01`, to: `${month}-${pad(last)}`, employeeId: eid || undefined }) });
  const del = useMutation({ mutationFn: (id: number) => attendanceApi.deleteShift(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ['shifts'] }); qc.invalidateQueries({ queryKey: ['shifts-now'] }); qc.invalidateQueries({ queryKey: ['employees'] }); } });
  const rows = list.data ?? [];
  return (
    <div className="space-y-3">
      {(now.data?.length ?? 0) > 0 && (
        <div className={card}>
          <div className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-2">{t('att.inNow')}</div>
          <div className="flex flex-wrap gap-2">
            {now.data!.map((x) => (
              <button key={x.employeeId} type="button" title={t('att.closeNow')} onClick={() => { const s = rows.find((r) => r.employeeId === x.employeeId && !r.clockOut); if (s) setEdit({ ...s, clockOut: new Date().toISOString() }); }}
                className="px-3 min-h-[40px] rounded-full bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200 border border-green-200 dark:border-green-800 text-sm">
                ● {x.name} · <bdi>{new Date(x.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</bdi>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" className={`${inp} !w-auto`} value={month} onChange={(e) => setMonth(e.target.value)} />
        <select className={`${inp} !w-auto`} value={eid} onChange={(e) => setEid(Number(e.target.value))}>
          <option value={0}>{t('att.allEmployees')}</option>{emps.map((x) => <option key={x.id} value={x.id}>{x.firstName} {x.lastName}</option>)}
        </select>
        <button type="button" onClick={() => setEdit({ employeeId: eid || undefined })} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold">+ {t('att.addShift')}</button>
      </div>
      <div className={`${card} !p-0 overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 dark:bg-gray-900/40 text-gray-500 dark:text-gray-400 text-xs"><tr>
            <th className="text-start px-3 py-2">{t('emp.name')}</th><th className="text-start px-3 py-2">{t('att.in')}</th><th className="text-start px-3 py-2">{t('att.out')}</th><th className="text-start px-3 py-2">{t('att.length')}</th><th /></tr></thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {rows.map((s) => (
              <tr key={s.id} className={s.autoClosed ? 'bg-amber-50/70 dark:bg-amber-900/20' : !s.clockOut ? 'bg-green-50/60 dark:bg-green-900/10' : ''}>
                <td className="px-3 py-2 font-medium text-gray-900 dark:text-gray-100">{s.name}</td>
                <td className="px-3 py-2 tabular-nums"><bdi>{hm(s.clockIn)}</bdi></td>
                <td className="px-3 py-2 tabular-nums">{s.clockOut ? <bdi>{hm(s.clockOut)}</bdi> : <span className="text-green-700 dark:text-green-400 font-semibold">{t('att.open')}</span>}</td>
                <td className="px-3 py-2 tabular-nums"><bdi>{hours(s.clockIn, s.clockOut)}</bdi>{!!s.autoClosed && <span className="ms-1 text-amber-700 dark:text-amber-300" title={t('att.autoClosedHint')}>⚠ {t('att.auto')}</span>}
                  {s.inSource !== 'pin' && s.inSource !== 'app' && <span className="ms-1 text-xs text-gray-500">({t(`att.src.${s.inSource}`)})</span>}</td>
                <td className="px-3 py-2 text-end whitespace-nowrap">
                  <button type="button" onClick={() => setEdit(s)} className="min-h-[38px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100">{t('emp.edit')}</button>
                  <button type="button" onClick={() => { if (window.confirm(t('att.deleteAsk'))) del.mutate(s.id); }} className="min-h-[38px] px-2 text-red-600" aria-label={t('common.delete')}>🗑</button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">{t('att.noShifts')}</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <ShiftForm shift={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
