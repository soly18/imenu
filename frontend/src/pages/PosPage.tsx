import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { SlidersHorizontal, Search as SearchIcon, X as XIcon, ChevronDown } from 'lucide-react';
import DocumentsModal from '@/components/pos/DocumentsModal';
import DeliveryDialog from '@/components/pos/DeliveryDialog';
import type { AutoDoc } from '@/api';
import { cardPrefs } from '@/utils/cardPrefs';
import { compApi, deliveryApi, type DeliveryInput, type DeliveryHistory } from '@/api';
import { menuApi, ordersApi, settingsApi, deviceTerminal, printPreviewApi, customersApi } from '@/api';
import { DragScroll } from '@/hooks/useDragScroll';
import DiscountModal from '@/components/pos/DiscountModal';
import GeneralItemModal from '@/components/pos/GeneralItemModal';
import WeightModal from '@/components/pos/WeightModal';
import PriceModal from '@/components/pos/PriceModal';
import NoteModal from '@/components/pos/NoteModal';
import { taresApi, cardApi } from '@/api';
import CardPayDialog from '@/components/pos/CardPayDialog';
import ScaleBar from '@/components/pos/ScaleBar';
import { useAuthStore } from '@/store/authStore';
import { snookerApi } from '@/api';
import SnookerBar from '@/components/SnookerBar';
import { Mic } from 'lucide-react';
import { buildIndex, matchItems } from '@/utils/voiceMatch';
import { useVoiceOrder, voiceSupported, type VoiceLang } from '@/utils/useVoiceOrder';
import { usePosStore, useTableStore } from '@/store/posStore';
import { localName } from '@/utils/localName';
import CompModal from '@/components/pos/CompModal';
import { childMap, groupChain } from '@/utils/groupTree';
import { mediaUrl } from '@/api/client';
import { CoursePickModal, CourseSendModal, FireBar, courseLabel, useCourses } from '@/components/pos/courses';
import MenuThumb from '@/components/common/MenuThumb';
import ChoicePicker from '@/components/common/ChoicePicker';
import PizzaBuilder, { type PizzaPick } from '@/components/pos/PizzaBuilder';
import { pricedChoices } from '@/utils/pizza';
import type { MenuItem, MenuGroup } from '@imenu25/shared';
import NumInput from '@/components/common/NumInput';
import { fmtMoney } from '@/utils/format';

/** whole shekels when the amount is whole, otherwise with agorot */
const money = (n: number) => (Math.abs(n % 1) > 0.004 ? n.toFixed(2) : n.toFixed(0));
const clock = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const dayAndClock = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return (d.toDateString() === new Date().toDateString() ? '' : d.toLocaleDateString([], { day: '2-digit', month: '2-digit' }) + ' ') + clock(iso); };


