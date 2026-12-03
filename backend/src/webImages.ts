import dns from 'dns/promises';
import net from 'net';

/** Web image search (Openverse: free, no key, Creative-Commons / public-domain pictures) and a safe downloader. */
const SEARCH_BASE = (process.env.OPENVERSE_URL || 'https://api.openverse.org').replace(/\/+$/, '');

export type WebImage = { id: string; title: string; thumb: string; url: string; creator: string | null; license: string | null; page: string | null };

export async function searchWebImages(q: string): Promise<WebImage[]> {
  const u = new URL(`${SEARCH_BASE}/v1/images/`);
  u.searchParams.set('q', q); u.searchParams.set('page_size', '24'); u.searchParams.set('license_type', 'commercial'); u.searchParams.set('mature', 'false');
  const r = await fetch(u, { headers: { 'User-Agent': 'iMenu25/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
  if (!r.ok) throw new Error(`SEARCH_${r.status}`);
  const j: any = await r.json();
  return (j.results || []).filter((x: any) => x.url).map((x: any) => ({
    id: String(x.id), title: String(x.title || '').slice(0, 120), thumb: x.thumbnail || x.url, url: x.url,
    creator: x.creator || null, license: x.license ? `CC ${String(x.license).toUpperCase()}${x.license_version ? ' ' + x.license_version : ''}` : null, page: x.foreign_landing_url || null,
  }));
}

const privateIp = (ip: string): boolean => {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
};

async function assertPublic(u: URL, allowPrivate: boolean) {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('BAD_URL');
  if (u.username || u.password) throw new Error('BAD_URL');
  if (!allowPrivate && u.port && u.port !== '80' && u.port !== '443') throw new Error('BLOCKED');
  if (allowPrivate) return;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new Error('BLOCKED');   // never reach the shop's own network
}

/** Downloads a picture from a public web address: http(s) only, no private addresses, ≤ 8 MB, image types only. */
export async function fetchWebImage(url: string, opts: { allowPrivate?: boolean; maxBytes?: number } = {}): Promise<{ mime: string; buf: Buffer }> {
  const max = opts.maxBytes ?? 8_000_000;
  let cur: URL; try { cur = new URL(url); } catch { throw new Error('BAD_URL'); }
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(cur, !!opts.allowPrivate);
    const r = await fetch(cur, { redirect: 'manual', headers: { 'User-Agent': 'iMenu25/1.0', Accept: 'image/*' }, signal: AbortSignal.timeout(15_000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { cur = new URL(r.headers.get('location')!, cur); continue; }
    if (!r.ok) throw new Error('FETCH_FAILED');
    const mime = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) throw new Error('NOT_IMAGE');
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of r.body as any) { n += c.length; if (n > max) throw new Error('TOO_BIG'); chunks.push(Buffer.from(c)); }
    return { mime, buf: Buffer.concat(chunks) };
  }
  throw new Error('FETCH_FAILED');
}
