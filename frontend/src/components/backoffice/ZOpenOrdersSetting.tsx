import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { zOpenApi } from '@/api';

/** Setting: may a Z report be closed while orders are still open? (they stay open and carry over to the next period) */
export default function ZOpenOrdersSetting() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['z-open-orders'], queryFn: zOpenApi.get });
  const enabled = !!q.data?.enabled;
  const save = useMutation({ mutationFn: (v: boolean) => zOpenApi.save(v), onSuccess: () => { qc.invalidateQueries({ queryKey: ['z-open-orders'] }); qc.invalidateQueries({ queryKey: ['eod-status'] }); toast.success('✓'); } });
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-xl mb-4">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">📋 {t('zopen.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('zopen.help')}</p>
      <button type="button" role="switch" aria-checked={enabled} disabled={save.isPending || q.isLoading} onClick={() => save.mutate(!enabled)}
        className="w-full flex items-center justify-between gap-3 min-h-[52px] px-4 rounded-xl border-2 border-gray-200 dark:border-gray-600 text-start">
        <span>
          <span className="block font-semibold text-gray-900 dark:text-gray-100">{t('zopen.enabled')}</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400">{enabled ? t('zopen.on') : t('zopen.off')}</span>
        </span>
        <span className={`relative w-12 h-7 rounded-full flex-shrink-0 transition-colors ${enabled ? 'bg-brand-600' : 'bg-gray-300 dark:bg-gray-600'}`}>
          <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${enabled ? 'start-[1.375rem]' : 'start-0.5'}`} />
        </span>
      </button>
    </div>
  );
}
