import { useEffect, useId, useMemo, useState } from 'react';

/**
 * Real photos: drop PNG files (transparent background, top-down) into frontend/public/pizza and they are used automatically,
 * the drawn versions below stay as the fallback for anything without a photo:
 *   pizza/base.png                 the pizza without toppings (crust, sauce, cheese), square, the pizza touching the edges
 *   pizza/toppings/<kind>.png      one piece of a topping, e.g. pepperoni.png, olives.png, mushrooms.png (square, centered)
 * kinds: olives mushrooms onion pepperoni corn pepper tomato pineapple cheese basil anchovy jalapeno bacon
 */
const photoState = new Map<string, boolean | Promise<boolean>>();
export function usePhoto(url: string): boolean {
  const known = photoState.get(url);
  const [ok, setOk] = useState<boolean>(known === true);
  useEffect(() => {
    let live = true;
    let st = photoState.get(url);
    if (st === undefined) { st = new Promise<boolean>((res) => { const im = new Image(); im.onload = () => res(im.naturalWidth > 0); im.onerror = () => res(false); im.src = url; }).then((v) => { photoState.set(url, v); return v; }); photoState.set(url, st); }
    if (typeof st === 'boolean') setOk(st); else st.then((v) => { if (live) setOk(v); });
    return () => { live = false; };
  }, [url]);
  return ok;
}
const BASE = import.meta.env.BASE_URL || '/';

/**
 * The pizza as a picture, cut into n slices (slice 1 starts at 12 o'clock, clockwise). Every add-on is drawn as its own little pieces
 * (olives, mushrooms, pepperoni…) spread over exactly the slices it covers, so what is on the screen is what the kitchen will make.
 */
export type Layer = { key: string; kind: string | null; imageUrl?: string | null; slices: number[] };

const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const DOT = ['#c0392b', '#8e44ad', '#2e86c1', '#16a085', '#d68910', '#6c3483', '#1e8449'];

