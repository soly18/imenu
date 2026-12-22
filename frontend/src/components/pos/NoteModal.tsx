import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { quickNotesApi } from '@/api';

const parts = (v: string) => v.split(/\s*[,،]\s*/).map((x) => x.trim()).filter(Boolean);
/** a quick phrase taps on when it is not in the remark yet, and off when it is */
const toggle = (v: string, q: string) => { const p = parts(v); return (p.includes(q) ? p.filter((x) => x !== q) : [...p, q]).join(', '); };

/** A remark on a dish in the order ("no onion", "well done"): free text, or a tap on a saved quick remark. It goes to the kitchen ticket with the dish. */
export default function NoteModal({ name, initial, sent, onClose, onOk }: {
  name: string; initial: string; sent: boolean; onClose: () => void; onOk: (note: string) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async (text: string) => { setBusy(true); try { await onOk(text); onClose(); } catch { setBusy(false); } };
  const { data: mine } = useQuery({ queryKey: ['quick-notes'], queryFn: quickNotesApi.get, staleTime: 60_000 });
  const quick = mine ?? (t('note.quick', { returnObjects: true }) as unknown as string[]);
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-[60] p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-sm p-4 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('note.title')}>
        <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 truncate">📝 {t('note.title')} · {name}</h2>
        <textarea autoFocus rows={2} maxLength={200} value={v} onChange={(e) => setV(e.target.value)} placeholder={t('note.placeholder')}
          className="mt-2 w-full border rounded-xl px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 border-gray-300 dark:border-gray-600" />
        {Array.isArray(quick) && <div className="mt-2 flex flex-wrap gap-1.5">
          {quick.map((q) => { const on = parts(v).includes(q);
            return <button key={q} type="button" aria-pressed={on} onClick={() => setV((x) => toggle(x, q))}
              className={`px-2.5 min-h-[34px] rounded-full border text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-200 font-semibold' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{q}</button>; })}
        </div>}
        {sent && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{t('note.resend')}</p>}
        <div className="grid grid-cols-3 gap-2 mt-3">
          <button type="button" onClick={onClose} className="min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">{t('common.cancel')}</button>
          <button type="button" disabled={busy || !initial} onClick={() => save('')} className="min-h-[44px] rounded-xl border border-red-300 text-red-600 font-semibold disabled:opacity-40">{t('note.clear')}</button>
          <button type="button" disabled={busy} onClick={() => save(v)} className="min-h-[44px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
        </div>
      </div>
    </div>
  );
}
