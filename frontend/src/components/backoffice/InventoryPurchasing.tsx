import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { inventoryApi, type InvItem, type InvPo, type InvPoLine, type InvSupplier } from '@/api';
import NumInput from '@/components/common/NumInput';
import TouchDateTime from '@/components/common/TouchDateTime';

const inp = 'min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const chip = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
const card = 'bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-4';
const badge: Record<string, string> = { draft: 'bg-gray-200 text-gray-800', sent: 'bg-blue-100 text-blue-800', partial: 'bg-amber-100 text-amber-800', received: 'bg-green-100 text-green-800', cancelled: 'bg-red-100 text-red-800' };
const todayStr = () => new Date().toISOString().slice(0, 10);
const Sheet = ({ children, onClose }: { children: React.ReactNode; onClose: () => void }) => (
  <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center p-3 pt-[3vh] overflow-y-auto" onClick={onClose}><div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-2xl space-y-3 mb-6" onClick={(e) => e.stopPropagation()}>{children}</div></div>);
const useFail = () => { const { t } = useTranslation(); return (e: any) => { const c = e?.response?.data?.code; toast.error(c === 'PO_NOT_OPEN' ? t('inv.poNotOpen') : c === 'NOT_DRAFT' ? t('inv.notDraft') : t('common.error')); }; };

/** The things that need attention, as big tappable chips (low stock, expiry, credits, late orders). */
export function AlertsBar({ go, onLow }: { go: (tab: string) => void; onLow: () => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['inv-alerts'], queryFn: inventoryApi.alerts, refetchInterval: 60_000 });
  const a = q.data; if (!a) return null;
  const none = !a.low.length && !a.expiring.length && !a.expired.length && !a.credits.count && !a.latePos;
  if (none) return <div className="rounded-2xl border-2 border-green-300 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm font-semibold text-green-800 dark:text-green-200">✓ {t('inv.allGood')}</div>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {a.low.length > 0 && <button type="button" className="min-h-[44px] px-4 rounded-xl bg-red-100 text-red-800 font-bold" onClick={onLow}>⚠ {t('inv.alertLow', { n: a.low.length })}</button>}
        {a.expired.length > 0 && <span className="min-h-[44px] px-4 rounded-xl bg-red-600 text-white font-bold inline-flex items-center">✖ {t('inv.alertExpired', { n: a.expired.length })}</span>}
        {a.expiring.length > 0 && <span className="min-h-[44px] px-4 rounded-xl bg-amber-100 text-amber-900 font-bold inline-flex items-center">⏳ {t('inv.alertExpiring', { n: a.expiring.length })}</span>}
        {a.credits.count > 0 && <button type="button" className="min-h-[44px] px-4 rounded-xl bg-purple-100 text-purple-900 font-bold" onClick={() => go('credits')}>↩ {t('inv.alertCredits', { n: a.credits.count, amount: a.credits.amount.toFixed(2) })}</button>}
        {a.latePos > 0 && <button type="button" className="min-h-[44px] px-4 rounded-xl bg-orange-100 text-orange-900 font-bold" onClick={() => go('orders')}>🚚 {t('inv.alertLate', { n: a.latePos })}</button>}
      </div>
      {[...a.expired, ...a.expiring].length > 0 && <div className={`${card} !p-3 text-sm space-y-1`}>
        {[...a.expired, ...a.expiring].map((x, i) => <div key={i} className={`flex justify-between ${x.days < 0 ? 'text-red-600 font-bold' : 'text-amber-800 dark:text-amber-300'}`}><span>{x.name} · {x.qty} {t(`inv.unit.${x.unit}`)}</span><span dir="ltr">{x.expiry} ({x.days < 0 ? t('inv.expiredAgo', { n: -x.days }) : t('inv.inDays', { n: x.days })})</span></div>)}
      </div>}
    </div>);
}