/** One piece of a topping, drawn around (0,0) — about 12 units wide, the pizza is 200 wide. Flat colours + layered shapes only (no defs), so it also works as a small icon. */
export function Piece({ kind, color, image }: { kind: string | null; color: string; image?: string | null }) {
  const photo = usePhoto(kind ? `${BASE}pizza/toppings/${kind}.png` : '');
  if (kind && photo) return <image href={`${BASE}pizza/toppings/${kind}.png`} x="-8.5" y="-8.5" width="17" height="17" />;
  switch (kind) {
    case 'olives': return <g><circle r="5.2" fill="#1c1c1c" /><circle r="5.2" fill="none" stroke="#4a4a4a" strokeWidth=".7" /><circle r="2.2" fill="#d9c98a" /><circle r="2.2" fill="none" stroke="#8a7b45" strokeWidth=".5" /><path d="M-3.8,-2.6 A4.8,4.8 0 0 1 0.5,-4.8" stroke="#8a8a8a" strokeWidth=".9" fill="none" strokeLinecap="round" opacity=".7" /></g>;
    case 'mushrooms': return <g><path d="M-7,1.2 C-7,-5.6 7,-5.6 7,1.2 C4,2.8 -4,2.8 -7,1.2Z" fill="#cdb592" stroke="#8f7650" strokeWidth=".7" /><path d="M-5.5,0 C-4,-3.6 4,-3.6 5.5,0" stroke="#e8d8bb" strokeWidth="1.2" fill="none" strokeLinecap="round" /><path d="M-2.4,1.8 L-2,6 Q0,7.2 2,6 L2.4,1.8Z" fill="#ecdfc6" stroke="#8f7650" strokeWidth=".6" /></g>;
    case 'onion': return <g fill="none" strokeLinecap="round"><path d="M-7,1.5 A7,7 0 0 1 7,1.5" stroke="#8f4c8a" strokeWidth="1.5" /><path d="M-5.2,1.5 A5.2,5.2 0 0 1 5.2,1.5" stroke="#e9cde6" strokeWidth="1.4" /><path d="M-3.4,1.5 A3.4,3.4 0 0 1 3.4,1.5" stroke="#b975b3" strokeWidth="1.1" /></g>;
    case 'pepperoni': return <g><circle r="7.4" fill="#8f1d14" /><circle r="6.9" fill="#b9291c" /><circle r="5.2" fill="#c5321f" /><circle cx="-2.4" cy="-2.2" r="1.3" fill="#e9684d" opacity=".8" /><circle cx="2.6" cy="1.2" r="1.3" fill="#e45a40" opacity=".75" /><circle cx="-.8" cy="3.4" r="1.1" fill="#7a150e" /><circle cx="3.2" cy="-3" r=".9" fill="#7a150e" /><circle cx="-4" cy="1.4" r=".8" fill="#7a150e" /><path d="M-5.6,-3.4 A7,7 0 0 1 -1,-6.6" stroke="#f08b72" strokeWidth="1" fill="none" strokeLinecap="round" opacity=".7" /></g>;
    case 'corn': return <g><ellipse rx="2.9" ry="3.6" fill="#f2bd0e" stroke="#b98a05" strokeWidth=".5" /><ellipse cx="-.7" cy="-1" rx=".9" ry="1.3" fill="#fff3a6" opacity=".9" /></g>;
    case 'pepper': return <g fill="none" strokeLinecap="round"><path d="M-6.8,3 Q0,-8.4 6.8,3" stroke="#2f7d2c" strokeWidth="3.4" /><path d="M-6.8,3 Q0,-8.4 6.8,3" stroke="#59b852" strokeWidth="1.6" /><path d="M-4,-1.5 Q-1,-5.4 2,-4.8" stroke="#b8e6ad" strokeWidth=".7" opacity=".8" /></g>;
    case 'tomato': return <g><circle r="6.4" fill="#b92d1e" /><circle r="5.5" fill="#d9402c" /><circle r="3" fill="#f0846f" /><circle cx="-1.4" cy="-.8" r=".7" fill="#f6d27a" /><circle cx="1.5" cy=".6" r=".7" fill="#f6d27a" /><circle cx="-.2" cy="2" r=".6" fill="#f6d27a" /></g>;
    case 'pineapple': return <g><path d="M-6,4.8 L0,-6 L6,4.8 Z" fill="#f4cf3a" stroke="#c99b12" strokeWidth=".8" strokeLinejoin="round" /><path d="M-3,2.4 L0,-2.6 L3,2.4Z" fill="#fbe58a" /><path d="M-2.6,3.6 L-.6,.2 M1.2,3.6 L.2,1.8" stroke="#d9ac22" strokeWidth=".5" /></g>;
    case 'cheese': return <g><ellipse rx="6.8" ry="4.5" fill="#fff6dc" stroke="#e3cf92" strokeWidth=".7" /><ellipse cx="-1.6" cy="-1" rx="2.6" ry="1.4" fill="#fffdf2" opacity=".9" /></g>;
    case 'basil': return <g><path d="M0,-6 Q6.2,0 0,6.2 Q-6.2,0 0,-6Z" fill="#2c8a37" stroke="#1d6528" strokeWidth=".5" /><path d="M0,-5 L0,5" stroke="#9bd68f" strokeWidth=".6" /><path d="M0,-2 L3,-3 M0,0 L3.5,-.8 M0,2 L3,1.4 M0,-2 L-3,-3 M0,0 L-3.5,-.8 M0,2 L-3,1.4" stroke="#7ec878" strokeWidth=".35" /></g>;
    case 'anchovy': return <g><path d="M-8,0 Q0,-3.8 8,0 Q0,3.8 -8,0Z" fill="#6d4030" stroke="#4a2a1f" strokeWidth=".5" /><path d="M-6,-.3 Q0,-2.2 6,-.3" stroke="#a36b52" strokeWidth=".8" fill="none" /></g>;
    case 'jalapeno': return <g><circle r="5.2" fill="#6faa28" stroke="#40741a" strokeWidth="1" /><circle r="3.6" fill="#a4d054" /><circle r="1.7" fill="#e6f3b0" /><circle cx="-.7" cy=".4" r=".4" fill="#c6dc7e" /><circle cx=".8" cy="-.5" r=".4" fill="#c6dc7e" /></g>;
    case 'bacon': return <g><path d="M-7.4,-2.2 Q-3,-4 0,-2 T7.4,-2.4 L7.4,2.2 Q3,4 0,2 T-7.4,2.4Z" fill="#d9788a" stroke="#a6485d" strokeWidth=".7" /><path d="M-6.4,-.4 Q-3,-1.8 0,-.2 T6.4,-.6" stroke="#f6d4da" strokeWidth="1.1" fill="none" strokeLinecap="round" /></g>;
    default:
      return image ? <image href={image} x="-6.5" y="-6.5" width="13" height="13" /> : <g><circle r="4.4" fill={color} stroke="#0004" strokeWidth=".6" /><circle cx="-1.2" cy="-1.3" r="1.2" fill="#fff" opacity=".35" /></g>;
  }
}

