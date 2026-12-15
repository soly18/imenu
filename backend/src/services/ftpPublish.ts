import { Readable } from 'stream';
import * as ftp from 'basic-ftp';
import { pool } from '../db/connection';

export interface FtpSettings { ftpOn: boolean; ftpHost: string; ftpPort: number; ftpSecure: boolean; ftpSelfSigned: boolean; ftpUser: string; ftpPass: string; ftpDir: string; ftpUrl: string; ftpKeepDays: number }

export async function loadFtp(branchId: number): Promise<FtpSettings> {
  const [[r]]: any = await pool.execute('SELECT * FROM messaging_settings WHERE branch_id = ?', [branchId]);
  return { ftpOn: !!r?.ftp_on, ftpHost: r?.ftp_host || '', ftpPort: Number(r?.ftp_port) || 21, ftpSecure: !!r?.ftp_secure, ftpSelfSigned: !!r?.ftp_self_signed, ftpUser: r?.ftp_user || '', ftpPass: r?.ftp_pass || '',
           ftpDir: r?.ftp_dir || '/', ftpUrl: (r?.ftp_url || '').replace(/\/+$/, ''), ftpKeepDays: Math.max(1, Number(r?.ftp_keep_days) || 14) };
}

const NAME = /^[a-f0-9]{32}\.html$/;

/** Puts one page into the website folder over FTP/FTPS and returns its public link. Old pages (only ours: 32 hex chars .html) are removed. */
export async function publishPage(branchId: number, fileName: string, html: string): Promise<{ ok: boolean; url?: string; response: string }> {
  const s = await loadFtp(branchId);
  if (!s.ftpOn) return { ok: false, response: 'FTP publishing is switched off (Back Office → Documents → Messaging)' };
  if (!s.ftpHost || !s.ftpUrl) return { ok: false, response: 'FTP server or the public address of the folder is not set' };
  if (!NAME.test(fileName)) return { ok: false, response: 'Bad file name' };
  const c = new ftp.Client(20000);
  try {
    await c.access({ host: s.ftpHost, port: s.ftpPort, user: s.ftpUser || 'anonymous', password: s.ftpPass, secure: s.ftpSecure, secureOptions: s.ftpSecure ? { rejectUnauthorized: !s.ftpSelfSigned } : undefined });
    await c.ensureDir(s.ftpDir || '/');
    await c.uploadFrom(Readable.from([Buffer.from(html, 'utf8')]), fileName);
    // housekeeping: customer balances should not stay on a public web folder forever
    try {
      const cutoff = Date.now() - s.ftpKeepDays * 86400000;
      for (const f of await c.list()) if (NAME.test(f.name) && f.modifiedAt && f.modifiedAt.getTime() < cutoff) await c.remove(f.name).catch(() => undefined);
    } catch { /* the page is up; cleaning can wait for the next time */ }
    return { ok: true, url: `${s.ftpUrl}/${fileName}`, response: 'uploaded' };
  } catch (e: any) { return { ok: false, response: String(e.message || e).slice(0, 300) }; }
  finally { c.close(); }
}
