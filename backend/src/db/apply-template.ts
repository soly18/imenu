/**
 *   npx ts-node src/db/apply-template.ts --to 2 [--from 1]
 * Copies the template business's (default: 1, the demo) Pulseem + mail-server settings into business --to.
 */
import { pool } from './connection';
import { copyMessagingSettings } from './template';
const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
(async () => {
  const to = Number(arg('to')), from = Number(arg('from') ?? 1);
  if (!to || to === from) { console.error('--to <business number> is required (and differs from --from)'); process.exit(1); }
  const r = await copyMessagingSettings(from, to);
  console.log(r.copied ? `✅ Pulseem + mail-server settings of business ${from} copied to business ${to} (${r.columns} fields).` : `Business ${from} has no messaging settings saved — nothing to copy.`);
  await pool.end();
})().catch((e) => { console.error('❌', e.message || e); process.exit(1); });
