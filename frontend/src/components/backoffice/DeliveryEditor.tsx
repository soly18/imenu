import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import NumInput from '@/components/common/NumInput';
import { deliveryApi, type DeliveryZone, type Courier } from '@/api';

const inp = 'w-full min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100';
const btn = 'min-h-[48px] px-5 rounded-xl font-semibold';

/** Delivery zones (a fee, a minimum order, the usual time) and the couriers. */
export default function DeliveryEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const zones = useQuery({ queryKey: ['delivery-zones'], queryFn: deliveryApi.zones });
  const couriers = useQuery({ queryKey: ['delivery-couriers'], queryFn: deliveryApi.couriers });
  const [z, setZ] = useState<Partial<DeliveryZone> | null>(null);
  const [c, setC] = useState<Partial<Courier> | null>(null);
  const done = () => { toast.success(t('card.saved')); qc.invalidateQueries({ queryKey: ['delivery-zones'] }); qc.invalidateQueries({ queryKey: ['delivery-couriers'] }); };
  const fail = () => toast.error(t('common.error'));
  return (
    <div className="space-y-8 max-w-2xl">
      <section className="space-y-2">
        <h2 className="font-bold text-lg text-gray-900 dark:text-gray-100">{t('delivery.zones')}</h2>
        {(zones.data ?? []).map((x) => <button key={x.id} type="button" onClick={() => setZ(x)} className={`w-full text-start min-h-[52px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 ${x.isActive ? '' : 'opacity-50'}`}>
          <b>{x.name}</b> · ₪{x.fee.toFixed(2)} · {t('delivery.minOrder')} ₪{x.minOrder.toFixed(0)} · {x.etaMinutes} {t('delivery.min')}</button>)}
        <button type="button" className={`${btn} bg-brand-600 text-white`} onClick={() => setZ({ name: '', fee: 0, minOrder: 0, etaMinutes: 45, isActive: true })}>＋ {t('delivery.addZone')}</button>
        {z && <div className="rounded-2xl border border-gray-300 dark:border-gray-600 p-3 space-y-2 bg-white dark:bg-gray-800">
          <input className={inp} placeholder={t('delivery.zoneName')} value={z.name || ''} onChange={(e) => setZ({ ...z, name: e.target.value })} />
          <div className="grid grid-cols-3 gap-2">
            <div><div className="text-xs mb-1">{t('delivery.fee')}</div><NumInput className={inp} dir="ltr" label={t('delivery.fee')} value={z.fee ?? 0} onChange={(e) => setZ({ ...z, fee: Number(e.target.value) })} /></div>
            <div><div className="text-xs mb-1">{t('delivery.minOrder')}</div><NumInput className={inp} dir="ltr" label={t('delivery.minOrder')} value={z.minOrder ?? 0} onChange={(e) => setZ({ ...z, minOrder: Number(e.target.value) })} /></div>
            <div><div className="text-xs mb-1">{t('delivery.min')}</div><NumInput integer className={inp} dir="ltr" label={t('delivery.min')} value={z.etaMinutes ?? 45} onChange={(e) => setZ({ ...z, etaMinutes: Number(e.target.value) })} /></div>
          </div>
          <label className="flex items-center gap-3 min-h-[44px]"><input type="checkbox" className="w-6 h-6" checked={z.isActive !== false} onChange={(e) => setZ({ ...z, isActive: e.target.checked })} /> {t('delivery.active')}</label>
          <div className="flex gap-2"><button type="button" className={`${btn} bg-gray-100 dark:bg-gray-700`} onClick={() => setZ(null)}>{t('common.cancel')}</button>
            <button type="button" className={`${btn} flex-1 bg-brand-600 text-white`} onClick={async () => { try { await deliveryApi.saveZone(z.id ?? 'new', z); setZ(null); done(); } catch { fail(); } }}>{t('common.save')}</button></div>
        </div>}
      </section>
      <section className="space-y-2">
        <h2 className="font-bold text-lg text-gray-900 dark:text-gray-100">{t('delivery.couriers')}</h2>
        {(couriers.data ?? []).map((x) => <button key={x.id} type="button" onClick={() => setC(x)} className={`w-full text-start min-h-[52px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 ${x.isActive ? '' : 'opacity-50'}`}><b>🏍 {x.name}</b> {x.phone ? <span dir="ltr">· {x.phone}</span> : null}</button>)}
        <button type="button" className={`${btn} bg-brand-600 text-white`} onClick={() => setC({ name: '', phone: '', isActive: true })}>＋ {t('delivery.addCourier')}</button>
        {c && <div className="rounded-2xl border border-gray-300 dark:border-gray-600 p-3 space-y-2 bg-white dark:bg-gray-800">
          <input className={inp} placeholder={t('delivery.name')} value={c.name || ''} onChange={(e) => setC({ ...c, name: e.target.value })} />
          <NumInput phone dir="ltr" className={inp} label={t('delivery.phone')} value={c.phone || ''} onChange={(e) => setC({ ...c, phone: e.target.value })} />
          <label className="flex items-center gap-3 min-h-[44px]"><input type="checkbox" className="w-6 h-6" checked={c.isActive !== false} onChange={(e) => setC({ ...c, isActive: e.target.checked })} /> {t('delivery.active')}</label>
          <div className="flex gap-2"><button type="button" className={`${btn} bg-gray-100 dark:bg-gray-700`} onClick={() => setC(null)}>{t('common.cancel')}</button>
            <button type="button" className={`${btn} flex-1 bg-brand-600 text-white`} onClick={async () => { try { await deliveryApi.saveCourier(c.id ?? 'new', c); setC(null); done(); } catch { fail(); } }}>{t('common.save')}</button></div>
        </div>}
      </section>
    </div>
  );
}
