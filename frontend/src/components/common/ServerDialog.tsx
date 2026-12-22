import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getConsoleUrl, setConsoleUrl, getEnrol, setEnrol, useLicenceStore } from '@/store/licenceStore';
import { getServerUrl, setServerUrl, getBranch, setBranch } from '@/api/client';
import NumInput from '@/components/common/NumInput';
import BuiltinPrinterSetup from '@/components/common/BuiltinPrinterSetup';
import { builtinPrinterSupported } from '@/utils/builtinPrinter';

/** Where is the iMenu25 server? Needed once on an installed app (APK). */
export default function ServerDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(getServerUrl());
  const [branch, setBranchState] = useState(String(getBranch()));
  const [printerSetup, setPrinterSetup] = useState(false);
  const [result, setResult] = useState<'ok' | 'fail' | 'busy' | null>(null);
  const [consoleUrl, setConsoleUrlState] = useState(getConsoleUrl());
  const [enrol, setEnrolState] = useState(getEnrol());
  const clean = () => url.trim().replace(/\/+$/, '').replace(/\/api$/, '');
  const test = async () => {
    setResult('busy');
    try {
      const base = clean();
      if (base && !/^https?:\/\//i.test(base)) throw new Error('scheme');
      const r = await fetch(`${base}/api/ping`, { cache: 'no-store' });
      setResult((await r.json()).app === 'iMenu25' ? 'ok' : 'fail');
    } catch { setResult('fail'); }
  };
  return (
    <>
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-sm max-h-[94dvh] overflow-y-auto p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">🌐 {t('server.title')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('server.help')}</p>
        <input dir="ltr" value={url} onChange={(e) => { setUrl(e.target.value); setResult(null); }} placeholder="http://192.168.1.20:3001"
          autoCapitalize="off" autoCorrect="off" spellCheck={false}
          className="w-full min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3" />
        <label className="block text-sm text-gray-600 dark:text-gray-300">{t('server.business')}
          <NumInput dir="ltr" inputMode="numeric" value={branch} onChange={(e) => setBranchState(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="mt-1 w-full min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3" />
          <span className="block text-xs text-gray-400 mt-0.5">{t('server.businessHelp')}</span>
        </label>
        {builtinPrinterSupported() && <button type="button" onClick={() => setPrinterSetup(true)} className="w-full min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">🖨️ {t('bprinter.title')}</button>}
        <details className="text-sm" open={!!consoleUrl}>
          <summary className="cursor-pointer text-gray-500 dark:text-gray-400 min-h-[32px]">{t('server.supplier')}</summary>
          <div className="space-y-2 pt-2">
            <input dir="ltr" value={consoleUrl} onChange={(e) => setConsoleUrlState(e.target.value)} placeholder="https://console.example.com"
              autoCapitalize="off" autoCorrect="off" spellCheck={false}
              className="w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3" />
            <input dir="ltr" value={enrol} onChange={(e) => setEnrolState(e.target.value)} placeholder={t('server.customerCode')}
              autoCapitalize="characters" autoCorrect="off" spellCheck={false}
              className="w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3 uppercase" />
          </div>
        </details>
        {result && <p className={`text-sm ${result === 'ok' ? 'text-green-700 dark:text-green-300' : result === 'fail' ? 'text-red-700 dark:text-red-300' : 'text-gray-500'}`}>
          {result === 'ok' ? '✅ ' + t('server.ok') : result === 'fail' ? '❌ ' + t('server.fail') : '…'}
        </p>}
        <div className="flex gap-2 pt-1">
          <button onClick={test} className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('server.test')}</button>
          <button onClick={() => { setServerUrl(clean()); setBranch(Number(branch) || 1); setConsoleUrl(consoleUrl.trim().replace(/\/+$/, '')); setEnrol(enrol); useLicenceStore.getState().check(); onClose(); }} className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold">{t('common.save')}</button>
        </div>
      </div>
    </div>
    {printerSetup && <BuiltinPrinterSetup onClose={() => setPrinterSetup(false)} />}
    </>
  );
}
