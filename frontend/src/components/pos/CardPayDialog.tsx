import { useAuthStore } from '../../store/authStore';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { cardApi, deliveryApi, deviceTerminal, type CardResult, type CardTerminal } from '@/api';
import { cardPrefs } from '@/utils/cardPrefs';
import NumInput from '@/components/common/NumInput';

const BRANDS = ['Visa', 'Mastercard', 'Isracard', 'Amex', 'Diners'];
const chip = (on: boolean) => `min-h-[48px] px-4 rounded-xl border-2 font-semibold ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;

/** After an approval: the credit slip, printed (customer copy / both copies) or sent by SMS. Touch friendly: on-screen keypad for the phone, no typing. */
function SlipActions({ id }: { id: number }) {
  const { t, i18n } = useTranslation();
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const lang = i18n.language.slice(0, 2);
  const go = async (f: () => Promise<{ success: boolean; response?: string }>, ok: string) => {
    setBusy(true); setMsg('');
    try { const r = await f(); setMsg(r.success ? ok : `${t('card.slipFail')}${r.response ? `: ${r.response}` : ''}`); } catch (e: any) { setMsg(`${t('card.slipFail')}: ${e?.response?.data?.message || e?.response?.data?.code || ''}`); }
    setBusy(false);
  };
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
      <div className="text-sm font-semibold">🧾 {t('card.slip')}</div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={chip(false)} onClick={() => go(() => cardApi.slipPrint(id, 'customer', lang), t('card.slipPrinted'))}>🖨 {t('card.slipPrint')}</button>
        <button type="button" disabled={busy} className={chip(false)} onClick={() => go(() => cardApi.slipPrint(id, 'both', lang), t('card.slipPrinted'))}>🖨 {t('card.slipBoth')}</button>
      </div>
      {msg && <div className="text-sm">{msg}</div>}
    </div>
  );
}

/**
 * Takes a card payment: picks the terminal (this device's default, or asks when several exist), makes the terminal charge, and hands back the approved
 * card payment (its id goes with the payment, the server checks it). Or the cashier enters the approval of a stand-alone terminal by hand.
 */
export default function CardPayDialog({ orderId, amount, tip, preferKeyed, onApproved, onCancel }: { orderId: number; preferKeyed?: boolean; amount: number; tip: number; onApproved: (r: CardResult) => void; onCancel: () => void }) {
  const { t, i18n } = useTranslation();
  const cur = t('common.currency');
  const q = useQuery({ queryKey: ['card-terminals'], queryFn: cardApi.list });
  const isManager = ['admin', 'manager'].includes(useAuthStore((s) => s.employee?.role) || '');
  const [phase, setPhase] = useState<'pick' | 'wait' | 'result' | 'manual' | 'keyed'>('pick');
  const [term, setTerm] = useState<CardTerminal | null>(null);
  const [res, setRes] = useState<CardResult | null>(null);
  const started = useRef(false);
  const total = Math.round((amount + tip) * 100) / 100;
  const { data: dlv } = useQuery({ queryKey: ['order-delivery', orderId], queryFn: () => deliveryApi.order(orderId), staleTime: 60000 });   // a phone order: the number is already known
  const savedQ = useQuery({ queryKey: ['saved-cards', dlv?.phone], queryFn: () => cardApi.saved(dlv!.phone!), enabled: !!dlv?.phone && String(dlv.phone).replace(/\D/g, '').length >= 7 });
  const [saveCard, setSaveCard] = useState(false);
  const terminals = (q.data ?? []).filter((x) => x.isActive);

  const run = async (x: CardTerminal, keyed?: { cardNumber: string; expMMYY: string; cvv?: string; holderId?: string; phone?: string }, installments?: number, more?: { saveCard?: boolean; savedCardId?: number }) => {
    setTerm(x); setPhase('wait'); setRes(null); if (!keyed && !more?.savedCardId) setWasKeyed(false);
    try { const r = await cardApi.charge({ terminalId: x.id, orderId, amount, tip, installments, keyed, savePhone: dlv?.phone || undefined, ...more, tillId: deviceTerminal.get(), lang: i18n.language.slice(0, 2) }); if (r.approved) { onApproved(r); return; } setRes(r); }
    catch (e: any) { const d = e?.response?.data; setRes(d?.status ? d : { id: 0, status: 'error', approved: false, amount: total, authCode: null, last4: null, brand: null, installments: 1, message: d?.message || t('card.error'), isTest: false, code: d?.code }); }
    setPhase('result');
  };
  // the default terminal of this device starts at once, unless the device is set to ask when several exist
  useEffect(() => {
    if (!q.data || started.current) return; started.current = true;
    const p = cardPrefs.get(), list = q.data.filter((x) => x.isActive);
    const kt = list.find((x) => x.canKey);
    if (preferKeyed && kt) { setTerm(kt); setPhase('keyed'); return; }        // a phone order: the customer gives the card by phone, so the typing form comes first
    const def = list.find((x) => x.id === p.defaultId) ?? (list.length === 1 ? list[0] : null);
    if (def && !(p.askWhenMany && list.length > 1)) { if (def.keyedOnly) { setTerm(def); setPhase('keyed'); } else run(def); }
  }, [q.data]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- card typed by hand (phone / delivery orders): goes straight to the processor, kept nowhere, cleared right after ----
  const [kNum, setKNum] = useState(''), [kExp, setKExp] = useState(''), [kCvv, setKCvv] = useState(''), [kId, setKId] = useState(''), [kPhone, setKPhone] = useState(''), [kInst, setKInst] = useState(1), [wasKeyed, setWasKeyed] = useState(false);
  useEffect(() => { if (dlv?.phone && !kPhone) setKPhone(dlv.phone); }, [dlv]);   // eslint-disable-line react-hooks/exhaustive-deps
  const wipe = () => { setKNum(''); setKExp(''); setKCvv(''); setKId(''); setKPhone(''); };
  const keyTerms = terminals.filter((x) => x.canKey);
  const okKeyed = kNum.replace(/\D/g, '').length >= 12 && /^(0[1-9]|1[0-2])\d\d$/.test(kExp) && kCvv.replace(/\D/g, '').length >= 3;
  const submitKeyed = () => { const x = term && term.canKey ? term : keyTerms[0]; if (!x || !okKeyed) return; const k = { cardNumber: kNum, expMMYY: kExp, cvv: kCvv, holderId: kId, phone: kPhone }; wipe(); setWasKeyed(true); run(x, k, kInst, { saveCard: saveCard && !!x.canToken }); };
  const savedHere = (savedQ.data ?? []).filter((c) => keyTerms.some((x) => x.id === c.terminalId && x.canToken));
  const [savedNo, setSavedNo] = useState(false);       // the customer said it is another card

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
            {terminals.filter((x) => !x.keyedOnly).map((x) => <button key={x.id} type="button" className={`${chip(false)} text-start`} onClick={() => run(x)}>💳 {x.name}</button>)}
            {keyTerms.length > 0 && <button type="button" className={`${chip(false)} text-start`} onClick={() => { setTerm(keyTerms[0]); setPhase('keyed'); }}>⌨️ {t('card.keyed')}</button>}
            <button type="button" className={`${chip(false)} text-start`} onClick={() => setPhase('manual')}>{t('card.manual')}</button>
          </div>
          <button type="button" className="w-full min-h-[48px] rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={onCancel}>{t('common.cancel')}</button></>)}

        {phase === 'wait' && <div className="py-8 text-center space-y-4">
          <div className="mx-auto w-14 h-14 rounded-full border-4 border-brand-500 border-t-transparent animate-spin" />
          <p className="font-semibold">{term?.name}</p><p className="text-gray-500 dark:text-gray-400">{t(wasKeyed ? 'card.waitingKeyed' : 'card.waiting')}</p></div>}

        {phase === 'result' && res && <div className="space-y-3">
          <div className={`rounded-2xl p-4 text-center ${res.approved ? 'bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200' : 'bg-red-50 dark:bg-red-900/30 text-red-800 dark:text-red-200'}`}>
            <div className="text-4xl">{res.approved ? '✅' : res.unknown || res.code === 'UNKNOWN_PENDING' ? '⚠️' : '❌'}</div>
            <div className="font-bold text-lg">{res.approved ? t('card.approved') : res.unknown || res.code === 'UNKNOWN_PENDING' ? t('card.unknownTitle') : res.status === 'declined' ? t('card.declined') : t('card.error')}</div>
            {res.approved && <div className="text-sm mt-1" dir="ltr">{[res.brand, res.last4 && `•••• ${res.last4}`, res.authCode && `${t('card.approval')} ${res.authCode}`].filter(Boolean).join(' · ')}</div>}
            {res.approved && res.isTest && <div className="text-xs mt-1 opacity-80">{t('card.simNote')}</div>}
            {!res.approved && <div className="text-sm mt-1">{res.code === 'NOT_INTEGRATED' ? t('card.notIntegrated') : res.unknown || res.code === 'UNKNOWN_PENDING' ? t('card.unknownBody') : res.message}</div>}
          </div>
          {res.approved ? <div className="grid gap-2"><button type="button" className="sticky top-0 z-10 w-full min-h-[56px] rounded-xl bg-green-600 text-white font-bold text-lg" onClick={() => onApproved(res)}>{t('card.confirm')}</button>
              {res.canCancel && res.id > 0 && <button type="button" className="min-h-[48px] rounded-xl bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-200 font-semibold" onClick={async () => {
                if (!window.confirm(t('card.cancelAsk'))) return;
                try { const c = await cardApi.cancelCharge(res.id, i18n.language); if (c.success) { setRes({ ...res, approved: false, canCancel: false, status: 'cancelled', message: t('card.cancelled') }); } else window.alert(c.message || t('common.error')); }
                catch (e: any) { window.alert(e?.response?.data?.message || t('common.error')); }
              }}>↩️ {t('card.cancelCharge')}</button>}</div>
            : <div className="grid gap-2">
              {isManager && (term || keyTerms[0]) && <button type="button" className={chip(false)} onClick={async () => { if (!(await cardApi.shvaChargeLog((term || keyTerms[0]).id))) window.alert(t('card.noChargeLog')); }}>{t('card.shvaChargeLog')}</button>}
              {(res.unknown || res.code === 'UNKNOWN_PENDING') && res.id > 0 && isManager && <button type="button" className={chip(false)} onClick={async () => { if (!window.confirm(t('card.notChargedAsk'))) return; try { await cardApi.resolveUnknown(res.id); setRes({ ...res, unknown: false, code: undefined, status: 'cancelled', message: t('card.notChargedDone') }); } catch { window.alert(t('common.error')); } }}>✔️ {t('card.notCharged')}</button>}
              {term && res.code !== 'NOT_INTEGRATED' && !res.unknown && res.code !== 'UNKNOWN_PENDING' && <button type="button" className={chip(false)} onClick={() => (wasKeyed ? setPhase('keyed') : run(term))}>🔄 {t('card.tryAgain')}</button>}
              {terminals.length > 1 && <button type="button" className={chip(false)} onClick={() => setPhase('pick')}>💳 {t('card.chooseTerminal')}</button>}
              {keyTerms.length > 0 && <button type="button" className={chip(false)} onClick={() => { setTerm(keyTerms[0]); setPhase('keyed'); }}>⌨️ {t('card.keyed')}</button>}
              <button type="button" className={chip(false)} onClick={() => setPhase('manual')}>{t('card.manual')}</button>
              <button type="button" className="min-h-[48px] rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={onCancel}>{t('common.cancel')}</button></div>}
          {res.approved && res.hasSlip && res.id > 0 && <SlipActions id={res.id} />}
        </div>}

        {phase === 'keyed' && savedHere.length > 0 && !savedNo && <div className="space-y-3">
          <p className="text-sm font-semibold text-gray-700 dark:text-gray-200">{t('card.savedAsk', { defaultValue: 'Ask the customer: is the card the one ending in…' })}</p>
          {savedHere.map((c) => <div key={c.id} className="rounded-2xl border-2 border-brand-300 p-3 space-y-2">
            <div className="text-center text-3xl font-bold tracking-widest" dir="ltr">{c.brand ? c.brand + ' ' : ''}•••• {c.last4}</div>
            <button type="button" className="w-full min-h-[56px] rounded-xl bg-green-600 text-white font-bold text-lg" onClick={() => { const x = keyTerms.find((k) => k.id === c.terminalId)!; setWasKeyed(true); run(x, undefined, kInst, { savedCardId: c.id }); }}>✔ {t('card.savedYes', { defaultValue: 'Yes — charge' })} {cur}{total.toFixed(2)}</button></div>)}
          <button type="button" className={`${chip(false)} w-full`} onClick={() => setSavedNo(true)}>{t('card.savedNo', { defaultValue: 'No — another card' })}</button>
        </div>}
        {phase === 'keyed' && (savedHere.length === 0 || savedNo) && <div data-flow className="space-y-3">
          <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-xl p-2">{t('card.keyedWarn')}</p>
          <div><div className="text-sm font-semibold mb-1">{t('card.cardNumber')}</div><NumInput code autoFocus maxLength={19} className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl tracking-wider text-center" value={kNum} onChange={(e) => setKNum(e.target.value.replace(/\D/g, '').slice(0, 19))} /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><div className="text-sm font-semibold mb-1">{t('card.expiry')}</div><NumInput code maxLength={4} className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl text-center" value={kExp} onChange={(e) => setKExp(e.target.value.replace(/\D/g, '').slice(0, 4))} /></div>
            <div><div className="text-sm font-semibold mb-1">{t('card.cvv')}</div><NumInput code maxLength={4} className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl text-center" value={kCvv} onChange={(e) => setKCvv(e.target.value.replace(/\D/g, '').slice(0, 4))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><div className="text-sm font-semibold mb-1">{t('card.holderId')}</div><NumInput code className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl text-center" value={kId} onChange={(e) => setKId(e.target.value.replace(/\D/g, '').slice(0, 12))} /></div>
            <div><div className="text-sm font-semibold mb-1">{t('card.phone')}</div><NumInput phone className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl text-center" value={kPhone} onChange={(e) => setKPhone(e.target.value.slice(0, 20))} /></div>
          </div>
          {!!term?.canToken && !!dlv?.phone && <button type="button" className={`${chip(saveCard)} w-full text-start`} onClick={() => setSaveCard((v) => !v)}>{saveCard ? '☑' : '☐'} {t('card.saveForNext', { defaultValue: 'Save the card for the next order (the customer agrees). Only a token is kept, never the number.' })}</button>}
          <div><div className="text-sm font-semibold mb-1">{t('card.installments')}</div><div className="flex flex-wrap gap-2">{[1, 2, 3, 6, 12].map((n) => <button key={n} type="button" className={chip(kInst === n)} onClick={() => setKInst(n)}>{n}</button>)}</div></div>
          <div className="flex gap-2"><button type="button" disabled={!okKeyed} className="flex-1 min-h-[56px] rounded-xl bg-green-600 text-white font-bold disabled:opacity-40" onClick={submitKeyed}>{t('card.charge')} {cur}{total.toFixed(2)}</button>
            <button type="button" className="min-h-[56px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={() => { wipe(); if (terminals.filter((x) => !x.keyedOnly).length || terminals.length > 1) setPhase('pick'); else onCancel(); }}>{t('card.back')}</button></div>
        </div>}

        {phase === 'manual' && <div className="space-y-3">
          <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-xl p-2">{t('card.manualHelp')}</p>
          <div><div className="text-sm font-semibold mb-1">{t('card.last4')}</div><NumInput code maxLength={4} className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl tracking-widest text-center" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} /></div>
          <div><div className="text-sm font-semibold mb-1">{t('card.authCode')}</div><NumInput code className="w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl text-center" value={auth} onChange={(e) => setAuth(e.target.value.replace(/\D/g, '').slice(0, 12))} /></div>
          <div><div className="text-sm font-semibold mb-1">{t('card.brand')}</div><div className="flex flex-wrap gap-2">{[...BRANDS, t('card.other')].map((b) => <button key={b} type="button" className={chip(brand === b)} onClick={() => setBrand(brand === b ? '' : b)}>{b}</button>)}</div></div>
          <div><div className="text-sm font-semibold mb-1">{t('card.installments')}</div><div className="flex flex-wrap gap-2">{[1, 2, 3, 6, 12].map((n) => <button key={n} type="button" className={chip(inst === n)} onClick={() => setInst(n)}>{n}</button>)}</div></div>
          <div className="flex gap-2"><button type="button" disabled={!okManual || busy} className="flex-1 min-h-[56px] rounded-xl bg-green-600 text-white font-bold disabled:opacity-40" onClick={submitManual}>{t('card.confirm')}</button>
            <button type="button" className="min-h-[56px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={() => (terminals.length ? setPhase('pick') : onCancel())}>{t('card.back')}</button></div>
        </div>}
      </div>
    </div>
  );
}
