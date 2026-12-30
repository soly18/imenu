/**
 * What the teller reads when Shva does not approve a typed card. Built from Shva's own status tables (ashStatus, Appendix 1 of the
 * guide and the web-service error codes): one short reason and what to do about it, in the language of the app.
 */
type L = 'he' | 'en' | 'ar' | 'ru';
type Msg = Record<L, string>;
const M = (he: string, en: string, ar: string, ru: string): Msg => ({ he, en, ar, ru });

const REASONS: Record<string, Msg> = {
  blocked: M('הכרטיס חסום. בקשו כרטיס אחר.', 'The card is blocked. Ask for another card.', 'البطاقة محظورة. اطلب بطاقة أخرى.', 'Карта заблокирована. Попросите другую карту.'),
  refused: M('חברת האשראי סירבה לעסקה. בקשו כרטיס אחר ואל תתעקשו.', 'The card company refused. Ask for another card; do not try again.', 'رفضت شركة البطاقة العملية. اطلب بطاقة أخرى ولا تكرر المحاولة.', 'Банк отказал. Попросите другую карту и не повторяйте попытку.'),
  callIssuer: M('העסקה לא אושרה. הלקוח צריך להתקשר לחברת האשראי (המספר בגב הכרטיס) או לשלם בכרטיס אחר.', 'Not approved. The customer should call the card company (number on the card) or use another card.', 'لم تتم الموافقة. على الزبون الاتصال بشركة البطاقة (الرقم على البطاقة) أو استخدام بطاقة أخرى.', 'Не одобрено. Клиенту нужно позвонить в банк (номер на карте) или использовать другую карту.'),
  cvv: M('קוד האבטחה (3 הספרות בגב הכרטיס) שגוי. בדקו מול הלקוח ונסו שוב.', 'The security code (CVV) is wrong. Check it with the customer and try again.', 'رمز الأمان (CVV) غير صحيح. تأكد مع الزبون وحاول مرة أخرى.', 'Неверный код безопасности (CVV). Уточните у клиента и повторите.'),
  id: M('מספר תעודת הזהות לא תואם לכרטיס. בדקו מול הלקוח ונסו שוב.', 'The ID number does not match the card. Check it with the customer and try again.', 'رقم الهوية لا يطابق البطاقة. تأكد مع الزبون وحاول مرة أخرى.', 'Номер удостоверения не совпадает с картой. Уточните у клиента и повторите.'),
  expired: M('תוקף הכרטיס פג. בקשו כרטיס אחר או בדקו את התאריך.', 'The card has expired. Check the date or ask for another card.', 'انتهت صلاحية البطاقة. تحقق من التاريخ أو اطلب بطاقة أخرى.', 'Срок действия карты истёк. Проверьте дату или попросите другую карту.'),
  badCard: M('מספר הכרטיס לא תקין. בדקו את הספרות מול הלקוח.', 'The card number is not valid. Check the digits with the customer.', 'رقم البطاقة غير صالح. تحقق من الأرقام مع الزبون.', 'Номер карты недействителен. Проверьте цифры с клиентом.'),
  badExpiry: M('תאריך התוקף לא תקין (צריך חודש ושנה, למשל 0828).', 'The expiry date is not valid (month and year, for example 0828).', 'تاريخ الصلاحية غير صالح (شهر وسنة، مثل 0828).', 'Неверный срок действия (месяц и год, например 0828).'),
  noPhone: M('למסוף הזה אין הרשאה לעסקאות טלפוניות (כרטיס לא נוכח). פנו לשב"א / חברת האשראי, או חייבו את הכרטיס במסוף.', 'This terminal is not allowed to take card numbers by phone. Contact Shva / the acquirer, or take the card on the terminal.', 'هذه المحطة غير مصرّح لها بعمليات الهاتف (بطاقة غير حاضرة). تواصل مع شفا / الشركة المشغّلة أو مرّر البطاقة على الجهاز.', 'Этот терминал не имеет права на оплату по телефону (карта отсутствует). Свяжитесь с Shva / эквайером или проведите карту на терминале.'),
  noCardType: M('הכרטיס או סוג האשראי אינם מורשים במסוף הזה. נסו כרטיס אחר או תשלום אחד.', 'This card or credit type is not allowed on this terminal. Try another card or one payment.', 'هذه البطاقة أو نوع الائتمان غير مسموح على هذه المحطة. جرّب بطاقة أخرى أو دفعة واحدة.', 'Эта карта или тип кредита не разрешены на этом терминале. Попробуйте другую карту или один платёж.'),
  installments: M('מספר התשלומים או הסכום לא מתאימים לתנאי המסוף (מינימום סכום / מספר תשלומים). נסו תשלום אחד או מספר אחר.', 'The number of payments or the amount is outside what the terminal allows. Try one payment or another number.', 'عدد الدفعات أو المبلغ خارج ما تسمح به المحطة. جرّب دفعة واحدة أو عددًا آخر.', 'Число платежей или сумма не подходят условиям терминала. Попробуйте один платёж или другое число.'),
  eci: M('המסוף מוגדר כסחר אלקטרוני ודורש רמת אבטחה (ECI). פנו למנהל: ההגדרה נמצאת בהגדרות המסוף.', 'The terminal is set as e-commerce and needs a security level (ECI). Ask a manager: it is in the terminal settings.', 'المحطة معرّفة كتجارة إلكترونية وتتطلب مستوى أمان (ECI). اسأل المدير: الإعداد في إعدادات المحطة.', 'Терминал настроен как e-commerce и требует уровень безопасности (ECI). Обратитесь к менеджеру: это в настройках терминала.'),
  partial: M('העסקה אושרה חלקית בלבד, ולכן לא נקלטה. פנו למנהל.', 'Only partly approved, so it was not taken. Ask a manager.', 'تمت الموافقة جزئيًا فقط، لذلك لم تُسجَّل. اسأل المدير.', 'Одобрено только частично, поэтому не принято. Обратитесь к менеджеру.'),
  login: M('שב"א לא קיבלה את פרטי ההתחברות (מספר בית עסק / משתמש / סיסמה). פנו למנהל.', 'Shva did not accept the login (merchant number / user / password). Ask a manager.', 'لم تقبل شفا بيانات الدخول (رقم التاجر / المستخدم / كلمة المرور). اسأل المدير.', 'Shva не приняла данные входа (номер / пользователь / пароль). Обратитесь к менеджеру.'),
  general: M('תקלה כללית בשב"א. נסו שוב; אם חוזר, פנו לתמיכה של שב"א.', 'A general fault at Shva. Try again; if it repeats, contact Shva support.', 'عطل عام لدى شفا. حاول مرة أخرى؛ وإذا تكرر تواصل مع دعم شفا.', 'Общая ошибка Shva. Повторите; если повторяется, обратитесь в поддержку Shva.'),
  comms: M('הייתה הפסקה בתקשורת מול חברת האשראי. העסקה לא בוצעה: אפשר לנסות שוב.', 'The line to the card company dropped. Nothing was charged: you can try again.', 'انقطع الاتصال بشركة البطاقة. لم يتم أي خصم: يمكنك المحاولة مرة أخرى.', 'Связь с банком прервалась. Списания не было: можно повторить.'),
};

