import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Plus, Trash2, Pencil, RotateCw, Lightbulb, Save, Copy, AlignStartVertical, AlignCenterVertical, AlignEndVertical, AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, StretchHorizontal, StretchVertical, Maximize2, Armchair, Palette } from 'lucide-react';
import type { FloorPlanWithOrders, FloorTable } from '@imenu25/shared';
import { tablesApi, snookerApi } from '@/api';
import { rotBox, zoneStyle, PATTERNS, ZONE_COLORS, DECOR, decorOf, chairsAround } from '@/utils/floor';
import DecorView from '@/components/DecorView';

import NumInput from '@/components/common/NumInput';
const GRID = 10, snap = (n: number) => Math.max(0, Math.round(n / GRID) * GRID);
type Draft = { id: number | null; label: string; kind: 'regular' | 'snooker' | 'decor'; shape: 'rect' | 'circle'; x: number; y: number; width: number; height: number; capacity: number; hourlyRate: string; pricelistId: number | null; lightWhere: string; stepMin: number; minMin: number; rotation: number; deco: string | null; color: string };
const NEW: Record<string, Partial<Draft>> = {
  rect: { kind: 'regular', shape: 'rect', width: 100, height: 100, capacity: 4 },
  square: { kind: 'regular', shape: 'rect', width: 80, height: 80, capacity: 2 },
  circle: { kind: 'regular', shape: 'circle', width: 100, height: 100, capacity: 4 },
  long: { kind: 'regular', shape: 'rect', width: 200, height: 80, capacity: 8 },
  snooker: { kind: 'snooker', shape: 'rect', width: 240, height: 130, capacity: 4 },
};
const toDraft = (t: FloorTable): Draft => ({ id: t.id, label: t.label, kind: t.kind === 'snooker' ? 'snooker' : t.kind === 'decor' ? 'decor' : 'regular', shape: t.shape, x: t.x, y: t.y, width: t.width, height: t.height, capacity: t.capacity,
  hourlyRate: t.hourlyRate ? String(t.hourlyRate) : '', pricelistId: t.pricelistId ?? null, lightWhere: t.lightWhere || '', stepMin: t.stepMin || 1, minMin: t.minMin || 0, rotation: t.rotation || 0, deco: t.deco || null, color: t.color || '' });
const body = (d: Draft, floorPlanId?: number) => ({ floorPlanId, label: d.label, kind: d.kind, shape: d.shape, x: d.x, y: d.y, width: d.width, height: d.height, capacity: d.capacity,
  hourlyRate: Number(d.hourlyRate || 0), pricelistId: d.pricelistId, lightWhere: d.lightWhere.trim() || null, stepMin: d.stepMin, minMin: d.minMin, rotation: d.rotation, deco: d.deco, color: d.color || null });

