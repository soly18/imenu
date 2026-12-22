import { aiErrorKey } from './AiAssistant';
import { BarChart, LineChart, DonutChart, HBarChart } from './charts';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { analyticsApi, aiApi, type AnalyticsReportId } from '@/api';
import { fmtMoney } from '@/utils/format';
import TouchDateTime from '@/components/common/TouchDateTime';
import { isNativeApp } from '@/utils/scale';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addD = (d: Date, k: number) => { const x = new Date(d); x.setDate(x.getDate() + k); return x; };
const IDS: AnalyticsReportId[] = ['summary', 'items', 'employees', 'hours', 'weekdays', 'days', 'exceptions', 'tips', 'payments', 'accounting'];
type RangeKey = 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'lastMonth' | 'custom';
function rangeOf(k: RangeKey, custom: { from: string; to: string }): { from: string; to: string } {
  const now = new Date();
  switch (k) {
    case 'today': return { from: ymd(now), to: ymd(now) };
    case 'yesterday': return { from: ymd(addD(now, -1)), to: ymd(addD(now, -1)) };
    case 'last7': return { from: ymd(addD(now, -6)), to: ymd(now) };
    case 'last30': return { from: ymd(addD(now, -29)), to: ymd(now) };
    case 'thisMonth': return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: ymd(now) };
    case 'lastMonth': return { from: ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: ymd(new Date(now.getFullYear(), now.getMonth(), 0)) };
    default: return custom;
  }
}

