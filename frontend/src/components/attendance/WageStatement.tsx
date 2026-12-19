import { createPortal } from 'react-dom';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { PayCat, PayEmployee, PaySettings } from '@/api';
import { fmtMoney } from '@/utils/format';

const CATS: PayCat[] = ['n100', 'n125', 'n150', 'r150', 'r175', 'r200'];
const pad = (n: number) => String(n).padStart(2, '0');
const hh = (h: number) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}:${pad(m % 60)}`; };
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

function Page({ e, month, settings, business }: { e: PayEmployee; month: string; settings: PaySettings; business: { name: string; address: string | null; taxId: string | null } }) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const pct: Record<PayCat, number> = { n100: 100, n125: settings.pctOt1, n150: settings.pctOt2, r150: settings.pctRest, r175: settings.pctRestOt1, r200: settings.pctRestOt2 };
  const used = CATS.filter((c) => e.cats[c] > 0);
  const [y, m] = month.split('-').map(Number);
  const monthName = new Date(y, m - 1, 1).toLocaleDateString(lng, { month: 'long', year: 'numeric' });
  const money = (v: number) => fmtMoney(v, lng);
  const cell = 'px-2 py-1 border border-gray-400 text-end tabular-nums';
  const head = 'px-2 py-1 border border-gray-400 bg-gray-100 font-semibold text-start';
  return (
    <section className="stmt-page bg-white text-black p-8 text-[13px] leading-snug">
      <div className="flex justify-between items-start gap-4 border-b-2 border-black pb-3">
        <div>
          <div className="text-xl font-bold">{business.name}</div>
          {business.address && <div>{business.address}</div>}
          {business.taxId && <div>{t('stmt.taxId')}: <bdi>{business.taxId}</bdi></div>}
        </div>
        <div className="text-end">
          <div className="text-lg font-bold">{t('stmt.title')}</div>
          <div className="font-semibold">{monthName}</div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 my-3">
        <div><span className="text-gray-600">{t('stmt.employee')}: </span><b>{e.name}</b></div>
        <div><span className="text-gray-600">{t('stmt.code')}: </span><bdi>{e.code}</bdi></div>
        <div><span className="text-gray-600">{t('stmt.idNumber')}: </span><bdi>{e.idNumber || '—'}</bdi></div>
      </div>

      <table className="w-full border-collapse mb-4">
        <thead><tr><th className={head}>{t('stmt.date')}</th><th className={head}>{t('stmt.shifts')}</th><th className={`${head} text-end`}>{t('stmt.hours')}</th>
          {used.map((c) => <th key={c} className={`${head} text-end`}>{pct[c]}%{c[0] === 'r' ? ` ${t('pay.shabbatShort')}` : ''}</th>)}</tr></thead>
        <tbody>
          {e.dayRows.map((d) => (
            <tr key={d.date}>
              <td className="px-2 py-1 border border-gray-400"><bdi>{new Date(`${d.date}T12:00:00`).toLocaleDateString(lng, { weekday: 'short', day: '2-digit', month: '2-digit' })}</bdi></td>
              <td className="px-2 py-1 border border-gray-400" dir="ltr">{d.shifts.map((x) => `${clock(x.clockIn)}–${x.clockOut ? clock(x.clockOut) : '…'}`).join('   ')}</td>
              <td className={cell}><bdi>{hh(d.hours)}</bdi></td>
              {used.map((c) => <td key={c} className={cell}>{d.cats[c] > 0 ? <bdi>{hh(d.cats[c])}</bdi> : ''}</td>)}
            </tr>
          ))}
          <tr className="font-bold bg-gray-100">
            <td className="px-2 py-1 border border-gray-400" colSpan={2}>{t('pay.total')} · {t('stmt.daysCount', { count: e.days })}</td>
            <td className={cell}><bdi>{hh(e.hours)}</bdi></td>{used.map((c) => <td key={c} className={cell}><bdi>{hh(e.cats[c])}</bdi></td>)}
          </tr>
        </tbody>
      </table>

      <table className="w-full border-collapse mb-3">
        <thead><tr><th className={head}>{t('stmt.category')}</th><th className={`${head} text-end`}>{t('stmt.hours')}</th><th className={`${head} text-end`}>{t('stmt.ratePerHour')}</th><th className={`${head} text-end`}>{t('stmt.amount')}</th></tr></thead>
        <tbody>
          {used.map((c) => (
            <tr key={c}>
              <td className="px-2 py-1 border border-gray-400">{t(`stmt.cat.${c}`)} <span className="text-gray-600">({pct[c]}%)</span></td>
              <td className={cell}><bdi>{hh(e.cats[c])}</bdi></td>
              <td className={cell}><bdi>{money(e.catPay[c] / e.cats[c])}</bdi></td>
              <td className={cell}><bdi>{money(e.catPay[c])}</bdi></td>
            </tr>
          ))}
          <tr className="font-bold text-base bg-gray-100"><td className="px-2 py-2 border border-gray-400" colSpan={3}>{t('stmt.gross')}</td><td className={`${cell} !py-2`}><bdi>{e.gross == null ? '—' : money(e.gross)}</bdi></td></tr>
        </tbody>
      </table>
      <div className="text-gray-700 mb-1">{t('stmt.baseRate')}: <bdi>{e.hourlyRate != null ? money(e.hourlyRate) : '—'}</bdi> · {t('stmt.norms', { daily: settings.dailyNorm, weekly: settings.weeklyNorm })}</div>
      {e.openShifts > 0 && <div className="font-bold text-red-700 mb-1">⚠ {t('stmt.openShifts', { count: e.openShifts })}</div>}
      {e.autoClosed > 0 && <div className="font-bold text-amber-700 mb-1">⚠ {t('stmt.autoShifts', { count: e.autoClosed })}</div>}
      <div className="text-gray-600 text-xs mt-2">{t('stmt.notice')}</div>

      <div className="grid grid-cols-2 gap-10 mt-12">
        <div className="border-t border-black pt-1 text-center">{t('stmt.signEmployer')}</div>
        <div className="border-t border-black pt-1 text-center">{t('stmt.signEmployee')}</div>
      </div>
    </section>
  );
}

/** A wage statement per employee for the month (one or all), printed from the screen: attendance by day, hours by pay rate, gross wage, signatures. */
export default function WageStatement({ list, month, settings, business, onClose }: {
  list: PayEmployee[]; month: string; settings: PaySettings; business: { name: string; address: string | null; taxId: string | null }; onClose: () => void;
}) {
  const { t } = useTranslation();
  // while this window is open only it is printed (the stylesheet hides everything else)
  useEffect(() => { document.body.classList.add('printing-stmt'); return () => document.body.classList.remove('printing-stmt'); }, []);
  return createPortal(
    <div className="stmt-portal fixed inset-0 z-[80] bg-black/60 overflow-y-auto">
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-gray-900 text-white px-4 py-2">
        <div className="font-semibold">{t('stmt.preview')} · {list.length === 1 ? list[0].name : t('stmt.allCount', { count: list.length })}</div>
        <div className="flex gap-2">
          <button type="button" onClick={() => window.print()} className="min-h-[44px] px-5 rounded-xl bg-brand-500 text-white font-semibold">🖨️ {t('eod.print')}</button>
          <button type="button" onClick={onClose} className="min-h-[44px] px-4 rounded-xl border border-gray-500 text-white">{t('stmt.close')}</button>
        </div>
      </div>
      <div className="mx-auto my-4 max-w-3xl space-y-4">
        {list.map((e) => <Page key={e.employeeId} e={e} month={month} settings={settings} business={business} />)}
      </div>
    </div>,
    document.body
  );
}
