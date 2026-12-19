import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { dashboardApi, attendanceApi } from '@/api';
import { useAuthStore } from '@/store/authStore';

function KPICard({ label, value, sub, color }: { label: string; value: string | number; sub?: string; color?: string }) {
  return (
    <div className={`bg-white dark:bg-gray-800 rounded-2xl p-5 shadow-sm border border-gray-100 dark:border-gray-700 ${color || ''}`}>
      <p className="text-sm text-gray-500 dark:text-gray-400 font-medium">{label}</p>
      <p className="text-3xl font-bold text-gray-900 dark:text-gray-100 mt-1">{value}</p>
      {sub && <p className="text-xs text-gray-400 mt-1">{sub}</p>}
    </div>
  );
}

export default function DashboardPage() {
  const { t } = useTranslation();
  const employee = useAuthStore((s) => s.employee);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const { data: kpis, isLoading } = useQuery({
    queryKey: ['kpis'],
    queryFn: dashboardApi.kpis,
    refetchInterval: 30_000,
  });

  const me = useQuery({ queryKey: ['att-me'], queryFn: attendanceApi.me, refetchInterval: 60_000 });
  const punch = useMutation({
    mutationFn: (a: 'in' | 'out') => attendanceApi.mePunch(a),
    onSuccess: (r: any) => { toast.success(r.action === 'in' ? t('att.enteredOk') : t('att.exitedOk')); me.refetch(); qc.invalidateQueries({ queryKey: ['kpis'] }); },
    onError: () => { toast.error(t('common.error')); me.refetch(); },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const currency = t('common.currency');

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{t('dashboard.title')}</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">
          {employee?.firstName} {employee?.lastName} — {employee?.role}
        </p>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 mb-8">
        <KPICard
          label={t('dashboard.openTables')}
          value={`${kpis?.openTables ?? 0} / ${kpis?.totalTables ?? 0}`}
        />
        <KPICard
          label={t('dashboard.activeOrders')}
          value={kpis?.activeOrders ?? 0}
        />
        <KPICard
          label={t('dashboard.revenueToday')}
          value={`${currency}${(kpis?.revenueToday ?? 0).toFixed(0)}`}
        />
        <KPICard
          label={t('dashboard.avgCheck')}
          value={`${currency}${(kpis?.avgCheckSize ?? 0).toFixed(0)}`}
        />
        <KPICard
          label={t('dashboard.clockedIn')}
          value={kpis?.clockedInEmployees ?? 0}
        />
      </div>

      {/* My shift: only the button that fits (Enter when out, Exit when in) */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 shadow-sm border border-gray-100 dark:border-gray-700 mb-6">
        <h2 className="font-semibold text-gray-800 dark:text-gray-100 mb-1">{t('att.myShift')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">
          {me.data?.inShift && me.data.since ? t('att.inSince', { time: new Date(me.data.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) }) : t('att.notInShift')}
        </p>
        {me.data && (me.data.inShift
          ? <button onClick={() => punch.mutate('out')} disabled={punch.isPending} className="pos-btn bg-red-500 text-white px-6 hover:bg-red-600">{t('att.exitShift')}</button>
          : <button onClick={() => punch.mutate('in')} disabled={punch.isPending} className="pos-btn bg-green-500 text-white px-6 hover:bg-green-600">{t('att.enterShift')}</button>)}
      </div>

      {/* Report shortcuts (managers only) */}
      {(employee?.role === 'admin' || employee?.role === 'manager') && (
        <div className="grid grid-cols-2 gap-4">
          <button
            onClick={() => navigate('/reports')} title={t('hints.xReport')}
            className="pos-btn bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 h-16 text-base hover:bg-blue-100"
          >
            📊 {t('dashboard.xReport')}
          </button>
          <button
            onClick={() => navigate('/reports?run=z')} title={t('hints.zReport')}
            className="pos-btn bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 h-16 text-base hover:bg-purple-100"
          >
            📋 {t('dashboard.zReport')}
          </button>
        </div>
      )}
    </div>
  );
}
