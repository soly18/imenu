import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import { tablesApi, snookerApi } from '@/api';
import { useAuthStore } from '@/store/authStore';

/** Opening a free table: who is the waiter and how many guests sit down. */
export default function NewOrderDialog({ label, capacity, busy, snooker, defaultListId, onCancel, onConfirm }: { label: string; capacity: number; busy?: boolean; snooker?: boolean; defaultListId?: number | null; onCancel: () => void; onConfirm: (waiterId: number, guests: number, pricelistId: number | null) => void }) {
  const { t } = useTranslation();
  const me = useAuthStore((s) => s.employee);
  const { data: waiters = [] } = useQuery({ queryKey: ['waiters'], queryFn: tablesApi.waiters, staleTime: 60_000 });
  const { data: lists = [] } = useQuery({ queryKey: ['snooker-pricelists'], queryFn: snookerApi.pricelists, enabled: !!snooker });
  const [pl, setPl] = useState<number | null>(defaultListId ?? null);
  const [waiter, setWaiter] = useState<number | null>(null);
  const [guests, setGuests] = useState<number>(() => { try { return Math.min(99, Math.max(1, Number(localStorage.getItem('imenu.guests')) || 2)); } catch { return 2; } });
  useEffect(() => {
    if (waiter !== null || !waiters.length) return;
    let last = 0; try { last = Number(localStorage.getItem('imenu.waiter')) || 0; } catch { /* ignore */ }
    setWaiter([last, me?.id ?? 0].find((id) => waiters.some((w) => w.id === id)) ?? waiters[0].id);
  }, [waiters, waiter, me]);
  const go = () => { if (waiter === null) return; try { localStorage.setItem('imenu.waiter', String(waiter)); localStorage.setItem('imenu.guests', String(guests)); } catch { /* ignore */ } onConfirm(waiter, guests, snooker && pl !== (defaultListId ?? null) ? pl : null); };
  const quick = Array.from({ length: Math.max(8, Math.min(12, capacity || 8)) }, (_, i) => i + 1);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-4" onClick={onCancel}>
      <div role="dialog" className="w-full max-w-md bg-white dark:bg-gray-800 rounded-3xl shadow-2xl max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="bg-brand-500 text-white p-4 text-center"><div className="text-sm opacity-80">{t('tables.openTable', { n: '' }).trim()}</div><div className="text-3xl font-extrabold">{label}</div></div>
        <div className="p-4 space-y-4">
          <div>
            <div className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2">{t('tables.waiter')}</div>
            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
              {waiters.map((w) => (
                <button key={w.id} onClick={() => setWaiter(w.id)} className={`min-h-[48px] px-4 rounded-xl border-2 font-bold ${waiter === w.id ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{w.firstName} {w.lastName}</button>
              ))}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2">{t('tables.guests')}</div>
            <div className="flex items-center justify-center gap-4 mb-3">
              <button onClick={() => setGuests((g) => Math.max(1, g - 1))} aria-label="−" className="w-14 h-14 rounded-2xl border-2 border-gray-300 dark:border-gray-600 grid place-items-center text-gray-800 dark:text-gray-100"><Minus className="w-6 h-6" /></button>
              <div className="text-5xl font-extrabold tabular-nums w-20 text-center text-gray-900 dark:text-gray-100">{guests}</div>
              <button onClick={() => setGuests((g) => Math.min(99, g + 1))} aria-label="+" className="w-14 h-14 rounded-2xl border-2 border-gray-300 dark:border-gray-600 grid place-items-center text-gray-800 dark:text-gray-100"><Plus className="w-6 h-6" /></button>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {quick.map((n) => <button key={n} onClick={() => setGuests(n)} className={`min-w-[44px] min-h-[44px] rounded-xl border font-bold ${guests === n ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{n}</button>)}
            </div>
          </div>
          {snooker && lists.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2">🎱 {t('floor.priceList')}</div>
              <div className="flex flex-wrap gap-2">
                {lists.map((l) => <button key={l.id} onClick={() => setPl(l.id)} className={`min-h-[44px] px-4 rounded-xl border-2 font-bold ${pl === l.id ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{l.name}{l.id === defaultListId ? ' ★' : ''}</button>)}
              </div>
            </div>
          )}
          <button disabled={busy || waiter === null} onClick={go} className="w-full min-h-[56px] rounded-2xl bg-brand-500 text-white text-lg font-bold disabled:opacity-50">{t('tables.start')}</button>
          <button onClick={onCancel} className="w-full min-h-[44px] text-gray-500 dark:text-gray-400 font-semibold">{t('common.cancel')}</button>
        </div>
      </div>
    </div>
  );
}
