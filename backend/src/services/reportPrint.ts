import { pool } from '../db/connection';
import type { EodReport } from '@imenu25/shared';
import { BonLine, renderBon, escposRaster, sendToPrinter } from './bonPrinter';
import { Lang, money, methodName, resolvePrinter } from './documents';

const TZ = process.env.TZ_NAME || 'Asia/Jerusalem';

const R: Record<Lang, any> = {
  he: { cards: 'אשראי', cardTerminal: 'מסוף אשראי', cardManual: 'הוקלד ידנית', cardOther: 'ללא מסוף', cardUnknown: 'לא ידוע', kinds: 'לפי סוג הזמנה', kind: {table:'שולחנות',pos:'קופה',delivery:'משלוחים',takeaway:'טייק אווי'}, x: 'דוח X', z: 'דוח Z מס׳', period: 'תקופה', from: 'מ-', to: 'עד', by: 'הופק ע״י', summary: 'סיכום', orders: 'הזמנות', guests: 'סועדים', gross: 'מכירות ברוטו', discounts: 'הנחות', rounding: 'עיגול', onAccount: 'מכירות בהקפה', custPay: 'תקבולים מלקוחות', collected: 'סה״כ שנגבה (כולל טיפים)', net: 'סה״כ מכירות', vat: 'מע״מ', tips: 'טיפים', avg: 'ממוצע להזמנה', voids: 'ביטולים', payments: 'לפי אמצעי תשלום', groups: 'לפי קבוצות', staff: 'לפי עובדים', vatTable: 'פירוט מע״מ', base: 'לפני מע״מ', exempt: 'פטור', decl: 'ספירת קופה', expected: 'צפוי', declared: 'נספר', diff: 'הפרש', tipSplit: 'חלוקת טיפים', noReason: 'ללא סיבה', open: 'דוח שוטף - לא סוגר תקופה' },
  en: { cards: 'Credit cards', cardTerminal: 'Card terminal', cardManual: 'Typed by hand', cardOther: 'Not through the card system', cardUnknown: 'Unknown card', kinds: 'By order type', kind: {table:'Tables',pos:'Counter (POS)',delivery:'Delivery',takeaway:'Take-away'}, x: 'X report', z: 'Z report no.', period: 'Period', from: 'From', to: 'To', by: 'Printed by', summary: 'Summary', orders: 'Orders', guests: 'Guests', gross: 'Gross sales', discounts: 'Discounts', rounding: 'Rounding', onAccount: 'Sales on account', custPay: 'Customer payments', collected: 'Total collected (incl. tips)', net: 'Net sales', vat: 'VAT', tips: 'Tips', avg: 'Average check', voids: 'Voids', payments: 'By payment method', groups: 'By group', staff: 'By employee', vatTable: 'VAT breakdown', base: 'Before VAT', exempt: 'Exempt', decl: 'Cash count', expected: 'Expected', declared: 'Counted', diff: 'Difference', tipSplit: 'Tip split', noReason: 'No reason', open: 'Running report - does not close the period' },
  ar: { cards: 'بطاقات الائتمان', cardTerminal: 'جهاز البطاقات', cardManual: 'أُدخل يدويًا', cardOther: 'بدون جهاز بطاقات', cardUnknown: 'بطاقة غير معروفة', kinds: 'حسب نوع الطلب', kind: {table:'الطاولات',pos:'الصندوق',delivery:'توصيل',takeaway:'سفري'}, x: 'تقرير X', z: 'تقرير Z رقم', period: 'الفترة', from: 'من', to: 'إلى', by: 'أصدره', summary: 'الملخص', orders: 'الطلبات', guests: 'الضيوف', gross: 'المبيعات الإجمالية', discounts: 'الخصومات', rounding: 'تقريب', onAccount: 'مبيعات على الحساب', custPay: 'مدفوعات الزبائن', collected: 'الإجمالي المحصّل (مع البقشيش)', net: 'صافي المبيعات', vat: 'ضريبة القيمة المضافة', tips: 'البقشيش', avg: 'متوسط الفاتورة', voids: 'الإلغاءات', payments: 'حسب طريقة الدفع', groups: 'حسب المجموعة', staff: 'حسب الموظف', vatTable: 'تفصيل الضريبة', base: 'قبل الضريبة', exempt: 'معفى', decl: 'جرد الصندوق', expected: 'المتوقع', declared: 'المعدود', diff: 'الفرق', tipSplit: 'توزيع البقشيش', noReason: 'بدون سبب', open: 'تقرير جارٍ - لا يغلق الفترة' },
  ru: { cards: 'Кредитные карты', cardTerminal: 'Терминал', cardManual: 'Введено вручную', cardOther: 'Без терминала', cardUnknown: 'Неизвестная карта', kinds: 'По типу заказа', kind: {table:'Столы',pos:'Касса',delivery:'Доставка',takeaway:'С собой'}, x: 'X-отчёт', z: 'Z-отчёт №', period: 'Период', from: 'С', to: 'По', by: 'Сформировал', summary: 'Итоги', orders: 'Заказы', guests: 'Гости', gross: 'Продажи (брутто)', discounts: 'Скидки', rounding: 'Округление', onAccount: 'Продажи в долг', custPay: 'Платежи клиентов', collected: 'Всего получено (с чаевыми)', net: 'Итого продаж', vat: 'НДС', tips: 'Чаевые', avg: 'Средний чек', voids: 'Отмены', payments: 'По способам оплаты', groups: 'По группам', staff: 'По сотрудникам', vatTable: 'НДС по ставкам', base: 'Без НДС', exempt: 'Без НДС', decl: 'Пересчёт кассы', expected: 'Ожидается', declared: 'Посчитано', diff: 'Разница', tipSplit: 'Распределение чаевых', noReason: 'Без причины', open: 'Текущий отчёт - период не закрывается' },
};

