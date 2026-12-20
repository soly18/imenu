import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Lightbulb, LightbulbOff, Play, Square } from 'lucide-react';
import { snookerApi, tablesApi } from '@/api';
import { fmtMoney } from '@/utils/format';

export const clock = (sec: number) => { const s = Math.max(0, Math.floor(sec)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/**
 * The game strip on the order screen of a snooker table: clock, price (by the started minute), start / stop and the light.
 * The light is separate from the game: switch it off for a short pause and the clock keeps running; Stop ends the game and puts "Snooker · h:mm" on the bill.
 */
export default function SnookerBar({ tableId, orderId, onBilled }: { tableId: number; orderId: number; onBilled: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { data: plans = [], dataUpdatedAt } = useQuery({ queryKey: ['tables'], queryFn: tablesApi.list, refetchInterval: 8_000 });
  const table = plans.flatMap((p) => p.tables).find((x) => x.id === tableId);
  const [busy, setBusy] = useState(false), [sure, setSure] = useState(false), [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { if (!sure) return; const to = setTimeout(() => setSure(false), 4000); return () => clearTimeout(to); }, [sure]);
  if (!table || table.kind !== 'snooker') return null;
  const s = table.session, rate = table.hourlyRate || 0;
  const secs = s ? s.seconds + (Date.now() - dataUpdatedAt) / 1000 : 0;
  const mins = s ? Math.max(Math.ceil(secs / 60), table.minMin || 0, 1) : 0;
  const money = (n: number) => fmtMoney(n, i18n.language, t('common.currency'));
  const lightMsg = (l?: { ok: boolean; error?: string }) => { if (l && !l.ok) toast.error(`${t('floor.lightFailed')}${l.error ? `: ${l.error}` : ''}`, { duration: 6000 }); };
  const run = async (f: () => Promise<void>) => { if (busy) return; setBusy(true); try { await f(); } catch (e: any) { toast.error(e?.response?.data?.code === 'NO_RATE' ? t('floor.noRate') : t('common.error')); } finally { setBusy(false); qc.invalidateQueries({ queryKey: ['tables'] }); } };
  const start = () => run(async () => { const r = await snookerApi.start(tableId, orderId); lightMsg(r.light); });
  const stop = () => run(async () => {
    setSure(false);
    const r = await snookerApi.stop(tableId); lightMsg(r.light);
    toast.success(`${Math.floor(r.minutes / 60)}:${String(r.minutes % 60).padStart(2, '0')} h · ${money(r.amount)}`);
    onBilled();
  });
  const toggleLight = () => run(async () => { const r = await snookerApi.setLight(tableId, !table.lightOn); if (r.skipped) toast.error(t('floor.lightSetup')); else lightMsg(r); });

  return (
    <div className="flex items-center gap-3 px-3 py-2 bg-emerald-700 text-white flex-wrap">
      <span className="font-bold">🎱 {table.label} · {money(rate)}/{t('floor.hour')}</span>
      {s ? (
        <span className="flex items-baseline gap-3 tabular-nums"><span className="text-2xl font-extrabold">{clock(secs)}</span><span className="text-lg font-bold">{money(Math.round(mins / 60 * rate * 100) / 100)}</span></span>
      ) : <span className="opacity-80 text-sm">{t('floor.notRunning')}</span>}
      <span className="flex-1" />
      {table.lightWhere && (
        <button disabled={busy} onClick={toggleLight} title={table.lightOn ? t('floor.lightOff') : t('floor.lightOn')} aria-label={table.lightOn ? t('floor.lightOff') : t('floor.lightOn')}
          className={`min-w-[48px] min-h-[48px] rounded-xl grid place-items-center disabled:opacity-50 ${table.lightOn ? 'bg-amber-400 text-gray-900' : 'bg-white/20 text-white'}`}>
          {table.lightOn ? <Lightbulb className="w-6 h-6" /> : <LightbulbOff className="w-6 h-6" />}
        </button>
      )}
      {s
        ? <button disabled={busy} onClick={() => (sure ? stop() : setSure(true))} className={`min-h-[48px] px-4 rounded-xl font-bold flex items-center gap-2 disabled:opacity-50 ${sure ? 'bg-amber-400 text-gray-900' : 'bg-red-600 text-white'}`}><Square className="w-5 h-5" />{sure ? t('floor.stopSure') : t('floor.stop')}</button>
        : <button disabled={busy} onClick={start} className="min-h-[48px] px-4 rounded-xl font-bold flex items-center gap-2 bg-emerald-500 text-white disabled:opacity-50"><Play className="w-5 h-5" />{t('floor.start')}</button>}
    </div>
  );
}
