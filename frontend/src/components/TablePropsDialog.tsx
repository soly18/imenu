import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Minus, Plus } from 'lucide-react';
import type { FloorTable } from '@imenu25/shared';
import { ordersApi, snookerApi, tablesApi } from '@/api';
import { useAuthStore } from '@/store/authStore';
import NumInput from '@/components/common/NumInput';

const input = 'w-full min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100';
const chip = (on: boolean) => `min-h-[44px] px-4 rounded-xl border-2 font-bold ${on ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;

/** Long-press on a table of the order map: the waiter and guests of its open order (anyone), and the table itself — name, seats, snooker price list / price / light (managers). */
export default function TablePropsDialog({ table, onClose }: { table: FloorTable; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.employee);
  const manager = me?.role === 'admin' || me?.role === 'manager';
  const o = table.order, snooker = table.kind === 'snooker';
  const { data: waiters = [] } = useQuery({ queryKey: ['waiters'], queryFn: tablesApi.waiters, staleTime: 60_000 });
  const { data: lists = [] } = useQuery({ queryKey: ['snooker-pricelists'], queryFn: snookerApi.pricelists, enabled: snooker });
  const [waiter, setWaiter] = useState<number | null>(o?.employeeId ?? null), [guests, setGuests] = useState(o?.guestCount ?? 1);
  const [label, setLabel] = useState(table.label), [seats, setSeats] = useState(String(table.capacity)), [rate, setRate] = useState(String(table.hourlyRate || '')), [where, setWhere] = useState(table.lightWhere || '');
  const [pl, setPl] = useState<number | null>(table.pricelistId ?? null), [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return; setBusy(true);
    try {
      if (o && (waiter !== o.employeeId || guests !== o.guestCount)) await ordersApi.setInfo(o.id, { waiterId: waiter ?? undefined, guestCount: guests });
      if (manager) {
        await tablesApi.update(table.id, { label: label.trim() || table.label, kind: table.kind, shape: table.shape, x: table.x, y: table.y, width: table.width, height: table.height, capacity: Number(seats) || 0,
          hourlyRate: Number(rate) || 0, pricelistId: pl, lightWhere: where.trim() || null, stepMin: table.stepMin || 1, minMin: table.minMin || 0, rotation: table.rotation || 0, deco: table.deco ?? null, color: table.color ?? null });
      }
      await qc.invalidateQueries({ queryKey: ['tables'] });
      toast.success(t('floor.pl_saved')); onClose();
    } catch (e: any) { toast.error(e?.response?.data?.code === 'BAD_INPUT' ? t('floor.badInput') : t('common.error')); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-4" onClick={onClose}>
      <div role="dialog" aria-label={t('tables.props')} className="w-full max-w-md max-h-[94dvh] overflow-y-auto bg-white dark:bg-gray-800 rounded-3xl shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="bg-gray-900 text-white p-4 text-center"><div className="text-sm opacity-80">{t('tables.props')}</div><div className="text-3xl font-extrabold">{snooker ? '🎱 ' : ''}{table.label}</div></div>
        <div className="p-4 space-y-4">
          {o && (<>
            <div>
              <div className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2">{t('tables.waiter')}</div>
              <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto">{waiters.map((w) => <button key={w.id} type="button" onClick={() => setWaiter(w.id)} className={chip(waiter === w.id)}>{w.firstName} {w.lastName}</button>)}</div>
            </div>
            <div>
              <div className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2">{t('tables.guests')}</div>
              <div className="flex items-center justify-center gap-4">
                <button type="button" aria-label="−" onClick={() => setGuests((g) => Math.max(1, g - 1))} className="w-14 h-14 rounded-2xl border-2 border-gray-300 dark:border-gray-600 grid place-items-center text-gray-800 dark:text-gray-100"><Minus className="w-6 h-6" /></button>
                <div className="text-4xl font-extrabold tabular-nums w-16 text-center text-gray-900 dark:text-gray-100">{guests}</div>
                <button type="button" aria-label="+" onClick={() => setGuests((g) => Math.min(99, g + 1))} className="w-14 h-14 rounded-2xl border-2 border-gray-300 dark:border-gray-600 grid place-items-center text-gray-800 dark:text-gray-100"><Plus className="w-6 h-6" /></button>
              </div>
            </div>
          </>)}
          {manager ? (
            <div className="space-y-3 rounded-2xl bg-gray-50 dark:bg-gray-900/40 p-3">
              <div className="grid grid-cols-2 gap-3">
                <div><label className="text-xs font-semibold text-gray-500">{t('floor.tableName')}</label><input className={input} value={label} onChange={(e) => setLabel(e.target.value)} /></div>
                <div><label className="text-xs font-semibold text-gray-500">{t('floor.seats')}</label><NumInput integer className={input} min={0} max={99} value={seats} onChange={(e) => setSeats(e.target.value)} /></div>
              </div>
              {snooker && (<>
                <div>
                  <div className="text-xs font-semibold text-gray-500 mb-1">{t('floor.priceList')}</div>
                  <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setPl(null)} className={chip(pl === null)}>{t('floor.flatRate')}</button>{lists.map((l) => <button key={l.id} type="button" onClick={() => setPl(l.id)} className={chip(pl === l.id)}>{l.name}</button>)}</div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="text-xs font-semibold text-gray-500">{pl ? t('floor.rateOutside') : t('floor.rate')}</label><NumInput className={input} min={0} value={rate} onChange={(e) => setRate(e.target.value)} /></div>
                  <div><label className="text-xs font-semibold text-gray-500">{t('floor.lightWhere')}</label><NumInput integer className={input} dir="ltr" value={where} onChange={(e) => setWhere(e.target.value)} /></div>
                </div>
              </>)}
            </div>
          ) : <p className="text-xs text-gray-500 dark:text-gray-400">{t('tables.propsManager')}</p>}
          <button disabled={busy} onClick={save} className="w-full min-h-[56px] rounded-2xl bg-brand-500 text-white text-lg font-bold disabled:opacity-50">{t('floor.pl_save')}</button>
          <button onClick={onClose} className="w-full min-h-[44px] text-gray-500 dark:text-gray-400 font-semibold">{t('common.cancel')}</button>
        </div>
      </div>
    </div>
  );
}
