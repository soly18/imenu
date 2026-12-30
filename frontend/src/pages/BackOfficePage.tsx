import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import SnookerPricelists from '@/components/backoffice/SnookerPricelists';
import FloorEditor from '@/components/backoffice/FloorEditor';
import MenuEditor from '@/components/backoffice/MenuEditor';
import ZOpenOrdersSetting from '@/components/backoffice/ZOpenOrdersSetting';
import CoursesSettings from '@/components/backoffice/CoursesSettings';
import InventoryEditor from '@/components/backoffice/InventoryEditor';
import ModulesSettings from '@/components/backoffice/ModulesSettings';
import { modulesApi } from '@/api';
import { useQuery } from '@tanstack/react-query';
import TipSettingsEditor from '@/components/backoffice/TipSettingsEditor';
import PrintersEditor from '@/components/backoffice/PrintersEditor';
import CardTerminalsEditor from '@/components/backoffice/CardTerminalsEditor';
import DeliveryEditor from '@/components/backoffice/DeliveryEditor';
import GiftsEditor from '@/components/backoffice/GiftsEditor';
import DocumentsEditor from '@/components/backoffice/DocumentsEditor';
import DiscountsEditor from '@/components/backoffice/DiscountsEditor';
import EmployeesEditor from '@/components/backoffice/EmployeesEditor';
import ChoiceGroupsEditor from '@/components/backoffice/ChoiceGroupsEditor';
import { UtensilsCrossed, FolderOpen, ListPlus, Users, Armchair, Tag, BarChart3, User, Printer, CreditCard, Bike, Gift, FileText, Settings, Package, type LucideIcon } from 'lucide-react';

const SECTIONS: { key: string; icon: LucideIcon }[] = [
  { key: 'items',     icon: UtensilsCrossed },
  { key: 'groups',    icon: FolderOpen },
  { key: 'options',   icon: ListPlus },
  { key: 'employees', icon: Users },
  { key: 'tables',    icon: Armchair },
  { key: 'discounts', icon: Tag },
  { key: 'reports',   icon: BarChart3 },
  { key: 'members',   icon: User },
  { key: 'printers',  icon: Printer },
  { key: 'cardTerminals', icon: CreditCard },
  { key: 'delivery',  icon: Bike },
  { key: 'gifts',     icon: Gift },
  { key: 'documents', icon: FileText },
  { key: 'inventory', icon: Package },
  { key: 'settings',  icon: Settings },
];

export default function BackOfficePage() {
  const { t } = useTranslation();
  const [active, setActive] = useState<string>('items');
  const [tab, setTab] = useState<'plan' | 'prices'>('plan');
  const mods = useQuery({ queryKey: ['modules'], queryFn: modulesApi.get, retry: false });
  const sections = SECTIONS.filter((s) => s.key !== 'inventory' || mods.data?.inventory);

  return (
    <div className="flex flex-col md:flex-row h-[calc(100dvh-112px)] md:h-[calc(100dvh-56px)]">
      {/* Sidebar */}
      <nav className="md:w-52 flex-shrink-0 bg-gray-900 text-white flex flex-row md:flex-col py-2 md:py-4 gap-1 overflow-x-auto md:overflow-x-visible md:overflow-y-auto">
        {sections.map((s) => (
          <button
            key={s.key}
            onClick={() => setActive(s.key)}
            className={`flex items-center gap-2 md:gap-3 px-3 md:px-4 py-3 text-sm font-medium transition-colors rounded-lg mx-1 md:mx-2 flex-shrink-0 whitespace-nowrap ${
              active === s.key
                ? 'bg-brand-500 text-white'
                : 'text-gray-300 hover:bg-gray-800'
            }`}
          >
            <s.icon className="w-5 h-5 flex-shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t(`backoffice.${s.key}`)}</span>
          </button>
        ))}
      </nav>

      {/* Content area */}
      <div className="flex-1 min-w-0 p-3 md:p-6 overflow-y-auto bg-gray-50 dark:bg-gray-900">
        <h1 className="text-xl md:text-2xl font-bold text-gray-900 dark:text-gray-100 mb-3 md:mb-6">
          {t(`backoffice.${active}`)}
        </h1>
        {(active === 'items' || active === 'groups') ? <MenuEditor key={active} mode={active} /> :
        active === 'options' ? <ChoiceGroupsEditor /> :
        active === 'employees' ? <EmployeesEditor /> :
        active === 'tables' ? <><div className="flex gap-2 mb-4">{(['plan', 'prices'] as const).map((k) => <button key={k} onClick={() => setTab(k)} className={`min-h-[44px] px-5 rounded-xl font-bold ${tab === k ? 'bg-brand-500 text-white' : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border border-gray-300 dark:border-gray-600'}`}>{k === 'plan' ? t('floor.tabPlan') : `🎱 ${t('floor.tabPrices')}`}</button>)}</div>{tab === 'plan' ? <FloorEditor /> : <SnookerPricelists />}</> :
        active === 'discounts' ? <DiscountsEditor /> :
        active === 'printers' ? <PrintersEditor /> :
        active === 'cardTerminals' ? <CardTerminalsEditor /> :
        active === 'delivery' ? <DeliveryEditor /> :
        active === 'gifts' ? <GiftsEditor /> :
        active === 'documents' ? <DocumentsEditor /> :
        active === 'inventory' ? <InventoryEditor /> :
        active === 'settings' ? <><ModulesSettings /><CoursesSettings /><ZOpenOrdersSetting /><TipSettingsEditor /></> :
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-8 text-center text-gray-400">
          <div className="mb-4 flex justify-center">
            {(() => { const Ic = SECTIONS.find((s) => s.key === active)?.icon; return Ic ? <Ic className="w-14 h-14 text-gray-400 dark:text-gray-500" strokeWidth={1.25} aria-hidden="true" /> : null; })()}
          </div>
          <p className="text-lg font-medium">{t(`backoffice.${active}`)}</p>
          <p className="text-sm mt-2">{t('backoffice.comingSoon')}</p>
        </div>}
      </div>
    </div>
  );
}