const wedge = (r: number, a0: number, a1: number) => {
  const p = (a: number) => `${(r * Math.cos(a)).toFixed(2)},${(r * Math.sin(a)).toFixed(2)}`;
  return `M0,0 L${p(a0)} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)} Z`;
};

/** A wavy, hand-stretched outline: radius r with a little noise, as an SVG path. */
function blobPath(r: number, amp: number, seed: number, pts = 64) {
  const g = rng(seed), ph = [g() * 6.28, g() * 6.28, g() * 6.28], out: string[] = [];
  for (let i = 0; i <= pts; i++) {
    const a = (i / pts) * Math.PI * 2, rr = r + amp * (Math.sin(a * 3 + ph[0]) * 0.5 + Math.sin(a * 7 + ph[1]) * 0.3 + Math.sin(a * 13 + ph[2]) * 0.2);
    out.push(`${i ? 'L' : 'M'}${(rr * Math.cos(a)).toFixed(2)},${(rr * Math.sin(a)).toFixed(2)}`);
  }
  return out.join(' ') + 'Z';
}

export default function PizzaPicture({ n, layers, selected, onToggle, className = '', mediaUrl }: {
  n: number; layers: Layer[]; selected?: Set<number>; onToggle?: (i: number) => void; className?: string; mediaUrl?: (u: string) => string;
}) {
  const u = useId().replace(/:/g, '');          // ids must be unique per picture (the builder shows two, one of them hidden)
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
  // the dough, sauce and cheese never change: generated once (a fixed seed, so the pizza always looks the same)
  const base = useMemo(() => {
    const r = rng(4242);
    const bubbles = Array.from({ length: 34 }, () => { const ang = r() * 6.283, rad = 94 + r() * 9; return { x: rad * Math.cos(ang), y: rad * Math.sin(ang), rx: 2 + r() * 4.5, ry: 1.6 + r() * 3, rot: ang * 57.3 + 90, tone: r() }; });
    const flour = Array.from({ length: 60 }, () => { const ang = r() * 6.283, rad = 90 + r() * 14; return { x: rad * Math.cos(ang), y: rad * Math.sin(ang), r: 0.3 + r() * 0.6 }; });
    const melt = Array.from({ length: 46 }, () => { const ang = r() * 6.283, rad = Math.sqrt(r()) * 78; return { x: rad * Math.cos(ang), y: rad * Math.sin(ang), rx: 6 + r() * 12, ry: 4 + r() * 8, rot: r() * 180, light: r() > 0.45 }; });
    const brown = Array.from({ length: 30 }, () => { const ang = r() * 6.283, rad = Math.sqrt(r()) * 80; return { x: rad * Math.cos(ang), y: rad * Math.sin(ang), rx: 2.5 + r() * 6, ry: 2 + r() * 4, rot: r() * 180 }; });
    const sauce = Array.from({ length: 16 }, () => { const ang = r() * 6.283; return { x: 86 * Math.cos(ang), y: 86 * Math.sin(ang), r: 2 + r() * 3 }; });
    return { bubbles, flour, melt, brown, sauce, crust: blobPath(105, 1.6, 7), cheese: blobPath(84, 3.2, 11), sauceP: blobPath(90, 1.8, 19) };
  }, []);
  const basePhoto = usePhoto(`${BASE}pizza/base.png`);
  const partial = !!selected && selected.size > 0 && selected.size < n;

  return (
    <svg viewBox="-118 -118 236 236" className={className} role="img" aria-label="pizza">
      <defs>
        <radialGradient id={`pz-board${u}`} cx="50%" cy="45%" r="60%"><stop offset="0%" stopColor="#c99a66" /><stop offset="100%" stopColor="#9a6c3e" /></radialGradient>
        <radialGradient id={`pz-crust${u}`} cx="50%" cy="50%" r="50%"><stop offset="78%" stopColor="#e8ae5c" /><stop offset="93%" stopColor="#dc9a46" /><stop offset="100%" stopColor="#b8742a" /></radialGradient>
        <radialGradient id={`pz-sauce${u}`} cx="50%" cy="50%" r="50%"><stop offset="88%" stopColor="#c8321c" /><stop offset="100%" stopColor="#8f1c0e" /></radialGradient>
        <radialGradient id={`pz-cheese${u}`} cx="42%" cy="38%" r="75%"><stop offset="0%" stopColor="#fbe9a6" /><stop offset="60%" stopColor="#f3d070" /><stop offset="100%" stopColor="#e6b64a" /></radialGradient>
        <filter id={`pz-tex${u}`} x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="3" result="n" /><feColorMatrix in="n" type="matrix" values="0 0 0 0 .45  0 0 0 0 .28  0 0 0 0 .1  0 0 0 .55 -.18" result="t" /><feComposite in="t" in2="SourceGraphic" operator="in" /></filter>
        <filter id={`pz-blur${u}`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.6" /></filter>
        <filter id={`pz-blur2${u}`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3" /></filter>
        <filter id={`pz-shadow${u}`} x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx=".7" dy="1.1" stdDeviation=".8" floodColor="#3a1600" floodOpacity=".55" /></filter>
        <filter id={`pz-drop${u}`} x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="3" dy="6" stdDeviation="5" floodColor="#000" floodOpacity=".5" /></filter>
        <clipPath id={`pz-cheese-clip${u}`}><path d={base.cheese} /></clipPath>
      </defs>
      {/* wooden board */}
      <circle r="111" fill={`url(#pz-board${u})`} filter={`url(#pz-drop${u})`} />
      <circle r="111" fill="none" stroke="#6d4a28" strokeWidth="1" />
      {Array.from({ length: 9 }, (_, i) => <path key={i} d={`M${-100 + i * 6},${-60 + i * 8} Q0,${-72 + i * 9} ${100 - i * 6},${-60 + i * 8}`} stroke="#6b4527" strokeWidth=".6" fill="none" opacity=".5" />)}
      {basePhoto ? <image href={`${BASE}pizza/base.png`} x="-108" y="-108" width="216" height="216" /> : <>
      {/* dough: golden rim with a baked texture, puffy bubbles and a dusting of flour */}
      <path d={base.crust} fill={`url(#pz-crust${u})`} />
      <path d={base.crust} fill="#fff" filter={`url(#pz-tex${u})`} opacity=".9" />
      {base.bubbles.map((b, i) => <g key={i} transform={`translate(${b.x.toFixed(1)} ${b.y.toFixed(1)}) rotate(${b.rot.toFixed(0)})`}><ellipse rx={b.rx} ry={b.ry} fill={b.tone > .5 ? '#a8651f' : '#c1812e'} opacity=".55" filter={`url(#pz-blur${u})`} /><ellipse cy={-b.ry * .35} rx={b.rx * .7} ry={b.ry * .4} fill="#f6cf8a" opacity=".6" filter={`url(#pz-blur${u})`} /></g>)}
      {base.flour.map((f, i) => <circle key={i} cx={f.x} cy={f.y} r={f.r} fill="#fff6e0" opacity=".55" />)}
      <path d={blobPath(105, 1.6, 7)} fill="none" stroke="#7b4512" strokeWidth="1" opacity=".6" />
      {/* sauce ring peeking out under the cheese */}
      <path d={base.sauceP} fill={`url(#pz-sauce${u})`} />
      {base.sauce.map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#a8230f" opacity=".55" />)}
      {/* melted mozzarella: base colour, glossy pools, light stretches and browned blisters */}
      <path d={base.cheese} fill={`url(#pz-cheese${u})`} />
      <g clipPath={`url(#pz-cheese-clip${u})`}>
        {base.melt.map((m, i) => <ellipse key={i} cx={m.x} cy={m.y} rx={m.rx} ry={m.ry} transform={`rotate(${m.rot.toFixed(0)} ${m.x.toFixed(1)} ${m.y.toFixed(1)})`} fill={m.light ? '#fff3c0' : '#e8b94d'} opacity={m.light ? '.5' : '.4'} filter={`url(#pz-blur2${u})`} />)}
        {base.brown.map((m, i) => <ellipse key={i} cx={m.x} cy={m.y} rx={m.rx} ry={m.ry} transform={`rotate(${m.rot.toFixed(0)} ${m.x.toFixed(1)} ${m.y.toFixed(1)})`} fill="#c97a26" opacity=".55" filter={`url(#pz-blur${u})`} />)}
        <path d={base.cheese} fill="#fff" filter={`url(#pz-tex${u})`} opacity=".5" />
      </g>
      <path d={base.cheese} fill="none" stroke="#d5a23d" strokeWidth="1.3" opacity=".7" />
      </>}
      {/* the cuts */}
      {Array.from({ length: n }, (_, i) => <g key={i}><line x1="0" y1="0" x2={103 * Math.cos(a(i))} y2={103 * Math.sin(a(i))} stroke="#5e330c" strokeWidth="1.6" strokeLinecap="round" opacity=".55" /><line x1="0" y1="0" x2={103 * Math.cos(a(i))} y2={103 * Math.sin(a(i))} stroke="#fff3cf" strokeWidth=".5" strokeLinecap="round" opacity=".4" transform="translate(.6 .6)" /></g>)}
      <g filter={`url(#pz-shadow${u})`}>
        {pieces.map((p) => (
          <g key={p.id} transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${p.rot.toFixed(0)}) scale(${p.sc.toFixed(2)})`}>
            <Piece kind={p.layer.kind} color={DOT[hash(p.layer.key) % DOT.length]} image={p.layer.imageUrl && mediaUrl ? mediaUrl(p.layer.imageUrl) : p.layer.imageUrl} />
          </g>
        ))}
      </g>
      {onToggle && Array.from({ length: n }, (_, i) => {
        const on = !selected || selected.has(i);
        return (
          <path key={i} d={wedge(106, a(i), a(i + 1))} onClick={() => onToggle(i)} style={{ cursor: 'pointer' }}
            fill={partial && !on ? 'rgba(15,23,42,.55)' : 'transparent'} stroke={partial && on ? '#ffffff' : 'transparent'} strokeWidth="2.5" strokeLinejoin="round" />
        );
      })}
      {onToggle && Array.from({ length: n }, (_, i) => (
        <text key={i} x={110 * Math.cos(a(i + 0.5))} y={110 * Math.sin(a(i + 0.5)) + 3} textAnchor="middle" fontSize="8" fontWeight="700" fill="#fff" pointerEvents="none" style={{ textShadow: '0 0 2px #000' }}>{i + 1}</text>
      ))}
    </svg>
  );
}
