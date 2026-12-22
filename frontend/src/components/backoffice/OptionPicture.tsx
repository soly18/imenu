import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ImagePlus, Trash2, X, Globe } from 'lucide-react';
import MenuThumb, { MENU_ICONS } from '@/components/common/MenuThumb';
import { resizeImage, resizeDataUrl } from '@/utils/resizeImage';
import WebImagePicker from './WebImagePicker';
import { mediaUrl } from '@/api/client';

export type OptPic = { imageUrl?: string | null; imageData?: string | null; removeImage?: boolean; icon?: string | null };

/** Small picture / outline icon chooser for one add-on option. */
export default function OptionPicture({ value, onChange, query = '' }: { value: OptPic; onChange: (v: OptPic) => void; query?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [web, setWeb] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const shown = value.imageData || (value.removeImage ? null : value.imageUrl) || null;

  const pick = async (f?: File) => {
    if (!f) return;
    try { onChange({ ...value, imageData: await resizeImage(f, 480), removeImage: false }); } catch { toast.error(t('menuEditor.err.BAD_IMAGE')); }
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={t('choices.picture')}
        className="w-11 h-11 rounded-xl border border-dashed border-gray-300 dark:border-gray-600 flex items-center justify-center text-gray-400 flex-shrink-0 overflow-hidden">
        {shown || value.icon
          ? (shown?.startsWith('data:')
              ? <img src={shown} alt="" className="w-full h-full object-cover" />
              : <MenuThumb imageUrl={shown} icon={value.icon} className="w-9 h-9" iconClass="w-5 h-5" />)
          : <ImagePlus className="w-5 h-5" strokeWidth={1.75} />}
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
          <div className="bg-white dark:bg-gray-800 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900 dark:text-gray-100">{t('choices.picture')}</h3>
              <button type="button" onClick={() => setOpen(false)} aria-label={t('common.cancel')} className="w-10 h-10 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <div className="flex items-center gap-3">
              {shown ? <img src={shown.startsWith('data:') ? shown : mediaUrl(shown)} alt="" className="w-20 h-20 object-cover menu-photo" /> : <MenuThumb icon={value.icon} className="w-20 h-20" iconClass="w-9 h-9" />}
              <div className="flex flex-col gap-2">
                <button type="button" onClick={() => file.current?.click()} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2"><ImagePlus className="w-4 h-4" /> {t('menuEditor.photo')}</button>
                <button type="button" onClick={() => setWeb(true)} className="min-h-[40px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 flex items-center gap-2"><Globe className="w-4 h-4" /> {t('webImages.button')}</button>
                {shown && <button type="button" onClick={() => onChange({ ...value, imageData: null, removeImage: true })} className="min-h-[40px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-red-600 flex items-center gap-2"><Trash2 className="w-4 h-4" /> {t('menuEditor.removePhoto')}</button>}
              </div>
              <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            <div>
              <span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('menuEditor.icon')}</span>
              <div className="grid grid-cols-8 gap-1.5">
                {Object.entries(MENU_ICONS).map(([k, Ic]) => (
                  <button key={k} type="button" aria-pressed={value.icon === k} onClick={() => onChange({ ...value, icon: value.icon === k ? null : k })}
                    className={`h-10 rounded-lg flex items-center justify-center border ${value.icon === k ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-600' : 'border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>
                    <Ic className="w-5 h-5" strokeWidth={1.75} />
                  </button>
                ))}
              </div>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="w-full min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold">OK</button>
          </div>
        </div>
      )}
      {web && <WebImagePicker initialQuery={query} onClose={() => setWeb(false)} onPick={async (raw) => { const r = await resizeDataUrl(raw, 480); onChange({ ...value, imageData: r.dataUrl, removeImage: false }); }} />}
    </>
  );
}
