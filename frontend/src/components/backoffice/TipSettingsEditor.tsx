import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { settingsApi } from '@/api';
import type { TipSettings, UserRole } from '@imenu25/shared';

const ROLES: UserRole[] = ['waiter', 'cashier', 'kitchen', 'manager', 'admin'];

/** How tips are shared: the waiter of the order keeps a part, the rest is a pool for the chosen roles who worked in the period. */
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
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-4 max-w-xl">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('tipSplit.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('tipSplit.help')}</p>
      <div>
        <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('tipSplit.serverPercent')}</label>
        <div className="flex items-center gap-3">
          <input type="number" inputMode="decimal" min="0" max="100" value={f.serverPercent} onChange={(e) => setF({ ...f, serverPercent: Math.min(100, Math.max(0, Number(e.target.value))) })}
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
  );
}
