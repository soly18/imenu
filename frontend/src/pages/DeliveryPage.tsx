import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import SourceLogo, { brandName } from '@/components/pos/SourceLogo';
import { deliveryApi, type DeliveryInfo, type DeliveryStatus } from '@/api';

const chip = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-semibold text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;
const COLS: DeliveryStatus[] = ['new', 'accepted', 'ready', 'out', 'delivered'];
type SortKey = 'created' | 'promised' | 'no' | 'name' | 'amount' | 'status' | 'source';
const SORTS: SortKey[] = ['created', 'promised', 'no', 'name', 'amount', 'status', 'source'];
const NEXT: Partial<Record<DeliveryStatus, DeliveryStatus>> = { new: 'accepted', accepted: 'ready', ready: 'out', out: 'delivered' };

/** The delivery / take-away board: every order of the day by stage; one tap moves it on. Own couriers are picked with buttons. */
export default function DeliveryPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [kind, setKind] = useState<'all' | 'delivery' | 'takeaway'>('all');
  const [src, setSrc] = useState('all');
  const [more, setMore] = useState<number | null>(null);
  const [view, setViewS] = useState<'columns' | 'boxes' | 'rows'>(() => { try { const v = localStorage.getItem('deliveryView'); return v === 'boxes' || v === 'rows' ? v : 'columns'; } catch { return 'columns'; } });
  const setView = (v: 'columns' | 'boxes' | 'rows') => { setViewS(v); try { localStorage.setItem('deliveryView', v); } catch { /* ignore */ } };
  const [stat, setStat] = useState<'all' | DeliveryStatus>('all');
  const [srcOpen, setSrcOpen] = useState(false);
  const srcList = useQuery({ queryKey: ['delivery-sources'], queryFn: deliveryApi.sources, retry: false });
  const [courier, setCourier] = useState<number | null>(null);   // picking a courier for this order (ready → out)
  const [days, setDays] = useState(0);
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'created', dir: 'desc' });
  const [fOpen, setFOpen] = useState(false);
  const [q, setQ] = useState('');
  const [dishes, setDishes] = useState<string[]>([]);
  const [dishQ, setDishQ] = useState('');
  const [cour, setCour] = useState<'all' | 'none' | number>('all');
  const [payF, setPayF] = useState<'all' | 'unpaid' | 'paid'>('all');
  const [lateOnly, setLateOnly] = useState(false);
  const board = useQuery({ queryKey: ['delivery-board', days], queryFn: () => deliveryApi.board(days), refetchInterval: 10_000 });
  const couriers = useQuery({ queryKey: ['delivery-couriers'], queryFn: deliveryApi.couriers });
  const move = useMutation({
    mutationFn: (a: { id: number; status: DeliveryStatus; courierId?: number }) => deliveryApi.setStatus(a.id, a.status, a.courierId),
    onSuccess: () => { setCourier(null); qc.invalidateQueries({ queryKey: ['delivery-board'] }); },
    onError: () => toast.error(t('common.error')),
  });
  const seen = useRef<Set<number> | null>(null);
  useEffect(() => {
    const ids = (board.data ?? []).filter((d) => d.status === 'new' && d.source !== 'phone' && d.source !== 'counter').map((d) => d.orderId);
    if (seen.current && ids.some((i) => !seen.current!.has(i))) { try { const c = new AudioContext(), o = c.createOscillator(); o.connect(c.destination); o.frequency.value = 880; o.start(); o.stop(c.currentTime + 0.4); } catch { /* sound blocked */ } }
    seen.current = new Set(ids);
  }, [board.data]);
  const dueOf = (d: DeliveryInfo) => Math.max(0, Math.round((d.total - d.paid) * 100) / 100);
  const lateOf = (d: DeliveryInfo) => !!d.promisedAt && !['delivered', 'cancelled'].includes(d.status) && new Date(d.promisedAt).getTime() < Date.now();
  const needle = q.trim().toLowerCase();
  const filtered = (board.data ?? []).filter((d) => (kind === 'all' || d.kind === kind) && (src === 'all' || d.source === src) && (view === 'columns' || stat === 'all' || d.status === stat)
    && (cour === 'all' || (cour === 'none' ? !d.courierId : d.courierId === cour)) && (payF === 'all' || (payF === 'unpaid' ? dueOf(d) > 0 : dueOf(d) <= 0)) && (!lateOnly || lateOf(d))
    && (!dishes.length || d.items.some((i) => dishes.includes(i.n)))
    && (!needle || [d.orderNo, d.contactName, d.phone, d.address, d.city, d.externalId].some((x) => String(x ?? '').toLowerCase().includes(needle))));
  const cmp = (a: DeliveryInfo, b: DeliveryInfo): number => {
    switch (sort.key) {
      case 'promised': return (a.promisedAt ? +new Date(a.promisedAt) : Infinity) - (b.promisedAt ? +new Date(b.promisedAt) : Infinity);
      case 'no': return (parseInt(a.orderNo, 10) || a.orderId) - (parseInt(b.orderNo, 10) || b.orderId);
      case 'name': return (a.contactName || '').localeCompare(b.contactName || '');
      case 'amount': return a.total - b.total;
      case 'status': return COLS.indexOf(a.status as DeliveryStatus) - COLS.indexOf(b.status as DeliveryStatus);
      case 'source': return a.source.localeCompare(b.source);
      default: return +new Date(a.createdAt) - +new Date(b.createdAt) || a.orderId - b.orderId;
    }
  };
  const rows = [...filtered].sort((a, b) => (sort.dir === 'asc' ? 1 : -1) * cmp(a, b));
  const dishCount = new Map<string, number>(); for (const d of board.data ?? []) for (const n of new Set(d.items.map((i) => i.n))) dishCount.set(n, (dishCount.get(n) || 0) + 1);
  const dishList = [...dishCount.entries()].filter(([n]) => !dishQ.trim() || n.toLowerCase().includes(dishQ.trim().toLowerCase())).sort((a, b) => b[1] - a[1]).slice(0, 40);
  const filterBits: string[] = [];
  if (kind !== 'all') filterBits.push(t(`delivery.kind.${kind}`)); if (src !== 'all') filterBits.push(brandName(src));
  if (view !== 'columns' && stat !== 'all') filterBits.push(t(`delivery.col.${stat}`));
  if (cour !== 'all') filterBits.push('🏍 ' + (cour === 'none' ? t('delivery.fs.noCourier') : (couriers.data ?? []).find((c) => c.id === cour)?.name || ''));
  if (payF !== 'all') filterBits.push(t(`delivery.fs.${payF}`)); if (lateOnly) filterBits.push('⏰ ' + t('delivery.fs.lateOnly'));
  if (dishes.length) filterBits.push(`${t('delivery.fs.dish')}: ${dishes.join(', ')}`); if (needle) filterBits.push(`🔎 ${q.trim()}`);
  if (days) filterBits.push(t(`delivery.fs.p${days}`));
  const isFiltered = filterBits.length > 0, isSorted = sort.key !== 'created' || sort.dir !== 'desc';
  const clearAll = () => { setKind('all'); setSrc('all'); setStat('all'); setCour('all'); setPayF('all'); setLateOnly(false); setDishes([]); setQ(''); setDishQ(''); setDays(0); setSort({ key: 'created', dir: 'desc' }); };
  const present = Array.from(new Set(['phone', 'counter', ...(srcList.data ?? []).filter((x) => x.enabled).map((x) => x.code), ...(board.data ?? []).map((d) => d.source)]));
  const late = lateOf;
  const hhmm = (s: string | null) => { if (!s) return t('delivery.asap'); const x = new Date(s), hm = x.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }); return x.toDateString() === new Date().toDateString() ? hm : `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')} ${hm}`; };

  const stamp = (s: string | null) => s ? new Date(s).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const card = (d: DeliveryInfo, row = false) => {
    const next = d.kind === 'takeaway' && d.status === 'ready' ? 'delivered' as DeliveryStatus : NEXT[d.status], open = d.orderStatus === 'open' || d.orderStatus === 'sent', due = Math.max(0, Math.round((d.total - d.paid) * 100) / 100);
    const needsCourier = d.status === 'ready' && d.kind === 'delivery' && d.courierKind === 'own' && (couriers.data ?? []).some((c) => c.isActive);
    return (
      <div key={d.orderId} className={`relative rounded-2xl border-2 p-3 space-y-2 ${row ? 'md:flex md:flex-wrap md:items-center md:gap-x-5 md:gap-y-1 md:space-y-0' : ''} bg-white dark:bg-gray-800 ${late(d) ? 'border-red-400' : 'border-gray-200 dark:border-gray-700'}`}>
        {view !== 'columns' && <span className="inline-block text-xs font-bold px-2 py-1 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100">{t(`delivery.col.${d.status}`)}</span>}
        <div className="flex justify-between gap-3 font-bold text-gray-900 dark:text-gray-100"><span className="flex items-center gap-2"><SourceLogo code={d.source} size={30} /><span>{d.kind === 'delivery' ? '🛵' : '🥡'} #{d.orderNo}</span></span><span className={`font-extrabold whitespace-nowrap ${d.promisedAt ? 'text-base' : 'text-sm'} ${late(d) ? 'text-red-600' : 'text-red-500 dark:text-red-400'}`}>⏰ {hhmm(d.promisedAt)}</span></div>
        <div className="text-xs text-gray-500 dark:text-gray-400 flex flex-wrap gap-x-3" dir="ltr"><span>🕐 {t('delivery.openedAt', { defaultValue: 'Opened' })} {stamp(d.openedAt || d.createdAt)}</span>{d.paidAt && due <= 0 && <span>✓ {t('delivery.paidAt', { defaultValue: 'Paid' })} {stamp(d.paidAt)}</span>}</div>
        <div className="text-sm text-gray-700 dark:text-gray-200">{d.contactName || ''} {d.phone ? <span dir="ltr">· {d.phone}</span> : null}</div>
        {d.items.length > 0 && <div className="text-sm text-gray-800 dark:text-gray-100">{d.items.slice(0, 3).map((i, k) => <div key={k}>{i.q}× {i.n}</div>)}{d.items.length > 3 && <button type="button" className="text-brand-700 dark:text-brand-300 font-semibold" onClick={() => setMore(more === d.orderId ? null : d.orderId)}>{more === d.orderId ? '▲' : `… +${d.items.length - 3}`}</button>}{more === d.orderId && d.items.slice(3).map((i, k) => <div key={`m${k}`}>{i.q}× {i.n}</div>)}</div>}
        {d.unmapped > 0 && <div className="text-sm font-semibold text-amber-700 dark:text-amber-300">⚠ {t('delivery.unmappedWarn', { n: d.unmapped })}</div>}
        {d.kind === 'delivery' && <div className="text-sm text-gray-600 dark:text-gray-300">📍 {d.address}{d.city ? `, ${d.city}` : ''}{d.floorNotes ? ` · ${d.floorNotes}` : ''}</div>}
        <div className="flex justify-between text-sm"><span>{d.courierName ? `🏍 ${d.courierName}` : ''}</span>
          <span className={due > 0 ? 'font-bold text-amber-700 dark:text-amber-300' : 'font-bold text-green-700 dark:text-green-300'} dir="ltr">{due > 0 ? `${t(`delivery.pay.${d.payMode}`)} ₪${due.toFixed(2)}` : `✓ ₪${d.total.toFixed(2)}`}</span></div>
        {courier === d.orderId && needsCourier ? <div className="flex flex-wrap gap-2">{(couriers.data ?? []).filter((c) => c.isActive).map((c) => <button key={c.id} type="button" className={chip(false)} onClick={() => move.mutate({ id: d.orderId, status: 'out', courierId: c.id })}>🏍 {c.name}</button>)}</div>
          : <div className={`flex flex-wrap gap-2 ${row ? 'md:ms-auto' : ''}`}>
            {next && <button type="button" disabled={move.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-600 text-white font-bold disabled:opacity-40" onClick={() => (needsCourier && !d.courierId ? setCourier(d.orderId) : move.mutate({ id: d.orderId, status: next }))}>{d.kind === 'takeaway' && next === 'delivered' ? t('delivery.to.handed') : t(`delivery.to.${next}`)}</button>}
            {open && due > 0 && ['out', 'delivered', 'ready'].includes(d.status) && <button type="button" className={chip(false)} onClick={() => nav(`/pos?order=${d.orderId}`)}>💳 {t('delivery.collect')}</button>}
            {open && d.status !== 'delivered' && <button type="button" className={chip(false)} onClick={() => nav(`/pos?order=${d.orderId}`)}>✏️</button>}
            {!['delivered', 'cancelled'].includes(d.status) && <button type="button" className={chip(false)} onClick={() => { if (window.confirm(t('delivery.cancelAsk'))) move.mutate({ id: d.orderId, status: 'cancelled' }); }}>✖</button>}
          </div>}
      </div>
    );
  };

  return (
    <div className="p-3 md:p-5 space-y-3">
      {(isFiltered || isSorted) && <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 dark:bg-amber-900/30 px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="font-bold text-amber-900 dark:text-amber-200">⚠ {t(isFiltered && isSorted ? 'delivery.fs.both' : isFiltered ? 'delivery.fs.onlyF' : 'delivery.fs.onlyS')}</span>
        <span className="text-sm text-amber-900 dark:text-amber-100">{[...filterBits, ...(isSorted ? [`↕ ${t(`delivery.fs.s_${sort.key}`)} ${sort.dir === 'asc' ? '↑' : '↓'}`] : [])].join(' · ')} — {t('delivery.fs.count', { n: rows.length, m: board.data?.length ?? 0 })}</span>
        <button type="button" className="ms-auto min-h-[44px] px-4 rounded-xl bg-amber-500 text-white font-bold" onClick={clearAll}>✖ {t('delivery.fs.clear')}</button>
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 me-auto">🛵 {t('delivery.board')}</h1>
        {(['all', 'delivery', 'takeaway'] as const).map((k) => <button key={k} type="button" className={chip(kind === k)} onClick={() => setKind(k)}>{t(`delivery.kind.${k}`)}</button>)}
        <button type="button" className={chip(fOpen || isFiltered || isSorted)} onClick={() => setFOpen(!fOpen)}>🔎 {t('delivery.fs.filter')}{isFiltered || isSorted ? ` (${filterBits.length + (isSorted ? 1 : 0)})` : ''} {fOpen ? '▴' : '▾'}</button>
        <button type="button" className="min-h-[44px] px-5 rounded-xl bg-brand-600 text-white font-bold" onClick={() => nav('/pos?new=delivery')}>＋ {t('delivery.newOrder')}</button>
      </div>
      {fOpen && <div className="rounded-2xl border-2 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 space-y-3">
        <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('delivery.fs.search')} className="w-full min-h-[44px] rounded-xl border-2 border-gray-300 dark:border-gray-600 px-3 dark:bg-gray-900 dark:text-gray-100" />
        <div className="space-y-1"><div className="text-sm font-bold text-gray-700 dark:text-gray-200">↕ {t('delivery.fs.sortBy')}</div>
          <div className="flex flex-wrap gap-2">{SORTS.map((k) => <button key={k} type="button" className={chip(sort.key === k)} onClick={() => setSort(sort.key === k ? { key: k, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: k === 'created' || k === 'amount' ? 'desc' : 'asc' })}>{t(`delivery.fs.s_${k}`)}{sort.key === k ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}</button>)}</div></div>
        <div className="space-y-1"><div className="text-sm font-bold text-gray-700 dark:text-gray-200">{t('delivery.fs.pay')} · {t('delivery.fs.courier')}</div>
          <div className="flex flex-wrap gap-2">
            {(['all', 'unpaid', 'paid'] as const).map((k) => <button key={k} type="button" className={chip(payF === k)} onClick={() => setPayF(k)}>{k === 'all' ? t('delivery.fs.any') : t(`delivery.fs.${k}`)}</button>)}
            <button type="button" className={chip(lateOnly)} onClick={() => setLateOnly(!lateOnly)}>⏰ {t('delivery.fs.lateOnly')}</button>
            <span className="w-px bg-gray-300 dark:bg-gray-600" />
            <button type="button" className={chip(cour === 'all')} onClick={() => setCour('all')}>🏍 {t('delivery.fs.anyCourier')}</button>
            {(couriers.data ?? []).filter((c) => c.isActive).map((c) => <button key={c.id} type="button" className={chip(cour === c.id)} onClick={() => setCour(c.id)}>{c.name}</button>)}
            <button type="button" className={chip(cour === 'none')} onClick={() => setCour('none')}>{t('delivery.fs.noCourier')}</button></div></div>
        <div className="space-y-1"><div className="text-sm font-bold text-gray-700 dark:text-gray-200">{t('delivery.fs.period')}</div>
          <div className="flex flex-wrap gap-2">{[0, 1, 7, 30].map((n) => <button key={n} type="button" className={chip(days === n)} onClick={() => setDays(n)}>{t(`delivery.fs.p${n}`)}</button>)}</div></div>
        <div className="space-y-1"><div className="text-sm font-bold text-gray-700 dark:text-gray-200">🍽 {t('delivery.fs.dishes')}</div>
          <input type="text" value={dishQ} onChange={(e) => setDishQ(e.target.value)} placeholder={t('delivery.fs.dishFind')} className="w-full min-h-[44px] rounded-xl border-2 border-gray-300 dark:border-gray-600 px-3 dark:bg-gray-900 dark:text-gray-100" />
          <div className="flex flex-wrap gap-2 max-h-[30dvh] overflow-y-auto">{dishList.map(([n, c]) => <button key={n} type="button" className={chip(dishes.includes(n))} onClick={() => setDishes(dishes.includes(n) ? dishes.filter((x) => x !== n) : [...dishes, n])}>{n} <span className="text-gray-500">({c})</span></button>)}</div></div>
        <button type="button" className="w-full min-h-[48px] rounded-xl border-2 border-amber-500 text-amber-700 dark:text-amber-300 font-bold" onClick={clearAll}>✖ {t('delivery.fs.clear')}</button>
      </div>}
      <div className="flex flex-wrap items-center gap-2 relative">
        <button type="button" className={`${chip(src !== 'all')} flex items-center gap-2`} onClick={() => setSrcOpen(!srcOpen)}>
          {src === 'all' ? <span>🏷</span> : <SourceLogo code={src} size={24} />}{src === 'all' ? t('delivery.allSources') : brandName(src)} ▾</button>
        {srcOpen && <div className="absolute top-full start-0 mt-1 z-30 rounded-2xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 shadow-xl p-2 flex flex-col gap-1 min-w-[220px] max-h-[60dvh] overflow-y-auto">
          {['all', ...present].map((c) => <button key={c} type="button" className={`${chip(src === c)} flex items-center gap-2 text-start`} onClick={() => { setSrc(c); setSrcOpen(false); }}>
            {c === 'all' ? <span>🏷</span> : <SourceLogo code={c} size={24} />}{c === 'all' ? t('delivery.allSources') : brandName(c)}</button>)}
        </div>}
        <span className="me-auto" />
        {(['columns', 'boxes', 'rows'] as const).map((v) => <button key={v} type="button" className={chip(view === v)} onClick={() => setView(v)}>{v === 'columns' ? '▥' : v === 'boxes' ? '▦' : '☰'} {t(`delivery.view.${v}`)}</button>)}
      </div>
      {view !== 'columns' && <div className="flex flex-wrap gap-2">
        {(['all', ...COLS] as const).map((c) => <button key={c} type="button" className={chip(stat === c)} onClick={() => setStat(c)}>{c === 'all' ? t('delivery.allStatus') : t(`delivery.col.${c}`)}</button>)}
      </div>}
      {view === 'boxes' && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{rows.map((d) => card(d))}</div>}
      {view === 'rows' && <div className="space-y-2">{rows.map((d) => card(d, true))}</div>}
      {view === 'columns' && <div className="grid gap-3 md:grid-cols-5">
        {COLS.map((c) => { const list = rows.filter((d) => d.status === c); return (
          <div key={c} className="space-y-2 min-w-0">
            <div className="font-bold text-gray-700 dark:text-gray-200 px-1">{t(`delivery.col.${c}`)} <span className="text-gray-400">({list.length})</span></div>
            {list.map((d) => card(d))}
          </div>); })}
      </div>}
    </div>
  );
}
