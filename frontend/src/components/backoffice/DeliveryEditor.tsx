import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import NumInput from '@/components/common/NumInput';
import { deliveryApi, menuApi, type DeliveryZone, type Courier, type DeliveryMap, type DeliverySource } from '@/api';
type MenuItem = Awaited<ReturnType<typeof menuApi.items>>[number];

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
      <SourcesSection />
      <MappingSection />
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

const chipC = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;

/** The providers that send orders in: on/off, accept by itself or by a tap, the key the provider (or a site) uses, and a test order. */
function SourcesSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['delivery-sources'], queryFn: deliveryApi.sources });
  const [key, setKey] = useState<{ code: string; key: string } | null>(null);
  const save = async (code: string, b: { enabled: boolean; autoAccept: boolean }) => { try { await deliveryApi.saveSource(code, b); qc.invalidateQueries({ queryKey: ['delivery-sources'] }); } catch { toast.error(t('common.error')); } };
  return (
    <section className="space-y-2">
      <h2 className="font-bold text-lg text-gray-900 dark:text-gray-100">{t('delivery.sources')}</h2>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('delivery.sourcesHint')}</p>
      {(q.data ?? []).map((s) => (
        <div key={s.code} className="rounded-2xl border border-gray-300 dark:border-gray-600 p-3 bg-white dark:bg-gray-800 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <b className="me-auto text-gray-900 dark:text-gray-100">{s.name}</b>
            <button type="button" className={chipC(s.enabled)} onClick={() => save(s.code, { enabled: !s.enabled, autoAccept: s.autoAccept })}>{s.enabled ? t('delivery.on') : t('delivery.off')}</button>
            <button type="button" className={chipC(s.autoAccept)} onClick={() => save(s.code, { enabled: s.enabled || true, autoAccept: !s.autoAccept })}>{s.autoAccept ? t('delivery.autoAccept') : t('delivery.manualAccept')}</button>
          </div>
          {s.enabled && <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
            <button type="button" className={chipC(false)} onClick={async () => { if (s.keyTail && !window.confirm(t('delivery.newKeyAsk'))) return; try { setKey({ code: s.code, key: await deliveryApi.newKey(s.code) }); qc.invalidateQueries({ queryKey: ['delivery-sources'] }); } catch { toast.error(t('common.error')); } }}>🔑 {s.keyTail ? t('delivery.newKey') : t('delivery.createKey')}</button>
            {s.keyTail && <span dir="ltr">…{s.keyTail}</span>}
            <button type="button" className={chipC(false)} onClick={async () => { try { await deliveryApi.simulate(s.code); toast.success(t('delivery.testSent')); qc.invalidateQueries({ queryKey: ['delivery-mapping'] }); } catch { toast.error(t('common.error')); } }}>🧪 {t('delivery.testOrder')}</button>
          </div>}
          {s.code === 'wolt' && s.enabled && s.wolt && <WoltBox w={s.wolt} />}
          {s.code === 'gizra' && s.enabled && s.gizra && <GizraBox g={s.gizra} />}
          {key?.code === s.code && <div className="rounded-xl bg-amber-50 dark:bg-amber-900/30 p-3 text-sm space-y-1">
            <div>{t('delivery.keyOnce')}</div>
            <div dir="ltr" className="font-mono break-all select-all text-gray-900 dark:text-gray-100">{key.key}</div>
            <div dir="ltr" className="text-xs text-gray-600 dark:text-gray-300">POST /api/inbound/{s.code} · header x-source-key</div>
          </div>}
        </div>))}
    </section>
  );
}

