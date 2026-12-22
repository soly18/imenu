import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { aiApi, type AiChart } from '@/api';
import { useAuthStore } from '@/store/authStore';
import { fmtMoney } from '@/utils/format';
import { BarChart, LineChart, DonutChart, HBarChart } from './charts';

type Turn = { role: 'user' | 'assistant'; content: string; charts?: AiChart[] };

export const aiErrorKey = (e: any) => { const c = e?.response?.data?.code; return c === 'AI_NOT_CONFIGURED' ? 'ai.notConfigured' : c === 'AI_BAD_KEY' ? 'ai.badKey' : c === 'AI_BUSY' ? 'ai.busy' : 'ai.failed'; };

export function ChartOf({ c }: { c: AiChart }) {
  const { t, i18n } = useTranslation();
  const fmt = (v: number) => (c.money ? fmtMoney(v, i18n.language, t('common.currency')) : String(Math.round(v * 100) / 100));
  if (c.type === 'donut') return <DonutChart title={c.title} data={c.points} fmt={fmt} />;
  if (c.type === 'line') return <LineChart title={c.title} data={c.points} fmt={fmt} />;
  if (c.type === 'hbar') return <HBarChart title={c.title} data={c.points} fmt={fmt} />;
  return <BarChart title={c.title} data={c.points} fmt={fmt} />;
}

const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
const LOCALE: Record<string, string> = { he: 'he-IL', en: 'en-US', ar: 'ar-SA', ru: 'ru-RU' };

export default function AiAssistant() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language.slice(0, 2);
  const isAdmin = useAuthStore((s) => ['admin', 'manager'].includes(s.employee?.role ?? ''));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [listening, setListening] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const status = useQuery({ queryKey: ['ai-status'], queryFn: aiApi.status });
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns, busy]);

  const ask = async (q: string) => {
    q = q.trim(); if (!q || busy) return;
    const next: Turn[] = [...turns, { role: 'user', content: q }];
    setTurns(next); setText(''); setBusy(true);
    try {
      const r = await aiApi.ask(next.map((x) => ({ role: x.role, content: x.content })), lng);
      setTurns([...next, { role: 'assistant', content: r.answer, charts: r.charts }]);
    } catch (e: any) { setTurns([...next, { role: 'assistant', content: t(aiErrorKey(e)) }]); }
    finally { setBusy(false); }
  };
  const speak = () => {
    if (!SR || listening) return;
    const rec = new SR(); rec.lang = LOCALE[lng] || 'en-US'; rec.interimResults = false;
    rec.onresult = (ev: any) => { const v = ev.results?.[0]?.[0]?.transcript; if (v) ask(v); };
    rec.onend = () => setListening(false); rec.onerror = () => setListening(false);
    setListening(true); try { rec.start(); } catch { setListening(false); }
  };
  const chip = 'min-h-[44px] px-3 py-2 rounded-2xl border border-brand-500/40 bg-brand-50 dark:bg-gray-800 text-start text-sm text-gray-800 dark:text-gray-100';

  return (
    <div className="space-y-3">
      <div className="rounded-3xl p-4 text-white bg-gradient-to-br from-violet-600 via-brand-500 to-cyan-500">
        <h2 className="text-lg font-extrabold">✨ {t('ai.title')}</h2>
        <p className="text-sm opacity-90">{t('ai.hello')}</p>
      </div>
      {isAdmin && !status.data?.ready && <AiSettings open onChanged={() => status.refetch()} />}
      {status.data && !status.data.ready && <p className="text-sm rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 p-3">{t('ai.notConfigured')}</p>}
      {turns.length === 0 && <div className="grid sm:grid-cols-2 gap-2">{[1, 2, 3, 4, 5, 6].map((i) => <button key={i} type="button" className={chip} onClick={() => ask(t(`ai.s${i}`))}>{t(`ai.s${i}`)}</button>)}</div>}
      <div className="space-y-3">
        {turns.map((m, i) => m.role === 'user'
          ? <div key={i} className="flex justify-end"><div className="max-w-[85%] rounded-2xl rounded-ee-md bg-brand-500 text-white px-4 py-2 text-sm">{m.content}</div></div>
          : <div key={i} className="space-y-2"><div className="max-w-[95%] rounded-2xl rounded-es-md bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-4 py-3 text-sm whitespace-pre-wrap">{m.content}</div>
              {m.charts?.map((c, k) => <ChartOf key={k} c={c} />)}</div>)}
        {busy && <div className="rounded-2xl bg-gray-100 dark:bg-gray-700 px-4 py-3 text-sm text-gray-500 inline-flex items-center gap-2"><span className="inline-block w-2 h-2 rounded-full bg-brand-500 animate-pulse" />{t('ai.thinking')}</div>}
        <div ref={end} />
      </div>
      <div className="flex gap-2 items-stretch sticky bottom-0 bg-white/90 dark:bg-gray-900/90 backdrop-blur py-2">
        {SR && <button type="button" className={`min-w-[52px] rounded-2xl text-xl ${listening ? 'bg-red-500 text-white animate-pulse' : 'bg-gray-100 dark:bg-gray-700'}`} onClick={speak} aria-label={t('ai.mic')}>🎤</button>}
        <input className="flex-1 min-h-[52px] px-4 rounded-2xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100" value={listening ? t('ai.listening') : text} placeholder={t('ai.placeholder')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask(text)} />
        <button type="button" disabled={busy || !text.trim()} className="px-4 rounded-2xl bg-brand-500 text-white font-semibold disabled:opacity-40" onClick={() => ask(text)}>{t('ai.send')}</button>
        {turns.length > 0 && <button type="button" className="px-3 rounded-2xl border border-gray-300 dark:border-gray-600 text-sm text-gray-700 dark:text-gray-200" onClick={() => setTurns([])}>{t('ai.clear')}</button>}
      </div>
      <MenuTranslate />
      {isAdmin && status.data?.ready && <AiSettings onChanged={() => status.refetch()} />}
      
    </div>);
}

