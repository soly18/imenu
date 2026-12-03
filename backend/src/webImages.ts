import dns from 'dns/promises';
import net from 'net';

/** Web image search (Openverse: free, no key, Creative-Commons / public-domain pictures) and a safe downloader. */
const SEARCH_BASE = (process.env.OPENVERSE_URL || 'https://api.openverse.org').replace(/\/+$/, '');

export type WebImage = { id: string; title: string; thumb: string; url: string; creator: string | null; license: string | null; page: string | null };
export type WebSource = { id: string; label: string; kind: 'photo' | 'icon'; site: string; needsKey: string | null; available: boolean };

const UA = 'iMenu25/1.0 (restaurant POS; contact: admin)';
const strip = (h: any) => String(h ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim().slice(0, 80) || null;
async function getJson(url: URL, headers: Record<string, string> = {}): Promise<any> {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(12_000) });
  if (!r.ok) throw new Error(`SEARCH_${r.status}`);
  return r.json();
}
const withParams = (base: string, p: Record<string, string>) => { const u = new URL(base); for (const [k, v] of Object.entries(p)) u.searchParams.set(k, v); return u; };

/** Free picture / icon sites. Keyless ones always work; the others need a free API key in backend/.env. */
const SOURCES: Array<Omit<WebSource, 'available'> & { search: (q: string) => Promise<WebImage[]> }> = [
  { id: 'openverse', label: 'Openverse', kind: 'photo', site: 'https://openverse.org', needsKey: null, search: async (q) => {
    const j = await getJson(withParams(`${SEARCH_BASE}/v1/images/`, { q, page_size: '24', license_type: 'commercial', mature: 'false' }));
    return (j.results || []).filter((x: any) => x.url).map((x: any) => ({
      id: String(x.id), title: String(x.title || '').slice(0, 120), thumb: x.thumbnail || x.url, url: x.url, creator: x.creator || null,
      license: x.license ? `CC ${String(x.license).toUpperCase()}${x.license_version ? ' ' + x.license_version : ''}` : null, page: x.foreign_landing_url || null }));
  } },
  { id: 'wikimedia', label: 'Wikimedia Commons', kind: 'photo', site: 'https://commons.wikimedia.org', needsKey: null, search: async (q) => {
    const base = process.env.WIKIMEDIA_URL || 'https://commons.wikimedia.org/w/api.php';
    const j = await getJson(withParams(base, { action: 'query', generator: 'search', gsrnamespace: '6', gsrsearch: q, gsrlimit: '24', prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: '800', format: 'json' }));
    const pages: any[] = Object.values(j?.query?.pages || {});
    return pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((pg) => ({ pg, ii: pg.imageinfo?.[0] })).filter((x) => x.ii && /^image\/(jpeg|png|webp|gif)/.test(x.ii.mime) && (x.ii.thumburl || x.ii.url)).map(({ pg, ii }) => ({
      id: String(pg.pageid), title: String(pg.title || '').replace(/^File:/, '').slice(0, 120), thumb: ii.thumburl || ii.url, url: ii.thumburl || ii.url,
      creator: strip(ii.extmetadata?.Artist?.value), license: strip(ii.extmetadata?.LicenseShortName?.value), page: ii.descriptionurl || null }));
  } },
  { id: 'icons', label: 'Icons & emoji (Iconify)', kind: 'icon', site: 'https://iconify.design', needsKey: null, search: async (q) => {
    const base = (process.env.ICONIFY_URL || 'https://api.iconify.design').replace(/\/+$/, '');
    const j = await getJson(withParams(`${base}/search`, { query: q, limit: '48', prefixes: 'noto,fluent-emoji-flat,twemoji,openmoji,emojione,fxemoji,streamline-emojis' }));
    return (j.icons || []).map((id: string) => { const [pre, name] = id.split(':'); const url = `${base}/${pre}/${name}.svg?height=256`;
      return { id, title: name.replace(/-/g, ' '), thumb: `${base}/${pre}/${name}.svg?height=96`, url, creator: pre, license: 'Open icon set', page: `https://icon-sets.iconify.design/${pre}/${name}/` }; });
  } },
  { id: 'pixabay', label: 'Pixabay', kind: 'photo', site: 'https://pixabay.com/api/docs/', needsKey: 'PIXABAY_KEY', search: async (q) => {
    const j = await getJson(withParams('https://pixabay.com/api/', { key: process.env.PIXABAY_KEY || '', q, per_page: '24', safesearch: 'true' }));
    return (j.hits || []).map((x: any) => ({ id: String(x.id), title: String(x.tags || '').slice(0, 120), thumb: x.previewURL, url: x.largeImageURL || x.webformatURL, creator: x.user || null, license: 'Pixabay License', page: x.pageURL || null }));
  } },
  { id: 'pexels', label: 'Pexels', kind: 'photo', site: 'https://www.pexels.com/api/', needsKey: 'PEXELS_KEY', search: async (q) => {
    const j = await getJson(withParams('https://api.pexels.com/v1/search', { query: q, per_page: '24' }), { Authorization: process.env.PEXELS_KEY || '' });
    return (j.photos || []).map((x: any) => ({ id: String(x.id), title: String(x.alt || '').slice(0, 120), thumb: x.src?.medium, url: x.src?.large || x.src?.original, creator: x.photographer || null, license: 'Pexels License', page: x.url || null }));
  } },
  { id: 'unsplash', label: 'Unsplash', kind: 'photo', site: 'https://unsplash.com/developers', needsKey: 'UNSPLASH_KEY', search: async (q) => {
    const j = await getJson(withParams('https://api.unsplash.com/search/photos', { query: q, per_page: '24' }), { Authorization: `Client-ID ${process.env.UNSPLASH_KEY || ''}` });
    return (j.results || []).map((x: any) => ({ id: String(x.id), title: String(x.alt_description || x.description || '').slice(0, 120), thumb: x.urls?.small, url: x.urls?.regular, creator: x.user?.name || null, license: 'Unsplash License', page: x.links?.html || null }));
  } },
];

export const listWebSources = (): WebSource[] => SOURCES.map(({ search, ...s }) => ({ ...s, available: !s.needsKey || !!process.env[s.needsKey] }));

export async function searchWebImages(q: string, source = 'openverse'): Promise<WebImage[]> {
  const s = SOURCES.find((x) => x.id === source);
  if (!s) throw new Error('BAD_SOURCE');
  if (s.needsKey && !process.env[s.needsKey]) throw new Error('NO_KEY');
  return (await s.search(q)).filter((x) => x.url && x.thumb);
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
    if (!/^image\/(jpeg|png|webp|gif|svg\+xml)$/.test(mime)) throw new Error('NOT_IMAGE');
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of r.body as any) { n += c.length; if (n > max) throw new Error('TOO_BIG'); chunks.push(Buffer.from(c)); }
    return { mime, buf: Buffer.concat(chunks) };
  }
  throw new Error('FETCH_FAILED');
}
