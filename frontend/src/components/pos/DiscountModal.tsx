import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { X } from 'lucide-react';
import { discountsApi, ordersApi } from '@/api';
import { useAuthStore } from '@/store/authStore';
import { localName } from '@/utils/localName';
import NumInput from '@/components/common/NumInput';

/** Discount on the whole order: ready-made discounts for everyone, any percentage / amount for managers. */
export default function DiscountModal({ orderId, itemId, itemName, hasDiscount, onClose, onDone }: { orderId: number; itemId?: number; itemName?: string; hasDiscount: boolean; onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const isManager = ['admin', 'manager'].includes(useAuthStore((s) => s.employee?.role) || '');
  const { data: presets = [] } = useQuery({ queryKey: ['discount-presets'], queryFn: () => discountsApi.list() });
  const [type, setType] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    try { await fn(); onDone(); onClose(); }
    catch (e: any) { toast.error(e?.response?.data?.code === 'MANAGER_REQUIRED' ? t('discount.managerOnly') : t('common.error')); }
    finally { setBusy(false); }
  };
  const v = parseFloat(value);
  const ok = v > 0 && (type === 'fixed' || v <= 100);
  const shown = presets.filter((p) => isManager || !p.requiresManager);

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end md:items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-sm p-6 space-y-4 max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="min-w-0"><h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">{itemId ? t('discount.itemTitle') : t('discount.title')}</h2>{itemName && <p className="text-sm text-gray-500 dark:text-gray-400 truncate">{itemName}</p>}</div>
          <button type="button" onClick={onClose} aria-label={t('common.cancel')} className="w-10 h-10 flex items-center justify-center"><X className="w-5 h-5" /></button>
        </div>
        {shown.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {shown.map((p) => (
              <button key={p.id} disabled={busy} onClick={() => run(() => (itemId ? ordersApi.setItemDiscount(orderId, itemId, { presetId: p.id }) : ordersApi.setDiscount(orderId, { presetId: p.id })))}
                className="min-h-[56px] rounded-xl border border-gray-200 dark:border-gray-600 px-2 py-2 text-sm font-semibold text-gray-800 dark:text-gray-100 hover:border-brand-500 disabled:opacity-50">
                <div className="truncate">{localName(p, i18n.language)}</div>
                <div className="text-brand-600 dark:text-brand-400">{p.type === 'percent' ? `${p.value}%` : `₪${p.value}`}</div>
              </button>
            ))}
          </div>
        )}
        {isManager && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('discount.custom')}</div>
            <div className="grid grid-cols-2 gap-2" role="group">
              {(['percent', 'fixed'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={type === k} onClick={() => setType(k)}
                  className={`min-h-[60px] rounded-2xl border-2 text-2xl font-bold active:scale-[0.98] ${type === k ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{k === 'percent' ? '%' : '₪'}</button>
              ))}
            </div>
            <div className="flex gap-2">
              <NumInput inputMode="decimal" min="0" value={value} onChange={(e) => setValue(e.target.value)} placeholder={t('discount.value')}
                className="flex-1 min-w-0 min-h-[60px] rounded-2xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-4 text-2xl" />
              <button disabled={!ok || busy} onClick={() => run(() => (itemId ? ordersApi.setItemDiscount(orderId, itemId, { type, value: v }) : ordersApi.setDiscount(orderId, { type, value: v })))} className="min-h-[60px] px-6 rounded-2xl bg-brand-500 text-white text-lg font-semibold disabled:opacity-40">{t('discount.apply')}</button>
            </div>
          </div>
        )}
        {!shown.length && !isManager && <p className="text-sm text-gray-500 text-center py-2">{t('discount.none')}</p>}
        {hasDiscount && (
          <button disabled={busy} onClick={() => run(() => (itemId ? ordersApi.removeItemDiscount(orderId, itemId) : ordersApi.removeDiscount(orderId)))} className="w-full min-h-[44px] rounded-xl border border-red-300 text-red-600 dark:text-red-400 font-semibold disabled:opacity-50">{t('discount.remove')}</button>
        )}
      </div>
    </div>
  );
}
