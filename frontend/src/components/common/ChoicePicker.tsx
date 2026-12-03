import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { localName } from '@/utils/localName';
import MenuThumb from './MenuThumb';

/** Option picker shown on the POS when an item has option groups (mandatory / max-allowed rules apply). */
export default function ChoicePicker({ item, groups, initial, confirmLabel, onCancel, onConfirm }: {
  item: any; groups: any[]; initial?: number[]; confirmLabel?: string; onCancel: () => void; onConfirm: (optionIds: number[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const [sel, setSel] = useState<Record<number, number[]>>(() => {
    const m: Record<number, number[]> = {};
    for (const g of groups) { const own = g.options.filter((o: any) => initial?.includes(o.id)).map((o: any) => o.id); if (own.length) m[g.id] = own; }
    return m;
  });     // groupId -> chosen option ids

  const toggle = (g: any, id: number) => setSel((s) => {
    const cur = s[g.id] || [];
    if (cur.includes(id)) return { ...s, [g.id]: cur.filter((x) => x !== id) };
    if (g.maxAllowed === 1) return { ...s, [g.id]: [id] };                       // single choice: tapping another switches
    if (g.maxAllowed > 1 && cur.length >= g.maxAllowed) return s;               // limit reached
    return { ...s, [g.id]: [...cur, id] };
  });

  const missing = groups.filter((g) => g.isMandatory && !(sel[g.id]?.length));
  const all = groups.flatMap((g) => g.options);
  const chosen = Object.values(sel).flat();
  const extra = chosen.reduce((n, id) => n + Number(all.find((o: any) => o.id === id)?.extraPrice || 0), 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center" onClick={onCancel}>
      <div className="bg-white dark:bg-gray-800 w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 space-y-5" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{localName(item, i18n.language)}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">₪{(Number(item.price ?? item.unitPrice) + extra).toFixed(2)}</p>
        </div>

        {groups.map((g) => {
          const n = sel[g.id]?.length || 0;
          return (
            <section key={g.id}>
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-semibold text-gray-900 dark:text-gray-100">{localName(g, i18n.language)}</h3>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {g.isMandatory ? t('choices.required') : t('choices.optional')}
                  {g.maxAllowed > 0 && ` · ${n}/${g.maxAllowed}`}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {g.options.map((o: any) => {
                  const on = !!sel[g.id]?.includes(o.id);
                  return (
                    <button key={o.id} type="button" onClick={() => toggle(g, o.id)} aria-pressed={on}
                      className={`min-h-[52px] px-3 py-1.5 rounded-xl border text-start flex items-center gap-2 ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-200 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>
                      {(o.imageUrl || o.icon) && <MenuThumb imageUrl={o.imageUrl} icon={o.icon} className="w-10 h-10" iconClass="w-5 h-5" />}
                      <span className={`w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 ${on ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-500'}`}>
                        {on && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                      </span>
                      <span className="flex-1 text-sm leading-tight">{localName(o, i18n.language)}</span>
                      {Number(o.extraPrice) > 0 && <span className="text-xs text-gray-500 dark:text-gray-400">+₪{Number(o.extraPrice).toFixed(2)}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}

        <div className="flex gap-2 pt-1">
          <button onClick={onCancel} className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('common.cancel')}</button>
          <button onClick={() => onConfirm(chosen)} disabled={missing.length > 0}
            className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-40">
            {missing.length ? t('choices.pickRequired', { name: localName(missing[0], i18n.language) }) : (confirmLabel || t('choices.add'))}
          </button>
        </div>
      </div>
    </div>
  );
}
