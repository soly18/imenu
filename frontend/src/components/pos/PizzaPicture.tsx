import { useMemo } from 'react';

/**
 * The pizza as a picture, cut into n slices (slice 1 starts at 12 o'clock, clockwise). Every add-on is drawn as its own little pieces
 * (olives, mushrooms, pepperoni…) spread over exactly the slices it covers, so what is on the screen is what the kitchen will make.
 */
export type Layer = { key: string; kind: string | null; imageUrl?: string | null; slices: number[] };

const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const DOT = ['#c0392b', '#8e44ad', '#2e86c1', '#16a085', '#d68910', '#6c3483', '#1e8449'];

/** One piece of a topping, drawn around (0,0) — about 12 units wide, the pizza is 200 wide. */
export function Piece({ kind, color, image }: { kind: string | null; color: string; image?: string | null }) {
  switch (kind) {
    case 'olives': return <g><circle r="5" fill="#262626" /><circle r="2.1" fill="#efe3ad" /></g>;
    case 'mushrooms': return <g><path d="M-6.5,1 A6.5,6 0 0 1 6.5,1 Z" fill="#d9c4a1" stroke="#9c8462" strokeWidth=".8" /><rect x="-2.2" y="1" width="4.4" height="4.8" rx="1.2" fill="#f1e5cd" stroke="#9c8462" strokeWidth=".6" /></g>;
    case 'onion': return <g fill="none" strokeLinecap="round"><path d="M-6.5,1 A6.5,6.5 0 0 1 6.5,1" stroke="#a45aa0" strokeWidth="1.8" /><path d="M-3.6,1 A3.6,3.6 0 0 1 3.6,1" stroke="#dcaed6" strokeWidth="1.5" /></g>;
    case 'pepperoni': return <g><circle r="7" fill="#b3261e" stroke="#8c1b15" strokeWidth=".7" /><circle cx="-2.2" cy="-2" r="1.1" fill="#7d1812" /><circle cx="2.4" cy="1" r="1.2" fill="#7d1812" /><circle cx="-1" cy="3.2" r="1" fill="#d94a3d" /></g>;
    case 'corn': return <ellipse rx="2.7" ry="3.5" fill="#f4c20d" stroke="#c99a07" strokeWidth=".5" />;
    case 'pepper': return <path d="M-6.5,2.5 Q0,-7 6.5,2.5" fill="none" stroke="#3f9b3a" strokeWidth="2.8" strokeLinecap="round" />;
    case 'tomato': return <g><circle r="6" fill="#d83a2a" /><circle r="2.6" fill="#f0867a" /></g>;
    case 'pineapple': return <path d="M-5.5,4.5 L0,-5.5 L5.5,4.5 Z" fill="#f7d44a" stroke="#d1a91c" strokeWidth=".7" strokeLinejoin="round" />;
    case 'cheese': return <ellipse rx="6.5" ry="4.2" fill="#fffaf0" stroke="#e6d7a8" strokeWidth=".7" />;
    case 'basil': return <g><path d="M0,-5.5 Q5.5,0 0,5.5 Q-5.5,0 0,-5.5Z" fill="#2f8f3a" /><path d="M0,-4.5 L0,4.5" stroke="#1f6a29" strokeWidth=".6" /></g>;
    case 'anchovy': return <path d="M-7.5,0 Q0,-3.4 7.5,0 Q0,3.4 -7.5,0Z" fill="#7a4a3a" stroke="#5a3226" strokeWidth=".5" />;
    case 'jalapeno': return <g><circle r="4.8" fill="#8ec63f" stroke="#4e8f1f" strokeWidth="1" /><circle r="1.6" fill="#d7ec9f" /></g>;
    case 'bacon': return <rect x="-6.5" y="-2.7" width="13" height="5.4" rx="1.6" fill="#e88fa0" stroke="#c4607a" strokeWidth=".7" />;
    default:
      return image ? <image href={image} x="-6.5" y="-6.5" width="13" height="13" /> : <circle r="4.2" fill={color} stroke="#0003" strokeWidth=".6" />;
  }
}

