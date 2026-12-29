import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import BackOfficePage from '@/pages/BackOfficePage';
import { boNextApi } from '@/api';
import { apiBase } from '@/api/client';

/** The Back Office button: when the "new Back Office" switch is on in the settings it opens that one, otherwise the classic screens.
 *  /backoffice?classic=1 always opens the classic screens (the way back if the new one is not reachable). */
export default function BackOfficeGate() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const classic = sp.get('classic') === '1';
  const [stay, setStay] = useState(false);
  const cfg = useQuery({ queryKey: ['bo-next'], queryFn: boNextApi.config, staleTime: 0, retry: false });
  const go = !classic && !stay && cfg.data?.enabled && cfg.data.available;
  useEffect(() => {
    if (!go || !cfg.data) return;
    const u = cfg.data.url, origin = new URL(apiBase(), window.location.href).origin;
    const to = new URL(/^https?:/i.test(u) ? u : u, /^https?:/i.test(u) ? undefined : origin + '/');
    to.searchParams.set('return', window.location.origin + '/dashboard');
    const timer = setTimeout(() => { window.location.href = to.toString(); }, 900);
    return () => clearTimeout(timer);
  }, [go, cfg.data]);
  if (cfg.isLoading && !classic) return <div className="p-10 text-center text-gray-500">…</div>;
  if (!go) return <BackOfficePage />;
  return (
    <div className="min-h-[60dvh] flex flex-col items-center justify-center gap-5 p-6 text-center">
      <div className="text-5xl">🏢</div>
      <div className="text-xl font-bold text-gray-900 dark:text-gray-100">{t('boNext.opening')}</div>
      <button type="button" className="min-h-[52px] px-6 rounded-xl border-2 border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100" onClick={() => setStay(true)}>{t('boNext.stayClassic')}</button>
    </div>
  );
}
