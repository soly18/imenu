/**
 * Shabbat times without any outside service: sunset is computed astronomically for the chosen city (NOAA formulas),
 * Shabbat starts `candle` minutes before Friday's sunset and ends `havdalah` minutes after Saturday's sunset.
 * These are only the starting values: the manager can change every week by hand (rest_periods).
 */
export const TZ = process.env.TZ_NAME || 'Asia/Jerusalem';

export const CITIES: Record<string, { lat: number; lon: number; candle: number }> = {
  jerusalem: { lat: 31.7683, lon: 35.2137, candle: 40 },
  telaviv:   { lat: 32.0853, lon: 34.7818, candle: 18 },
  haifa:     { lat: 32.7940, lon: 34.9896, candle: 30 },
  beersheva: { lat: 31.2530, lon: 34.7915, candle: 18 },
  eilat:     { lat: 29.5577, lon: 34.9519, candle: 18 },
  tiberias:  { lat: 32.7959, lon: 35.5310, candle: 30 },
  netanya:   { lat: 32.3215, lon: 34.8532, candle: 18 },
  ashdod:    { lat: 31.8044, lon: 34.6553, candle: 18 },
};

const rad = (d: number) => (d * Math.PI) / 180;

/** UTC minutes after midnight (UTC) of the sunset of the civil date y-m-d at lat/lon */
function sunsetUtcMinutes(y: number, m: number, d: number, lat: number, lon: number): number {
  const jd = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * ((m <= 2 ? m + 12 : m) + 1)) + d + (2 - Math.floor((m <= 2 ? y - 1 : y) / 100) + Math.floor(Math.floor((m <= 2 ? y - 1 : y) / 100) / 4)) - 1524.5;
  const solve = (minutes: number) => {
    const T = (jd + minutes / 1440 - 2451545) / 36525;
    const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
    const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const C = Math.sin(rad(M)) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(rad(2 * M)) * (0.019993 - 0.000101 * T) + Math.sin(rad(3 * M)) * 0.000289;
    const trueLong = L0 + C;
    const omega = 125.04 - 1934.136 * T;
    const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(rad(omega));
    const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
    const eps = eps0 + 0.00256 * Math.cos(rad(omega));
    const decl = Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lambda)));
    const y2 = Math.tan(rad(eps / 2)) ** 2;
    const eqTime = 4 * (180 / Math.PI) * (y2 * Math.sin(2 * rad(L0)) - 2 * e * Math.sin(rad(M)) + 4 * e * y2 * Math.sin(rad(M)) * Math.cos(2 * rad(L0)) - 0.5 * y2 * y2 * Math.sin(4 * rad(L0)) - 1.25 * e * e * Math.sin(2 * rad(M)));
    const ha = Math.acos(Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(decl)) - Math.tan(rad(lat)) * Math.tan(decl));
    return 720 - 4 * (lon - (ha * 180) / Math.PI) - eqTime;       // sunset
  };
  const first = solve(720);
  return solve(first);
}

/** the UTC offset (minutes) of the branch time zone at a given instant */
export function tzOffsetMin(at: Date): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(at.getTime() / 1000) * 1000) / 60000;
}

/** wall-clock time in the branch time zone -> the real instant */
export function localToUtc(y: number, mo: number, d: number, h = 0, mi = 0): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - tzOffsetMin(new Date(guess)) * 60000;
  t = guess - tzOffsetMin(new Date(t)) * 60000;
  return new Date(t);
}

/** the civil date (YYYY-MM-DD) of an instant in the branch time zone */
export const localDate = (at: Date): string => at.toLocaleDateString('sv-SE', { timeZone: TZ });

export interface Rest { kind: 'shabbat'; label: string; startsAt: Date; endsAt: Date }

/** Shabbat for every week of a year: from Friday (sunset − candle) to Saturday (sunset + havdalah) */
export function shabbatsOfYear(year: number, cityKey: string, candleMin: number, havdalahMin: number): Rest[] {
  const city = CITIES[cityKey] ?? CITIES.jerusalem;
  const out: Rest[] = [];
  for (let day = new Date(Date.UTC(year, 0, 1)); day.getUTCFullYear() === year; day = new Date(day.getTime() + 86400000)) {
    if (day.getUTCDay() !== 5) continue;                                   // Friday
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    const fri = new Date(Date.UTC(y, m - 1, d) + sunsetUtcMinutes(y, m, d, city.lat, city.lon) * 60000);
    const sat = new Date(Date.UTC(y, m - 1, d + 1));
    const satSet = new Date(sat.getTime() + sunsetUtcMinutes(sat.getUTCFullYear(), sat.getUTCMonth() + 1, sat.getUTCDate(), city.lat, city.lon) * 60000);
    const start = new Date(Math.round((fri.getTime() - candleMin * 60000) / 60000) * 60000);
    const end = new Date(Math.round((satSet.getTime() + havdalahMin * 60000) / 60000) * 60000);
    out.push({ kind: 'shabbat', label: '', startsAt: start, endsAt: end });
  }
  return out;
}
