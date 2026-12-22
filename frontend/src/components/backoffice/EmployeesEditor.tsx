import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { employeesApi, type EmployeeRow, type EmployeeGroup } from '@/api';
import NumInput from '@/components/common/NumInput';
import { fmtMoney } from '@/utils/format';
import { useAuthStore } from '@/store/authStore';
import ShiftsEditor from './ShiftsEditor';
import RestPeriodsEditor from './RestPeriodsEditor';
import PayRulesEditor from './PayRulesEditor';

import TouchDateTime from '@/components/common/TouchDateTime';
export const inp = 'min-h-[44px] w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
export const card = 'bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-4 md:p-5';
const ROLES = ['admin', 'manager', 'cashier', 'waiter', 'kitchen'] as const;
const today = () => new Date().toLocaleDateString('sv-SE');

type Form = { id?: number; code: string; firstName: string; lastName: string; role: string; pin: string; language: string; phone: string; email: string; idNumber: string;
  hireDate: string; hourlyRate: string; rateFrom: string; dailyNormHours: string; groupId: string; fingerprintId: string; isActive: boolean };
const blank = (): Form => ({ code: '', firstName: '', lastName: '', role: 'waiter', pin: '', language: 'he', phone: '', email: '', idNumber: '', hireDate: '', hourlyRate: '', rateFrom: today(), dailyNormHours: '', groupId: '', fingerprintId: '', isActive: true });
const toForm = (e: EmployeeRow): Form => ({ id: e.id, code: e.code, firstName: e.firstName, lastName: e.lastName, role: e.role, pin: '', language: e.language || 'he', phone: e.phone ?? '', email: e.email ?? '',
  idNumber: e.idNumber ?? '', hireDate: e.hireDate ? String(e.hireDate).slice(0, 10) : '', hourlyRate: e.hourlyRate != null ? String(e.hourlyRate) : '', rateFrom: today(),
  dailyNormHours: e.dailyNormHours != null ? String(e.dailyNormHours) : '', groupId: e.groupId ? String(e.groupId) : '', fingerprintId: e.fingerprintId ?? '', isActive: e.isActive });

