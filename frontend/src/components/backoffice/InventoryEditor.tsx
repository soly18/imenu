import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { inventoryApi, type InvItem, type InvPo, type InvSupplier } from '@/api';
import ProfitPanel from '@/components/backoffice/ProfitPanel';
import RecipesPanel from '@/components/backoffice/RecipesPanel';
import { AlertsBar, OrdersTab, ReceiveTab, CountTab, CreditsTab } from '@/components/backoffice/InventoryPurchasing';
import NumInput from '@/components/common/NumInput';

const UNITS = ['kg', 'g', 'l', 'ml', 'unit', 'box', 'pack'];
const inp = 'min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const chip = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
const card = 'bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-4';
type Act = { item: InvItem; kind: 'receive' | 'waste' | 'count' };

/** Stock, items and suppliers. Built for a tablet: quantities through the keypad, units and suppliers as chips. */
export default function InventoryEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'stock' | 'recipes' | 'profit' | 'orders' | 'receive' | 'count' | 'credits' | 'items' | 'suppliers'>('stock');
  const [preset, setPreset] = useState<InvPo | null>(null);
  const [act, setAct] = useState<Act | null>(null);
  const [qty, setQty] = useState(''); const [cost, setCost] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [edit, setEdit] = useState<Partial<InvItem> | null>(null);
  const [sup, setSup] = useState<Partial<InvSupplier> | null>(null);
  const items = useQuery({ queryKey: ['inv-items'], queryFn: inventoryApi.items });
  const sups = useQuery({ queryKey: ['inv-sups'], queryFn: inventoryApi.suppliers });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['inv-items'] }); qc.invalidateQueries({ queryKey: ['inv-sups'] }); qc.invalidateQueries({ queryKey: ['inv-alerts'] }); };
  const demo = useMutation({ mutationFn: () => inventoryApi.demo(), onSuccess: () => { refresh(); for (const k of ['inv-pos', 'inv-credits']) qc.invalidateQueries({ queryKey: [k] }); toast.success(t('inv.demoLoaded')); }, onError: (e: any) => toast.error(e?.response?.data?.code === 'NOT_EMPTY' ? t('inv.demoNotEmpty') : e?.response?.status === 403 ? t('inv.demoAdmin') : t('common.error')) });
  const fail = (e: any) => { const c = e?.response?.data?.code; toast.error(c === 'DUPLICATE_NAME' ? t('inv.duplicate') : c === 'IN_USE' ? t('inv.inUse') : c === 'MODULE_OFF' ? t('inv.off') : t('common.error')); };
  const move = useMutation({ mutationFn: () => inventoryApi.move({ itemId: act!.item.id, kind: act!.kind, qty: Number(qty) || 0, unitCost: act!.kind === 'receive' ? Number(cost) || undefined : undefined }), onSuccess: () => { setAct(null); setQty(''); setCost(''); refresh(); toast.success('✓'); }, onError: fail });
  const saveItem = useMutation({ mutationFn: (d: Partial<InvItem>) => inventoryApi.saveItem(d.id ?? null, d), onSuccess: () => { setEdit(null); refresh(); }, onError: fail });
  const delItem = useMutation({ mutationFn: (id: number) => inventoryApi.removeItem(id), onSuccess: () => { setEdit(null); refresh(); }, onError: fail });
  const saveSup = useMutation({ mutationFn: (d: Partial<InvSupplier>) => inventoryApi.saveSupplier(d.id ?? null, d), onSuccess: () => { setSup(null); refresh(); }, onError: fail });
  const delSup = useMutation({ mutationFn: (id: number) => inventoryApi.removeSupplier(id), onSuccess: () => { setSup(null); refresh(); }, onError: fail });
  const list = (items.data ?? []).filter((i) => i.isActive && (!onlyLow || i.low));
  const total = (items.data ?? []).reduce((a, i) => a + (i.isActive ? i.value : 0), 0);
  const unitL = (u: string) => t(`inv.unit.${u}`);

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex flex-wrap gap-2">
        {(['stock', 'recipes', 'profit', 'orders', 'receive', 'count', 'credits', 'items', 'suppliers'] as const).map((k) => <button key={k} type="button" className={chip(tab === k)} onClick={() => setTab(k)}>{t(`inv.tab.${k}`)}</button>)}
      </div>

      {(items.data ?? []).length === 0 && !items.isLoading && <div className={`${card} flex flex-wrap items-center gap-3`}><span className="flex-1 text-sm text-gray-600 dark:text-gray-300">{t('inv.demoHint')}</span><button type="button" disabled={demo.isPending} className="min-h-[48px] px-5 rounded-xl bg-amber-500 text-white font-bold disabled:opacity-50" onClick={() => demo.mutate()}>✨ {t('inv.loadDemo')}</button></div>}
      {tab === 'recipes' && <RecipesPanel items={items.data ?? []} />}
      {tab === 'profit' && <ProfitPanel goRecipes={() => setTab('recipes')} />}
      {tab === 'orders' && <OrdersTab items={items.data ?? []} suppliers={sups.data ?? []} goReceive={(p) => { setPreset(p); setTab('receive'); }} />}
      {tab === 'receive' && <ReceiveTab items={items.data ?? []} suppliers={sups.data ?? []} preset={preset} clearPreset={() => setPreset(null)} />}
      {tab === 'count' && <CountTab items={items.data ?? []} />}
      {tab === 'credits' && <CreditsTab />}

      {tab === 'stock' && <div className="space-y-2">
        <AlertsBar go={(k) => setTab(k as any)} onLow={() => setOnlyLow(true)} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={chip(onlyLow)} onClick={() => setOnlyLow(!onlyLow)}>⚠ {t('inv.onlyLow')}</button>
          <span className="text-sm text-gray-600 dark:text-gray-300">{t('inv.totalValue')}: <b>₪{total.toFixed(2)}</b></span>
        </div>
        {list.length === 0 && <div className={`${card} text-center text-gray-500`}>{t('inv.empty')}</div>}
        {list.map((i) => (
          <div key={i.id} className={`${card} flex flex-wrap items-center gap-3 ${i.low ? 'border-red-300 dark:border-red-700' : ''}`}>
            <div className="flex-1 min-w-[180px]">
              <div className="font-bold text-gray-900 dark:text-gray-100">{i.name}{i.low && <span className="ms-2 text-xs font-bold text-red-600">⚠ {t('inv.low')}</span>}</div>
              <div className="text-xs text-gray-500">{i.category || ''}{i.supplierName ? ` · ${i.supplierName}` : ''}{i.minQty ? ` · ${t('inv.min')} ${i.minQty}` : ''}</div>
            </div>
            <div className="text-xl font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{i.qty} <span className="text-sm font-semibold text-gray-500">{unitL(i.unit)}</span></div>
            <div className="flex gap-2">
              <button type="button" className="min-h-[44px] px-3 rounded-xl bg-green-600 text-white font-bold" onClick={() => { setAct({ item: i, kind: 'receive' }); setQty(''); setCost(i.lastCost ? String(i.lastCost) : ''); }}>＋ {t('inv.receive')}</button>
              <button type="button" className="min-h-[44px] px-3 rounded-xl bg-red-600 text-white font-bold" onClick={() => { setAct({ item: i, kind: 'waste' }); setQty(''); }}>🗑 {t('inv.waste')}</button>
              <button type="button" className="min-h-[44px] px-3 rounded-xl border-2 border-gray-300 dark:border-gray-600 font-bold text-gray-800 dark:text-gray-100" onClick={() => { setAct({ item: i, kind: 'count' }); setQty(String(i.qty)); }}>✎ {t('inv.count')}</button>
            </div>
          </div>))}
      </div>}

      {tab === 'items' && <div className="space-y-2">
        <button type="button" className="min-h-[48px] px-5 rounded-xl bg-brand-600 text-white font-bold" onClick={() => setEdit({ name: '', unit: 'kg', supplierId: null, minQty: 0, lastCost: 0, vatExempt: false, isActive: true })}>＋ {t('inv.newItem')}</button>
        {(items.data ?? []).map((i) => <button key={i.id} type="button" onClick={() => setEdit(i)} className={`${card} w-full text-start flex items-center justify-between ${i.isActive ? '' : 'opacity-50'}`}><span className="font-semibold text-gray-900 dark:text-gray-100">{i.name} <span className="text-xs text-gray-500">{unitL(i.unit)}{i.category ? ` · ${i.category}` : ''}</span></span><span className="text-sm text-gray-500" dir="ltr">₪{i.lastCost.toFixed(2)}</span></button>)}
      </div>}

      {tab === 'suppliers' && <div className="space-y-2">
        <button type="button" className="min-h-[48px] px-5 rounded-xl bg-brand-600 text-white font-bold" onClick={() => setSup({ name: '', isActive: true })}>＋ {t('inv.newSupplier')}</button>
        {(sups.data ?? []).map((s) => <button key={s.id} type="button" onClick={() => setSup(s)} className={`${card} w-full text-start ${s.isActive ? '' : 'opacity-50'}`}><span className="font-semibold text-gray-900 dark:text-gray-100">{s.name}</span><span className="block text-xs text-gray-500" dir="ltr">{[s.phone, s.contact, s.payTerms, s.deliveryDays].filter(Boolean).join(' · ')}</span></button>)}
      </div>}

      {act && <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center p-3 pt-[8vh]" onClick={() => setAct(null)}>
        <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
          <div className="text-lg font-bold text-gray-900 dark:text-gray-100">{t(`inv.${act.kind}`)} · {act.item.name}</div>
          <label className="block text-sm text-gray-500">{act.kind === 'count' ? t('inv.countedQty') : t('inv.qty')} ({unitL(act.item.unit)})<NumInput inputMode="decimal" dir="ltr" label={t('inv.qty')} className={`${inp} w-full mt-1`} value={qty} onChange={(e) => setQty(e.target.value)} /></label>
          {act.kind === 'receive' && <label className="block text-sm text-gray-500">{t('inv.unitCost')} (₪)<NumInput inputMode="decimal" dir="ltr" label={t('inv.unitCost')} className={`${inp} w-full mt-1`} value={cost} onChange={(e) => setCost(e.target.value)} /></label>}
          <div className="flex gap-2"><button type="button" className="flex-1 min-h-[48px] rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100" onClick={() => setAct(null)}>{t('common.cancel')}</button>
            <button type="button" disabled={move.isPending || (act.kind !== 'count' && !(Number(qty) > 0)) || qty === ''} className="flex-1 min-h-[48px] rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={() => move.mutate()}>{t('common.save', { defaultValue: 'Save' })}</button></div>
        </div></div>}

      {edit && <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center p-3 pt-[4vh] overflow-y-auto" onClick={() => setEdit(null)}>
        <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-md space-y-3" onClick={(e) => e.stopPropagation()}>
          <input className={`${inp} w-full`} placeholder={t('inv.name')} value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          <input className={`${inp} w-full`} placeholder={t('inv.category')} value={edit.category ?? ''} onChange={(e) => setEdit({ ...edit, category: e.target.value })} />
          <div className="flex flex-wrap gap-2">{UNITS.map((u) => <button key={u} type="button" className={chip(edit.unit === u)} onClick={() => setEdit({ ...edit, unit: u })}>{unitL(u)}</button>)}</div>
          <div className="text-xs font-semibold text-gray-500">{t('inv.supplier')}</div>
          <div className="flex flex-wrap gap-2"><button type="button" className={chip(!edit.supplierId)} onClick={() => setEdit({ ...edit, supplierId: null })}>—</button>{(sups.data ?? []).filter((s) => s.isActive).map((s) => <button key={s.id} type="button" className={chip(edit.supplierId === s.id)} onClick={() => setEdit({ ...edit, supplierId: s.id })}>{s.name}</button>)}</div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-gray-500">{t('inv.min')}<NumInput inputMode="decimal" dir="ltr" label={t('inv.min')} className={`${inp} w-full`} value={edit.minQty ?? 0} onChange={(e) => setEdit({ ...edit, minQty: Number(e.target.value) || 0 })} /></label>
            <label className="text-xs text-gray-500">{t('inv.unitCost')} (₪)<NumInput inputMode="decimal" dir="ltr" label={t('inv.unitCost')} className={`${inp} w-full`} value={edit.lastCost ?? 0} onChange={(e) => setEdit({ ...edit, lastCost: Number(e.target.value) || 0 })} /></label>
          </div>
          <div className="flex flex-wrap gap-2"><button type="button" className={chip(!!edit.vatExempt)} onClick={() => setEdit({ ...edit, vatExempt: !edit.vatExempt })}>{t('inv.vatExempt')}</button><button type="button" className={chip(edit.isActive !== false)} onClick={() => setEdit({ ...edit, isActive: edit.isActive === false })}>{t('inv.active')}</button></div>
          <div className="flex gap-2">{edit.id && <button type="button" className="min-h-[48px] px-4 rounded-xl border-2 border-red-400 text-red-600 font-bold" onClick={() => delItem.mutate(edit.id!)}>🗑</button>}
            <button type="button" className="flex-1 min-h-[48px] rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100" onClick={() => setEdit(null)}>{t('common.cancel')}</button>
            <button type="button" disabled={!(edit.name ?? '').trim() || saveItem.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={() => saveItem.mutate(edit)}>{t('common.save', { defaultValue: 'Save' })}</button></div>
        </div></div>}

      {sup && <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center p-3 pt-[4vh] overflow-y-auto" onClick={() => setSup(null)}>
        <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-md space-y-3" onClick={(e) => e.stopPropagation()}>
          <input className={`${inp} w-full`} placeholder={t('inv.name')} value={sup.name ?? ''} onChange={(e) => setSup({ ...sup, name: e.target.value })} />
          <NumInput phone inputMode="tel" dir="ltr" label={t('inv.phone')} className={`${inp} w-full`} placeholder={t('inv.phone')} value={sup.phone ?? ''} onChange={(e) => setSup({ ...sup, phone: e.target.value })} />
          <input className={`${inp} w-full`} placeholder={t('inv.contact')} value={sup.contact ?? ''} onChange={(e) => setSup({ ...sup, contact: e.target.value })} />
          <input className={`${inp} w-full`} dir="ltr" placeholder="email" value={sup.email ?? ''} onChange={(e) => setSup({ ...sup, email: e.target.value })} />
          <div className="text-xs font-semibold text-gray-500">{t('inv.payTerms')}</div>
          <div className="flex flex-wrap gap-2">{['cash', 'eom30', 'eom60', 'net30'].map((p) => <button key={p} type="button" className={chip(sup.payTerms === p)} onClick={() => setSup({ ...sup, payTerms: p })}>{t(`inv.pt.${p}`)}</button>)}</div>
          <div className="text-xs font-semibold text-gray-500">{t('inv.deliveryDays')}</div>
          <div className="flex flex-wrap gap-2">{[0, 1, 2, 3, 4, 5, 6].map((d) => { const cur = (sup.deliveryDays ?? '').split(',').filter(Boolean); const on = cur.includes(String(d)); return <button key={d} type="button" className={chip(on)} onClick={() => setSup({ ...sup, deliveryDays: (on ? cur.filter((x) => x !== String(d)) : [...cur, String(d)]).sort().join(',') })}>{t(`inv.day.${d}`)}</button>; })}</div>
          <div className="flex gap-2">{sup.id && <button type="button" className="min-h-[48px] px-4 rounded-xl border-2 border-red-400 text-red-600 font-bold" onClick={() => delSup.mutate(sup.id!)}>🗑</button>}
            <button type="button" className="flex-1 min-h-[48px] rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100" onClick={() => setSup(null)}>{t('common.cancel')}</button>
            <button type="button" disabled={!(sup.name ?? '').trim() || saveSup.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={() => saveSup.mutate(sup)}>{t('common.save', { defaultValue: 'Save' })}</button></div>
        </div></div>}
    </div>
  );
}
