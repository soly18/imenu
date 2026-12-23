import { groupedChoices } from '@/utils/pizza';
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Undo2 } from 'lucide-react';
import { kitchenApi } from '@/api';
import { localName } from '@/utils/localName';
import NumInput from '@/components/common/NumInput';

const COLORS = ['#059669', '#0d9488', '#2563eb', '#7c3aed', '#f59e0b', '#ea580c', '#dc2626', '#db2777', '#475569'];
const DEFAULT_CFG = { t1: 6, t2: 12, c: ['#059669', '#f59e0b', '#dc2626'], pulse: true };
type Cfg = typeof DEFAULT_CFG;
const loadCfg = (): Cfg => { try { const j = JSON.parse(localStorage.getItem('kdsCfg') || 'null'); if (j && Array.isArray(j.c) && j.c.length === 3) return { ...DEFAULT_CFG, ...j }; } catch { /* ignore */ } return DEFAULT_CFG; };
const darkText = (hex: string) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150; };

type Opt = { namePrimary: string; nameSecondary?: string | null; nameAr?: string | null; nameRu?: string | null };
const lastTap: Record<string, number> = {};   // header double-tap detection (survives the 1-second re-render)

/** One press is enough: a mouse acts on the button going down (so nothing in between can swallow the click), a finger or pen on the normal click so swiping the row still scrolls it. */
function once(fn: () => void) {
  let mouseDone = false;
  return {
    onPointerDown: (e: React.PointerEvent) => { if (e.pointerType === 'mouse' && e.button === 0) { mouseDone = true; fn(); } },
    onClick: () => { if (mouseDone) { mouseDone = false; return; } fn(); },
  };
}

/** Date and time the bon was created (24 h), e.g. 21/12 11:07 — the minutes counter alone does not say when it was. */
function stamp(iso: string, lng: string) { return new Date(iso).toLocaleString(lng === 'en' ? 'en-GB' : lng, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); }

function minutesAgo(iso: string) { return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); }