function EmployeeForm({ initial, current, onClose }: { initial: Form; current: EmployeeRow | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.employee);
  const [f, setF] = useState<Form>(initial);
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const isNew = f.id == null;
  const { data: groups = [] } = useQuery({ queryKey: ['emp-groups'], queryFn: employeesApi.groups });
  const { data: rates = [] } = useQuery({ queryKey: ['emp-rates', f.id], queryFn: () => employeesApi.rates(f.id!), enabled: !isNew });
  const rateChanged = !isNew && Number(f.hourlyRate || 0) !== Number(current?.hourlyRate ?? 0);
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, hourlyRate: f.hourlyRate === '' ? null : Number(f.hourlyRate), dailyNormHours: f.dailyNormHours === '' ? null : Number(f.dailyNormHours), groupId: f.groupId === '' ? null : Number(f.groupId), hireDate: f.hireDate || null };
      return isNew ? employeesApi.create(body) : employeesApi.update(f.id!, body);
    },
    onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['employees'] }); qc.invalidateQueries({ queryKey: ['emp-rates'] }); onClose(); },
    onError: (e: any) => { const c = e?.response?.data?.code; toast.error(['PIN_TAKEN', 'CODE_TAKEN', 'BAD_PIN', 'FINGERPRINT_TAKEN', 'BAD_NUMBER', 'ADMIN_ONLY', 'SELF_DEACTIVATE', 'BAD_EMPLOYEE'].includes(c) ? t(`emp.err.${c}`) : t('common.error')); },
  });
  const can = f.code.trim() && f.firstName.trim() && (!isNew || /^\d{4,6}$/.test(f.pin)) && (f.pin === '' || /^\d{4,6}$/.test(f.pin)) && !save.isPending;
  const lab = 'block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1';
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-2xl p-5 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 mb-3">{isNew ? t('emp.new') : `${f.firstName} ${f.lastName}`}</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <label><span className={lab}>{t('emp.firstName')}</span><input className={inp} value={f.firstName} onChange={(e) => set({ firstName: e.target.value })} /></label>
          <label><span className={lab}>{t('emp.lastName')}</span><input className={inp} value={f.lastName} onChange={(e) => set({ lastName: e.target.value })} /></label>
          <label><span className={lab}>{t('emp.code')}</span><input className={inp} dir="ltr" value={f.code} disabled={!isNew} onChange={(e) => set({ code: e.target.value })} /></label>
          <label><span className={lab}>{t('emp.idNumber')}</span><NumInput integer className={inp} dir="ltr" maxLength={15} value={f.idNumber} onChange={(e) => set({ idNumber: e.target.value })} /></label>
          <label><span className={lab}>{t('emp.group')}</span>
            <select className={inp} value={f.groupId} onChange={(e) => { const g = groups.find((x) => String(x.id) === e.target.value); set({ groupId: e.target.value, ...(g && isNew ? { role: g.role } : {}) }); }}>
              <option value="">—</option>
              {groups.filter((g) => g.isActive || String(g.id) === f.groupId).map((g) => <option key={g.id} value={g.id}>{g.name}{g.hourlyRate ? ` · ${g.hourlyRate}` : ''}</option>)}
            </select></label>
          <label><span className={lab}>{t('emp.role')}</span>
            <select className={inp} value={f.role} onChange={(e) => set({ role: e.target.value })}>
              {ROLES.filter((r) => r !== 'admin' || me?.role === 'admin' || f.role === 'admin').map((r) => <option key={r} value={r}>{t(`emp.roles.${r}`)}</option>)}
            </select></label>
          <label><span className={lab}>{isNew ? t('emp.pin') : t('emp.pinChange')}</span><NumInput integer className={inp} dir="ltr" maxLength={6} value={f.pin} onChange={(e) => set({ pin: e.target.value })} placeholder={isNew ? '' : '••••'} /></label>
          <label><span className={lab}>{t('emp.phone')}</span><NumInput phone className={inp} dir="ltr" label={t('emp.phone')} value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
          <label><span className={lab}>{t('emp.email')}</span><input className={inp} dir="ltr" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} /></label>
          <label><span className={lab}>{t('emp.hireDate')}</span><TouchDateTime withTime={false} className={inp} value={f.hireDate} onChange={(v) => set({ hireDate: v })} /></label>
          <label><span className={lab}>{t('emp.language')}</span>
            <select className={inp} value={f.language} onChange={(e) => set({ language: e.target.value })}>{['he', 'en', 'ar', 'ru'].map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}</select></label>
        </div>

        <div className="mt-4 rounded-2xl border border-brand-200 dark:border-brand-800 bg-brand-50/50 dark:bg-brand-900/10 p-3">
          <div className="font-semibold text-gray-900 dark:text-gray-100 mb-2">{t('emp.pay')}</div>
          <div className="grid sm:grid-cols-3 gap-3">
            <label><span className={lab}>{t('emp.hourlyRate')}</span><NumInput className={inp} dir="ltr" step="0.01" min="0" max="2000" value={f.hourlyRate} onChange={(e) => set({ hourlyRate: e.target.value })} /></label>
            {rateChanged && Number(f.hourlyRate) > 0 && <label><span className={lab}>{t('emp.rateFrom')}</span><TouchDateTime withTime={false} className={inp} value={f.rateFrom} onChange={(v) => set({ rateFrom: v })} /></label>}
            <label><span className={lab}>{t('emp.dailyNorm')}</span><NumInput className={inp} dir="ltr" step="0.25" min="1" max="24" placeholder={t('emp.dailyNormDefault')} value={f.dailyNormHours} onChange={(e) => set({ dailyNormHours: e.target.value })} /></label>
          </div>
          {rateChanged && Number(f.hourlyRate) > 0 && <p className="text-xs text-amber-700 dark:text-amber-300 mt-2">{t('emp.rateNote', { date: f.rateFrom })}</p>}
          {rates.length > 0 && (
            <div className="mt-2 text-xs text-gray-600 dark:text-gray-300">
              <div className="font-semibold mb-0.5">{t('emp.rateHistory')}</div>
              <ul className="space-y-0.5">{rates.map((r) => <li key={r.effectiveFrom}><bdi>{String(r.effectiveFrom).slice(0, 10)}</bdi> — <bdi>{fmtMoney(r.hourlyRate, i18n.language)}</bdi></li>)}</ul>
            </div>
          )}
        </div>

        <div className="mt-3 grid sm:grid-cols-2 gap-3">
          <label><span className={lab}>{t('emp.fingerprintId')}</span><NumInput integer className={inp} dir="ltr" maxLength={40} value={f.fingerprintId} onChange={(e) => set({ fingerprintId: e.target.value })} />
            <span className="block text-xs text-gray-500 mt-1">{t('emp.fingerprintHelp')}</span></label>
          <label className="flex items-center gap-2 mt-5 min-h-[44px]"><input type="checkbox" className="w-5 h-5" checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} /><span className="text-sm font-semibold text-gray-800 dark:text-gray-100">{t('emp.active')}</span></label>
        </div>

        <div className="grid grid-cols-2 gap-2 mt-5">
          <button type="button" onClick={onClose} className="min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">{t('common.cancel')}</button>
          <button type="button" disabled={!can} onClick={() => save.mutate()} className="min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
        </div>
      </div>
    </div>
  );
}

