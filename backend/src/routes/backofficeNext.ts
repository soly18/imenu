import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';

/**
 * The "new Back Office" (Uriel Back Office) next to iMenu25.
 *  - config: a switch in the settings. When it is ON, the Back Office button of the app opens the new one instead of the classic screens.
 *  - hosting: the new Back Office's single-page build is a folder of files on the server (not part of this repository). It is served under
 *    /api/bo/ so it travels with the same address / reverse proxy as the API, and gets a small "← iMenu25" button to come back.
 */
const router = Router();            // /api/backoffice-next  (config)
export const hostRouter = Router(); // /api/bo               (the files)

export const DEFAULT_URL = '/api/bo/';
const flag = async (name: string): Promise<string | null> => { const [[r]]: any = await pool.execute('SELECT value FROM app_flags WHERE name = ?', [name]); return r?.value ?? null; };
const setFlag = (name: string, value: string) => pool.execute('INSERT INTO app_flags (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [name, value]);

export function boDir(): string {
  const cands = [process.env.BACKOFFICE_NEXT_DIR || '', path.resolve(process.cwd(), '..', '..', 'backoffice-next'), path.resolve(process.cwd(), 'backoffice-next')].filter(Boolean);
  return cands.find((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }) || cands[0];
}
const entryFile = (dir: string): string | null => {
  for (const n of ['index.html', 'Uriel-BackOffice.html']) if (fs.existsSync(path.join(dir, n))) return path.join(dir, n);
  try { const h = fs.readdirSync(dir).find((f) => /\.html?$/i.test(f)); return h ? path.join(dir, h) : null; } catch { return null; }
};

async function readConfig() {
  const enabled = (await flag('bo_next')) === 'on';
  const url = (await flag('bo_next_url')) || DEFAULT_URL;
  const builtIn = url === DEFAULT_URL;
  return { enabled, url, builtIn, available: builtIn ? !!entryFile(boDir()) : true };
}

// GET /api/backoffice-next/config — any signed-in user (the Back Office button asks it before opening)
router.get('/config', authenticate, async (_req: AuthRequest, res: Response) => res.json(await readConfig()));

// PUT /api/backoffice-next/config { enabled, url? } — url: empty = the one hosted by this server; or any http(s) address
router.put('/config', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const url = String(req.body?.url ?? '').trim() || DEFAULT_URL;
  if (url !== DEFAULT_URL && !/^https?:\/\/[^\s]+$/i.test(url)) return res.status(400).json({ code: 'BAD_URL' });
  const enabled = !!req.body?.enabled;
  if (enabled && url === DEFAULT_URL && !entryFile(boDir())) return res.status(409).json({ code: 'NOT_INSTALLED', dir: boDir() });
  await setFlag('bo_next_url', url.slice(0, 255)); await setFlag('bo_next', enabled ? 'on' : 'off');
  return res.json({ success: true, ...(await readConfig()) });
});

const INJECT = `<script>(function(){try{var q=new URLSearchParams(location.search).get('return');if(q&&/^(https?|capacitor|ionic):|^\\//i.test(q))sessionStorage.setItem('imenu_return',q)}catch(e){}
var r=null;try{r=sessionStorage.getItem('imenu_return')}catch(e){}if(!r)return;
function go(){var b=document.createElement('a');b.href=r;b.textContent='\\u2190 iMenu25';b.setAttribute('style','position:fixed;z-index:2147483647;bottom:14px;inset-inline-start:14px;background:#ea580c;color:#fff;font:700 15px system-ui,sans-serif;padding:12px 18px;border-radius:999px;box-shadow:0 4px 14px rgba(0,0,0,.3);text-decoration:none');document.body.appendChild(b)}
if(document.body)go();else addEventListener('DOMContentLoaded',go)})();</script>`;

// GET /api/bo/ and /api/bo/<file> — public: the new Back Office does its own sign-in
hostRouter.get(/^\/(.*)$/, (req: Request, res: Response) => {
  const dir = boDir(), entry = entryFile(dir);
  if (!entry) return res.status(404).type('text').send('The new Back Office is not installed on this server (folder: ' + dir + ')');
  const rel = decodeURIComponent((req.params as any)[0] || '');
  const target = rel ? path.resolve(dir, rel) : entry;
  if (target !== entry && (!target.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile())) return res.status(404).end();
  res.removeHeader('Content-Security-Policy');     // its single-page build is made of inline scripts and styles
  res.setHeader('Cache-Control', 'no-cache');
  if (target === entry) {
    const html = fs.readFileSync(entry, 'utf8');
    const at = html.lastIndexOf('</body>');   // the LAST one: the page's own scripts may contain the text '</body>' inside strings
    return res.type('html').send(at >= 0 ? html.slice(0, at) + INJECT + html.slice(at) : html + INJECT);
  }
  return res.sendFile(target);
});

export default router;
