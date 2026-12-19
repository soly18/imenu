import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { quickNotesApi } from '@/api';

const inp = 'min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const btn = 'min-h-[44px] min-w-[44px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 disabled:opacity-30';

/** The quick remark phrases of the POS (the buttons in the remark window of an order line). */
export default function QuickNotesEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data, isSuccess } = useQuery({ queryKey: ['quick-notes'], queryFn: quickNotesApi.get });
  const defaults = t('note.quick', { returnObjects: true }) as unknown as string[];
  const [rows, setRows] = useState<string[]>([]);
  const [nu, setNu] = useState('');
  useEffect(() => { if (isSuccess) setRows(data ?? defaults); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [data, isSuccess]);
  const save = useMutation({
    mutationFn: (v: string[] | null) => quickNotesApi.save(v),
    onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['quick-notes'] }); }, onError: () => toast.error(t('common.error')),
  });
  const clean = rows.map((x) => x.trim()).filter(Boolean);
  const dirty = JSON.stringify(clean) !== JSON.stringify(data ?? defaults);
  const move = (i: number, d: number) => setRows((p) => { const n = [...p]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const add = () => { const v = nu.trim(); if (v) { setRows((p) => [...p, v]); setNu(''); } };
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-xl">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('note.editorTitle')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('note.editorHelp')}</p>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex gap-1.5">
            <input className={`${inp} flex-1 min-w-0`} value={r} maxLength={40} onChange={(e) => setRows((p) => p.map((x, k) => (k === i ? e.target.value : x)))} />
            <button type="button" className={btn} disabled={i === 0} onClick={() => move(i, -1)} aria-label="up">↑</button>
            <button type="button" className={btn} disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="down">↓</button>
            <button type="button" className={`${btn} text-red-600`} onClick={() => setRows((p) => p.filter((_, k) => k !== i))} aria-label={t('common.delete')}>🗑</button>
          </div>
        ))}
        <div className="flex gap-1.5">
          <input className={`${inp} flex-1 min-w-0`} value={nu} maxLength={40} placeholder={t('note.newPhrase')} onChange={(e) => setNu(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
          <button type="button" className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50" disabled={!nu.trim()} onClick={add}>{t('note.addPhrase')}</button>
        </div>
      </div>
      <div className="flex gap-2 pt-1">
        <button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate(clean)} className="min-h-[44px] px-5 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
        <button type="button" disabled={save.isPending || data == null} onClick={() => save.mutate(null)} className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 disabled:opacity-40">{t('note.defaults')}</button>
      </div>
    </div>
  );
}
