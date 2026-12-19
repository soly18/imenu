import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { attendanceApi, type PaySettings } from '@/api';
import NumInput from '@/components/common/NumInput';
import { inp, card } from './EmployeesEditor';

const FIELDS: { key: keyof PaySettings; label: string; unit: string; min: number; max: number; step: string }[] = [
  { key: 'dailyNorm', label: 'dailyNorm', unit: 'h', min: 1, max: 24, step: '0.25' },
  { key: 'weeklyNorm', label: 'weeklyNorm', unit: 'h', min: 1, max: 168, step: '0.5' },
  { key: 'ot1Hours', label: 'ot1Hours', unit: 'h', min: 0, max: 12, step: '0.5' },
  { key: 'pctOt1', label: 'pctOt1', unit: '%', min: 100, max: 500, step: '1' },
  { key: 'pctOt2', label: 'pctOt2', unit: '%', min: 100, max: 500, step: '1' },
  { key: 'pctRest', label: 'pctRest', unit: '%', min: 100, max: 500, step: '1' },
  { key: 'pctRestOt1', label: 'pctRestOt1', unit: '%', min: 100, max: 500, step: '1' },
  { key: 'pctRestOt2', label: 'pctRestOt2', unit: '%', min: 100, max: 500, step: '1' },
  { key: 'maxShiftHours', label: 'maxShift', unit: 'h', min: 0, max: 24, step: '0.5' },
];

function Devices() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ['bio-devices'], queryFn: attendanceApi.devices });
  const [name, setName] = useState('');
  const [shown, setShown] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['bio-devices'] });
  const add = useMutation({ mutationFn: () => attendanceApi.addDevice({ name }), onSuccess: (r) => { setName(''); setShown(r.deviceKey); refresh(); }, onError: () => toast.error(t('common.error')) });
  const del = useMutation({ mutationFn: (id: number) => attendanceApi.deleteDevice(id), onSuccess: refresh });
  return (
    <div className={`${card} space-y-3 max-w-xl`}>
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('att.devicesTitle')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('att.devicesHelp')}</p>
      {data.map((d) => (
        <div key={d.id} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-gray-900 dark:text-gray-100">{d.name} <span className="text-xs font-normal text-gray-500">· {d.driver}</span></div>
            <button type="button" className="text-red-600 px-2 min-h-[36px]" onClick={() => { if (window.confirm(t('att.deleteDeviceAsk'))) del.mutate(d.id); }} aria-label={t('common.delete')}>🗑</button>
          </div>
          <div className="text-xs text-gray-500 mt-1">{d.lastSeenAt ? t('att.lastSeen', { time: new Date(d.lastSeenAt).toLocaleString() }) : t('att.neverSeen')}</div>
          <div className="mt-1 flex items-center gap-2"><code className="text-xs break-all text-gray-700 dark:text-gray-200" dir="ltr">{shown === d.deviceKey || shown === `all` ? d.deviceKey : '••••••••••••••••'}</code>
            <button type="button" className="text-xs text-brand-600 dark:text-brand-300 underline" onClick={() => setShown(shown === d.deviceKey ? null : d.deviceKey)}>{shown === d.deviceKey ? t('att.hideKey') : t('att.showKey')}</button></div>
        </div>
      ))}
      <div className="flex gap-2">
        <input className={inp} placeholder={t('att.deviceName')} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="button" disabled={!name.trim() || add.isPending} onClick={() => add.mutate()} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('emp.add')}</button>
      </div>
      <p className="text-xs text-gray-500" dir="ltr">POST /api/attendance/device-punch · x-device-key · {'{ "deviceUserId": "12" }'}</p>
    </div>
  );
}

/** The pay rules (norms, overtime and Shabbat percentages), where Shabbat times come from, and the fingerprint terminals. */
export default function PayRulesEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['pay-settings'], queryFn: attendanceApi.settings });
  const [f, setF] = useState<Record<string, string>>({});
  const [city, setCity] = useState('jerusalem');
  useEffect(() => { if (data) { setF(Object.fromEntries([...FIELDS.map((x) => x.key), 'candleMinutes', 'havdalahMinutes'].map((k) => [k, String((data as any)[k])]))); setCity(data.city); } }, [data]);
  const save = useMutation({
    mutationFn: () => attendanceApi.saveSettings({ ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v)])), city } as unknown as PaySettings),
    onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['pay-settings'] }); qc.invalidateQueries({ queryKey: ['payroll'] }); }, onError: () => toast.error(t('att.badSettings')),
  });
  if (!data) return <p className="text-gray-400">{t('common.loading')}</p>;
  const lab = 'block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1';
  return (
    <div className="space-y-4">
      <div className={`${card} space-y-4 max-w-xl`}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('att.rulesTitle')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('att.rulesHelp')}</p>
        <div className="grid sm:grid-cols-2 gap-3">
          {FIELDS.map((x) => (
            <label key={x.key}><span className={lab}>{t(`att.rule.${x.label}`)}</span>
              <div className="flex items-center gap-2"><NumInput className={inp} dir="ltr" step={x.step} min={x.min} max={x.max} value={f[x.key] ?? ''} onChange={(e) => setF({ ...f, [x.key]: e.target.value })} /><span className="text-sm text-gray-500">{x.unit}</span></div></label>
          ))}
        </div>
        <div className="border-t border-gray-100 dark:border-gray-700 pt-3">
          <div className="font-semibold text-gray-900 dark:text-gray-100 mb-1">{t('att.shabbatTimes')}</div>
          <p className="text-xs text-gray-500 mb-2">{t('att.shabbatTimesHelp')}</p>
          <div className="grid sm:grid-cols-3 gap-3">
            <label><span className={lab}>{t('att.city')}</span>
              <select className={inp} value={city} onChange={(e) => { setCity(e.target.value); const c = data.cities?.find((x) => x.key === e.target.value); if (c) setF({ ...f, candleMinutes: String(c.candle) }); }}>
                {data.cities?.map((c) => <option key={c.key} value={c.key}>{t(`att.cities.${c.key}`)}</option>)}
              </select></label>
            <label><span className={lab}>{t('att.candle')}</span><NumInput integer className={inp} dir="ltr" min={0} max={120} value={f.candleMinutes ?? ''} onChange={(e) => setF({ ...f, candleMinutes: e.target.value })} /></label>
            <label><span className={lab}>{t('att.havdalah')}</span><NumInput integer className={inp} dir="ltr" min={0} max={120} value={f.havdalahMinutes ?? ''} onChange={(e) => setF({ ...f, havdalahMinutes: e.target.value })} /></label>
          </div>
        </div>
        <button type="button" disabled={save.isPending} onClick={() => save.mutate()} className="min-h-[46px] px-6 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
        <p className="text-xs text-gray-500">{t('att.rulesNote')}</p>
      </div>
      <Devices />
    </div>
  );
}
