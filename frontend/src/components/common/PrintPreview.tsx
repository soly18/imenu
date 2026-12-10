import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, ReceiptText, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { printPreviewApi, type PreviewMode } from '@/api';

/**
 * Dev tool in the top bar: shows the real bon (the exact bitmap sent to the thermal printer) on screen.
 * Modes: off (real printing only) · also (print and show) · only (no printer needed — just show). While it is on, every bon that
 * "prints" pops up here by itself.
 */
export default function PrintPreview() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [menu, setMenu] = useState(false);
  const [viewIds, setViewIds] = useState<number[] | null>(null);   // the bon(s) on screen: everything one send printed (several printers = several bons)
  const viewId = viewIds ? viewIds[0] : null;
  const setViewId = (id: number | null) => setViewIds(id === null ? null : [id]);
  const seen = useRef<number | null>(null);
  const status = useQuery({ queryKey: ['print-preview'], queryFn: printPreviewApi.status, refetchInterval: 2500, retry: false });
  const mode = status.data?.mode || 'off';
  const list = useQuery({ queryKey: ['print-preview-list'], queryFn: printPreviewApi.list, enabled: menu || viewId !== null, refetchInterval: viewId !== null ? 2500 : false });
  const shown = useQueries({ queries: (viewIds || []).map((id) => ({ queryKey: ['print-preview-one', id], queryFn: () => printPreviewApi.get(id), staleTime: Infinity })) });

  // a new bon appeared → show it (the first poll only remembers where we are)
  useEffect(() => {
    const id = status.data?.lastId; if (id === undefined) return;
    if (seen.current === null) { seen.current = id; return; }
    if (id > seen.current && mode !== 'off') {
      const prev = seen.current; seen.current = id;
      printPreviewApi.list().then((l) => { const ids = l.filter((b) => b.id > prev).map((b) => b.id).reverse(); setViewIds(ids.length ? ids : [id]); qc.setQueryData(['print-preview-list'], l); }).catch(() => setViewId(id));
    }
    else seen.current = Math.max(seen.current, id);
  }, [status.data?.lastId, mode, qc]);

  const setMode = async (m: PreviewMode) => { try { await printPreviewApi.setMode(m); await qc.invalidateQueries({ queryKey: ['print-preview'] }); } catch { toast.error(t('common.error')); } };
  const ids = (list.data || []).map((x) => x.id);                // newest first
  const idx = viewId !== null ? ids.indexOf(viewId) : -1;
  const nav = 'w-14 h-14 rounded-2xl bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 flex items-center justify-center disabled:opacity-30 touch-manipulation';
  const modes: { k: PreviewMode; label: string; help: string }[] = [
    { k: 'off', label: t('preview.off'), help: t('preview.offHelp') },
    { k: 'also', label: t('preview.also'), help: t('preview.alsoHelp') },
    { k: 'only', label: t('preview.only'), help: t('preview.onlyHelp') },
  ];
  if (status.isError) return null;                                 // not an admin / manager

  return (
    <>
      <button type="button" onClick={() => setMenu(true)} title={t('preview.title')} aria-label={t('preview.title')}
        className={`w-9 h-9 rounded-lg flex items-center justify-center border ${mode !== 'off' ? 'bg-amber-500 border-amber-500 text-white' : 'bg-gray-800 border-gray-700 text-gray-400'}`}><ReceiptText className="w-5 h-5" /></button>

      {menu && createPortal(
        <div className="fixed inset-0 z-[85] bg-black/50 flex items-center justify-center p-3" onClick={() => setMenu(false)}>
          <div className="bg-white dark:bg-gray-800 w-full max-w-md rounded-3xl p-4 space-y-3 max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('preview.title')}>
            <div className="flex items-center justify-between"><h3 className="font-bold text-lg text-gray-900 dark:text-gray-100">{t('preview.title')}</h3>
              <button type="button" onClick={() => setMenu(false)} className="w-11 h-11 rounded-xl text-gray-500 flex items-center justify-center" aria-label={t('common.cancel')}><X className="w-5 h-5" /></button></div>
            <div className="space-y-2">
              {modes.map((m) => (
                <button key={m.k} type="button" onClick={() => setMode(m.k)} aria-pressed={mode === m.k}
                  className={`w-full text-start rounded-2xl border p-3 min-h-[64px] touch-manipulation ${mode === m.k ? 'border-amber-500 bg-amber-50 dark:bg-amber-900/20' : 'border-gray-200 dark:border-gray-600'}`}>
                  <div className="font-semibold text-gray-900 dark:text-gray-100">{m.label}</div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">{m.help}</div>
                </button>
              ))}
            </div>
            <div className="text-sm font-semibold text-gray-600 dark:text-gray-300 pt-1">{t('preview.recent')}</div>
            <div className="space-y-1">
              {(list.data || []).length === 0 && <div className="text-sm text-gray-400 py-3 text-center">{t('preview.none')}</div>}
              {(list.data || []).map((b) => (
                <button key={b.id} type="button" onClick={() => { setMenu(false); setViewId(b.id); }}
                  className="w-full min-h-[52px] flex items-center justify-between gap-3 px-3 rounded-xl bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-100 touch-manipulation">
                  <span className="font-semibold tabular-nums">#{b.id}</span>
                  <span className="text-xs text-gray-500" dir="ltr">{b.address}</span>
                  <span className="text-sm tabular-nums"><bdi>{new Date(b.at).toLocaleTimeString(i18n.language)}</bdi></span>
                </button>
              ))}
            </div>
          </div>
        </div>, document.body)}

      {viewId !== null && createPortal(
        <div className="fixed inset-0 z-[88] bg-black/70 flex items-center justify-center p-3" onClick={() => setViewId(null)}>
          <div className="bg-gray-200 dark:bg-gray-800 w-full rounded-3xl p-3 flex flex-col max-h-[96vh]" style={{ width: Math.min(window.innerWidth - 24, 640 * Math.max(1, Math.min(2, viewIds ? viewIds.length : 1))) }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('preview.title')}>
            <div className="flex items-center justify-between gap-2 pb-2">
              <button type="button" className={nav} disabled={idx < 0 || idx + 1 >= ids.length} onClick={() => setViewId(ids[idx + 1])} aria-label={t('preview.older')}><ChevronLeft className="w-6 h-6" /></button>
              <div className="text-center text-sm font-bold text-gray-700 dark:text-gray-200">{t('preview.bon')} {viewIds!.map((i) => `#${i}`).join(' + ')}{idx >= 0 && ids.length > 1 ? ` · ${ids.length - idx}/${ids.length}` : ''}</div>
              <button type="button" className={nav} disabled={idx <= 0} onClick={() => setViewId(ids[idx - 1])} aria-label={t('preview.newer')}><ChevronRight className="w-6 h-6" /></button>
            </div>
            <div className="overflow-auto rounded-xl bg-gray-400/40 p-3 flex-1 flex gap-4 items-start justify-center">
              {shown.map((q, k) => (
                <div key={viewIds![k]} className="shrink-0 max-w-full">
                  {q.data ? (<>
                    <div className="text-center text-xs text-gray-600 dark:text-gray-300 mb-1" dir="ltr">#{q.data.id} · {q.data.address} · {new Date(q.data.at).toLocaleTimeString(i18n.language)}</div>
                    <img alt="" src={`data:image/png;base64,${q.data.png}`} width={q.data.width} className="bg-white shadow-lg h-auto max-w-full" />
                  </>) : <div className="text-center text-gray-500 py-16">{t('common.loading')}</div>}
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setViewId(null)} className="mt-2 min-h-[56px] rounded-2xl bg-brand-500 text-white font-bold text-lg">{t('preview.close')}</button>
          </div>
        </div>, document.body)}
    </>
  );
}