/** Back Office → Tables: the rooms, the tables (drag them where they stand), groups of tables (rubber band / Shift-click) with align, spread, size, copy, delete, snooker tables with an hourly price and a light, and the light gateway. */
export default function FloorEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: plans = [] } = useQuery<FloorPlanWithOrders[]>({ queryKey: ['tables'], queryFn: tablesApi.list });
  const { data: lists = [] } = useQuery({ queryKey: ['snooker-pricelists'], queryFn: snookerApi.pricelists });
  const [planId, setPlanId] = useState<number | null>(null);
  const [ids, setIds] = useState<number[]>([]);                               // the selected tables (one = edit it, several = a group)
  const [form, setForm] = useState<Draft | null>(null);                      // the form of a single selected table
  const [live, setLive] = useState<Record<number, { x: number; y: number; width?: number; height?: number; rotation?: number }>>({});    // while tables are being dragged / resized / turned
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  useEffect(() => { if (planId === null && plans.length) setPlanId(plans[0].id); }, [plans, planId]);
  const tables = plan?.tables ?? [];
  const realTables = tables.filter((x) => x.kind !== 'decor');          // the objects on the floor (chairs, plants…) are not tables
  const [showDecor, setShowDecor] = useState(false);
  const chosen = tables.filter((x) => ids.includes(x.id));
  const reload = () => qc.invalidateQueries({ queryKey: ['tables'] });
  const fail = (e: any) => toast.error(e?.response?.data?.code === 'TABLE_IN_USE' ? t('floor.inUse') : e?.response?.data?.code === 'BAD_INPUT' ? t('floor.badInput') : t('common.error'));
  const choose = (list: number[]) => { setIds(list); const one = list.length === 1 ? tables.find((x) => x.id === list[0]) : null; setForm(one ? toDraft(one) : null); };

  const addPlan = async () => { const name = window.prompt(t('floor.planName'), ''); if (!name?.trim()) return; try { const r = await tablesApi.createPlan(name.trim()); await reload(); setPlanId(r.id); } catch (e) { fail(e); } };
  const renamePlan = async () => { if (!plan) return; const name = window.prompt(t('floor.planName'), plan.name); if (!name?.trim()) return; try { await tablesApi.renamePlan(plan.id, name.trim()); reload(); } catch (e) { fail(e); } };
  const delPlan = async () => { if (!plan || !window.confirm(t('floor.deletePlan', { name: plan.name }))) return; try { await tablesApi.deletePlan(plan.id); setPlanId(null); choose([]); reload(); } catch (e) { fail(e); } };

  const nextLabels = (n: number, kind: string) => {
    if (kind === 'snooker') { const k = realTables.filter((x) => x.kind === 'snooker').length; return Array.from({ length: n }, (_, i) => `S${k + i + 1}`); }
    const nums = realTables.map((x) => parseInt(x.label, 10)).filter(Number.isFinite); const m = nums.length ? Math.max(...nums) : 0;
    return Array.from({ length: n }, (_, i) => String(m + i + 1));
  };
  const add = async (k: keyof typeof NEW) => {
    if (!plan) return;
    const base = NEW[k];
    const y = snap(Math.max(0, ...tables.map((x) => x.y + x.height)) + 20);
    const d: Draft = { id: null, label: nextLabels(1, String(base.kind))[0], kind: 'regular', shape: 'rect', x: 20, y: tables.length ? y : 20, width: 100, height: 100, capacity: 4, hourlyRate: k === 'snooker' ? '60' : '', pricelistId: null, lightWhere: '', stepMin: 1, minMin: 0, rotation: 0, deco: null, color: '', ...base } as Draft;
    try { const r = await tablesApi.create(body(d, plan.id)); await reload(); setIds([r.id]); setForm({ ...d, id: r.id }); } catch (e) { fail(e); }
  };
  const addDecor = async (key: string) => {
    if (!plan) return;
    const k = decorOf(key)!;
    let label = '';
    if (key === 'text') { label = window.prompt(t('floor.textPrompt'), '')?.trim() || ''; if (!label) return; }
    const n = tables.filter((x) => x.kind === 'decor').length;
    const d: Draft = { id: null, label, kind: 'decor', shape: 'rect', x: 20 + (n % 8) * 12, y: 20 + (n % 8) * 12, width: k.w, height: k.h, capacity: 0, hourlyRate: '', pricelistId: null, lightWhere: '', stepMin: 1, minMin: 0, rotation: 0, deco: key, color: '' };
    try { const r = await tablesApi.create(body(d, plan.id)); await reload(); setIds([r.id]); setForm({ ...d, id: r.id }); setShowDecor(false); } catch (e) { fail(e); }
  };
  /** One chair per seat round the selected table; the table and its chairs end up selected together, so they move as one. */
  const addChairs = async () => {
    const tb = chosen[0]; if (!plan || ids.length !== 1 || !tb || tb.kind === 'decor' || !(tb.capacity > 0)) return;
    const cs = chairsAround(tb);
    try {
      const made = await Promise.all(cs.map((c) => tablesApi.create(body({ id: null, label: '', kind: 'decor', shape: 'rect', hourlyRate: '', pricelistId: null, lightWhere: '', stepMin: 1, minMin: 0, capacity: 0, deco: 'chair', color: '', ...c }, plan.id))));
      await reload(); setIds([tb.id, ...made.map((r: any) => r.id)]); setForm(null);
    } catch (e) { fail(e); }
  };
  const styleZone = async (b: { bgColor?: string | null; pattern?: string }) => { if (!plan) return; try { await tablesApi.stylePlan(plan.id, b); reload(); } catch (e) { fail(e); } };
  const save = async () => {
    if (!form?.id) return;
    try { await tablesApi.update(form.id, body(form)); await reload(); toast.success(t('common.success')); } catch (e) { fail(e); }
  };
  const del = async () => {
    if (!ids.length || !window.confirm(ids.length === 1 ? t('floor.deleteTable', { name: chosen[0]?.label }) : t('floor.deleteGroup', { n: ids.length }))) return;
    const res = await Promise.allSettled(ids.map((i) => tablesApi.remove(i)));
    if (res.some((r) => r.status === 'rejected')) toast.error(t('floor.inUse'));
    choose([]); reload();
  };
  const set = (p: Partial<Draft>) => setForm((s) => (s ? { ...s, ...p } : s));

  /** Changes every table of the group at once. */
  const apply = async (fn: (d: Draft, i: number, all: Draft[]) => Draft) => {
    const ds = chosen.map(toDraft); const out = ds.map(fn);
    try { await Promise.all(out.map((d) => tablesApi.update(d.id!, body(d)))); await reload(); } catch (e) { fail(e); }
  };
  const box = (d: Draft) => rotBox(d.x, d.y, d.width, d.height, d.rotation);       // what a turned table really covers
  const align = (how: 'l' | 'cx' | 'r' | 't' | 'cy' | 'b') => apply((d, _i, all) => {
    const bs = all.map(box), L = Math.min(...bs.map((b) => b.l)), R = Math.max(...bs.map((b) => b.r)), T = Math.min(...bs.map((b) => b.t)), B = Math.max(...bs.map((b) => b.b)), me = box(d);
    const dx = how === 'l' ? L - me.l : how === 'r' ? R - me.r : how === 'cx' ? (L + R) / 2 - (me.l + me.r) / 2 : 0;
    const dy = how === 't' ? T - me.t : how === 'b' ? B - me.b : how === 'cy' ? (T + B) / 2 - (me.t + me.b) / 2 : 0;
    return { ...d, x: Math.max(0, Math.round(d.x + dx)), y: Math.max(0, Math.round(d.y + dy)) };
  });
  const spread = (axis: 'x' | 'y') => {
    if (chosen.length < 3) return;
    const lo = axis === 'x' ? 'l' : 't', hi = axis === 'x' ? 'r' : 'b';
    const sorted = chosen.map(toDraft).map((d) => ({ d, b: box(d) })).sort((a, b) => a.b[lo] - b.b[lo]);
    const first = sorted[0].b, last = sorted[sorted.length - 1].b;
    const total = last[hi] - first[lo], used = sorted.reduce((n, o) => n + (o.b[hi] - o.b[lo]), 0), gap = (total - used) / (sorted.length - 1);
    let pos = first[lo]; const shift = new Map<number, number>();
    for (const o of sorted) { shift.set(o.d.id!, pos - o.b[lo]); pos += o.b[hi] - o.b[lo] + gap; }
    return apply((d) => ({ ...d, [axis]: Math.max(0, Math.round(d[axis] + shift.get(d.id!)!)) }));
  };
  const same = (what: 'width' | 'height' | 'both') => apply((d, _i, all) => ({ ...d, ...(what !== 'height' ? { width: all[0].width } : {}), ...(what !== 'width' ? { height: all[0].height } : {}) }));
  const nudge = (dx: number, dy: number) => apply((d) => ({ ...d, x: Math.max(0, d.x + dx), y: Math.max(0, d.y + dy) }));
  const copy = async () => {
    if (!plan || !chosen.length) return;
        // several copies in a row: numbers continue from the highest
    const nums = realTables.map((x) => parseInt(x.label, 10)).filter(Number.isFinite); let m = nums.length ? Math.max(...nums) : 0; let sn = realTables.filter((x) => x.kind === 'snooker').length;
    try {
      const made = await Promise.all(chosen.map((c) => { const d = toDraft(c); d.label = c.kind === 'decor' ? d.label : c.kind === 'snooker' ? `S${++sn}` : String(++m); d.x += 30; d.y += 30; return tablesApi.create(body(d, plan.id)); }));
      await reload(); choose(made.map((r: any) => r.id));
    } catch (e) { fail(e); }
  };

  // dragging: one table or the whole group with the mouse / finger / pen; an empty spot starts a rubber band
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ sx: number; sy: number; start: Record<number, { x: number; y: number }>; moved: boolean; id: number; wasIn: boolean; shift: boolean } | null>(null);
  const bandRef = useRef<{ x0: number; y0: number; add: number[] } | null>(null);
  const inCanvas = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onDown = (e: React.PointerEvent, tb: FloorTable) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const shift = e.shiftKey || e.ctrlKey || e.metaKey, wasIn = ids.includes(tb.id);
    let now = ids;
    if (shift) { now = wasIn ? ids.filter((i) => i !== tb.id) : [...ids, tb.id]; setIds(now); setForm(null); }
    else if (!wasIn) { now = [tb.id]; choose(now); }
    const start: Record<number, { x: number; y: number }> = {};
    for (const x of tables) if (now.includes(x.id) || x.id === tb.id) start[x.id] = { x: x.x, y: x.y };
    drag.current = { sx: e.clientX, sy: e.clientY, start, moved: false, id: tb.id, wasIn, shift };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved) { if (Math.hypot(dx, dy) < 5 || d.shift) return; d.moved = true; }
    const m: Record<number, { x: number; y: number }> = {};
    for (const [k, p] of Object.entries(d.start)) m[Number(k)] = { x: snap(p.x + dx), y: snap(p.y + dy) };
    setLive(m);
  };
  const onUp = async () => {
    const d = drag.current; drag.current = null; if (!d) return;
    const pos = live; setLive({});
    if (!d.moved) { if (!d.shift && d.wasIn && ids.length > 1) choose([d.id]); return; }      // a plain click on a member of the group = just that one
    const ds = tables.filter((x) => pos[x.id]).map((x) => ({ ...toDraft(x), x: pos[x.id].x, y: pos[x.id].y }));
    try { await Promise.all(ds.map((x) => tablesApi.update(x.id!, body(x)))); await reload(); setForm((f) => (f && pos[f.id!] ? { ...f, x: pos[f.id!].x, y: pos[f.id!].y } : f)); } catch (er) { fail(er); }
  };
  const bandDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = inCanvas(e), add = e.shiftKey || e.ctrlKey || e.metaKey ? ids : [];
    bandRef.current = { x0: p.x, y0: p.y, add }; setBand({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    if (!add.length) choose([]);
  };
  const bandMove = (e: React.PointerEvent) => {
    const b = bandRef.current; if (!b) return;
    const p = inCanvas(e); setBand({ x0: b.x0, y0: b.y0, x1: p.x, y1: p.y });
    const l = Math.min(b.x0, p.x), r = Math.max(b.x0, p.x), tp = Math.min(b.y0, p.y), bt = Math.max(b.y0, p.y);
    const hit = tables.filter((x) => { const q = rotBox(x.x, x.y, x.width, x.height, x.rotation); return q.l < r && q.r > l && q.t < bt && q.b > tp; }).map((x) => x.id);
    setIds(Array.from(new Set([...b.add, ...hit]))); setForm(null);
  };
  const bandUp = () => { const b = bandRef.current; bandRef.current = null; setBand(null); if (b) choose(ids); };

  // resize by the borders / corners and turn by the round handle (they turn with the table, so "east" is always the table's own right side)
  const handle = useRef<{ kind: 'size' | 'turn'; sx: number; sy: number; ox: number; oy: number; id: number; t: FloorTable; cx: number; cy: number } | null>(null);
  const hDown = (e: React.PointerEvent, tb: FloorTable, kind: 'size' | 'turn', sx = 0, sy = 0) => {
    e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const r = canvas.current!.getBoundingClientRect();
    handle.current = { kind, sx, sy, ox: e.clientX, oy: e.clientY, id: tb.id, t: tb, cx: r.left + tb.x + tb.width / 2, cy: r.top + tb.y + tb.height / 2 };
  };
  const hMove = (e: React.PointerEvent) => {
    const hd = handle.current; if (!hd) return; e.stopPropagation();
    const tb = hd.t, th = ((tb.rotation || 0) * Math.PI) / 180, c = Math.cos(th), s = Math.sin(th);
    if (hd.kind === 'turn') {
      let deg = (Math.atan2(e.clientY - hd.cy, e.clientX - hd.cx) * 180) / Math.PI + 90;
      if (!e.altKey) deg = Math.round(deg / 15) * 15;                      // 15° steps; hold Alt for any angle
      deg = ((Math.round(deg) % 360) + 360) % 360;
      setLive({ [tb.id]: { x: tb.x, y: tb.y, rotation: deg } }); return;
    }
    const dx = e.clientX - hd.ox, dy = e.clientY - hd.oy;
    const lx = dx * c + dy * s, ly = -dx * s + dy * c;                      // the mouse move in the table's own directions
    const nw = hd.sx ? Math.max(40, snap(tb.width + hd.sx * lx)) : tb.width, nh = hd.sy ? Math.max(40, snap(tb.height + hd.sy * ly)) : tb.height;
    const shx = (hd.sx * (nw - tb.width)) / 2, shy = (hd.sy * (nh - tb.height)) / 2;   // the opposite edge stays where it is
    const ncx = tb.x + tb.width / 2 + shx * c - shy * s, ncy = tb.y + tb.height / 2 + shx * s + shy * c;
    setLive({ [tb.id]: { x: Math.max(0, Math.round(ncx - nw / 2)), y: Math.max(0, Math.round(ncy - nh / 2)), width: nw, height: nh, rotation: tb.rotation || 0 } });
  };
  const hUp = async (e: React.PointerEvent) => {
    const hd = handle.current; handle.current = null; if (!hd) return; e.stopPropagation();
    const v = live[hd.id]; setLive({});
    if (!v) return;
    const d = { ...toDraft(hd.t), x: v.x, y: v.y, width: v.width ?? hd.t.width, height: v.height ?? hd.t.height, rotation: v.rotation ?? (hd.t.rotation || 0) };
    try { await tablesApi.update(hd.id, body(d)); await reload(); setForm((f) => (f && f.id === hd.id ? { ...f, x: d.x, y: d.y, width: d.width, height: d.height, rotation: d.rotation } : f)); } catch (er) { fail(er); }
  };

  // keyboard: arrows move the group by one grid step, Delete removes it, Ctrl+A selects all, Esc clears
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement; if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); choose(tables.map((x) => x.id)); return; }
      if (!ids.length) return;
      const st = e.shiftKey ? GRID * 5 : GRID;
      if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(-st, 0); } else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(st, 0); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); nudge(0, -st); } else if (e.key === 'ArrowDown') { e.preventDefault(); nudge(0, st); }
      else if (e.key === 'Delete') del(); else if (e.key === 'Escape') choose([]);
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });

  const boxes = tables.map((x) => rotBox(x.x, x.y, x.width, x.height, x.rotation));
  const w = Math.max(700, ...boxes.map((b) => b.r)) + 80;
  const h = Math.max(420, ...boxes.map((b) => b.b)) + 80;
  const input = 'w-full min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100';
  const lab = 'block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1';
  const tool = 'min-h-[40px] min-w-[40px] px-2 grid place-items-center rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700';
  const allSnooker = chosen.length > 1 && chosen.every((x) => x.kind === 'snooker');
  const [bulkSeats, setBulkSeats] = useState(''), [bulkRate, setBulkRate] = useState('');

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {plans.map((p) => (
            <button key={p.id} onClick={() => { setPlanId(p.id); choose([]); }} className={`min-h-[44px] px-4 rounded-full border text-sm font-semibold ${plan?.id === p.id ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{p.name}</button>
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
            <button onClick={() => choose(tables.map((x) => x.id))} className="min-h-[44px] px-4 rounded-xl border-2 border-dashed border-gray-400 text-sm font-semibold text-gray-700 dark:text-gray-200 ms-auto">{t('floor.selectAll')}</button>
          </div>
        )}

        {plan && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-gray-600 dark:text-gray-300 me-1 flex items-center gap-1"><Palette className="w-4 h-4" />{t('floor.zoneLook')}:</span>
            {ZONE_COLORS.map((c) => (
              <button key={c || 'none'} onClick={() => styleZone({ bgColor: c || null })} aria-label={c || t('floor.noColor')} title={c || t('floor.noColor')}
                className={`w-8 h-8 rounded-full border-2 ${(plan.bgColor || '') === c ? 'border-brand-500 ring-2 ring-brand-300' : 'border-gray-300 dark:border-gray-500'} ${c ? '' : 'bg-white dark:bg-gray-700 grid place-items-center text-gray-400 text-xs'}`} style={c ? { background: c } : undefined}>{c ? '' : '∅'}</button>
            ))}
            <input type="color" aria-label={t('floor.customColor')} value={plan.bgColor || '#ffffff'} onChange={(e) => styleZone({ bgColor: e.target.value })} className="w-8 h-8 rounded-full border border-gray-300 p-0 bg-transparent cursor-pointer" />
            <select value={plan.pattern || 'dots'} onChange={(e) => styleZone({ pattern: e.target.value })} aria-label={t('floor.pattern')} className="min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-gray-100">
              {PATTERNS.map((p) => <option key={p} value={p}>{t(`floor.pat_${p}`)}</option>)}
            </select>
            <div className="relative ms-auto">
              <button onClick={() => setShowDecor((v) => !v)} className="min-h-[44px] px-4 rounded-xl border-2 border-gray-300 dark:border-gray-600 text-sm font-bold text-gray-700 dark:text-gray-200 flex items-center gap-2"><Armchair className="w-4 h-4" />{t('floor.decor')}</button>
              {showDecor && (
                <div className="absolute z-30 end-0 mt-2 w-80 max-w-[90vw] rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 shadow-2xl p-3 space-y-2">
                  {(['seat', 'green', 'room', 'equip'] as const).map((g) => (
                    <div key={g}><div className={lab}>{t(`floor.grp_${g}`)}</div>
                      <div className="flex flex-wrap gap-2">
                        {DECOR.filter((d) => d.group === g).map((d) => (
                          <button key={d.key} onClick={() => addDecor(d.key)} className="min-h-[52px] min-w-[64px] px-2 rounded-xl border border-gray-300 dark:border-gray-600 flex flex-col items-center justify-center text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700">
                            <span className="relative block w-7 h-7"><DecorView deco={d.key} w={28} h={28} label={d.key === 'text' ? 'Aa' : ''} /></span>
                            <span className="text-[11px] mt-1">{t(`floor.d_${d.key}`)}</span>
                          </button>
                        ))}
                      </div></div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {plan ? (
          <div className="flex flex-col lg:flex-row gap-4">
            <div dir="ltr" className="flex-1 min-w-0 overflow-auto rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 max-h-[70vh]">
              <div ref={canvas} className="relative select-none" style={{ width: w, height: h, touchAction: 'none', ...zoneStyle(plan.bgColor, plan.pattern) }}
                onPointerDown={bandDown} onPointerMove={bandMove} onPointerUp={bandUp} onPointerCancel={bandUp}>
                {[...tables].sort((x, y) => Number(y.kind === 'decor') - Number(x.kind === 'decor')).map((tb) => {
                  const p = live[tb.id], on = ids.includes(tb.id), sn = tb.kind === 'snooker', dc = tb.kind === 'decor', single = on && ids.length === 1;
                  const W = p?.width ?? tb.width, H = p?.height ?? tb.height, R = p?.rotation ?? (tb.rotation || 0);
                  const dot = 'absolute w-4 h-4 rounded-full bg-white border-2 border-brand-500 shadow';
                  const hs: [string, number, number, string][] = [['nw', -1, -1, 'left-0 top-0 cursor-nwse-resize'], ['n', 0, -1, 'left-1/2 top-0 cursor-ns-resize'], ['ne', 1, -1, 'left-full top-0 cursor-nesw-resize'], ['e', 1, 0, 'left-full top-1/2 cursor-ew-resize'],
                    ['se', 1, 1, 'left-full top-full cursor-nwse-resize'], ['s', 0, 1, 'left-1/2 top-full cursor-ns-resize'], ['sw', -1, 1, 'left-0 top-full cursor-nesw-resize'], ['w', -1, 0, 'left-0 top-1/2 cursor-ew-resize']];
                  return (
                    <div key={tb.id} onPointerDown={(e) => onDown(e, tb)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
                      style={{ left: p?.x ?? tb.x, top: p?.y ?? tb.y, width: W, height: H, touchAction: 'none', transform: R ? `rotate(${R}deg)` : undefined }}
                      className={`absolute select-none cursor-move ${dc ? '' : `border-2 shadow-sm ${tb.shape === 'circle' ? 'rounded-full' : 'rounded-2xl'} ${sn ? 'bg-emerald-700 border-amber-900 text-white' : 'bg-white dark:bg-gray-800 border-gray-400 text-gray-800 dark:text-gray-100'}`} ${on ? (dc ? 'outline outline-2 outline-offset-2 outline-brand-500 rounded' : 'ring-4 ring-brand-400 ring-offset-1') : ''}`}>
                      {dc ? <DecorView deco={tb.deco} color={tb.color} label={on && form?.id === tb.id ? form.label : tb.label} w={W} h={H} /> : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none" style={{ transform: R ? `rotate(${-R}deg)` : undefined }}>
                          <span className="text-lg font-extrabold leading-none">{sn ? '🎱 ' : ''}{on && form?.id === tb.id ? form.label : tb.label}</span>
                          <span className="text-[11px] opacity-80 mt-1">{sn ? `${tb.hourlyRate}/h${tb.lightWhere ? ' 💡' : ''}` : `👤 ${tb.capacity}`}</span>
                        </div>)}
                      {single && (<>
                        {hs.map(([k, sx, sy, pos]) => (
                          <div key={k} className={`${dot} ${pos} -translate-x-1/2 -translate-y-1/2`} style={{ touchAction: 'none' }} aria-label={t('floor.resize')}
                            onPointerDown={(e) => hDown(e, tb, 'size', sx, sy)} onPointerMove={hMove} onPointerUp={hUp} onPointerCancel={hUp} />
                        ))}
                        <div className="absolute left-1/2 -top-9 -translate-x-1/2 w-px h-5 bg-brand-500 pointer-events-none" />
                        <div className={`${dot} left-1/2 -top-[44px] -translate-x-1/2 !w-5 !h-5 !bg-brand-500 !border-white cursor-grab grid place-items-center`} style={{ touchAction: 'none' }} aria-label={t('floor.turn')}
                          onPointerDown={(e) => hDown(e, tb, 'turn')} onPointerMove={hMove} onPointerUp={hUp} onPointerCancel={hUp}><RotateCw className="w-3 h-3 text-white" /></div>
                      </>)}
                    </div>
                  );
                })}
                {band && <div className="absolute border-2 border-brand-500 bg-brand-500/10 pointer-events-none" style={{ left: Math.min(band.x0, band.x1), top: Math.min(band.y0, band.y1), width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0) }} />}
              </div>
            </div>

            <div className="lg:w-80 flex-shrink-0 rounded-xl border border-gray-200 dark:border-gray-700 p-4 space-y-3 self-start">
              {ids.length === 0 && <p className="text-sm text-gray-400">{t('floor.hint')}</p>}
              {ids.length > 1 && (<>
                <div className="font-bold text-gray-900 dark:text-gray-100">{t('floor.group', { n: ids.length })}</div>
                <div><div className={lab}>{t('floor.align')}</div>
                  <div className="flex flex-wrap gap-2">
                    <button className={tool} aria-label={t('floor.alignL')} onClick={() => align('l')}><AlignStartVertical className="w-5 h-5" /></button>
                    <button className={tool} aria-label={t('floor.alignCX')} onClick={() => align('cx')}><AlignCenterVertical className="w-5 h-5" /></button>
                    <button className={tool} aria-label={t('floor.alignR')} onClick={() => align('r')}><AlignEndVertical className="w-5 h-5" /></button>
                    <button className={tool} aria-label={t('floor.alignT')} onClick={() => align('t')}><AlignStartHorizontal className="w-5 h-5" /></button>
                    <button className={tool} aria-label={t('floor.alignCY')} onClick={() => align('cy')}><AlignCenterHorizontal className="w-5 h-5" /></button>
                    <button className={tool} aria-label={t('floor.alignB')} onClick={() => align('b')}><AlignEndHorizontal className="w-5 h-5" /></button>
                  </div></div>
                <div><div className={lab}>{t('floor.spread')}</div>
                  <div className="flex flex-wrap gap-2">
                    <button className={tool} aria-label={t('floor.spreadH')} disabled={ids.length < 3} onClick={() => spread('x')}><StretchHorizontal className="w-5 h-5" /></button>
                    <button className={tool} aria-label={t('floor.spreadV')} disabled={ids.length < 3} onClick={() => spread('y')}><StretchVertical className="w-5 h-5" /></button>
                    <button className={`${tool} gap-1 text-sm`} onClick={() => same('both')}><Maximize2 className="w-4 h-4" />{t('floor.sameSize')}</button>
                  </div></div>
                <div className="grid grid-cols-2 gap-2">
                  {chosen.every((x) => x.kind !== 'decor') && <div><label className={lab}>{t('floor.seats')}</label><div className="flex gap-1"><NumInput integer className={input} min={0} value={bulkSeats} onChange={(e) => setBulkSeats(e.target.value)} /><button className={tool} disabled={bulkSeats === ''} onClick={() => apply((d) => ({ ...d, capacity: Number(bulkSeats) }))}>✓</button></div></div>}
                  {allSnooker && <div><label className={lab}>{t('floor.rate')}</label><div className="flex gap-1"><NumInput className={input} min={0} step="0.5" value={bulkRate} onChange={(e) => setBulkRate(e.target.value)} /><button className={tool} disabled={!(Number(bulkRate) > 0)} onClick={() => apply((d) => ({ ...d, hourlyRate: bulkRate }))}>✓</button></div></div>}
                </div>
                {chosen.every((x) => x.kind === 'regular') && <div className="flex gap-2">
                  {(['rect', 'circle'] as const).map((s) => <button key={s} className={`${tool} flex-1 text-sm`} onClick={() => apply((d) => ({ ...d, shape: s }))}>{t(s === 'rect' ? 'floor.shapeRect' : 'floor.shapeCircle')}</button>)}
                </div>}
                <div className="text-xs text-gray-400">{t('floor.groupHelp')}</div>
                <div className="flex gap-2 pt-1">
                  <button onClick={copy} className="flex-1 min-h-[44px] rounded-xl border-2 border-gray-300 dark:border-gray-600 font-bold text-gray-800 dark:text-gray-100 flex items-center justify-center gap-2"><Copy className="w-4 h-4" />{t('floor.copy')}</button>
                  <button onClick={del} aria-label={t('common.delete')} className="min-h-[44px] min-w-[44px] grid place-items-center rounded-xl border-2 border-red-500 text-red-600"><Trash2 className="w-5 h-5" /></button>
                </div>
              </>)}
              {form && ids.length === 1 && form.kind === 'decor' && (<>
                <div className="font-bold text-gray-900 dark:text-gray-100">{t(`floor.d_${form.deco}`)}</div>
                {(form.deco === 'text' || form.deco === 'bar' || form.deco === 'stage') && <div><label className={lab}>{t('floor.text')}</label><input className={input} value={form.label} maxLength={50} onChange={(e) => set({ label: e.target.value })} /></div>}
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={lab}>{t('floor.width')}</label><NumInput integer className={input} min={10} step={2} value={form.width} onChange={(e) => set({ width: Number(e.target.value) })} /></div>
                  <div><label className={lab}>{t('floor.height')}</label><NumInput integer className={input} min={10} step={2} value={form.height} onChange={(e) => set({ height: Number(e.target.value) })} /></div>
                  <div><label className={lab}>{t('floor.angle')}</label><NumInput integer className={input} min={0} max={359} step={15} value={form.rotation} onChange={(e) => set({ rotation: ((Math.round(Number(e.target.value)) % 360) + 360) % 360 })} /></div>
                  <div><label className={lab}>{t('floor.color')}</label><input type="color" className="w-full min-h-[40px] rounded-lg border border-gray-300 dark:border-gray-600 p-1 bg-transparent" value={form.color || decorOf(form.deco)?.color || '#888888'} onChange={(e) => set({ color: e.target.value })} /></div>
                </div>
                <button type="button" onClick={() => set({ rotation: (form.rotation + 90) % 360 })} className="min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-sm flex items-center gap-1 text-gray-700 dark:text-gray-200"><RotateCw className="w-4 h-4" />{t('floor.rotate')}</button>
                <div className="flex gap-2 pt-1">
                  <button onClick={save} className="flex-1 min-h-[44px] rounded-xl bg-brand-500 text-white font-bold flex items-center justify-center gap-2"><Save className="w-4 h-4" />{t('common.save')}</button>
                  <button onClick={copy} aria-label={t('floor.copy')} className="min-h-[44px] min-w-[44px] grid place-items-center rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200"><Copy className="w-5 h-5" /></button>
                  <button onClick={del} aria-label={t('common.delete')} className="min-h-[44px] min-w-[44px] grid place-items-center rounded-xl border-2 border-red-500 text-red-600"><Trash2 className="w-5 h-5" /></button>
                </div>
              </>)}
              {form && ids.length === 1 && form.kind !== 'decor' && (<>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={lab}>{t('floor.label')}</label><input className={input} value={form.label} maxLength={50} onChange={(e) => set({ label: e.target.value })} /></div>
                  <div><label className={lab}>{t('floor.seats')}</label><NumInput integer className={input} min={0} value={form.capacity} onChange={(e) => set({ capacity: Number(e.target.value) })} /></div>
                  <div><label className={lab}>{t('floor.width')}</label><NumInput integer className={input} min={40} step={10} value={form.width} onChange={(e) => set({ width: Number(e.target.value) })} /></div>
                  <div><label className={lab}>{t('floor.height')}</label><NumInput integer className={input} min={40} step={10} value={form.height} onChange={(e) => set({ height: Number(e.target.value) })} /></div>
                  <div className="col-span-2"><label className={lab}>{t('floor.angle')}</label><NumInput integer className={input} min={0} max={359} step={15} value={form.rotation} onChange={(e) => set({ rotation: ((Math.round(Number(e.target.value)) % 360) + 360) % 360 })} /></div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => set({ rotation: (form.rotation + 90) % 360 })} className="min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-sm flex items-center gap-1 text-gray-700 dark:text-gray-200"><RotateCw className="w-4 h-4" />{t('floor.rotate')}</button>
                  {form.kind === 'regular' && (['rect', 'circle'] as const).map((s) => (
                    <button key={s} type="button" onClick={() => set({ shape: s })} className={`min-h-[40px] px-3 rounded-lg border text-sm ${form.shape === s ? 'bg-gray-900 text-white border-gray-900 dark:bg-gray-100 dark:text-gray-900' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{t(s === 'rect' ? 'floor.shapeRect' : 'floor.shapeCircle')}</button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-200 min-h-[40px]">
                  <input type="checkbox" className="w-5 h-5" checked={form.kind === 'snooker'} onChange={(e) => set({ kind: e.target.checked ? 'snooker' : 'regular', shape: 'rect', hourlyRate: e.target.checked && !form.hourlyRate ? '60' : form.hourlyRate })} />
                  🎱 {t('floor.isSnooker')}
                </label>
                {form.kind === 'snooker' && (
                  <div className="space-y-3 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 p-3">
                    <div><label className={lab}>{t('floor.priceList')}</label>
                      <select className={input} value={form.pricelistId ?? ''} onChange={(e) => set({ pricelistId: e.target.value ? Number(e.target.value) : null })}>
                        <option value="">{t('floor.flatRate')}</option>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
                    <div><label className={lab}>{form.pricelistId ? t('floor.rateOutside') : t('floor.rate')}</label><NumInput className={input} min={0} step="0.5" inputMode="decimal" value={form.hourlyRate} onChange={(e) => set({ hourlyRate: e.target.value })} /></div>
                    <div><label className={lab}><Lightbulb className="w-3.5 h-3.5 inline me-1" />{t('floor.lightWhere')}</label><input className={input} dir="ltr" inputMode="numeric" placeholder="51" value={form.lightWhere} onChange={(e) => set({ lightWhere: e.target.value.replace(/[^\d#]/g, '') })} /></div>
                    <div><label className={lab}>{t('floor.minimum')}</label><NumInput integer className={input} min={0} value={form.minMin} onChange={(e) => set({ minMin: Number(e.target.value) })} /></div>
                    {form.lightWhere && (
                      <div className="flex gap-2">
                        {[true, false].map((on) => (
                          <button key={String(on)} type="button" onClick={async () => { try { const r = await snookerApi.testLight(form.lightWhere, on); r.ok ? toast.success(t('floor.lightSent')) : toast.error(r.error || t('common.error')); } catch { toast.error(t('floor.lightSetup')); } }}
                            className="flex-1 min-h-[40px] rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-300 text-sm font-semibold">{on ? `💡 ${t('floor.lightOn')}` : t('floor.lightOff')}</button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex gap-2 pt-1">
                  <button onClick={save} className="flex-1 min-h-[44px] rounded-xl bg-brand-500 text-white font-bold flex items-center justify-center gap-2"><Save className="w-4 h-4" />{t('common.save')}</button>
                  <button onClick={copy} aria-label={t('floor.copy')} className="min-h-[44px] min-w-[44px] grid place-items-center rounded-xl border-2 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200"><Copy className="w-5 h-5" /></button>
                  <button onClick={del} aria-label={t('common.delete')} className="min-h-[44px] min-w-[44px] grid place-items-center rounded-xl border-2 border-red-500 text-red-600"><Trash2 className="w-5 h-5" /></button>
                </div>
                <button onClick={addChairs} className="w-full min-h-[44px] rounded-xl border-2 border-dashed border-gray-400 text-gray-700 dark:text-gray-200 font-semibold flex items-center justify-center gap-2"><Armchair className="w-4 h-4" />{t('floor.addChairs', { n: form.capacity })}</button>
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
        <div><label className={lab}>{t('floor.port')}</label><NumInput integer className={input} dir="ltr" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} /></div>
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
