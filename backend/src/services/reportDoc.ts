import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { Resvg } from '@resvg/resvg-js';
import { pool } from '../db/connection';
import { BACKEND_ROOT } from '../paths';
import { buildAnalytics, type ReportId } from './analytics';
import { LABELS } from './reportLabels';

/**
 * A management report as printable pages: SVG pages with charts and tables. The same pages are used
 * for the HTML export (inline SVG) and for the PDF (each page drawn to a picture by resvg, so Hebrew / Arabic come out right).
 */
const W = 794, H = 1123, M = 40;
const FONT_DIR = path.join(BACKEND_ROOT, 'assets', 'fonts');
const FONT_FILES = ['NotoSansHebrew_400Regular', 'NotoSansHebrew_700Bold', 'NotoSansArabic_400Regular', 'NotoSansArabic_700Bold', 'NotoSans_400Regular', 'NotoSans_700Bold'].map((f) => path.join(FONT_DIR, f + '.ttf'));
const FAMILY = "'Noto Sans','Noto Sans Hebrew','Noto Sans Arabic',Arial,sans-serif";
const PALETTE = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#64748b'];
const esc = (s: any) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));
const num = (v: number, d = 2) => (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const qty = (v: number) => (Math.abs(v - Math.round(v)) < 0.0005 ? String(Math.round(v)) : num(v, 1));
const clip = (s: string, size: number, wPx: number) => { const max = Math.max(3, Math.floor(wPx / (size * 0.56))); return s.length > max ? s.slice(0, max - 1) + '…' : s; };

type Col = { w: number; align?: 'start' | 'end' };
class Doc {
  pages: string[] = [];
  private cur: string[] = [];
  y = 0;
  constructor(private rtl: boolean, private title: string, private sub: string, private biz: string, private foot: string) { this.newPage(true); }
  // logical x (distance from the reading-start edge) -> physical x
  private X(x: number) { return this.rtl ? W - x : x; }
  private A(a: 'start' | 'end' | 'middle') { return a === 'middle' ? 'middle' : (a === 'start') === !this.rtl ? 'start' : 'end'; }
  raw(s: string) { this.cur.push(s); }
  text(x: number, y: number, s: string, o: { size?: number; bold?: boolean; fill?: string; anchor?: 'start' | 'end' | 'middle' } = {}) {
    this.cur.push(`<text x="${this.X(x)}" y="${y}" font-family="${FAMILY}" font-size="${o.size ?? 12}" font-weight="${o.bold ? 700 : 400}" fill="${o.fill ?? '#111827'}" text-anchor="${this.A(o.anchor ?? 'start')}">${esc(s)}</text>`);
  }
  rect(x: number, y: number, w: number, h: number, fill: string, rx = 0) { this.cur.push(`<rect x="${this.rtl ? W - x - w : x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`); }
  private flush() { if (this.cur.length) { this.pages.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${this.cur.join('')}<text x="${W / 2}" y="${H - 18}" font-family="${FAMILY}" font-size="9" fill="#9ca3af" text-anchor="middle">${esc(this.foot)} · ${this.pages.length + 1}</text></svg>`); this.cur = []; } }
  newPage(first = false) {
    this.flush();
    if (first) {
      
      this.cur = [];
      this.cur.push(`<rect x="0" y="0" width="${W}" height="86" fill="#1e3a8a"/>`);
      this.text(M, 38, this.biz, { size: 13, fill: '#bfdbfe' });
      this.text(M, 68, this.title, { size: 24, bold: true, fill: '#ffffff' });
      this.text(W - M, 68, this.sub, { size: 12, fill: '#bfdbfe', anchor: 'end' });
      this.y = 112;
    } else { this.text(M, 36, `${this.title} — ${this.sub}`, { size: 10, fill: '#6b7280' }); this.y = 56; }
  }
  need(h: number) { if (this.y + h > H - 46) this.newPage(); }
  heading(s: string) { this.need(40); this.text(M, this.y + 14, s, { size: 14, bold: true, fill: '#1e3a8a' }); this.y += 26; }
  kpis(items: { label: string; value: string; sub?: string; good?: boolean }[], perRow = 4) {
    const gap = 10, w = (W - 2 * M - gap * (perRow - 1)) / perRow, h = 62;
    for (let i = 0; i < items.length; i += perRow) {
      this.need(h + 10);
      items.slice(i, i + perRow).forEach((it, j) => {
        const x = M + j * (w + gap);
        this.rect(x, this.y, w, h, '#f3f4f6', 8);
        this.text(x + 10, this.y + 20, clip(it.label, 10, w - 20), { size: 10, fill: '#6b7280' });
        this.text(x + 10, this.y + 44, it.value, { size: 18, bold: true });
        if (it.sub) this.text(x + w - 10, this.y + 44, it.sub, { size: 10, bold: true, fill: it.good === false ? '#dc2626' : '#16a34a', anchor: 'end' });
      });
      this.y += h + 10;
    }
  }
  // vertical bars (charts always read left to right)
  bars(data: { label: string; value: number; color?: string }[], h = 190, fmt: (v: number) => string = (v) => num(v, 0)) {
    this.need(h + 40);
    const x0 = M + 44, w = W - 2 * M - 44, top = this.y + 8, base = this.y + h - 18, plotH = base - top - 14, max = Math.max(1, ...data.map((d) => d.value));
    for (let g = 0; g <= 4; g++) { const gy = base - plotH * g / 4; this.cur.push(`<line x1="${x0}" y1="${gy}" x2="${x0 + w}" y2="${gy}" stroke="#e5e7eb"/><text x="${x0 - 6}" y="${gy + 3}" font-family="${FAMILY}" font-size="9" fill="#9ca3af" text-anchor="end">${esc(fmt(max * g / 4))}</text>`); }
    const slot = w / Math.max(1, data.length), bw = Math.min(46, slot * 0.7), best = data.reduce((a, d, i) => (d.value > data[a].value ? i : a), 0);
    data.forEach((d, i) => {
      const bh = plotH * d.value / max, x = x0 + slot * i + (slot - bw) / 2;
      this.cur.push(`<rect x="${x}" y="${base - bh}" width="${bw}" height="${Math.max(bh, d.value > 0 ? 1 : 0)}" rx="3" fill="${d.color ?? (i === best && data.length > 2 ? PALETTE[2] : PALETTE[0])}"/>`);
      if (data.length <= 16 && d.value > 0) this.cur.push(`<text x="${x + bw / 2}" y="${base - bh - 4}" font-family="${FAMILY}" font-size="9" fill="#374151" text-anchor="middle">${esc(fmt(d.value))}</text>`);
      if (data.length <= 16 || i % Math.ceil(data.length / 16) === 0) this.cur.push(`<text x="${x + bw / 2}" y="${base + 13}" font-family="${FAMILY}" font-size="9" fill="#6b7280" text-anchor="middle">${esc(clip(d.label, 9, slot + 6))}</text>`);
    });
    this.y += h + 6;
  }
  line(data: { label: string; value: number }[], h = 170, fmt: (v: number) => string = (v) => num(v, 0)) {
    this.need(h + 30);
    const x0 = M + 44, w = W - 2 * M - 44, top = this.y + 8, base = this.y + h - 18, plotH = base - top - 6, max = Math.max(1, ...data.map((d) => d.value));
    for (let g = 0; g <= 4; g++) { const gy = base - plotH * g / 4; this.cur.push(`<line x1="${x0}" y1="${gy}" x2="${x0 + w}" y2="${gy}" stroke="#e5e7eb"/><text x="${x0 - 6}" y="${gy + 3}" font-family="${FAMILY}" font-size="9" fill="#9ca3af" text-anchor="end">${esc(fmt(max * g / 4))}</text>`); }
    const pts = data.map((d, i) => [x0 + (data.length === 1 ? w / 2 : w * i / (data.length - 1)), base - plotH * d.value / max]);
    if (pts.length > 1) this.cur.push(`<path d="M${pts[0][0]},${base} ${pts.map((p) => `L${p[0]},${p[1]}`).join(' ')} L${pts[pts.length - 1][0]},${base} Z" fill="#2563eb" fill-opacity="0.12"/><polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#2563eb" stroke-width="2.2"/>`);
    if (data.length <= 40) pts.forEach((p) => this.cur.push(`<circle cx="${p[0]}" cy="${p[1]}" r="2.6" fill="#2563eb"/>`));
    const step = Math.ceil(data.length / 10);
    data.forEach((d, i) => { if (i % step === 0 || i === data.length - 1) this.cur.push(`<text x="${pts[i][0]}" y="${base + 13}" font-family="${FAMILY}" font-size="9" fill="#6b7280" text-anchor="middle">${esc(d.label.slice(5) || d.label)}</text>`); });
    this.y += h + 6;
  }
  hbars(data: { label: string; value: number }[], fmt: (v: number) => string = (v) => num(v, 0)) {
    const rowH = 22, labelW = 190;
    this.need(rowH * data.length + 10);
    const max = Math.max(1, ...data.map((d) => d.value)), barMax = W - 2 * M - labelW - 80;
    data.forEach((d, i) => {
      const yy = this.y + i * rowH;
      this.text(M, yy + 14, clip(d.label, 11, labelW - 8), { size: 11 });
      this.cur.push(`<rect x="${this.rtl ? W - M - labelW - barMax * d.value / max : M + labelW}" y="${yy + 3}" width="${Math.max(2, barMax * d.value / max)}" height="14" rx="3" fill="${PALETTE[i % PALETTE.length]}"/>`);
      this.text(M + labelW + barMax * d.value / max + 6, yy + 14, fmt(d.value), { size: 10, fill: '#374151' });
    });
    this.y += rowH * data.length + 8;
  }
  donut(data: { label: string; value: number }[], r = 78) {
    const items = data.filter((d) => d.value > 0), total = items.reduce((a, d) => a + d.value, 0);
    const h = Math.max(r * 2 + 20, items.length * 20 + 16);
    this.need(h);
    if (!total) { this.text(M, this.y + 16, '—', { fill: '#9ca3af' }); this.y += 26; return; }
    const cx = M + r + 10, cy = this.y + r + 8, ri = r * 0.58; let a0 = -Math.PI / 2;
    items.forEach((d, i) => {
      const frac = d.value / total, a1 = a0 + Math.PI * 2 * Math.min(frac, 0.9999), big = frac > 0.5 ? 1 : 0, col = PALETTE[i % PALETTE.length];
      const p = (rad: number, ang: number) => `${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`;
      this.cur.push(`<path d="M${p(r, a0)} A${r},${r} 0 ${big} 1 ${p(r, a1)} L${p(ri, a1)} A${ri},${ri} 0 ${big} 0 ${p(ri, a0)} Z" fill="${col}" stroke="#fff" stroke-width="1.5"/>`);
      const ly = this.y + 12 + i * 20; this.cur.push(`<rect x="${cx + r + 34}" y="${ly - 9}" width="11" height="11" rx="2" fill="${col}"/>`);
      this.cur.push(`<text x="${cx + r + 52}" y="${ly}" font-family="${FAMILY}" font-size="11" fill="#111827">${esc(clip(d.label, 11, 300))}  ·  ${Math.round(frac * 1000) / 10}%</text>`);
      a0 = a1;
    });
    this.y += h;
  }
  table(head: string[], rows: (string | number)[][], cols: Col[], opts: { foot?: (string | number)[]; size?: number } = {}) {
    const size = opts.size ?? 11, rh = size + 11, tw = W - 2 * M, sum = cols.reduce((a, c) => a + c.w, 0);
    const widths = cols.map((c) => tw * c.w / sum);
    const drawRow = (cells: (string | number)[], y: number, o: { bold?: boolean; fill?: string; color?: string }) => {
      if (o.fill) this.rect(M, y, tw, rh, o.fill);
      let x = M; cells.forEach((c, i) => { const al = cols[i].align ?? (i === 0 ? 'start' : 'end'); this.text(al === 'start' ? x + 6 : x + widths[i] - 6, y + rh - 7, clip(String(c), size, widths[i] - 10), { size, bold: o.bold, fill: o.color, anchor: al }); x += widths[i]; });
    };
    this.need(rh * 3);
    drawRow(head, this.y, { bold: true, fill: '#e5e7eb', color: '#374151' }); this.y += rh;
    rows.forEach((r, i) => { if (this.y + rh > H - 46) { this.newPage(); drawRow(head, this.y, { bold: true, fill: '#e5e7eb', color: '#374151' }); this.y += rh; } drawRow(r, this.y, { fill: i % 2 ? '#f9fafb' : undefined }); this.y += rh; });
    if (!rows.length) { this.text(M + 6, this.y + rh - 7, '—', { fill: '#9ca3af' }); this.y += rh; }
    if (opts.foot) { this.need(rh); drawRow(opts.foot, this.y, { bold: true, fill: '#dbeafe' }); this.y += rh; }
    this.y += 10;
  }
  finish(): string[] { this.flush(); return this.pages; }
}

export interface ReportDoc { title: string; pages: string[]; rtl: boolean; lang: string }

export async function buildReportDoc(branchId: number, report: ReportId, from: string, to: string, langIn: string): Promise<ReportDoc> {
  const lang = ['he', 'en', 'ar', 'ru'].includes(langIn) ? langIn : 'en';
  const L = LABELS[lang], t = (k: string) => L[`an.${k}`] ?? k, rtl = lang === 'he' || lang === 'ar';
  const cur = L['common.currency'] || '₪';
  const [[b]]: any = await pool.execute('SELECT name FROM branches WHERE id = ?', [branchId]);
  const d = await buildAnalytics(pool, branchId, report, from, to);
  const range = from === to ? from : `${from} - ${to}`;
  const title = t(`r.${report}`);
  const doc = new Doc(rtl, title, range, String(b?.name || 'iMenu25'), `iMenu25 · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`);
  const m = (v: number) => num(v);
  const wd = (i: number) => new Date(2023, 0, 1 + i).toLocaleDateString(lang === 'he' ? 'he-IL' : lang === 'ar' ? 'ar' : lang === 'ru' ? 'ru-RU' : 'en-US', { weekday: 'long' });
  const meth = (k: string) => t(`m.${k}`);
  const dlt = (c: number, p: number) => (p ? { sub: `${c >= p ? '▲' : '▼'} ${Math.abs(Math.round((c - p) / p * 1000) / 10)}%`, good: c >= p } : {});
  doc.text(M, doc.y - 6, `(${cur})`, { size: 9, fill: '#9ca3af' }); doc.y += 6;

  if (report === 'summary') {
    const c = d.current, p = d.previous;
    doc.kpis([{ label: t('c.net'), value: m(c.net), ...dlt(c.net, p.net) }, { label: t('c.orders'), value: String(c.orders), ...dlt(c.orders, p.orders) }, { label: t('c.avgCheck'), value: m(c.avgCheck), ...dlt(c.avgCheck, p.avgCheck) }, { label: t('c.avgGuest'), value: m(c.avgPerGuest) },
      { label: t('c.guests'), value: String(c.guests) }, { label: t('c.vat'), value: m(c.vat) }, { label: t('c.tips'), value: m(c.tips) }, { label: t('c.discounts'), value: m(c.discounts + c.lineDiscounts) }]);
    const days = await buildAnalytics(pool, branchId, 'days', from, to);
    if (days.rows.length > 1) { doc.heading(t('r.days')); doc.line(days.rows.map((r: any) => ({ label: r.date, value: r.net }))); }
    doc.heading(t('s.byType')); doc.donut(d.byType.map((x: any) => ({ label: t(`type.${x.type}`), value: x.net })));
    const pay = await buildAnalytics(pool, branchId, 'payments', from, to);
    doc.heading(t('r.payments')); doc.donut(pay.rows.map((x: any) => ({ label: meth(x.method), value: x.amount })));
    doc.heading(t('s.exceptions')); doc.table([t('c.kind'), t('c.count'), t('c.amount')], [[t('s.voidedItems'), d.voidedItems.count, m(d.voidedItems.amount)], [t('s.cancelled'), d.cancelledOrders.count, m(d.cancelledOrders.amount)]], [{ w: 3 }, { w: 1 }, { w: 1.5 }]);
  } else if (report === 'items') {
    const top = d.groups.slice(0, 8), rest = d.groups.slice(8).reduce((a: number, g: any) => a + g.net, 0);
    doc.heading(t('s.groups')); doc.donut([...top.map((g: any) => ({ label: g.name, value: g.net })), ...(rest > 0 ? [{ label: '…', value: rest }] : [])]);
    doc.heading(t('s.bestItems')); doc.hbars(d.items.slice(0, 10).map((i: any) => ({ label: i.name, value: i.net })), m);
    doc.heading(t('s.groups')); doc.table([t('c.group'), t('c.qty'), t('c.net'), t('c.share')], d.groups.map((g: any) => [g.name, qty(g.qty), m(g.net), `${g.share}%`]), [{ w: 4 }, { w: 1 }, { w: 1.5 }, { w: 1 }]);
    doc.heading(t('s.bestItems')); doc.table([t('c.item'), t('c.group'), t('c.qty'), t('c.net'), t('c.share')], d.items.slice(0, 60).map((i: any) => [i.name, i.groupName, qty(i.qty), m(i.net), `${i.share}%`]), [{ w: 4 }, { w: 3, align: 'start' }, { w: 1 }, { w: 1.5 }, { w: 1 }], { size: 10 });
    if (d.items.length > 60) { doc.heading(t('s.worstItems')); doc.table([t('c.item'), t('c.group'), t('c.qty'), t('c.net')], [...d.items].slice(-15).reverse().map((i: any) => [i.name, i.groupName, qty(i.qty), m(i.net)]), [{ w: 4 }, { w: 3, align: 'start' }, { w: 1 }, { w: 1.5 }], { size: 10 }); }
    doc.heading(`${t('s.unsold')} (${d.unsold.length})`); doc.table([t('c.item'), t('c.group')], d.unsold.slice(0, 80).map((i: any) => [i.name, i.groupName]), [{ w: 3 }, { w: 3, align: 'start' }], { size: 10 });
  } else if (report === 'employees') {
    doc.heading(t('c.net')); doc.bars(d.rows.map((r: any) => ({ label: r.name, value: r.net })), 200, m);
    doc.heading(t('r.employees'));
    doc.table([t('c.employee'), t('c.orders'), t('c.net'), t('c.avgCheck'), t('c.tips'), t('c.discounts'), t('c.voids')], d.rows.map((r: any) => [r.name, r.orders, m(r.net), m(r.avgCheck), m(r.tips), m(r.discounts), `${r.voids} · ${m(r.voidAmount)}`]), [{ w: 3 }, { w: 1 }, { w: 1.5 }, { w: 1.5 }, { w: 1.2 }, { w: 1.4 }, { w: 2 }], { size: 10 });
  } else if (report === 'hours') {
    doc.heading(t('c.net')); doc.bars(d.rows.map((r: any) => ({ label: String(r.hour).padStart(2, '0'), value: r.net })), 210, m);
    doc.table([t('c.hour'), t('c.orders'), t('c.net')], d.rows.filter((r: any) => r.orders > 0).map((r: any) => [`${String(r.hour).padStart(2, '0')}:00`, r.orders, m(r.net)]), [{ w: 2 }, { w: 1 }, { w: 2 }]);
  } else if (report === 'weekdays') {
    doc.heading(t('c.avgDay')); doc.bars(d.rows.map((r: any) => ({ label: wd(r.weekday), value: r.avgPerDay })), 210, m);
    doc.table([t('c.weekday'), t('c.orders'), t('c.net'), t('c.avgDay')], d.rows.map((r: any) => [wd(r.weekday), r.orders, m(r.net), m(r.avgPerDay)]), [{ w: 3 }, { w: 1 }, { w: 2 }, { w: 2 }]);
  } else if (report === 'days') {
    doc.heading(t('c.net')); if (d.rows.length > 31) doc.line(d.rows.map((r: any) => ({ label: r.date, value: r.net })), 200, m); else doc.bars(d.rows.map((r: any) => ({ label: r.date.slice(5), value: r.net })), 200, m);
    doc.table([t('c.date'), t('c.orders'), t('c.net'), t('c.tips')], d.rows.map((r: any) => [r.date, r.orders, m(r.net), m(r.tips)]), [{ w: 2 }, { w: 1 }, { w: 2 }, { w: 1.5 }], { foot: [t('c.total'), d.rows.reduce((a: number, r: any) => a + r.orders, 0), m(d.rows.reduce((a: number, r: any) => a + r.net, 0)), m(d.rows.reduce((a: number, r: any) => a + r.tips, 0))] });
  } else if (report === 'exceptions') {
    const tm = (s: string) => String(new Date(s).toISOString()).slice(0, 16).replace('T', ' ');
    doc.kpis([{ label: t('s.voidedItems'), value: m(d.totals.voids) }, { label: t('s.orderDiscounts'), value: m(d.totals.discounts) }, { label: t('s.itemDiscounts'), value: m(d.totals.itemDiscounts) }, { label: t('s.cancelled'), value: m(d.totals.cancelled) }]);
    doc.donut([{ label: t('s.voidedItems'), value: d.totals.voids }, { label: t('s.orderDiscounts'), value: d.totals.discounts }, { label: t('s.itemDiscounts'), value: d.totals.itemDiscounts }, { label: t('s.cancelled'), value: d.totals.cancelled }]);
    doc.heading(t('s.voidedItems')); doc.table([t('c.item'), t('c.reason'), t('c.employee'), t('c.time'), t('c.amount')], d.voids.slice(0, 60).map((r: any) => [`${r.name} ×${qty(r.qty)}`, r.reason || '—', r.employee || '—', tm(r.at), m(r.amount)]), [{ w: 3 }, { w: 2, align: 'start' }, { w: 2, align: 'start' }, { w: 2 }, { w: 1.3 }], { size: 10 });
    doc.heading(t('s.orderDiscounts')); doc.table([t('c.label'), t('c.employee'), t('c.order'), t('c.time'), t('c.amount')], d.discounts.slice(0, 60).map((r: any) => [r.label, r.employee || '—', r.orderNumber, tm(r.at), m(r.amount)]), [{ w: 3 }, { w: 2, align: 'start' }, { w: 1 }, { w: 2 }, { w: 1.3 }], { size: 10 });
    doc.heading(t('s.cancelled')); doc.table([t('c.order'), t('c.employee'), t('c.time'), t('c.amount')], d.cancelled.slice(0, 60).map((r: any) => [r.orderNumber, r.employee || '—', tm(r.at), m(r.amount)]), [{ w: 1 }, { w: 3, align: 'start' }, { w: 2 }, { w: 1.5 }], { size: 10 });
  } else if (report === 'tips') {
    const cash = d.employees.reduce((a: number, r: any) => a + r.cash, 0), card = d.employees.reduce((a: number, r: any) => a + r.card, 0);
    doc.kpis([{ label: t('c.tips'), value: m(d.total) }, { label: t('c.cash'), value: m(cash) }, { label: t('c.card'), value: m(card) }]);
    doc.heading(t('s.tipsByDay')); doc.bars(d.byDay.map((r: any) => ({ label: r.date.slice(5), value: r.tips })), 190, m);
    doc.heading(t('c.cash') + ' / ' + t('c.card')); doc.donut([{ label: t('c.cash'), value: cash }, { label: t('c.card'), value: card }]);
    doc.heading(t('s.tipsByEmployee')); doc.table([t('c.employee'), t('c.orders'), t('c.cash'), t('c.card'), t('c.tips')], d.employees.map((r: any) => [r.name, r.orders, m(r.cash), m(r.card), m(r.tips)]), [{ w: 3 }, { w: 1 }, { w: 1.5 }, { w: 1.5 }, { w: 1.5 }]);
  } else if (report === 'payments') {
    doc.donut(d.rows.map((r: any) => ({ label: meth(r.method), value: r.amount })), 90);
    doc.table([t('c.method'), t('c.count'), t('c.amount'), t('c.share'), t('c.tips')], d.rows.map((r: any) => [meth(r.method), r.count, m(r.amount), `${r.share}%`, m(r.tips)]), [{ w: 3 }, { w: 1 }, { w: 2 }, { w: 1 }, { w: 1.5 }], { foot: [t('c.total'), d.rows.reduce((a: number, r: any) => a + r.count, 0), m(d.total), '', m(d.tips)] });
  } else {
    doc.heading(t('c.net')); if (d.rows.length > 31) doc.line(d.rows.map((r: any) => ({ label: r.date, value: r.net })), 170, m); else doc.bars(d.rows.map((r: any) => ({ label: r.date.slice(5), value: r.net })), 190, m);
    const head = [t('c.date'), 'Z', t('c.orders'), t('c.gross'), t('c.discounts'), t('c.net'), t('c.vat'), ...d.methods.map(meth), t('c.tips')];
    const cols: Col[] = [{ w: 1.7 }, { w: 0.8 }, { w: 1 }, ...Array(4 + d.methods.length + 1).fill({ w: 1.5 })]; cols[1] = { w: 0.8 };
    doc.table(head, d.rows.map((r: any) => [r.date, r.z || '—', r.orders, m(r.gross), m(r.discounts), m(r.net), m(r.vat), ...d.methods.map((k: string) => m(r.methods[k] || 0)), m(r.tips)]), cols,
      { size: d.methods.length > 3 ? 8 : 9, foot: [t('c.total'), '', d.totals.orders, m(d.totals.gross), m(d.totals.discounts), m(d.totals.net), m(d.totals.vat), ...d.methods.map((k: string) => m(d.totals.methods[k] || 0)), m(d.totals.tips)] });
  }
  return { title, pages: doc.finish(), rtl, lang };
}

export function toHtml(doc: ReportDoc, bizTitle = 'iMenu25'): string {
  return `<!doctype html><html lang="${doc.lang}" dir="${doc.rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(bizTitle)} — ${esc(doc.title)}</title>
<style>body{margin:0;background:#e5e7eb;font-family:${FAMILY}}.page{background:#fff;max-width:794px;margin:16px auto;box-shadow:0 2px 12px rgba(0,0,0,.18)}.page svg{display:block;width:100%;height:auto}@media print{body{background:#fff}.page{margin:0;box-shadow:none;max-width:none;page-break-after:always}@page{size:A4;margin:0}}</style></head><body>${doc.pages.map((p) => `<div class="page">${p}</div>`).join('\n')}</body></html>`;
}

/** PDF: every page is drawn to a picture (so Hebrew / Arabic come out right) and put on an A4 page. */
export function toPdf(doc: ReportDoc): Buffer {
  const scale = 1.6, pw = 595.28, ph = 841.89;
  const objs: Buffer[] = [], add = (b: Buffer | string) => { objs.push(Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1')); return objs.length; };
  const kids: number[] = [];
  add(''); add('');     // 1 = catalog, 2 = pages (filled in below)
  for (const svg of doc.pages) {
    const img = new Resvg(svg, { font: { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Noto Sans' }, fitTo: { mode: 'zoom', value: scale }, background: '#ffffff' }).render();
    const rgba = img.pixels, n = img.width * img.height, rgb = Buffer.alloc(n * 3);
    for (let i = 0, j = 0; i < n; i++) { const a = rgba[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) rgb[j++] = Math.round(rgba[i * 4 + c] * a + 255 * (1 - a)); }
    const z = zlib.deflateSync(rgb, { level: 6 });
    const imgId = add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${z.length} >>\nstream\n`, 'latin1'), z, Buffer.from('\nendstream', 'latin1')]));
    const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    const contId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contId} 0 R >>`));
  }
  objs[0] = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1');
  objs[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`, 'latin1');
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')], offsets: number[] = []; let pos = parts[0].length;
  objs.forEach((o, i) => { offsets.push(pos); const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), o, Buffer.from('\nendobj\n', 'latin1')]); parts.push(b); pos += b.length; });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF`;
  parts.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(parts);
}
