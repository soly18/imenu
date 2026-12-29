import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { inventoryApi, recipesApi, type InvItem, type RecipeDish, type RecipePrep } from '@/api';
import NumInput from '@/components/common/NumInput';

const inp = 'min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const chip = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold text-sm whitespace-nowrap ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
const card = 'bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-4';
const money = (n: number) => `₪${n.toFixed(2)}`;
/** green at or under the target, amber within 5 points above it, red beyond that */
const tone = (pct: number | null, target: number) => (pct === null ? 'bg-gray-200 text-gray-700' : pct <= target ? 'bg-green-100 text-green-800' : pct <= target + 5 ? 'bg-amber-100 text-amber-900' : 'bg-red-100 text-red-800');
const toneBig = (pct: number | null, target: number) => (pct === null ? 'text-gray-500' : pct <= target ? 'text-green-600' : pct <= target + 5 ? 'text-amber-600' : 'text-red-600');
/** kg and litres are typed as grams and millilitres: that is how people think of an ingredient */
const small = (unit: string) => (unit === 'kg' ? 'g' : unit === 'l' ? 'ml' : null);
const num = (n: number) => String(Math.round(n * 10000) / 10000);

type L = { itemId: number; name: string; unit: string; str: string; big: boolean; wastePct: string };
const toBase = (l: L) => { const v = Number(l.str) || 0; return small(l.unit) && !l.big ? v / 1000 : v; };
const fromBase = (unit: string, q: number): { str: string; big: boolean } => (small(unit) && q < 1 ? { str: num(q * 1000), big: false } : { str: num(q), big: !small(unit) ? false : true });

