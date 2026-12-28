import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import NumInput, { flowKey } from '@/components/common/NumInput';
import { deliveryApi, type DeliveryInput, type DeliveryHistory } from '@/api';

const chip = (on: boolean) => `min-h-[48px] px-4 rounded-xl border-2 font-semibold ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
const inp = 'w-full min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100';

/**
 * Take-away / delivery details of the current order. Built for a touch screen: the phone goes in on the app's keypad, a known number brings back its last addresses
 * as buttons, the zone, the time and the way of paying are buttons. Only a NEW address or name is typed.
 */
export default function DeliveryDialog({ orderId, onSave, onClose }: { orderId: number | null; onSave: (b: DeliveryInput, repeat?: DeliveryHistory) => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const zones = useQuery({ queryKey: ['delivery-zones'], queryFn: deliveryApi.zones });
  const couriers = useQuery({ queryKey: ['delivery-couriers'], queryFn: deliveryApi.couriers });
  const [f, setF] = useState<DeliveryInput>({ kind: 'delivery', contactName: '', phone: '', address: '', city: '', floorNotes: '', zoneId: null, fee: null, promisedAt: null, courierId: null, payMode: 'at_door' });
  const [mins, setMins] = useState<number | null>(null);   // promised: null = as soon as possible
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<DeliveryHistory[]>([]);
  const [openId, setOpenId] = useState<number | null>(null);      // the old order whose dishes are listed
  const [on, setOn] = useState<Record<string, boolean>>({});         // `${orderId}:${line}` → ticked by the teller (nothing is ticked by default)
  const rep: DeliveryHistory | null = (() => { const lines = hist.flatMap((h) => h.lines.filter((_, i) => on[`${h.orderId}:${i}`] === true)); return lines.length ? { orderId: 0, at: '', total: 0, kind: 'delivery', lines } : null; })();
  const [saved, setSaved] = useState<{ name: string | null; address: string; city: string | null; floorNotes: string | null; zoneId: number | null; orders: number }[]>([]);
  const up = (p: Partial<DeliveryInput>) => setF((x) => ({ ...x, ...p }));
  const activeZones = (zones.data ?? []).filter((z) => z.isActive);

  useEffect(() => { if (orderId) deliveryApi.order(orderId).then((d) => { if (d) setF({ kind: d.kind, contactName: d.contactName || '', phone: d.phone || '', address: d.address || '', city: d.city || '', floorNotes: d.floorNotes || '', zoneId: d.zoneId, fee: d.fee, promisedAt: d.promisedAt, courierId: d.courierId, payMode: d.payMode }); }).catch(() => undefined); }, [orderId]);
  // a phone number that is known: its name and its last addresses come back
  useEffect(() => {
    const ph = f.phone.replace(/\D/g, '');
    if (ph.length < 7) { setSaved([]); setHist([]); setOn({}); setOpenId(null); return; }
    const h = setTimeout(() => { if (!orderId) deliveryApi.history(ph).then(setHist).catch(() => undefined); deliveryApi.lookup(ph).then((r) => { setSaved(r.addresses); if (r.contact?.name) setF((x) => (x.contactName ? x : { ...x, contactName: r.contact!.name })); }).catch(() => undefined); }, 350);
    return () => clearTimeout(h);
  }, [f.phone]);

  const pickZone = (id: number) => { const z = activeZones.find((x) => x.id === id); up({ zoneId: id, fee: z ? z.fee : f.fee }); if (z && mins === null && f.promisedAt === null) { /* the ETA of the zone is offered as the first time button */ } };
  const eta = activeZones.find((z) => z.id === f.zoneId)?.etaMinutes ?? 45;
  const times = Array.from(new Set([20, 30, eta, 60, 90])).sort((a, b) => a - b);
  const delivery = f.kind === 'delivery';
  const ok = (f.phone.replace(/\D/g, '').length >= 7 || f.contactName.trim()) && (!delivery || f.address.trim());

  const save = async () => {
    setBusy(true);
    try { await onSave({ ...f, promisedAt: mins === null ? f.promisedAt : new Date(Date.now() + mins * 60000).toISOString() }, rep ?? undefined); onClose(); }
    catch (e: any) { toast.error(e?.response?.data?.code === 'ADDRESS_REQUIRED' ? t('delivery.needAddress') : t('common.error')); }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-3" onClick={onClose}>
      <div data-flow className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-lg p-5 max-h-[94dvh] overflow-y-auto space-y-3 text-gray-900 dark:text-gray-100" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">🛵 {t('delivery.title')}</h2>
        <div className="flex gap-2">
          <button type="button" className={`${chip(delivery)} flex-1`} onClick={() => up({ kind: 'delivery' })}>🛵 {t('delivery.delivery')}</button>
          <button type="button" className={`${chip(!delivery)} flex-1`} onClick={() => up({ kind: 'takeaway', fee: 0, zoneId: null })}>🥡 {t('delivery.takeaway')}</button>
        </div>
<div className="text-xs font-bold uppercase tracking-wide text-brand-700 dark:text-brand-300 pt-1">1. {t('delivery.step1')}</div>
        <div><div className="text-sm font-semibold mb-1">{t('delivery.phone')}</div><NumInput phone autoFocus dir="ltr" className={inp} label={t('delivery.phone')} value={f.phone} onChange={(e) => up({ phone: e.target.value })} /></div>
        {saved.length > 0 && delivery && <div className="space-y-1">
          <div className="text-xs text-gray-500">{t('delivery.knownAddresses')}</div>
          {saved.map((a, i) => <button key={i} type="button" className={`${chip(f.address === a.address)} w-full text-start`} onClick={() => up({ address: a.address, city: a.city || '', floorNotes: a.floorNotes || '', zoneId: a.zoneId, fee: a.zoneId ? (activeZones.find((z) => z.id === a.zoneId)?.fee ?? f.fee) : f.fee })}>📍 {a.address}{a.city ? `, ${a.city}` : ''}</button>)}
        </div>}
        <div><div className="text-sm font-semibold mb-1">{t('delivery.name')}</div><input enterKeyHint="next" onKeyDown={flowKey} className={inp} value={f.contactName} onChange={(e) => up({ contactName: e.target.value })} /></div>
        {hist.length > 0 && <div className="space-y-1">
          <div className="text-xs font-bold uppercase tracking-wide text-brand-700 dark:text-brand-300 pt-1">2. {t('delivery.step2')}</div>
          {(() => { const cnt = new Map<string, number>(); hist.forEach((h) => h.lines.forEach((l) => cnt.set(l.name, (cnt.get(l.name) || 0) + 1)));
            const fav = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n); const days = Math.max(0, Math.floor((Date.now() - new Date(hist[0].at).getTime()) / 86400000));
            const avg = Math.round(hist.reduce((n, h) => n + h.total, 0) / hist.length);
            return <div className="rounded-xl bg-brand-50 dark:bg-brand-900/30 border border-brand-200 dark:border-brand-800 px-3 py-2 text-sm">
              <div className="font-bold text-brand-800 dark:text-brand-200">⭐ {t('delivery.returning', { defaultValue: 'Returning customer' })}{f.contactName ? ` · ${f.contactName}` : ''}</div>
              <div className="text-gray-700 dark:text-gray-300">{t('delivery.returningInfo', { defaultValue: '{{n}} orders · last one {{d}} days ago · usually ₪{{avg}}', n: hist.length, d: days, avg })}</div>
              {fav.length > 0 && <div className="text-gray-700 dark:text-gray-300">{t('delivery.favorites', { defaultValue: 'Usually orders' })}: {fav.join(' · ')}</div>}
            </div>; })()}
          {hist.map((h) => { const isOpen = openId === h.orderId; const n = h.lines.filter((_, i) => on[`${h.orderId}:${i}`] === true).length;
            return <div key={h.orderId} className="rounded-xl border-2 border-gray-200 dark:border-gray-700">
              <button type="button" className="w-full text-start px-3 py-2 min-h-[48px] flex items-center gap-2" onClick={() => setOpenId(isOpen ? null : h.orderId)}>
                <div className="flex-1"><div className="text-xs text-gray-500">{new Date(h.at).toLocaleDateString()} · {h.kind === 'delivery' ? '🛵' : '🥡'} · ₪{h.total.toFixed(0)}</div>
                  <div className="text-sm">{h.lines.slice(0, 3).map((l) => `${l.quantity}× ${l.name}`).join(', ')}{h.lines.length > 3 ? ' …' : ''}</div></div>
                {n > 0 && <span className="text-xs font-bold text-brand-700 dark:text-brand-300">✓ {n}</span>}
                <span className="text-gray-400">{isOpen ? '▲' : '▼'}</span>
              </button>
              {isOpen && <div className="border-t border-gray-200 dark:border-gray-700 p-2 space-y-1">
                {h.lines.map((l, i) => { const k = `${h.orderId}:${i}`; const isOn = on[k] === true; return (
                  <button key={k} type="button" className={`w-full text-start min-h-[44px] rounded-lg px-2 flex items-center gap-2 ${isOn ? 'bg-brand-50 dark:bg-brand-900/30' : ''}`} onClick={() => setOn((o) => ({ ...o, [k]: !isOn }))}>
                    <span className={`w-6 h-6 rounded border-2 flex items-center justify-center text-sm ${isOn ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-400'}`}>{isOn ? '✓' : ''}</span>
                    <span className="flex-1 text-sm">{l.quantity}× {l.name}{l.notes ? ` (${l.notes})` : ''}</span></button>); })}
              </div>}
            </div>; })}
          <div className="text-xs text-gray-500">{t('delivery.pickHint', { defaultValue: 'Open an order and tick the dishes to add to the new order.' })}</div>
        </div>}
        <div className="text-xs font-bold uppercase tracking-wide text-brand-700 dark:text-brand-300 pt-1">3. {t('delivery.step3')}</div>
        {delivery && <>
          <div className="grid grid-cols-2 gap-2">
            <div className="col-span-2"><div className="text-sm font-semibold mb-1">{t('delivery.address')}</div><input enterKeyHint="next" onKeyDown={flowKey} className={inp} value={f.address} onChange={(e) => up({ address: e.target.value })} /></div>
            <div><div className="text-sm font-semibold mb-1">{t('delivery.city')}</div><input enterKeyHint="next" onKeyDown={flowKey} className={inp} value={f.city} onChange={(e) => up({ city: e.target.value })} /></div>
            <div><div className="text-sm font-semibold mb-1">{t('delivery.floor')}</div><input enterKeyHint="next" onKeyDown={flowKey} className={inp} value={f.floorNotes} onChange={(e) => up({ floorNotes: e.target.value })} /></div>
          </div>
          {activeZones.length > 0 && <div><div className="text-sm font-semibold mb-1">{t('delivery.zone')}</div>
            <div className="flex flex-wrap gap-2">{activeZones.map((z) => <button key={z.id} type="button" className={chip(f.zoneId === z.id)} onClick={() => pickZone(z.id)}>{z.name} · ₪{z.fee.toFixed(0)}</button>)}</div></div>}
          <div><div className="text-sm font-semibold mb-1">{t('delivery.fee')}</div><NumInput className={inp} dir="ltr" label={t('delivery.fee')} value={f.fee ?? 0} onChange={(e) => up({ fee: e.target.value === '' ? 0 : Number(e.target.value) })} /></div>
        </>}
        <div><div className="text-sm font-semibold mb-1">{delivery ? t('delivery.when') : t('delivery.pickup')}</div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={chip(mins === null && !f.promisedAt)} onClick={() => { setMins(null); up({ promisedAt: null }); }}>{t('delivery.asap')}</button>
            {times.map((m) => <button key={m} type="button" className={chip(mins === m)} onClick={() => setMins(m)}>{m} {t('delivery.min')}</button>)}
          </div></div>
