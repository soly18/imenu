import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Search as SearchIcon, SlidersHorizontal, X } from 'lucide-react';
import { ordersApi, type OrderSearchRow } from '@/api';
import { OrderDetail } from '@/pages/OrdersPage';
import { fmtDateTime, fmtMoney } from '@/utils/format';
import NumInput from '@/components/common/NumInput';
import TouchDateTime from '@/components/common/TouchDateTime';
import PrintDocButton from '@/components/common/PrintDocButton';

const DEFAULT = { noZ: '1' };                                   // the list first shows the orders since the last Z
const STATUSES = ['open', 'sent', 'paid', 'cancelled', 'void'] as const;
const METHODS = ['cash', 'credit_card', 'cheque', 'voucher', 'tab_client', 'member_points', 'gift_card'] as const;
const DOCS = ['receipt', 'invoice_receipt', 'invoice', 'delivery_note'] as const;
const TYPES = ['dine_in', 'takeaway', 'delivery', 'bar'] as const;
const EMPTY: Record<string, string> = {
  q: '', from: '', to: '', dateField: 'opened', minTotal: '', maxTotal: '', status: '', employeeId: '', tableId: '', type: '', method: '', orderNo: '',
  docNo: '', docType: '', customer: '', item: '', notes: '', zFrom: '', zTo: '', noZ: '',
};
const STATUS_BADGE: Record<string, string> = {
  open: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200', sent: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  paid: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200', cancelled: 'bg-gray-200 text-gray-700 dark:bg-gray-600 dark:text-gray-200', void: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
};

