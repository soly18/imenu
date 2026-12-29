import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { modulesApi } from '@/api';

export const MODULE_KEYS = ['inventory'] as const;

/** Setting: which extra back-office modules this branch uses (a module that is off shows nothing anywhere). */
export default function ModulesSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['modules'], queryFn: modulesApi.get });
  const save = useMutation({ mutationFn: (m: Record<string, boolean>) => modulesApi.save(m), onSuccess: () => { qc.invalidateQueries({ queryKey: ['modules'] }); toast.success('✓'); }, onError: () => toast.error(t('common.error')) });
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-xl mb-4">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">🧩 {t('modules.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('modules.help')}</p>
      {MODULE_KEYS.map((k) => { const on = !!q.data?.[k]; return (
        <button key={k} type="button" role="switch" aria-checked={on} disabled={!q.data || save.isPending} onClick={() => save.mutate({ [k]: !on })}
          className="w-full flex items-center justify-between gap-3 min-h-[52px] px-4 rounded-xl border-2 border-gray-200 dark:border-gray-600 text-start">
          <span><span className="block font-semibold text-gray-900 dark:text-gray-100">{t(`modules.${k}`)}</span><span className="block text-xs text-gray-500 dark:text-gray-400">{t(`modules.${k}Help`)}</span></span>
          <span className={`relative w-12 h-7 rounded-full flex-shrink-0 transition-colors ${on ? 'bg-brand-600' : 'bg-gray-300 dark:bg-gray-600'}`}><span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${on ? 'start-[1.375rem]' : 'start-0.5'}`} /></span>
        </button>); })}
    </div>
  );
}
