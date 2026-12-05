import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus } from 'lucide-react';
import { printersApi, type Printer } from '@/api';

const field = 'w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const label = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';

/** Bon printers / KDS stations: each one is a tab on the KDS screen; items and add-ons choose which stations get their bon. */
export default function PrintersEditor() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<any | null>(null);
  const { data: list = [] } = useQuery({ queryKey: ['printers', 'all'], queryFn: () => printersApi.list(true) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['printers'] }); qc.invalidateQueries({ queryKey: ['printers', 'all'] }); qc.invalidateQueries({ queryKey: ['kitchen-printers'] }); };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: edit.name, kind: edit.kind, address: edit.kind === 'network' ? edit.address : null, isDefault: !!edit.isDefault, isActive: edit.isActive !== false, sortOrder: Number(edit.sortOrder) || 0 };
      return edit.id ? printersApi.update(edit.id, body) : printersApi.create(body);
    },
    onSuccess: () => { setEdit(null); refresh(); },
    onError: () => toast.error(t('common.error')),
  });

  return (
    <div className="space-y-4 max-w-2xl">
      <button onClick={() => setEdit({ kind: 'kds', isActive: true, name: '' })} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2">
        <Plus className="w-5 h-5" strokeWidth={2} /> {t('printers.add')}
      </button>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('printers.help')}</p>
      <div className="space-y-2">
        {list.map((p: Printer) => (
          <button key={p.id} onClick={() => setEdit({ ...p })} className={`w-full text-start bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 flex items-center gap-3 ${p.isActive ? '' : 'opacity-50'}`}>
            <span className="flex-1 font-semibold text-gray-900 dark:text-gray-100">{p.name}{p.address ? <span className="text-xs font-normal text-gray-400" dir="ltr"> · {p.address}</span> : null}</span>
            {p.isDefault && <span className="text-xs px-2 py-1 rounded-full bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">{t('printers.default')}</span>}
            <span className="text-xs px-2 py-1 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">{t(`printers.kind.${p.kind}`)}</span>
          </button>
        ))}
      </div>
      {edit && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={() => setEdit(null)}>
          <div className="bg-white dark:bg-gray-800 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-gray-900 dark:text-gray-100">{edit.id ? t('printers.edit') : t('printers.add')}</h3>
            <div><label className={label}>{t('printers.name')}</label><input className={field} dir="auto" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder={t('printers.namePlaceholder')} /></div>
            <div className="flex gap-2">
              {(['kds', 'network'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={edit.kind === k} onClick={() => setEdit({ ...edit, kind: k })}
                  className={`flex-1 min-h-[44px] rounded-xl border font-semibold ${edit.kind === k ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(`printers.kind.${k}`)}</button>
              ))}
            </div>
            {edit.kind === 'network' && <div><label className={label}>{t('printers.address')}</label><input className={field} dir="ltr" placeholder="192.168.1.50:9100" value={edit.address || ''} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /><p className="text-xs text-gray-400 mt-1">{t('printers.addressHelp')}</p></div>}
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={!!edit.isDefault} onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} /> {t('printers.default')} <span className="text-xs text-gray-400">({t('printers.defaultHelp')})</span></label>
            <label className="flex items-center gap-2 min-h-[44px] text-gray-800 dark:text-gray-100"><input type="checkbox" className="w-5 h-5" checked={edit.isActive !== false} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> {t('menuEditor.visible')}</label>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setEdit(null)} className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('common.cancel')}</button>
              <button onClick={() => save.mutate()} disabled={!edit.name?.trim() || save.isPending} className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