function MenuTranslate() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<{ id: number; name: string; en: string | null; ar: string | null; ru: string | null }[] | null>(null), [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); try { setRows(await aiApi.translate()); } catch (e: any) { toast.error(t(aiErrorKey(e))); } finally { setBusy(false); } };
  const apply = async () => { if (!rows) return; setBusy(true); try { const r = await aiApi.applyTranslations(rows); toast.success(t('ai.menu.applied', { n: r.updated })); setRows(null); } catch { toast.error(t('ai.failed')); } finally { setBusy(false); } };
  return <details className="rounded-2xl border border-gray-200 dark:border-gray-700 p-3 text-gray-900 dark:text-gray-100">
    <summary className="font-bold cursor-pointer min-h-[40px] flex items-center">{t('ai.menu.title')}</summary>
    <p className="text-sm text-gray-500 dark:text-gray-400 my-2">{t('ai.menu.help')}</p>
    <button type="button" disabled={busy} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-40" onClick={run}>{busy && !rows ? t('ai.thinking') : t('ai.menu.run')}</button>
    {rows && (rows.length === 0 ? <p className="text-sm mt-2 text-green-700 dark:text-green-400">{t('ai.menu.none')}</p> : <>
      <div className="overflow-x-auto mt-3 rounded-xl border border-gray-200 dark:border-gray-700"><table className="w-full text-sm"><thead className="bg-gray-50 dark:bg-gray-800 text-gray-500"><tr><th className="px-2 py-1 text-start">{t('ai.menu.name')}</th><th className="px-2 py-1">EN</th><th className="px-2 py-1">AR</th><th className="px-2 py-1">RU</th></tr></thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">{rows.map((r) => <tr key={r.id}><td className="px-2 py-1">{r.name}</td><td className="px-2 py-1" dir="ltr">{r.en}</td><td className="px-2 py-1" dir="rtl">{r.ar}</td><td className="px-2 py-1" dir="ltr">{r.ru}</td></tr>)}</tbody></table></div>
      <button type="button" disabled={busy} className="mt-3 min-h-[48px] px-5 rounded-xl bg-green-600 text-white font-semibold disabled:opacity-40" onClick={apply}>✅ {t('ai.menu.apply')}</button></>)}
  </details>;
}

function AiSettings({ onChanged, open }: { onChanged: () => void; open?: boolean }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['ai-settings'], queryFn: aiApi.settings });
  const [on, setOn] = useState(true), [key, setKey] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { if (q.data) setOn(q.data.enabled); }, [q.data]);
  const save = async (clearKey = false) => { setBusy(true); try { await aiApi.saveSettings({ enabled: on, apiKey: key || undefined, clearKey }); setKey(''); toast.success(t('ai.set.saved')); q.refetch(); onChanged(); } catch { toast.error(t('ai.failed')); } finally { setBusy(false); } };
  return <details open={open} className="rounded-2xl border border-gray-200 dark:border-gray-700 p-3 text-gray-900 dark:text-gray-100">
    <summary className="font-bold cursor-pointer min-h-[40px] flex items-center">{t('ai.set.title')}</summary>
    <div className="space-y-3 mt-2">
      <label className="flex items-center gap-2 min-h-[44px] font-semibold"><input type="checkbox" className="w-5 h-5" checked={on} onChange={(e) => setOn(e.target.checked)} /> {t('ai.set.on')}</label>
      <div><p className="text-sm font-semibold">{t('ai.set.key')} — <span className={q.data?.hasKey ? 'text-green-700 dark:text-green-400' : 'text-amber-700'}>{q.data?.hasKey ? t('ai.set.keySet') : t('ai.set.keyNone')}</span></p>
        <input type="password" autoComplete="off" dir="ltr" className="w-full min-h-[48px] px-3 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 mt-1" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" />
        <p className="text-xs text-gray-500 mt-1">{t('ai.set.keyHelp')}</p></div>
      <div className="flex gap-2"><button type="button" disabled={busy} className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold" onClick={() => save()}>{t('ai.set.save')}</button>
        {q.data?.hasKey && <button type="button" disabled={busy} className="min-h-[48px] px-4 rounded-xl border border-red-400 text-red-600 font-semibold" onClick={() => save(true)}>{t('ai.set.clear')}</button>}</div>
    </div>
  </details>;
}