/** Shva status (ashStatus or the web-service code) → the reason key. */
const BY_CODE: Record<number, keyof typeof REASONS> = {
  1: 'blocked', 1045: 'blocked',
  2: 'refused', 5: 'refused', 1044: 'refused', 1046: 'refused',
  3: 'callIssuer', 4: 'callIssuer', 1036: 'callIssuer', 1038: 'callIssuer', 1034: 'callIssuer', 410: 'callIssuer',
  6: 'cvv', 1040: 'cvv',
  26: 'id', 1031: 'id', 1032: 'id', 1063: 'id',
  15: 'expired', 1026: 'expired', 429: 'expired',
  420: 'badCard', 447: 'badCard', 1018: 'badCard', 1012: 'badCard', 1013: 'badCard', 504: 'badCard',
  416: 'badExpiry',
  303: 'noPhone', 343: 'noPhone',
  12: 'noCardType', 1019: 'noCardType', 1016: 'noCardType', 1020: 'noCardType', 300: 'noCardType', 304: 'noCardType', 341: 'noCardType', 344: 'noCardType', 439: 'noCardType', 440: 'noCardType', 441: 'noCardType', 14: 'noCardType',
  17: 'installments', 401: 'installments', 402: 'installments', 403: 'installments', 404: 'installments', 405: 'installments', 406: 'installments',
  385: 'eci', 506: 'eci',
  10: 'partial',
  250: 'login',
  255: 'general', 431: 'general', 2000: 'general', 421: 'general',
  9: 'comms', 1039: 'comms',
};

const lang = (l?: string): L => (['he', 'en', 'ar', 'ru'].includes(String(l)) ? (l as L) : 'en');

/** The sentence for the teller. `des` is Shva's own text, kept for codes this table does not know. The code is added in brackets for support. */
export function explainShva(code: number, des: string, language?: string): string {
  const key = BY_CODE[code];
  const tail = Number.isFinite(code) && code ? ` [Shva ${String(code).padStart(3, '0')}]` : '';
  if (key) return REASONS[key][lang(language)] + tail;
  return (des && des.trim() ? des.trim() : lang(language) === 'he' ? 'העסקה לא אושרה' : 'Declined') + tail;
}

/** Texts for a charge whose answer never arrived (the card may have been charged). */
export const UNKNOWN_RESULT: Msg = M(
  'לא התקבלה תשובה משב"א. ייתכן שהכרטיס חויב! אל תחייבו שוב. בדקו בשב"א (או בדוח המסוף) אם יש חיוב; אם כן, הזינו את מספר האישור ידנית, ואם לא, מנהל יכול לאשר ניסיון חוזר.',
  'No answer from Shva. The card MAY have been charged! Do not charge again. Check with Shva (or the terminal report): if it was charged, enter the approval number by hand; if not, a manager can allow a new try.',
  'لم يصل رد من شفا. قد يكون تم خصم المبلغ! لا تخصم مرة أخرى. تحقق لدى شفا (أو من تقرير المحطة): إذا تم الخصم أدخل رقم الموافقة يدويًا، وإذا لم يتم يمكن للمدير السماح بمحاولة جديدة.',
  'Ответ от Shva не получен. Карта МОГЛА быть списана! Не списывайте повторно. Проверьте в Shva (или в отчёте терминала): если списано, введите номер одобрения вручную; если нет, менеджер может разрешить новую попытку.',
);
export const unknownText = (language?: string) => UNKNOWN_RESULT[lang(language)];
