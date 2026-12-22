import { pool } from '../db/connection';
import { buildAnalytics, REPORTS, type ReportId } from './analytics';

/** AI assistant — talks to the Anthropic Messages API. Read-only: the model can only read report data (tools) and draw charts. */
export interface AiSettings { enabled: boolean; apiKey: string; model: string }
export const DEFAULT_MODEL = 'claude-sonnet-5-5';

export async function getAiSettings(branchId: number): Promise<AiSettings> {
  const [[r]]: any = await pool.execute('SELECT is_on, api_key, model FROM ai_settings WHERE branch_id = ?', [branchId]);
  const apiKey = (r?.api_key as string) || process.env.ANTHROPIC_API_KEY || '';
  return { enabled: r ? !!r.is_on : !!apiKey, apiKey, model: r?.model || DEFAULT_MODEL };
}
export const aiReady = (s: AiSettings) => s.enabled && !!s.apiKey;

type Msg = { role: 'user' | 'assistant'; content: any };
async function callApi(s: AiSettings, body: any): Promise<any> {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 90_000);
  try {
    const r = await fetch((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': s.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: s.model, max_tokens: 2000, ...body }),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) { const e: any = new Error(j?.error?.message || `AI error ${r.status}`); e.status = r.status; throw e; }
    return j;
  } finally { clearTimeout(to); }
}
const textOf = (j: any) => (j.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n').trim();
const LANGS: Record<string, string> = { he: 'Hebrew', en: 'English', ar: 'Arabic', ru: 'Russian' };

export interface Chart { type: 'bar' | 'line' | 'donut' | 'hbar'; title: string; money: boolean; points: { label: string; value: number }[] }

const TOOLS = [
  { name: 'get_report', description: 'Read a management report of this restaurant for a date range (YYYY-MM-DD, inclusive; paid orders by closing time). Reports: ' + REPORTS.join(', ') + '. summary = totals + comparison with the previous equal period + order types; items = every item sold with quantity/net/share, groups and unsold items; employees = sales/tips/discounts/voids per employee; hours = sales per hour of day; weekdays; days = per day; exceptions = voided items, discounts, cancelled orders; tips; payments = by method; accounting = per day with Z numbers, VAT and payment methods.',
    input_schema: { type: 'object', properties: { report: { type: 'string', enum: REPORTS }, from: { type: 'string' }, to: { type: 'string' } }, required: ['report', 'from', 'to'] } },
  { name: 'show_chart', description: 'Draw a chart for the user from numbers you already read. Use it whenever a picture helps (rankings, trends, shares). At most 2 per answer, at most 12 points each.',
    input_schema: { type: 'object', properties: { type: { type: 'string', enum: ['bar', 'line', 'donut', 'hbar'], description: 'bar = vertical bars (categories), line = trend over time, donut = shares of a whole, hbar = ranked list' }, title: { type: 'string' }, money: { type: 'boolean', description: 'true if the values are money' }, points: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'number' } }, required: ['label', 'value'] } } }, required: ['type', 'title', 'points'] } },
];

function slim(report: string, d: any): any {   // keep tool results small enough for the model
  if (report === 'items') return { ...d, items: d.items.slice(0, 40), unsold: d.unsold.slice(0, 30).map((x: any) => x.name), unsoldCount: d.unsold.length };
  if (report === 'exceptions') return { ...d, voids: d.voids?.slice(0, 25), discounts: d.discounts?.slice(0, 25), itemDiscounts: d.itemDiscounts?.slice(0, 25), cancelled: d.cancelled?.slice(0, 25) };
  if (report === 'days' || report === 'accounting') return { ...d, rows: d.rows?.slice(-62) };
  return d;
}

async function bizName(branchId: number) { const [[b]]: any = await pool.execute('SELECT name FROM branches WHERE id = ?', [branchId]); return b?.name || 'the restaurant'; }
const today = () => new Date().toISOString().slice(0, 10);

