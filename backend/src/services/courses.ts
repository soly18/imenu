/** The courses of a table meal, in the order they are served. An item without a course prints at once. */
export type CourseName = { he: string; en: string; ar: string; ru: string };
export const COURSES: { key: string; names: CourseName }[] = [
  { key: 'amuse',   names: { he: 'פתיחון (אמיז בוש)', en: 'Amuse-bouche', ar: 'أمواز بوش', ru: 'Амюз-буш' } },
  { key: 'starter', names: { he: 'מנה ראשונה', en: '1st course · Starter', ar: 'الطبق الأول · مقبلات', ru: '1-е блюдо · закуска' } },
  { key: 'soup',    names: { he: 'מרק', en: 'Soup', ar: 'شوربة', ru: 'Суп' } },
  { key: 'salad',   names: { he: 'סלט', en: 'Salad', ar: 'سلطة', ru: 'Салат' } },
  { key: 'pasta',   names: { he: 'פסטה / ריזוטו', en: 'Pasta / Risotto', ar: 'معكرونة / ريزوتو', ru: 'Паста / ризотто' } },
  { key: 'fish',    names: { he: 'מנת דגים', en: 'Fish course', ar: 'طبق السمك', ru: 'Рыба' } },
  { key: 'sorbet',  names: { he: 'סורבה (ניקוי חך)', en: 'Sorbet · Palate cleanser', ar: 'سوربيه (منعش)', ru: 'Сорбет' } },
  { key: 'main',    names: { he: 'מנה עיקרית', en: '2nd course · Main', ar: 'الطبق الثاني · رئيسي', ru: '2-е блюдо · основное' } },
  { key: 'cheese',  names: { he: 'גבינות', en: 'Cheese course', ar: 'أجبان', ru: 'Сыры' } },
  { key: 'dessert', names: { he: 'קינוח', en: 'Dessert', ar: 'حلوى', ru: 'Десерт' } },
  { key: 'coffee',  names: { he: 'קפה ופטיפורים', en: 'Coffee & petit fours', ar: 'قهوة وحلويات صغيرة', ru: 'Кофе и петифуры' } },
];
export const COURSE_KEYS = COURSES.map((c) => c.key);
export const courseSort = (k: string | null | undefined) => { const i = COURSE_KEYS.indexOf(String(k)); return i < 0 ? -1 : i; };
export const cleanCourse = (v: any): string | null => (COURSE_KEYS.includes(String(v)) ? String(v) : null);
export const courseName = (k: string | null | undefined, lang: string) => { const c = COURSES.find((x) => x.key === k); return c ? (c.names as any)[lang] || c.names.he : ''; };
export const FIRE_WORD: Record<string, string> = { he: 'יציאה', en: 'FIRE', ar: 'ابدأ', ru: 'ПОДАТЬ' };
