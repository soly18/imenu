import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { cardApi, type CardResult, type CardTerminal } from '@/api';
import { cardPrefs } from '@/utils/cardPrefs';
import NumInput from '@/components/common/NumInput';

const BRANDS = ['Visa', 'Mastercard', 'Isracard', 'Amex', 'Diners'];
const chip = (on: boolean) => `min-h-[48px] px-4 rounded-xl border-2 font-semibold ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;

/**
 * Takes a card payment: picks the terminal (this device's default, or asks when several exist), makes the terminal charge, and hands back the approved
 * card payment (its id goes with the payment, the server checks it). Or the cashier enters the approval of a stand-alone terminal by hand.
 */
export default function CardPayDialog({ orderId, amount, tip, onApproved, onCancel }: { orderId: number; amount: number; tip: number; onApproved: (r: CardResult) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const cur = t('common.currency');
  const q = useQuery({ queryKey: ['card-terminals'], queryFn: cardApi.list });
  const [phase, setPhase] = useState<'pick' | 'wait' | 'result' | 'manual'>('pick');
  const [term, setTerm] = useState<CardTerminal | null>(null);
  const [res, setRes] = useState<CardResult | null>(null);
  const started = useRef(false);
  const total = Math.round((amount + tip) * 100) / 100;
  const terminals = (q.data ?? []).filter((x) => x.isActive);

  const run = async (x: CardTerminal) => {
    setTerm(x); setPhase('wait'); setRes(null);
    try { setRes(await cardApi.charge({ terminalId: x.id, orderId, amount, tip })); }
    catch (e: any) { const d = e?.response?.data; setRes(d?.status ? d : { id: 0, status: 'error', approved: false, amount: total, authCode: null, last4: null, brand: null, installments: 1, message: d?.message || t('card.error'), isTest: false, code: d?.code }); }
    setPhase('result');
  };
  // the default terminal of this device starts at once, unless the device is set to ask when several exist
  useEffect(() => {
    if (!q.data || started.current) return; started.current = true;
    const p = cardPrefs.get(), list = q.data.filter((x) => x.isActive);
    const def = list.find((x) => x.id === p.defaultId) ?? (list.length === 1 ? list[0] : null);
    if (def && !(p.askWhenMany && list.length > 1)) run(def);
  }, [q.data]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- manual entry (approval of a stand-alone terminal) ----
  const [last4, setLast4] = useState(''), [auth, setAuth] = useState(''), [brand, setBrand] = useState(''), [inst, setInst] = useState(1), [busy, setBusy] = useState(false);
  const okManual = /^\d{4}$/.test(last4);
  const submitManual = async () => {
    setBusy(true);
    try { onApproved(await cardApi.record({ orderId, amount, tip, last4, authCode: auth, brand, installments: inst, terminalId: term?.id ?? null })); }
    catch { setRes({ id: 0, status: 'error', approved: false, amount: total, authCode: null, last4: null, brand: null, installments: 1, message: t('common.error'), isTest: false }); setPhase('result'); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 z-[80] flex items-center justify-center p-3" onClick={phase === 'pick' || phase === 'manual' || (phase === 'result' && !res?.approved) ? onCancel : undefined}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-md p-5 max-h-[94dvh] overflow-y-auto text-gray-900 dark:text-gray-100" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">💳 {t('card.title')}</h2>
        <div className="text-3xl font-extrabold text-brand-600 dark:text-brand-400 my-2" dir="ltr">{cur}{total.toFixed(2)}</div>

        {phase === 'pick' && (q.isLoading ? <p className="py-6 text-center text-gray-400">…</p> : <>
          <div className="text-sm font-semibold mb-2">{t('card.chooseTerminal')}</div>
          <div className="grid gap-2 mb-3">
            {terminals.map((x) => <button key={x.id} type="button" className={`${chip(false)} text-start`} onClick={() => run(x)}>💳 {x.name}</button>)}
            <button type="button" className={`${chip(false)} text-start`} onClick={() => setPhase('manual')}>{t('card.manual')}</button>
          </div>
          <button type="button" className="w-full min-h-[48px] rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={onCancel}>{t('common.cancel')}</button></>)}

        {phase === 'wait' && <div className="py-8 text-center space-y-4">
          <div className="mx-auto w-14 h-14 rounded-full border-4 border-brand-500 border-t-transparent animate-spin" />
          <p className="font-semibold">{term?.name}</p><p className="text-gray-500 dark:text-gray-400">{t('card.waiting')}</p></div>}

        {phase === 'result' && res && <div className="space-y-3">
          <div className={`rounded-2xl p-4 text-center ${res.approved ? 'bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200' : 'bg-red-50 dark:bg-red-900/30 text-red-800 dark:text-red-200'}`}>
            <div className="text-4xl">{res.approved ? '✅' : '❌'}</div>
            <div className="font-bold text-lg">{res.approved ? t('card.approved') : res.status === 'declined' ? t('card.declined') : t('card.error')}</div>
            {res.approved && <div className="text-sm mt-1" dir="ltr">{[res.brand, res.last4 && `•••• ${res.last4}`, res.authCode && `${t('card.approval')} ${res.authCode}`].filter(Boolean).join(' · ')}</div>}
            {res.approved && res.isTest && <div className="text-xs mt-1 opacity-80">{t('card.simNote')}</div>}
            {!res.approved && <div className="text-sm mt-1">{res.code === 'NOT_INTEGRATED' ? t('card.notIntegrated') : res.message}</div>}
          </div>
          {res.approved ? <button type="button" className="w-full min-h-[56px] rounded-xl bg-green-600 text-white font-bold text-lg" onClick={() => onApproved(res)}>{t('card.confirm')}</button>
            : <div className="grid gap-2">
              {term && res.code !== 'NOT_INTEGRATED' && <button type="button" className={chip(false)} onClick={() => run(term)}>🔄 {t('card.tryAgain')}</button>}
              {terminals.length > 1 && <button type="button" className={chip(false)} onClick={() => setPhase('pick')}>💳 {t('card.chooseTerminal')}</button>}
              <button type="button" className={chip(false)} onClick={() => setPhase('manual')}>{t('card.manual')}</button>
              <button type="button" className="min-h-[48px] rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={onCancel}>{t('common.cancel')}</button></div>}
        </div>}

        {phase === 'manual' && <div className="space-y-3">
          <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-xl p-2">{t('card.manualHelp')}</p>
          <div><div className="text-sm font-semibold mb-1">{t('card.last4')}</div><NumInput code={false} integer inputMode="numeric" maxLength={4} className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl tracking-widest text-center" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} /></div>
          <div><div className="text-sm font-semibold mb-1">{t('card.authCode')}</div><NumInput integer inputMode="numeric" className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl text-center" value={auth} onChange={(e) => setAuth(e.target.value.replace(/\D/g, '').slice(0, 12))} /></div>
          <div><div className="text-sm font-semibold mb-1">{t('card.brand')}</div><div className="flex flex-wrap gap-2">{[...BRANDS, t('card.other')].map((b) => <button key={b} type="button" className={chip(brand === b)} onClick={() => setBrand(brand === b ? '' : b)}>{b}</button>)}</div></div>
          <div><div className="text-sm font-semibold mb-1">{t('card.installments')}</div><div className="flex flex-wrap gap-2">{[1, 2, 3, 6, 12].map((n) => <button key={n} type="button" className={chip(inst === n)} onClick={() => setInst(n)}>{n}</button>)}</div></div>
          <div className="flex gap-2"><button type="button" disabled={!okManual || busy} className="flex-1 min-h-[56px] rounded-xl bg-green-600 text-white font-bold disabled:opacity-40" onClick={submitManual}>{t('card.confirm')}</button>
            <button type="button" className="min-h-[56px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={() => (terminals.length ? setPhase('pick') : onCancel())}>{t('card.back')}</button></div>
        </div>}
      </div>
    </div>
  );
}
