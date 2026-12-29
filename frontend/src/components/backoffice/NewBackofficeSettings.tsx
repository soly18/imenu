import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { boNextApi } from '@/api';

/** Setting: send the Back Office button to the new Back Office (Uriel) instead of the classic screens. */
export default function NewBackofficeSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ['bo-next'], queryFn: boNextApi.config });
  const [custom, setCustom] = useState(false);
  const [url, setUrl] = useState('');
  useEffect(() => { if (cfg.data) { setCustom(!cfg.data.builtIn); setUrl(cfg.data.builtIn ? '' : cfg.data.url); } }, [cfg.data]);
  const save = useMutation({
    mutationFn: (v: { enabled: boolean; url: string }) => boNextApi.save(v.enabled, v.url),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['bo-next'] }); toast.success('✓'); },
    onError: (e: any) => toast.error(e?.response?.data?.code === 'NOT_INSTALLED' ? t('boNext.notInstalled') : e?.response?.data?.code === 'BAD_URL' ? t('boNext.badUrl') : t('common.error'), { duration: 7000 }),
  });
  const on = !!cfg.data?.enabled;
  const chip = (a: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold text-sm ${a ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
  const target = custom ? url.trim() : '';
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-xl mb-4">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">🏢 {t('boNext.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('boNext.help')}</p>
      <button type="button" role="switch" aria-checked={on} disabled={save.isPending || !cfg.data} onClick={() => save.mutate({ enabled: !on, url: target })}
        className="w-full flex items-center justify-between gap-3 min-h-[52px] px-4 rounded-xl border-2 border-gray-200 dark:border-gray-600 text-start">
        <span>
          <span className="block font-semibold text-gray-900 dark:text-gray-100">{t('boNext.enabled')}</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400">{on ? t('boNext.on') : t('boNext.off')}</span>
        </span>
        <span className={`relative w-12 h-7 rounded-full flex-shrink-0 transition-colors ${on ? 'bg-brand-600' : 'bg-gray-300 dark:bg-gray-600'}`}>
          <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${on ? 'start-[1.375rem]' : 'start-0.5'}`} />
        </span>
      </button>
      <div className="text-xs font-semibold text-gray-600 dark:text-gray-300">{t('boNext.where')}</div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={chip(!custom)} onClick={() => { setCustom(false); if (cfg.data) save.mutate({ enabled: on, url: '' }); }}>{t('boNext.builtIn')}{cfg.data && !cfg.data.available ? ' ⚠' : ''}</button>
        <button type="button" className={chip(custom)} onClick={() => setCustom(true)}>{t('boNext.external')}</button>
      </div>
      {cfg.data && !cfg.data.available && !custom && <p className="text-sm text-amber-700 dark:text-amber-300">⚠ {t('boNext.notInstalled')}</p>}
      {custom && <div className="flex gap-2">
        <input dir="ltr" className="flex-1 min-h-[44px] rounded-xl border-2 border-gray-300 dark:border-gray-600 px-3 dark:bg-gray-900 dark:text-gray-100" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button type="button" disabled={!url.trim() || save.isPending} className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={() => save.mutate({ enabled: on, url: url.trim() })}>{t('common.save', { defaultValue: 'Save' })}</button>
      </div>}
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('boNext.escape')}</p>
    </div>
  );
}