/** Purchase orders: suggest from low stock, approve and send by WhatsApp / e-mail, follow until received. */
export function OrdersTab({ items, suppliers, goReceive }: { items: InvItem[]; suppliers: InvSupplier[]; goReceive: (po: InvPo) => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient(); const fail = useFail();
  const pos = useQuery({ queryKey: ['inv-pos'], queryFn: inventoryApi.pos });
  const [ed, setEd] = useState<{ id: number | null; supplierId: number | null; expected: string; lines: InvPoLine[] } | null>(null);
  const [sent, setSent] = useState<{ text: string; whatsapp: string | null; mailto: string | null } | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['inv-pos'] }); qc.invalidateQueries({ queryKey: ['inv-alerts'] }); };
  const supItems = useMemo(() => items.filter((i) => i.isActive && (!ed?.supplierId || i.supplierId === ed.supplierId)), [items, ed?.supplierId]);
  const save = useMutation({ mutationFn: () => inventoryApi.savePo(ed!.id, { supplierId: ed!.supplierId!, expected: ed!.expected || null, lines: ed!.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitCost: l.unitCost })) }), onSuccess: () => { setEd(null); refresh(); toast.success('✓'); }, onError: fail });
  const send = useMutation({ mutationFn: (id: number) => inventoryApi.sendPo(id, i18n.language), onSuccess: (r) => { setSent(r); refresh(); }, onError: fail });
  const cancel = useMutation({ mutationFn: (id: number) => inventoryApi.cancelPo(id), onSuccess: refresh, onError: fail });
  const open = async (p: InvPo) => { const d = await inventoryApi.po(p.id); setEd({ id: p.id, supplierId: p.supplierId, expected: p.expected ?? '', lines: d.items }); };
  const suggest = async () => { if (!ed?.supplierId) return; const s = await inventoryApi.suggest(ed.supplierId); if (!s.length) { toast(t('inv.nothingToSuggest')); return; } setEd({ ...ed, lines: s.map((x) => ({ itemId: x.itemId, name: x.name, unit: x.unit, qty: x.qty, unitCost: x.unitCost })) }); };
  const setLine = (i: number, patch: Partial<InvPoLine>) => setEd((e) => e && ({ ...e, lines: e.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));
  const late = (p: InvPo) => ['sent', 'partial'].includes(p.status) && !!p.expected && p.expected < todayStr();
  return (
    <div className="space-y-2">
      <button type="button" className="min-h-[48px] px-5 rounded-xl bg-brand-600 text-white font-bold" onClick={() => setEd({ id: null, supplierId: null, expected: '', lines: [] })}>＋ {t('inv.newOrder')}</button>
      {(pos.data ?? []).length === 0 && <div className={`${card} text-center text-gray-500`}>{t('inv.noOrders')}</div>}
      {(pos.data ?? []).map((p) => (
        <div key={p.id} className={`${card} flex flex-wrap items-center gap-3 ${late(p) ? 'border-orange-400' : ''}`}>
          <div className="flex-1 min-w-[180px]"><div className="font-bold text-gray-900 dark:text-gray-100">#{p.id} · {p.supplierName}</div>
            <div className="text-xs text-gray-500" dir="ltr">{p.lineCount} {t('inv.lines')} · ₪{p.total.toFixed(2)}{p.expected ? ` · ${t('inv.expected')} ${p.expected}` : ''}{late(p) ? ` · 🚚 ${t('inv.late')}` : ''}</div></div>
          <span className={`px-3 py-1 rounded-full text-xs font-bold ${badge[p.status]}`}>{t(`inv.st.${p.status}`)}</span>
          <div className="flex gap-2 flex-wrap">
            {p.status === 'draft' && <button type="button" className="min-h-[44px] px-3 rounded-xl border-2 border-gray-300 dark:border-gray-600 font-bold text-gray-800 dark:text-gray-100" onClick={() => open(p)}>✎ {t('inv.edit')}</button>}
            {p.status === 'draft' && <button type="button" className="min-h-[44px] px-3 rounded-xl bg-blue-600 text-white font-bold" onClick={() => send.mutate(p.id)}>✓ {t('inv.approveSend')}</button>}
            {['sent', 'partial'].includes(p.status) && <button type="button" className="min-h-[44px] px-3 rounded-xl bg-green-600 text-white font-bold" onClick={() => goReceive(p)}>📦 {t('inv.receiveGoods')}</button>}
            {p.status === 'sent' && <button type="button" className="min-h-[44px] px-3 rounded-xl border-2 border-blue-400 text-blue-700 font-bold" onClick={() => send.mutate(p.id)}>↻ {t('inv.resend')}</button>}
            {['draft', 'sent'].includes(p.status) && <button type="button" className="min-h-[44px] px-3 rounded-xl border-2 border-red-300 text-red-600 font-bold" onClick={() => cancel.mutate(p.id)}>✖</button>}
          </div>
        </div>))}

      {ed && <Sheet onClose={() => setEd(null)}>
        <div className="text-lg font-bold text-gray-900 dark:text-gray-100">{ed.id ? `${t('inv.order')} #${ed.id}` : t('inv.newOrder')}</div>
        <div className="flex flex-wrap gap-2">{suppliers.filter((s) => s.isActive).map((s) => <button key={s.id} type="button" disabled={!!ed.id} className={chip(ed.supplierId === s.id)} onClick={() => setEd({ ...ed, supplierId: s.id, lines: [] })}>{s.name}</button>)}</div>
        {ed.supplierId && <>
          <div className="flex flex-wrap gap-2 items-end"><button type="button" className="min-h-[44px] px-4 rounded-xl bg-amber-500 text-white font-bold" onClick={suggest}>✨ {t('inv.suggest')}</button>
            <label className="text-xs text-gray-500">{t('inv.expected')}<TouchDateTime withTime={false} className={`${inp} block`} value={ed.expected} onChange={(v) => setEd({ ...ed, expected: v })} /></label></div>
          <div className="space-y-2">{ed.lines.map((l, i) => (
            <div key={i} className="flex items-center gap-2"><span className="flex-1 font-semibold text-gray-900 dark:text-gray-100">{l.name}<span className="text-xs text-gray-500"> {t(`inv.unit.${l.unit}`)}</span></span>
              <NumInput inputMode="decimal" dir="ltr" label={l.name} className={`${inp} w-24`} value={l.qty} onChange={(e) => setLine(i, { qty: Number(e.target.value) || 0 })} />
              <button type="button" className="min-h-[44px] w-11 rounded-xl border-2 border-red-300 text-red-600" onClick={() => setEd({ ...ed, lines: ed.lines.filter((_, k) => k !== i) })}>✖</button></div>))}</div>
          <div className="text-xs font-semibold text-gray-500">{t('inv.addItem')}</div>
          <div className="flex flex-wrap gap-2 max-h-[22dvh] overflow-y-auto">{supItems.filter((i) => !ed.lines.some((l) => l.itemId === i.id)).map((i) => <button key={i.id} type="button" className={chip(false)} onClick={() => setEd({ ...ed, lines: [...ed.lines, { itemId: i.id, name: i.name, unit: i.unit, qty: 1, unitCost: i.lastCost }] })}>＋ {i.name}</button>)}</div>
        </>}
        <div className="flex gap-2"><button type="button" className="flex-1 min-h-[48px] rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100" onClick={() => setEd(null)}>{t('common.cancel')}</button>
          <button type="button" disabled={!ed.supplierId || !ed.lines.length || save.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={() => save.mutate()}>{t('common.save', { defaultValue: 'Save' })}</button></div>
      </Sheet>}

      {sent && <Sheet onClose={() => setSent(null)}>
        <div className="text-lg font-bold text-gray-900 dark:text-gray-100">✓ {t('inv.orderSent')}</div>
        <pre className="whitespace-pre-wrap rounded-xl bg-gray-100 dark:bg-gray-900 p-3 text-sm text-gray-900 dark:text-gray-100">{sent.text}</pre>
        <div className="flex flex-wrap gap-2">
          {sent.whatsapp && <a className="min-h-[48px] px-5 rounded-xl bg-green-600 text-white font-bold inline-flex items-center" href={sent.whatsapp} target="_blank" rel="noreferrer">WhatsApp</a>}
          {sent.mailto && <a className="min-h-[48px] px-5 rounded-xl bg-blue-600 text-white font-bold inline-flex items-center" href={sent.mailto}>E-mail</a>}
          <button type="button" className="min-h-[48px] px-5 rounded-xl border-2 border-gray-300 dark:border-gray-600 font-bold text-gray-800 dark:text-gray-100" onClick={() => { navigator.clipboard?.writeText(sent.text).then(() => toast.success('✓')); }}>📋 {t('inv.copy')}</button>
          <button type="button" className="min-h-[48px] px-5 rounded-xl border-2 border-gray-300 dark:border-gray-600 font-bold text-gray-800 dark:text-gray-100" onClick={() => setSent(null)}>{t('common.close', { defaultValue: 'Close' })}</button></div>
      </Sheet>}
    </div>);
}

type RLine = { itemId: number; name: string; unit: string; ordered: number | null; noteQty: string; got: string; cost: string; expiry: string };

/** Receiving goods: the delivery note against the order (or free), shortages and price differences become credit requests. */
export function ReceiveTab({ items, suppliers, preset, clearPreset }: { items: InvItem[]; suppliers: InvSupplier[]; preset: InvPo | null; clearPreset: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient(); const fail = useFail();
  const pos = useQuery({ queryKey: ['inv-pos'], queryFn: inventoryApi.pos });
  const [sid, setSid] = useState<number | null>(null);
  const [poId, setPoId] = useState<number | null>(null);
  const [doc, setDoc] = useState('');
  const [lines, setLines] = useState<RLine[]>([]);
  const [result, setResult] = useState<{ total: number; flags: { name: string; kind: string; qty?: number; from?: number; to?: number }[] } | null>(null);
  const openPos = (pos.data ?? []).filter((p) => ['sent', 'partial'].includes(p.status));
  const pickPo = async (p: InvPo) => { const d = await inventoryApi.po(p.id); setSid(p.supplierId); setPoId(p.id); setLines(d.items.filter((l) => l.qty - (l.received ?? 0) > 0.0004).map((l) => { const left = String(Math.round((l.qty - (l.received ?? 0)) * 1000) / 1000); return { itemId: l.itemId, name: l.name, unit: l.unit, ordered: l.qty - (l.received ?? 0), noteQty: left, got: left, cost: String(l.unitCost), expiry: '' }; })); };
  if (preset && poId !== preset.id) { clearPreset(); void pickPo(preset); }
  const free = () => { setPoId(null); setLines([]); };
  const set = (i: number, patch: Partial<RLine>) => setLines((p) => p.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const post = useMutation({
    mutationFn: () => inventoryApi.receive({ poId: poId ?? undefined, supplierId: sid!, docNo: doc || undefined, lines: lines.map((l) => ({ itemId: l.itemId, noteQty: Number(l.noteQty) || 0, receivedQty: Number(l.got) || 0, noteCost: Number(l.cost) || 0, expiry: l.expiry || undefined })) }),
    onSuccess: (r) => { setResult(r); setLines([]); setPoId(null); setDoc(''); for (const k of ['inv-items', 'inv-pos', 'inv-alerts', 'inv-credits']) qc.invalidateQueries({ queryKey: [k] }); }, onError: fail });
  const addable = items.filter((i) => i.isActive && i.supplierId === sid && !lines.some((l) => l.itemId === i.id));
  return (
    <div className="space-y-3">
      {openPos.length > 0 && <><div className="text-xs font-semibold text-gray-500">{t('inv.openOrders')}</div><div className="flex flex-wrap gap-2">{openPos.map((p) => <button key={p.id} type="button" className={chip(poId === p.id)} onClick={() => pickPo(p)}>#{p.id} · {p.supplierName}</button>)}</div></>}
      <div className="text-xs font-semibold text-gray-500">{t('inv.orFree')}</div>
      <div className="flex flex-wrap gap-2">{suppliers.filter((s) => s.isActive).map((s) => <button key={s.id} type="button" className={chip(sid === s.id && !poId)} onClick={() => { setSid(s.id); free(); }}>{s.name}</button>)}</div>
      {sid && <div className={`${card} space-y-3`}>
        <label className="block text-xs text-gray-500">{t('inv.docNo')}<NumInput code dir="ltr" label={t('inv.docNo')} className={`${inp} w-full`} value={doc} onChange={(e) => setDoc(e.target.value)} /></label>
        {lines.length > 0 && <div className="hidden sm:grid grid-cols-[1fr_5rem_5rem_5rem_9rem] gap-2 text-xs font-semibold text-gray-500"><span /><span>{t('inv.onNote')}</span><span>{t('inv.gotQty')}</span><span>{t('inv.noteCost')}</span><span>{t('inv.expiry')}</span></div>}
        {lines.map((l, i) => (
          <div key={l.itemId} className="grid grid-cols-2 sm:grid-cols-[1fr_5rem_5rem_5rem_9rem] gap-2 items-center">
            <span className="col-span-2 sm:col-span-1 font-semibold text-gray-900 dark:text-gray-100">{l.name} <span className="text-xs text-gray-500">{t(`inv.unit.${l.unit}`)}{l.ordered !== null ? ` · ${t('inv.ordered')} ${l.ordered}` : ''}</span></span>
            <NumInput inputMode="decimal" dir="ltr" label={`${l.name} · ${t('inv.onNote')}`} className={`${inp} w-full`} value={l.noteQty} onChange={(e) => set(i, { noteQty: e.target.value, got: l.got === l.noteQty ? e.target.value : l.got })} />
            <NumInput inputMode="decimal" dir="ltr" label={`${l.name} · ${t('inv.gotQty')}`} className={`${inp} w-full ${Number(l.got) < Number(l.noteQty) ? 'border-red-400' : ''}`} value={l.got} onChange={(e) => set(i, { got: e.target.value })} />
            <NumInput inputMode="decimal" dir="ltr" label={`${l.name} · ${t('inv.noteCost')}`} className={`${inp} w-full`} value={l.cost} onChange={(e) => set(i, { cost: e.target.value })} />
            <TouchDateTime withTime={false} className={`${inp} w-full`} value={l.expiry} onChange={(v) => set(i, { expiry: v })} />
          </div>))}
        <div className="flex flex-wrap gap-2 max-h-[22dvh] overflow-y-auto">{addable.map((i) => <button key={i.id} type="button" className={chip(false)} onClick={() => setLines([...lines, { itemId: i.id, name: i.name, unit: i.unit, ordered: null, noteQty: '', got: '', cost: String(i.lastCost || ''), expiry: '' }])}>＋ {i.name}</button>)}</div>
        <button type="button" disabled={!lines.length || post.isPending || lines.every((l) => !(Number(l.noteQty) > 0 || Number(l.got) > 0))} className="w-full min-h-[52px] rounded-xl bg-green-600 text-white font-bold text-lg disabled:opacity-40" onClick={() => post.mutate()}>📦 {t('inv.confirmReceipt')}</button>
      </div>}
      {result && <Sheet onClose={() => setResult(null)}>
        <div className="text-lg font-bold text-green-700">✓ {t('inv.received')} · ₪{result.total.toFixed(2)}</div>
        {result.flags.length === 0 && <div className="text-sm text-gray-600 dark:text-gray-300">{t('inv.noDifferences')}</div>}
        {result.flags.map((f, i) => <div key={i} className="rounded-xl bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-gray-900 dark:text-gray-100">{f.kind === 'shortage' ? `↩ ${t('inv.flagShortage', { name: f.name, qty: f.qty })}` : f.kind === 'priceAccepted' ? `₪ ${t('inv.flagPriceOk', { name: f.name, from: f.from, to: f.to })}` : `↩ ${t('inv.flagPriceCredit', { name: f.name, from: f.from, to: f.to })}`}</div>)}
        <button type="button" className="w-full min-h-[48px] rounded-xl bg-brand-600 text-white font-bold" onClick={() => setResult(null)}>OK</button>
      </Sheet>}
    </div>);
}

/** A count of the shelf: type what you counted; only the lines you touch change. */
export function CountTab({ items }: { items: InvItem[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient(); const fail = useFail();
  const [vals, setVals] = useState<Record<number, string>>({});
  const [res, setRes] = useState<{ changes: { itemId: number; name: string; diff: number; value: number }[]; diffValue: number } | null>(null);
  const apply = useMutation({ mutationFn: () => inventoryApi.count(Object.entries(vals).filter(([, v]) => v !== '').map(([id, v]) => ({ itemId: Number(id), qty: Number(v) }))), onSuccess: (r) => { setRes(r); setVals({}); qc.invalidateQueries({ queryKey: ['inv-items'] }); qc.invalidateQueries({ queryKey: ['inv-alerts'] }); }, onError: fail });
  const touched = Object.values(vals).filter((v) => v !== '').length;
  const byCat = new Map<string, InvItem[]>(); for (const i of items.filter((x) => x.isActive)) { const k = i.category || '—'; byCat.set(k, [...(byCat.get(k) ?? []), i]); }
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('inv.countHelp')}</p>
      {[...byCat.entries()].map(([cat, list]) => <div key={cat} className={`${card} space-y-2`}><div className="font-bold text-gray-700 dark:text-gray-200">{cat}</div>
        {list.map((i) => <div key={i.id} className="flex items-center gap-2"><span className="flex-1 text-gray-900 dark:text-gray-100">{i.name} <span className="text-xs text-gray-500">({i.qty} {t(`inv.unit.${i.unit}`)})</span></span>
          <NumInput inputMode="decimal" dir="ltr" label={i.name} className={`${inp} w-28`} placeholder={String(i.qty)} value={vals[i.id] ?? ''} onChange={(e) => setVals({ ...vals, [i.id]: e.target.value })} /></div>)}</div>)}
      <button type="button" disabled={!touched || apply.isPending} className="sticky bottom-2 w-full min-h-[52px] rounded-xl bg-brand-600 text-white font-bold text-lg disabled:opacity-40 shadow-lg" onClick={() => apply.mutate()}>✎ {t('inv.applyCount', { n: touched })}</button>
      {res && <Sheet onClose={() => setRes(null)}>
        <div className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('inv.countDone')}</div>
        {res.changes.length === 0 && <div className="text-sm text-gray-600">{t('inv.noDifferences')}</div>}
        {res.changes.map((c) => <div key={c.itemId} className={`flex justify-between text-sm ${c.diff < 0 ? 'text-red-600' : 'text-green-700'}`}><span>{c.name}</span><span dir="ltr">{c.diff > 0 ? '+' : ''}{c.diff} · ₪{c.value.toFixed(2)}</span></div>)}
        <div className="font-bold text-gray-900 dark:text-gray-100">{t('inv.diffValue')}: <span dir="ltr">₪{res.diffValue.toFixed(2)}</span></div>
        <button type="button" className="w-full min-h-[48px] rounded-xl bg-brand-600 text-white font-bold" onClick={() => setRes(null)}>OK</button>
      </Sheet>}
    </div>);
}

/** Credit requests to suppliers: shortages and price differences found when receiving. */
export function CreditsTab() {
  const { t } = useTranslation();
  const qc = useQueryClient(); const fail = useFail();
  const q = useQuery({ queryKey: ['inv-credits'], queryFn: inventoryApi.credits });
  const done = useMutation({ mutationFn: (id: number) => inventoryApi.creditDone(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ['inv-credits'] }); qc.invalidateQueries({ queryKey: ['inv-alerts'] }); }, onError: fail });
  const list = q.data ?? [];
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('inv.creditsHelp')}</p>
      {list.length === 0 && <div className={`${card} text-center text-gray-500`}>{t('inv.noCredits')}</div>}
      {list.map((c) => <div key={c.id} className={`${card} flex flex-wrap items-center gap-3 ${c.status === 'done' ? 'opacity-50' : ''}`}>
        <div className="flex-1 min-w-[180px]"><div className="font-bold text-gray-900 dark:text-gray-100">{c.itemName} · {c.supplierName}</div><div className="text-xs text-gray-500">{t(`inv.reason.${c.reason}`)} · {c.qty} {t(`inv.unit.${c.unit}`)}</div></div>
        <div className="font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">₪{c.amount.toFixed(2)}</div>
        {c.status === 'open' ? <button type="button" className="min-h-[44px] px-4 rounded-xl bg-green-600 text-white font-bold" onClick={() => done.mutate(c.id)}>✓ {t('inv.creditReceived')}</button> : <span className="text-xs font-bold text-green-700">✓</span>}
      </div>)}
    </div>);
}
