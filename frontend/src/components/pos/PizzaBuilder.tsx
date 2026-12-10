import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { localName } from '@/utils/localName';
import { mediaUrl } from '@/api/client';
import { PizzaPricing, presets, partName, sliceFee, toppingKind } from '@/utils/pizza';
import PizzaPicture, { Piece, type Layer } from './PizzaPicture';

export type PizzaPick = { choiceId: number; slices: number[] };

/**
 * Builds a pizza: tap slices (or Whole / halves / quarters) to choose the part, then tap add-ons to put them on that part.
 * The picture shows the add-ons spread over exactly the slices they cover; prices follow the pizza's pricing rule.
 */
export default function PizzaBuilder({ item, slices: n, pricing, groups, initial, confirmLabel, onCancel, onConfirm }: {
  item: any; slices: number; pricing: PizzaPricing; groups: any[]; initial?: PizzaPick[]; confirmLabel?: string; onCancel: () => void; onConfirm: (picks: PizzaPick[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language, cur = t('common.currency');
  const all = useMemo(() => Array.from({ length: n }, (_, i) => i), [n]);
  const [applied, setApplied] = useState<Record<number, number[]>>(() => {
    const m: Record<number, number[]> = {};
    for (const p of initial || []) m[p.choiceId] = [...new Set([...(m[p.choiceId] || []), ...(p.slices?.length ? p.slices : all)])].sort((a, b) => a - b);
    return m;
  });
  const [selected, setSelected] = useState<number[]>(all);
  const opts = useMemo(() => groups.flatMap((g) => g.options.map((o: any) => ({ ...o, group: g }))), [groups]);
  const optById = (id: number) => opts.find((o: any) => o.id === id);

  const fee = (o: any, k: number) => sliceFee(pricing, Number(o.extraPrice) || 0, o.priceHalf, o.priceQuarter, n, k);
  const base = Number(item.price ?? item.unitPrice) || 0;
  const extra = Object.entries(applied).reduce((s, [id, sl]) => { const o = optById(Number(id)); return s + (o ? fee(o, sl.length) : 0); }, 0);

  const toggleSlice = (i: number) => setSelected((s) => s.length >= n ? [i] : (s.includes(i) ? (s.length > 1 ? s.filter((x) => x !== i) : s) : [...s, i].sort((a, b) => a - b)));
  const touchesAny = Object.values(applied).some((sl) => sl.some((i) => selected.includes(i)));
  const covers = (id: number) => selected.every((i) => applied[id]?.includes(i));
  const touches = (id: number) => selected.some((i) => applied[id]?.includes(i));

  const tap = (o: any, g: any) => {
    setApplied((a) => {
      const mine = a[o.id] || [];
      if (selected.every((i) => mine.includes(i))) {                      // already on this whole part: take it off
        const left = mine.filter((i) => !selected.includes(i)), next = { ...a };
        if (left.length) next[o.id] = left; else delete next[o.id];
        return next;
      }
      const next = { ...a };
      if (!mine.length) {                                                 // a new add-on for the pizza: obey the group's limits
        const inGroup = g.options.filter((x: any) => next[x.id]?.length);
        if (g.maxAllowed === 1) inGroup.forEach((x: any) => delete next[x.id]);       // single choice: tapping another one switches
        else if (g.maxAllowed > 1 && inGroup.length >= g.maxAllowed) { toast.error(t('pizza.limit', { n: g.maxAllowed, name: localName(g, lng) })); return a; }
      }
      next[o.id] = [...new Set([...mine, ...selected])].sort((x, y) => x - y);
      return next;
    });
  };

  const layers: Layer[] = Object.entries(applied).map(([id, sl]) => { const o = optById(Number(id)); return { key: String(id), kind: o ? toppingKind(o) : null, imageUrl: o?.imageUrl, slices: sl }; });
  const missing = groups.filter((g) => g.isMandatory && !g.options.some((o: any) => applied[o.id]?.length));

  // "what is where": every part with its add-ons
  const summary = useMemo(() => {
    const m = new Map<string, { slices: number[]; items: { o: any; fee: number }[] }>();
    for (const [id, sl] of Object.entries(applied)) {
      const o = optById(Number(id)); if (!o) continue;
      const key = sl.join(',');
      if (!m.has(key)) m.set(key, { slices: sl, items: [] });
      m.get(key)!.items.push({ o, fee: fee(o, sl.length) });
    }
    return [...m.values()].sort((a, b) => (b.slices.length === n ? 1 : 0) - (a.slices.length === n ? 1 : 0) || a.slices[0] - b.slices[0]);
  }, [applied, n, pricing]);                                              // eslint-disable-line react-hooks/exhaustive-deps

  const chip = (on: boolean) => `min-h-[44px] px-3 rounded-xl border text-sm font-semibold ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`;
  const sameSel = (sl: number[]) => sl.length === selected.length && sl.every((x, i) => x === selected[i]);
  const price = (v: number) => `₪${v.toFixed(2).replace(/\.00$/, '')}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center" onClick={onCancel}>
      <div className="bg-white dark:bg-gray-800 w-full sm:max-w-4xl max-h-[96dvh] flex flex-col rounded-t-3xl sm:rounded-3xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 pt-4 pb-2 flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{localName(item, lng)}</h2>
          <span className="font-bold text-brand-600 dark:text-brand-400" dir="ltr">{cur}{(base + extra).toFixed(2)}</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-3">
          {/* narrow screens (handhelds): the pizza stays on screen while the add-ons scroll underneath */}
          <div className="md:hidden sticky top-0 z-10 bg-white dark:bg-gray-800 py-1">
            <PizzaPicture n={n} layers={layers} selected={new Set(selected)} onToggle={toggleSlice} mediaUrl={mediaUrl} className="h-[30dvh] w-auto mx-auto touch-manipulation select-none" />
          </div>
          <div className="grid md:grid-cols-[minmax(250px,360px)_1fr] gap-5">
          <div className="space-y-3">
            <div className="hidden md:block"><PizzaPicture n={n} layers={layers} selected={new Set(selected)} onToggle={toggleSlice} mediaUrl={mediaUrl} className="w-full max-w-[360px] mx-auto touch-manipulation select-none" /></div>
            <p className="hidden md:block text-xs text-center text-gray-500 dark:text-gray-400">{t('pizza.tapHint')}</p>
            <div className="flex flex-wrap gap-2 justify-center">
              {presets(n).map((p) => <button key={p.key} type="button" onClick={() => setSelected(p.slices)} aria-pressed={sameSel(p.slices)} className={chip(sameSel(p.slices))}>{p.key === 'whole' ? t('pizza.whole') : t(`pizza.part.${p.key}`)}</button>)}
            </div>
            <p className="text-sm text-center font-semibold text-gray-800 dark:text-gray-100">{t('pizza.editing')}: {partName(t, selected, n)}</p>
            <div className="flex gap-2 justify-center">
              <button type="button" disabled={!Object.keys(applied).length} onClick={() => { setApplied({}); setSelected(all); }}
                className="min-h-[52px] px-3 sm:px-5 text-sm sm:text-base rounded-2xl border-2 border-red-300 dark:border-red-700 text-red-600 dark:text-red-300 font-semibold disabled:opacity-30 touch-manipulation">🧹 {t('pizza.clearAll')}</button>
              {selected.length < n && <button type="button" disabled={!touchesAny}
                onClick={() => setApplied((a) => { const next: Record<number, number[]> = {}; for (const [id, sl] of Object.entries(a)) { const left = sl.filter((i) => !selected.includes(i)); if (left.length) next[Number(id)] = left; } return next; })}
                className="min-h-[52px] px-3 sm:px-5 text-sm sm:text-base rounded-2xl border-2 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 font-semibold disabled:opacity-30 touch-manipulation">{t('pizza.clearPart')}</button>}
            </div>
          </div>

          <div className="space-y-4 min-w-0">
            {groups.map((g) => (
              <section key={g.id}>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-semibold text-gray-900 dark:text-gray-100">{localName(g, lng)}</h3>
                  <span className="text-xs text-gray-500 dark:text-gray-400">{g.isMandatory ? t('choices.required') : t('choices.optional')}{g.maxAllowed > 0 && ` · ${g.options.filter((o: any) => applied[o.id]?.length).length}/${g.maxAllowed}`}</span>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
                  {g.options.map((o: any) => {
                    const full = covers(o.id), some = !full && touches(o.id), would = fee(o, selected.length);
                    return (
                      <button key={o.id} type="button" onClick={() => tap(o, g)} aria-pressed={full}
                        className={`min-h-[56px] px-2 py-1.5 rounded-xl border text-start flex items-center gap-2 ${full ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : some ? 'border-brand-300 bg-brand-50/50 dark:bg-brand-900/10' : 'border-gray-200 dark:border-gray-600'} text-gray-800 dark:text-gray-100`}>
                        <svg viewBox="-9 -9 18 18" className="w-8 h-8 flex-shrink-0 rounded-full bg-amber-100"><Piece kind={toppingKind(o)} color="#c0392b" image={o.imageUrl ? mediaUrl(o.imageUrl) : null} /></svg>
                        <span className="flex-1 min-w-0 text-sm leading-tight">{localName(o, lng)}<span className="block text-xs text-gray-500 dark:text-gray-400">{would > 0 ? `+${price(would)}` : t('pizza.free')}</span></span>
                        <span className={`w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 ${full ? 'bg-brand-500 border-brand-500 text-white' : some ? 'border-brand-400 bg-brand-200' : 'border-gray-300 dark:border-gray-500'}`}>{full && <Check className="w-3.5 h-3.5" strokeWidth={3} />}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}

            {summary.length > 0 && (
              <section className="rounded-xl bg-gray-50 dark:bg-gray-900/40 p-3 space-y-1.5">
                <h3 className="text-xs font-bold uppercase text-gray-500 dark:text-gray-400">{t('pizza.summary')}</h3>
                {summary.map((s) => (
                  <div key={s.slices.join(',')} className="text-sm text-gray-800 dark:text-gray-100">
                    <button type="button" onClick={() => setSelected(s.slices)} className="font-semibold text-brand-700 dark:text-brand-300 underline-offset-2 hover:underline">{partName(t, s.slices, n)}</button>
                    {': '}{s.items.map((x) => `${localName(x.o, lng)}${x.fee > 0 ? ` (+${price(x.fee)})` : ''}`).join(', ')}
                  </div>
                ))}
              </section>
            )}
          </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-gray-100 dark:border-gray-700 flex items-center gap-3">
          <button type="button" onClick={onCancel} className="min-h-[52px] px-5 rounded-xl bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-semibold">{t('common.cancel')}</button>
          <button type="button" disabled={missing.length > 0}
            onClick={() => onConfirm(Object.entries(applied).map(([id, sl]) => ({ choiceId: Number(id), slices: sl })))}
            className="flex-1 min-h-[52px] rounded-xl bg-brand-500 text-white font-bold disabled:opacity-40">
            {missing.length ? `${t('choices.required')}: ${localName(missing[0], lng)}` : `${confirmLabel || t('pos.addToOrder', { defaultValue: t('common.save') })} · ${cur}${(base + extra).toFixed(2)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
