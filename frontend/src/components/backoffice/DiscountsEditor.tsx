import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus } from 'lucide-react';
import { discountsApi, type DiscountPreset } from '@/api';
import { localName } from '@/utils/localName';
import NumInput from '@/components/common/NumInput';

const field = 'w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const label = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';

/** Ready-made order discounts (e.g. "Staff 20%", "Birthday 10%") that waiters can pick on the POS. */
export default function DiscountsEditor() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  const { data: list = [] } = useQuery({ queryKey: ['discount-presets', 'all'], queryFn: () => discountsApi.list(true) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['discount-presets'] }); qc.invalidateQueries({ queryKey: ['discount-presets', 'all'] }); };
  const save = useMutation({
    mutationFn: () => {
      const body = { namePrimary: edit.namePrimary, nameSecondary: edit.nameSecondary || null, type: edit.type, value: Number(edit.value), requiresManager: !!edit.requiresManager, isActive: edit.isActive !== false };
      return edit.id ? discountsApi.update(edit.id, body) : discountsApi.create(body);
    },
    onSuccess: () => { setEdit(null); refresh(); },
    onError: () => toast.error(t('common.error')),
  });
  const valid = edit && edit.namePrimary?.trim() && Number(edit.value) > 0 && (edit.type !== 'percent' || Number(edit.value) <= 100);

  return (
    <div className="space-y-4">
      <button onClick={() => setEdit({ type: 'percent', value: '', requiresManager: false, isActive: true })} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2">
        <Plus className="w-5 h-5" strokeWidth={2} /> {t('discount.newPreset')}
      </button>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('discount.presetHelp')}</p>
      <div className="space-y-2">
        {list.map((p: DiscountPreset) => (
          <button key={p.id} onClick={() => setEdit({ ...p })} className={`w-full text-start bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 flex items-center gap-3 ${p.isActive ? '' : 'opacity-50'}`}>
            <span className="flex-1 font-semibold text-gray-900 dark:text-gray-100">{localName(p, i18n.language)}</span>
            {p.requiresManager && <span className="text-xs px-2 py-1 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200">{t('discount.managerOnlyTag')}</span>}
            <span className="font-bold text-brand-600 dark:text-brand-400">{p.type === 'percent' ? `${p.value}%` : `₪${p.value}`}</span>
          </button>
        ))}
        {!list.length && <p className="text-center text-gray-400 py-8">{t('discount.noPresets')}</p>}
      </div>
      {edit && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={() => setEdit(null)}>
          <div className="bg-white dark:bg-gray-800 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-3 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-gray-900 dark:text-gray-100">{edit.id ? t('discount.editPreset') : t('discount.newPreset')}</h3>
            <div><label className={label}>{t('discount.name')}</label><input className={field} dir="auto" value={edit.namePrimary || ''} onChange={(e) => setEdit({ ...edit, namePrimary: e.target.value })} /></div>
            <div><label className={label}>{t('discount.nameSecondary')}</label><input className={field} dir="auto" value={edit.nameSecondary || ''} onChange={(e) => setEdit({ ...edit, nameSecondary: e.target.value })} /></div>
            <div className="flex gap-2">
              <div className="flex rounded-xl overflow-hidden border border-gray-300 dark:border-gray-600 self-end">
                {(['percent', 'fixed'] as const).map((k) => (
                  <button key={k} type="button" onClick={() => setEdit({ ...edit, type: k })} className={`w-12 min-h-[44px] font-bold ${edit.type === k ? 'bg-brand-500 text-white' : 'text-gray-800 dark:text-gray-100'}`}>{k === 'percent' ? '%' : '₪'}</button>
                ))}
              </div>
              <div className="flex-1"><label className={label}>{t('discount.value')}</label><NumInput inputMode="decimal" className={field} value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} /></div>
            </div>
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={!!edit.requiresManager} onChange={(e) => setEdit({ ...edit, requiresManager: e.target.checked })} /> {t('discount.managerOnlyTag')}</label>
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={edit.isActive !== false} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> {t('menuEditor.visible')}</label>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setEdit(null)} className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('common.cancel')}</button>
              <button onClick={() => save.mutate()} disabled={!valid || save.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