const wedge = (r: number, a0: number, a1: number) => {
  const p = (a: number) => `${(r * Math.cos(a)).toFixed(2)},${(r * Math.sin(a)).toFixed(2)}`;
  return `M0,0 L${p(a0)} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)} Z`;
};

export default function PizzaPicture({ n, layers, selected, onToggle, className = '', mediaUrl }: {
  n: number; layers: Layer[]; selected?: Set<number>; onToggle?: (i: number) => void; className?: string; mediaUrl?: (u: string) => string;
}) {
  const step = (2 * Math.PI) / n, a = (i: number) => -Math.PI / 2 + i * step;
  const pieces = useMemo(() => {
    const out: { id: string; x: number; y: number; rot: number; sc: number; layer: Layer }[] = [];
    const per = Math.max(3, Math.round(26 / n) + 1);               // pieces per slice: fewer, bigger slices get more
    for (const L of layers) {
      for (const i of L.slices) {
        const r = rng(hash(L.key) * 131 + i * 977 + 13);
        for (let j = 0; j < per; j++) {
          const ang = a(i) + step * (0.14 + r() * 0.72), rad = 24 + Math.sqrt(r()) * 58;
          out.push({ id: `${L.key}-${i}-${j}`, x: rad * Math.cos(ang), y: rad * Math.sin(ang), rot: r() * 360, sc: 0.85 + r() * 0.35, layer: L });
        }
      }
    }
    return out;
  }, [layers, n]);                                                   // eslint-disable-line react-hooks/exhaustive-deps
  const partial = !!selected && selected.size > 0 && selected.size < n;

  return (
    <svg viewBox="-112 -112 224 224" className={className} role="img" aria-label="pizza">
      <defs>
        <radialGradient id="pz-crust" cx="50%" cy="50%" r="50%"><stop offset="82%" stopColor="#e3a64e" /><stop offset="100%" stopColor="#b9731f" /></radialGradient>
        <radialGradient id="pz-cheese" cx="45%" cy="40%" r="70%"><stop offset="0%" stopColor="#f8e08f" /><stop offset="100%" stopColor="#efc457" /></radialGradient>
      </defs>
      <circle cx="3" cy="5" r="106" fill="#0002" />
      <circle r="106" fill="url(#pz-crust)" />
      <circle r="92" fill="#d6512b" />
      <circle r="87" fill="url(#pz-cheese)" />
      {Array.from({ length: n }, (_, i) => <line key={i} x1="0" y1="0" x2={92 * Math.cos(a(i))} y2={92 * Math.sin(a(i))} stroke="#a8741f" strokeWidth="1.3" strokeLinecap="round" />)}
      {pieces.map((p) => (
        <g key={p.id} transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${p.rot.toFixed(0)}) scale(${p.sc.toFixed(2)})`}>
          <Piece kind={p.layer.kind} color={DOT[hash(p.layer.key) % DOT.length]} image={p.layer.imageUrl && mediaUrl ? mediaUrl(p.layer.imageUrl) : p.layer.imageUrl} />
        </g>
      ))}
      {onToggle && Array.from({ length: n }, (_, i) => {
        const on = !selected || selected.has(i);
        return (
          <path key={i} d={wedge(106, a(i), a(i + 1))} onClick={() => onToggle(i)} style={{ cursor: 'pointer' }}
            fill={partial && !on ? 'rgba(15,23,42,.5)' : 'transparent'} stroke={partial && on ? 'rgb(var(--brand-500))' : 'transparent'} strokeWidth="3" strokeLinejoin="round" />
        );
      })}
      {onToggle && Array.from({ length: n }, (_, i) => (
        <text key={i} x={99 * Math.cos(a(i + 0.5))} y={99 * Math.sin(a(i + 0.5)) + 3} textAnchor="middle" fontSize="8" fontWeight="700" fill="#fff" pointerEvents="none" style={{ textShadow: '0 0 2px #000' }}>{i + 1}</text>
      ))}
    </svg>
  );
}
