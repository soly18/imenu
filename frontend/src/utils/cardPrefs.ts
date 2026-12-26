/** Card terminal choice of THIS device (each tablet / till has its own): the default terminal, and whether to ask when several exist. */
export interface CardPrefs { defaultId: number | null; askWhenMany: boolean; askSms: boolean }
const KEY = 'imenu.cardPrefs';
export const cardPrefs = {
  get(): CardPrefs { try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j) return { defaultId: j.defaultId ?? null, askWhenMany: !!j.askWhenMany, askSms: j.askSms !== false }; } catch { /* ignore */ } return { defaultId: null, askWhenMany: false, askSms: true }; },
  set(p: CardPrefs) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ } },
};
