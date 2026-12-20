import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Plus, Trash2, Pencil, RotateCw, Lightbulb, Save } from 'lucide-react';
import type { FloorPlanWithOrders, FloorTable } from '@imenu25/shared';
import { tablesApi, snookerApi } from '@/api';

const GRID = 10, snap = (n: number) => Math.max(0, Math.round(n / GRID) * GRID);
type Draft = { id: number | null; label: string; kind: 'regular' | 'snooker'; shape: 'rect' | 'circle'; x: number; y: number; width: number; height: number; capacity: number; hourlyRate: string; lightWhere: string; stepMin: number; minMin: number };
const NEW: Record<string, Partial<Draft>> = {
  rect: { kind: 'regular', shape: 'rect', width: 100, height: 100, capacity: 4 },
  square: { kind: 'regular', shape: 'rect', width: 80, height: 80, capacity: 2 },
  circle: { kind: 'regular', shape: 'circle', width: 100, height: 100, capacity: 4 },
  long: { kind: 'regular', shape: 'rect', width: 200, height: 80, capacity: 8 },
  snooker: { kind: 'snooker', shape: 'rect', width: 240, height: 130, capacity: 4 },
};
const toDraft = (t: FloorTable): Draft => ({ id: t.id, label: t.label, kind: t.kind === 'snooker' ? 'snooker' : 'regular', shape: t.shape, x: t.x, y: t.y, width: t.width, height: t.height, capacity: t.capacity,
  hourlyRate: t.hourlyRate ? String(t.hourlyRate) : '', lightWhere: t.lightWhere || '', stepMin: t.stepMin || 1, minMin: t.minMin || 0 });
const body = (d: Draft, floorPlanId?: number) => ({ floorPlanId, label: d.label, kind: d.kind, shape: d.shape, x: d.x, y: d.y, width: d.width, height: d.height, capacity: d.capacity,
  hourlyRate: Number(d.hourlyRate || 0), lightWhere: d.lightWhere.trim() || null, stepMin: d.stepMin, minMin: d.minMin });

