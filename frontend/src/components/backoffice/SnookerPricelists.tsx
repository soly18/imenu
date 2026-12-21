import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Copy, Plus, Save, Trash2 } from 'lucide-react';
import type { SnookerPriceRow, SnookerPricelist } from '@imenu25/shared';
import { snookerApi, tablesApi } from '@/api';
import TimePad from '@/components/common/TimePad';

import NumInput from '@/components/common/NumInput';
const input = 'w-full min-h-[44px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100';

/** Snooker price lists: a price per hour for a range of hours on chosen days; copy a list to make a variation. */
export default function SnookerPricelists() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { data: lists = [] } = useQuery({ queryKey: ['snooker-pricelists'], queryFn: snookerApi.pricelists });
  const { data: plans = [] } = useQuery({ queryKey: ['tables'], queryFn: tablesApi.list });
  const snookers = plans.flatMap((p) => p.tables.filter((x) => x.kind === 'snooker').map((x) => ({ ...x, room: p.name })));
  const [minPrice, setMinPrice] = useState(0), [graceMin, setGraceMin] = useState(0), [tableIds, setTableIds] = useState<number[]>([]);
  const [pickT, setPickT] = useState<{ i: number; f: 'from' | 'to' } | null>(null);       // the time being chosen on the time pad
  const [sel, setSel] = useState<number | null>(null);
  const [name, setName] = useState(''), [rows, setRows] = useState<SnookerPriceRow[]>([]), [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const cur = lists.find((l) => l.id === sel) ?? null;
  const load = (l: SnookerPricelist | null) => { setMinPrice(l?.minPrice ?? 0); setGraceMin(l?.graceMin ?? 0); setTableIds(l?.tableIds ?? []); setName(l?.name ?? ''); setRows(l ? l.rows.map((r) => ({ ...r })) : []); setSure(false); };
  useEffect(() => { if (lists.length && !lists.some((l) => l.id === sel)) setSel(lists[0].id); if (!lists.length) setSel(null); }, [lists, sel]);
  useEffect(() => { load(cur); }, [sel]);          // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => qc.invalidateQueries({ queryKey: ['snooker-pricelists'] });
  const day = (d: number) => new Intl.DateTimeFormat(i18n.language, { weekday: 'short' }).format(new Date(2024, 0, 7 + d));       // 7 Jan 2024 is a Sunday
  const run = async (f: () => Promise<void>) => { if (busy) return; setBusy(true); try { await f(); } catch (e: any) { toast.error(e?.response?.data?.code === 'IN_USE' ? t('floor.pl_inUse') : e?.response?.data?.code === 'BAD_INPUT' ? t('floor.pl_bad') : t('common.error')); } finally { setBusy(false); } };
  const create = (copyFrom?: number) => run(async () => { const l = await snookerApi.createPricelist(copyFrom && cur ? `${cur.name} (${t('floor.pl_copyName')})` : t('floor.pl_new'), copyFrom); await refresh(); setSel(l.id); });
  const save = () => run(async () => { if (!cur) return; await snookerApi.savePricelist(cur.id, { name, minPrice, graceMin, tableIds, rows }); await refresh(); qc.invalidateQueries({ queryKey: ['tables'] }); toast.success(t('floor.pl_saved')); });
  const del = () => run(async () => { if (!cur) return; if (!sure) { setSure(true); return; } await snookerApi.deletePricelist(cur.id); setSel(null); await refresh(); qc.invalidateQueries({ queryKey: ['tables'] }); });
  const setRow = (i: number, p: Partial<SnookerPriceRow>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const toggle = (i: number, d: number) => { const has = rows[i].days.includes(String(d)); setRow(i, { days: [...new Set((has ? rows[i].days.replace(String(d), '') : rows[i].days + d).split(''))].sort().join('') }); };

  return (
    <div className="flex flex-col md:flex-row gap-4">
      <div className="md:w-60 flex-shrink-0 space-y-2">
        <button onClick={() => create()} className="w-full min-h-[44px] rounded-xl bg-brand-500 text-white font-bold flex items-center justify-center gap-2"><Plus className="w-5 h-5" />{t('floor.pl_new')}</button>
        {lists.length === 0 && <div className="text-sm text-gray-500 p-2">{t('floor.pl_none')}</div>}
        {lists.map((l) => <button key={l.id} onClick={() => setSel(l.id)} className={`w-full min-h-[44px] px-3 rounded-xl text-start font-semibold truncate ${l.id === sel ? 'bg-emerald-600 text-white' : 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 border border-gray-200 dark:border-gray-700'}`}>{l.name}</button>)}
      </div>
      {cur && (
        <div className="flex-1 min-w-0 bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 space-y-4">
          <div className="flex gap-2 flex-wrap">
            <input className={`${input} flex-1 min-w-[160px]`} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('floor.pl_name')} aria-label={t('floor.pl_name')} />
            <button disabled={busy} onClick={() => create(cur.id)} className="min-h-[44px] px-4 rounded-xl border-2 border-gray-300 dark:border-gray-600 font-semibold flex items-center gap-2 text-gray-800 dark:text-gray-100"><Copy className="w-4 h-4" />{t('floor.pl_copy')}</button>
            <button disabled={busy} onClick={del} className={`min-h-[44px] px-4 rounded-xl font-semibold flex items-center gap-2 ${sure ? 'bg-red-600 text-white' : 'border-2 border-red-300 text-red-600'}`}><Trash2 className="w-4 h-4" />{sure ? t('floor.pl_deleteSure') : t('floor.pl_delete')}</button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="text-xs font-semibold text-gray-500">{t('floor.pl_minPrice')}</label><NumInput min={0} step="0.5" inputMode="decimal" className={input} value={minPrice} onChange={(e) => setMinPrice(Number(e.target.value))} /></div>
            <div><label className="text-xs font-semibold text-gray-500">{t('floor.pl_grace')}</label><NumInput integer min={0} inputMode="numeric" className={input} value={graceMin} onChange={(e) => setGraceMin(Number(e.target.value))} /></div>
          </div>
          <div>
            <div className="text-xs font-semibold text-gray-500 mb-1">{t('floor.pl_tables')}</div>
            <div className="flex flex-wrap gap-2">
              {snookers.length === 0 && <span className="text-sm text-gray-500">{t('floor.pl_noTables')}</span>}
              {snookers.map((x) => { const on = tableIds.includes(x.id); return <button key={x.id} type="button" aria-pressed={on} onClick={() => setTableIds((ids) => (on ? ids.filter((i) => i !== x.id) : [...ids, x.id]))}
                className={`min-h-[44px] px-4 rounded-xl border-2 font-bold ${on ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>🎱 {x.label}{plans.length > 1 ? ` · ${x.room}` : ''}</button>; })}
            </div>
          </div>
          <div className="space-y-3">
            {rows.map((r, i) => (
              <div key={i} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
                <div className="flex gap-1 flex-wrap" role="group" aria-label={t('floor.pl_days')}>
                  {[0, 1, 2, 3, 4, 5, 6].map((d) => <button key={d} type="button" aria-pressed={r.days.includes(String(d))} onClick={() => toggle(i, d)}
                    className={`min-w-[44px] min-h-[40px] px-2 rounded-lg text-sm font-bold ${r.days.includes(String(d)) ? 'bg-emerald-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>{day(d)}</button>)}
                </div>
                <div className="flex gap-2 items-end flex-wrap">
                  {(['from', 'to'] as const).map((f) => (
                    <div key={f}><div className="text-xs font-semibold text-gray-500">{t(f === 'from' ? 'floor.pl_from' : 'floor.pl_to')}</div>
                      <button type="button" onClick={() => setPickT({ i, f })} className={`${input} w-32 text-center font-bold tabular-nums`} dir="ltr">{r[f]}</button></div>
                  ))}
                  <div className="flex-1 min-w-[110px]"><label className="text-xs font-semibold text-gray-500">{t('floor.pl_rate')}</label><NumInput min={0} step="0.5" inputMode="decimal" className={input} value={r.rate} onChange={(e) => setRow(i, { rate: Number(e.target.value) })} /></div>
                  <button aria-label={t('floor.pl_delete')} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))} className="min-w-[44px] min-h-[44px] rounded-xl text-red-600 grid place-items-center"><Trash2 className="w-5 h-5" /></button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex gap-2 flex-wrap">
            <button onClick={() => { setRows((rs) => [...rs, { days: '0123456', from: '00:00', to: '24:00', rate: rs.length ? rs[rs.length - 1].rate : 60 }]); setPickT({ i: rows.length, f: 'from' }); }} className="min-h-[44px] px-4 rounded-xl border-2 border-emerald-600 text-emerald-700 dark:text-emerald-300 font-bold flex items-center gap-2"><Plus className="w-4 h-4" />{t('floor.pl_addRow')}</button>
            <button disabled={busy} onClick={save} className="min-h-[44px] px-6 rounded-xl bg-emerald-600 text-white font-bold flex items-center gap-2 ms-auto"><Save className="w-4 h-4" />{t('floor.pl_save')}</button>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('floor.pl_hint')}</p>
        </div>
      )}
      {pickT && rows[pickT.i] && <TimePad key={`${pickT.i}${pickT.f}`} value={rows[pickT.i][pickT.f]} allowEnd={pickT.f === 'to'} title={`${t(pickT.f === 'from' ? 'floor.pl_from' : 'floor.pl_to')} · ${rows[pickT.i].days.split('').map((d) => day(Number(d))).join(' ')}`}
        onCancel={() => setPickT(null)} onOk={(v) => { setRow(pickT.i, { [pickT.f]: v }); setPickT(pickT.f === 'from' ? { i: pickT.i, f: 'to' } : null); }} />}
    </div>
  );
}
