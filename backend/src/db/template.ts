import { pool } from './connection';

/**
 * Copies the Pulseem (SMS / WhatsApp) and mail-server (SMTP) settings of one business to another, so a new business starts
 * with the same messaging set-up as the template business (the demo, number 1). The website publishing (FTP) settings and the
 * public URL are NOT copied — they point at a folder that belongs to one business. Secrets are copied inside the database
 * and are never printed.
 */
export async function copyMessagingSettings(from: number, to: number): Promise<{ copied: boolean; columns: number }> {
  const [cols]: any = await pool.execute(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messaging_settings'`);
  const use = cols.map((r: any) => r.c as string).filter((c: string) => c !== 'branch_id' && !c.startsWith('ftp_') && c !== 'public_url');
  const [[src]]: any = await pool.execute('SELECT branch_id FROM messaging_settings WHERE branch_id = ?', [from]);
  if (!src) return { copied: false, columns: 0 };
  const list = use.map((c: string) => `\`${c}\``).join(', ');
  await pool.execute(
    `INSERT INTO messaging_settings (branch_id, ${list}) SELECT ?, ${list} FROM messaging_settings WHERE branch_id = ?
     ON DUPLICATE KEY UPDATE ${use.map((c: string) => `\`${c}\` = VALUES(\`${c}\`)`).join(', ')}`, [to, from]);
  return { copied: true, columns: use.length };
}