const stamp = (iso: string, lang: Lang) => {
  try {
    return new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : lang === 'ar' ? 'ar-EG-u-nu-latn' : lang === 'ru' ? 'ru-RU' : 'en-GB',
      { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  } catch { return iso; }
};

/** An X / Z report as a receipt-style slip for an 80 mm printer. */
export function reportLines(r: EodReport, lang: Lang): BonLine[] {
  const T = R[lang], rtl = lang === 'he' || lang === 'ar', al: 'end' | 'start' = rtl ? 'end' : 'start';
  const out: BonLine[] = [];
  const line = (text: string, o: Partial<BonLine> = {}) => out.push({ text, align: al, size: 24, gapBefore: 3, ...o });
  const head = (text: string) => out.push({ text, size: 26, bold: true, align: al, gapBefore: 12, invert: false }, { text: '', rule: true, gapBefore: 2 });
  const s = r.summary;

  out.push({ text: r.branchName || '', size: 34, bold: true, align: 'center', gapBefore: 0 });
  out.push({ text: r.kind === 'Z' ? `${T.z} ${r.reportNumber ?? ''}` : T.x, size: 32, bold: true, align: 'center', invert: true, gapBefore: 8 });
  if (r.kind === 'X') out.push({ text: T.open, size: 20, align: 'center', gapBefore: 4 });
  line(`${T.from}: ${stamp(r.periodStart, lang)}`, { size: 22, gapBefore: 8 });
  line(`${T.to}: ${stamp(r.periodEnd, lang)}`, { size: 22, gapBefore: 2 });
  line(`${T.by}: ${r.generatedBy} · ${stamp(r.generatedAt, lang)}`, { size: 20, gapBefore: 2 });

  head(T.summary);
  line(T.orders, { tail: String(s.orders) });
  if (s.guests) line(T.guests, { tail: String(s.guests) });
  line(T.gross, { tail: money(s.gross) });
  if (s.discounts) line(T.discounts, { tail: '-' + money(s.discounts) });
  if (s.rounding) line(T.rounding, { tail: (s.rounding > 0 ? '+' : '-') + money(Math.abs(s.rounding)) });
  line(T.net, { size: 32, bold: true, tail: money(s.net), gapBefore: 6 });
  line(T.vat, { tail: money(s.vat) });
  if (s.tips) line(T.tips, { tail: money(s.tips) });
  if (s.onAccount) line(T.onAccount, { tail: '-' + money(s.onAccount) });
  if (s.tips || s.onAccount) line(T.collected, { bold: true, tail: money(s.collected ?? s.net + s.tips) });
  line(T.avg, { tail: money(s.avgCheck) });
  if (s.voidsCount) line(`${T.voids} (${s.voidsCount})`, { tail: money(s.voidsTotal) });

  if (r.byPayment?.length) {
    head(T.payments);
    for (const p of r.byPayment) {
      line(methodName(lang, p.method), { lead: `${p.count}×`, bold: true, tail: money(p.amount) });
      if (p.tips) line(T.tips, { size: 20, indent: 24, gapBefore: 0, tail: money(p.tips) });
    }
  }
  if (r.cardBreakdown) {
    const cb = r.cardBreakdown;
    head(T.cards);
    if (cb.terminal.count) line(T.cardTerminal, { lead: `${cb.terminal.count}×`, bold: true, tail: money(cb.terminal.amount) });
    if (cb.manual.count) line(T.cardManual, { lead: `${cb.manual.count}×`, bold: true, tail: money(cb.manual.amount) });
    if (cb.other.count) line(T.cardOther, { lead: `${cb.other.count}×`, bold: true, tail: money(cb.other.amount) });
    for (const b of cb.byBrand) line(b.brand === 'Unknown' ? T.cardUnknown : b.brand, { lead: `${b.count}×`, size: 22, indent: 24, gapBefore: 0, tail: money(b.amount) });
  }
  if (r.customerReceipts?.length) {
    head(T.custPay);
    for (const p of r.customerReceipts) line(methodName(lang, p.method), { lead: `${p.count}×`, bold: true, tail: money(p.amount) });
  }
  if (r.vat?.length) {
    head(T.vatTable);
    for (const v of r.vat) {
      line(v.rate > 0 ? `${T.vat} ${v.rate}%` : `${T.vat} (${T.exempt})`, { bold: true, tail: money(v.vat) });
      line(T.base, { size: 20, indent: 24, gapBefore: 0, tail: money(v.base) });
    }
  }
  if (r.byKind?.length) {
    head(T.kinds);
    for (const k of r.byKind) line(T.kind[k.kind as 'table'] ?? k.kind, { lead: `${k.orders}×`, tail: money(k.amount) });
  }
  if (r.byGroup?.length) {
    head(T.groups);
    for (const g of r.byGroup) line(g.namePrimary, { lead: `${g.quantity}×`, tail: money(g.amount) });
  }
  if (r.byEmployee?.length) {
    head(T.staff);
    for (const e of r.byEmployee) line(e.name, { lead: `${e.orders}×`, tail: money(e.amount) });
  }
  if (r.discounts?.length) {
    head(T.discounts);
    for (const d of r.discounts) line(d.label, { lead: `${d.count}×`, tail: '-' + money(d.amount) });
  }
  if (r.voids?.length) {
    head(T.voids);
    for (const v of r.voids) line(v.reason || T.noReason, { lead: `${v.count}×`, tail: money(v.amount) });
  }
  if (r.declarationsEntered && r.declarations?.length) {
    head(T.decl);
    for (const d of r.declarations) {
      line(methodName(lang, d.method), { bold: true });
      line(T.expected, { size: 22, indent: 24, gapBefore: 0, tail: money(d.expected) });
      if (d.declared !== null) {
        line(T.declared, { size: 22, indent: 24, gapBefore: 0, tail: money(d.declared) });
        line(T.diff, { size: 22, indent: 24, gapBefore: 0, bold: true, tail: money(d.difference ?? 0) });
      }
    }
  }
  if (r.tipSplit?.rows?.length) {
    head(T.tipSplit);
    for (const t of r.tipSplit.rows) line(t.name, { tail: money(t.total) });
  }
  out.push({ text: '', rule: true, gapBefore: 14 });
  out.push({ text: ' ', size: 10 });
  return out;
}

/** Prints a report on the device's chosen printer (else the report type's default). Throws Error('NO_PRINTER') when none is set. */
export async function printReport(branchId: number, report: EodReport, lang: Lang, terminalId?: number | null): Promise<{ printerName: string | null }> {
  const type = report.kind === 'Z' ? 'z_report' : 'x_report';
  const pid = await resolvePrinter(branchId, type, terminalId);
  if (!pid) throw new Error('NO_PRINTER');
  const [[p]]: any = await pool.execute("SELECT name, address, paper_dots FROM printers WHERE id = ? AND branch_id = ? AND kind = 'network' AND is_active = 1", [pid, branchId]);
  if (!p?.address) throw new Error('NO_PRINTER');
  const [[st]]: any = await pool.execute('SELECT copies FROM document_settings WHERE branch_id = ? AND doc_type = ?', [branchId, type]);
  const data = escposRaster(renderBon(reportLines(report, lang), p.paper_dots || 576));
  for (let i = 0; i < Math.max(1, Math.min(5, Number(st?.copies) || 1)); i++) await sendToPrinter(p.address, data);
  return { printerName: p.name ?? null };
}
