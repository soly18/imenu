import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Lightbulb, Pause, Play, Square } from 'lucide-react';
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
  const { data: lists = [] } = useQuery({ queryKey: ['snooker-pricelists'], queryFn: snookerApi.pricelists });
  const [pick, setPick] = useState(false);
  const [busy, setBusy] = useState(false), [sure, setSure] = useState(false), [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { if (!sure) return; const to = setTimeout(() => setSure(false), 4000); return () => clearTimeout(to); }, [sure]);
  if (!table || table.kind !== 'snooker') return null;
  const s = table.session;
  const live = s && !s.paused ? (Date.now() - dataUpdatedAt) / 1000 : 0;         // the clock and the price only run while the game is not suspended
  const secs = s ? s.seconds + live : 0;
  const price = s ? Math.round((s.amount + (s.pinned ? 0 : live / 3600 * s.rateNow)) * 100) / 100 : 0;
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
  const choose = (id: number | null) => run(async () => { await snookerApi.setPricelist(tableId, id); setPick(false); });
  const togglePause = () => run(async () => { const r = s!.paused ? await snookerApi.resume(tableId) : await snookerApi.pause(tableId); lightMsg(r.light); });
  const toggleLight = () => run(async () => { if (!table.lightWhere) { toast.error(t('floor.lightNoAddr'), { duration: 6000 }); return; } const r = await snookerApi.setLight(tableId, !table.lightOn); if (r.skipped) toast.error(t('floor.lightSetup')); else lightMsg(r); });

  const rateTxt = s ? s.rateNow : table.hourlyRate || 0;
  return (
    <div className={`flex items-center gap-3 px-3 py-2 text-white flex-wrap ${s?.paused ? 'bg-amber-700' : 'bg-emerald-700'}`}>
      <span className="font-bold">🎱 {table.label}{rateTxt ? ` · ${money(rateTxt)}/${t('floor.hour')}` : ''}</span>
      {s ? (
        <span className="flex items-baseline gap-3 tabular-nums"><span className="text-2xl font-extrabold">{clock(secs)}</span><span className="text-lg font-bold">{money(price)}</span>{s.paused && <span className="text-sm font-bold bg-white/25 rounded-full px-2">⏸ {t('floor.paused')}</span>}</span>
      ) : <span className="opacity-80 text-sm">{t('floor.notRunning')}</span>}
      {lists.length > 0 && (() => { const eff = table.order?.pricelistId ?? table.pricelistId ?? null; const cur = lists.find((l) => l.id === eff); return (
        <span className="relative">
          <button disabled={busy} onClick={() => setPick((v) => !v)} className="min-h-[48px] px-3 rounded-xl bg-white/20 border-2 border-white/60 font-bold flex items-center gap-2 disabled:opacity-50">💲 {cur ? cur.name : t('floor.flatRate')}</button>
          {pick && (
            <div className="absolute z-30 top-full mt-1 end-0 min-w-[200px] rounded-2xl bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 shadow-2xl border border-gray-200 dark:border-gray-700 p-2 space-y-1">
              {lists.map((l) => <button key={l.id} onClick={() => choose(l.id)} className={`w-full min-h-[44px] px-3 rounded-xl text-start font-semibold ${l.id === eff ? 'bg-emerald-600 text-white' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`}>{l.name}{l.id === table.pricelistId ? ' ★' : ''}</button>)}
              <button onClick={() => choose(null)} className="w-full min-h-[44px] px-3 rounded-xl text-start text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700">{t('floor.tableDefault')}</button>
              {s && <div className="px-2 pt-1 text-xs text-gray-500 dark:text-gray-400">{t('floor.repriceNote')}</div>}
            </div>
          )}
        </span>); })()}
      <span className="flex-1" />
      {/* the light: red = on, green = off */}
      <button disabled={busy} onClick={toggleLight} title={`${t('floor.light')}: ${table.lightOn ? t('floor.lightOn') : t('floor.lightOff')}`} aria-label={`${t('floor.light')}: ${table.lightOn ? t('floor.lightOn') : t('floor.lightOff')}`} aria-pressed={!!table.lightOn}
        className={`min-w-[56px] min-h-[48px] px-3 rounded-xl flex items-center justify-center gap-2 font-bold text-white border-2 border-white/70 disabled:opacity-50 ${table.lightOn ? 'bg-red-600' : 'bg-green-600'}`}>
        <Lightbulb className="w-6 h-6" />{t('floor.light')}
      </button>
      {s && <button disabled={busy} onClick={togglePause} className="min-h-[48px] px-4 rounded-xl font-bold flex items-center gap-2 bg-white text-gray-900 disabled:opacity-50">{s.paused ? <><Play className="w-5 h-5" />{t('floor.resume')}</> : <><Pause className="w-5 h-5" />{t('floor.pause')}</>}</button>}
      {s
        ? <button disabled={busy} onClick={() => (sure ? stop() : setSure(true))} className={`min-h-[48px] px-4 rounded-xl font-bold flex items-center gap-2 disabled:opacity-50 ${sure ? 'bg-amber-400 text-gray-900' : 'bg-red-600 text-white'}`}><Square className="w-5 h-5" />{sure ? t('floor.stopSure') : t('floor.stop')}</button>
        : <button disabled={busy} onClick={start} className="min-h-[48px] px-4 rounded-xl font-bold flex items-center gap-2 bg-emerald-500 text-white disabled:opacity-50"><Play className="w-5 h-5" />{t('floor.start')}</button>}
    </div>
  );
}
