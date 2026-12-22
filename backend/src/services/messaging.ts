import nodemailer from 'nodemailer';
import { pool } from '../db/connection';

/**
 * Sends a text to a phone through Pulseem (or any HTTP gateway): a request is built from the settings.
 * The body is a template; {{phone}} {{phoneIntl}} {{message}} {{link}} {{sender}} {{user}} {{pass}} {{ref}} are replaced
 * (values are JSON-escaped, so write them inside quotes: "{{message}}").
 */
// Pulseem "Direct Send API" (https://api.pulseem.com/swagger): the data is nested in smsSendData / waSendData; header APIKey.
export const DEFAULT_BASE_URL = 'https://api.pulseem.com';
export const DEFAULT_SMS_BODY = '{"sendId":"{{ref}}","isAsync":false,"smsSendData":{"fromNumber":"{{sender}}","toNumberList":["{{phone}}"],"referenceList":["{{ref}}"],"textList":["{{message}}"]}}';
export const DEFAULT_WA_PATH = '/api/v1/WhatsappApi/SendWhatsAppChat';
// WhatsApp: fromNumber = your verified WhatsApp number (international, e.g. 972501234567). Free text only works inside the 24h chat window; to open a conversation use SendWhatsAppTemplate (templateId + variables).
export const DEFAULT_WA_BODY = '{"sendId":"{{ref}}","waSendData":{"fromNumber":"{{waFrom}}","toNumberList":["{{phoneIntl}}"],"textMessage":"{{message}}"}}';

export type Channel = 'sms' | 'whatsapp';
export interface MailSettings { mailOn: boolean; smtpHost: string; smtpPort: number; smtpSecure: boolean; smtpUser: string; smtpPass: string; mailFrom: string }
export interface MessagingSettings { baseUrl: string; authHeader: string; apiKey: string; username: string; password: string; sender: string; waFrom: string; smsOn: boolean; smsPath: string; smsBody: string; waOn: boolean; waPath: string; waBody: string; publicUrl: string }

export async function loadMail(branchId: number): Promise<MailSettings> {
  const [[r]]: any = await pool.execute('SELECT * FROM messaging_settings WHERE branch_id = ?', [branchId]);
  return { mailOn: !!r?.mail_on, smtpHost: r?.smtp_host || '', smtpPort: Number(r?.smtp_port) || 587, smtpSecure: !!r?.smtp_secure, smtpUser: r?.smtp_user || '', smtpPass: r?.smtp_pass || '', mailFrom: r?.mail_from || '' };
}

export async function loadSettings(branchId: number): Promise<MessagingSettings> {
  const [[r]]: any = await pool.execute('SELECT * FROM messaging_settings WHERE branch_id = ?', [branchId]);
  return {
    baseUrl: r?.base_url || DEFAULT_BASE_URL, authHeader: r?.auth_header || 'APIKey', apiKey: r?.api_key || '', username: r?.username || '', password: r?.password || '',
    sender: r?.sender || '', waFrom: r?.wa_from || '', smsOn: !!r?.sms_on, smsPath: r?.sms_path || '/api/v1/SmsApi/SendSms', smsBody: r?.sms_body || DEFAULT_SMS_BODY,
    waOn: !!r?.wa_on, waPath: r?.wa_path || DEFAULT_WA_PATH, waBody: r?.wa_body || DEFAULT_WA_BODY, publicUrl: r?.public_url || '',
  };
}

/** Israeli mobile numbers: 05X… (local) and 9725X… (international); anything else is kept as digits. */
export function normalizePhone(raw: string): { local: string; intl: string } | null {
  let d = String(raw || '').replace(/[^\d+]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (d.startsWith('972')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  if (!/^\d{8,10}$/.test(d)) return null;
  return { local: '0' + d, intl: '972' + d };
}

const jsonVal = (v: string) => JSON.stringify(v).slice(1, -1);

export async function sendMessage(branchId: number, channel: Channel, rawPhone: string, message: string, link = ''): Promise<{ ok: boolean; status: number; response: string }> {
  const s = await loadSettings(branchId);
  const on = channel === 'sms' ? s.smsOn : s.waOn, path = channel === 'sms' ? s.smsPath : s.waPath, tpl = channel === 'sms' ? s.smsBody : s.waBody;
  if (!on) return { ok: false, status: 0, response: `${channel} sending is switched off (Back Office → Documents → Messaging)` };
  if (!path || !tpl) return { ok: false, status: 0, response: `${channel}: request path / body are not set` };
  const ph = normalizePhone(rawPhone); if (!ph) return { ok: false, status: 0, response: 'Bad phone number' };
  const vars: Record<string, string> = { phone: ph.local, phoneIntl: ph.intl, message, link, sender: s.sender, waFrom: s.waFrom || ph.intl, user: s.username, pass: s.password, ref: `imenu-${Date.now()}` };
  const body = tpl.replace(/\{\{(\w+)\}\}/g, (_m, k) => jsonVal(vars[k] ?? ''));
  const url = s.baseUrl.replace(/\/+$/, '') + (path.startsWith('/') ? path : '/' + path);
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (s.apiKey) headers[s.authHeader || 'APIKey'] = s.apiKey;
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(url, { method: 'POST', headers, body, signal: ctl.signal });
    const text = (await r.text()).slice(0, 400);
    // gateways often answer 200 with an error inside the JSON
    const bad = /"(?:success|isSuccess|ok)"\s*:\s*false/i.test(text) || /"status"\s*:\s*"?(?:error|fail)/i.test(text);
    return { ok: r.ok && !bad, status: r.status, response: text };
  } catch (e: any) { return { ok: false, status: 0, response: e.name === 'AbortError' ? 'The gateway did not answer (timeout)' : String(e.message || e) }; }
  finally { clearTimeout(timer); }
}

/** Sends an email through the branch's own mail server (SMTP). */
export async function sendEmail(branchId: number, to: string, subject: string, html: string, text: string, attachments?: { filename: string; content: Buffer | string; contentType?: string }[]): Promise<{ ok: boolean; response: string }> {
  const m = await loadMail(branchId);
  if (!m.mailOn) return { ok: false, response: 'Email sending is switched off (Back Office → Documents → Messaging)' };
  if (!m.smtpHost) return { ok: false, response: 'The mail server (SMTP host) is not set' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { ok: false, response: 'Bad email address' };
  try {
    const tr = nodemailer.createTransport({ host: m.smtpHost, port: m.smtpPort, secure: m.smtpSecure, auth: m.smtpUser ? { user: m.smtpUser, pass: m.smtpPass } : undefined, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });
    const r = await tr.sendMail({ from: m.mailFrom || m.smtpUser, to, subject, html, text, attachments });
    return { ok: true, response: String(r.response || 'sent').slice(0, 300) };
  } catch (e: any) { return { ok: false, response: String(e.message || e).slice(0, 300) }; }
}
