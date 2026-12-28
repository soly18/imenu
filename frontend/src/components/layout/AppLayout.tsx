import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, Calculator, Smartphone, Armchair, ShoppingCart, ClipboardList, Search, Receipt, ShieldCheck, DatabaseZap, Settings, CookingPot, Power, Ellipsis, X, Users, Bike, type LucideIcon } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useQuery } from '@tanstack/react-query';
import { useLicenceStore } from '@/store/licenceStore';
import { authApi, adminApi } from '@/api';
import { ScreenKbToggle } from '@/components/common/ScreenKeyboard';
import ThemeSwitcher from '@/components/common/ThemeSwitcher';
import PrintPreview from '@/components/common/PrintPreview';
import { keypadOn, setKeypad } from '@/components/common/NumInput';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { employee, logout } = useAuthStore();

  const handleLogout = async () => {
    try { await authApi.logout(); } catch {}
    logout();
    navigate('/login');
    toast.success(t('nav.logout'));
  };

  const isAdmin = employee?.role === 'admin';
  const { data: sum } = useQuery({ queryKey: ['admin-summary'], queryFn: adminApi.summary, enabled: isAdmin, refetchInterval: 15_000 });
  const isManager = employee?.role === 'admin' || employee?.role === 'manager';
  const feats = useLicenceStore((s) => s.features);
  const allNav: { to: string; label: string; icon: LucideIcon; badge?: number }[] = [
    { to: '/dashboard', label: t('nav.dashboard'), icon: LayoutDashboard },
    { to: '/tables',    label: t('nav.tables'),    icon: Armchair },
    { to: '/pos',       label: t('nav.pos'),       icon: ShoppingCart },
    { to: '/orders',    label: t('nav.orders'),    icon: ClipboardList },
    { to: '/search',    label: t('nav.search'),    icon: Search },
    { to: '/delivery',  label: t('nav.delivery'),  icon: Bike },
    { to: '/customers', label: t('nav.customers'), icon: Users },
    ...(isManager || employee?.role === 'kitchen' ? [{ to: '/kitchen', label: t('nav.kitchen'), icon: CookingPot }] : []),
    ...(isManager || employee?.role === 'cashier' ? [{ to: '/reports', label: t('nav.reports'), icon: Receipt }] : []),
    ...(isAdmin ? [{ to: '/admin', label: t('nav.admin'), icon: ShieldCheck, badge: sum?.pendingDevices }] : []),
    ...(isAdmin ? [{ to: '/migration', label: t('nav.migration'), icon: DatabaseZap }] : []),
    { to: '/backoffice', label: t('nav.backoffice'), icon: Settings },
  ];
  const navItems = allNav.filter((i) => feats[i.to.slice(1)] !== false);   // modules the supplier switched off disappear
  // narrow screens (handhelds): four everyday tabs + "More", and the top bar's controls move into a profile sheet
  const [more, setMore] = useState(false), [me, setMe] = useState(false);
  const MAIN = ['/tables', '/pos', '/orders', '/search'];
  const mainItems = navItems.filter((i) => MAIN.includes(i.to)), moreItems = navItems.filter((i) => !MAIN.includes(i.to));
  const moreBadge = moreItems.reduce((n, i) => n + (i.badge || 0), 0), moreActive = moreItems.some((i) => location.pathname.startsWith(i.to));
  const tab = (active: boolean) => `px-1 py-1 rounded-xl font-medium transition-colors flex flex-col items-center justify-center whitespace-nowrap flex-1 min-w-0 min-h-[52px] ${active ? 'bg-brand-500 text-white' : 'text-gray-300'}`;

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip">
      {/* Top nav */}
      <header className="h-14 bg-gray-900 dark:bg-gray-950 dark:border-b dark:border-gray-800 text-white flex items-center px-3 md:px-4 gap-2 md:gap-4 shadow-lg z-40 sticky top-0">
        <div className="font-bold text-brand-400 text-lg md:me-4">
          iMenu<span className="text-white">25</span>
        </div>

        <nav className="hidden md:flex gap-1 overflow-x-auto md:flex-1 md:min-w-0">
          {navItems.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={`px-2 2xl:px-3 py-1 rounded-lg font-medium transition-colors flex flex-col 2xl:flex-row items-center justify-center gap-0 2xl:gap-2 whitespace-nowrap flex-shrink-0 min-w-[56px] ${
                location.pathname.startsWith(item.to)
                  ? 'bg-brand-500 text-white'
                  : 'text-gray-300 hover:bg-gray-800'
              }`}
            >
              <span className="leading-none relative"><item.icon className="w-6 h-6 2xl:w-5 2xl:h-5" strokeWidth={1.75} aria-hidden="true" />{!!item.badge && <span className="absolute -top-1 -end-2 bg-red-600 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center">{item.badge}</span>}</span>
              <span className="text-[10px] 2xl:text-sm leading-tight">{item.label}</span>
            </Link>
          ))}
        </nav>

        <div className="hidden md:flex items-center gap-2 md:gap-3 ms-auto flex-shrink-0">
          <ThemeSwitcher compact />
          <PrintPreview />
          {window.self === window.top && <Link to="/simulator" title="Device simulator" aria-label="Device simulator" className="w-9 h-9 rounded-lg flex items-center justify-center border bg-gray-800 border-gray-700 text-gray-400"><Smartphone className="w-5 h-5" /></Link>}
          <button type="button" onClick={() => { setKeypad(!keypadOn()); window.location.reload(); }} title={t('keypad.toggle')} aria-label={t('keypad.toggle')} aria-pressed={keypadOn()}
            className={`w-9 h-9 rounded-lg flex items-center justify-center border ${keypadOn() ? 'bg-brand-500 border-brand-500 text-white' : 'bg-gray-800 border-gray-700 text-gray-400'}`}><Calculator className="w-5 h-5" /></button>
          <ScreenKbToggle />
          {/* Language picker */}
          <select
            value={i18n.language}
            onChange={(e) => i18n.changeLanguage(e.target.value)}
            className="bg-gray-800 text-gray-300 text-xs rounded-lg px-1 md:px-2 py-1 border border-gray-700 max-w-[78px] md:max-w-none"
          >
            <option value="he">עברית</option>
            <option value="en">English</option>
            <option value="ar">العربية</option>
            <option value="ru">Русский</option>
          </select>

          {/* Employee */}
          {employee && (
            <span className="flex items-center gap-2 bg-gray-800 rounded-full ps-1 md:pe-3 pe-1 py-1 whitespace-nowrap" title={t(`roles.${employee.role}`)}>
              <span className="w-7 h-7 rounded-full bg-brand-500 text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                {(employee.firstName[0] || '') + (employee.lastName?.[0] || '')}
              </span>
              <span className="hidden md:inline text-sm text-white font-medium truncate max-w-[9rem]">
                {employee.firstName} {employee.lastName}
              </span>
              <span className="text-[10px] uppercase tracking-wide text-brand-300 hidden 2xl:inline">
                {t(`roles.${employee.role}`)}
              </span>
            </span>
          )}

          <button
            onClick={handleLogout}
            className="text-gray-400 hover:text-white text-sm px-2 md:px-3 py-1.5 min-h-[40px] rounded-lg hover:bg-gray-800 transition-colors"
          >
            <Power className="md:hidden w-5 h-5" strokeWidth={1.75} aria-label={t('nav.logout')} /><span className="hidden md:inline">{t('nav.logout')}</span>
          </button>
        </div>
        {employee && (
          <button type="button" onClick={() => setMe(true)} aria-label={t('nav.menu')} className="md:hidden ms-auto flex items-center gap-2 bg-gray-800 rounded-full ps-1 pe-3 py-1 min-h-[44px]">
            <span className="w-8 h-8 rounded-full bg-brand-500 text-white text-xs font-bold flex items-center justify-center">{(employee.firstName[0] || '') + (employee.lastName?.[0] || '')}</span>
            <Ellipsis className="w-5 h-5 text-gray-300" />
          </button>
        )}
      </header>

      {/* Bottom bar on narrow screens */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 pb-[env(safe-area-inset-bottom)] box-content bg-gray-900 dark:bg-gray-950 border-t border-gray-800 flex gap-1 px-1 items-center">
        {mainItems.map((item) => (
          <Link key={item.to} to={item.to} className={tab(location.pathname.startsWith(item.to))}>
            <item.icon className="w-6 h-6" strokeWidth={1.75} aria-hidden="true" /><span className="text-[11px] leading-tight truncate max-w-full">{item.label}</span>
          </Link>
        ))}
        <button type="button" onClick={() => setMore(true)} className={tab(moreActive)}>
          <span className="relative"><Ellipsis className="w-6 h-6" strokeWidth={1.75} />{moreBadge > 0 && <span className="absolute -top-1 -end-2 bg-red-600 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center">{moreBadge}</span>}</span>
          <span className="text-[11px] leading-tight">{t('nav.more')}</span>
        </button>
      </nav>

      {more && (
        <div className="md:hidden fixed inset-0 z-50 bg-black/50 flex items-end" onClick={() => setMore(false)}>
          <div className="bg-white dark:bg-gray-800 w-full rounded-t-3xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-2 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center"><h3 className="font-bold text-gray-900 dark:text-gray-100">{t('nav.more')}</h3><button type="button" onClick={() => setMore(false)} className="w-11 h-11 rounded-xl text-gray-500 flex items-center justify-center" aria-label={t('common.cancel')}><X className="w-5 h-5" /></button></div>
            <div className="grid grid-cols-3 gap-2">
              {moreItems.map((item) => (
                <Link key={item.to} to={item.to} onClick={() => setMore(false)} className={`relative min-h-[84px] rounded-2xl flex flex-col items-center justify-center gap-1 text-sm font-medium ${location.pathname.startsWith(item.to) ? 'bg-brand-500 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100'}`}>
                  <item.icon className="w-7 h-7" strokeWidth={1.75} />{item.label}
                  {!!item.badge && <span className="absolute top-1 end-2 bg-red-600 text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center">{item.badge}</span>}
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {me && employee && (
        <div className="md:hidden fixed inset-0 z-50 bg-black/50 flex items-end" onClick={() => setMe(false)}>
          <div className="bg-white dark:bg-gray-800 w-full rounded-t-3xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center"><div><div className="font-bold text-gray-900 dark:text-gray-100">{employee.firstName} {employee.lastName}</div><div className="text-xs text-gray-500">{t(`roles.${employee.role}`)}</div></div>
              <button type="button" onClick={() => setMe(false)} className="w-11 h-11 rounded-xl text-gray-500 flex items-center justify-center" aria-label={t('common.cancel')}><X className="w-5 h-5" /></button></div>
            <div className="grid grid-cols-4 gap-2">
              {[['he', 'עברית'], ['en', 'English'], ['ar', 'العربية'], ['ru', 'Русский']].map(([c, n]) => (
                <button key={c} type="button" onClick={() => i18n.changeLanguage(c)} aria-pressed={i18n.language.startsWith(c)}
                  className={`min-h-[48px] rounded-xl text-sm font-semibold ${i18n.language.startsWith(c) ? 'bg-brand-500 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100'}`}>{n}</button>
              ))}
            </div>
            <div className="flex items-center gap-3 bg-gray-900 rounded-2xl p-2 justify-center"><ThemeSwitcher compact /><PrintPreview />
              <button type="button" onClick={() => { setKeypad(!keypadOn()); window.location.reload(); }} aria-label={t('keypad.toggle')} aria-pressed={keypadOn()}
                className={`w-9 h-9 rounded-lg flex items-center justify-center border ${keypadOn() ? 'bg-brand-500 border-brand-500 text-white' : 'bg-gray-800 border-gray-700 text-gray-400'}`}><Calculator className="w-5 h-5" /></button><ScreenKbToggle /></div>
            <button type="button" onClick={handleLogout} className="w-full min-h-[52px] rounded-2xl bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-300 font-semibold flex items-center justify-center gap-2"><Power className="w-5 h-5" />{t('nav.logout')}</button>
          </div>
        </div>
      )}

      {/* Page content */}
      <main className="flex-1 pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
    </div>
  );
}
