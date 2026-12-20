import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Lightbulb, LightbulbOff, Play, Square, ReceiptText } from 'lucide-react';
import type { FloorTable } from '@imenu25/shared';
import { ordersApi, snookerApi } from '@/api';
import { useTableStore } from '@/store/posStore';
import { fmtMoney } from '@/utils/format';

export const clock = (sec: number) => { const s = Math.max(0, Math.floor(sec)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/** A snooker table: start / stop the clock (the light follows), the light by hand, and the bill. */
export default function SnookerDialog({ table, fetchedAt, onClose }: { table: FloorTable; fetchedAt: number; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { clearOrder, setOrderId, setTable } = useTableStore();
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  const s = table.session, rate = table.hourlyRate || 0;
  const secs = s ? s.seconds + (Date.now() - fetchedAt) / 1000 : 0;
  // the price so far, worked out the same way the server will bill it
  const step = Math.max(1, table.stepMin || 1);
  const mins = s ? Math.ceil(Math.max(Math.ceil(secs / 60), table.minMin || 0, 1) / step) * step : 0;
  const money = (n: number) => fmtMoney(n, i18n.language, t('common.currency'));
  const lightMsg = (l?: { ok: boolean; error?: string; skipped?: boolean }) => { if (l && !l.ok) toast.error(`${t('floor.lightFailed')}${l.error ? `: ${l.error}` : ''}`, { duration: 6000 }); };
  const refresh = () => qc.invalidateQueries({ queryKey: ['tables'] });
  const run = async (f: () => Promise<void>) => { if (busy) return; setBusy(true); try { await f(); } catch (e: any) { toast.error(e?.response?.data?.code === 'NO_RATE' ? t('floor.noRate') : t('common.error')); } finally { setBusy(false); } };

  const openOrder = (id: number) => { clearOrder(); setOrderId(id); setTable(table.id, table.label); navigate(`/tables/order?order=${id}`); };
  const start = () => run(async () => {
    const { id } = table.order ? { id: table.order.id } : await ordersApi.create({ tableId: table.id, guestCount: 1 });
    const r = await snookerApi.start(table.id, id); lightMsg(r.light); await refresh(); onClose();
  });
  const stop = () => run(async () => {
    const r = await snookerApi.stop(table.id); lightMsg(r.light); await refresh();
    toast.success(`${Math.floor(r.minutes / 60)}:${String(r.minutes % 60).padStart(2, '0')} h · ${money(r.amount)}`);
    openOrder(r.orderId);
  });
  const light = (on: boolean) => run(async () => { const r = await snookerApi.setLight(table.id, on); if (r.skipped) toast.error(t('floor.lightSetup')); else lightMsg(r); await refresh(); onClose(); });

  const btn = 'w-full min-h-[56px] rounded-2xl font-bold text-lg flex items-center justify-center gap-2 disabled:opacity-50';
  return (
    <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-4" onClick={onClose}>
      <div role="dialog" className="w-full max-w-sm bg-white dark:bg-gray-800 rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="bg-emerald-700 text-white p-5 text-center">
          <div className="text-sm opacity-80">🎱 {t('floor.kind_snooker')} · {money(rate)}/{t('floor.hour')}</div>
          <div className="text-3xl font-extrabold mt-1">{table.label}</div>
          {s ? (<>
            <div className="text-5xl font-extrabold tabular-nums mt-3">{clock(secs)}</div>
            <div className="text-2xl font-bold mt-1 tabular-nums">{money(Math.round(mins / 60 * rate * 100) / 100)}</div>
          </>) : <div className="mt-3 opacity-80">{t('floor.notRunning')}</div>}
        </div>
        <div className="p-4 space-y-3">
          {s
            ? <button disabled={busy} onClick={stop} className={`${btn} bg-red-600 text-white`}><Square className="w-5 h-5" />{t('floor.stop')}</button>
            : <button disabled={busy} onClick={start} className={`${btn} bg-emerald-600 text-white`}><Play className="w-5 h-5" />{t('floor.start')}</button>}
          {table.lightWhere && (
            <div className="grid grid-cols-2 gap-3">
              <button disabled={busy} onClick={() => light(true)} className={`${btn} !min-h-[48px] !text-base border-2 border-amber-500 text-amber-700 dark:text-amber-300`}><Lightbulb className="w-5 h-5" />{t('floor.lightOn')}</button>
              <button disabled={busy} onClick={() => light(false)} className={`${btn} !min-h-[48px] !text-base border-2 border-gray-400 text-gray-700 dark:text-gray-200`}><LightbulbOff className="w-5 h-5" />{t('floor.lightOff')}</button>
            </div>
          )}
          {table.order && <button disabled={busy} onClick={() => openOrder(table.order!.id)} className={`${btn} !min-h-[48px] !text-base border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100`}><ReceiptText className="w-5 h-5" />{t('floor.openOrder')} · {money(table.order.total)}</button>}
          <button onClick={onClose} className="w-full min-h-[44px] text-gray-500 dark:text-gray-400 font-semibold">{t('common.cancel')}</button>
        </div>
      </div>
    </div>
  );
}