/** Kitchen / bar screen: what to prepare, what changed (old add-ons crossed out, new ones highlighted), what was cancelled. */
export default function KitchenPage() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const lng = i18n.language;
  const { data: tickets = [] } = useQuery<any[]>({ queryKey: ['kitchen'], queryFn: kitchenApi.tickets, refetchInterval: 4000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['kitchen'] });
  const done = useMutation({ mutationFn: (id: number) => kitchenApi.done(id), onSuccess: refresh });
  const undo = useMutation({ mutationFn: (id: number) => kitchenApi.undo(id), onSuccess: refresh });
  const reprint = useMutation({ mutationFn: (id: number) => kitchenApi.reprint(id), onSuccess: (r) => { refresh(); if (r.status === 'printed') toast.success(t('kitchen.reprinted')); else toast.error(r.error || t('common.error')); }, onError: () => toast.error(t('common.error')) });
  const { data: printers = [] } = useQuery<any[]>({ queryKey: ['kitchen-printers'], queryFn: kitchenApi.printers, refetchInterval: 8000 });
  const [tab, setTab] = useState<string>(() => { try { return localStorage.getItem('kdsTab') || 'all'; } catch { return 'all'; } });
  const pick = (v: string) => { setTab(v); try { localStorage.setItem('kdsTab', v); } catch { /* ignore */ } };
  const [grp, setGrp] = useState<string>(() => { try { return localStorage.getItem('kdsGroup') || 'all'; } catch { return 'all'; } });
  const pickGrp = (v: string) => { setGrp(v); try { localStorage.setItem('kdsGroup', v); } catch { /* ignore */ } };
  const inStation = tab === 'all' ? tickets : tickets.filter((x) => String(x.printerId) === tab);
  // item groups that have a bon on this station (the filter chips)
  const groups = Array.from(new Map(inStation.filter((x) => x.groupId).map((x) => [x.groupId, x])).values()).map((x) => ({ id: String(x.groupId), color: (x.groupColor as string | null) || null, name: localName({ namePrimary: x.groupPrimary, nameSecondary: x.groupSecondary }, lng) }));
  const grpOn = grp !== 'all' && groups.some((g) => g.id === grp) ? grp : 'all';
  const shown = grpOn === 'all' ? inStation : inStation.filter((x) => String(x.groupId) === grpOn);
  const open = shown.filter((x) => !x.doneAt), finished = shown.filter((x) => x.doneAt);
  const stationName = (id: number | null) => printers.find((p) => p.id === id)?.name;
  const openCount = (id: number | null) => tickets.filter((x) => !x.doneAt && x.printerId === id).length;

  const clearAll = useMutation({
    mutationFn: () => kitchenApi.clear(tab === 'all' ? null : Number(tab), grpOn === 'all' ? null : Number(grpOn)),
    onSuccess: () => { refresh(); toast.success(t('kitchen.cleared')); }, onError: () => toast.error(t('common.error')),
  });

  const names = (list: Opt[] | null) => groupedChoices(t, list || [], (o: any) => localName(o, lng));

  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const [scale, setScale] = useState<number>(() => { try { return Number(localStorage.getItem('kdsScale')) || 1; } catch { return 1; } });
  const bump = (d: number) => { const v = Math.min(1.6, Math.max(0.8, Math.round((scale + d) * 10) / 10)); setScale(v); try { localStorage.setItem('kdsScale', String(v)); } catch { /* ignore */ } };
  const [showRecent, setShowRecent] = useState(false);
  const [cfg, setCfgState] = useState<Cfg>(loadCfg), [cfgOpen, setCfgOpen] = useState(false);
  const setCfg = (c: Cfg) => { setCfgState(c); try { localStorage.setItem('kdsCfg', JSON.stringify(c)); } catch { /* ignore */ } };
  const clock = new Date(now).toLocaleTimeString(lng === 'en' ? 'en-GB' : lng, { hour: '2-digit', minute: '2-digit', hour12: false });

  // one TICKET per order (and station): the kitchen lines of that order together, like a paper bon rail
  type Group = { key: string; orderId: number; printerId: number | null; lines: any[]; created: number; head: any };
  const group = (list: any[]): Group[] => {
    const m = new Map<string, Group>();
    for (const k of list) {
      const key = `${k.orderId}-${k.printerId ?? 0}`;
      const g: Group = m.get(key) ?? { key, orderId: k.orderId, printerId: k.printerId, lines: [] as any[], created: Infinity, head: k };
      g.lines.push(k); g.created = Math.min(g.created, new Date(k.createdAt).getTime()); m.set(key, g);
    }
    return Array.from(m.values()).map((g) => ({ ...g, lines: g.lines.sort((a, b) => a.id - b.id) })).sort((a, b) => a.created - b.created);
  };
  const tickets2 = group(open);
  const finished2 = group(finished).reverse();
  const doneAll = async (g: Group) => { await Promise.all(g.lines.filter((l) => !l.doneAt).map((l) => kitchenApi.done(l.id))); refresh(); };
  const undoAll = async (g: Group) => { await Promise.all(g.lines.map((l) => kitchenApi.undo(l.id))); refresh(); };
  const ages = tickets2.map((g) => Math.max(0, (now - g.created) / 60000));
  const avgAge = ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0;
  // aggregate of everything still to prepare ("all-day"): quantity per item name
  const allDay = (() => { const m = new Map<string, number>(); for (const k of open) { if (k.kind === 'cancel') continue; const n = localName(k, lng); m.set(n, (m.get(n) || 0) + (Number(k.quantity) || 0)); } return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 24); })();

  const tone = (min: number) => { const lvl = min < cfg.t1 ? 0 : min < cfg.t2 ? 1 : 2; return { color: cfg.c[lvl], late: lvl === 2 }; };
  const mmss = (ms: number) => { const sec = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`; };

  const Line = ({ k }: { k: any }) => {
    const oldN = names(k.oldChoices), newN = names(k.newChoices);
    const removed = oldN.filter((n) => !newN.includes(n)), added = newN.filter((n) => !oldN.includes(n)), kept = newN.filter((n) => oldN.includes(n));
    const fin = !!k.doneAt;
    const gc: string | null = /^#[0-9a-fA-F]{6}$/.test(k.groupColor || '') ? k.groupColor : null;
    const colorKind = k.kind === 'cancel' ? 'border-red-500 bg-red-950/40' : k.kind === 'change' ? 'border-amber-400 bg-amber-950/30' : 'border-transparent';
    return (
      <div className={`border-s-4 ps-2 pe-1 py-1.5 rounded-md cursor-pointer select-none ${colorKind} ${fin ? 'opacity-40' : ''}`}
        style={gc && k.kind === 'new' ? { borderColor: gc, background: `${gc}26` } : gc ? { background: `${gc}1a` } : undefined}
        onClick={() => (fin ? undo.mutate(k.id) : done.mutate(k.id))}>
        <div className={`font-bold leading-tight ${fin || k.kind === 'cancel' ? 'line-through' : ''}`} style={{ fontSize: '1.15em' }}>
          <span className="text-cyan-300">{k.kind === 'change' && k.oldQuantity != null ? <><span className="line-through opacity-60">{k.oldQuantity}</span>→{k.quantity}</> : k.quantity}×</span> {localName(k, lng)}
          {gc && k.groupPrimary && <span className="ms-2 align-middle text-[0.55em] px-1.5 py-0.5 rounded font-semibold" style={{ background: gc, color: darkText(gc) ? '#111827' : '#fff' }}>{localName({ namePrimary: k.groupPrimary, nameSecondary: k.groupSecon }, lng)}</span>}
          {k.kind !== 'new' && <span className={`ms-2 align-middle text-[0.6em] px-1.5 py-0.5 rounded ${k.kind === 'cancel' ? 'bg-red-600' : 'bg-amber-500 text-black'}`}>{t(`kitchen.${k.kind}`)}</span>}
        </div>
        {k.kind === 'change' ? <div className="text-[0.9em] leading-snug ps-3">
          {removed.map((n) => <div key={`r${n}`} className="line-through text-red-400">− {n}</div>)}
          {added.map((n) => <div key={`a${n}`} className="font-bold text-emerald-300">+ {n}</div>)}
          {kept.map((n) => <div key={`k${n}`} className="text-slate-400">{n}</div>)}</div>
          : <div className={`text-[0.9em] leading-snug ps-3 ${k.kind === 'cancel' ? 'line-through text-red-300' : 'text-slate-300'}`}>{(k.kind === 'cancel' ? oldN : newN).map((n) => <div key={n}>{n}</div>)}</div>}
        {k.notes && <div className="text-[0.85em] ps-3 italic text-yellow-300">“{k.notes}”</div>}
        {k.printStatus === 'failed' && <button onClick={(e) => { e.stopPropagation(); reprint.mutate(k.id); }} className="mt-1 ms-3 min-h-[36px] px-3 rounded-lg bg-red-600 text-white text-[0.8em] font-semibold">{t('kitchen.printFailed')} · {t('kitchen.reprint')}</button>}
      </div>);
  };

  const Ticket = ({ g, finishedView }: { g: Group; finishedView?: boolean }) => {
    const min = (now - g.created) / 60000, c = finishedView ? { color: '#475569', late: false } : tone(min);
    const label = g.head.tableLabel ? `${t('kitchen.table')} ${g.head.tableLabel}` : `#${g.head.orderNumber}`;
    const type = g.head.orderType ? t(`an.type.${g.head.orderType}`, { defaultValue: '' }) : '';
    const fresh = !finishedView && now - g.created < 15000;
    return (
      <div className={`rounded-2xl overflow-hidden bg-slate-800 text-slate-100 shadow-lg ${fresh ? 'animate-pulse' : ''} ${finishedView ? 'opacity-70' : ''}`} style={{ boxShadow: `0 0 0 2px ${c.color}99` }}>
        <div className="px-3 py-2 flex items-center gap-2 select-none" style={{ background: c.color, color: darkText(c.color) ? '#111827' : '#fff' }}
          onClick={() => { const t0 = Date.now(); if (t0 - (lastTap[g.key] || 0) < 450) { finishedView ? undoAll(g) : doneAll(g); lastTap[g.key] = 0; } else lastTap[g.key] = t0; }}>
          <div className="min-w-0 flex-1"><div className="font-extrabold leading-none truncate" style={{ fontSize: '1.4em' }}>{label}</div>
            <div className="text-[0.75em] opacity-90 mt-0.5 truncate">{[type, tab === 'all' ? stationName(g.printerId) : '', g.head.tableLabel ? `#${g.head.orderNumber}` : ''].filter(Boolean).join(' · ')}</div></div>
          <div className="text-end"><div className={`font-mono font-extrabold tabular-nums leading-none ${!finishedView && c.late && cfg.pulse ? 'animate-pulse' : ''}`} style={{ fontSize: '1.5em' }} dir="ltr">{finishedView ? stamp(new Date(g.created).toISOString(), lng).slice(-5) : mmss(now - g.created)}</div>
            <div className="text-[0.7em] opacity-90" dir="ltr">{stamp(new Date(g.created).toISOString(), lng).slice(-5)}</div></div>
        </div>
        <div className="p-2 space-y-1.5">{g.lines.map((k) => <Line key={k.id} k={k} />)}</div>
        <button onClick={() => (finishedView ? undoAll(g) : doneAll(g))} className={`w-full min-h-[48px] font-bold flex items-center justify-center gap-2 ${finishedView ? 'bg-slate-700 text-slate-200' : 'bg-white/10 hover:bg-white/20 text-emerald-300'}`}>
          {finishedView ? <><Undo2 className="w-4 h-4" /> {t('kitchen.undo')}</> : <><Check className="w-5 h-5" strokeWidth={3} /> {t('kitchen.done')}</>}</button>
      </div>);
  };

  const chipBase = 'min-h-[44px] px-4 rounded-xl font-bold whitespace-nowrap border-2 ';
  return (
    <main className="min-h-[calc(100dvh-4rem)] bg-slate-900 text-slate-100 p-3 space-y-3" style={{ fontSize: `${scale}rem` }}>
      <div className="flex items-center gap-3 flex-wrap" style={{ fontSize: '1rem' }}>
        <h1 className="text-xl font-extrabold">{t('nav.kitchen')}</h1>
        <span className="px-3 py-1 rounded-full bg-slate-700 font-bold tabular-nums">{tickets2.length}</span>
        <span className="text-sm text-slate-400">{t('kitchen.avg')} <b className="text-slate-200 tabular-nums" dir="ltr">{avgAge} {t('kitchen.min')}</b></span>
        <span className="ms-auto flex items-center gap-2">
          <button type="button" className="min-h-[44px] px-3 rounded-xl bg-slate-700 font-bold" onClick={() => setCfgOpen(true)}>🎨 {t('kitchen.settings')}</button>
          <button type="button" className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-700 font-bold" onClick={() => bump(-0.1)}>A−</button>
          <button type="button" className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-700 font-bold text-lg" onClick={() => bump(0.1)}>A+</button>
          {open.length > 0 && <button type="button" disabled={clearAll.isPending} onClick={() => { if (window.confirm(t('kitchen.clearConfirm', { n: open.length }))) clearAll.mutate(); }} className="min-h-[44px] px-4 rounded-xl border-2 border-red-500 text-red-400 font-bold disabled:opacity-50">{t('kitchen.clearAll')}</button>}
          <span className="font-mono text-2xl font-bold tabular-nums" dir="ltr">{clock}</span>
        </span>
      </div>
      {cfgOpen && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-3" onClick={() => setCfgOpen(false)} style={{ fontSize: '1rem' }}>
          <div className="bg-slate-800 text-slate-100 rounded-3xl w-full max-w-lg max-h-[94dvh] overflow-y-auto p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold">🎨 {t('kitchen.settings')}</h2>
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-2xl bg-slate-900 p-3 space-y-2">
                <div className="flex items-center gap-3">
                  <span className="px-3 py-1 rounded-lg font-bold" style={{ background: cfg.c[i], color: darkText(cfg.c[i]) ? '#111827' : '#fff' }}>{t(`kitchen.lvl${i}`)}</span>
                  {i === 0 && <span className="text-sm text-slate-300 flex items-center gap-2">{t('kitchen.upTo')} <NumInput dir="ltr" inputMode="numeric" className="w-20 min-h-[44px] px-2 rounded-xl bg-slate-700 text-center" value={String(cfg.t1)} onChange={(e) => { const v = Math.max(1, Math.min(120, Number(e.target.value.replace(/\D/g, '')) || 1)); setCfg({ ...cfg, t1: v, t2: Math.max(cfg.t2, v + 1) }); }} /></span>}
                  {i === 1 && <span className="text-sm text-slate-300 flex items-center gap-2">{t('kitchen.upTo')} <NumInput dir="ltr" inputMode="numeric" className="w-20 min-h-[44px] px-2 rounded-xl bg-slate-700 text-center" value={String(cfg.t2)} onChange={(e) => { const v = Math.max(cfg.t1 + 1, Math.min(240, Number(e.target.value.replace(/\D/g, '')) || 1)); setCfg({ ...cfg, t2: v }); }} /></span>}
                  {i === 2 && <span className="text-sm text-slate-300" dir="ltr">&gt; {cfg.t2} {t('kitchen.min')}</span>}
                </div>
                <div className="flex flex-wrap gap-2">{COLORS.map((col) => <button key={col} type="button" aria-label={col} className={`w-11 h-11 rounded-xl border-4 ${cfg.c[i] === col ? 'border-white' : 'border-transparent'}`} style={{ background: col }} onClick={() => setCfg({ ...cfg, c: cfg.c.map((x, j) => (j === i ? col : x)) })} />)}</div>
              </div>))}
            <label className="flex items-center gap-2 min-h-[44px] font-semibold"><input type="checkbox" className="w-5 h-5" checked={cfg.pulse} onChange={(e) => setCfg({ ...cfg, pulse: e.target.checked })} /> {t('kitchen.pulse')}</label>
            <div className="flex gap-2">
              <button type="button" className="flex-1 min-h-[48px] rounded-xl bg-cyan-500 text-slate-900 font-bold" onClick={() => setCfgOpen(false)}>{t('kitchen.close')}</button>
              <button type="button" className="min-h-[48px] px-4 rounded-xl border border-slate-500 font-semibold" onClick={() => setCfg(DEFAULT_CFG)}>{t('kitchen.reset')}</button>
            </div>
          </div>
        </div>)}
      {printers.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" style={{ fontSize: '1rem' }}>
          {[{ id: 'all', name: t('kitchen.all'), n: tickets.filter((x) => !x.doneAt).length }, ...printers.map((p) => ({ id: String(p.id), name: p.name, n: openCount(p.id) }))].map((x) => (
            <button key={x.id} role="tab" aria-selected={tab === x.id} {...once(() => pick(x.id))}
              className={chipBase + (tab === x.id ? 'bg-cyan-500 border-cyan-500 text-slate-900' : 'border-slate-600 text-slate-100')}>
              {x.name}{x.n > 0 && <span className={`ms-2 text-sm px-2 py-0.5 rounded-full ${tab === x.id ? 'bg-black/20' : 'bg-red-500 text-white'}`}>{x.n}</span>}
            </button>))}
        </div>)}
      {groups.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label={t('kitchen.allGroups')} style={{ fontSize: '1rem' }}>
          {[{ id: 'all', name: t('kitchen.allGroups'), color: null as string | null }, ...groups].map((g) => (
            <button key={g.id} role="tab" aria-selected={grpOn === g.id} {...once(() => pickGrp(g.id))}
              style={g.color && /^#[0-9a-fA-F]{6}$/.test(g.color) ? (grpOn === g.id ? { background: g.color, borderColor: g.color, color: darkText(g.color) ? '#111827' : '#fff' } : { borderColor: g.color }) : undefined}
              className={`min-h-[40px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border-2 ${g.color ? '' : grpOn === g.id ? 'bg-slate-100 border-slate-100 text-slate-900' : 'border-slate-600 text-slate-200'} ${g.color && grpOn !== g.id ? 'text-slate-100' : ''}`}>{g.name}</button>))}
        </div>)}
      {!tickets2.length && <p className="text-center text-slate-500 py-20 text-2xl">{t('kitchen.empty')}</p>}
      <div className="grid gap-3 items-start" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${Math.round(270 * scale)}px, 1fr))` }}>{tickets2.map((g) => <Ticket key={g.key} g={g} />)}</div>
      {tickets2.length > 0 && <p className="text-center text-xs text-slate-500" style={{ fontSize: '0.75rem' }}>{t('kitchen.tapHint')}</p>}
      {allDay.length > 0 && (
        <div className="rounded-2xl bg-slate-800 p-3" style={{ fontSize: '1rem' }}>
          <div className="text-xs font-bold text-slate-400 mb-2">{t('kitchen.allDay')}</div>
          <div className="flex flex-wrap gap-2">{allDay.map(([n, q]) => <span key={n} className="px-3 py-1.5 rounded-xl bg-slate-700 font-semibold"><b className="text-cyan-300 tabular-nums">{q}×</b> {n}</span>)}</div>
        </div>)}
      {finished.length > 0 && (
        <div style={{ fontSize: '1rem' }}>
          <button type="button" className="min-h-[44px] px-4 rounded-xl border border-slate-600 text-slate-300 text-sm font-semibold" onClick={() => setShowRecent(!showRecent)}>{showRecent ? t('kitchen.hideRecent') : t('kitchen.showRecent')} ({finished2.length})</button>
          {showRecent && <div className="mt-3"><h2 className="text-sm font-semibold text-slate-400 mb-2">{t('kitchen.recent')}</h2>
            <div className="grid gap-3 items-start" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>{finished2.map((g) => <Ticket key={g.key} g={g} finishedView />)}</div></div>}
        </div>)}
    </main>
  );
}
