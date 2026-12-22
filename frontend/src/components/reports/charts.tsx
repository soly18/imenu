import { useState } from 'react';

// Small dependency-free SVG charts (touch friendly: tap a bar / slice / point to see its value).
export const PALETTE = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#475569'];

const nice = (max: number) => { if (max <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(max))); const f = max / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
const short = (v: number) => (Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e4 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v * 100) / 100));

function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3">{title && <div className="text-sm font-bold text-gray-700 dark:text-gray-200 mb-2">{title}</div>}{children}</div>;
}

export type Pt = { label: string; value: number; color?: string };

/** Vertical bars. */
export function BarChart({ title, data, fmt, height = 190, highlightMax = true }: { title?: string; data: Pt[]; fmt: (v: number) => string; height?: number; highlightMax?: boolean }) {
  const [sel, setSel] = useState<number | null>(null);
  const W = 600, padL = 38, padB = 24, padT = 14, H = height;
  const maxV = nice(Math.max(1, ...data.map((d) => d.value)));
  const n = Math.max(1, data.length), slot = (W - padL - 6) / n, bw = Math.min(46, slot * 0.7);
  const best = data.reduce((a, d, i) => (d.value > (data[a]?.value ?? -1) ? i : a), 0);
  const every = Math.ceil(n / 12);
  return <Card title={title}>
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img">
      {[0, 0.25, 0.5, 0.75, 1].map((f) => { const y = padT + (H - padT - padB) * (1 - f); return <g key={f}><line x1={padL} x2={W} y1={y} y2={y} stroke="#9ca3af" strokeOpacity="0.25" /><text x={padL - 4} y={y + 3} fontSize="10" textAnchor="end" fill="#9ca3af">{short(maxV * f)}</text></g>; })}
      {data.map((d, i) => {
        const h = (H - padT - padB) * (d.value / maxV), x = padL + slot * i + (slot - bw) / 2, y = H - padB - h;
        const color = d.color ?? (highlightMax && i === best && n > 1 ? PALETTE[2] : PALETTE[0]);
        return <g key={i} onClick={() => setSel(sel === i ? null : i)} style={{ cursor: 'pointer' }}>
          <rect x={padL + slot * i} y={padT} width={slot} height={H - padT - padB} fill="transparent" />
          <rect x={x} y={y} width={bw} height={Math.max(h, d.value > 0 ? 1 : 0)} rx="4" fill={color} opacity={sel === null || sel === i ? 1 : 0.45} />
          {(n <= 12 || i % every === 0) && <text x={x + bw / 2} y={H - 8} fontSize="10" textAnchor="middle" fill="#6b7280">{d.label}</text>}
          {n <= 8 && sel === null && d.value > 0 && <text x={x + bw / 2} y={y - 3} fontSize="10" textAnchor="middle" fill="#6b7280">{short(d.value)}</text>}
        </g>;
      })}
      {sel !== null && data[sel] && (() => { const x = Math.min(Math.max(padL + slot * sel + slot / 2, 70), W - 70); return <g><rect x={x - 62} y={0} width="124" height="22" rx="6" fill="#111827" /><text x={x} y={15} fontSize="11" textAnchor="middle" fill="#fff">{data[sel].label} · {fmt(data[sel].value)}</text></g>; })()}
    </svg>
  </Card>;
}