<div className="text-xs font-bold uppercase tracking-wide text-brand-700 dark:text-brand-300 pt-1">4. {t('delivery.step4')}</div>
        <div><div className="text-sm font-semibold mb-1">{t('delivery.payHow')}</div>
          <div className="flex flex-wrap gap-2">
            {(['at_door', 'card_now', 'prepaid'] as const).map((m) => <button key={m} type="button" className={chip(f.payMode === m)} onClick={() => up({ payMode: m })}>{m === 'at_door' && !delivery ? t('delivery.pay.at_pickup') : t(`delivery.pay.${m}`)}</button>)}
          </div>{f.payMode === 'card_now' && <div className="text-xs text-gray-500 mt-1">{t('delivery.cardPhoneHint')}</div>}</div>
        {delivery && (couriers.data ?? []).some((c) => c.isActive) && <div><div className="text-sm font-semibold mb-1">{t('delivery.courier')}</div>
          <div className="flex flex-wrap gap-2"><button type="button" className={chip(f.courierId === null)} onClick={() => up({ courierId: null })}>{t('delivery.noCourier')}</button>
            {(couriers.data ?? []).filter((c) => c.isActive).map((c) => <button key={c.id} type="button" className={chip(f.courierId === c.id)} onClick={() => up({ courierId: c.id })}>{c.name}</button>)}</div></div>}
        <div className="flex gap-2 pt-1">
          <button type="button" className="min-h-[56px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" disabled={!ok || busy} className="flex-1 min-h-[56px] rounded-xl bg-brand-600 text-white font-bold text-lg disabled:opacity-40" onClick={save}>{t('common.save')}</button>
        </div>
      </div>
    </div>
  );
}