export default function SearchPage() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const [f, setF] = useState<Record<string, string>>({ ...EMPTY, ...DEFAULT });          // what is typed
  const [applied, setApplied] = useState<Record<string, string>>({ ...EMPTY, ...DEFAULT });  // what was searched
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'date', dir: 'desc' });
  const [more, setMore] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);

  const opts = useQuery({ queryKey: ['order-search-options'], queryFn: ordersApi.searchOptions, staleTime: 60_000 });
  const params = useMemo(() => {
    const p: Record<string, string | number> = { page, sort: sort.key, dir: sort.dir };
    for (const [k, v] of Object.entries(applied)) if (v !== '') p[k] = v;
    return p;
  }, [applied, page, sort]);
  const res = useQuery({ queryKey: ['order-search', params], queryFn: () => ordersApi.search(params), placeholderData: (prev) => prev });

  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const go = () => { setApplied(f); setPage(0); };
  const clear = () => { const d = { ...EMPTY, ...DEFAULT }; setF(d); setApplied(d); setPage(0); };
  const preset = (v: Record<string, string>) => { const d = { ...EMPTY, ...v }; setF(d); setApplied(d); setPage(0); };
  const startOfToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T00:00`; };
  const mode = applied.noZ === '1' && !applied.from && !applied.to && !applied.zFrom ? 'sinceZ' : applied.from === startOfToday() && !applied.noZ && !applied.to ? 'today' : Object.entries(applied).every(([k, v]) => v === '' || k === 'dateField') ? 'all' : 'custom';
  const lastZ = (opts.data?.zReports || [])[0];
  const toggleStatus = (s: string) => { const cur = f.status ? f.status.split(',') : []; set('status', (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]).join(',')); };
  const sortBy = (key: string) => { setSort((p) => ({ key, dir: p.key === key && p.dir === 'desc' ? 'asc' : 'desc' })); setPage(0); };
  const active = Object.entries(applied).filter(([k, v]) => v !== '' && k !== 'dateField' && !(k === 'noZ' && mode === 'sinceZ')).length;

  const inp = 'w-full min-h-[52px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100';
  const lab = 'block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1';
  const th = 'px-3 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400 text-start whitespace-nowrap';
  const money = (n: number) => fmtMoney(n, lng, t('common.currency'));
  const zOptions = opts.data?.zReports || [];
  const pages = res.data ? Math.max(1, Math.ceil(res.data.total / res.data.limit)) : 1;
  const Sort = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <button onClick={() => sortBy(k)} className="font-semibold">{children}{sort.key === k ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</button>
  );

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-4">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{t('search.title')}</h1>

      <form onSubmit={(e) => { e.preventDefault(); go(); }} className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          {([['sinceZ', () => preset(DEFAULT), lastZ ? t('search.sinceZ', { n: lastZ.number }) : t('search.sinceZnone')],
             ['today', () => preset({ from: startOfToday() }), t('search.today')],
             ['all', () => preset({}), t('search.all')]] as const).map(([k, fn, label]) => (
            <button key={k} type="button" onClick={fn} aria-pressed={mode === k}
              className={`min-h-[52px] px-5 rounded-full border text-base font-semibold touch-manipulation ${mode === k ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900' : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{label}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <SearchIcon className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3 text-gray-400" />
            <input className={`${inp} ps-9`} value={f.q} onChange={(e) => set('q', e.target.value)} placeholder={t('search.anything')} />
          </div>
          <button type="submit" className="min-h-[52px] px-6 rounded-xl bg-brand-500 text-white font-bold">{t('search.go')}</button>
          <button type="button" onClick={() => setMore((v) => !v)} className="min-h-[52px] px-4 rounded-xl bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-semibold flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4" /> {t('search.filters')}{active > 0 && <span className="text-brand-600 dark:text-brand-400"> · {active}</span>}
          </button>
          {active > 0 && <button type="button" onClick={clear} className="min-h-[52px] px-4 rounded-xl text-red-600 font-semibold flex items-center gap-1"><X className="w-4 h-4" /> {t('search.clear')}</button>}
        </div>

        {more && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-gray-100 dark:border-gray-700">
            <div><span className={lab}>{t('search.from')}</span><TouchDateTime className={`${inp} !min-h-[52px]`} label={t('search.from')} value={f.from} onChange={(v) => set('from', v)} /></div>
            <div><span className={lab}>{t('search.to')}</span><TouchDateTime className={`${inp} !min-h-[52px]`} label={t('search.to')} value={f.to} onChange={(v) => set('to', v)} /></div>
            <div><span className={lab}>{t('search.dateOf')}</span>
              <select className={inp} value={f.dateField} onChange={(e) => set('dateField', e.target.value)}>
                <option value="opened">{t('search.opened')}</option><option value="closed">{t('search.closed')}</option>
              </select></div>
            <div><span className={lab}>{t('search.waiter')}</span>
              <select className={inp} value={f.employeeId} onChange={(e) => set('employeeId', e.target.value)}>
                <option value="">{t('search.any')}</option>{(opts.data?.employees || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select></div>

            <div><span className={lab}>{t('search.minTotal')}</span><NumInput label={t('search.minTotal')} className={inp} dir="ltr" inputMode="decimal" value={f.minTotal} onChange={(e) => set('minTotal', e.target.value)} /></div>
            <div><span className={lab}>{t('search.maxTotal')}</span><NumInput label={t('search.maxTotal')} className={inp} dir="ltr" inputMode="decimal" value={f.maxTotal} onChange={(e) => set('maxTotal', e.target.value)} /></div>
            <div><span className={lab}>{t('search.orderNo')}</span><NumInput label={t('search.orderNo')} className={inp} dir="ltr" integer value={f.orderNo} onChange={(e) => set('orderNo', e.target.value)} /></div>
            <div><span className={lab}>{t('search.table')}</span>
              <select className={inp} value={f.tableId} onChange={(e) => set('tableId', e.target.value)}>
                <option value="">{t('search.any')}</option>{(opts.data?.tables || []).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select></div>

            <div><span className={lab}>{t('search.docNo')}</span><NumInput label={t('search.docNo')} className={inp} dir="ltr" integer value={f.docNo} onChange={(e) => set('docNo', e.target.value)} /></div>
            <div><span className={lab}>{t('search.docType')}</span>
              <select className={inp} value={f.docType} onChange={(e) => set('docType', e.target.value)}>
                <option value="">{t('search.any')}</option>{DOCS.map((d) => <option key={d} value={d}>{t(`docs.type.${d}`)}</option>)}
              </select></div>
            <div><span className={lab}>{t('search.customer')}</span><input className={inp} value={f.customer} onChange={(e) => set('customer', e.target.value)} /></div>
            <div><span className={lab}>{t('search.item')}</span><input className={inp} value={f.item} onChange={(e) => set('item', e.target.value)} /></div>

            <div><span className={lab}>{t('search.method')}</span>
              <select className={inp} value={f.method} onChange={(e) => set('method', e.target.value)}>
                <option value="">{t('search.any')}</option>{METHODS.map((m) => <option key={m} value={m}>{t(`payments.${m}`)}</option>)}
              </select></div>
            <div><span className={lab}>{t('search.type')}</span>
              <select className={inp} value={f.type} onChange={(e) => set('type', e.target.value)}>
                <option value="">{t('search.any')}</option>{TYPES.map((x) => <option key={x} value={x}>{t(`search.types.${x}`)}</option>)}
              </select></div>
            <div><span className={lab}>{t('search.notes')}</span><input className={inp} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></div>
            <div className="flex items-end"><label className="flex items-center gap-2 min-h-[52px] text-sm text-gray-700 dark:text-gray-200">
              <input type="checkbox" className="w-5 h-5" checked={f.noZ === '1'} onChange={(e) => set('noZ', e.target.checked ? '1' : '')} /> {t('search.noZ')}</label></div>

            <div><span className={lab}>{t('search.zFrom')}</span>
              <select className={inp} value={f.zFrom} disabled={f.noZ === '1'} onChange={(e) => { set('zFrom', e.target.value); if (!f.zTo) set('zTo', e.target.value); }}>
                <option value="">{t('search.any')}</option>{zOptions.map((z) => <option key={z.id} value={z.number}>Z {z.number} · {fmtDateTime(z.periodEnd, lng)}</option>)}
              </select></div>
            <div><span className={lab}>{t('search.zTo')}</span>
              <select className={inp} value={f.zTo} disabled={f.noZ === '1'} onChange={(e) => set('zTo', e.target.value)}>
                <option value="">{t('search.any')}</option>{zOptions.map((z) => <option key={z.id} value={z.number}>Z {z.number} · {fmtDateTime(z.periodEnd, lng)}</option>)}
              </select></div>
            <div className="sm:col-span-2"><span className={lab}>{t('search.status')}</span>
              <div className="flex flex-wrap gap-2">
                {STATUSES.map((s) => (
                  <button key={s} type="button" onClick={() => toggleStatus(s)}
                    className={`min-h-[52px] px-4 rounded-full border text-sm font-semibold ${f.status.split(',').includes(s) ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900' : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>
                    {t(`orders.status.${s}`)}
                  </button>
                ))}
              </div></div>
          </div>
        )}
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600 dark:text-gray-300">
        <span>{res.data ? t('search.found', { n: res.data.total }) : t('common.loading')}</span>
        {res.data && res.data.total > 0 && <span className="font-bold text-gray-900 dark:text-gray-100">{t('search.sum')}: <bdi dir="ltr">{money(res.data.sum)}</bdi></span>}
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 dark:bg-gray-900/40">
            <tr>
              <th className={th}><Sort k="number">#</Sort></th><th className={th}><Sort k="date">{t('search.when')}</Sort></th><th className={th}>{t('search.table')}</th>
              <th className={`${th} hidden md:table-cell`}><Sort k="waiter">{t('search.waiter')}</Sort></th><th className={`${th} hidden sm:table-cell`}>{t('search.status')}</th><th className={`${th} hidden md:table-cell`}>{t('search.docs')}</th>
              <th className={`${th} hidden md:table-cell`}>{t('search.method')}</th><th className={`${th} hidden md:table-cell`}><Sort k="z">Z</Sort></th><th className={`${th} text-end`}><Sort k="total">{t('search.amount')}</Sort></th><th className={th}><span className="sr-only">{t('docs.printInvoice')}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {(res.data?.rows || []).map((o: OrderSearchRow) => (
              <tr key={o.id} onClick={() => setDetailId(o.id)} className="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/40 text-gray-900 dark:text-gray-100">
                <td className="px-3 py-3 font-semibold tabular-nums" dir="ltr">{o.orderNumber}</td>
                <td className="px-2 sm:px-3 py-3 text-xs sm:text-sm"><bdi>{fmtDateTime(o.openedAt, lng)}</bdi></td>
                <td className="px-3 py-3">{o.tableLabel || t(`search.types.${o.orderType}`)}</td>
                <td className="hidden md:table-cell px-3 py-3 whitespace-nowrap">{o.employeeName}</td>
                <td className="hidden sm:table-cell px-3 py-3"><span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS_BADGE[o.status] || ''}`}>{t(`orders.status.${o.status}`, { defaultValue: o.status })}</span></td>
                <td className="hidden md:table-cell px-3 py-3 text-xs">{o.docs.map((d, i) => <div key={i} dir="ltr" className="whitespace-nowrap">{t(`docs.type.${d.type}`, { defaultValue: d.type })} {d.number}</div>)}{o.customer && <div className="text-gray-500">{o.customer}</div>}</td>
                <td className="hidden md:table-cell px-3 py-3 text-xs">{o.methods.map((m) => t(`payments.${m}`, { defaultValue: m })).join(', ')}</td>
                <td className="hidden md:table-cell px-3 py-3 tabular-nums" dir="ltr">{o.zNumber ?? '—'}</td>
                <td className="px-3 py-3 text-end font-bold tabular-nums" dir="ltr">{money(o.total)}</td>
                <td className="px-2 py-2 text-end">{o.status === 'paid' && <PrintDocButton orderId={o.id} orderNo={o.orderNumber} />}</td>
              </tr>
            ))}
            {res.data && res.data.rows.length === 0 && <tr><td colSpan={10} className="px-3 py-10 text-center text-gray-400">{t('search.none')}</td></tr>}
          </tbody>
        </table>
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button disabled={page === 0} onClick={() => setPage(page - 1)} className="min-h-[52px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 disabled:opacity-40 font-semibold">{t('search.prev')}</button>
          <span className="text-sm text-gray-600 dark:text-gray-300">{page + 1} / {pages}</span>
          <button disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} className="min-h-[52px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 disabled:opacity-40 font-semibold">{t('search.next')}</button>
        </div>
      )}

      {detailId && <OrderDetail id={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}