/** "Ask your business": a tool-using conversation over the reports. */
export async function askBusiness(branchId: number, history: { role: 'user' | 'assistant'; content: string }[], lang: string): Promise<{ answer: string; charts: Chart[] }> {
  const s = await getAiSettings(branchId);
  if (!aiReady(s)) throw Object.assign(new Error('AI_NOT_CONFIGURED'), { code: 'AI_NOT_CONFIGURED' });
  const name = await bizName(branchId);
  const system = `You are the business analyst built into the iMenu25 restaurant system of "${name}". Today is ${today()} (week starts on Sunday). Answer the owner's/manager's question using ONLY data you read with the get_report tool — never invent numbers. Amounts are in the shop's currency (shekels, ₪). Pick date ranges yourself from the question (e.g. "last week", "this month"); call the tool several times if you need to compare periods. Be brief and concrete: lead with the answer, then 2-4 supporting points, and a practical suggestion when it is useful. Use show_chart when a picture helps. Reply in ${LANGS[lang] || 'English'} (the user's language), plain text without markdown tables or headings; short lines with - are fine. If there is no data for the period, say so.`;
  const msgs: Msg[] = history.slice(-12).map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
  const charts: Chart[] = [];
  for (let step = 0; step < 7; step++) {
    const j = await callApi(s, { system, messages: msgs, tools: TOOLS });
    if (j.stop_reason !== 'tool_use') return { answer: textOf(j) || '…', charts };
    msgs.push({ role: 'assistant', content: j.content });
    const results: any[] = [];
    for (const c of j.content.filter((x: any) => x.type === 'tool_use')) {
      let out: any;
      try {
        if (c.name === 'get_report') {
          const { report, from, to } = c.input || {};
          if (!REPORTS.includes(report) || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) out = { error: 'bad arguments' };
          else out = slim(report, await buildAnalytics(pool, branchId, report as ReportId, from, to));
        } else if (c.name === 'show_chart') {
          if (charts.length < 2) charts.push({ type: c.input.type, title: String(c.input.title || ''), money: c.input.money !== false, points: (c.input.points || []).slice(0, 12).map((p: any) => ({ label: String(p.label), value: Number(p.value) || 0 })) });
          out = { ok: true };
        } else out = { error: 'unknown tool' };
      } catch (e: any) { out = { error: String(e?.message || e) }; }
      let txt = JSON.stringify(out); if (txt.length > 24000) txt = txt.slice(0, 24000) + '…(truncated)';
      results.push({ type: 'tool_result', tool_use_id: c.id, content: txt });
    }
    msgs.push({ role: 'user', content: results });
  }
  return { answer: '…', charts };
}

/** Short written insights for one report and period (with the previous period for context where the report has it). */
export async function insightFor(branchId: number, report: ReportId, from: string, to: string, lang: string): Promise<string> {
  const s = await getAiSettings(branchId);
  if (!aiReady(s)) throw Object.assign(new Error('AI_NOT_CONFIGURED'), { code: 'AI_NOT_CONFIGURED' });
  const data = slim(report, await buildAnalytics(pool, branchId, report, from, to));
  const extra = report === 'summary' ? undefined : slim('summary', await buildAnalytics(pool, branchId, 'summary', from, to));
  const j = await callApi(s, {
    max_tokens: 700,
    system: `You are the analyst of the restaurant "${await bizName(branchId)}". From the JSON data write 3-5 short bullet points ("- ") in ${LANGS[lang] || 'English'}: what stands out (best/worst, change vs the previous period, anomalies such as many voids or discounts, concentration), and end with ONE concrete suggestion. Use only the numbers given; amounts are in shekels (₪). No headings, no preamble.`,
    messages: [{ role: 'user', content: JSON.stringify({ report, from, to, data, summary: extra }).slice(0, 60000) }],
  });
  return textOf(j);
}

/** Translate menu item names (Hebrew primary name → English/Arabic/Russian) for the items that miss a language. */
export async function translateMenu(branchId: number, limit = 40): Promise<{ id: number; name: string; en: string | null; ar: string | null; ru: string | null }[]> {
  const s = await getAiSettings(branchId);
  if (!aiReady(s)) throw Object.assign(new Error('AI_NOT_CONFIGURED'), { code: 'AI_NOT_CONFIGURED' });
  const [rows]: any = await pool.execute(
    `SELECT mi.id, mi.name_primary AS name, mi.name_secondary AS en, mi.name_ar AS ar, mi.name_ru AS ru FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id
     WHERE mg.branch_id = ? AND mi.is_active = 1 AND (COALESCE(mi.name_secondary,'') = '' OR COALESCE(mi.name_ar,'') = '' OR COALESCE(mi.name_ru,'') = '') ORDER BY mg.sort_order, mi.sort_order LIMIT ${Math.max(1, Math.min(60, limit))}`, [branchId]);
  if (!rows.length) return [];
  const j = await callApi(s, {
    max_tokens: 4000,
    system: 'You translate restaurant menu item names. Input: JSON array of {id,name,en,ar,ru}; "name" is the original name (usually Hebrew). Return ONLY a JSON array of {id,en,ar,ru} giving the best natural menu-style translation for EVERY language field, keeping any value already given unchanged. Keep brand/dish names recognisable (e.g. Hummus), no explanations, no code fences.',
    messages: [{ role: 'user', content: JSON.stringify(rows.map((r: any) => ({ id: r.id, name: r.name, en: r.en || '', ar: r.ar || '', ru: r.ru || '' }))) }],
  });
  const t = textOf(j); const a = t.indexOf('['), b = t.lastIndexOf(']');
  const out: any[] = JSON.parse(t.slice(a, b + 1));
  const byId = new Map(out.map((o) => [Number(o.id), o]));
  return rows.map((r: any) => { const o = byId.get(r.id) || {}; return { id: r.id, name: r.name, en: r.en || o.en || null, ar: r.ar || o.ar || null, ru: r.ru || o.ru || null }; });
}