function EmployeesList() {
  const { t, i18n } = useTranslation();
  const { data = [] } = useQuery({ queryKey: ['employees'], queryFn: employeesApi.list, refetchInterval: 30_000 });
  const [q, setQ] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [edit, setEdit] = useState<{ form: Form; cur: EmployeeRow | null } | null>(null);
  const rows = useMemo(() => data.filter((e) => (showOff || e.isActive) && `${e.firstName} ${e.lastName} ${e.code}`.toLowerCase().includes(q.trim().toLowerCase())), [data, q, showOff]);
  const noRate = data.filter((e) => e.isActive && !(e.hourlyRate && e.hourlyRate > 0)).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inp} !w-auto flex-1 min-w-[10rem]`} placeholder={t('emp.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200"><input type="checkbox" className="w-5 h-5" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} />{t('emp.showInactive')}</label>
        <button type="button" onClick={() => setEdit({ form: blank(), cur: null })} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold">+ {t('emp.new')}</button>
      </div>
      {noRate > 0 && <div className="rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-900 dark:text-amber-100 text-sm p-3">⚠ {t('emp.noRateWarn', { count: noRate })}</div>}
      <div className={`${card} !p-0 overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 dark:bg-gray-900/40 text-gray-500 dark:text-gray-400 text-xs">
            <tr><th className="text-start px-3 py-2">{t('emp.name')}</th><th className="text-start px-3 py-2">{t('emp.role')}</th><th className="text-start px-3 py-2">{t('emp.hourlyRate')}</th><th className="text-start px-3 py-2">{t('emp.status')}</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {rows.map((e) => (
              <tr key={e.id} className={e.isActive ? '' : 'opacity-50'}>
                <td className="px-3 py-2"><div className="font-semibold text-gray-900 dark:text-gray-100">{e.firstName} {e.lastName}</div><div className="text-xs text-gray-500" dir="ltr">{e.code}</div></td>
                <td className="px-3 py-2 text-gray-700 dark:text-gray-200">{t(`emp.roles.${e.role}`)}</td>
                <td className="px-3 py-2 tabular-nums"><bdi>{e.hourlyRate ? fmtMoney(e.hourlyRate, i18n.language) : <span className="text-amber-600">—</span>}</bdi></td>
                <td className="px-3 py-2">{!e.isActive ? <span className="text-gray-500">{t('emp.inactive')}</span> : e.inShift ? <span className="text-green-700 dark:text-green-400 font-semibold">● {t('emp.inShiftNow')}</span> : <span className="text-gray-500">{t('emp.out')}</span>}</td>
                <td className="px-3 py-2 text-end"><button type="button" onClick={() => setEdit({ form: toForm(e), cur: e })} className="min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100">{t('emp.edit')}</button></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">{t('emp.none')}</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <EmployeeForm initial={edit.form} current={edit.cur} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** Back Office → Employees: the people, their shifts, Shabbat times and the pay rules. */
function GroupsEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.employee);
  const { data = [] } = useQuery({ queryKey: ['emp-groups'], queryFn: employeesApi.groups });
  const [edit, setEdit] = useState<{ id?: number; name: string; role: string; hourlyRate: string; isActive: boolean } | null>(null);
  const save = useMutation({
    mutationFn: (g: NonNullable<typeof edit>) => { const body = { ...g, hourlyRate: g.hourlyRate === '' ? null : Number(g.hourlyRate) }; return g.id ? employeesApi.updateGroup(g.id, body) : employeesApi.createGroup(body); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['emp-groups'] }); setEdit(null); toast.success(t('common.saved', 'Saved')); },
    onError: (e: any) => toast.error(e?.response?.data?.code === 'GROUP_EXISTS' ? t('emp.groupExists') : t('common.error', 'Error')),
  });
  return (
    <div className={card}>
      <div className="flex items-center justify-between mb-2"><p className="text-sm text-gray-500 dark:text-gray-400">{t('emp.groupsHelp')}</p>
        <button type="button" className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold whitespace-nowrap" onClick={() => setEdit({ name: '', role: 'waiter', hourlyRate: '', isActive: true })}>＋ {t('emp.newGroup')}</button></div>
      <table className="w-full text-sm"><tbody>
        {data.map((g: EmployeeGroup) => (
          <tr key={g.id} className={`border-t border-gray-100 dark:border-gray-700 ${g.isActive ? '' : 'opacity-50'}`}>
            <td className="px-3 py-2 font-semibold text-gray-900 dark:text-gray-100">{g.name}</td>
            <td className="px-3 py-2 text-gray-700 dark:text-gray-200">{t(`emp.roles.${g.role}`)}</td>
            <td className="px-3 py-2 tabular-nums"><bdi>{g.hourlyRate ?? '—'}</bdi></td>
            <td className="px-3 py-2 text-gray-500"><bdi>{g.members}</bdi></td>
            <td className="px-3 py-2 text-end"><button type="button" className="min-h-[44px] px-3 text-brand-600" onClick={() => setEdit({ id: g.id, name: g.name, role: g.role, hourlyRate: g.hourlyRate != null ? String(g.hourlyRate) : '', isActive: g.isActive })}>✎</button></td>
          </tr>))}
      </tbody></table>
      {edit && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setEdit(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-sm space-y-3 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <label className="block"><span className="block text-sm mb-1 text-gray-600 dark:text-gray-300">{t('emp.groupName')}</span><input className={inp} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="block"><span className="block text-sm mb-1 text-gray-600 dark:text-gray-300">{t('emp.role')}</span>
              <select className={inp} value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>
                {ROLES.filter((r) => r !== 'admin' || me?.role === 'admin').map((r) => <option key={r} value={r}>{t(`emp.roles.${r}`)}</option>)}
              </select></label>
            <label className="block"><span className="block text-sm mb-1 text-gray-600 dark:text-gray-300">{t('emp.groupRate')}</span><NumInput className={inp} dir="ltr" step="0.01" min="0" value={edit.hourlyRate} onChange={(e) => setEdit({ ...edit, hourlyRate: e.target.value })} /></label>
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-200"><input type="checkbox" className="w-5 h-5" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} />{t('emp.active')}</label>
            <div className="flex gap-2 justify-end"><button type="button" className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200" onClick={() => setEdit(null)}>{t('common.cancel', 'Cancel')}</button>
              <button type="button" disabled={!edit.name.trim() || save.isPending} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50" onClick={() => save.mutate(edit)}>{t('common.save', 'Save')}</button></div>
          </div></div>)}
    </div>);
}

export default function EmployeesEditor() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'list' | 'shifts' | 'rest' | 'rules' | 'groups'>('list');
  const tabs = [['list', t('emp.tabList')], ['groups', t('emp.tabGroups')], ['shifts', t('emp.tabShifts')], ['rest', t('emp.tabRest')], ['rules', t('emp.tabRules')]] as const;
  return (
    <div className="space-y-4 max-w-5xl">
      <div className="flex gap-1 border-b border-gray-200 dark:border-gray-700 overflow-x-auto">
        {tabs.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`px-4 py-2 text-sm font-medium -mb-px border-b-2 whitespace-nowrap ${tab === k ? 'border-brand-500 text-brand-600 dark:text-brand-400' : 'border-transparent text-gray-500 dark:text-gray-400'}`}>{l}</button>
        ))}
      </div>
      {tab === 'list' && <EmployeesList />}
      {tab === 'groups' && <GroupsEditor />}
      {tab === 'shifts' && <ShiftsEditor />}
      {tab === 'rest' && <RestPeriodsEditor />}
      {tab === 'rules' && <PayRulesEditor />}
    </div>
  );
}
