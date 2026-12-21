import { groupedChoices } from '@/utils/pizza';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { localName } from '@/utils/localName';
import type { OrderBoardItem, OrderStatus } from '@imenu25/shared';
import { ordersApi } from '@/api';
import DocumentsModal from '@/components/pos/DocumentsModal';
import { usePosStore } from '@/store/posStore';
import { useAuthStore } from '@/store/authStore';
import { DragScroll } from '@/hooks/useDragScroll';
import { fmtMoney, fmtDateTime } from '@/utils/format';
import PrintDocButton from '@/components/common/PrintDocButton';
import NumInput from '@/components/common/NumInput';
import TouchDateTime from '@/components/common/TouchDateTime';
import { SlidersHorizontal } from 'lucide-react';

/**
 * One colour set per status. To add a future status (e.g. "ready", "served"),
 * add it to OrderStatus in shared/types, add a line here and a label under
 * orders.status.* in the 4 locale files. Unknown statuses fall back to FALLBACK.
 */
const STYLE: Record<string, { bar: string; badge: string; chip: string; chipOn: string }> = {
  open:      { bar: 'border-s-blue-500',  badge: 'bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200',   chip: 'bg-blue-50 dark:bg-blue-900/30 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800',     chipOn: 'bg-blue-600 text-white border-blue-600' },
  sent:      { bar: 'border-s-amber-500', badge: 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200', chip: 'bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800',  chipOn: 'bg-amber-500 text-white border-amber-500' },
  paid:      { bar: 'border-s-green-500', badge: 'bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-200', chip: 'bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200 border-green-200 dark:border-green-800',  chipOn: 'bg-green-600 text-white border-green-600' },
  cancelled: { bar: 'border-s-gray-400',  badge: 'bg-gray-200 dark:bg-gray-600 text-gray-700 dark:text-gray-200',   chip: 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600',    chipOn: 'bg-gray-600 text-white border-gray-600' },
  void:      { bar: 'border-s-red-500',   badge: 'bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-200',     chip: 'bg-red-50 dark:bg-red-900/30 text-red-800 dark:text-red-200 border-red-200 dark:border-red-800',        chipOn: 'bg-red-600 text-white border-red-600' },
};
const FALLBACK = { bar: 'border-s-purple-500', badge: 'bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-200', chip: 'bg-purple-50 dark:bg-purple-900/30 text-purple-800 dark:text-purple-200 border-purple-200 dark:border-purple-800', chipOn: 'bg-purple-600 text-white border-purple-600' };
const st = (s: string) => STYLE[s] ?? FALLBACK;

const ORDER: string[] = ['open', 'sent', 'paid', 'cancelled', 'void'];
const METHODS = ['cash', 'credit_card', 'cheque', 'voucher', 'tab_client', 'member_points', 'gift_card'] as const;
const NO_FILTER = { from: '', to: '', employeeId: '', method: '', docNo: '' };
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const RANK = (s: string) => { const i = ORDER.indexOf(s); return i < 0 ? 99 : i; };

const lab = 'block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1';
const fld = 'w-full min-h-[44px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 text-sm';
const chip = (on: boolean) => `flex-shrink-0 min-h-[44px] px-4 rounded-full border text-sm font-semibold ${on ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900 dark:border-gray-100' : 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 border-gray-300 dark:border-gray-600'}`;

export default function OrdersPage() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const navigate = useNavigate();
  const me = useAuthStore((s) => s.employee);
  const clearOrder = usePosStore((s) => s.clearOrder);
  const [filter, setFilter] = useState<OrderStatus | 'all' | 'active'>('active');
  const [detailId, setDetailId] = useState<number | null>(null);

  const [fl, setFl] = useState<Record<string, string>>({ ...NO_FILTER });   // filters (applied as soon as they change)
  const [showFilters, setShowFilters] = useState(false);
  const params = useMemo(() => { const p: Record<string, string> = {}; for (const [k, v] of Object.entries(fl)) if (v) p[k] = v; return p; }, [fl]);
  const nFilters = Object.keys(params).length;
  const setF = (k: string, v: string) => { setFl((p) => ({ ...p, [k]: v })); if (v) setFilter('all'); };   // a filter looks at every status
  const opts = useQuery({ queryKey: ['order-search-options'], queryFn: ordersApi.searchOptions, staleTime: 60_000 });

  const { data = [], isLoading } = useQuery<OrderBoardItem[]>({
    queryKey: ['orders-board', params],
    queryFn: () => ordersApi.board(params),
    refetchInterval: 10_000,   // live board
    placeholderData: (prev) => prev,
  });

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    data.forEach((o) => { c[o.status] = (c[o.status] || 0) + 1; });
    return c;
  }, [data]);

  const visible = data.filter((o) =>
    filter === 'all' ? true : filter === 'active' ? ['open', 'sent'].includes(o.status) : o.status === filter);

  // One column per employee: me first, then by name. Inside a column: by status, newest first.
  const columns = useMemo(() => {
    const m = new Map<number, { id: number; name: string; orders: OrderBoardItem[] }>();
    visible.forEach((o) => {
      if (!m.has(o.employeeId)) m.set(o.employeeId, { id: o.employeeId, name: o.employeeName, orders: [] });
      m.get(o.employeeId)!.orders.push(o);
    });
    const cols = [...m.values()];
    cols.forEach((c) => c.orders.sort((a, b) => RANK(a.status) - RANK(b.status) || +new Date(b.openedAt) - +new Date(a.openedAt)));
    cols.sort((a, b) => (b.id === me?.id ? 1 : 0) - (a.id === me?.id ? 1 : 0) || a.name.localeCompare(b.name));
    return cols;
  }, [visible, me?.id]);

  const time = (iso: string) =>
    new Intl.DateTimeFormat(`${lng}-u-nu-latn`, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

  const openCard = (o: OrderBoardItem) => {
    if (o.status === 'open' || o.status === 'sent') navigate(`/pos?order=${o.id}`);
    else setDetailId(o.id);
  };

  const chips: { key: OrderStatus | 'all' | 'active'; label: string; n: number; cls: string; on: string }[] = [
    { key: 'active', label: t('orders.active'), n: (counts.open || 0) + (counts.sent || 0), cls: 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 border-gray-300 dark:border-gray-600', on: 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900 dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900 dark:border-gray-100' },
    ...ORDER.map((s) => ({ key: s as OrderStatus, label: t(`orders.status.${s}`), n: counts[s] || 0, cls: st(s).chip, on: st(s).chipOn })),
    { key: 'all', label: t('orders.all'), n: data.length, cls: 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 border-gray-300 dark:border-gray-600', on: 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900 dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900 dark:border-gray-100' },
  ];

  return (
    <div className="h-[calc(100dvh-112px)] md:h-[calc(100dvh-56px)] flex flex-col">
      <div className="px-4 pt-4 pb-3 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 me-2">{t('orders.title')}</h1>
        <DragScroll className="flex gap-2 overflow-x-auto flex-1 min-w-0 py-1">
          {chips.map((c) => (
            <button
              key={c.key}
              onClick={() => setFilter(c.key)}
              className={`flex-shrink-0 min-h-[44px] px-4 rounded-full border text-sm font-semibold transition-colors ${filter === c.key ? c.on : c.cls}`}
            >
              {c.label} <span className="opacity-80">· {c.n}</span>
            </button>
          ))}
        </DragScroll>
        <button type="button" onClick={() => setShowFilters((v) => !v)} aria-pressed={showFilters}
          className={`min-h-[44px] px-4 rounded-xl border text-sm font-semibold flex items-center gap-2 ${showFilters || nFilters ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900' : 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 border-gray-300 dark:border-gray-600'}`}>
          <SlidersHorizontal className="w-4 h-4" /> {t('search.filters')}{nFilters > 0 && ` · ${nFilters}`}
        </button>
        <button
          onClick={() => { clearOrder(); navigate('/pos'); }}
          className="min-h-[44px] px-5 rounded-xl bg-brand-500 text-white font-bold text-sm"
        >
          + {t('orders.newOrder')}
        </button>
      </div>

      {showFilters && (
        <div className="px-4 py-3 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex gap-2">
              <button type="button" className={chip(fl.from === ymd(new Date()) + 'T00:00' && !fl.to)} onClick={() => setFl((p) => ({ ...p, from: ymd(new Date()) + 'T00:00', to: '' }))}>{t('search.today')}</button>
              <button type="button" className={chip(fl.from === ymd(new Date(Date.now() - 864e5)) + 'T00:00' && fl.to === ymd(new Date(Date.now() - 864e5)) + 'T23:59')} onClick={() => { const y = ymd(new Date(Date.now() - 864e5)); setFl((p) => ({ ...p, from: y + 'T00:00', to: y + 'T23:59' })); setFilter('all'); }}>{t('orders.yesterday')}</button>
            </div>
            <div className="w-52"><span className={lab}>{t('search.from')}</span><TouchDateTime className={fld} label={t('search.from')} value={fl.from} onChange={(v) => setF('from', v)} /></div>
            <div className="w-52"><span className={lab}>{t('search.to')}</span><TouchDateTime className={fld} label={t('search.to')} value={fl.to} onChange={(v) => setF('to', v)} /></div>
            <div className="w-44"><span className={lab}>{t('search.docNo')}</span><NumInput integer label={t('search.docNo')} className={fld} dir="ltr" value={fl.docNo} onChange={(e) => setF('docNo', e.target.value)} /></div>
            {nFilters > 0 && <button type="button" onClick={() => setFl({ ...NO_FILTER })} className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-sm font-semibold text-gray-700 dark:text-gray-200">{t('search.clear')}</button>}
          </div>
          <div>
            <span className={lab}>{t('search.waiter')}</span>
            <DragScroll className="flex gap-2 overflow-x-auto py-1">
              {(opts.data?.employees || []).map((x) => <button key={x.id} type="button" aria-pressed={fl.employeeId === String(x.id)} className={chip(fl.employeeId === String(x.id))} onClick={() => setF('employeeId', fl.employeeId === String(x.id) ? '' : String(x.id))}>{x.name}</button>)}
            </DragScroll>
          </div>
          <div>
            <span className={lab}>{t('search.method')}</span>
            <DragScroll className="flex gap-2 overflow-x-auto py-1">
              {METHODS.map((m) => <button key={m} type="button" aria-pressed={fl.method === m} className={chip(fl.method === m)} onClick={() => setF('method', fl.method === m ? '' : m)}>{t(`payments.${m}`)}</button>)}
            </DragScroll>
          </div>
        </div>
      )}
      {nFilters > 0 && (
        <div className="px-4 py-1.5 text-sm text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900/40 border-b border-gray-200 dark:border-gray-700">
          {t('orders.found', { count: visible.length })} · <bdi dir="ltr" className="font-semibold tabular-nums">{fmtMoney(visible.filter((o) => o.status === 'paid').reduce((n, o) => n + o.total, 0), lng, t('common.currency'))}</bdi> <span className="text-gray-400">({t('orders.status.paid')})</span>
          {data.length >= 400 && <span className="text-amber-600"> · {t('orders.limit')}</span>}
        </div>
      )}

      <DragScroll className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden p-4 flex gap-4 items-stretch">
        {isLoading && <p className="text-gray-400">{t('common.loading')}</p>}
        {!isLoading && columns.length === 0 && (
          <p className="m-auto text-gray-400 text-lg">{t('orders.empty')}</p>
        )}
        {columns.map((col) => (
          <section key={col.id} className="w-72 flex-shrink-0 flex flex-col bg-gray-100 dark:bg-gray-700 rounded-2xl min-h-0">
            <header className="px-4 py-3 flex items-center justify-between">
              <h2 className="font-bold text-gray-900 dark:text-gray-100 truncate">
                {col.name}{col.id === me?.id && <span className="text-xs text-brand-600 dark:text-brand-400 font-medium"> · {t('orders.me')}</span>}
              </h2>
              <span className="text-xs text-gray-500 dark:text-gray-400">{col.orders.length}</span>
            </header>
            <div data-vscroll className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-2">
              {col.orders.map((o) => (
                <button
                  key={o.id}
                  onClick={() => openCard(o)}
                  className={`w-full text-start bg-white dark:bg-gray-800 rounded-xl border-s-8 ${st(o.status).bar} shadow-sm p-3 min-h-[76px] active:scale-[0.99]`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-gray-900 dark:text-gray-100">
                      {o.tableLabel ? `${t('eod.table')} ${o.tableLabel}` : `#${o.orderNumber.slice(-5)}`}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${st(o.status).badge}`}>
                        {t(`orders.status.${o.status}`, { defaultValue: o.status })}
                      </span>
                      {o.status === 'paid' && <PrintDocButton orderId={o.id} orderNo={o.orderNumber} />}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-sm text-gray-600 dark:text-gray-300">
                    <span>{o.itemCount} {t('orders.items')} · <bdi>{nFilters ? fmtDateTime(o.openedAt, lng) : time(o.openedAt)}</bdi></span>
                    <span dir="ltr" className="font-semibold text-gray-900 dark:text-gray-100 tabular-nums">
                      {fmtMoney(o.total, lng, t('common.currency'))}
                    </span>
                  </div>
                  {((o.docs?.length ?? 0) > 0 || (o.methods?.length ?? 0) > 0) && (
                    <div className="mt-1 text-xs text-gray-500 dark:text-gray-400 space-y-0.5">
                      {(o.docs?.length ?? 0) > 0 && <div dir="ltr" className="text-start">{o.docs!.map((d) => `${t(`docs.type.${d.type}`, { defaultValue: d.type })} #${d.number}`).join(' · ')}</div>}
                      {(o.methods?.length ?? 0) > 0 && <div>{o.methods!.map((m) => t(`payments.${m}`, { defaultValue: m })).join(', ')}{o.customer ? ` · ${o.customer}` : ''}</div>}
                    </div>
                  )}
                </button>
              ))}
            </div>
          </section>
        ))}
      </DragScroll>

      {detailId && <OrderDetail id={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}

export function OrderDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { data } = useQuery<any>({ queryKey: ['order', id], queryFn: () => ordersApi.get(id) });
  const [docsOpen, setDocsOpen] = useState(false);
  const lng = i18n.language, cur = t('common.currency');
  const row = 'flex justify-between gap-3 text-sm';
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-md p-6 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        {!data ? <p className="text-gray-400">{t('common.loading')}</p> : (
          <>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-bold">
                {data.tableLabel ? `${t('eod.table')} ${data.tableLabel}` : `#${String(data.orderNumber).slice(-5)}`}
              </h2>
              <span className="flex items-center gap-2">
                {data.status === 'paid' && <PrintDocButton orderId={id} />}
                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${st(data.status).badge}`}>
                  {t(`orders.status.${data.status}`, { defaultValue: data.status })}
                </span>
              </span>
            </div>
            <div className="mb-3 rounded-xl bg-gray-50 dark:bg-gray-900/40 p-3 space-y-1 text-gray-800 dark:text-gray-100">
              <div className={row}><span className="text-gray-500 dark:text-gray-400">{t('search.waiter')}</span><span className="font-semibold">{data.employeeName}</span></div>
              <div className={row}><span className="text-gray-500 dark:text-gray-400">{t('search.opened')}</span><bdi>{fmtDateTime(data.openedAt, lng)}</bdi></div>
              {data.closedAt && <div className={row}><span className="text-gray-500 dark:text-gray-400">{t('search.closed')}</span><bdi>{fmtDateTime(data.closedAt, lng)}</bdi></div>}
              {(data.documents || []).map((d: any) => <div key={d.id} className={row}><span className="text-gray-500 dark:text-gray-400">{t(`docs.type.${d.type}`, { defaultValue: d.type })}</span><span dir="ltr" className="font-semibold tabular-nums">#{d.number}{d.customerName ? ` · ${d.customerName}` : ''}</span></div>)}
              {(data.payments || []).map((p: any, i: number) => <div key={i} className={row}><span className="text-gray-500 dark:text-gray-400">{i === 0 ? t('orders.payments') : ''}</span><span>{t(`payments.${p.method}`, { defaultValue: p.method })} <bdi dir="ltr" className="tabular-nums font-semibold">{fmtMoney(p.amount, lng, cur)}</bdi></span></div>)}
            </div>
            <DragScroll className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700 border border-gray-100 dark:border-gray-700 rounded-xl">
              {data.items.map((it: any) => (
                <div key={it.id} className="px-3 py-2 flex justify-between gap-3 text-sm">
                  <span>
                    {it.quantity} × {localName(it, i18n.language)}
                    {groupedChoices(t, it.choices || [], (c: any) => localName(c, i18n.language)).map((ln, k) => <span key={k} className="block text-xs text-gray-500 dark:text-gray-400">+ {ln}</span>)}
                    {it.notes && <span className="block text-xs text-gray-500 dark:text-gray-400">“{it.notes}”</span>}
                  </span>
                  <span dir="ltr" className="tabular-nums">{fmtMoney(it.totalPrice, i18n.language, t('common.currency'))}</span>
                </div>
              ))}
            </DragScroll>
            <div className="flex justify-between font-bold text-lg mt-3">
              <span>{t('pos.total')}</span>
              <span dir="ltr">{fmtMoney(data.total, i18n.language, t('common.currency'))}</span>
            </div>
          </>
        )}
        {data?.status === 'paid' && (data.documents || []).length > 0 && (
          <button onClick={() => setDocsOpen(true)} className="pos-btn w-full bg-brand-500 text-white mt-4">🖨 {t('orders.documents')}</button>
        )}
        <button onClick={onClose} className="pos-btn w-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 mt-3">{t('common.close')}</button>
        {docsOpen && data && <DocumentsModal orderId={id} orderNo={String(data.orderNumber)} auto={[]} reopen onClose={() => setDocsOpen(false)} />}
      </div>
    </div>
  );
}
