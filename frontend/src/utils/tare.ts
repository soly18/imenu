import type { Tare, TareMode } from '@/api';

/** The value of a package that is taken off the order: the price in the tares table, or the package weight x the item's price per kg. */
export function tareDeduction(mode: TareMode, tare: Pick<Tare, 'tareKg' | 'price'> | null | undefined, pricePerKg: number): number {
  if (!tare) return 0;
  const v = mode === 'price' ? tare.price : tare.tareKg * pricePerKg;
  return Math.max(0, Math.round(v * 100) / 100);
}