/** A table whose numbers are always left-to-right and aligned. */
function Table({ head, rows, foot }: { head: string[]; rows: (string | number | ReactNode)[][]; foot?: (string | number | ReactNode)[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400"><tr>{head.map((h, i) => <th key={i} className={`px-3 py-2 font-medium whitespace-nowrap ${i === 0 ? 'text-start' : 'text-end'}`}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-700 text-gray-900 dark:text-gray-100">
          {rows.map((r, ri) => <tr key={ri}>{r.map((c, i) => <td key={i} className={`px-3 py-2 ${i === 0 ? 'text-start' : 'text-end tabular-nums'}`}>{i === 0 ? c : <bdi dir="ltr">{c}</bdi>}</td>)}</tr>)}
          {rows.length === 0 && <tr><td colSpan={head.length} className="px-3 py-6 text-center text-gray-400">—</td></tr>}
        </tbody>
        {foot && <tfoot className="bg-gray-50 dark:bg-gray-800 font-bold text-gray-900 dark:text-gray-100"><tr>{foot.map((c, i) => <td key={i} className={`px-3 py-2 ${i === 0 ? 'text-start' : 'text-end tabular-nums'}`}>{i === 0 ? c : <bdi dir="ltr">{c}</bdi>}</td>)}</tr></tfoot>}
      </table>
    </div>);
}
const Bar = ({ pct }: { pct: number }) => <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-700 min-w-[60px]"><div className="h-2 rounded-full bg-brand-500" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></div>;
const H = ({ children }: { children: ReactNode }) => <h3 className="font-bold text-gray-900 dark:text-gray-100 mt-5 mb-2">{children}</h3>;
function Kpi({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return <div className="rounded-2xl border border-gray-200 dark:border-gray-700 p-3 bg-white dark:bg-gray-800"><div className="text-xs text-gray-500 dark:text-gray-400">{label}</div><div className="text-xl font-extrabold tabular-nums text-gray-900 dark:text-gray-100" dir="ltr">{value}</div>{sub && <div className="text-xs mt-0.5">{sub}</div>}</div>;
}

function csvOf(report: string, d: any, t: (k: string) => string): string {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows: any[][] = [];
  const add = (...r: any[]) => rows.push(r);
  switch (report) {
    case 'items': add(t('an.c.item'), t('an.c.group'), t('an.c.qty'), t('an.c.gross'), t('an.c.discounts'), t('an.c.net'), t('an.c.share')); d.items.forEach((i: any) => add(i.name, i.groupName, i.qty, i.gross, i.discount, i.net, i.share)); break;
    case 'employees': add(t('an.c.employee'), t('an.c.orders'), t('an.c.net'), t('an.c.avgCheck'), t('an.c.tips'), t('an.c.discounts'), t('an.c.voids')); d.rows.forEach((r: any) => add(r.name, r.orders, r.net, r.avgCheck, r.tips, r.discounts, r.voidAmount)); break;
    case 'hours': add(t('an.c.hour'), t('an.c.orders'), t('an.c.net')); d.rows.forEach((r: any) => add(r.hour, r.orders, r.net)); break;
    case 'weekdays': add(t('an.c.weekday'), t('an.c.orders'), t('an.c.net'), t('an.c.avgDay')); d.rows.forEach((r: any) => add(r.weekday, r.orders, r.net, r.avgPerDay)); break;
    case 'days': add(t('an.c.date'), t('an.c.orders'), t('an.c.net'), t('an.c.tips')); d.rows.forEach((r: any) => add(r.date, r.orders, r.net, r.tips)); break;
    case 'payments': add(t('an.c.method'), t('an.c.count'), t('an.c.amount'), t('an.c.tips')); d.rows.forEach((r: any) => add(r.method, r.count, r.amount, r.tips)); break;
    case 'accounting': add(t('an.c.date'), 'Z', t('an.c.orders'), t('an.c.gross'), t('an.c.discounts'), t('an.c.net'), t('an.c.vat'), ...d.methods, t('an.c.tips')); d.rows.forEach((r: any) => add(r.date, r.z, r.orders, r.gross, r.discounts, r.net, r.vat, ...d.methods.map((m: string) => r.methods[m] || 0), r.tips)); break;
    case 'tips': add(t('an.c.employee'), t('an.c.orders'), t('an.c.tips'), t('an.c.cash'), t('an.c.card')); d.employees.forEach((r: any) => add(r.name, r.orders, r.tips, r.cash, r.card)); break;
    case 'exceptions': add(t('an.c.kind'), t('an.c.time'), t('an.c.order'), t('an.c.label'), t('an.c.amount'), t('an.c.employee'));
      d.voids.forEach((r: any) => add('void', r.at, r.orderNumber, `${r.name} — ${r.reason || ''}`, r.amount, r.employee)); d.discounts.forEach((r: any) => add('discount', r.at, r.orderNumber, r.label, r.amount, r.employee));
      d.itemDiscounts.forEach((r: any) => add('item discount', r.at, r.orderNumber, `${r.name} — ${r.label || ''}`, r.amount, r.employee)); d.cancelled.forEach((r: any) => add('cancelled', r.at, r.orderNumber, '', r.amount, r.employee)); break;
    default: add(t('an.c.metric'), t('an.c.value')); Object.entries(d.current || {}).forEach(([k, v]) => add(k, v));
  }
  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}

const TIMES = ['21:00', '22:00', '23:00', '23:30', '00:30', '02:00', '06:00'];
function MailDialog({ range, report, onClose }: { range: { from: string; to: string }; report: AnalyticsReportId; onClose: () => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['analytics-mail'], queryFn: analyticsApi.mailSettings });
  const [on, setOn] = useState(false), [time, setTime] = useState('23:30'), [ids, setIds] = useState<number[]>([]), [busy, setBusy] = useState(false);
  useEffect(() => { if (q.data) { setOn(q.data.on); setTime(q.data.time); setIds(q.data.employeeIds); } }, [q.data]);
  const chip = (x: boolean) => `min-h-[44px] px-3 rounded-xl border text-sm font-semibold ${x ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`;
  const toggle = (id: number) => setIds((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  const save = async () => { setBusy(true); try { await analyticsApi.saveMail({ on, time, employeeIds: ids }); toast.success(t('an.mail.saved')); onClose(); } catch { toast.error(t('an.failed')); } finally { setBusy(false); } };
  const now = async () => { setBusy(true); try { const r = await analyticsApi.sendNow({ ...range, employeeIds: ids, report }); r.success ? toast.success(t('an.mail.sent', { n: r.sent })) : toast.error(r.errors.join(' · ') || t('an.failed')); } catch { toast.error(t('an.failed')); } finally { setBusy(false); } };
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-md max-h-[94dvh] overflow-y-auto p-5 space-y-3 text-gray-900 dark:text-gray-100" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">📧 {t('an.mail.title')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('an.mail.help')}</p>
        <label className="flex items-center gap-2 min-h-[44px] font-semibold"><input type="checkbox" className="w-5 h-5" checked={on} onChange={(e) => setOn(e.target.checked)} /> {t('an.mail.on')}</label>
        <div><p className="text-sm font-semibold mb-1">{t('an.mail.time')}</p><div className="flex flex-wrap gap-2" dir="ltr">{TIMES.map((x) => <button key={x} type="button" className={chip(time === x)} onClick={() => setTime(x)}>{x}</button>)}</div>
          <p className="text-xs text-gray-400 mt-1">{t('an.mail.timeHelp')}</p></div>
        <div><p className="text-sm font-semibold mb-1">{t('an.mail.to')}</p>
          {q.data && q.data.candidates.length === 0 && <p className="text-sm text-amber-700 dark:text-amber-300">{t('an.mail.noCandidates')}</p>}
          <div className="flex flex-wrap gap-2">{q.data?.candidates.map((c) => <button key={c.id} type="button" className={chip(ids.includes(c.id))} onClick={() => toggle(c.id)}>{c.name} <span className="text-[10px]" dir="ltr">{c.email}</span></button>)}</div></div>
        <button type="button" disabled={busy || ids.length === 0} className={`${chip(false)} w-full disabled:opacity-40`} onClick={now}>✉️ {t('an.mail.now')} (<bdi dir="ltr">{range.from}{range.from !== range.to ? ` → ${range.to}` : ''}</bdi>)</button>
        <div className="flex gap-2 pt-1">
          <button type="button" disabled={busy} className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold" onClick={save}>{t('common.save')}</button>
          <button type="button" className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold" onClick={onClose}>{t('common.cancel')}</button>
        </div>
      </div>
    </div>);
}

export default function AnalyticsReports() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language, cur = t('common.currency');
  const m = (v: number) => fmtMoney(v, lng, cur);
  const [report, setReport] = useState<AnalyticsReportId>('summary');
  const [rk, setRk] = useState<RangeKey>('today');
  const [mailOpen, setMailOpen] = useState(false);
  const [custom, setCustom] = useState({ from: ymd(addD(new Date(), -6)), to: ymd(new Date()) });
  const range = useMemo(() => rangeOf(rk, custom), [rk, custom]);
  const q = useQuery({ queryKey: ['analytics', report, range.from, range.to], queryFn: () => analyticsApi.get(report, range.from, range.to), enabled: !!range.from && !!range.to && range.from <= range.to });
  const d = q.data;
  const extraOn = report === 'summary' && range.from <= range.to;
  const daysQ = useQuery({ queryKey: ['analytics', 'days', range.from, range.to], queryFn: () => analyticsApi.get('days', range.from, range.to), enabled: extraOn });
  const payQ = useQuery({ queryKey: ['analytics', 'payments', range.from, range.to], queryFn: () => analyticsApi.get('payments', range.from, range.to), enabled: extraOn });
  const [exporting, setExporting] = useState(false);
  const [insight, setInsight] = useState<string | null>(null), [insightBusy, setInsightBusy] = useState(false);
  useEffect(() => { setInsight(null); }, [report, range.from, range.to]);
  const runInsight = async () => { setInsightBusy(true); try { setInsight((await aiApi.insight(report, range.from, range.to, lng.slice(0, 2))).text); } catch (e: any) { toast.error(t(aiErrorKey(e))); } finally { setInsightBusy(false); } };
  const exportFile = async (format: 'pdf' | 'html') => {
    if (isNativeApp()) { setMailOpen(true); return; }   // the tablet app can't save files: the report goes out by e-mail as PDF + HTML
    setExporting(true);
    try {
      const blob = await analyticsApi.file(report, range.from, range.to, format, lng.slice(0, 2));
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${report}_${range.from}${range.from === range.to ? '' : '_' + range.to}.${format}`; document.body.appendChild(a); a.click(); a.remove();
    } catch { toast.error(t('an.failed')); } finally { setExporting(false); }
  };
  const chip = (on: boolean) => `min-h-[44px] px-3 rounded-xl border text-sm font-semibold whitespace-nowrap ${on ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`;
  const dayName = (i: number) => new Date(2023, 0, 1 + i).toLocaleDateString(lng, { weekday: 'long' });
  const meth = (k: string) => t(`an.m.${k}`);
  const delta = (cur2: number, prev: number) => { if (!prev) return null; const p = Math.round((cur2 - prev) / prev * 1000) / 10; return <span className={p >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'} dir="ltr">{p >= 0 ? '▲' : '▼'} {Math.abs(p)}%</span>; };
  const download = () => {
    const blob = new Blob([csvOf(report, d, t)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${report}_${range.from}_${range.to}.csv`; document.body.appendChild(a); a.click(); a.remove();
  };

  let body: ReactNode = null;
  if (d) {
    if (report === 'summary') {
      const c = d.current, p = d.previous;
      body = <>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Kpi label={t('an.c.net')} value={m(c.net)} sub={delta(c.net, p.net)} />
          <Kpi label={t('an.c.orders')} value={String(c.orders)} sub={delta(c.orders, p.orders)} />
          <Kpi label={t('an.c.avgCheck')} value={m(c.avgCheck)} sub={delta(c.avgCheck, p.avgCheck)} />
          <Kpi label={t('an.c.avgGuest')} value={m(c.avgPerGuest)} sub={delta(c.avgPerGuest, p.avgPerGuest)} />
          <Kpi label={t('an.c.guests')} value={String(c.guests)} sub={delta(c.guests, p.guests)} />
          <Kpi label={t('an.c.vat')} value={m(c.vat)} />
          <Kpi label={t('an.c.tips')} value={m(c.tips)} sub={delta(c.tips, p.tips)} />
          <Kpi label={t('an.c.discounts')} value={m(c.discounts + c.lineDiscounts)} />
        </div>
        <p className="text-xs text-gray-500 mt-2">{t('an.vsPrev')}: <bdi dir="ltr">{p.from} → {p.to}</bdi> · {t('an.c.net')} <bdi dir="ltr">{m(p.net)}</bdi></p>
        {daysQ.data && daysQ.data.rows.length > 1 && <div className="mt-3"><LineChart title={t('an.r.days')} data={daysQ.data.rows.map((r: any) => ({ label: r.date.slice(5), value: r.net }))} fmt={m} /></div>}
        <div className="grid md:grid-cols-2 gap-3 mt-3">
          <DonutChart title={t('an.s.byType')} data={d.byType.map((x: any) => ({ label: t(`an.type.${x.type}`), value: x.net }))} fmt={m} />
          {payQ.data && <DonutChart title={t('an.r.payments')} data={payQ.data.rows.map((r: any) => ({ label: meth(r.method), value: r.amount }))} fmt={m} />}
        </div>
        <H>{t('an.s.byType')}</H>
        <Table head={[t('an.c.type'), t('an.c.orders'), t('an.c.net')]} rows={d.byType.map((x: any) => [t(`an.type.${x.type}`), x.orders, m(x.net)])} />
        <H>{t('an.s.exceptions')}</H>
        <Table head={[t('an.c.kind'), t('an.c.count'), t('an.c.amount')]} rows={[[t('an.s.voidedItems'), d.voidedItems.count, m(d.voidedItems.amount)], [t('an.s.cancelled'), d.cancelledOrders.count, m(d.cancelledOrders.amount)]]} />
      </>;
    } else if (report === 'items') {
      const max = d.items[0]?.net || 1;
      body = <>
        <div className="grid md:grid-cols-2 gap-3">
          <DonutChart title={t('an.s.groups')} data={d.groups.slice(0, 8).map((g: any) => ({ label: g.name, value: g.net }))} fmt={m} />
          <HBarChart title={t('an.s.bestItems')} data={d.items.slice(0, 10).map((i: any) => ({ label: i.name, value: i.net }))} fmt={m} />
        </div>
        <H>{t('an.s.groups')}</H>
        <Table head={[t('an.c.group'), t('an.c.qty'), t('an.c.net'), t('an.c.share')]} rows={d.groups.map((g: any) => [g.name, g.qty, m(g.net), `${g.share}%`])} />
        <H>{t('an.s.bestItems')}</H>
        <Table head={[t('an.c.item'), t('an.c.group'), t('an.c.qty'), t('an.c.net'), t('an.c.share'), '']} rows={d.items.slice(0, 50).map((i: any) => [i.name, i.groupName, i.qty, m(i.net), `${i.share}%`, <Bar key={i.itemId} pct={i.net / max * 100} />])} />
        {d.items.length > 50 && <><H>{t('an.s.worstItems')}</H>
          <Table head={[t('an.c.item'), t('an.c.group'), t('an.c.qty'), t('an.c.net')]} rows={[...d.items].slice(-20).reverse().map((i: any) => [i.name, i.groupName, i.qty, m(i.net)])} /></>}
        <H>{t('an.s.unsold')} ({d.unsold.length})</H>
        <Table head={[t('an.c.item'), t('an.c.group')]} rows={d.unsold.map((i: any) => [i.name, <span key={i.itemId} className="text-gray-500">{i.groupName}</span>])} />
      </>;
    } else if (report === 'employees') {
      body = <><BarChart title={t('an.c.net')} data={d.rows.slice(0, 12).map((r: any) => ({ label: String(r.name).split(' ')[0], value: r.net }))} fmt={m} highlightMax={false} /><div className="mt-3"><Table head={[t('an.c.employee'), t('an.c.orders'), t('an.c.net'), t('an.c.avgCheck'), t('an.c.tips'), t('an.c.discounts'), t('an.c.voids')]}
        rows={d.rows.map((r: any) => [r.name, r.orders, m(r.net), m(r.avgCheck), m(r.tips), m(r.discounts), `${r.voids} · ${m(r.voidAmount)}`])}
        foot={[t('an.c.total'), d.rows.reduce((a: number, r: any) => a + r.orders, 0), m(d.rows.reduce((a: number, r: any) => a + r.net, 0)), '', m(d.rows.reduce((a: number, r: any) => a + r.tips, 0)), m(d.rows.reduce((a: number, r: any) => a + r.discounts, 0)), '']} /></div></>;
    } else if (report === 'hours') {
      const max = Math.max(1, ...d.rows.map((r: any) => r.net)); const peak = d.rows.reduce((a: any, r: any) => (r.net > a.net ? r : a), d.rows[0]);
      body = <><p className="text-sm text-gray-600 dark:text-gray-300 mb-2">{t('an.peak')}: <b dir="ltr">{pad(peak.hour)}:00</b></p>
        <div className="mb-3"><BarChart title={t('an.c.net')} data={d.rows.filter((r: any) => r.orders > 0 || r.hour >= 6).map((r: any) => ({ label: pad(r.hour), value: r.net }))} fmt={m} /></div>
        <Table head={[t('an.c.hour'), t('an.c.orders'), t('an.c.net'), '']} rows={d.rows.filter((r: any) => r.orders > 0 || (r.hour >= 6)).map((r: any) => [`${pad(r.hour)}:00`, r.orders, m(r.net), <Bar key={r.hour} pct={r.net / max * 100} />])} /></>;
    } else if (report === 'weekdays') {
      const max = Math.max(1, ...d.rows.map((r: any) => r.avgPerDay));
      body = <><BarChart title={t('an.c.avgDay')} data={d.rows.map((r: any) => ({ label: dayName(r.weekday).slice(0, 3), value: r.avgPerDay }))} fmt={m} /><div className="mt-3"><Table head={[t('an.c.weekday'), t('an.c.orders'), t('an.c.net'), t('an.c.avgDay'), '']} rows={d.rows.map((r: any) => [dayName(r.weekday), r.orders, m(r.net), m(r.avgPerDay), <Bar key={r.weekday} pct={r.avgPerDay / max * 100} />])} /></div></>;
    } else if (report === 'days') {
      const max = Math.max(1, ...d.rows.map((r: any) => r.net));
      body = <><div className="mb-3">{d.rows.length > 1 ? <LineChart title={t('an.c.net')} data={d.rows.map((r: any) => ({ label: r.date.slice(5), value: r.net }))} fmt={m} /> : <BarChart title={t('an.c.net')} data={d.rows.map((r: any) => ({ label: r.date.slice(5), value: r.net }))} fmt={m} />}</div><Table head={[t('an.c.date'), t('an.c.orders'), t('an.c.net'), t('an.c.tips'), '']} rows={d.rows.map((r: any) => [<bdi key={r.date} dir="ltr">{r.date}</bdi>, r.orders, m(r.net), m(r.tips), <Bar key={r.date + 'b'} pct={r.net / max * 100} />])}
        foot={[t('an.c.total'), d.rows.reduce((a: number, r: any) => a + r.orders, 0), m(d.rows.reduce((a: number, r: any) => a + r.net, 0)), m(d.rows.reduce((a: number, r: any) => a + r.tips, 0)), '']} /></>;
    } else if (report === 'exceptions') {
      const tm = (s: string) => new Date(s).toLocaleString(lng, { dateStyle: 'short', timeStyle: 'short' });
      body = <>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3"><Kpi label={t('an.s.voidedItems')} value={m(d.totals.voids)} /><Kpi label={t('an.s.orderDiscounts')} value={m(d.totals.discounts)} /><Kpi label={t('an.s.itemDiscounts')} value={m(d.totals.itemDiscounts)} /><Kpi label={t('an.s.cancelled')} value={m(d.totals.cancelled)} /></div>
        <div className="mt-3"><DonutChart title={t('an.r.exceptions')} data={[{ label: t('an.s.voidedItems'), value: d.totals.voids }, { label: t('an.s.orderDiscounts'), value: d.totals.discounts }, { label: t('an.s.itemDiscounts'), value: d.totals.itemDiscounts }, { label: t('an.s.cancelled'), value: d.totals.cancelled }]} fmt={m} /></div>
        <H>{t('an.s.voidedItems')}</H><Table head={[t('an.c.item'), t('an.c.reason'), t('an.c.employee'), t('an.c.order'), t('an.c.time'), t('an.c.amount')]} rows={d.voids.map((r: any) => [`${r.name} ×${r.qty}`, r.reason || '—', r.employee || '—', r.orderNumber, tm(r.at), m(r.amount)])} />
        <H>{t('an.s.orderDiscounts')}</H><Table head={[t('an.c.label'), t('an.c.employee'), t('an.c.order'), t('an.c.time'), t('an.c.amount')]} rows={d.discounts.map((r: any) => [r.label, r.employee || '—', r.orderNumber, tm(r.at), m(r.amount)])} />
        <H>{t('an.s.itemDiscounts')}</H><Table head={[t('an.c.item'), t('an.c.label'), t('an.c.order'), t('an.c.time'), t('an.c.amount')]} rows={d.itemDiscounts.map((r: any) => [r.name, r.label || '—', r.orderNumber, tm(r.at), m(r.amount)])} />
        <H>{t('an.s.cancelled')}</H><Table head={[t('an.c.order'), t('an.c.employee'), t('an.c.time'), t('an.c.amount')]} rows={d.cancelled.map((r: any) => [r.orderNumber, r.employee || '—', tm(r.at), m(r.amount)])} />
      </>;
    } else if (report === 'tips') {
      body = <>
        <Kpi label={t('an.c.tips')} value={m(d.total)} />
        <div className="grid md:grid-cols-2 gap-3 mt-3">
          {d.byDay.length > 0 && <BarChart title={t('an.s.tipsByDay')} data={d.byDay.map((r: any) => ({ label: r.date.slice(5), value: r.tips }))} fmt={m} />}
          <DonutChart title={t('an.s.tipsByEmployee')} data={d.employees.slice(0, 8).map((r: any) => ({ label: r.name, value: r.tips }))} fmt={m} />
        </div>
        <H>{t('an.s.tipsByEmployee')}</H><Table head={[t('an.c.employee'), t('an.c.orders'), t('an.c.cash'), t('an.c.card'), t('an.c.tips')]} rows={d.employees.map((r: any) => [r.name, r.orders, m(r.cash), m(r.card), m(r.tips)])} />
        <H>{t('an.s.tipsByDay')}</H><Table head={[t('an.c.date'), t('an.c.tips')]} rows={d.byDay.map((r: any) => [<bdi key={r.date} dir="ltr">{r.date}</bdi>, m(r.tips)])} />
      </>;
    } else if (report === 'payments') {
      body = <><DonutChart title={t('an.r.payments')} data={d.rows.map((r: any) => ({ label: meth(r.method), value: r.amount }))} fmt={m} /><div className="mt-3"><Table head={[t('an.c.method'), t('an.c.count'), t('an.c.amount'), t('an.c.share'), t('an.c.tips')]} rows={d.rows.map((r: any) => [meth(r.method), r.count, m(r.amount), `${r.share}%`, m(r.tips)])} foot={[t('an.c.total'), d.rows.reduce((a: number, r: any) => a + r.count, 0), m(d.total), '', m(d.tips)]} /></div></>;
    } else if (report === 'accounting') {
      body = <><div className="mb-3">{d.rows.length > 1 ? <LineChart title={t('an.c.net')} data={d.rows.map((r: any) => ({ label: r.date.slice(5), value: r.net }))} fmt={m} /> : <BarChart title={t('an.c.net')} data={d.rows.map((r: any) => ({ label: r.date.slice(5), value: r.net }))} fmt={m} />}</div><Table head={[t('an.c.date'), 'Z', t('an.c.orders'), t('an.c.gross'), t('an.c.discounts'), t('an.c.net'), t('an.c.vat'), ...d.methods.map(meth), t('an.c.tips')]}
        rows={d.rows.map((r: any) => [<bdi key={r.date} dir="ltr">{r.date}</bdi>, r.z || '—', r.orders, m(r.gross), m(r.discounts), m(r.net), m(r.vat), ...d.methods.map((k: string) => m(r.methods[k] || 0)), m(r.tips)])}
        foot={[t('an.c.total'), '', d.totals.orders, m(d.totals.gross), m(d.totals.discounts), m(d.totals.net), m(d.totals.vat), ...d.methods.map((k: string) => m(d.totals.methods[k] || 0)), m(d.totals.tips)]} /></>;
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">{IDS.map((id) => <button key={id} type="button" className={chip(report === id)} onClick={() => setReport(id)}>{t(`an.r.${id}`)}</button>)}</div>
      <div className="flex flex-wrap gap-2 items-center border-t border-gray-200 dark:border-gray-700 pt-3">
        {(['today', 'yesterday', 'last7', 'last30', 'thisMonth', 'lastMonth', 'custom'] as RangeKey[]).map((k) => <button key={k} type="button" className={chip(rk === k)} onClick={() => setRk(k)}>{t(`an.range.${k}`)}</button>)}
      </div>
      {rk === 'custom' && <div className="flex flex-wrap gap-3 items-center">
        <TouchDateTime withTime={false} value={custom.from} onChange={(v) => v && setCustom({ ...custom, from: v })} label={t('an.from')} className="min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100" />
        <span className="text-gray-400">→</span>
        <TouchDateTime withTime={false} value={custom.to} onChange={(v) => v && setCustom({ ...custom, to: v })} label={t('an.to')} className="min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100" />
      </div>}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-gray-500 dark:text-gray-400"><bdi dir="ltr">{range.from}{range.from !== range.to ? ` → ${range.to}` : ''}</bdi></p>
        <div className="flex gap-2">
          <button type="button" className={chip(false)} onClick={() => setMailOpen(true)}>📧 {t('an.mail.btn')}</button>
          <button type="button" disabled={insightBusy} className={`${chip(false)} !border-violet-400 !text-violet-700 dark:!text-violet-300`} onClick={runInsight}>{insightBusy ? '…' : t('ai.insight')}</button>
          <button type="button" disabled={exporting} className={chip(false)} onClick={() => exportFile('pdf')}>📄 PDF</button>
          <button type="button" disabled={exporting} className={chip(false)} onClick={() => exportFile('html')}>🌐 HTML</button>
          {d && !isNativeApp() && report !== 'summary' && <button type="button" className={chip(false)} onClick={download}>⬇️ CSV</button>}
        </div>
      </div>
      {insight && <div className="rounded-2xl p-4 bg-gradient-to-br from-violet-50 to-cyan-50 dark:from-violet-900/30 dark:to-cyan-900/20 border border-violet-200 dark:border-violet-700 text-sm text-gray-900 dark:text-gray-100 whitespace-pre-wrap"><b>✨ {t('ai.insightTitle')}</b>{'\n'}{insight}</div>}
      {q.isLoading && <p className="text-gray-400">{t('common.loading')}</p>}
      {q.isError && <p className="text-red-600">{t('an.failed')}</p>}
      {body}
      {mailOpen && <MailDialog range={range} report={report} onClose={() => setMailOpen(false)} />}
    </div>);
}
