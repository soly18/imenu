import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { eodApi } from '@/api';
import NumInput from '@/components/common/NumInput';

type Ch = 'email' | 'sms' | 'whatsapp';

/** Sends the X report (zId empty) or a closed Z report by e-mail / SMS / WhatsApp: pick a manager or type a number. */
export default function SendReportDialog({ zId, onClose }: { zId: number | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [ch, setCh] = useState<Ch>('email');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const { data: people = [] } = useQuery({ queryKey: ['eod-recipients'], queryFn: eodApi.recipients });
  const list = people.filter((p) => (ch === 'email' ? p.email : p.phone));

  const send = async () => {
    if (!to.trim()) return;
    setBusy(true);
    try {
      const r = zId ? await eodApi.sendZ(zId, ch, to.trim(), i18n.language) : await eodApi.sendX(ch, to.trim(), i18n.language);
      if (r.success) { toast.success(t('eod.sendDone')); onClose(); } else toast.error(t('eod.sendFailed') + ': ' + (r.response || ''), { duration: 8000 });
    } catch (e: any) { toast.error(t('eod.sendFailed') + ': ' + (e?.response?.data?.response || e?.message || ''), { duration: 8000 }); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 no-print" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold mb-3 text-gray-900 dark:text-gray-100">{t('eod.sendTitle')}</h2>
        <div className="flex gap-2 mb-3">
          {(['email', 'sms', 'whatsapp'] as Ch[]).map((c) => (
            <button key={c} onClick={() => { setCh(c); setTo(''); }} className={`pos-btn flex-1 ${ch === c ? 'bg-brand-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200'}`}>
              {t('eod.ch.' + c)}
            </button>
          ))}
        </div>
        {list.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-3">
            {list.map((p) => {
              const v = (ch === 'email' ? p.email : p.phone) || '';
              return <button key={p.id} onClick={() => setTo(v)} className={`px-3 py-2 rounded-full text-sm border ${to === v ? 'bg-brand-600 text-white border-brand-600' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{p.name}</button>;
            })}
          </div>
        )}
        {ch === 'email'
          ? <input dir="ltr" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com" className="w-full min-h-[48px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100" />
          : <NumInput code value={to} onChange={(e) => setTo(e.target.value)} placeholder="05X-XXXXXXX" className="w-full min-h-[48px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100" />}
        <div className="flex gap-2 mt-4">
          <button onClick={onClose} className="pos-btn flex-1 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">{t('common.cancel')}</button>
          <button onClick={send} disabled={busy || !to.trim()} className="pos-btn flex-1 bg-brand-600 text-white disabled:opacity-40">{busy ? '…' : t('eod.send')}</button>
        </div>
      </div>
    </div>
  );
}
