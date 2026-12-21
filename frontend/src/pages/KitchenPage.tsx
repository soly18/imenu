import { groupedChoices } from '@/utils/pizza';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Undo2 } from 'lucide-react';
import { kitchenApi } from '@/api';
import { localName } from '@/utils/localName';

type Opt = { namePrimary: string; nameSecondary?: string | null; nameAr?: string | null; nameRu?: string | null };
const KIND: Record<string, string> = {
  new: 'bg-green-600 text-white',
  change: 'bg-amber-500 text-white',
  cancel: 'bg-red-600 text-white',
};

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
  const groups = Array.from(new Map(inStation.filter((x) => x.groupId).map((x) => [x.groupId, x])).values()).map((x) => ({ id: String(x.groupId), name: localName({ namePrimary: x.groupPrimary, nameSecondary: x.groupSecondary }, lng) }));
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

  const Card = ({ k }: { k: any }) => {
    const oldN = names(k.oldChoices), newN = names(k.newChoices);
    const removed = oldN.filter((n) => !newN.includes(n)), added = newN.filter((n) => !oldN.includes(n));
    const kept = newN.filter((n) => oldN.includes(n));
    return (
      <div className={`rounded-2xl border-2 bg-white dark:bg-gray-800 p-4 space-y-3 ${k.doneAt ? 'opacity-50 border-gray-200 dark:border-gray-700' : k.kind === 'cancel' ? 'border-red-400' : k.kind === 'change' ? 'border-amber-400' : 'border-green-500'}`}>
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase ${KIND[k.kind]}`}>{t(`kitchen.${k.kind}`)}</span>
          <span className="font-bold text-gray-900 dark:text-gray-100">{k.tableLabel ? `${t('kitchen.table')} ${k.tableLabel}` : `#${k.orderNumber}`}</span>
          {tab === 'all' && stationName(k.printerId) && <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">{stationName(k.printerId)}</span>}
          <span className="text-sm font-semibold text-gray-700 dark:text-gray-200 ms-auto tabular-nums" dir="ltr">{stamp(k.createdAt, lng)} <span className="text-xs font-normal text-gray-500 dark:text-gray-400">· {minutesAgo(k.createdAt)} {t('kitchen.min')}</span></span>
        </div>
        <div className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          <span className="text-brand-600 dark:text-brand-400">{k.quantity}×</span> {localName(k, lng)}
        </div>

        {k.kind === 'change' && k.oldQuantity != null && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 px-3 py-2 font-bold text-lg flex items-center gap-2">
            {t('kitchen.quantity')}: <span className="line-through opacity-60">{k.oldQuantity}</span> → {k.quantity}
            <span className={k.quantity > k.oldQuantity ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>({k.quantity > k.oldQuantity ? '+' : '−'}{Math.abs(k.quantity - k.oldQuantity)})</span>
          </div>
        )}
        {k.kind === 'change' ? (
          <div className="space-y-1 text-base">
            {removed.map((n) => <div key={`r${n}`} className="line-through text-red-600 dark:text-red-400">− {n}</div>)}
            {added.map((n) => <div key={`a${n}`} className="font-bold text-green-700 dark:text-green-400">+ {n}</div>)}
            {kept.map((n) => <div key={`k${n}`} className="text-gray-500 dark:text-gray-400">{n}</div>)}
            {!removed.length && !added.length && k.oldQuantity == null && <div className="text-gray-500">{t('kitchen.noDiff')}</div>}
          </div>
        ) : (
          <div className={`text-base ${k.kind === 'cancel' ? 'line-through text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-200'}`}>
            {(k.kind === 'cancel' ? oldN : newN).map((n) => <div key={n}>{n}</div>)}
          </div>
        )}
        {k.notes && <div className="text-sm italic text-gray-600 dark:text-gray-300">“{k.notes}”</div>}

        {k.printStatus === 'failed' && (
          <div className="rounded-xl bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-200 px-3 py-2 text-sm flex items-center gap-2">
            <span className="flex-1">{t('kitchen.printFailed')}{k.printError ? <span className="block text-xs opacity-70" dir="ltr">{k.printError}</span> : null}</span>
            <button onClick={() => reprint.mutate(k.id)} className="min-h-[40px] px-3 rounded-lg bg-red-600 text-white font-semibold">{t('kitchen.reprint')}</button>
          </div>
        )}
        {k.doneAt ? (
          <button onClick={() => undo.mutate(k.id)} className="min-h-[44px] w-full rounded-xl border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 flex items-center justify-center gap-2"><Undo2 className="w-4 h-4" /> {t('kitchen.undo')}</button>
        ) : (
          <button onClick={() => done.mutate(k.id)} className="min-h-[52px] w-full rounded-xl bg-brand-500 text-white font-bold text-lg flex items-center justify-center gap-2"><Check className="w-5 h-5" strokeWidth={3} /> {t('kitchen.done')}</button>
        )}
      </div>
    );
  };

  return (
    <main className="p-4 space-y-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{t('nav.kitchen')} <span className="text-base font-normal text-gray-400">({open.length})</span>
        {open.length > 0 && <button type="button" disabled={clearAll.isPending} onClick={() => { if (window.confirm(t('kitchen.clearConfirm', { n: open.length }))) clearAll.mutate(); }} className="ms-4 align-middle min-h-[44px] px-4 rounded-xl border-2 border-red-500 text-red-600 dark:text-red-400 text-base font-bold disabled:opacity-50">{t('kitchen.clearAll')}</button>}
      </h1>
      {printers.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist">
          {[{ id: 'all', name: t('kitchen.all'), n: tickets.filter((x) => !x.doneAt).length }, ...printers.map((p) => ({ id: String(p.id), name: p.name, n: openCount(p.id) }))].map((x) => (
            <button key={x.id} role="tab" aria-selected={tab === x.id} {...once(() => pick(x.id))}
              className={`min-h-[48px] px-5 rounded-xl font-bold whitespace-nowrap border-2 ${tab === x.id ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-200 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>
              {x.name}{x.n > 0 && <span className={`ms-2 text-sm px-2 py-0.5 rounded-full ${tab === x.id ? 'bg-white/25' : 'bg-red-500 text-white'}`}>{x.n}</span>}
            </button>
          ))}
        </div>
      )}
      {groups.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label={t('kitchen.allGroups')}>
          {[{ id: 'all', name: t('kitchen.allGroups') }, ...groups].map((g) => (
            <button key={g.id} role="tab" aria-selected={grpOn === g.id} {...once(() => pickGrp(g.id))}
              className={`min-h-[40px] px-4 rounded-full text-sm font-semibold whitespace-nowrap border ${grpOn === g.id ? 'bg-gray-800 dark:bg-gray-100 border-gray-800 dark:border-gray-100 text-white dark:text-gray-900' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{g.name}</button>
          ))}
        </div>
      )}
      {!open.length && <p className="text-center text-gray-400 py-16 text-lg">{t('kitchen.empty')}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{open.map((k) => <Card key={k.id} k={k} />)}</div>
      {finished.length > 0 && (
        <>
          <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">{t('kitchen.recent')}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{finished.map((k) => <Card key={k.id} k={k} />)}</div>
        </>
      )}
    </main>
  );
}
