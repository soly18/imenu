import { deviceOnline, deviceSend } from './deviceBridge';
import QRCode from 'qrcode';
import { courseName, FIRE_WORD } from './courses';
import net from 'net';
import path from 'path';
import fs from 'fs';
import { BACKEND_ROOT } from '../paths';
import { Resvg } from '@resvg/resvg-js';
import { pool } from '../db/connection';
import { partLabel, parseSlices, isWhole } from './pizza';
import { getMode, capture } from './printPreview';
import { relayOnline, relaySend } from './printRelay';

/**
 * Bons for network printers (Epson ESC/POS). The bon is drawn as a picture and sent as a raster image, so Hebrew, Arabic and Russian
 * come out right on any printer, whatever its code pages. Default paper: 80 mm = 576 dots (58 mm = 384, 72 mm = 512).
 */
const FONT_DIR = path.join(BACKEND_ROOT, 'assets', 'fonts');
const FONT_FILES = ['NotoSansHebrew_400Regular', 'NotoSansHebrew_700Bold', 'NotoSansArabic_400Regular', 'NotoSansArabic_700Bold', 'NotoSans_400Regular', 'NotoSans_700Bold'].map((f) => path.join(FONT_DIR, f + '.ttf'));
if (!fs.existsSync(FONT_FILES[0])) console.error(`⚠ Bon fonts not found in ${FONT_DIR}: printed bons would have no text`);
const HE = /[\u0590-\u05FF\uFB1D-\uFB4F]/, AR = /[\u0600-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const familyOf = (t: string) => (HE.test(t) ? "'Noto Sans Hebrew','Noto Sans Arabic','Noto Sans'" : AR.test(t) ? "'Noto Sans Arabic','Noto Sans Hebrew','Noto Sans'" : "'Noto Sans','Noto Sans Hebrew','Noto Sans Arabic'");   // every stack holds all three, so a line mixing scripts still draws


/** Width in dots of one single-script run of text. */
const widthCache = new Map<string, number>();
function measure(txt: string, size: number, bold: number): number {
  const key = `${size}|${bold}|${txt}`; const hit = widthCache.get(key); if (hit !== undefined) return hit;
  let w = Math.round(size * 0.6 * txt.length);
  try {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${size * 2}"><text x="0" y="${size * 1.4}" font-family="${familyOf(txt)}" font-size="${size}" font-weight="${bold}">${esc(txt)}</text></svg>`;
    const bb = new Resvg(svg, { font: { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Noto Sans' } }).getBBox();
    if (bb) w = Math.ceil(bb.width);
  } catch { /* keep the estimate */ }
  widthCache.set(key, w); return w;
}
/**
 * A line that mixes Hebrew and Arabic cannot be shaped as one piece (no single font has both), so it is split into runs of one script, each drawn
 * in its own font and placed right to left. `edge` is where the line is anchored (start / middle / end of the visible line).
 */
function mixedRuns(txt: string, x: number, anchor: string, size: number, bold: number, fill: string, deco: string): string | null {
  if (!(HE.test(txt) && AR.test(txt))) return null;
  // letters of one script form a run; punctuation / spaces between them are runs of their own (drawn in the plain font, left to right)
  const runs: { k: string; s: string }[] = [];
  for (const c of txt) { const k = HE.test(c) ? 'h' : AR.test(c) ? 'a' : /[\d]/.test(c) && runs.length && runs[runs.length - 1].k !== 'n' ? runs[runs.length - 1].k : 'n'; if (runs.length && runs[runs.length - 1].k === k) runs[runs.length - 1].s += c; else runs.push({ k, s: c }); }
  const width = (r: { k: string; s: string }) => {
    if (r.k !== 'n') return measure(r.s, size, bold);
    const spaces = (r.s.match(/\s/g) || []).length, rest = r.s.replace(/\s/g, '');
    return spaces * Math.round(size * 0.28) + (rest ? measure(rest, size, bold) : 0);
  };
  const ws = runs.map(width), total = ws.reduce((a, b) => a + b, 0);
  let right = anchor === 'end' ? x : anchor === 'middle' ? x + total / 2 : x + total;
  return runs.map((r, i) => {
    const t = r.k === 'n' ? r.s.replace(/\s+/g, '') : r.s, left = r.k === 'n' && r.s.replace(/\s/g, '') ? r.s.match(/^\s*/)![0].length : 0;
    const x0 = right - (r.k === 'n' ? left * Math.round(size * 0.28) : 0);
    const out = t ? `<text x="${x0}" y="__Y__" font-family="${r.k === 'n' ? familyOf(t) : familyOf(t)}" font-size="${size}" font-weight="${bold}" fill="${fill}" text-anchor="end"${r.k === 'n' ? '' : ' direction="rtl" unicode-bidi="embed"'}${deco}>${esc(t)}</text>` : '';
    right -= ws[i]; return out;
  }).join('');
}

const RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));

const NUM = /^[-+]?[\d,]*\.?\d*$/;       // "1234.50", "-69.50", "+0.10", "18"
const INT_ZONE = 112, FRAC_ZONE = 66;    // px left of the point (up to ~5 digits) and from the point on (".50", even in big type)

export type BonLine = { text: string; qr?: string; lead?: string; size?: number; bold?: boolean; indent?: number; strike?: boolean; invert?: boolean; box?: boolean; gapBefore?: number; tail?: string; rule?: boolean; pizza?: { n: number; marks: { slices: number[]; glyph: number }[] }; glyphs?: number[]; align?: 'start' | 'center' | 'end' };

/** Greedy word wrap with an estimated glyph width (good enough for a bon). */
function wrap(text: string, size: number, maxPx: number): string[] {
  const per = size * 0.6, max = Math.max(4, Math.floor(maxPx / per));
  const out: string[] = []; let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (!cur) cur = w; else if ((cur + ' ' + w).length <= max) cur += ' ' + w; else { out.push(cur); cur = w; }
    while (cur.length > max) { out.push(cur.slice(0, max)); cur = cur.slice(max); }
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}

/** The little picture that stands for one add-on on the pizza drawing and in the list below it (black and white, so every add-on of a pizza gets a different shape). */
function glyphSvg(i: number, x: number, y: number, r: number): string {
  const f = `fill="#000"`, st = `fill="none" stroke="#000" stroke-width="${Math.max(2, r * 0.28)}"`, tri = `${x},${y - r} ${x + r * 0.95},${y + r * 0.8} ${x - r * 0.95},${y + r * 0.8}`;
  switch (i % 9) {
    case 0: return `<circle cx="${x}" cy="${y}" r="${r}" ${f}/>`;
    case 1: return `<circle cx="${x}" cy="${y}" r="${r * 0.85}" ${st}/>`;
    case 2: return `<polygon points="${tri}" ${f}/>`;
    case 3: return `<rect x="${x - r * 0.85}" y="${y - r * 0.85}" width="${r * 1.7}" height="${r * 1.7}" ${f}/>`;
    case 4: return `<polygon points="${x},${y - r * 1.1} ${x + r * 1.1},${y} ${x},${y + r * 1.1} ${x - r * 1.1},${y}" ${f}/>`;
    case 5: return `<path d="M${x - r},${y} H${x + r} M${x},${y - r} V${y + r}" stroke="#000" stroke-width="${Math.max(3, r * 0.45)}" fill="none"/>`;
    case 6: return `<polygon points="${tri}" ${st}/>`;
    case 7: return `<rect x="${x - r * 0.8}" y="${y - r * 0.8}" width="${r * 1.6}" height="${r * 1.6}" ${st}/>`;
    default: return `<path d="M${x - r * 0.85},${y - r * 0.85} L${x + r * 0.85},${y + r * 0.85} M${x + r * 0.85},${y - r * 0.85} L${x - r * 0.85},${y + r * 0.85}" stroke="#000" stroke-width="${Math.max(3, r * 0.45)}" fill="none"/>`;
  }
}
const SPOTS: [number, number][] = [[0.34, 0.3], [0.34, 0.72], [0.56, 0.5], [0.74, 0.22], [0.74, 0.78], [0.9, 0.5]];   // where toppings sit in a slice: (radius share, share across the wedge)

/** Draws the lines (top to bottom) and returns 1-bit raster rows. */
export function renderBon(lines: BonLine[], widthDots = 576, tight = false): { width: number; height: number; bits: Buffer } {
  const W = Math.max(256, Math.min(832, Math.round(widthDots / 8) * 8)), M = 12;
  let y = tight ? 2 : 8; const parts: string[] = [];
  for (const l of lines) {
    const size = l.size || 26, bold = l.bold ? 700 : 400, indent = l.indent || 0, pad = l.box ? 12 : 0;
    const numTail = !!l.tail && NUM.test(l.tail);                     // amounts / counts share one column, the decimal points line up
    const tw = !l.tail ? 0 : numTail ? INT_ZONE + FRAC_ZONE + 16 : Math.round(size * 0.62 * l.tail.length + 16);
    const lw = l.glyphs?.length ? 14 + 28 * l.glyphs.length : l.lead ? Math.round(size * 0.62 * l.lead.length + 12) : 0, avail = W - 2 * M - indent - lw - tw - 2 * pad;
    y += l.gapBefore ?? 6;
    if (l.pizza) {                       // the pizza as a circle, cut into its slices, with every add-on drawn on the slices it covers
      const D = Math.min(330, W - 2 * M - 16), R = D / 2, cx = W / 2, cy = y + R + 24, n = l.pizza.n, ang = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#000" stroke-width="5"/><circle cx="${cx}" cy="${cy}" r="${R - 10}" fill="none" stroke="#000" stroke-width="1.5" stroke-dasharray="4 5"/>`);
      for (let i = 0; i < n; i++) parts.push(`<line x1="${cx}" y1="${cy}" x2="${cx + R * Math.cos(ang(i))}" y2="${cy + R * Math.sin(ang(i))}" stroke="#000" stroke-width="3"/>`);
      for (let i = 0; i < n; i++) {
        const here = l.pizza.marks.filter((m) => m.slices.includes(i)), wedge = (2 * Math.PI) / n;
        here.forEach((m, j) => {
          SPOTS.forEach(([rs, as], k) => {
            if (k % here.length !== j && !(here.length === 1)) return;            // alone in the slice: every spot; sharing: take turns
            const rr = R * (rs * 0.86 + 0.04), a = ang(i) + wedge * (0.18 + 0.64 * as), arc = rr * wedge * 0.5;
            const gr = Math.max(4.5, Math.min(12, arc * 0.5, R * 0.075)) * (here.length > 2 ? 0.72 : here.length > 1 ? 0.85 : 1);
            parts.push(glyphSvg(m.glyph, cx + rr * Math.cos(a), cy + rr * Math.sin(a), gr));
          });
        });
      }
      for (let i = 0; i < n; i++) { const mid = ang(i + 0.5); parts.push(`<text x="${cx + (R + 15) * Math.cos(mid)}" y="${cy + (R + 15) * Math.sin(mid) + 5}" font-family="'Noto Sans'" font-size="15" font-weight="700" text-anchor="middle" fill="#000" >${i + 1}</text>`); }
      y = cy + R + 26; continue;
    }
    if (l.qr) {                          // a QR code (e.g. the payment link of the bill), centred, with its quiet zone
      const q = QRCode.create(l.qr, { errorCorrectionLevel: 'M' }), n = q.modules.size, cell = Math.max(3, Math.min(8, Math.floor(Math.min(300, W - 2 * M) / (n + 8)))), side = (n + 8) * cell, ox = Math.round((W - side) / 2) + 4 * cell;
      for (let r = 0; r < n; r++) { let c = 0; while (c < n) { if (!q.modules.get(r, c)) { c++; continue; } let e = c; while (e < n && q.modules.get(r, e)) e++; parts.push(`<rect x="${ox + c * cell}" y="${y + (r + 4) * cell}" width="${(e - c) * cell}" height="${cell}" fill="#000"/>`); c = e; } }
      y += side; continue;
    }
    if (l.rule) { parts.push(`<line x1="${M}" y1="${y + 4}" x2="${W - M}" y2="${y + 4}" stroke="#000" stroke-width="2"/>`); y += 10; continue; }
    const rows = wrap(l.text, size, avail), lh = Math.round(size * 1.3);
    const top = y, h = rows.length * lh + (l.box || l.invert ? 12 : 0);
    if (l.invert) parts.push(`<rect x="0" y="${top}" width="${W}" height="${h}" fill="#000"/>`);
    if (l.box) parts.push(`<rect x="${M + 2}" y="${top + 2}" width="${W - 2 * M - 4}" height="${h - 4}" fill="none" stroke="#000" stroke-width="3"/>`);
    const rtl = RTL.test(l.text), align = l.align || (rtl ? 'end' : 'start'), col = l.invert ? '#fff' : '#000';
    const deco = l.strike ? ' text-decoration="line-through"' : '';
    const el = (x: number, ty: number, anchor: string, txt: string, isRtl: boolean) => mixedRuns(txt, x, anchor, size, bold, col, deco)?.replace(/__Y__/g, String(ty)) ?? `<text x="${x}" y="${ty}" font-family="${familyOf(txt)}" font-size="${size}" font-weight="${bold}" fill="${col}" text-anchor="${anchor}"${isRtl ? ' direction="rtl" unicode-bidi="embed"' : ''}${deco}>${esc(txt)}</text>`;
    rows.forEach((r, i) => {
      const ty = top + (l.box || l.invert ? 6 : 0) + (i + 1) * lh - Math.round(size * 0.28);
      if (l.tail && i === 0) {
        if (numTail) {
          // The point sits at a fixed x: the whole part ends there, the decimals start there, so 123.45 / 43.21 stack digit under digit.
          const [whole, frac = ''] = l.tail.split('.'), dotX = align === 'end' ? M + pad + INT_ZONE : W - M - pad - FRAC_ZONE;
          parts.push(el(dotX, ty, 'end', whole, false));
          if (l.tail.includes('.')) parts.push(el(dotX, ty, 'start', '.' + frac, false));
        } else parts.push(el(align === 'end' ? M + pad : W - M - pad, ty, align === 'end' ? 'start' : 'end', l.tail, false));
      }
      if (align === 'center') { parts.push(el(W / 2, ty, 'middle', r, rtl)); return; }
      const edge = align === 'end' ? W - M - indent - pad : M + indent + pad, dir = align === 'end' ? -1 : 1;
      if (l.lead && i === 0) parts.push(el(edge, ty, align === 'end' ? 'end' : 'start', l.lead, false));
      if (l.glyphs?.length && i === 0) l.glyphs.forEach((g, k) => parts.push(glyphSvg(g, edge + dir * (14 + 28 * k), ty - size * 0.3, 11)));
      parts.push(el(edge + dir * lw, ty, align === 'end' ? 'end' : 'start', r, rtl));
    });
    y = top + h;
  }
  const H = y + (tight ? 2 : 16);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${parts.join('')}</svg>`;
  const img = new Resvg(svg, { font: { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Noto Sans' }, fitTo: { mode: 'original' } }).render();
  const px = img.pixels, bytesPerRow = W / 8, bits = Buffer.alloc(bytesPerRow * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = (r * W + c) * 4;
    const a = px[i + 3] / 255, lum = (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) * a + 255 * (1 - a);
    if (lum < 150) bits[r * bytesPerRow + (c >> 3)] |= 0x80 >> (c & 7);
  }
  return { width: W, height: H, bits };
}

/** ESC/POS: init, raster image in strips (GS v 0), feed and partial cut. */
export function escposRaster(img: { width: number; height: number; bits: Buffer }, tight = false, noCut = false): Buffer {
  const bpr = img.width / 8, out: Buffer[] = [Buffer.from([0x1b, 0x40])];
  for (let r = 0; r < img.height; r += 128) {
    const rows = Math.min(128, img.height - r);
    out.push(Buffer.from([0x1d, 0x76, 0x30, 0x00, bpr & 255, bpr >> 8, rows & 255, rows >> 8]), img.bits.subarray(r * bpr, (r + rows) * bpr));
  }
  // the cutter sits a few cm behind the print head: push the last lines past it (blank dots, then line feeds) before cutting
  if (noCut) { out.push(Buffer.from([0x1b, 0x64, 0x02])); return Buffer.concat(out); }   // the next print (the invoice) follows on the same strip of paper
  if (tight) { out.push(Buffer.from([0x1b, 0x64, 0x01, 0x1d, 0x56, 0x42, 0x00])); return Buffer.concat(out); }   // slips: no extra blank paper, the printer feeds only what its cutter needs
  out.push(Buffer.from([0x1d, 0x76, 0x30, 0x00, bpr & 255, bpr >> 8, 96, 0]), Buffer.alloc(bpr * 96));
  out.push(Buffer.from([0x1b, 0x64, 0x06, 0x1d, 0x56, 0x42, 0x03]));
  return Buffer.concat(out);
}

/** Every attempt to print is noted for the alert watch (opsAlerts): a printer that keeps failing is reported to the super admin. */
export async function sendToPrinter(address: string, data: Buffer, timeoutMs = 5000): Promise<void> {
  try { await sendToPrinterInner(address, data, timeoutMs); void import('./opsAlerts').then((m) => m.notePrint(address, true)); }
  catch (e: any) { void import('./opsAlerts').then((m) => m.notePrint(address, false, e?.message)); throw e; }
}

async function sendToPrinterInner(address: string, data: Buffer, timeoutMs = 5000): Promise<void> {
  const mode = await getMode();                                  // dev preview: keep the bitmap for the on-screen view
  if (mode !== 'off') capture(address, data);
  if (mode === 'only') return;                                   // no printer needed
  const dm = /^terminal:(\d+)$/i.exec(address.trim());
  if (dm) {                                                      // the printer built into a terminal: only the app on that terminal can reach it
    const tid = Number(dm[1]);
    if (!deviceOnline(tid)) throw new Error(`The built-in printer of terminal ${tid} is not connected (the app must be open on that terminal)`);
    return deviceSend(tid, data, timeoutMs);
  }
  if (relayOnline()) {                                           // the server is not on the printers' network: the relay in the restaurant prints for us
    const m = /^\[?([A-Za-z0-9._-]+)\]?(?::(\d{2,5}))?$/.exec(address.trim());
    if (!m) throw new Error('Bad printer address (use IP:port, e.g. 192.168.1.50:9100)');
    return relaySend(m[1], Number(m[2] || 9100), data, timeoutMs);
  }
  return sendRaw(address, data, timeoutMs);
}

function sendRaw(address: string, data: Buffer, timeoutMs: number): Promise<void> {
  const m = /^\[?([A-Za-z0-9._-]+)\]?(?::(\d{2,5}))?$/.exec(address.trim());
  if (!m) return Promise.reject(new Error('Bad printer address (use IP:port, e.g. 192.168.1.50:9100)'));
  const host = m[1], port = Number(m[2] || 9100);
  return new Promise((resolve, reject) => {
    const s = new net.Socket(); let done = false;
    const end = (e?: Error) => { if (done) return; done = true; s.destroy(); e ? reject(e) : resolve(); };
    s.setTimeout(timeoutMs, () => end(new Error('Printer did not answer (timeout)')));
    s.on('error', (e) => end(e));
    s.connect(port, host, () => s.write(data, (err) => { if (err) return end(err); s.end(); }));
    s.on('close', () => end());
  });
}

type Lang = 'he' | 'en' | 'ar' | 'ru';
const LBL: Record<Lang, { new: string; change: string; cancel: string; table: string; was: string; now: string; test: string; types: Record<string, string> }> = {
  he: { new: 'חדש', change: 'שינוי', cancel: 'ביטול', table: 'שולחן', was: 'היה', now: 'עכשיו', test: 'בדיקת הדפסה', types: { dine_in: 'ישיבה', takeaway: 'טייק אווי', delivery: 'משלוח' } },
  en: { new: 'NEW', change: 'CHANGE', cancel: 'CANCEL', table: 'Table', was: 'was', now: 'now', test: 'PRINT TEST', types: { dine_in: 'Dine in', takeaway: 'Takeaway', delivery: 'Delivery' } },
  ar: { new: 'جديد', change: 'تعديل', cancel: 'إلغاء', table: 'طاولة', was: 'كان', now: 'الآن', test: 'اختبار الطباعة', types: { dine_in: 'داخل المطعم', takeaway: 'سفري', delivery: 'توصيل' } },
  ru: { new: 'НОВЫЙ', change: 'ИЗМЕНЕНИЕ', cancel: 'ОТМЕНА', table: 'Стол', was: 'было', now: 'стало', test: 'ТЕСТ ПЕЧАТИ', types: { dine_in: 'В зале', takeaway: 'С собой', delivery: 'Доставка' } },
};
const langOf = (v: any): Lang => (v === 'en' || v === 'ar' || v === 'ru' ? v : 'he');
const parse = (v: any) => { try { return v ? JSON.parse(v) : []; } catch { return []; } };
/** The name in the bon's language, falling back to the main (Hebrew) name. */
const pick = (lang: Lang, primary: string, secondary?: string | null, ar?: string | null, ru?: string | null) =>
  (lang === 'ar' ? ar : lang === 'ru' ? ru : lang === 'en' ? secondary : null) || primary;

type Row = any;
const shortNo = (n: any) => { const t = String(n); return t.length > 6 ? t.slice(-4) : t; };
type OptNames = Map<number, { primary: string; secondary: string | null; ar: string | null; ru: string | null }>;

const PZ: Record<Lang, { whole: string; slices: string }> = { he: { whole: 'כל הפיצה', slices: 'פרוסות' }, en: { whole: 'WHOLE PIZZA', slices: 'slices' }, ar: { whole: 'البيتزا كاملة', slices: 'شرائح' }, ru: { whole: 'ВСЯ ПИЦЦА', slices: 'куски' } };
/** A pizza's add-ons for the kitchen: a drawing of the cut pizza with every add-on shown on the slices it covers, then one line per add-on (same little picture, the part, the name). */
function pizzaLines(L: BonLine[], choices: any[], n: number, lang: Lang, name: (c: any) => string, strike: boolean) {
  const cs = choices.map((c) => ({ ...c, slices: Array.isArray(c.slices) ? c.slices : parseSlices(c.slices), nm: name(c) })).filter((c) => c.nm);
  if (!cs.length) return;
  const all = Array.from({ length: n }, (_, i) => i);
  const marks = cs.map((c, i) => ({ slices: isWhole(c.slices, n) ? all : (c.slices as number[]), glyph: i }));
  L.push({ text: '', pizza: { n, marks }, gapBefore: 8 });
  // one line per part (the whole pizza, the right half, slice 3 …) with the shape of every add-on on it
  const byPart = new Map<string, { label: string; glyphs: number[]; names: string[]; first: number }>();
  cs.forEach((c, i) => {
    const whole = isWhole(c.slices, n), key = whole ? 'all' : (c.slices as number[]).join(',');
    if (!byPart.has(key)) byPart.set(key, { label: whole ? PZ[lang].whole : partLabel(c.slices as number[], n, lang), glyphs: [], names: [], first: whole ? -1 : (c.slices as number[])[0] });
    const g = byPart.get(key)!; g.glyphs.push(i); g.names.push(c.nm);
  });
  for (const g of [...byPart.values()].sort((a, b) => a.first - b.first)) L.push({ glyphs: g.glyphs, text: `${g.label}: ${g.names.join(', ')}`, size: 28, bold: true, indent: 12, gapBefore: 6, strike });
}

export function bonLines(printerName: string, rows: Row[], opts: OptNames = new Map()): BonLine[] {
  const first = rows[0], lang = langOf(first.lang), T = LBL[lang], kinds = new Set(rows.map((r) => r.kind)), kind = (kinds.size === 1 ? first.kind : 'change') as 'new' | 'change' | 'cancel';
  const when = new Date(first.createdAt);
  const hh = String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0');
  const cname = (c: any) => { const o = c.optionId ? opts.get(c.optionId) : undefined; return o ? pick(lang, o.primary, o.secondary, o.ar, o.ru) : c.namePrimary; };
  const names = (c: any[]) => (c || []).map(cname).filter(Boolean);
  const where = first.tableLabel ? `${T.table} ${first.tableLabel}` : T.types[first.orderType] || first.orderType || '';
  const L: BonLine[] = [
    { text: printerName, size: 34, bold: true, align: 'center', invert: true, gapBefore: 0 },
    { text: T[kind], size: 30, bold: true, align: 'center', box: kind !== 'new', gapBefore: 8 },
    { text: `#${shortNo(first.orderNumber ?? first.orderId)}   ${where}`, size: 36, bold: true, align: 'center', gapBefore: 8 },
    { text: `${hh}   ${when.toLocaleDateString('en-GB')}`, size: 22, align: 'center', gapBefore: 2 },
  ];
  let lastCourse: any = undefined;
  for (const r of rows) {
    if (r.course && r.course !== lastCourse) { const cn = courseName(r.course, lang); L.push({ text: (r.fired ? `${FIRE_WORD[lang]} — ` : '') + cn, size: 30, bold: true, align: 'center', box: true, invert: !!r.fired, gapBefore: 12 }); }
    lastCourse = r.course;
    const cancel = r.kind === 'cancel', ch = names(parse(cancel ? r.oldChoices : r.newChoices)), oldCh = names(parse(r.oldChoices));
    const name = pick(lang, r.namePrimary, r.nameSecondary, r.nameAr, r.nameRu), al = RTL.test(name) ? 'end' : 'start';
    L.push({ lead: `${r.quantity}×`, text: name, size: 34, bold: true, strike: cancel, gapBefore: 14 });
    const rawCh: any[] = parse(cancel ? r.oldChoices : r.newChoices), pn = Number(rawCh.find((c: any) => c.sliceTotal)?.sliceTotal) || 0;
    if (pn) pizzaLines(L, rawCh, pn, lang, cname, cancel);
    else for (const c of ch) L.push({ lead: '+', text: c, size: 26, indent: 22, gapBefore: 2, strike: cancel });
    if (r.kind === 'change') {
      if (r.oldQuantity && r.oldQuantity !== r.quantity) L.push({ text: `${T.was} ${r.oldQuantity}, ${T.now} ${r.quantity}`, size: 24, bold: true, indent: 22, gapBefore: 4, align: al });
      const label = (c: any) => cname(c) + (c.sliceTotal && Array.isArray(c.slices) && c.slices.length < c.sliceTotal ? ` (${partLabel(c.slices, c.sliceTotal, lang)})` : '');
      const nowL = parse(r.newChoices).map(label), gone = parse(r.oldChoices).map(label).filter((n: string) => !nowL.includes(n));
      for (const c of gone) L.push({ lead: '-', text: c, size: 24, indent: 22, strike: true, gapBefore: 2 });
    }
    if (r.notes) L.push({ lead: '!', text: r.notes, size: 26, bold: true, box: true, gapBefore: 6 });
  }
  L.push({ text: ' ', size: 10, gapBefore: 4 });
  return L;
}

async function setStatus(ids: number[], status: 'printed' | 'failed', error: string | null) {
  if (!ids.length) return;
  await pool.query('UPDATE kitchen_tickets SET print_status = ?, print_error = ? WHERE id IN (?)', [status, error ? error.slice(0, 250) : null, ids]);
}

/** Prints the given tickets: one paper bon per printer (network printers only; KDS tabs have nothing to print). Never throws. */
export async function printTickets(ticketIds: number[]): Promise<void> {
  try {
    if (!ticketIds.length) return;
    const [rows]: any = await pool.query(
      `SELECT kt.id, kt.printer_id AS printerId, kt.order_id AS orderId, kt.kind, kt.quantity, kt.old_quantity AS oldQuantity, kt.old_choices AS oldChoices, kt.new_choices AS newChoices, kt.created_at AS createdAt, kt.lang, kt.course, kt.fired,
              mi.name_ar AS nameAr, mi.name_ru AS nameRu,
              COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber, t.label AS tableLabel, o.order_type AS orderType, oi.name_primary AS namePrimary, oi.name_secondary AS nameSecondary, oi.notes,
              p.name AS printerName, p.address, p.kind AS printerKind, p.paper_dots AS paperDots, p.lang AS printerLang
         FROM kitchen_tickets kt
         JOIN printers p ON p.id = kt.printer_id AND p.kind = 'network' AND p.is_active = 1
         JOIN orders o ON o.id = kt.order_id LEFT JOIN tables t ON t.id = o.table_id
         JOIN order_items oi ON oi.id = kt.order_item_id LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
        WHERE kt.id IN (?) ORDER BY kt.id`, [ticketIds]);
    const optIds = new Set<number>();
    for (const r of rows) for (const c of [...parse(r.oldChoices), ...parse(r.newChoices)]) if (c?.optionId) optIds.add(c.optionId);
    const opts: OptNames = new Map();
    if (optIds.size) { const [os]: any = await pool.query('SELECT id, name_primary, name_secondary, name_ar, name_ru FROM choice_options WHERE id IN (?)', [[...optIds]]); for (const o of os) opts.set(o.id, { primary: o.name_primary, secondary: o.name_secondary, ar: o.name_ar, ru: o.name_ru }); }
    const byPrinter = new Map<number, Row[]>();
    for (const r of rows) r.lang = r.printerLang || r.lang;      // the printer's language wins; "same as the app" uses the language of the send
    for (const r of rows) (byPrinter.get(r.printerId) || byPrinter.set(r.printerId, []).get(r.printerId)!).push(r);
    await Promise.all([...byPrinter.values()].map(async (rs) => {
      const ids = rs.map((r: Row) => r.id);
      try {
        const data = escposRaster(renderBon(bonLines(rs[0].printerName, rs, opts), rs[0].paperDots || 576));
        try { await sendToPrinter(rs[0].address || '', data); } catch { await new Promise((r) => setTimeout(r, 1500)); await sendToPrinter(rs[0].address || '', data); }
        await setStatus(ids, 'printed', null);
      } catch (e: any) { console.warn(`Bon print failed (${rs[0].printerName} ${rs[0].address}): ${e.message}`); await setStatus(ids, 'failed', e.message || String(e)); }
    }));
  } catch (e: any) { console.error('printTickets: ' + e.message); }
}

/** A test bon with every script, to check width, cutter and Hebrew / Arabic / Russian. */
export async function printTest(name: string, address: string, paperDots = 576, lang?: string | null): Promise<void> {
  const L: BonLine[] = [
    { text: name, size: 34, bold: true, align: 'center', invert: true, gapBefore: 0 },
    { text: LBL[langOf(lang)].test, size: 30, bold: true, align: 'center', gapBefore: 10 },
    { lead: '2×', text: 'פיצה מרגריטה', size: 34, bold: true, gapBefore: 14 },
    { lead: '+', text: 'בלי בצל, תוספת גבינה', size: 26, indent: 22 },
    { lead: '٢×', text: 'قهوة مع حليب', size: 30, gapBefore: 10 },
    { lead: '1×', text: 'Борщ со сметаной', size: 30, gapBefore: 10 },
    { lead: '3×', text: 'Espresso + extra shot', size: 30, gapBefore: 10 },
    { text: `${paperDots} dots`, size: 22, align: 'center', gapBefore: 10 },
    { text: ' ', size: 10 },
  ];
  await sendToPrinter(address, escposRaster(renderBon(L, paperDots)));
}
