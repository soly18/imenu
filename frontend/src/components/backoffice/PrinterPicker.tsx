import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { printersApi } from '@/api';

/** Chips: which print functions (Kitchen, Bar…) something belongs to. Which printers a function prints on is set per terminal in Printers. */
export default function PrinterPicker({ value, onChange, followLabel }: { value: number[]; onChange: (v: number[]) => void; followLabel?: string }) {
  const { t } = useTranslation();
  const { data: printers = [] } = useQuery({ queryKey: ['print-functions'], queryFn: () => printersApi.functions() });
  if (printers.length < 2) return null;     // only one station: nothing to choose
  return (
    <div>
      <span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('printers.printOn')}</span>
      <div className="flex flex-wrap gap-2">
        {printers.map((p) => {
          const on = value.includes(p.id);
          return <button key={p.id} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== p.id) : [...value, p.id])}
            className={`min-h-[36px] px-3 rounded-full border text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{p.name}</button>;
        })}
      </div>
      {value.length === 0 && <p className="text-xs text-gray-400 mt-1">{followLabel || t('printers.defaultHint')}</p>}
    </div>
  );
}
export const parseIds = (v: any): number[] => (Array.isArray(v) ? v : String(v || '').split(',').filter(Boolean).map(Number));