/** Wolt: API key from Wolt (typed here, never shown again), this server's public address, a client secret made here and shown once, and the webhook address to give Wolt. */
function WoltBox({ w }: { w: NonNullable<DeliverySource['wolt']> }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [key, setKey] = useState(''), [pub, setPub] = useState(w.publicUrl), [venue, setVenue] = useState(w.venueId), [secret, setSecret] = useState('');
  const inp = 'w-full min-h-[44px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100';
  const hook = w.webhookPath && w.webhookBase ? `${w.webhookBase}${w.webhookPath}` : '';
  const lbl = 'text-xs text-gray-600 dark:text-gray-300';
  return (
    <div className="rounded-xl bg-gray-50 dark:bg-gray-900/40 p-3 space-y-2 text-sm text-gray-800 dark:text-gray-200">
      <div className="font-semibold">{t('delivery.wolt.title')}</div>
      <div className={lbl}>{t('delivery.wolt.hint')}</div>
      <div className={lbl}>{t('delivery.gizra.publicHint')}</div>
      <input dir="ltr" className={inp} value={pub} onChange={(e) => setPub(e.target.value)} placeholder="https://pos.analyzadata.co.il" />
      <div className={lbl}>{t('delivery.wolt.keyLabel')}</div>
      <input dir="ltr" type="password" autoComplete="off" className={inp} value={key} onChange={(e) => setKey(e.target.value)} placeholder={w.keySet ? `…${w.keyTail} (${t('delivery.gizra.keep')})` : 'WOLT-API-KEY'} />
      <div className={lbl}>{t('delivery.wolt.venueLabel')}</div>
      <input dir="ltr" className={inp} value={venue} onChange={(e) => setVenue(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={chipC(true)} onClick={async () => { try { await deliveryApi.saveWolt({ apiKey: key, publicUrl: pub, venueId: venue }); setKey(''); qc.invalidateQueries({ queryKey: ['delivery-sources'] }); toast.success(t('delivery.gizra.saved')); } catch { toast.error(t('common.error')); } }}>💾 {t('common.save')}</button>
        <button type="button" className={chipC(false)} onClick={async () => { if (w.secretSet && !window.confirm(t('delivery.wolt.newSecretAsk'))) return; try { setSecret(await deliveryApi.woltSecret()); qc.invalidateQueries({ queryKey: ['delivery-sources'] }); } catch { toast.error(t('common.error')); } }}>🔐 {w.secretSet ? t('delivery.wolt.newSecret') : t('delivery.wolt.createSecret')}</button>
      </div>
      {secret && <div className="rounded-xl bg-amber-50 dark:bg-amber-900/30 p-3 space-y-1"><div>{t('delivery.wolt.secretOnce')}</div><div dir="ltr" className="font-mono break-all select-all text-xs text-gray-900 dark:text-gray-100">{secret}</div></div>}
      {w.webhookPath && !w.webhookBase && <div className="text-amber-700 dark:text-amber-300">{t('delivery.gizra.needPublic')}</div>}
      {hook && <div><div>{t('delivery.wolt.hookHint')}</div><div dir="ltr" className="font-mono break-all select-all text-xs text-gray-900 dark:text-gray-100">{hook}</div></div>}
      {!w.webhookPath && <div className="text-amber-700 dark:text-amber-300">{t('delivery.wolt.saveFirst')}</div>}
    </div>
  );
}

/** Gizra: address, token and signing secret (typed here, never shown again), the webhook address for Gizra, a connection test and the pause buttons. */
function GizraBox({ g }: { g: NonNullable<DeliverySource['gizra']> }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [pub, setPub] = useState(g.publicUrl), [base, setBase] = useState(g.baseUrl), [tok, setTok] = useState(''), [sec, setSec] = useState('');
  const run = async (f: () => Promise<any>, ok: string) => { try { await f(); toast.success(ok); } catch (e: any) { toast.error(e?.response?.data?.msg || t('common.error')); } };
  const hook = g.webhookPath && g.webhookBase ? `${g.webhookBase}${g.webhookPath}` : '';
  const inp = 'w-full min-h-[44px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100';
  return (
    <div className="rounded-xl bg-gray-50 dark:bg-gray-900/40 p-3 space-y-2 text-sm text-gray-800 dark:text-gray-200">
      <div className="font-semibold">{t('delivery.gizra.title')}</div>
      <div className="text-xs text-gray-600 dark:text-gray-300">{t('delivery.gizra.publicHint')}</div>
      <input dir="ltr" className={inp} value={pub} onChange={(e) => setPub(e.target.value)} placeholder="https://pos.analyzadata.co.il" />
      <div className="text-xs text-gray-600 dark:text-gray-300">{t('delivery.gizra.baseHint')}</div>
      <input dir="ltr" className={inp} value={base} onChange={(e) => setBase(e.target.value)} placeholder="https://backend-dev.gizra.app" />
      <input dir="ltr" type="password" autoComplete="off" className={inp} value={tok} onChange={(e) => setTok(e.target.value)} placeholder={g.tokenSet ? `${t('delivery.gizra.token')} …${g.tokenTail} (${t('delivery.gizra.keep')})` : t('delivery.gizra.token')} />
      <input dir="ltr" type="password" autoComplete="off" className={inp} value={sec} onChange={(e) => setSec(e.target.value)} placeholder={g.secretSet ? `${t('delivery.gizra.secret')} (${t('delivery.gizra.keep')})` : t('delivery.gizra.secret')} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={chipC(true)} onClick={() => run(async () => { await deliveryApi.saveGizra({ publicUrl: pub, baseUrl: base, apiToken: tok, signingSecret: sec }); setTok(''); setSec(''); qc.invalidateQueries({ queryKey: ['delivery-sources'] }); }, t('delivery.gizra.saved'))}>💾 {t('common.save')}</button>
        <button type="button" className={chipC(false)} onClick={() => run(async () => { const r = await deliveryApi.gizraStatus(); if (r.httpStatus !== 200) throw new Error(); }, t('delivery.gizra.connected'))}>🔌 {t('delivery.gizra.test')}</button>
      </div>
      {g.webhookPath && !g.webhookBase && <div className="text-amber-700 dark:text-amber-300">{t('delivery.gizra.needPublic')}</div>}
      {hook && <div><div>{t('delivery.gizra.hookHint')}</div><div dir="ltr" className="font-mono break-all select-all text-xs text-gray-900 dark:text-gray-100">{hook}</div></div>}
      <div className="flex flex-wrap gap-2 items-center">
        <span>{t('delivery.gizra.pause')}:</span>
        <button type="button" className={chipC(false)} onClick={() => run(() => deliveryApi.gizraPause('PAUSE_30'), t('delivery.gizra.paused'))}>30′</button>
        <button type="button" className={chipC(false)} onClick={() => run(() => deliveryApi.gizraPause('PAUSE_60'), t('delivery.gizra.paused'))}>60′</button>
        <button type="button" className={chipC(false)} onClick={() => run(() => deliveryApi.gizraPause('EARLY_CLOSE'), t('delivery.gizra.paused'))}>{t('delivery.gizra.earlyClose')}</button>
        <button type="button" className={chipC(false)} onClick={() => run(() => deliveryApi.gizraResume(), t('delivery.gizra.resumed'))}>▶ {t('delivery.gizra.resume')}</button>
      </div>
    </div>
  );
}

/** Dishes of the providers that are not matched to a menu dish yet (new ones first): tap one, then pick the menu dish. */
function MappingSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['delivery-mapping'], queryFn: deliveryApi.mapping });
  const items = useQuery({ queryKey: ['menu-all-items'], queryFn: () => menuApi.items(undefined, true) });
  const [pick, setPick] = useState<DeliveryMap | null>(null);
  const [f, setF] = useState('');
  const rows = q.data ?? [];
  if (!rows.length) return null;
  const list = (items.data ?? []).filter((m: MenuItem) => !f.trim() || m.namePrimary.toLowerCase().includes(f.trim().toLowerCase())).slice(0, 60);
  const set = async (id: number, menuItemId: number | null) => { try { await deliveryApi.setMap(id, menuItemId); setPick(null); setF(''); qc.invalidateQueries({ queryKey: ['delivery-mapping'] }); } catch { toast.error(t('common.error')); } };
  return (
    <section className="space-y-2">
      <h2 className="font-bold text-lg text-gray-900 dark:text-gray-100">{t('delivery.mapping')}</h2>
      {rows.map((r) => <button key={r.id} type="button" onClick={() => setPick(r)} className={`w-full text-start min-h-[52px] px-4 rounded-xl border-2 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 ${r.menuItemId ? 'border-gray-300 dark:border-gray-600' : 'border-amber-400'}`}>
        <b>{r.source}</b> · {r.extName || r.extId} <span className="text-gray-500">→</span> {r.menuName || <span className="text-amber-700 dark:text-amber-300">{t('delivery.notMapped')}</span>}</button>)}
      {pick && <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-3" onClick={() => setPick(null)}>
        <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-lg p-4 max-h-[90dvh] flex flex-col gap-2" onClick={(e) => e.stopPropagation()}>
          <div className="font-bold text-gray-900 dark:text-gray-100">{pick.extName || pick.extId}</div>
          <input className="w-full min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100" placeholder={t('delivery.searchDish')} value={f} onChange={(e) => setF(e.target.value)} />
          <div className="overflow-y-auto space-y-1">{list.map((m: MenuItem) => <button key={m.id} type="button" className="w-full text-start min-h-[48px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100" onClick={() => set(pick.id, m.id)}>{m.namePrimary} <span className="text-gray-500">₪{Number(m.price).toFixed(0)}</span></button>)}</div>
          <div className="flex gap-2"><button type="button" className="min-h-[48px] px-4 rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={() => setPick(null)}>{t('common.cancel')}</button>
            {pick.menuItemId && <button type="button" className="min-h-[48px] px-4 rounded-xl bg-gray-100 dark:bg-gray-700 font-semibold" onClick={() => set(pick.id, null)}>{t('delivery.unmap')}</button>}</div>
        </div></div>}
    </section>
  );
}
