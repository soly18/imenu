import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import type { FloorPlanWithOrders, FloorTable } from '@imenu25/shared';
import { ordersApi, tablesApi, deviceTerminal } from '@/api';
import { useTableStore } from '@/store/posStore';
import { useAuthStore } from '@/store/authStore';
import { DragScroll } from '@/hooks/useDragScroll';
import { fmtMoney } from '@/utils/format';
import { rotBox, zoneStyle } from '@/utils/floor';
import DecorView from '@/components/DecorView';
import NewOrderDialog from '@/components/NewOrderDialog';
import { clock } from '@/components/SnookerBar';
import TablePropsDialog from '@/components/TablePropsDialog';
import { useLongPress } from '@/utils/longPress';

// Same colours as the orders board: free = white, open = blue, sent to kitchen = amber.
const LOOK: Record<string, string> = {
  free: 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200',
  open: 'bg-blue-50 dark:bg-blue-900/30 border-blue-500 text-blue-900 dark:text-blue-100',
  snooker: 'bg-emerald-700 border-amber-900 text-white',
  sent: 'bg-amber-50 dark:bg-amber-900/30 border-amber-500 text-amber-900 dark:text-amber-100',
};

export default function TablesPage() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const navigate = useNavigate();
  const me = useAuthStore((s) => s.employee);
  const { clearOrder, setOrderId, setTable } = useTableStore();
  const [params, setParams] = useSearchParams();
  const [planId, setPlanId] = useState<number | null>(() => { const q = Number(params.get('plan')); if (q) return q; try { return Number(localStorage.getItem('imenu.zone')) || null; } catch { return null; } });
  const choosePlan = (id: number) => { setPlanId(id); try { localStorage.setItem('imenu.zone', String(id)); } catch { /* ignore */ } };
  const [newFor, setNewFor] = useState<FloorTable | null>(null);
  const [propsFor, setPropsFor] = useState<number | null>(null);        // long press on a table
  const [busy, setBusy] = useState(false);

  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  const { data: plans = [], isLoading, dataUpdatedAt } = useQuery<FloorPlanWithOrders[]>({
    queryKey: ['tables'], queryFn: tablesApi.list, refetchInterval: 8_000,
  });
  useEffect(() => { if (params.get('plan')) { choosePlan(Number(params.get('plan'))); setParams({}, { replace: true }); } }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (plans.length && (planId === null || !plans.some((p) => p.id === planId))) setPlanId(plans[0].id); }, [plans, planId]);
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  const decor = (plan?.tables ?? []).filter((x) => x.kind === 'decor');
  const seats = (plan?.tables ?? []).filter((x) => x.kind !== 'decor');           // the tables you can open

  const time = (iso: string) =>
    new Intl.DateTimeFormat(`${lng}-u-nu-latn`, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

  // Bill mode: the floating 🧾 button is on, a tap on an occupied table prints its bill for the guests; a tap on a free table (or the button again) switches it off
  const [billMode, setBillMode] = useState(false);
  const printBill = async (tb: FloorTable) => {
    const o: any = (tb as any).order; if (!o) { setBillMode(false); return; }
    setBusy(true);
    try { const r = await ordersApi.bill(o.id, deviceTerminal.get(), lng.slice(0, 2)); toast.success(t('tables.billPrinted', { table: tb.label, printer: r.printer || '' })); }
    catch (e: any) { toast.error(e?.response?.data?.code === 'NO_PRINTER' ? t('tables.billNoPrinter') : t('tables.billFailed')); }
    finally { setBusy(false); }
  };
  const pick = async (tb: FloorTable) => {
    if (busy) return;
    if (billMode) { await printBill(tb); return; }
    if (!tb.order) { setNewFor(tb); return; }        // a free table: who is the waiter, how many guests
    setBusy(true);
    try {
      clearOrder();
      // For a free table this creates the order; for an occupied one the server returns the existing order.
      const { id } = tb.order ? { id: tb.order.id } : await ordersApi.create({ tableId: tb.id, guestCount: 1 });
      setOrderId(id); setTable(tb.id, tb.label);
      navigate(`/tables/order?order=${id}`);
    } catch { toast.error(t('common.error')); }
    finally { setBusy(false); }
  };

  const press = useLongPress<FloorTable>((tb) => setPropsFor(tb.id), (tb) => pick(tb));
  const openNew = async (waiterId: number, guests: number, pricelistId: number | null) => {
    const tb = newFor; if (!tb || busy) return;
    setBusy(true);
    try {
      clearOrder();
      const { id } = await ordersApi.create({ tableId: tb.id, guestCount: guests, waiterId, pricelistId });
      setOrderId(id); setTable(tb.id, tb.label); setNewFor(null);
      navigate(`/tables/order?order=${id}`);
    } catch { toast.error(t('common.error')); }
    finally { setBusy(false); }
  };

  // handhelds (3" wide): the room map would need sideways scrolling, so the tables are shown as a plain grid instead
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => { const m = window.matchMedia('(max-width: 639px)'); const f = () => setNarrow(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const cell = (tb: FloorTable & { order?: any }) => { const o = (tb as any).order; const small = tb.height < 90 && !narrow;
    if (tb.kind === 'snooker') { const ss = tb.session; return (<>
      <span className="text-xl font-extrabold leading-none">🎱 {tb.label}</span>
      {ss ? (<>
        <span className="text-lg font-extrabold tabular-nums mt-1">{ss.paused ? '⏸ ' : ''}{clock(ss.seconds + (ss.paused ? 0 : (Date.now() - dataUpdatedAt) / 1000))}</span>
        <span className="text-xs font-bold tabular-nums">{fmtMoney(ss.amount, lng, t('common.currency'))}</span>
      </>) : <span className="text-[11px] opacity-80 mt-1">{fmtMoney(tb.hourlyRate || 0, lng, t('common.currency'))}/{t('floor.hour')}{o ? ` · ${fmtMoney(o.total, lng, t('common.currency'))}` : ''}</span>}
      {tb.lightWhere && <span className="text-[11px]">{tb.lightOn ? '💡' : ''}</span>}
    </>); }
    return (<>
                  <span className="text-xl font-extrabold leading-none">{tb.label}</span>
                  {o && small ? <span className="text-xs font-bold tabular-nums">{fmtMoney(o.total, lng, t('common.currency'))}</span> : o ? (
                    <>
                      <span className="text-[11px] leading-tight truncate max-w-full mt-1">{o.employeeName}</span>
                      <span className="text-xs font-bold tabular-nums">{fmtMoney(o.total, lng, t('common.currency'))}</span>
                      <span className="text-[10px] opacity-70">{time(o.openedAt)}{o.orderCount > 1 ? ` · ×${o.orderCount}` : ''}</span>
                    </>
                  ) : small ? null : (
                    <span className="text-[11px] text-gray-400 mt-1" title={t('hints.seats')}>👤 {tb.capacity}</span>
                  )}
</>); };
  // canvas size = furthest table edge + margin
  // …drawn exactly as designed in Back Office (same sizes, same places) and scaled to fit the width of this screen
  const boxes = (plan?.tables ?? []).map((x) => rotBox(x.x, x.y, x.width, x.height, x.rotation));
  const w = Math.max(...boxes.map((b) => b.r), 100) + 20;
  const h = Math.max(...boxes.map((b) => b.b), 100) + 20;
  const wrap = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setBoxW(el.clientWidth)); ro.observe(el); setBoxW(el.clientWidth); return () => ro.disconnect(); }, [narrow, plan?.id]);
  const scale = boxW ? Math.min(1.3, Math.max(0.35, boxW / w)) : 1;

  return (
    <div className="h-[calc(100dvh-112px)] md:h-[calc(100dvh-56px)] flex flex-col">
      <div className="px-4 py-3 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 me-2">{t('tables.title')}</h1>
        <DragScroll className="flex gap-2 overflow-x-auto flex-1 min-w-0 py-1">
          {plans.map((p) => (
            <button key={p.id} onClick={() => choosePlan(p.id)}
              className={`flex-shrink-0 min-h-[44px] px-4 rounded-full border text-sm font-semibold ${
                plan?.id === p.id ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900 dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900 dark:border-gray-100' : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600'}`}>
              {p.name}
            </button>
          ))}
        </DragScroll>
        <div className="flex items-center gap-3 text-xs text-gray-600 dark:text-gray-300">
          {(['free', 'open', 'sent'] as const).map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span className={`w-3 h-3 rounded border-2 ${LOOK[k]}`} />{t(`tables.${k}`)}
            </span>
          ))}
        </div>
      </div>

      {billMode && <div className="px-4 py-2 bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-100 text-sm font-bold text-center">🧾 {t('tables.billOn')}</div>}
      <DragScroll dir="ltr" className={`flex-1 min-h-0 overflow-auto ${plan?.bgColor ? '' : 'bg-gray-50 dark:bg-gray-900'}`} style={narrow ? undefined : zoneStyle(plan?.bgColor, plan?.pattern)}>
        {isLoading && <p className="p-6 text-gray-400">{t('common.loading')}</p>}
        {!isLoading && !plan && <p className="p-6 text-gray-400">{t('tables.empty')}</p>}
        {plan && narrow && (
          <div className="grid grid-cols-3 gap-2 p-3" dir={undefined}>
            {[...seats].sort((x, y) => String(x.label).localeCompare(String(y.label), undefined, { numeric: true })).map((tb) => {
              const o = tb.order, mine = o && o.employeeId === me?.id;
              return (
                <button key={tb.id} {...press(tb)} disabled={busy}
                  className={`min-h-[104px] border-2 shadow-sm flex flex-col items-center justify-center p-1 text-center active:scale-95 transition-transform rounded-2xl ${tb.kind === 'snooker' ? LOOK.snooker : LOOK[o ? o.status : 'free']} ${tb.session ? 'ring-2 ring-amber-400 ' : ''}${mine ? 'ring-2 ring-brand-400 ring-offset-1' : ''}`}>
                  {cell(tb)}
                </button>
              );
            })}
          </div>
        )}
        {plan && !narrow && (
          // The plan is drawn left-to-right in every language: it mirrors the real room, not the text.
          <div ref={wrap} className="w-full"><div style={{ width: w * scale, height: h * scale }}><div className="relative" style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
            {decor.map((d) => (
              <div key={d.id} className="absolute pointer-events-none" style={{ left: d.x, top: d.y, width: d.width, height: d.height, transform: d.rotation ? `rotate(${d.rotation}deg)` : undefined }}>
                <DecorView deco={d.deco} color={d.color} label={d.label} w={d.width} h={d.height} />
              </div>
            ))}
            {seats.map((tb) => {
              const o = tb.order;
              const mine = o && o.employeeId === me?.id;
              return (
                <button
                  key={tb.id}
                  {...press(tb)}
                  disabled={busy}
                  style={{ left: tb.x, top: tb.y, width: tb.width, height: tb.height, transform: tb.rotation ? `rotate(${tb.rotation}deg)` : undefined }}
                  className={`absolute border-2 shadow-sm flex flex-col items-center justify-center p-1 text-center active:scale-95 transition-transform
                    ${tb.shape === 'circle' ? 'rounded-full' : 'rounded-2xl'}
                    ${tb.kind === 'snooker' ? LOOK.snooker : LOOK[o ? o.status : 'free']} ${tb.session ? 'ring-4 ring-amber-400 ' : ''}${mine ? 'ring-4 ring-brand-400 ring-offset-1' : ''}`}
                >
                  <span className="flex flex-col items-center justify-center" style={{ transform: tb.rotation ? `rotate(${-tb.rotation}deg)` : undefined }}>{cell(tb)}</span>
                </button>
              );
            })}
          </div></div></div>
        )}
      </DragScroll>
      {propsFor !== null && (() => { const tb = plan?.tables.find((x) => x.id === propsFor); return tb ? <TablePropsDialog table={tb} onClose={() => setPropsFor(null)} /> : null; })()}
      {newFor && <NewOrderDialog label={newFor.label} capacity={newFor.capacity} snooker={newFor.kind === 'snooker'} defaultListId={newFor.pricelistId} busy={busy} onCancel={() => setNewFor(null)} onConfirm={openNew} />}
      <button type="button" onClick={() => setBillMode((v) => !v)} aria-pressed={billMode} title={t('tables.billBtn')}
        className={`fixed z-30 bottom-24 md:bottom-6 end-4 min-h-[56px] px-5 rounded-full shadow-xl font-bold flex items-center gap-2 border-2 active:scale-95 ${billMode ? 'bg-amber-500 border-amber-700 text-white ring-4 ring-amber-300' : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>
        🧾 {t('tables.billBtn')}
      </button>
    </div>
  );
}