// ── Order Item Row ────────────────────────────────────────────
function OrderItemRow({ item, tares = [], courseText, onCourse, onVoidTare, onVoid, onQty, onEdit, onDiscount, onWeight, onNote }: {
  courseText?: string;                  // course label (only when the branch works with courses and this is a table order)
  onCourse?: () => void;
  onWeight: () => void;
  onNote: () => void;
  tares?: any[];                       // the minus lines of the packages of this weighed item: shown under it
  onVoidTare?: (id: number) => void;
  item: any;
  onEdit: () => void;
  onDiscount: () => void;
  onVoid: () => void;
  onQty: (qty: number) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="py-2 border-b border-gray-100 dark:border-gray-700 last:border-0">
      {/* line 1: the whole name (never squeezed by the buttons) + remove; line 2: quantity, price, remark, discount */}
      <div className="flex items-start gap-2">
        <div className={`flex-1 min-w-0 ${item.hasChoices ? 'cursor-pointer' : ''}`} onClick={item.hasChoices ? onEdit : undefined}>
          <p className="font-medium text-gray-900 dark:text-gray-100 break-words leading-tight text-sm flex items-center gap-1">
            {localName(item, i18n.language)}
            {!!item.hasChoices && <SlidersHorizontal className="w-3.5 h-3.5 text-brand-500 flex-shrink-0" strokeWidth={2} aria-label={t('choices.edit')} data-hint={t('hints.editChoices')} />}
          </p>
        </div>
        {item.printedAt && (
          <span className={`flex-shrink-0 text-[11px] leading-tight ${item.printStatus === 'failed' ? 'font-semibold text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}
             title={item.printStatus === 'failed' ? t('hints.printFailed') : t('hints.printed')}>{item.printStatus === 'failed' ? '⚠️' : '🖨️'} <bdi>{clock(item.printedAt)}</bdi></span>
        )}
      </div>
      <div className="mt-1 flex items-center gap-2">
        {item.menuItemId != null && !!item.weightItem && (
          <button onClick={onWeight} title={t('weight.title')} className="px-2 h-7 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-sm font-semibold hover:bg-gray-200 dark:hover:bg-gray-500" dir="ltr">
            ⚖️ {Number(item.quantity).toFixed(3)} {t('weight.kg')}
          </button>
        )}
        {item.menuItemId != null && !item.weightItem && <div className="flex items-center gap-1">
          <button onClick={() => onQty(item.quantity - 1)} title={t('hints.qtyMinus')} className="w-7 h-7 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 flex items-center justify-center text-lg font-bold hover:bg-gray-200 dark:hover:bg-gray-500">−</button>
          <span className="w-6 text-center text-sm font-semibold">{item.quantity}</span>
          <button onClick={() => onQty(item.quantity + 1)} title={t('hints.qtyPlus')} className="w-7 h-7 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 flex items-center justify-center text-lg font-bold hover:bg-gray-200 dark:hover:bg-gray-500">+</button>
        </div>}
        <span className="flex-1" />
        <span className={`text-sm font-semibold text-end ${item.totalPrice < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-200'}`}>
          {item.discountAmount > 0 && <span className="block text-xs font-normal text-gray-400 line-through">₪{money(item.totalPrice)}</span>}
          <bdi dir="ltr">{item.totalPrice - (item.discountAmount || 0) < 0 ? '−' : ''}₪{money(Math.abs(item.totalPrice - (item.discountAmount || 0)))}</bdi>
        </span>
        {item.menuItemId != null && <button onClick={onNote} aria-label={t('note.title')} title={t('note.title')} className={`text-xs px-1 ${item.notes ? 'text-brand-600' : 'text-gray-400 hover:text-gray-600'}`}>📝</button>}
        {item.totalPrice > 0 && <button onClick={onDiscount} aria-label={t('pos.discount')} title={t('hints.discountLine')} className={`text-xs px-1 ${item.discountAmount > 0 ? 'text-green-600' : 'text-gray-400 hover:text-gray-600'}`}>🏷️</button>}
        <button onClick={onVoid} title={t('hints.voidLine')} className="text-red-400 hover:text-red-600 text-sm px-1 min-w-[28px] min-h-[28px]">✕</button>
      </div>
      {/* details under the row, full width, so they are never hidden by the buttons */}
      <div className="mt-0.5 space-y-0.5 min-w-0">
        {item.notes && <p className="text-xs text-gray-500 dark:text-gray-400 break-words italic">“{item.notes}”</p>}
        {item.vatRate != null && Number(item.vatRate) === 0 && <p className="text-xs text-gray-400" title={t('hints.noVat')}>{t('general.noVatShort')}</p>}
        {item.choices?.length > 0 && pricedChoices(t, item.choices, (c: any) => localName(c, i18n.language)).map((ln, k) => (
          <p key={k} className="text-xs text-gray-400 flex items-baseline justify-between gap-2">
            <span className="break-words min-w-0">{ln.text}</span>
            {ln.price > 0 && <bdi dir="ltr" className="flex-shrink-0 text-gray-500 dark:text-gray-400">+₪{money(ln.price * Number(item.quantity))}</bdi>}
          </p>
        ))}
        {tares.map((x) => (
          <p key={x.id} className="text-xs text-gray-400 flex items-baseline justify-between gap-2">
            <span className="break-words min-w-0">{localName(x, i18n.language)}</span>
            <span className="flex-shrink-0 flex items-baseline gap-1">
              <bdi dir="ltr" className="text-red-600 dark:text-red-400">−₪{money(Math.abs(x.totalPrice))}</bdi>
              <button onClick={() => onVoidTare?.(x.id)} title={t('hints.voidLine')} aria-label={t('hints.voidLine')} className="text-red-400 hover:text-red-600 px-0.5">✕</button>
            </span>
          </p>
        ))}
        {courseText != null && (
          <button type="button" disabled={!onCourse} onClick={onCourse} className={`mt-0.5 px-2 min-h-[28px] rounded-full text-xs font-semibold border ${item.held ? 'bg-amber-100 dark:bg-amber-900/40 border-amber-400 text-amber-800 dark:text-amber-200' : item.firedAt ? 'bg-red-50 dark:bg-red-900/30 border-red-300 text-red-700 dark:text-red-200' : 'border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300'}`}>
            {item.held ? '⏸ ' : item.firedAt ? '🔥 ' : '🍽️ '}{courseText || t('courses.none')}{item.held ? ` · ${t('courses.held')}` : ''}
          </button>)}
        {item.kitchenDirty && <p className="text-xs font-semibold text-amber-600 dark:text-amber-400" title={t('hints.dirty')}>{t('choices.changedResend')}</p>}
        {item.discountAmount > 0 && <p className="text-xs font-semibold text-green-700 dark:text-green-400">{item.discountLabel || t('pos.discount')} · −₪{item.discountAmount.toFixed(2)}</p>}
      </div>
    </div>
  );
}

// ── Sale on account (הקפה): who is it for ───────────────────────
function CustomerPicker({ onPick, onClose }: { onPick: (customerId: number) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [q, setQ] = useState('');
  const { data = [] } = useQuery({ queryKey: ['customers', 'pos', q], queryFn: () => customersApi.list(q, true) });
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-[60] p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-sm p-5 max-h-[88dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold mb-2 text-gray-900 dark:text-gray-100">📒 {t('customers.pickCustomer')}</h2>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('customers.search')}
          className="w-full border rounded-xl px-3 py-2 mb-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 border-gray-300 dark:border-gray-600" />
        <div className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-xl">
          {data.length === 0 && <div className="p-4 text-center text-sm text-gray-500">{t('customers.noCustomers')}</div>}
          {data.map((c) => (
            <button key={c.id} onClick={() => onPick(c.id)} className="w-full text-start flex items-center gap-2 px-3 py-3 min-h-[52px] hover:bg-gray-50 dark:hover:bg-gray-700/40">
              <span className="flex-1 min-w-0 truncate font-medium text-gray-900 dark:text-gray-100">{c.name}</span>
              <span className={`text-sm font-semibold ${c.balance > 0.004 ? 'text-red-600 dark:text-red-400' : 'text-gray-500'}`} dir="ltr">{fmtMoney(c.balance, i18n.language)}</span>
            </button>
          ))}
        </div>
        <button onClick={onClose} className="mt-3 w-full pos-btn bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 h-12">{t('common.cancel')}</button>
      </div>
    </div>
  );
}

function CreditAsk({ ask, isManager, busy, onCancel, onApprove }: { ask: { balance: number; limit: number }; isManager: boolean; busy: boolean; onCancel: () => void; onApprove: (e: { overrideCredit?: boolean; managerPin?: string }) => void }) {
  const { t, i18n } = useTranslation();
  const [pin, setPin] = useState('');
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[70] p-4">
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-sm p-6 max-h-[94dvh] overflow-y-auto">
        <h2 className="text-lg font-bold text-red-600 dark:text-red-400 mb-1">⚠️ {t('customers.overLimitTitle')}</h2>
        <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">{t('customers.overLimitText', { balance: fmtMoney(ask.balance, i18n.language), limit: fmtMoney(ask.limit, i18n.language) })}</p>
        {!isManager && (
          <NumInput integer inputMode="numeric" placeholder={t('customers.managerPin')} value={pin} onChange={(e) => setPin(e.target.value)}
            className="w-full border rounded-xl px-3 py-2 mb-3 text-lg bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 border-gray-300 dark:border-gray-600" />
        )}
        <div className="grid grid-cols-2 gap-3">
          <button onClick={onCancel} className="pos-btn bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 h-12">{t('common.cancel')}</button>
          <button disabled={busy || (!isManager && !pin)} onClick={() => onApprove(isManager ? { overrideCredit: true } : { managerPin: pin })}
            className="pos-btn bg-red-600 text-white h-12 disabled:opacity-50">{t('customers.approve')}</button>
        </div>
      </div>
    </div>
  );
}

// ── Payment Modal ──────────────────────────────────────────────
function PayModal({ total, orderId, onPay, onClose }: { total: number; orderId: number | null; onPay: (payments: any[]) => void; onClose: () => void }) {
  const dl = useQuery({ queryKey: ['order-delivery', orderId], queryFn: () => deliveryApi.order(orderId!), enabled: !!orderId });
  const { t } = useTranslation();
  const [cash, setCash] = useState('');
  const { data: tipValues = [{ id: 0, type: 'percent' as const, value: 10 }, { id: 0, type: 'percent' as const, value: 12 }, { id: 0, type: 'percent' as const, value: 15 }] } = useQuery({ queryKey: ['tip-values'], queryFn: settingsApi.tipValues });
  const { data: rnd } = useQuery({ queryKey: ['rounding'], queryFn: settingsApi.rounding });
  const step = rnd?.step && rnd.step > 0 ? rnd.step : 0.01;
  const [tipSel, setTipSel] = useState<string | null>('none');   // 'none' | 'percent:10' | 'fixed:5' | null = custom amount
  const sel = tipSel && tipSel !== 'none' ? tipSel.split(':') : null;
  const [tipCustom, setTipCustom] = useState('');
  const tip = tipSel === null ? Math.max(0, parseFloat(tipCustom) || 0) : sel ? (sel[0] === 'percent' ? roundedTip(total, Number(sel[1]), step) : Number(sel[1])) : 0;
  const due = Math.round((total + tip) * 100) / 100;
  const change = cash ? Math.max(0, parseFloat(cash) - due) : 0;
  const { data: cardTerms } = useQuery({ queryKey: ['card-terminals'], queryFn: cardApi.list });
  const [cardFlow, setCardFlow] = useState(false);
  const pay = (method: string) => {
    if (method === 'credit_card' && orderId && cardTerms?.some((x) => x.isActive)) { setCardFlow(true); return; }   // card terminals are set up: the card goes through the card flow
    onPay([{ method, amount: total, tip }]);
  };
  const [picking, setPicking] = useState(false);
  const openTab = () => { if (tip > 0) { toast.error(t('customers.tabFullOnly')); return; } setPicking(true); };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-sm p-6 max-h-[92dvh] overflow-y-auto">
        <h2 className="text-xl font-bold mb-2">{t('pos.pay')}</h2>
        <div className="text-3xl font-bold text-brand-600 dark:text-brand-400 mb-4">₪{due.toFixed(2)}</div>
        <div className="mb-4">
          <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('pos.tip')}</div>
          <div className="flex flex-wrap gap-2">
            {[{ key: 'none', label: t('pos.noTip') }, ...tipValues.map((v) => ({ key: `${v.type}:${v.value}`, label: v.type === 'percent' ? `${v.value}%` : `₪${v.value}` }))].map((c) => (
              <button key={c.key} type="button" aria-pressed={tipSel === c.key} onClick={() => setTipSel(c.key)}
                className={`min-h-[44px] px-3 rounded-xl border font-semibold ${tipSel === c.key ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>
                {c.label}
              </button>
            ))}
            <NumInput inputMode="decimal" min="0" placeholder={t('pos.tipAmount')} value={tipCustom}
              onFocus={() => setTipSel(null)} onChange={(e) => { setTipSel(null); setTipCustom(e.target.value); }}
              className={`w-28 min-h-[44px] rounded-xl border px-3 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 ${tipSel === null ? 'border-brand-500' : 'border-gray-300 dark:border-gray-600'}`} />
          </div>
          {tip > 0 && <div className="text-sm text-gray-500 dark:text-gray-400 mt-1">{t('pos.tip')}: ₪{tip.toFixed(2)} · {t('pos.total')}: ₪{total.toFixed(2)}</div>}
        </div>
        <div className="grid grid-cols-2 gap-3 mb-4">
          <button
            onClick={() => pay('cash')} title={t('hints.cash')}
            className="pos-btn bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 h-14"
          >💵 {t('pos.cash')}</button>
          <button
            onClick={() => pay('credit_card')} title={t('hints.card')}
            className="pos-btn bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 h-14"
          >💳 {t('pos.card')}</button>
          <button
            onClick={openTab}
            className="col-span-2 pos-btn bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 h-14"
          >📒 {t('payments.tab_client')}</button>
        </div>
        {cardFlow && orderId && <CardPayDialog orderId={orderId} preferKeyed={dl.data?.payMode === 'card_now'} amount={total} tip={tip} onCancel={() => setCardFlow(false)} onApproved={(r) => { setCardFlow(false); onPay([{ method: 'credit_card', amount: total, tip, cardTxnId: r.id, reference: r.authCode || undefined }]); }} />}
        {picking && <CustomerPicker onClose={() => setPicking(false)} onPick={(customerId) => { setPicking(false); onPay([{ method: 'tab_client', amount: total, customerId }]); }} />}
        <div className="flex gap-2 mb-4">
          <NumInput
           
            placeholder={t('pos.cash')}
            value={cash}
            onChange={(e) => setCash(e.target.value)}
            className="flex-1 border rounded-xl px-3 py-2 text-lg"
          />
          <div className="flex-1 flex items-center justify-center bg-gray-50 dark:bg-gray-900 rounded-xl text-sm">
            {t('pos.change')}: <strong className="ms-1">₪{change.toFixed(2)}</strong>
          </div>
        </div>
        <button onClick={onClose} className="w-full pos-btn bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 h-12">{t('common.cancel')}</button>
      </div>
    </div>
  );
}

// ── Main POS ───────────────────────────────────────────────────
/** A percent tip, made so that bill + tip is a multiple of the rounding step (nearest), e.g. 141.00 + 12% -> 158.00 with step 1. */
function roundedTip(total: number, pct: number, step: number): number {
  const raw = total * pct / 100;
  const paid = Math.round((total + raw) / step + 1e-9) * step;
  return Math.max(0, Math.round((paid - total) * 100) / 100);
}

/** mode 'pos' = the Kupa (counter, take-away); mode 'table' = the order of a table, opened from the zone map (own route and own order store). */
export default function PosPage({ mode = 'pos' }: { mode?: 'pos' | 'table' }) {
  const store = mode === 'table' ? useTableStore : usePosStore;
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [activeGroup, setActiveGroup] = useState<number | null>(null);
  const [q, setQ] = useState('');                                   // quick search over the whole menu
  const [showPay, setShowPay] = useState(false);
  const [showDiscount, setShowDiscount] = useState(false);
  const [showGeneral, setShowGeneral] = useState(false);
  const [showDelivery, setShowDelivery] = useState(false);
  const [discountLine, setDiscountLine] = useState<any | null>(null);
  const [cartOpen, setCartOpen] = useState(false);   // phones: the order is a full-screen sheet
  // widening the window past the phone layout closes the sheet, so it cannot come back over the menu when the window is narrowed again
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const on = () => { if (mq.matches) setCartOpen(false); };
    mq.addEventListener('change', on); return () => mq.removeEventListener('change', on);
  }, []);
  const { items, orderId, clearOrder, setOrderId, setItems, setDiscounts, discounts, discountTotal, lineDiscountTotal, roundingTotal, subtotal, tableLabel, tableId, setTable } = store();
  const employee = useAuthStore((s) => s.employee);
  const { data: board = [] } = useQuery({ queryKey: ['open-orders'], queryFn: () => ordersApi.board(), refetchInterval: 6000 });
  const others = mode === 'table' ? [] : board.filter((o: any) => ['open', 'sent'].includes(o.status) && o.id !== orderId && o.itemCount > 0 && !o.tableLabel);      // the Kupa lists Kupa orders only
  const [info, setInfo] = useState<{ orderNumber: string; openedAt: string; planId: number | null; waiter: string; guests: number } | null>(null);
  const navigate = useNavigate();
  useEffect(() => {      // the visible order number and when the order was opened
    if (!orderId) { setInfo(null); return; }
    let live = true;
    ordersApi.get(orderId).then((o: any) => { if (live) setInfo({ orderNumber: String(o.orderNumber), openedAt: o.openedAt, planId: (o as any).planId ?? null, waiter: (o as any).employeeName ?? '', guests: Number((o as any).guestCount) || 1 }); }).catch(() => {});
    return () => { live = false; };
  }, [orderId]);
  const [params, setParams] = useSearchParams();

  // "?order=ID" (from the Z report, the orders board, the zone map) opens an existing unpaid order — a table order always on the table screen, a Kupa order always in the Kupa
  useEffect(() => {
    const id = Number(params.get('order'));
    if (!id && params.get('new') === 'delivery' && mode === 'pos') { setShowDelivery(true); setParams({}, { replace: true }); return; }   // "+ new order" on the delivery board: ask for the customer / address first
    if (!id) { if (mode === 'table' && !store.getState().orderId) navigate('/tables', { replace: true }); return; }
    (async () => {
      try {
        const o: any = await ordersApi.get(id);
        if (['open', 'sent'].includes(o.status)) {
          if (mode === 'pos' && o.tableId) { navigate(`/tables/order?order=${id}`, { replace: true }); return; }
          if (mode === 'table' && !o.tableId) { navigate(`/pos?order=${id}`, { replace: true }); return; }
          setOrderId(id); setItems(o.items); setDiscounts(o.discounts || [], Number(o.discountTotal) || 0, Number(o.lineDiscountTotal) || 0, Number(o.roundingTotal) || 0);
          if (o.tableId) setTable(o.tableId, o.tableLabel ?? ''); else setTable(null as any, null as any);
        }
        else { toast.error(t('pos.orderClosed')); if (mode === 'table') navigate('/tables', { replace: true }); }
      } catch { toast.error(t('common.error')); }
      if (mode === 'pos') setParams({}, { replace: true });          // a table order keeps its address, so a reload opens the same table
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data: groups = [] } = useQuery<MenuGroup[]>({
    queryKey: ['menu-groups'],
    queryFn: () => menuApi.groups(),
  });

  // show the first category automatically, so a new order never starts with an empty screen
  const kids = useMemo(() => childMap(groups), [groups]);
  const chain = useMemo(() => groupChain(groups, activeGroup), [groups, activeGroup]);
  // one bar per level: the top groups, then the sub-groups of the selected group, and so on
  const levels = useMemo(() => [kids.get(null) || [], ...chain.map((g) => kids.get(g.id) || [])].filter((l) => l.length), [kids, chain]);
  // a group that only holds sub-groups opens its first sub-group straight away, so the items are never hidden behind an empty screen
  const pickGroup = (g: MenuGroup) => {
    let cur = g;
    for (let n = 0; n < 10; n++) { const c = kids.get(cur.id) || []; if (!c.length || (cur.itemCount ?? 0) > 0) break; cur = c[0]; }
    setActiveGroup(cur.id);
  };
  useEffect(() => {
    if (activeGroup === null && groups.length) { const top = kids.get(null) || []; if (top.length) pickGroup(top[0]); }
    else if (activeGroup !== null && groups.length && !groups.some((g) => g.id === activeGroup)) setActiveGroup(null);
  }, [groups, activeGroup]);

  const { data: menuItems = [] } = useQuery<MenuItem[]>({
    queryKey: ['menu-items', activeGroup],
    queryFn: () => menuApi.items(activeGroup ?? undefined),
    enabled: !!activeGroup,
  });

  const { data: allItems = [] } = useQuery<MenuItem[]>({ queryKey: ['menu-items', 'all-active'], queryFn: () => menuApi.items(), enabled: q.trim() !== '', staleTime: 60_000 });
  const needle = q.trim().toLowerCase();
  const searched = needle ? allItems.filter((it: any) => {
    const hay = [it.namePrimary, it.nameSecondary, it.nameAr, it.nameRu, it.code, it.barcode].filter(Boolean).join(' ').toLowerCase();
    return needle.split(/\s+/).every((w) => hay.includes(w));
  }) : [];
  const shown: MenuItem[] = needle ? searched : menuItems;
  // dev preview: the send button stays usable (it prints the whole order again) so bons can be checked without a printer
  const previewStatus = useQuery({ queryKey: ['print-preview'], queryFn: printPreviewApi.status, refetchInterval: 2500, retry: false });
  const previewOn = !!previewStatus.data && previewStatus.data.mode !== 'off';

  const courseCfg = useCourses();
  const useCoursing = courseCfg.enabled && mode === 'table';            // courses only matter where guests sit and wait
  const pending = (i: any) => (!i.sentToKitchen && !i.held) || i.kitchenDirty;      // a held line is waiting for its FIRE, not for a send
  const [courseAsk, setCourseAsk] = useState(false);
  const [showComp, setShowComp] = useState(false);
  const [coursePick, setCoursePick] = useState<any | null>(null);
  const sendToKitchen = useMutation({
    mutationFn: (hold: string[] = []) => ordersApi.sendToKitchen(orderId!, deviceTerminal.get(), i18n.language.slice(0, 2), previewOn && !items.some(pending), hold),
    onSuccess: () => { setCourseAsk(false); toast.success(t('pos.sendToKitchen')); const id = orderId!; refresh(id); setTimeout(() => { if (store.getState().orderId === id) refresh(id); }, 3500); if (mode === 'table' && info?.planId) { clearOrder(); navigate(`/tables?plan=${info.planId}`); } else if (dlvBack.current && mode === 'pos') { dlvBack.current = false; clearOrder(); qc.invalidateQueries({ queryKey: ['delivery-board'] }); navigate('/delivery'); } },    // a table order: after the bons are sent the waiter is back in the zone he came from    // the 2nd refresh picks up a failed print
  });

  const fire = useMutation({
    mutationFn: (course: string) => ordersApi.fire(orderId!, course, deviceTerminal.get(), i18n.language.slice(0, 2)),
    onSuccess: () => { toast.success('🔥 ' + t('courses.fire')); const id = orderId!; refresh(id); setTimeout(() => { if (store.getState().orderId === id) refresh(id); }, 3500); },
  });
  const trySend = () => { if (!orderId) return; if (useCoursing && items.some((i: any) => pending(i) && !i.sentToKitchen && i.course)) setCourseAsk(true); else sendToKitchen.mutate([]); };

  const zBack = useRef(false);                        // the order was opened from the Z-report popup of open orders: after it is paid, go back there
  const leave = useRef<number | null>(null);          // table mode: the zone to go back to once the bill is paid
  const [docsFor, setDocsFor] = useState<{ id: number; no?: string; auto: AutoDoc[] } | null>(null);
  const [creditAsk, setCreditAsk] = useState<{ payments: any[]; balance: number; limit: number; pin: boolean } | null>(null);
  /** After the payment screens: back to the Z report / the table map when the order was opened from there. */
  const finishAfterPay = () => {
    setDocsFor(null);
    if (dlvBack.current && mode === 'pos') { dlvBack.current = false; navigate('/delivery'); return; }       // a delivery / take-away order is finished: back to its board
    if (zBack.current) { zBack.current = false; try { sessionStorage.removeItem('zReturn'); } catch { /* ignore */ } navigate('/reports?run=z'); return; }
    if (mode === 'table' && leave.current) { const pl = leave.current; leave.current = null; navigate(`/tables?plan=${pl}`); }
  };
  const payMutation = useMutation({
    mutationFn: (a: { payments: any[]; extra?: { overrideCredit?: boolean; managerPin?: string } }) => ordersApi.pay(orderId!, a.payments, i18n.language.slice(0, 2), deviceTerminal.get(), a.extra),
    onError: (e: any, a) => {
      const d = e?.response?.data;
      if (d?.code === 'CREDIT_LIMIT') { if (a.extra?.managerPin) toast.error(t('auth.invalidPin')); setCreditAsk({ payments: a.payments, balance: Number(d.balance), limit: Number(d.limit), pin: !!a.extra?.managerPin }); }
      else toast.error(d?.code === 'TAB_FULL_ONLY' ? t('customers.tabFullOnly') : (d?.error || t('common.error')));
    },
    onSuccess: (r) => {
      toast.success('✅ ' + t('pos.pay'));
      setCreditAsk(null);
      if (mode === 'table' && info?.planId) leave.current = info.planId;
      try { zBack.current = sessionStorage.getItem('zReturn') === '1'; } catch { zBack.current = false; }
      const askSms = cardPrefs.get().askSms;      // this device: offer the SMS (and send at once when the customer's phone is known) — or just print and close
      if (askSms) setDocsFor({ id: orderId!, no: info?.orderNumber?.slice(-5), auto: r.documents || [] });
      clearOrder();
      setShowPay(false);
      qc.invalidateQueries({ queryKey: ['open-orders'] });
      if (!askSms) finishAfterPay();
    },
  });

  /** Put the current order aside (it stays open) and start a new one; or continue another open order. */
  const parkOrder = () => { clearOrder(); setCartOpen(true); qc.invalidateQueries({ queryKey: ['open-orders'] }); };
  const switchTo = async (id: number) => {
    try {
      const o: any = await ordersApi.get(id);
      if (!['open', 'sent'].includes(o.status)) { toast.error(t('pos.orderClosed')); qc.invalidateQueries({ queryKey: ['open-orders'] }); return; }
      setOrderId(id); setItems(o.items); setDiscounts(o.discounts || [], Number(o.discountTotal) || 0, Number(o.lineDiscountTotal) || 0, Number(o.roundingTotal) || 0);
      if (o.tableId) setTable(o.tableId, o.tableLabel ?? ''); else setTable(null as any, null as any);
    } catch { toast.error(t('common.error')); }
  };

  const refresh = async (id: number) => {
    qc.invalidateQueries({ queryKey: ['open-orders'] });
    const order: any = await ordersApi.get(id);
    setItems(order.items);
    setDiscounts(order.discounts || [], Number(order.discountTotal) || 0, Number(order.lineDiscountTotal) || 0, Number(order.roundingTotal) || 0);
  };

  const [editing, setEditing] = useState<{ line: any; groups: any[] } | null>(null);
  const editLine = async (line: any) => {
    try {
      const groups = await menuApi.choices(line.menuItemId);
      if (groups.length) setEditing({ line, groups });
    } catch { toast.error(t('common.error')); }
  };
  const [picking, setPicking] = useState<{ item: MenuItem; groups: any[]; qty?: number; tareId?: number | null } | null>(null);
  const [weighing, setWeighing] = useState<{ item: MenuItem; line?: any } | null>(null);
  const [noting, setNoting] = useState<any | null>(null);                         // the line whose remark is being edited
  const [pricing, setPricing] = useState<MenuItem | null>(null);                 // long-press on an item box: change its menu price (managers)
  const longPress = useRef<{ timer?: ReturnType<typeof setTimeout>; fired: boolean }>({ fired: false });
  const canPrice = ['admin', 'manager'].includes(employee?.role || '');
  const { data: tareData } = useQuery({ queryKey: ['tares'], queryFn: () => taresApi.list(), staleTime: 60_000 });          // the packages of weighed items

  const addToOrder = async (item: MenuItem, choices: (number | PizzaPick)[] = [], qty = 1, tareId: number | null = null) => {
    try {
      let currentOrderId = orderId;
      if (!currentOrderId) {
        const res = await ordersApi.create({ orderType: 'dine_in', guestCount: 1 });
        currentOrderId = res.id as number;
        setOrderId(currentOrderId);
      }
      await ordersApi.addItem(currentOrderId, { menuItemId: item.id, quantity: qty, unitPrice: item.price, choices: choices.map((c) => (typeof c === 'number' ? { choiceId: c } : c)), ...((item as any).priceOnce ? { priceOverride: item.price } : {}), ...(tareId ? { tareId, tareLabel: t('weight.tareWord') } : {}) });
      await refresh(currentOrderId);
      return true;
    } catch {
      toast.error(t('common.error'));
      return false;
    }
  };

  const { data: dlv } = useQuery({ queryKey: ['order-delivery', orderId], queryFn: () => deliveryApi.order(orderId!), enabled: !!orderId });
  const { data: waitingGifts = [] } = useQuery({ queryKey: ['comp-credits', dlv?.phone], queryFn: () => compApi.credits(dlv!.phone!), enabled: !!dlv?.phone && String(dlv.phone).replace(/\D/g, '').length >= 7, staleTime: 15000 });   // gifts waiting for this customer
  const dlvBack = useRef(false);
  if (orderId) dlvBack.current = !!dlv;           // remembered after the order is cleared, so the end of the process can return to the delivery board
  /** Saves the take-away / delivery details; opens the order first when nothing was ordered yet. */
  const saveDelivery = async (b: DeliveryInput, repeat?: DeliveryHistory) => {
    let id = orderId;
    if (!id) { const res = await ordersApi.create({ orderType: b.kind, guestCount: 1 }); id = res.id as number; setOrderId(id); }
    const sv = await deliveryApi.save(id, b);
    if (sv.gifts?.length) toast.success('🎁 ' + t('comp.applied', { n: sv.gifts.length }));
    if (repeat) { for (const l of repeat.lines) { try { await ordersApi.addItem(id, { menuItemId: l.menuItemId, quantity: l.quantity, unitPrice: 0, choices: l.choiceIds, notes: l.notes || undefined }); } catch { toast.error(`${l.name}: ${t('delivery.repeatSkipped')}`); } } }
    await refresh(id);
    qc.invalidateQueries({ queryKey: ['order-delivery', id] }); qc.invalidateQueries({ queryKey: ['delivery-board'] });
  };

  const addGeneral = async (d: { amount: number; note: string; vat: boolean }) => {
    try {
      let currentOrderId = orderId;
      if (!currentOrderId) { const res = await ordersApi.create({ orderType: 'dine_in', guestCount: 1 }); currentOrderId = res.id as number; setOrderId(currentOrderId); }
      await ordersApi.addGeneralItem(currentOrderId, { amount: d.amount, note: d.note || undefined, vat: d.vat, name: t('general.name') });
      await refresh(currentOrderId);
    } catch (e) { toast.error(t('common.error')); throw e; }
  };

  const handleAddItem = async (item: MenuItem, qty?: number, tareId: number | null = null) => {
    if (q) setQ('');                                   // the search box is cleared for the next search; the category that was open stays as it was
    if (item.weightItem && qty == null) { setWeighing({ item }); return true; }     // sold by weight: ask for the kilograms first
    const n = qty ?? 1;
    if (!item.hasChoices) return addToOrder(item, [], n, tareId);
    try {
      const groups = await menuApi.choices(item.id);
      if (groups.length) { setPicking({ item, groups, qty: n, tareId }); return true; }
      return await addToOrder(item, [], n, tareId);
    } catch { toast.error(t('common.error')); return false; }
  };

  /** A barcode (from a reader or typed): the item that has exactly this code goes into the order. Returns whether one was found. */
  const scanBarcode = async (code: string, quiet = false): Promise<boolean> => {
    try {
      const item = await menuApi.byBarcode(code);
      if (item) { await handleAddItem(item); return true; }
      if (!quiet) toast.error(t('pos.barcodeUnknown', { code }));
    } catch { if (!quiet) toast.error(t('common.error')); }
    return false;
  };

  // ── Order by voice: the mic listens, every item name heard goes into the order ──
  const [voiceLang, setVoiceLang] = useState<VoiceLang>(() => { try { const v = localStorage.getItem('imenu.voiceLang'); if (v === 'he' || v === 'en' || v === 'ar' || v === 'ru') return v; } catch { /* ignore */ } const l = i18n.language.slice(0, 2); return (['he', 'en', 'ar', 'ru'].includes(l) ? l : 'he') as VoiceLang; });
  const [heard, setHeard] = useState<{ said: string; added: string[] } | null>(null);
  const voiceQueue = useRef<MenuItem[]>([]);
  const voiceIdx = useRef<ReturnType<typeof buildIndex>>([]);
  const voiceDrain = useRef(false);
  const addRef = useRef<(it: MenuItem) => Promise<any>>(async () => false);
  addRef.current = (it) => handleAddItem(it);              // always the newest render's version: the order id changes between two items
  const { data: voiceItems = [] } = useQuery<MenuItem[]>({ queryKey: ['menu-items', 'all-active'], queryFn: () => menuApi.items(), staleTime: 60_000 });
  useEffect(() => { voiceIdx.current = buildIndex(voiceItems.filter((i) => i.isActive !== false)); }, [voiceItems]);
  const drainVoice = async () => {                 // one item at a time; an item that needs its options waits for the window to be done
    if (voiceDrain.current) return; voiceDrain.current = true;
    try { while (voiceQueue.current.length) { if (busyRef.v) { await new Promise((r) => setTimeout(r, 400)); continue; } const it = voiceQueue.current.shift()!; await addRef.current(it); await new Promise((r) => setTimeout(r, 350)); } }
    finally { voiceDrain.current = false; }
  };
  const voice = useVoiceOrder(voiceLang, (said) => {
    const found = matchItems(said, voiceIdx.current);
    setHeard({ said, added: found.map((i) => (voiceLang === 'en' ? i.nameSecondary : voiceLang === 'ar' ? (i as any).nameAr : voiceLang === 'ru' ? (i as any).nameRu : i.namePrimary) || i.namePrimary) });
    if (found.length) { voiceQueue.current.push(...found); drainVoice(); }
  }, (code) => toast.error(code === 'unsupported' ? t('voice.unsupported') : code === 'not-allowed' || code === 'service-not-allowed' ? t('voice.denied') : code === 'language-not-supported' ? t('voice.langNo') : t('voice.error', { code })));
  const pickVoiceLang = (l: VoiceLang) => { setVoiceLang(l); try { localStorage.setItem('imenu.voiceLang', l); } catch { /* ignore */ } };

  // A barcode reader types the digits very fast and ends with Enter. When no field has the focus and no window is open, that is a scan.
  const busyRef = useMemo(() => ({ v: false }), []);
  busyRef.v = !!(picking || weighing || showPay || showGeneral || showDelivery || discountLine || editing || docsFor);
  useEffect(() => {
    let buf = '', last = 0, fast = true;
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (busyRef.v || e.ctrlKey || e.metaKey || e.altKey || (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) || el?.isContentEditable) { buf = ''; return; }
      const now = Date.now();
      if (e.key === 'Enter') { const code = buf; buf = ''; if (code.length >= 4 && fast) { e.preventDefault(); scanBarcode(code); } return; }
      if (e.key.length !== 1) return;
      if (buf && now - last > 80) { buf = ''; }                       // a person typing, not a reader: start again
      fast = true; last = now; buf += e.key;
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  /** Back to the zone of the table. A table that was opened and has nothing on it is freed again. */
  const backToZone = async () => {
    const plan = info?.planId; if (!plan) return;
    if (orderId && items.length === 0) { try { await ordersApi.discardEmpty(orderId); } catch { /* the table stays open; it can be cancelled from the orders board */ } }
    clearOrder(); navigate(`/tables?plan=${plan}`);
  };

  const handleVoid = async (itemId: number) => {
    if (!orderId) return;
    try { await ordersApi.voidItem(orderId, itemId, undefined, i18n.language.slice(0, 2)); await refresh(orderId); }
    catch { toast.error(t('common.error')); }
  };

  const handleQty = async (itemId: number, qty: number) => {
    if (!orderId) return;
    if (qty <= 0) return handleVoid(itemId);
    try { await ordersApi.updateItemQty(orderId, itemId, qty); await refresh(orderId); }
    catch { toast.error(t('common.error')); }
  };

  const sub = subtotal();
  const orderDiscount = Math.max(0, discountTotal - lineDiscountTotal);
  const total = Math.max(0, Math.round((sub - discountTotal + roundingTotal) * 100) / 100);

  return (
    <div className="flex h-[calc(100dvh-112px)] md:h-[calc(100dvh-56px)] overflow-hidden">
      {/* ── Left: Menu ─────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 bg-gray-50 dark:bg-gray-900">
        {/* Order bar: who / which table / order number / opened + the "new order" button and the other open orders (it used to take the top of the order panel) */}
        {((mode === 'table' && info?.planId) || orderId || others.length > 0) && (
          <div className="flex items-center gap-2 px-3 py-2 bg-brand-50 dark:bg-gray-800 border-b border-brand-100 dark:border-gray-700 min-w-0">
            {mode === 'table' && info?.planId && <button onClick={backToZone} className="flex-shrink-0 min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-bold flex items-center gap-2">← {t('tables.back')}</button>}
            {orderId && (
              <div className="flex-shrink-0 text-sm font-semibold text-gray-800 dark:text-gray-100 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                {(mode === 'table' ? tableLabel : null) && <span title={t('hints.table')}>🍽️ {t('eod.table')} {tableLabel}{mode === 'table' && info?.guests ? ` · 👥 ${info.guests}` : ''}</span>}
                {mode !== 'table' && tableLabel && <span title={t('hints.table')}>🍽️ {t('eod.table')} {tableLabel}</span>}
                {(info?.waiter || employee) && <span title={t('hints.waiter')}>👤 {info?.waiter || `${employee?.firstName} ${employee?.lastName}`}</span>}
                <span className="font-bold" title={t('hints.orderNo')}>{t('pos.orderNo')} #{(info?.orderNumber ?? String(orderId)).slice(-5)}</span>
                {info?.openedAt && <span className="text-xs font-normal text-gray-500 dark:text-gray-400" title={t('hints.openedAt')}>🕐 <bdi>{dayAndClock(info.openedAt)}</bdi></span>}
              </div>
            )}
            <span className="flex-1" />
            {mode !== 'table' && orderId && items.length > 0 && (       // a table has exactly one order: "new order" belongs to the counter only
              <button onClick={parkOrder} title={t('hints.newOrder')} className="flex-shrink-0 min-h-[44px] px-4 rounded-full bg-brand-500 text-white text-sm font-bold">＋ {t('pos.newOrderBtn')}</button>
            )}
            {others.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto min-w-0 max-w-[50%]" title={t('hints.openOrders')}>
                {others.map((o: any) => (
                  <button key={o.id} onClick={() => switchTo(o.id)} title={t('hints.switchOrder')}
                    className="flex-shrink-0 min-h-[44px] px-3 rounded-full border border-amber-300 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-200 text-xs font-semibold">
                    #{String(o.orderNumber).slice(-5)}{o.tableLabel ? ` · ${o.tableLabel}` : ''} · ₪{Number(o.total).toFixed(0)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {mode === 'table' && orderId && tableId ? <SnookerBar tableId={tableId} orderId={orderId} onBilled={() => refresh(orderId)} /> : null}
        {/* Quick search */}
        <div className="p-3 pb-0 bg-white dark:bg-gray-800 flex items-stretch gap-2">
          {/* the scale (scale terminals only) sits beside the search box: a full-width bar wasted a lot of height */}
          <div className="relative flex-1 min-w-[200px]">
            <SearchIcon className="w-5 h-5 absolute top-1/2 -translate-y-1/2 start-4 text-gray-400 pointer-events-none" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('pos.searchItems')} aria-label={t('pos.searchItems')}
              onKeyDown={(e) => { if (e.key === 'Enter' && q.trim().length >= 4 && !/\s/.test(q.trim())) { e.preventDefault(); scanBarcode(q.trim(), true); } }}
              className="w-full min-h-[52px] ps-12 pe-12 rounded-2xl border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 text-base" />
            {!q && voiceSupported && <button type="button" onClick={() => (voice.on ? voice.stop() : voice.start())} aria-pressed={voice.on} aria-label={t('voice.mic')} title={t('voice.mic')}
              className={`absolute top-1/2 -translate-y-1/2 end-1 w-11 h-11 rounded-xl flex items-center justify-center ${voice.on ? 'bg-red-600 text-white animate-pulse' : 'text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700'}`}><Mic className="w-6 h-6" /></button>}
            {q && <button type="button" onClick={() => setQ('')} aria-label={t('picker.clear')} className="absolute top-1/2 -translate-y-1/2 end-1 w-11 h-11 rounded-xl text-gray-500 flex items-center justify-center"><XIcon className="w-5 h-5" /></button>}
          </div>
          <ScaleBar inline />
        </div>
        {voice.on && (
          <div className="px-3 py-2 bg-red-50 dark:bg-red-900/20 border-b border-red-100 dark:border-red-900/40 flex items-center gap-2 flex-wrap" aria-live="polite">
            <span className="font-bold text-red-700 dark:text-red-300">🎤 {t('voice.listening')}</span>
            {(['he', 'en', 'ar', 'ru'] as const).map((l) => <button key={l} type="button" onClick={() => pickVoiceLang(l)} className={`min-h-[36px] px-3 rounded-full text-sm font-bold ${voiceLang === l ? 'bg-red-600 text-white' : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border border-gray-300 dark:border-gray-600'}`}>{t(`voice.lang_${l}`)}</button>)}
            <span className="flex-1 min-w-[120px] text-sm text-gray-700 dark:text-gray-200 truncate">{voice.interim || (heard ? `“${heard.said}” → ${heard.added.length ? '✓ ' + heard.added.join(', ') : t('voice.noMatch')}` : t('voice.sayItem'))}</span>
          </div>
        )}
        {/* Group bars: top groups, then the sub-groups of the selected one */}
        {levels.map((lvl, li) => (
          <DragScroll key={li} className={`flex gap-2 overflow-x-auto bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700 ${li ? 'px-3 py-2 bg-gray-50 dark:bg-gray-900/60' : 'p-3'}`}>
            {lvl.map((g) => {
              const on = chain.some((c) => c.id === g.id);
              return (
                <button
                  key={g.id}
                  onClick={() => pickGroup(g)}
                  className={`group-btn flex-shrink-0 flex items-center gap-2 ${
                    on
                      ? (activeGroup === g.id ? 'bg-brand-500 text-white' : 'bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-200 ring-2 ring-brand-500')
                      : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-500'
                  }`}
                  style={!on && g.color ? { borderLeft: `4px solid ${g.color}` } : {}}
                >
                  <MenuThumb imageUrl={g.imageUrl} icon={g.icon} className="w-7 h-7" iconClass="w-4 h-4" />
                  {localName(g, i18n.language)}
                  {(kids.get(g.id) || []).length > 0 && <ChevronDown className="w-4 h-4 opacity-60" />}
                </button>
              );
            })}
          </DragScroll>
        ))}

        {/* Items grid */}
        <DragScroll className="flex-1 overflow-y-auto p-3">
          {needle && shown.length === 0 ? (
            <div className="flex items-center justify-center h-full text-gray-400">{t('pos.noItemsFound')}</div>
          ) : !activeGroup && !needle ? (
            <div className="flex items-center justify-center h-full text-gray-400">
              <div className="text-center">
                <div className="text-5xl mb-3">☝️</div>
                <p>{t('pos.selectCategory')}</p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2">
              {shown.map((item) => (
                <button
                  key={item.id}
                  onClick={() => { if (longPress.current.fired) { longPress.current.fired = false; return; } handleAddItem(item); }}
                  {...(canPrice && !item.isPizza ? {
                    onPointerDown: () => { longPress.current.fired = false; clearTimeout(longPress.current.timer); longPress.current.timer = setTimeout(() => { longPress.current.fired = true; setPricing(item); }, 650); },
                    onPointerUp: () => clearTimeout(longPress.current.timer), onPointerLeave: () => clearTimeout(longPress.current.timer), onPointerCancel: () => clearTimeout(longPress.current.timer),
                    onContextMenu: (e: any) => e.preventDefault(),
                  } : {})}
                  className={`menu-item-card ${item.imageUrl && item.imagePop ? 'menu-item-card--pop' : ''}`}
                >
                  {item.imageUrl && item.imagePop
                    ? <img src={mediaUrl(item.imageUrl)} alt="" loading="lazy" draggable={false} className="pop-img" />
                    : item.imageUrl
                    ? <img src={mediaUrl(item.imageUrl)} alt="" loading="lazy" draggable={false} className="w-[calc(100%-0.5rem)] aspect-[4/3] h-auto flex-shrink-0 object-cover menu-photo mt-1 mb-2" />
                    : item.icon ? <MenuThumb icon={item.icon} className="w-full h-12 mb-1" iconClass="w-6 h-6" /> : null}
                  <p className="font-semibold text-gray-800 dark:text-gray-100 text-xs leading-tight mb-1 line-clamp-2">
                    {localName(item, i18n.language)}
                  </p>
                  <p className="text-brand-600 dark:text-brand-400 font-bold text-sm">₪{item.price}{item.weightItem && <span className="text-[10px] font-semibold"> {item.weightPer100 ? t('weight.per100Short') : t('weight.perKgShort')}</span>}</p>
                </button>
              ))}
            </div>
          )}
        </DragScroll>
      </div>

      {courseAsk && <CourseSendModal lines={items.filter((i: any) => pending(i) && !i.sentToKitchen)} onClose={() => setCourseAsk(false)} onSend={(hold) => sendToKitchen.mutate(hold)} />}
      {coursePick && <CoursePickModal name={localName(coursePick, i18n.language)} value={coursePick.course || null} onClose={() => setCoursePick(null)}
        onPick={async (v) => { try { await ordersApi.setItemCourse(orderId!, coursePick.id, v); refresh(orderId!); } catch { toast.error(t('common.error')); } }} />}
      {noting && <NoteModal name={localName(noting, i18n.language)} initial={noting.notes || ''} sent={!!noting.sentToKitchen}
        onClose={() => setNoting(null)}
        onOk={async (note) => { try { await ordersApi.setItemNotes(orderId!, noting.id, note); await refresh(orderId!); } catch (e) { toast.error(t('common.error')); throw e; } }} />}

      {pricing && <PriceModal name={localName(pricing, i18n.language)} price={Number(pricing.price)} perKg={!!pricing.weightItem} per100={!!pricing.weightPer100} onClose={() => setPricing(null)}
        onOk={async (price, scope) => {
          if (scope === 'now') { const it = { ...pricing, price, priceOnce: true } as MenuItem; setPricing(null); if (!(await handleAddItem(it))) throw new Error('not added'); return; }     // this sale only: the item goes in at the typed price
          try { await menuApi.setPrice(pricing.id, price); qc.invalidateQueries({ queryKey: ['menu-items'] }); toast.success(t('price.saved')); } catch (e: any) { toast.error(t('common.error')); throw e; }
        }} />}

      {editing && (editing.line.isPizza
        ? <PizzaBuilder item={editing.line} slices={editing.line.pizzaSlices || 8} pricing={editing.line.pizzaPricing || 'proportional'} groups={editing.groups}
            initial={(editing.line.choices || []).map((c: any) => ({ choiceId: c.choiceId, slices: c.slices || [] }))} confirmLabel={t('common.save')}
            onCancel={() => setEditing(null)}
            onConfirm={async (picks) => {
              const line = editing.line; setEditing(null);
              try { await ordersApi.setItemChoices(orderId!, line.id, picks); await refresh(orderId!); }
              catch { toast.error(t('common.error')); }
            }} />
        : <ChoicePicker item={editing.line} groups={editing.groups} initial={(editing.line.choices || []).map((c: any) => c.choiceId)} confirmLabel={t('common.save')}
            onCancel={() => setEditing(null)}
            onConfirm={async (ids) => {
              const line = editing.line; setEditing(null);
              try { await ordersApi.setItemChoices(orderId!, line.id, ids); await refresh(orderId!); }
              catch { toast.error(t('common.error')); }
            }} />)}
      {picking && (picking.item.isPizza
        ? <PizzaBuilder item={picking.item} slices={picking.item.pizzaSlices || 8} pricing={picking.item.pizzaPricing || 'proportional'} groups={picking.groups} onCancel={() => setPicking(null)}
            onConfirm={(picks) => { const it = picking.item; setPicking(null); addToOrder(it, picks); }} />
        : <ChoicePicker item={picking.item} groups={picking.groups} onCancel={() => setPicking(null)}
            onConfirm={(ids) => { const it = picking.item, n = picking.qty ?? 1, tid = picking.tareId ?? null; setPicking(null); addToOrder(it, ids, n, tid); }} />)}
      {weighing && <WeightModal name={localName(weighing.line ?? weighing.item, i18n.language)} pricePerKg={Number(weighing.line ? weighing.line.unitPrice : weighing.item.weightPer100 ? Math.round(Number(weighing.item.price) * 1000) / 100 : weighing.item.price)} per100={!!(weighing.line ? weighing.line.weightPer100 : weighing.item.weightPer100)} initial={weighing.line ? Number(weighing.line.quantity) : undefined}
        tares={weighing.item.allowTare === false || weighing.item.allowTare === 0 ? [] : (tareData?.tares ?? [])} tareMode={tareData?.mode ?? 'weight'}
        onClose={() => setWeighing(null)} onOk={async (kg, tareId) => { const w = weighing; if (w.line) await handleQty(w.line.id, kg); else if (!(await handleAddItem(w.item, kg, tareId))) throw new Error('not added'); }} />}

      {!cartOpen && (
        <button onClick={() => setCartOpen(true)}
          className="md:hidden fixed bottom-[72px] end-3 z-30 min-h-[52px] px-5 rounded-full bg-brand-500 text-white font-bold shadow-xl flex items-center gap-2">
          <span title={t('hints.cart')}>🛒</span> <span>{items.length}</span> <span>₪{total.toFixed(0)}</span>
        </button>
      )}

      {/* ── Right: Order ───────────────────────────── */}
      <div className={`${cartOpen ? 'flex fixed inset-0 z-50' : 'hidden'} md:flex md:static md:inset-auto md:z-auto w-full md:w-72 xl:w-80 flex-col bg-white dark:bg-gray-800 border-s border-gray-200 dark:border-gray-700 shadow-lg`}>
        <div className="md:hidden flex items-center justify-between px-4 py-2 border-b border-gray-100 dark:border-gray-700">
          <h2 className="font-bold text-gray-800 dark:text-gray-100">{mode === 'table' ? t('tables.orderTitle') : t('pos.title')} {orderId ? `#${(info?.orderNumber ?? String(orderId)).slice(-5)}` : ''}</h2>
          <button onClick={() => setCartOpen(false)} className="min-w-[44px] min-h-[44px] -m-2 text-2xl text-gray-500" aria-label={t('common.cancel')} title={t('hints.closeCart')}>✕</button>
        </div>

        {useCoursing && <FireBar items={items} busy={fire.isPending} onFire={(c) => fire.mutate(c)} />}
        {/* Order items */}
        <DragScroll className="flex-1 overflow-y-auto p-3">
          {items.length === 0 ? (
            <div className="flex items-center justify-center h-full text-gray-300 text-sm">
              {t('pos.newOrder')}
            </div>
          ) : (
            items.filter((x: any) => !(x.tareOf && items.some((p: any) => p.id === x.tareOf))).map((item) => (
              <OrderItemRow
                key={item.id}
                item={item}
                tares={items.filter((x: any) => x.tareOf === item.id)}
                onVoidTare={(id) => handleVoid(id)}
                onVoid={() => handleVoid(item.id)}
                onQty={(q) => handleQty(item.id, q)}
                onWeight={() => setWeighing({ item: item as any, line: item })}
                onNote={() => setNoting(item)}
                courseText={useCoursing && item.course && item.menuItemId != null ? courseLabel(courseCfg.courses, item.course, i18n.language) : undefined}
                onCourse={useCoursing && !item.sentToKitchen ? () => setCoursePick(item) : undefined}
                onEdit={() => editLine(item)}
                onDiscount={() => setDiscountLine(item)}
              />
            ))
          )}
        </DragScroll>

        {/* Totals & actions */}
        <div className="p-4 border-t border-gray-100 dark:border-gray-700 space-y-3">
          <div className="flex justify-between text-sm text-gray-600 dark:text-gray-300">
            <span>{t('pos.subtotal')}</span>
            <span>₪{sub.toFixed(2)}</span>
          </div>
          {lineDiscountTotal > 0 && (
            <div className="flex justify-between text-sm text-green-700 dark:text-green-400">
              <span className="truncate">{t('discount.itemDiscounts')}</span>
              <span>−₪{lineDiscountTotal.toFixed(2)}</span>
            </div>
          )}
          {orderDiscount > 0 && (
            <div className="flex justify-between text-sm text-green-700 dark:text-green-400">
              <span className="truncate">{t('pos.discount')}{discounts[0]?.label ? ` · ${discounts[0].label}` : ''}</span>
              <span>−₪{orderDiscount.toFixed(2)}</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            {waitingGifts.length > 0 && orderId && items.length > 0 && <button type="button" className="pos-btn col-span-2 h-12 bg-amber-100 dark:bg-amber-900/30 text-amber-900 dark:text-amber-200 border-2 border-amber-400 font-bold"
              onClick={async () => { try { const r = await compApi.apply(orderId, dlv?.phone || undefined); await refresh(orderId); qc.invalidateQueries({ queryKey: ['comp-credits'] }); toast.success('🎁 ' + t('comp.applied', { n: r.applied.length })); } catch { toast.error(t('common.error')); } }}>
              🎁 {t('comp.waiting')}: {waitingGifts.map((g) => g.kind === 'credit' ? `₪${g.amount}` : g.menuName).join(' · ')} — {t('comp.apply')}</button>}
            <button title={t('comp.title')} onClick={() => setShowComp(true)} disabled={!orderId || items.length === 0}
              className="pos-btn bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 h-11 disabled:opacity-40">🎁 {t('comp.title')}</button>
            <button title={t('hints.discountOrder')} onClick={() => setShowDiscount(true)} disabled={!orderId || items.length === 0}
              className="pos-btn bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 h-11 disabled:opacity-40">
              🏷️ {t('pos.discount')}
            </button>
            <button title={t('delivery.title')} onClick={() => setShowDelivery(true)}
              className={`pos-btn col-span-2 h-11 ${dlv ? 'bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100'}`}>
              {dlv ? `${dlv.kind === 'delivery' ? '🛵' : '🥡'} ${dlv.contactName || dlv.phone || ''}${dlv.kind === 'delivery' && dlv.address ? ` · ${dlv.address}` : ''}` : `🛵 ${t('delivery.title')}`}
            </button>
            <button title={t('hints.general')} onClick={() => setShowGeneral(true)}
              className="pos-btn bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 h-11">
              ➕ {t('pos.generalBtn')}
            </button>
          </div>
          {roundingTotal !== 0 && (
            <div className="flex justify-between text-sm text-gray-500 dark:text-gray-400">
              <span>{t('pos.rounding')}</span>
              <bdi dir="ltr">{roundingTotal > 0 ? '+' : '−'}₪{Math.abs(roundingTotal).toFixed(2)}</bdi>
            </div>
          )}
          <div className="flex justify-between font-bold text-lg">
            <span>{t('pos.total')}</span>
            <span className="text-brand-600 dark:text-brand-400">₪{total.toFixed(2)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
          <button title={t('hints.send')}
            onClick={trySend}
            disabled={!orderId || items.length === 0 || (!previewOn && !items.some(pending)) || sendToKitchen.isPending}
            className="w-full pos-btn bg-brand-500 text-white h-14 text-sm hover:bg-brand-600 disabled:opacity-40"
          >
            🍽️ {t('pos.sendToKitchen')}
          </button>
          <button title={t('hints.pay')}
            onClick={async () => { if (items.some((i: any) => i.held && !i.isVoided)) { toast.error(t('courses.heldBlock')); return; } if (mode === 'table') { try { const run = await snookerApi.running(); if (run.some((r: any) => r.orderId === orderId)) { toast.error(t('floor.stopFirst')); return; } } catch { /* offline: the server stops the game when it is paid */ } } setShowPay(true); }}
            disabled={items.length === 0}
            className="w-full pos-btn bg-brand-500 text-white h-14 text-base hover:bg-brand-600 disabled:opacity-40"
          >
            💳 {t('pos.pay')} ₪{total.toFixed(0)}
          </button>
          </div>
        </div>
      </div>

      {showComp && orderId && <CompModal orderId={orderId} phone={dlv?.phone} lines={items.map((i: any) => ({ id: i.id, name: localName(i, i.language || 'en') || i.name, total: Number(i.totalPrice ?? i.total ?? 0), menuItemId: i.menuItemId }))} onDone={() => { refresh(orderId); qc.invalidateQueries({ queryKey: ['comp-credits'] }); }} onClose={() => setShowComp(false)} />}
      {showDelivery && <DeliveryDialog orderId={orderId} onSave={saveDelivery} onClose={() => setShowDelivery(false)} />}
      {showGeneral && <GeneralItemModal onClose={() => setShowGeneral(false)} onAdd={addGeneral} />}

      {showDiscount && orderId && (
        <DiscountModal orderId={orderId} hasDiscount={discounts.length > 0} onClose={() => setShowDiscount(false)} onDone={() => refresh(orderId)} />
      )}

      {discountLine && orderId && (
        <DiscountModal orderId={orderId} itemId={discountLine.id} itemName={localName(discountLine, i18n.language)} hasDiscount={discountLine.discountAmount > 0}
          onClose={() => setDiscountLine(null)} onDone={() => refresh(orderId)} />
      )}

      {docsFor && <DocumentsModal orderId={docsFor.id} orderNo={docsFor.no} auto={docsFor.auto} onClose={finishAfterPay} />}

      {creditAsk && <CreditAsk ask={creditAsk} isManager={['admin', 'manager'].includes(employee?.role || '')} busy={payMutation.isPending}
        onCancel={() => setCreditAsk(null)} onApprove={(extra) => payMutation.mutate({ payments: creditAsk.payments, extra })} />}

      {/* Pay modal */}
      {showPay && (
        <PayModal
          orderId={orderId}
          total={total}
          onPay={(payments) => payMutation.mutate({ payments })}
          onClose={() => setShowPay(false)}
        />
      )}
    </div>
  );
}
