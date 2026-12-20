import { decorOf } from '@/utils/floor';

/** The picture of a decor object; fills its parent (which gives the place, size and turn). */
export default function DecorView({ deco, color, label, w, h }: { deco?: string | null; color?: string | null; label?: string; w: number; h: number }) {
  const k = decorOf(deco);
  if (!k) return null;
  const c = color || k.color;
  if (k.key === 'chair') {      // seat with the backrest on top (the parent turns it so the backrest looks away from the table)
    return (<div className="absolute inset-0 rounded-md shadow-sm" style={{ background: c, opacity: 0.92 }}>
      <div className="absolute left-[8%] right-[8%] top-0 h-[28%] rounded-t-md" style={{ background: 'rgba(0,0,0,.35)' }} />
      <div className="absolute inset-[18%] top-[34%] rounded" style={{ background: 'rgba(255,255,255,.25)' }} />
    </div>);
  }
  if (k.box === 'text') return <div className="absolute inset-0 flex items-center justify-center text-center font-extrabold leading-tight text-gray-700 dark:text-gray-200" style={{ fontSize: Math.max(11, Math.min(h * 0.55, 40)), color: color || undefined }}>{label}</div>;
  if (k.box) {
    const soft = k.box === 'soft';
    return (<div className={`absolute inset-0 flex items-center justify-center overflow-hidden ${k.box === 'round' ? 'rounded-full' : soft ? 'rounded-xl' : 'rounded-sm'}`}
      style={{ background: soft ? `${c}99` : c, border: soft ? `2px dashed ${c}` : undefined, boxShadow: soft ? undefined : '0 1px 2px rgba(0,0,0,.3)' }}>
      {(k.emoji || label) && <span className="font-bold text-white drop-shadow whitespace-nowrap" style={{ fontSize: Math.max(10, Math.min(h * 0.5, 30)) }}>{k.emoji ?? ''} {label || ''}</span>}
    </div>);
  }
  return <div className="absolute inset-0 flex items-center justify-center select-none leading-none" style={{ fontSize: Math.max(14, Math.min(w, h) * 0.78) }}>{k.emoji}</div>;
}