/** Back Office → Tables: the rooms, the tables (drag them where they stand), snooker tables with an hourly price and a light, and the light gateway. */
export default function FloorEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: plans = [] } = useQuery<FloorPlanWithOrders[]>({ queryKey: ['tables'], queryFn: tablesApi.list });
  const [planId, setPlanId] = useState<number | null>(null);
  const [sel, setSel] = useState<Draft | null>(null);
  const [live, setLive] = useState<Record<number, { x: number; y: number }>>({});    // while a table is being dragged
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  useEffect(() => { if (planId === null && plans.length) setPlanId(plans[0].id); }, [plans, planId]);
  const reload = () => qc.invalidateQueries({ queryKey: ['tables'] });
  const fail = (e: any) => toast.error(e?.response?.data?.code === 'TABLE_IN_USE' ? t('floor.inUse') : e?.response?.data?.code === 'BAD_INPUT' ? t('floor.badInput') : t('common.error'));

  const addPlan = async () => { const name = window.prompt(t('floor.planName'), ''); if (!name?.trim()) return; try { const r = await tablesApi.createPlan(name.trim()); await reload(); setPlanId(r.id); } catch (e) { fail(e); } };
  const renamePlan = async () => { if (!plan) return; const name = window.prompt(t('floor.planName'), plan.name); if (!name?.trim()) return; try { await tablesApi.renamePlan(plan.id, name.trim()); reload(); } catch (e) { fail(e); } };
  const delPlan = async () => { if (!plan || !window.confirm(t('floor.deletePlan', { name: plan.name }))) return; try { await tablesApi.deletePlan(plan.id); setPlanId(null); setSel(null); reload(); } catch (e) { fail(e); } };

  const nextLabel = () => { const n = (plan?.tables ?? []).map((x) => parseInt(x.label, 10)).filter(Number.isFinite); return String((n.length ? Math.max(...n) : 0) + 1); };
  const add = async (k: keyof typeof NEW) => {
    if (!plan) return;
    const base = NEW[k], label = k === 'snooker' ? `S${(plan.tables.filter((x) => x.kind === 'snooker').length) + 1}` : nextLabel();
    // first free spot: a column to the right of the furthest table keeps new tables from landing on top of old ones
    const y = snap(Math.max(0, ...plan.tables.map((x) => x.y + x.height)) + 20);
    const d: Draft = { id: null, label, kind: 'regular', shape: 'rect', x: 20, y: plan.tables.length ? y : 20, width: 100, height: 100, capacity: 4, hourlyRate: k === 'snooker' ? '60' : '', lightWhere: '', stepMin: 1, minMin: 0, ...base } as Draft;
    try { const r = await tablesApi.create(body(d, plan.id)); await reload(); setSel({ ...d, id: r.id }); } catch (e) { fail(e); }
  };
  const save = async () => {
    if (!sel?.id) return;
    try { await tablesApi.update(sel.id, body(sel)); await reload(); toast.success(t('common.success')); } catch (e) { fail(e); }
  };
  const del = async () => { if (!sel?.id || !window.confirm(t('floor.deleteTable', { name: sel.label }))) return; try { await tablesApi.remove(sel.id); setSel(null); reload(); } catch (e) { fail(e); } };
  const set = (p: Partial<Draft>) => setSel((s) => (s ? { ...s, ...p } : s));

  // drag with mouse / finger / pen
  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean; tb: FloorTable } | null>(null);
  const onDown = (e: React.PointerEvent, tb: FloorTable) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id: tb.id, sx: e.clientX, sy: e.clientY, ox: tb.x, oy: tb.y, moved: false, tb };
    setSel((s) => (s?.id === tb.id ? s : toDraft(tb)));
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    setLive((l) => ({ ...l, [d.id]: { x: snap(d.ox + dx), y: snap(d.oy + dy) } }));
  };
  const onUp = async () => {
    const d = drag.current; drag.current = null; if (!d) return;
    const p = live[d.id]; setLive({});
    if (!d.moved || !p) return;
    try { await tablesApi.update(d.id, body({ ...toDraft(d.tb), x: p.x, y: p.y })); await reload(); setSel((s) => (s?.id === d.id ? { ...s, x: p.x, y: p.y } : s)); } catch (er) { fail(er); }
  };

  const w = Math.max(700, ...(plan?.tables.map((x) => x.x + x.width) ?? [0])) + 80;
  const h = Math.max(420, ...(plan?.tables.map((x) => x.y + x.height) ?? [0])) + 80;
  const input = 'w-full min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100';
  const lab = 'block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1';

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {plans.map((p) => (
            <button key={p.id} onClick={() => { setPlanId(p.id); setSel(null); }} className={`min-h-[44px] px-4 rounded-full border text-sm font-semibold ${plan?.id === p.id ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{p.name}</button>
          ))}
          <button onClick={addPlan} className="min-h-[44px] px-3 rounded-full border border-dashed border-gray-400 text-gray-600 dark:text-gray-300 text-sm font-semibold flex items-center gap-1"><Plus className="w-4 h-4" />{t('floor.addPlan')}</button>
          {plan && <button onClick={renamePlan} aria-label={t('common.edit')} className="min-h-[44px] min-w-[44px] grid place-items-center rounded-full text-gray-500"><Pencil className="w-4 h-4" /></button>}
          {plan && <button onClick={delPlan} aria-label={t('common.delete')} className="min-h-[44px] min-w-[44px] grid place-items-center rounded-full text-red-500"><Trash2 className="w-4 h-4" /></button>}
        </div>

        {plan && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-gray-600 dark:text-gray-300 me-1">{t('floor.addTable')}:</span>
            {(['rect', 'square', 'circle', 'long', 'snooker'] as const).map((k) => (
              <button key={k} onClick={() => add(k)} className={`min-h-[44px] px-4 rounded-xl border-2 text-sm font-bold ${k === 'snooker' ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>
                {k === 'snooker' ? '🎱 ' : ''}{t(`floor.kind_${k}`)}
              </button>
            ))}
          </div>
        )}

        {plan ? (
          <div className="flex flex-col lg:flex-row gap-4">
            <div dir="ltr" className="flex-1 min-w-0 overflow-auto rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 max-h-[70vh]">
              <div className="relative" style={{ width: w, height: h, backgroundImage: 'radial-gradient(circle, rgba(120,120,120,.35) 1px, transparent 1px)', backgroundSize: `${GRID * 2}px ${GRID * 2}px` }} onClick={() => setSel(null)}>
                {plan.tables.map((tb) => {
                  const p = live[tb.id], on = sel?.id === tb.id, sn = tb.kind === 'snooker';
                  return (
                    <div key={tb.id} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => onDown(e, tb)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
                      style={{ left: p?.x ?? tb.x, top: p?.y ?? tb.y, width: tb.width, height: tb.height, touchAction: 'none' }}
                      className={`absolute select-none cursor-move flex flex-col items-center justify-center text-center border-4 shadow-sm ${tb.shape === 'circle' ? 'rounded-full' : 'rounded-2xl'} ${sn ? 'bg-emerald-700 border-amber-900 text-white' : 'bg-white dark:bg-gray-800 border-gray-400 text-gray-800 dark:text-gray-100'} ${on ? 'ring-4 ring-brand-400 ring-offset-1' : ''}`}>
                      <span className="text-lg font-extrabold leading-none">{sn ? '🎱 ' : ''}{on && sel ? sel.label : tb.label}</span>
                      <span className="text-[11px] opacity-80 mt-1">{sn ? `${tb.hourlyRate}/h${tb.lightWhere ? ' 💡' : ''}` : `👤 ${tb.capacity}`}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:w-80 flex-shrink-0 rounded-xl border border-gray-200 dark:border-gray-700 p-4 space-y-3 self-start">
              {!sel ? <p className="text-sm text-gray-400">{t('floor.hint')}</p> : (<>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={lab}>{t('floor.label')}</label><input className={input} value={sel.label} maxLength={50} onChange={(e) => set({ label: e.target.value })} /></div>
                  <div><label className={lab}>{t('floor.seats')}</label><input className={input} type="number" min={0} value={sel.capacity} onChange={(e) => set({ capacity: Number(e.target.value) })} /></div>
                  <div><label className={lab}>{t('floor.width')}</label><input className={input} type="number" min={40} step={10} value={sel.width} onChange={(e) => set({ width: Number(e.target.value) })} /></div>
                  <div><label className={lab}>{t('floor.height')}</label><input className={input} type="number" min={40} step={10} value={sel.height} onChange={(e) => set({ height: Number(e.target.value) })} /></div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => set({ width: sel.height, height: sel.width })} className="min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-sm flex items-center gap-1 text-gray-700 dark:text-gray-200"><RotateCw className="w-4 h-4" />{t('floor.rotate')}</button>
                  {sel.kind === 'regular' && (['rect', 'circle'] as const).map((s) => (
                    <button key={s} type="button" onClick={() => set({ shape: s })} className={`min-h-[40px] px-3 rounded-lg border text-sm ${sel.shape === s ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{t(s === 'rect' ? 'floor.shapeRect' : 'floor.shapeCircle')}</button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-200 min-h-[40px]">
                  <input type="checkbox" className="w-5 h-5" checked={sel.kind === 'snooker'} onChange={(e) => set({ kind: e.target.checked ? 'snooker' : 'regular', shape: 'rect', hourlyRate: e.target.checked && !sel.hourlyRate ? '60' : sel.hourlyRate })} />
                  🎱 {t('floor.isSnooker')}
                </label>
                {sel.kind === 'snooker' && (
                  <div className="space-y-3 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 p-3">
                    <div><label className={lab}>{t('floor.rate')}</label><input className={input} type="number" min={0} step="0.5" inputMode="decimal" value={sel.hourlyRate} onChange={(e) => set({ hourlyRate: e.target.value })} /></div>
                    <div><label className={lab}><Lightbulb className="w-3.5 h-3.5 inline me-1" />{t('floor.lightWhere')}</label><input className={input} dir="ltr" inputMode="numeric" placeholder="51" value={sel.lightWhere} onChange={(e) => set({ lightWhere: e.target.value.replace(/[^\d#]/g, '') })} /></div>
                    <div className="grid grid-cols-2 gap-3">
                      <div><label className={lab}>{t('floor.step')}</label>
                        <select className={input} value={sel.stepMin} onChange={(e) => set({ stepMin: Number(e.target.value) })}>{[1, 5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} {t('floor.min')}</option>)}</select></div>
                      <div><label className={lab}>{t('floor.minimum')}</label><input className={input} type="number" min={0} value={sel.minMin} onChange={(e) => set({ minMin: Number(e.target.value) })} /></div>
                    </div>
                    {sel.lightWhere && (
                      <div className="flex gap-2">
                        {[true, false].map((on) => (
                          <button key={String(on)} type="button" onClick={async () => { try { const r = await snookerApi.testLight(sel.lightWhere, on); r.ok ? toast.success(t('floor.lightSent')) : toast.error(r.error || t('common.error')); } catch { toast.error(t('floor.lightSetup')); } }}
                            className="flex-1 min-h-[40px] rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-300 text-sm font-semibold">{on ? `💡 ${t('floor.lightOn')}` : t('floor.lightOff')}</button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex gap-2 pt-1">
                  <button onClick={save} className="flex-1 min-h-[44px] rounded-xl bg-brand-500 text-white font-bold flex items-center justify-center gap-2"><Save className="w-4 h-4" />{t('common.save')}</button>
                  <button onClick={del} aria-label={t('common.delete')} className="min-h-[44px] min-w-[44px] grid place-items-center rounded-xl border-2 border-red-500 text-red-600"><Trash2 className="w-5 h-5" /></button>
                </div>
              </>)}
            </div>
          </div>
        ) : <p className="text-sm text-gray-400">{t('tables.empty')}</p>}
      </div>
      <LightGateway />
    </div>
  );
}

/** The BTicino / MyHome gateway that switches the lights. */
function LightGateway() {
  const { t } = useTranslation();
  const { data } = useQuery({ queryKey: ['light-settings'], queryFn: snookerApi.light });
  const [f, setF] = useState({ enabled: false, host: '', port: 20000, password: '', who: '1', autoLight: true });
  const [hasPw, setHasPw] = useState(false);
  const loaded = useRef(false);
  useEffect(() => { if (data && !loaded.current) { loaded.current = true; setF({ enabled: data.enabled, host: data.host, port: data.port, password: '', who: data.who, autoLight: data.autoLight }); setHasPw(data.hasPassword); } }, [data]);
  const [test, setTest] = useState('');
  const input = 'w-full min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100';
  const lab = 'block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1';
  const save = async () => { try { await snookerApi.saveLight(f); if (f.password) setHasPw(true); setF((x) => ({ ...x, password: '' })); toast.success(t('common.success')); } catch { toast.error(t('common.error')); } };
  const run = useMemo(() => async (on: boolean) => { try { await snookerApi.saveLight(f); const r = await snookerApi.testLight(test, on); r.ok ? toast.success(t('floor.lightSent')) : toast.error(r.error || t('common.error')); } catch { toast.error(t('common.error')); } }, [f, test, t]);
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-4 space-y-4">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2"><Lightbulb className="w-5 h-5 text-amber-500" />{t('floor.gateway')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('floor.gatewayHelp')}</p>
      <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-200 min-h-[40px]"><input type="checkbox" className="w-5 h-5" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />{t('floor.gatewayOn')}</label>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="col-span-2"><label className={lab}>{t('floor.host')}</label><input className={input} dir="ltr" placeholder="192.168.1.40" value={f.host} onChange={(e) => setF({ ...f, host: e.target.value })} /></div>
        <div><label className={lab}>{t('floor.port')}</label><input className={input} dir="ltr" type="number" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} /></div>
        <div><label className={lab}>{t('floor.password')}</label><input className={input} dir="ltr" inputMode="numeric" type="password" autoComplete="new-password" placeholder={hasPw ? '••••••' : ''} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value.replace(/\D/g, '') })} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-200 min-h-[40px]"><input type="checkbox" className="w-5 h-5" checked={f.autoLight} onChange={(e) => setF({ ...f, autoLight: e.target.checked })} />{t('floor.autoLight')}</label>
      <div className="flex flex-wrap items-end gap-3">
        <button onClick={save} className="min-h-[44px] px-6 rounded-xl bg-brand-500 text-white font-bold">{t('common.save')}</button>
        <div className="flex items-end gap-2 ms-auto">
          <div><label className={lab}>{t('floor.testWhere')}</label><input className={`${input} w-28`} dir="ltr" inputMode="numeric" placeholder="51" value={test} onChange={(e) => setTest(e.target.value.replace(/[^\d#]/g, ''))} /></div>
          <button disabled={!test || !f.host} onClick={() => run(true)} className="min-h-[40px] px-4 rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-300 font-semibold disabled:opacity-40">💡 {t('floor.lightOn')}</button>
          <button disabled={!test || !f.host} onClick={() => run(false)} className="min-h-[40px] px-4 rounded-lg border border-gray-400 text-gray-700 dark:text-gray-200 font-semibold disabled:opacity-40">{t('floor.lightOff')}</button>
        </div>
      </div>
    </div>
  );
}
