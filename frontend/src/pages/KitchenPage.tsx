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
  const open = tickets.filter((x) => !x.doneAt), finished = tickets.filter((x) => x.doneAt);

  const names = (list: Opt[] | null) => (list || []).map((o) => localName(o, lng));

  const Card = ({ k }: { k: any }) => {
    const oldN = names(k.oldChoices), newN = names(k.newChoices);
    const removed = oldN.filter((n) => !newN.includes(n)), added = newN.filter((n) => !oldN.includes(n));
    const kept = newN.filter((n) => oldN.includes(n));
    return (
      <div className={`rounded-2xl border-2 bg-white dark:bg-gray-800 p-4 space-y-3 ${k.doneAt ? 'opacity-50 border-gray-200 dark:border-gray-700' : k.kind === 'cancel' ? 'border-red-400' : k.kind === 'change' ? 'border-amber-400' : 'border-green-500'}`}>
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase ${KIND[k.kind]}`}>{t(`kitchen.${k.kind}`)}</span>
          <span className="font-bold text-gray-900 dark:text-gray-100">{k.tableLabel ? `${t('kitchen.table')} ${k.tableLabel}` : `#${k.orderNumber}`}</span>
          <span className="text-xs text-gray-500 dark:text-gray-400 ms-auto">{minutesAgo(k.createdAt)} {t('kitchen.min')}</span>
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
      <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{t('nav.kitchen')} <span className="text-base font-normal text-gray-400">({open.length})</span></h1>
      {!open.length && <p className="text-center text-gray-400 py-16 text-lg">{t('kitchen.empty')}</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{open.map((k) => <Card key={k.id} k={k} />)}</div>
      {finished.length > 0 && (
        <>
          <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">{t('kitchen.recent')}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{finished.map((k) => <Card key={k.id} k={k} />)}</div>
        </>
      )}
    </main>
  );
}
