import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { pool } from '../db/connection';
import { reportLines } from './reportPrint';
import { langOf } from './documents';
import { loadSettings, sendEmail, sendMessage, normalizePhone, type Channel } from './messaging';
import { loadFtp, publishPage } from './ftpPublish';
import type { EodReport } from '../../../shared/types';

const e = (s: any) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]!));
const TITLE: Record<string, { x: string; z: string; sent: string }> = {
  he: { x: 'דוח X', z: 'דוח Z מס׳', sent: 'דוח' }, en: { x: 'X report', z: 'Z report no.', sent: 'Report' },
  ar: { x: 'تقرير X', z: 'تقرير Z رقم', sent: 'تقرير' }, ru: { x: 'X-отчёт', z: 'Z-отчёт №', sent: 'Отчёт' },
};

/** The report as a web page: the same lines the printer gets, so the language, the card breakdown and everything else are identical. */
export function reportHtml(r: EodReport, langIn: string): { title: string; html: string; text: string } {
  const lang = langOf(langIn), rtl = lang === 'he' || lang === 'ar', T = TITLE[lang];
  const title = `${r.branchName || ''} · ${r.kind === 'Z' ? `${T.z} ${r.reportNumber ?? ''}` : T.x}`.trim();
  const lines = reportLines(r, lang).filter((l: any) => !l.qr);
  const rows = lines.map((l: any) => {
    if (l.rule) return '<tr><td colspan="2"><hr></td></tr>';
    const style = [l.bold ? 'font-weight:700' : '', l.size && l.size > 28 ? 'font-size:1.25em' : '', l.indent ? `padding-inline-start:${Math.round(l.indent / 2)}px` : '', l.align === 'center' ? 'text-align:center' : ''].filter(Boolean).join(';');
    const left = `${l.lead ? e(l.lead) + ' ' : ''}${e(l.text)}`;
    return l.tail != null ? `<tr><td style="${style}">${left}</td><td class="n" style="${style}">${e(l.tail)}</td></tr>` : `<tr><td colspan="2" style="${style}">${left || '&nbsp;'}</td></tr>`;
  }).join('');
  const html = `<!doctype html><html lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title>
<style>body{font-family:-apple-system,Segoe UI,Arial,sans-serif;background:#f3f4f6;margin:0;padding:12px}.c{max-width:560px;margin:auto;background:#fff;border-radius:12px;padding:16px 18px;box-shadow:0 1px 4px #0002}table{width:100%;border-collapse:collapse}td{padding:3px 0;font-size:15px;vertical-align:top}td.n{text-align:end;white-space:nowrap;padding-inline-start:12px}hr{border:0;border-top:1px solid #ccc;margin:2px 0}</style></head><body><div class="c"><table>${rows}</table></div></body></html>`;
  const text = lines.filter((l: any) => !l.rule).map((l: any) => `${l.lead ? l.lead + ' ' : ''}${l.text}${l.tail != null ? '  ' + l.tail : ''}`.trim()).filter(Boolean).join('\n');
  return { title, html, text };
}

export type ShareChannel = 'email' | Channel;

/** Sends an X / Z report by e-mail (the page in the mail) or by SMS / WhatsApp (a link to the page; without a public address, the headline numbers as text). */
export async function shareReport(branchId: number, r: EodReport, langIn: string, channel: ShareChannel, to: string): Promise<{ ok: boolean; response: string }> {
  const { title, html, text } = reportHtml(r, langIn);
  if (channel === 'email') {
    const rr = await sendEmail(branchId, String(to || '').trim(), title, html, text);
    return { ok: rr.ok, response: rr.response };
  }
  const ph = normalizePhone(String(to || '')); if (!ph) return { ok: false, response: 'Bad phone number' };
  const s = await loadSettings(branchId);
  const token = crypto.randomBytes(16).toString('hex');
  let link = '';
  if ((await loadFtp(branchId)).ftpOn) {
    const up = await publishPage(branchId, `${token}.html`, html);
    if (!up.ok) return { ok: false, response: `FTP: ${up.response}` };
    link = up.url!;
  } else {
    const base = s.publicUrl || process.env.PUBLIC_URL || '';
    if (base) {
      await pool.execute('INSERT INTO shared_reports (token, branch_id, title, html) VALUES (?,?,?,?)', [token, branchId, title.slice(0, 120), html]);
      link = `${base.replace(/\/+$/, '')}/r/${token}`;
    }
  }
  const short = text.split('\n').slice(0, 14).join('\n');
  const msg = link ? `${title}\n${link}` : `${title}\n${short}`;
  const rr = await sendMessage(branchId, channel, ph.local, msg, link);
  return { ok: rr.ok, response: rr.response };
}

/** The public page behind the link (the 32-character random token is the key; pages are kept 30 days) */
export const publicReportRouter = Router();
publicReportRouter.get('/:token([a-f0-9]{32})', async (req: Request, res: Response) => {
  const [[d]]: any = await pool.execute('SELECT html FROM shared_reports WHERE token = ?', [req.params.token]);
  if (!d) return res.status(404).type('text/plain').send('Not found');
  res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
  return res.type('html').send(d.html);
});
export async function cleanSharedReports() { try { await pool.execute('DELETE FROM shared_reports WHERE created_at < NOW() - INTERVAL 30 DAY'); } catch { /* best effort */ } }