function Sheet({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center p-2 pt-[2vh] overflow-y-auto" onClick={onClose}><div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-3xl mb-4" onClick={(e) => e.stopPropagation()}>{children}</div></div>;
}

/** The recipe screen for one dish or one made-in-house item: pick ingredients, type amounts, see the cost and food cost live. */
function RecipeEditor({ kind, id, title, price, items, preps, target, onClose }: { kind: 'dish' | 'prep'; id: number; title: string; price: number; items: InvItem[]; preps: RecipePrep[]; target: number; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [lines, setLines] = useState<L[] | null>(null);
  const [yieldQty, setYield] = useState('1');
  const [vat, setVat] = useState(17);
  const [showLoss, setShowLoss] = useState(false);
  const [cat, setCat] = useState<string>('');
  const [sameItem, setSame] = useState<number | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [unitName, setUnitName] = useState('unit');
  const q = useQuery({
    queryKey: ['rec-one', kind, id], queryFn: async () => {
      const d: any = kind === 'dish' ? await recipesApi.dish(id) : await recipesApi.prep(id);
      setLines(d.lines.map((x: any) => ({ itemId: x.itemId, name: x.name, unit: x.unit, ...fromBase(x.unit, x.qty), wastePct: x.wastePct ? String(x.wastePct) : '' })));
      setYield(String(d.yieldQty)); setSame(d.sameItemId ?? null); if (d.unit) setUnitName(d.unit); setShowLoss(d.lines.some((x: any) => x.wastePct > 0));
      if (d.net && price) setVat(Math.round((price / d.net - 1) * 100)); return d;
    }, staleTime: 0, gcTime: 0,
  });
  const dishes = useQuery({ queryKey: ['rec-dishes'], queryFn: recipesApi.dishes, enabled: copyOpen });
  const cost = useMemo(() => {
    const pm = new Map(preps.map((p) => [p.itemId, p.unitCost])); const im = new Map(items.map((i) => [i.id, i]));
    let total = 0, missing = false; const per: Record<number, number> = {};
    for (const l of lines ?? []) { const u = pm.get(l.itemId) ?? im.get(l.itemId)?.lastCost ?? 0; if (u <= 0) missing = true; const keep = 1 - Math.min(90, Number(l.wastePct) || 0) / 100; per[l.itemId] = (toBase(l) * u) / keep; total += per[l.itemId]; }
    return { total, per, missing };
  }, [lines, items, preps]);
  const y = Number(yieldQty) > 0 ? Number(yieldQty) : 1;
  const per = cost.total / y; const net = price / (1 + vat / 100);
  const pct = kind === 'dish' && net > 0 && (lines?.length ?? 0) > 0 ? Math.round((per / net) * 1000) / 10 : null;
  const suggested = per > 0 ? (per / (target / 100)) * (1 + vat / 100) : null;
  const save = useMutation({
    mutationFn: () => { const b = { yieldQty: y, lines: (lines ?? []).filter((l) => toBase(l) > 0).map((l) => ({ itemId: l.itemId, qty: toBase(l), wastePct: Number(l.wastePct) || 0 })) }; return kind === 'dish' ? recipesApi.saveDish(id, b) : recipesApi.savePrep(id, b); },
    onSuccess: () => { for (const k of ['rec-dishes', 'rec-preps', 'inv-items']) qc.invalidateQueries({ queryKey: [k] }); toast.success('✓'); onClose(); },
    onError: (e: any) => toast.error(e?.response?.data?.code === 'CYCLE' || e?.response?.data?.code === 'SELF_REFERENCE' ? t('rec.cycle') : e?.response?.status === 403 ? t('rec.managerOnly') : t('common.error')),
  });
  const copy = useMutation({ mutationFn: (from: number) => recipesApi.copy(id, from), onSuccess: () => { setCopyOpen(false); qc.invalidateQueries({ queryKey: ['rec-one', kind, id] }); }, onError: () => toast.error(t('common.error')) });
  const set = (i: number, patch: Partial<L>) => setLines((p) => (p ?? []).map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const add = (it: { id: number; name: string; unit: string }) => setLines((p) => [...(p ?? []), { itemId: it.id, name: it.name, unit: it.unit, str: small(it.unit) ? '100' : '1', big: false, wastePct: '' }]);
  const usable = items.filter((i) => i.isActive && !(kind === 'prep' && i.id === id) && !(lines ?? []).some((l) => l.itemId === i.id));
  const cats = [...new Set(usable.map((i) => i.category || '—'))];
  const prepIds = new Set(preps.map((p) => p.itemId));
  const shown = usable.filter((i) => !cat || (i.category || '—') === cat);
  const withRecipe = (dishes.data?.dishes ?? []).filter((d) => d.hasRecipe && d.id !== id);
  if (q.isLoading || lines === null) return <Sheet onClose={onClose}><div className="p-8 text-center text-gray-500">…</div></Sheet>;
  return (
    <Sheet onClose={onClose}>
      <div className="sticky top-0 z-10 bg-white dark:bg-gray-800 rounded-t-2xl p-4 border-b border-gray-200 dark:border-gray-700 space-y-2">
        <div className="flex items-start gap-2"><div className="flex-1 text-xl font-bold text-gray-900 dark:text-gray-100">{title}</div><button type="button" className="min-h-[44px] w-11 rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200" onClick={onClose}>✖</button></div>
        {kind === 'dish' ? (
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-gray-100 dark:bg-gray-900 p-2"><div className="text-xs text-gray-500">{t('rec.cost')}</div><div className="text-lg font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{money(per)}</div></div>
            <div className="rounded-xl bg-gray-100 dark:bg-gray-900 p-2"><div className="text-xs text-gray-500">{t('rec.foodCost')}</div><div className={`text-2xl font-extrabold ${toneBig(pct, target)}`} dir="ltr">{pct === null ? '—' : `${pct}%`}</div></div>
            <div className="rounded-xl bg-gray-100 dark:bg-gray-900 p-2"><div className="text-xs text-gray-500">{t('rec.profit')}</div><div className="text-lg font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{money(net - per)}</div></div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-xl bg-gray-100 dark:bg-gray-900 p-2"><div className="text-xs text-gray-500">{t('rec.batchCost')}</div><div className="text-lg font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{money(cost.total)}</div></div>
            <div className="rounded-xl bg-gray-100 dark:bg-gray-900 p-2"><div className="text-xs text-gray-500">{t('rec.costPer', { unit: t(`inv.unit.${unitName}`) })}</div><div className="text-lg font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{money(per)}</div></div>
          </div>
        )}
        {kind === 'dish' && <div className="text-xs text-gray-500 dark:text-gray-400 flex flex-wrap gap-x-4"><span dir="ltr">{t('rec.price')} {money(price)} ({t('rec.net')} {money(net)})</span>{suggested && pct !== null && pct > target && <span className="font-semibold text-amber-700 dark:text-amber-400" dir="ltr">{t('rec.toReach', { target })} {money(Math.ceil(suggested))}</span>}</div>}
        {cost.missing && <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">⚠ {t('rec.missingPrice')}</div>}
      </div>
      <div className="p-4 space-y-3">
        {kind === 'dish' && lines.length === 0 && <div className="flex flex-wrap gap-2">
          {sameItem && <button type="button" className="min-h-[48px] px-4 rounded-xl bg-blue-600 text-white font-bold" onClick={() => { const it = items.find((i) => i.id === sameItem); if (it) setLines([{ itemId: it.id, name: it.name, unit: it.unit, str: '1', big: true, wastePct: '' }]); }}>🛒 {t('rec.boughtReady')}</button>}
          <button type="button" className="min-h-[48px] px-4 rounded-xl border-2 border-gray-300 dark:border-gray-600 font-bold text-gray-800 dark:text-gray-100" onClick={() => setCopyOpen(true)}>⎘ {t('rec.copyFrom')}</button>
        </div>}
        {lines.length === 0 && <div className="text-center text-gray-500 dark:text-gray-400 py-3">{t('rec.emptyHint')}</div>}
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={l.itemId} className="rounded-xl border border-gray-200 dark:border-gray-700 p-2 flex flex-wrap items-center gap-2">
              <span className="flex-1 min-w-[120px] font-semibold text-gray-900 dark:text-gray-100">{prepIds.has(l.itemId) ? '🥣 ' : ''}{l.name}</span>
              <NumInput inputMode="decimal" dir="ltr" label={l.name} className={`${inp} w-24`} value={l.str} onChange={(e) => set(i, { str: e.target.value })} />
              {small(l.unit) ? <button type="button" className={`${chip(false)} !px-3`} onClick={() => { const b = toBase(l); const big = !l.big; set(i, { big, str: num(big ? b : b * 1000) }); }}>{l.big ? l.unit : small(l.unit)} ⇄</button> : <span className="text-sm text-gray-500 w-12">{t(`inv.unit.${l.unit}`)}</span>}
              {showLoss && <NumInput inputMode="decimal" dir="ltr" label={`${l.name} · ${t('rec.loss')}`} placeholder="%" className={`${inp} w-20`} value={l.wastePct} onChange={(e) => set(i, { wastePct: e.target.value })} />}
              <span className="w-20 text-end font-bold text-gray-900 dark:text-gray-100" dir="ltr">{money((cost.per[l.itemId] ?? 0) / y)}</span>
              <button type="button" className="min-h-[44px] w-11 rounded-xl border-2 border-red-300 text-red-600" onClick={() => setLines(lines.filter((_, k) => k !== i))}>✖</button>
            </div>))}
        </div>
        {lines.length > 0 && <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">{kind === 'dish' ? t('rec.makes') : t('rec.batchMakes', { unit: t(`inv.unit.${unitName}`) })}<NumInput inputMode="decimal" dir="ltr" label={t('rec.makes')} className={`${inp} w-20`} value={yieldQty} onChange={(e) => setYield(e.target.value)} />{kind === 'dish' ? t('rec.portions') : ''}</label>
          <button type="button" className={chip(showLoss)} onClick={() => setShowLoss(!showLoss)}>✂ {t('rec.trimLoss')}</button>
          {kind === 'dish' && <button type="button" className={chip(false)} onClick={() => setCopyOpen(true)}>⎘ {t('rec.copyFrom')}</button>}
        </div>}
        <div className="text-xs font-semibold text-gray-500">{t('rec.addIngredient')}</div>
        <div className="flex gap-2 overflow-x-auto pb-1"><button type="button" className={chip(cat === '')} onClick={() => setCat('')}>{t('rec.all')}</button>{cats.map((c) => <button key={c} type="button" className={chip(cat === c)} onClick={() => setCat(c)}>{c}</button>)}</div>
        <div className="flex flex-wrap gap-2 max-h-[28dvh] overflow-y-auto">{shown.map((i) => <button key={i.id} type="button" className={chip(false)} onClick={() => add(i)}>{prepIds.has(i.id) ? '🥣' : '＋'} {i.name}</button>)}{shown.length === 0 && <span className="text-sm text-gray-500">{t('rec.noMoreItems')}</span>}</div>
      </div>
      <div className="sticky bottom-0 bg-white dark:bg-gray-800 rounded-b-2xl p-3 border-t border-gray-200 dark:border-gray-700 flex gap-2">
        <button type="button" className="flex-1 min-h-[52px] rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" disabled={save.isPending} className="flex-[2] min-h-[52px] rounded-xl bg-brand-600 text-white font-bold text-lg disabled:opacity-50" onClick={() => save.mutate()}>✓ {t('common.save', { defaultValue: 'Save' })}</button>
      </div>
      {copyOpen && <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-3" onClick={() => setCopyOpen(false)}><div className="bg-white dark:bg-gray-800 rounded-2xl p-4 w-full max-w-lg space-y-2 max-h-[80dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="font-bold text-gray-900 dark:text-gray-100">{t('rec.copyFrom')}</div>
        <div className="flex flex-wrap gap-2">{withRecipe.map((d) => <button key={d.id} type="button" className={chip(false)} onClick={() => copy.mutate(d.id)}>{d.name}</button>)}{withRecipe.length === 0 && <span className="text-sm text-gray-500">{t('rec.nothingToCopy')}</span>}</div></div></div>}
    </Sheet>
  );
}

export default function RecipesPanel({ items }: { items: InvItem[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'dishes' | 'preps'>('dishes');
  const [filter, setFilter] = useState<'all' | 'none' | 'over' | 'ok'>('all');
  const [grp, setGrp] = useState<number | null>(null);
  const [open, setOpen] = useState<{ kind: 'dish' | 'prep'; id: number; title: string; price: number } | null>(null);
  const [tgtEdit, setTgtEdit] = useState<string | null>(null);
  const [newPrep, setNewPrep] = useState<{ name: string; unit: string } | null>(null);
  const dq = useQuery({ queryKey: ['rec-dishes'], queryFn: recipesApi.dishes });
  const pq = useQuery({ queryKey: ['rec-preps'], queryFn: recipesApi.preps });
  const target = dq.data?.target ?? 30; const sum = dq.data?.summary;
  const demo = useMutation({ mutationFn: () => recipesApi.demo(), onSuccess: () => { for (const k of ['rec-dishes', 'rec-preps', 'inv-items']) qc.invalidateQueries({ queryKey: [k] }); toast.success(t('rec.demoLoaded')); }, onError: (e: any) => toast.error(e?.response?.data?.code === 'NOT_EMPTY' ? t('rec.demoNotEmpty') : e?.response?.data?.code === 'NO_SAMPLE_ITEMS' ? t('rec.demoNeedsStock') : t('common.error')) });
  const setTarget = useMutation({ mutationFn: (v: number) => recipesApi.setTarget(v), onSuccess: () => { setTgtEdit(null); qc.invalidateQueries({ queryKey: ['rec-dishes'] }); }, onError: () => toast.error(t('common.error')) });
  const createPrep = useMutation({ mutationFn: async () => { await inventoryApi.saveItem(null, { name: newPrep!.name.trim(), unit: newPrep!.unit, category: t('rec.prepCategory'), minQty: 0, lastCost: 0 } as any); return (await inventoryApi.items()).find((i) => i.name === newPrep!.name.trim())!; }, onSuccess: (it) => { qc.invalidateQueries({ queryKey: ['inv-items'] }); setNewPrep(null); setOpen({ kind: 'prep', id: it.id, title: it.name, price: 0 }); }, onError: (e: any) => toast.error(e?.response?.data?.code === 'DUPLICATE_NAME' ? t('inv.duplicate', { defaultValue: 'Name exists' }) : t('common.error')) });
  const dishes = dq.data?.dishes ?? [];
  const groups = [...new Map(dishes.map((d) => [d.groupId, d.group])).entries()];
  const list = dishes.filter((d: RecipeDish) => (grp === null || d.groupId === grp) && (filter === 'all' || (filter === 'none' ? !d.hasRecipe : filter === 'over' ? d.hasRecipe && (d.foodCostPct ?? 0) > target : d.hasRecipe && (d.foodCostPct ?? 0) <= target)));
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <button type="button" className={chip(mode === 'dishes')} onClick={() => setMode('dishes')}>🍽 {t('rec.dishes')}</button>
        <button type="button" className={chip(mode === 'preps')} onClick={() => setMode('preps')}>🥣 {t('rec.preps')}</button>
      </div>
      {mode === 'dishes' && <>
        <div className={`${card} grid grid-cols-2 sm:grid-cols-4 gap-3 text-center`}>
          <div><div className="text-xs text-gray-500">{t('rec.avgFoodCost')}</div><div className={`text-3xl font-extrabold ${toneBig(sum?.avgPct ?? null, target)}`} dir="ltr">{sum?.avgPct != null ? `${sum.avgPct}%` : '—'}</div></div>
          <button type="button" className="rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700" onClick={() => setTgtEdit(String(target))}><div className="text-xs text-gray-500">{t('rec.target')} ✎</div><div className="text-3xl font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{target}%</div></button>
          <button type="button" className="rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700" onClick={() => setFilter('over')}><div className="text-xs text-gray-500">{t('rec.overTarget')}</div><div className="text-3xl font-extrabold text-red-600">{sum?.over ?? 0}</div></button>
          <button type="button" className="rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700" onClick={() => setFilter('none')}><div className="text-xs text-gray-500">{t('rec.noRecipe')}</div><div className="text-3xl font-extrabold text-gray-900 dark:text-gray-100">{sum ? sum.total - sum.withRecipe : 0}</div></button>
        </div>
        {sum && sum.withRecipe === 0 && <div className={`${card} flex flex-wrap items-center gap-3`}><span className="flex-1 text-sm text-gray-600 dark:text-gray-300">{t('rec.demoHint')}</span><button type="button" disabled={demo.isPending} className="min-h-[48px] px-5 rounded-xl bg-amber-500 text-white font-bold disabled:opacity-50" onClick={() => demo.mutate()}>✨ {t('rec.loadDemo')}</button></div>}
        <div className="flex gap-2 overflow-x-auto pb-1">{(['all', 'none', 'over', 'ok'] as const).map((f) => <button key={f} type="button" className={chip(filter === f)} onClick={() => setFilter(f)}>{t(`rec.f.${f}`)}</button>)}</div>
        <div className="flex gap-2 overflow-x-auto pb-1"><button type="button" className={chip(grp === null)} onClick={() => setGrp(null)}>{t('rec.all')}</button>{groups.map(([id, name]) => <button key={id} type="button" className={chip(grp === id)} onClick={() => setGrp(id)}>{name}</button>)}</div>
        <div className="space-y-2">
          {list.map((d) => (
            <button key={d.id} type="button" className={`${card} w-full flex items-center gap-3 text-start`} onClick={() => setOpen({ kind: 'dish', id: d.id, title: d.name, price: d.price })}>
              <span className="flex-1 min-w-0"><span className="block font-bold text-gray-900 dark:text-gray-100 truncate">{d.name}</span><span className="block text-xs text-gray-500" dir="ltr">{d.group} · {money(d.price)}{d.cost !== null ? ` · ${t('rec.cost')} ${money(d.cost)}` : ''}</span></span>
              {d.missingPrices && <span title={t('rec.missingPrice')} className="text-amber-600">⚠</span>}
              {d.hasRecipe ? <span className={`px-3 py-1 rounded-full text-sm font-extrabold ${tone(d.foodCostPct, target)}`} dir="ltr">{d.foodCostPct ?? '—'}%</span> : <span className="px-3 py-1 rounded-full text-xs font-bold bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">＋ {t('rec.addRecipe')}</span>}
            </button>))}
          {list.length === 0 && <div className={`${card} text-center text-gray-500`}>{t('rec.nothingHere')}</div>}
        </div>
      </>}
      {mode === 'preps' && <div className="space-y-2">
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('rec.prepHelp')}</p>
        <button type="button" className="min-h-[48px] px-5 rounded-xl bg-brand-600 text-white font-bold" onClick={() => setNewPrep({ name: '', unit: 'kg' })}>＋ {t('rec.newPrep')}</button>
        {(pq.data ?? []).map((p) => <button key={p.itemId} type="button" className={`${card} w-full flex items-center gap-3 text-start`} onClick={() => setOpen({ kind: 'prep', id: p.itemId, title: p.name, price: 0 })}>
          <span className="flex-1"><span className="block font-bold text-gray-900 dark:text-gray-100">🥣 {p.name}</span><span className="block text-xs text-gray-500" dir="ltr">{p.lineCount} {t('inv.lines')} · {t('rec.batchMakes', { unit: t(`inv.unit.${p.unit}`) })} {p.yieldQty}</span></span>
          <span className="font-extrabold text-gray-900 dark:text-gray-100" dir="ltr">{money(p.unitCost)} / {t(`inv.unit.${p.unit}`)}</span></button>)}
        {(pq.data ?? []).length === 0 && <div className={`${card} text-center text-gray-500`}>{t('rec.noPreps')}</div>}
      </div>}
      {open && <RecipeEditor key={`${open.kind}-${open.id}`} {...open} items={items} preps={pq.data ?? []} target={target} onClose={() => setOpen(null)} />}
      {tgtEdit !== null && <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-3" onClick={() => setTgtEdit(null)}><div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="font-bold text-gray-900 dark:text-gray-100">{t('rec.targetTitle')}</div><p className="text-sm text-gray-500">{t('rec.targetHelp')}</p>
        <NumInput integer dir="ltr" label={t('rec.target')} className={`${inp} w-full text-2xl text-center`} value={tgtEdit} onChange={(e) => setTgtEdit(e.target.value)} />
        <div className="flex gap-2"><button type="button" className="flex-1 min-h-[48px] rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100" onClick={() => setTgtEdit(null)}>{t('common.cancel')}</button><button type="button" disabled={!(Number(tgtEdit) > 0 && Number(tgtEdit) < 100)} className="flex-1 min-h-[48px] rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={() => setTarget.mutate(Number(tgtEdit))}>OK</button></div></div></div>}
      {newPrep && <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center p-3 pt-[6vh]" onClick={() => setNewPrep(null)}><div className="bg-white dark:bg-gray-800 rounded-2xl p-5 w-full max-w-md space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="font-bold text-gray-900 dark:text-gray-100">{t('rec.newPrep')}</div>
        <input className={`${inp} w-full`} placeholder={t('inv.name')} value={newPrep.name} onChange={(e) => setNewPrep({ ...newPrep, name: e.target.value })} />
        <div className="flex flex-wrap gap-2">{['kg', 'l', 'unit'].map((u) => <button key={u} type="button" className={chip(newPrep.unit === u)} onClick={() => setNewPrep({ ...newPrep, unit: u })}>{t(`inv.unit.${u}`)}</button>)}</div>
        <div className="flex gap-2"><button type="button" className="flex-1 min-h-[48px] rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100" onClick={() => setNewPrep(null)}>{t('common.cancel')}</button><button type="button" disabled={!newPrep.name.trim() || createPrep.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={() => createPrep.mutate()}>OK</button></div></div></div>}
    </div>
  );
}
