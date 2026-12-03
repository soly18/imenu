import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, X, Loader2 } from 'lucide-react';
import { menuApi } from '@/api';

type Src = { id: string; label: string; kind: 'photo' | 'icon'; site: string; needsKey: string | null; available: boolean };
type Hit = { id: string; title: string; thumb: string; url: string; creator: string | null; license: string | null };

/** Pick a picture from the web: search by words, or paste an address. The server downloads it; the caller gets a data URL. */
export default function WebImagePicker({ initialQuery = '', onClose, onPick }: { initialQuery?: string; onClose: () => void; onPick: (dataUrl: string) => Promise<void> | void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState(initialQuery);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [taking, setTaking] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sources, setSources] = useState<Src[]>([]);
  const [src, setSrc] = useState<string>(() => { try { return localStorage.getItem('webImgSource') || 'openverse'; } catch { return 'openverse'; } });
  const cur = sources.find((x) => x.id === src);

  const isUrl = /^https?:\/\//i.test(q.trim());
  const search = async () => {
    if (!q.trim() || isUrl) return;
    setBusy(true); setErr(null);
    try { setHits(await menuApi.webSearch(q.trim(), src)); } catch (e: any) { setHits([]); setErr(t(e?.response?.data?.code === 'NO_KEY' ? 'webImages.needKeyShort' : 'webImages.searchFailed')); } finally { setBusy(false); }
  };
  useEffect(() => { menuApi.webSources().then(setSources).catch(() => {}); }, []);
  useEffect(() => { try { localStorage.setItem('webImgSource', src); } catch { /* ignore */ } if (q.trim() && !isUrl) search(); /* eslint-disable-next-line */ }, [src]);

  const take = async (url: string) => {
    setTaking(url); setErr(null);
    try { const { dataUrl } = await menuApi.webFetch(url); await onPick(dataUrl); onClose(); }
    catch (e: any) { setErr(t(`webImages.err.${e?.response?.data?.code || 'FETCH_FAILED'}`, { defaultValue: t('webImages.err.FETCH_FAILED') })); }
    finally { setTaking(null); }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="bg-white dark:bg-gray-800 w-full sm:max-w-3xl max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-gray-900 dark:text-gray-100">{t('webImages.title')}</h3>
          <button type="button" onClick={onClose} aria-label={t('common.cancel')} className="w-10 h-10 flex items-center justify-center"><X className="w-5 h-5" /></button>
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); isUrl ? take(q.trim()) : search(); }}>
          <input autoFocus className="flex-1 min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3" dir="auto"
            placeholder={t('webImages.placeholder')} value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="submit" disabled={busy || !!taking || !q.trim() || (!isUrl && cur?.available === false)} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2 disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" strokeWidth={2} />} {isUrl ? t('webImages.use') : t('webImages.search')}
          </button>
        </form>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('webImages.sources')}>
          {sources.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={src === x.id} onClick={() => setSrc(x.id)}
              className={`min-h-[40px] px-3 rounded-full text-sm border ${src === x.id ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'} ${x.available ? '' : 'opacity-60'}`}>
              {x.label}{x.kind === 'icon' ? ' ✦' : ''}{!x.available ? ' 🔑' : ''}
            </button>
          ))}
        </div>
        {cur && !cur.available && <p className="text-sm text-amber-700 dark:text-amber-400">{t('webImages.needKey', { key: cur.needsKey, site: cur.site })}</p>}
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('webImages.help')}</p>
        {err && <p className="text-sm text-red-600 dark:text-red-400">{err}</p>}
        {hits && !hits.length && !err && <p className="text-sm text-gray-500 py-6 text-center">{t('webImages.none')}</p>}
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {hits?.map((h) => (
            <button key={h.id} type="button" disabled={!!taking} onClick={() => take(h.url)} title={`${h.title}${h.creator ? ' · ' + h.creator : ''}${h.license ? ' · ' + h.license : ''}`}
              className="relative rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700 aspect-square bg-gray-100 dark:bg-gray-900 hover:border-brand-500 disabled:opacity-60">
              <img src={h.thumb} alt={h.title} loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-contain bg-white" />
              {h.license && <span className="absolute bottom-0 inset-x-0 text-[10px] bg-black/60 text-white px-1 py-0.5 truncate">{h.license}</span>}
              {taking === h.url && <span className="absolute inset-0 bg-black/40 flex items-center justify-center"><Loader2 className="w-6 h-6 text-white animate-spin" /></span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
