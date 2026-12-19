import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { attendanceApi, type PayCat, type PayEmployee } from '@/api';
import { fmtMoney } from '@/utils/format';
import WageStatement from './WageStatement';

const CATS: PayCat[] = ['n100', 'n125', 'n150', 'r150', 'r175', 'r200'];
const pad = (n: number) => String(n).padStart(2, '0');
const hh = (h: number) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}:${pad(m % 60)}`; };
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** The month report of the employees: hours by pay category (normal, overtime, Shabbat) and the gross wage. */
export default function PayrollReport() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const [month, setMonth] = useState(() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - (new Date().getDate() <= 5 ? 1 : 0)); return d.toLocaleDateString('sv-SE').slice(0, 7); });
  const [open, setOpen] = useState<number | null>(null);
  const [stmt, setStmt] = useState<PayEmployee[] | null>(null);
  const [y, m] = month.split('-').map(Number);
  const { data, isLoading, isError } = useQuery({ queryKey: ['payroll', y, m], queryFn: () => attendanceApi.report(y, m) });
  const emps = data?.employees ?? [];
  const s = data?.settings;
  const pctOf: Record<PayCat, number> = s ? { n100: 100, n125: s.pctOt1, n150: s.pctOt2, r150: s.pctRest, r175: s.pctRestOt1, r200: s.pctRestOt2 } : { n100: 100, n125: 125, n150: 150, r150: 150, r175: 175, r200: 200 };
  const tot = CATS.reduce((a, c) => ({ ...a, [c]: emps.reduce((x, e) => x + e.cats[c], 0) }), {} as Record<PayCat, number>);
  const totHours = emps.reduce((x, e) => x + e.hours, 0), totGross = emps.reduce((x, e) => x + (e.gross ?? 0), 0);
  const flagged = emps.reduce((x, e) => x + e.openShifts + e.autoClosed, 0), missing = emps.filter((e) => e.noRate).length;
  const money = (v: number | null) => (v == null ? '—' : fmtMoney(v, lng));

  const csv = () => {
    const head = [t('emp.name'), t('pay.days'), t('pay.totalHours'), ...CATS.map((c) => `${pctOf[c]}%${c[0] === 'r' ? ' ' + t('pay.shabbatShort') : ''}`), t('emp.hourlyRate'), t('pay.gross')];
    const lines = emps.map((e) => [e.name, e.days, e.hours, ...CATS.map((c) => e.cats[c]), e.hourlyRate ?? '', e.gross ?? '']);
    lines.push([t('pay.total'), '', totHours.toFixed(2), ...CATS.map((c) => tot[c].toFixed(2)), '', totGross.toFixed(2)] as any);
    const text = [head, ...lines].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' })); a.download = `employees-${month}.csv`; a.click();
  };

  const th = 'px-2 py-2 text-end font-semibold whitespace-nowrap';
  const td = 'px-2 py-2 text-end tabular-nums whitespace-nowrap';
  const cell = (v: number) => (v > 0 ? <bdi>{hh(v)}</bdi> : <span className="text-gray-300 dark:text-gray-600">·</span>);
  const row = (e: PayEmployee) => (
    <Fragment key={e.employeeId}>
      <tr className="border-t border-gray-100 dark:border-gray-700 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/30" onClick={() => setOpen(open === e.employeeId ? null : e.employeeId)}>
        <td className="px-2 py-2 text-start font-semibold text-gray-900 dark:text-gray-100">
          <span className="text-gray-400 me-1">{open === e.employeeId ? '▾' : '▸'}</span>{e.name}
          {e.openShifts > 0 && <span className="ms-2 text-xs text-red-600" title={t('pay.openWarn')}>⚠ {t('pay.openShort', { count: e.openShifts })}</span>}
          {e.autoClosed > 0 && <span className="ms-2 text-xs text-amber-600" title={t('att.autoClosedHint')}>⚠ {t('pay.autoShort', { count: e.autoClosed })}</span>}
          {e.noRate && <span className="ms-2 text-xs text-red-600">⚠ {t('pay.noRate')}</span>}
        </td>
        <td className={td}>{e.days}</td><td className={`${td} font-semibold`}><bdi>{hh(e.hours)}</bdi></td>
        {CATS.map((c) => <td key={c} className={td}>{cell(e.cats[c])}</td>)}
        <td className={td}><bdi>{money(e.hourlyRate)}</bdi></td><td className={`${td} font-bold text-gray-900 dark:text-gray-100`}><bdi>{money(e.gross)}</bdi></td>
        <td className={`${td} no-print`}><button type="button" title={t('stmt.open')} aria-label={t('stmt.open')} onClick={(ev) => { ev.stopPropagation(); setStmt([e]); }} className="min-h-[36px] min-w-[36px] rounded-lg border border-gray-300 dark:border-gray-600">🧾</button></td>
      </tr>
      {open === e.employeeId && e.dayRows.map((d) => (
        <tr key={d.date} className="bg-gray-50/70 dark:bg-gray-900/30 text-xs">
          <td className="px-2 py-1 ps-8 text-start text-gray-600 dark:text-gray-300"><bdi>{new Date(`${d.date}T12:00:00`).toLocaleDateString(lng, { weekday: 'short', day: '2-digit', month: '2-digit' })}</bdi>
            <span className="ms-2 text-gray-500" dir="ltr">{d.shifts.map((x) => `${clock(x.clockIn)}–${x.clockOut ? clock(x.clockOut) : '…'}`).join('  ')}</span></td>
          <td className={td} /><td className={td}><bdi>{hh(d.hours)}</bdi></td>
          {CATS.map((c) => <td key={c} className={td}>{cell(d.cats[c])}</td>)}<td className={td} /><td className={td}><bdi>{money(d.pay)}</bdi></td><td />
        </tr>
      ))}
    </Fragment>
  );

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center gap-2">
        <input type="month" className="min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <button type="button" onClick={csv} disabled={!emps.length} className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 disabled:opacity-40">⬇ {t('pay.csv')}</button>
        <button type="button" onClick={() => setStmt(emps)} disabled={!emps.length} className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 disabled:opacity-40">🧾 {t('stmt.printAll')}</button>
        <button type="button" onClick={() => window.print()} disabled={!emps.length} className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 disabled:opacity-40">🖨️ {t('eod.print')}</button>
      </div>
      {isLoading && <p className="text-gray-400">{t('common.loading')}</p>}
      {isError && <p className="text-red-600">{t('common.error')}</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[[t('pay.totalHours'), hh(totHours)], [t('pay.gross'), money(Math.round(totGross * 100) / 100)], [t('pay.employees'), String(emps.length)], [t('pay.toReview'), String(flagged)]].map(([l, v], i) => (
              <div key={i} className={`rounded-2xl p-4 border ${i === 3 && flagged > 0 ? 'border-amber-300 bg-amber-50 dark:bg-amber-900/20' : 'border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800'}`}>
                <div className="text-xs text-gray-500 dark:text-gray-400">{l}</div><div className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums"><bdi>{v}</bdi></div>
              </div>
            ))}
          </div>
          {missing > 0 && <div className="rounded-xl bg-red-50 dark:bg-red-900/30 text-red-800 dark:text-red-200 text-sm p-3">⚠ {t('pay.missingRate', { count: missing })}</div>}
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-900/40 text-gray-500 dark:text-gray-400 text-xs">
                <tr>
                  <th className="px-2 py-2 text-start font-semibold" rowSpan={2}>{t('emp.name')}</th><th className={th} rowSpan={2}>{t('pay.days')}</th><th className={th} rowSpan={2}>{t('pay.totalHours')}</th>
                  <th className="px-2 pt-2 text-center font-semibold" colSpan={3}>{t('pay.weekdayHours')}</th><th className="px-2 pt-2 text-center font-semibold" colSpan={3}>{t('pay.shabbatHours')}</th>
                  <th className={th} rowSpan={2}>{t('emp.hourlyRate')}</th><th className={th} rowSpan={2}>{t('pay.gross')}</th><th className={`${th} no-print`} rowSpan={2} />
                </tr>
                <tr>{CATS.map((c) => <th key={c} className={th}>{pctOf[c]}%</th>)}</tr>
              </thead>
              <tbody>
                {emps.map(row)}
                {emps.length === 0 && <tr><td colSpan={12} className="px-3 py-8 text-center text-gray-400">{t('pay.none')}</td></tr>}
              </tbody>
              {emps.length > 0 && (
                <tfoot className="border-t-2 border-gray-300 dark:border-gray-600 font-bold text-gray-900 dark:text-gray-100">
                  <tr><td className="px-2 py-2 text-start">{t('pay.total')}</td><td className={td} /><td className={td}><bdi>{hh(totHours)}</bdi></td>{CATS.map((c) => <td key={c} className={td}><bdi>{hh(tot[c])}</bdi></td>)}<td className={td} /><td className={td}><bdi>{money(Math.round(totGross * 100) / 100)}</bdi></td><td /></tr>
                </tfoot>
              )}
            </table>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('pay.note', { daily: s?.dailyNorm, weekly: s?.weeklyNorm })}</p>
        </>
      )}
      {stmt && data && <WageStatement list={stmt} month={month} settings={data.settings} business={data.business} onClose={() => setStmt(null)} />}
    </div>
  );
}
