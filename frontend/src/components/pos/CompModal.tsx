import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import type { MenuItem } from '@imenu25/shared';
import { compApi, menuApi } from '@/api';
import NumInput from '@/components/common/NumInput';
import { localName } from '@/utils/localName';

const REASONS = ['late', 'wrong', 'cold', 'quality', 'missing', 'birthday', 'vip', 'other'];
const chip = (on: boolean) => `min-h-[48px] px-4 rounded-xl border-2 font-semibold ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`;
const inp = 'w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xl text-center';
type Tab = 'discount' | 'line' | 'credit' | 'item';

/** Gifts and compensations: on this order (a discount, a free dish) or for the customer's next order (a credit, a free dish). Touch only. */
export default function CompModal({ orderId, phone: knownPhone, lines, onDone, onClose }: { orderId: number; phone?: string | null; lines: { id: number; name: string; total: number; menuItemId?: number | null }[]; onDone: () => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<Tab>('discount');
  const [reason, setReason] = useState('late');
  const [amount, setAmount] = useState(''), [pct, setPct] = useState<number | null>(null);
  const [lineId, setLineId] = useState<number | null>(null);
  const [phone, setPhone] = useState(knownPhone || '');
  const [group, setGroup] = useState<number | null>(null), [dish, setDish] = useState<MenuItem | null>(null);
  const [pin, setPin] = useState(''), [needPin, setNeedPin] = useState<number | null>(null), [busy, setBusy] = useState(false);
  const groups = useQuery({ queryKey: ['menu-groups'], queryFn: () => menuApi.groups(), enabled: tab === 'item' });
  const dishes = useQuery({ queryKey: ['menu-items', group], queryFn: () => menuApi.items(group ?? undefined), enabled: tab === 'item' && group != null });
  const lineOpts = lines.filter((l) => l.menuItemId && l.total > 0);
  const nextTab = tab === 'credit' || tab === 'item';
  const ok = tab === 'discount' ? (Number(amount) > 0 || pct != null) : tab === 'line' ? lineId != null : tab === 'credit' ? Number(amount) > 0 && phone.replace(/\D/g, '').length >= 7 : !!dish && phone.replace(/\D/g, '').length >= 7;

  const go = async () => {
    if (!ok || busy) return; setBusy(true);
    const managerPin = pin || undefined;
    try {
      if (tab === 'discount') await compApi.give({ orderId, kind: 'discount', ...(pct != null ? { percent: pct } : { amount: Number(amount) }), reason, managerPin });
      else if (tab === 'line') await compApi.give({ orderId, kind: 'line', itemId: lineId!, reason, managerPin });
      else if (tab === 'credit') await compApi.credit({ phone, kind: 'credit', amount: Number(amount), reason, orderId, managerPin });
      else await compApi.credit({ phone, kind: 'item', menuItemId: dish!.id, reason, orderId, managerPin });
      toast.success('🎁 ' + t('comp.done')); onDone(); onClose();
    } catch (e: any) {
      const d = e?.response?.data;
      if (d?.code === 'NEEDS_MANAGER') { setNeedPin(Number(d.limit)); if (pin) toast.error(t('auth.invalidPin')); setPin(''); }
      else if (d?.code === 'BAD_AMOUNT') toast.error(t('comp.badAmount'));
      else toast.error(t('common.error'));
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-3" onClick={onClose}>
      <div data-flow className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-lg p-5 max-h-[94dvh] overflow-y-auto space-y-3 text-gray-900 dark:text-gray-100" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">🎁 {t('comp.title')}</h2>
        <div className="text-xs font-bold uppercase tracking-wide text-brand-700 dark:text-brand-300">{t('comp.thisOrder')}</div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={chip(tab === 'discount')} onClick={() => setTab('discount')}>🏷️ {t('comp.discount')}</button>
          <button type="button" className={chip(tab === 'line')} onClick={() => setTab('line')}>🍽️ {t('comp.freeDish')}</button>
        </div>
        <div className="text-xs font-bold uppercase tracking-wide text-brand-700 dark:text-brand-300">{t('comp.nextOrder')}</div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={chip(tab === 'credit')} onClick={() => setTab('credit')}>💳 {t('comp.credit')}</button>
          <button type="button" className={chip(tab === 'item')} onClick={() => setTab('item')}>🎁 {t('comp.nextDish')}</button>
        </div>

        <div className="text-sm font-semibold pt-1">{t('comp.reason')}</div>
        <div className="flex flex-wrap gap-2">{REASONS.map((r) => <button key={r} type="button" className={chip(reason === r)} onClick={() => setReason(r)}>{t(`comp.reasons.${r}`)}</button>)}</div>

        {(tab === 'discount' || tab === 'credit') && <div className="space-y-2">
          <div className="text-sm font-semibold">{t('comp.amount')} (₪)</div>
          <div className="flex flex-wrap gap-2">{[5, 10, 20, 30, 50].map((n) => <button key={n} type="button" className={chip(pct == null && amount === String(n))} onClick={() => { setPct(null); setAmount(String(n)); }}>₪{n}</button>)}
            {tab === 'discount' && [10, 20, 50, 100].map((n) => <button key={'p' + n} type="button" className={chip(pct === n)} onClick={() => { setPct(n); setAmount(''); }}>{n}%</button>)}</div>
          <NumInput className={inp} dir="ltr" label={t('comp.amount')} value={amount} onChange={(e) => { setPct(null); setAmount(e.target.value); }} placeholder="₪" />
        </div>}

        {tab === 'line' && <div className="space-y-2">
          <div className="text-sm font-semibold">{t('comp.whichDish')}</div>
          {lineOpts.length === 0 && <p className="text-sm text-gray-500">{t('comp.noDishes')}</p>}
          <div className="grid gap-2">{lineOpts.map((l) => <button key={l.id} type="button" className={`${chip(lineId === l.id)} text-start flex justify-between`} onClick={() => setLineId(l.id)}><span>{l.name}</span><span dir="ltr">₪{l.total.toFixed(2)}</span></button>)}</div>
        </div>}

        {tab === 'item' && <div className="space-y-2">
          <div className="text-sm font-semibold">{t('comp.whichDish')}{dish ? ` — ${localName(dish, i18n.language)}` : ''}</div>
          <div className="flex flex-wrap gap-2">{(groups.data ?? []).map((g: any) => <button key={g.id} type="button" className={chip(group === g.id)} onClick={() => { setGroup(g.id); setDish(null); }}>{localName(g, i18n.language)}</button>)}</div>
          {group != null && <div className="flex flex-wrap gap-2">{(dishes.data ?? []).map((m) => <button key={m.id} type="button" className={chip(dish?.id === m.id)} onClick={() => setDish(m)}>{localName(m, i18n.language)}</button>)}</div>}
        </div>}

        {nextTab && <div><div className="text-sm font-semibold mb-1">{t('comp.customerPhone')}</div><NumInput phone dir="ltr" className={inp} label={t('comp.customerPhone')} value={phone} onChange={(e) => setPhone(e.target.value)} /></div>}

        {needPin != null && <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 p-3 space-y-2">
          <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">{t('comp.needManager', { limit: needPin })}</p>
          <NumInput code dir="ltr" className={inp} label={t('comp.managerPin')} value={pin} onChange={(e) => setPin(e.target.value)} placeholder={t('comp.managerPin')} />
        </div>}

        <div className="flex gap-2 pt-1">
          <button type="button" disabled={!ok || busy || (needPin != null && !pin)} className="flex-1 min-h-[56px] rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={go}>🎁 {t('comp.give')}</button>
          <button type="button" className="min-h-[56px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={onClose}>{t('common.cancel')}</button>
        </div>
      </div>
    </div>
  );
}