/** Line / area chart. */
export function LineChart({ title, data, fmt, height = 190 }: { title?: string; data: Pt[]; fmt: (v: number) => string; height?: number }) {
  const [sel, setSel] = useState<number | null>(null);
  const W = 600, padL = 38, padB = 24, padT = 14, padR = 10, H = height;
  const maxV = nice(Math.max(1, ...data.map((d) => d.value)));
  const n = data.length, px = (i: number) => padL + (n <= 1 ? (W - padL - padR) / 2 : ((W - padL - padR) * i) / (n - 1)), py = (v: number) => padT + (H - padT - padB) * (1 - v / maxV);
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(d.value).toFixed(1)}`).join(' ');
  const every = Math.ceil(n / 8);
  return <Card title={title}>
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img">
      <defs><linearGradient id="lcg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={PALETTE[0]} stopOpacity="0.35" /><stop offset="1" stopColor={PALETTE[0]} stopOpacity="0" /></linearGradient></defs>
      {[0, 0.25, 0.5, 0.75, 1].map((f) => { const y = padT + (H - padT - padB) * (1 - f); return <g key={f}><line x1={padL} x2={W - padR} y1={y} y2={y} stroke="#9ca3af" strokeOpacity="0.25" /><text x={padL - 4} y={y + 3} fontSize="10" textAnchor="end" fill="#9ca3af">{short(maxV * f)}</text></g>; })}
      {n > 1 && <path d={`${path} L${px(n - 1)},${H - padB} L${px(0)},${H - padB} Z`} fill="url(#lcg)" />}
      <path d={path} fill="none" stroke={PALETTE[0]} strokeWidth="2.5" strokeLinejoin="round" />
      {data.map((d, i) => <g key={i} onClick={() => setSel(sel === i ? null : i)} style={{ cursor: 'pointer' }}>
        <circle cx={px(i)} cy={py(d.value)} r={sel === i ? 6 : n > 31 ? 0 : 3.5} fill={PALETTE[0]} />
        <circle cx={px(i)} cy={py(d.value)} r="14" fill="transparent" />
        {(n <= 8 || i % every === 0) && <text x={px(i)} y={H - 8} fontSize="10" textAnchor="middle" fill="#6b7280">{d.label}</text>}
      </g>)}
      {sel !== null && data[sel] && (() => { const x = Math.min(Math.max(px(sel), 70), W - 70); return <g><rect x={x - 62} y={0} width="124" height="22" rx="6" fill="#111827" /><text x={x} y={15} fontSize="11" textAnchor="middle" fill="#fff">{data[sel].label} · {fmt(data[sel].value)}</text></g>; })()}
    </svg>
  </Card>;
}

/** Donut (pie with a hole) + legend. Tap a slice or legend row to highlight it. */
export function DonutChart({ title, data, fmt, centerLabel }: { title?: string; data: Pt[]; fmt: (v: number) => string; centerLabel?: string }) {
  const [sel, setSel] = useState<number | null>(null);
  const rows = data.filter((d) => d.value > 0);
  const total = rows.reduce((a, d) => a + d.value, 0);
  const R = 70, r = 42, C = 80;
  let a0 = -Math.PI / 2;
  const slices = rows.map((d, i) => {
    const frac = d.value / total, a1 = a0 + frac * Math.PI * 2 - (rows.length > 1 ? 0.012 : 0), large = a1 - a0 > Math.PI ? 1 : 0;
    const full = rows.length === 1;
    const p = full
      ? `M${C},${C - R} A${R},${R} 0 1 1 ${C - 0.01},${C - R} L${C - 0.01},${C - r} A${r},${r} 0 1 0 ${C},${C - r} Z`
      : `M${C + R * Math.cos(a0)},${C + R * Math.sin(a0)} A${R},${R} 0 ${large} 1 ${C + R * Math.cos(a1)},${C + R * Math.sin(a1)} L${C + r * Math.cos(a1)},${C + r * Math.sin(a1)} A${r},${r} 0 ${large} 0 ${C + r * Math.cos(a0)},${C + r * Math.sin(a0)} Z`;
    a0 += frac * Math.PI * 2; return { p, color: d.color ?? PALETTE[i % PALETTE.length], d, frac };
  });
  const s = sel !== null ? slices[sel] : null;
  return <Card title={title}>
    {total <= 0 ? <p className="text-sm text-gray-400 py-6 text-center">—</p> :
      <div className="flex items-center gap-4 flex-wrap justify-center">
        <svg viewBox="0 0 160 160" className="w-40 h-40 shrink-0" role="img">
          {slices.map((x, i) => <path key={i} d={x.p} fill={x.color} opacity={sel === null || sel === i ? 1 : 0.4} onClick={() => setSel(sel === i ? null : i)} style={{ cursor: 'pointer' }} />)}
          <text x={C} y={C - 2} textAnchor="middle" fontSize={s ? 15 : 13} fontWeight="700" fill="currentColor" className="text-gray-900 dark:text-gray-100">{s ? `${Math.round(s.frac * 1000) / 10}%` : fmt(total)}</text>
          <text x={C} y={C + 14} textAnchor="middle" fontSize="9" fill="#9ca3af">{s ? s.d.label : centerLabel ?? ''}</text>
        </svg>
        <ul className="text-sm space-y-1 min-w-[140px]">
          {slices.map((x, i) => <li key={i} className={`flex items-center gap-2 cursor-pointer min-h-[28px] ${sel === null || sel === i ? '' : 'opacity-50'}`} onClick={() => setSel(sel === i ? null : i)}>
            <span className="w-3 h-3 rounded-sm shrink-0" style={{ background: x.color }} />
            <span className="flex-1 text-gray-800 dark:text-gray-100">{x.d.label}</span>
            <span className="text-gray-500 tabular-nums" dir="ltr">{Math.round(x.frac * 1000) / 10}%</span>
          </li>)}
        </ul>
      </div>}
  </Card>;
}

/** Horizontal ranked bars (names left, value right). */
export function HBarChart({ title, data, fmt }: { title?: string; data: Pt[]; fmt: (v: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return <Card title={title}>
    <div className="space-y-2">
      {data.map((d, i) => <div key={i}>
        <div className="flex justify-between gap-2 text-sm"><span className="truncate text-gray-800 dark:text-gray-100">{d.label}</span><span className="tabular-nums text-gray-500 shrink-0" dir="ltr">{fmt(d.value)}</span></div>
        <div className="h-3 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden"><div className="h-3 rounded-full" style={{ width: `${(d.value / max) * 100}%`, background: d.color ?? PALETTE[i % PALETTE.length] }} /></div>
      </div>)}
      {data.length === 0 && <p className="text-sm text-gray-400 text-center py-4">—</p>}
    </div>
  </Card>;
}
