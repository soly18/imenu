// ─────────────────────────────────────────────
//  Shared types used by both frontend & backend
// ─────────────────────────────────────────────

export type Language = 'en' | 'he' | 'ar' | 'ru';
export type Direction = 'ltr' | 'rtl';

export const LANG_DIR: Record<Language, Direction> = {
  en: 'ltr',
  he: 'rtl',
  ar: 'rtl',
  ru: 'ltr',
};

// ── Auth ─────────────────────────────────────
export type UserRole = 'admin' | 'manager' | 'cashier' | 'waiter' | 'kitchen';

export interface JwtPayload {
  userId: number;
  employeeId: number;
  role: UserRole;
  branchId: number;
  iat: number;
  exp: number;
}

export interface LoginRequest { pin: string; terminalId?: number; }
export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  employee: EmployeeSummary;
}
export interface EmployeeSummary {
  id: number;
  firstName: string;
  lastName: string;
  role: UserRole;
  branchId: number;
  language: Language;
}

// ── Menu ─────────────────────────────────────
export interface MenuGroup {
  id: number;
  namePrimary: string;
  nameSecondary: string;
  sortOrder: number;
  isActive: boolean;
  color?: string;
  imageUrl?: string;
  icon?: string | null;
  nameAr?: string | null;
  nameRu?: string | null;
  parentId?: number | null;
  itemCount?: number;
}

export interface MenuItem {
  id: number;
  groupId: number;
  code: string;
  namePrimary: string;
  nameSecondary: string;
  price: number;
  priceTakeaway?: number;
  vatRate: number;
  isActive: boolean;
  hasChoices: boolean;
  isCombo: boolean;
  isPizza: boolean;
  pizzaSlices?: number | null;                         // how many slices a pizza is cut into
  pizzaPricing?: 'proportional' | 'per_part' | 'same';  // how an add-on on part of the pizza is priced
  imageUrl?: string;
  imagePop?: boolean;          // cut-out picture that rises above the POS button
  icon?: string | null;
  nameAr?: string | null;
  nameRu?: string | null;
  barcode?: string;
  weightItem: boolean;
  weightPer100?: boolean;   // a weight item whose price is per 100 g (order lines still hold the price per kg)
  course?: string | null;
  allowTare?: boolean | number;
}

export interface ChoiceOption {
  id: number;
  groupId: number;
  namePrimary: string;
  nameSecondary?: string | null;
  nameAr?: string | null;
  nameRu?: string | null;
  extraPrice: number;
  priceHalf?: number | null;     // pizza: price on half the pizza (when the pizza prices "per part")
  priceQuarter?: number | null;  // pizza: price on a quarter
  topping?: string | null;       // pizza: how it looks on the pizza (olives, mushrooms…)
}

export interface ChoiceGroup {
  id: number;
  namePrimary: string;
  nameSecondary?: string | null;
  nameAr?: string | null;
  nameRu?: string | null;
  isMandatory: boolean;
  maxAllowed: number;           // 0 = no limit
  options: ChoiceOption[];
}

/** @deprecated replaced by ChoiceGroup / ChoiceOption */
export interface MenuChoice {
  id: number;
  itemId: number;
  namePrimary: string;
  nameSecondary: string;
  extraPrice: number;
  sortOrder: number;
}

// ── Order ─────────────────────────────────────
export type OrderStatus = 'open' | 'sent' | 'paid' | 'cancelled' | 'void';
export type OrderType  = 'dine_in' | 'takeaway' | 'delivery' | 'bar';

export interface Order {
  id: number;
  orderNumber: string;
  tableId?: number;
  tableLabel?: string;
  employeeId: number;
  status: OrderStatus;
  orderType: OrderType;
  guestCount: number;
  items: OrderItem[];
  discounts: OrderDiscount[];
  subtotal: number;
  discountTotal: number;
  vatTotal: number;
  total: number;
  openedAt: string;
  closedAt?: string;
}

export interface OrderItem {
  id: number;
  orderId: number;
  menuItemId: number | null;   // null = a general item (an amount that is not a menu dish)
  namePrimary: string;
  nameSecondary: string;
  vatRate?: number | null;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  choices: OrderItemChoice[];
  notes?: string;
  voidReason?: string;
  isVoided: boolean;
  sentToKitchen: boolean;
  course?: string | null;    // course of a table meal (null = prints at once)
  held?: boolean | number;   // kept back until the course is FIRED
  addedAt?: string;          // when the dish was added to the order
  printedAt?: string | null; // when its bon was last sent / printed
  printStatus?: 'printed' | 'failed' | null;
  discountAmount?: number;   // discount on this dish (whole line)
  discountLabel?: string | null;
}

export interface OrderItemChoice {
  choiceId: number;
  namePrimary: string;
  extraPrice: number;
}

export interface OrderDiscount {
  id: number;
  type: 'percent' | 'fixed' | 'preset';
  value: number;
  label: string;
  appliedBy: number;
}

// ── Payment ───────────────────────────────────
export type PaymentMethod =
  | 'cash' | 'credit_card' | 'cheque' | 'voucher'
  | 'tab_client' | 'member_points' | 'gift_card';

export interface Payment {
  id: number;
  orderId: number;
  method: PaymentMethod;
  amount: number;
  reference?: string;
  processedAt: string;
}

// ── Table / Floor ─────────────────────────────
export interface FloorPlan {
  id: number;
  name: string;
  isActive: boolean;
  tables: TableShape[];
}

export interface TableShape {
  id: number;
  floorPlanId: number;
  label: string;
  shape: 'rect' | 'circle';
  x: number; y: number;
  width: number; height: number;
  capacity: number;
  status?: 'free' | 'occupied' | 'reserved';
  currentOrderId?: number;
}

// ── Employee ──────────────────────────────────
export interface Employee {
  id: number;
  code: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  pin: string;
  branchId: number;
  isActive: boolean;
  language: Language;
  phone?: string;
  email?: string;
}

// ── Dashboard KPIs ────────────────────────────
export interface DashboardKPIs {
  openTables: number;
  totalTables: number;
  activeOrders: number;
  revenueToday: number;
  revenueThisShift: number;
  avgCheckSize: number;
  clockedInEmployees: number;
}

// ── X/Z Report ────────────────────────────────
export interface ZReport {
  reportNumber: number;
  periodStart: string;
  periodEnd: string;
  grossSales: number;
  discounts: number;
  voids: number;
  netSales: number;
  vatByRate: { rate: number; base: number; vat: number }[];
  paymentBreakdown: { method: PaymentMethod; amount: number; count: number }[];
  cashDeclared: number;
  cashExpected: number;
  cashDifference: number;
}

// ── X / Z end-of-day reports ──────────────────
export interface EodSummary {
  orders: number;
  guests: number;
  gross: number;       // item total before discounts (VAT included)
  discounts: number;
  net: number;         // gross - discounts = what was actually charged
  vat: number;         // VAT contained in net
  tips: number;        // tips paid with the orders (not part of net sales)
  rounding?: number;   // bill rounding included in net (gross - discounts + rounding = net); older reports do not have it
  collected?: number;  // net + tips - sales on account: what was taken from the customers at the till
  onAccount?: number;  // sales paid on account (הקפה) in this period: sold, but not collected
  customerReceipts?: number; // money received from customers settling their account in this period
  avgCheck: number;
  voidsCount: number;
  voidsTotal: number;
}
export interface EodCardBreakdown { terminal: { count: number; amount: number }; manual: { count: number; amount: number }; other: { count: number; amount: number }; byBrand: { brand: string; count: number; amount: number }[]; }
export interface EodPaymentRow { method: PaymentMethod; count: number; amount: number; tips: number; }
export interface EodGroupRow {
  groupId: number; namePrimary: string; nameSecondary: string | null;
  quantity: number; amount: number;
}
export interface EodEmployeeRow { employeeId: number; name: string; orders: number; amount: number; tips: number; }
export interface EodDiscountRow { label: string; type: string; count: number; amount: number; }
export interface EodVatRow { rate: number; gross: number; base: number; vat: number; }
export interface EodVoidRow { reason: string | null; employeeName: string | null; count: number; amount: number; }
export interface EodDeclarationRow {
  method: PaymentMethod;
  expected: number;
  declared: number | null;     // null = nobody declared this method
  difference: number | null;   // declared - expected
}
export interface TipSettings { serverPercent: number; poolRoles: UserRole[]; poolMethod: 'hours' | 'equal'; }
export interface TipSplitRow { employeeId: number; name: string; role: UserRole; hours: number; serverTips: number; poolTips: number; total: number; }
export interface TipSplit { settings: TipSettings; totalTips: number; poolTotal: number; rows: TipSplitRow[]; }
export interface EodReport {
  kind: 'X' | 'Z';
  reportNumber: number | null; // only Z reports are numbered
  branchName: string;
  periodStart: string;         // ISO, inclusive
  periodEnd: string;           // ISO, exclusive
  generatedAt: string;
  generatedBy: string;
  summary: EodSummary;
  byPayment: EodPaymentRow[];
  cardBreakdown?: EodCardBreakdown;   // credit-card payments: terminal / typed by hand / other, and per card brand
  byGroup: EodGroupRow[];
  byKind?: { kind: "table" | "pos" | "delivery" | "takeaway"; orders: number; amount: number }[];
  byEmployee: EodEmployeeRow[];
  discounts: EodDiscountRow[];
  vat: EodVatRow[];
  voids: EodVoidRow[];
  declarations: EodDeclarationRow[];
  declarationsEntered: boolean;
  customerReceipts?: { method: PaymentMethod; count: number; amount: number }[]; // customers paying their account (counted in the till, not in sales)
  tipSplit?: TipSplit;         // who gets which part of the tips (older Z reports do not have it)
  autoClockedOut: string[];    // Z only: employees clocked out by the Z
  autoCancelledOrders: number; // Z only: empty open orders cancelled by the Z
}
export interface EodOpenOrder {
  id: number; orderNumber: string; tableLabel: string | null;
  employeeName: string; total: number;
}
export interface EodStatus {
  periodStart: string;
  lastZ: { id: number; reportNumber: number; closedAt: string } | null;
  openOrders: EodOpenOrder[];  // open orders WITH items: these block a Z
  emptyOpenOrders: number;     // empty open orders: a Z cancels them
  clockedIn: string[];         // a Z clocks these employees out
  isZRunnable: boolean;
}
export interface ZReportListItem {
  id: number; reportNumber: number;
  periodStart: string; periodEnd: string;
  net: number; discounts: number; vat: number;
  cashDifference: number | null;
  generatedBy: string; generatedAt: string;
}

/** One row of the orders board (current period, whole branch). */
export interface OrderBoardItem {
  id: number; orderNumber: string; tableLabel: string | null;
  employeeId: number; employeeName: string;
  status: OrderStatus; orderType: OrderType;
  guestCount: number; itemCount: number; total: number;
  openedAt: string; closedAt: string | null;
  /** payment methods used, invoice / receipt numbers and customer name (empty while the order is open) */
  methods?: string[]; docs?: { type: string; number: number }[]; customer?: string | null;
}

/** Floor plan with tables and the open order on each (GET /api/tables). */
export interface TableOrderInfo {
  id: number; status: OrderStatus; total: number; guestCount: number; openedAt: string;
  employeeId: number; employeeName: string; orderCount: number; pricelistId?: number | null;
}
export interface FloorTable {
  id: number; label: string; shape: 'rect' | 'circle';
  x: number; y: number; width: number; height: number; capacity: number;
  kind?: 'regular' | 'snooker' | 'decor'; deco?: string | null; color?: string | null; hourlyRate?: number; lightWhere?: string | null; lightOn?: boolean; pricelistId?: number | null; stepMin?: number; minMin?: number; rotation?: number;
  order: TableOrderInfo | null;
  session?: { id: number; orderId: number; seconds: number; minutes: number; amount: number; rate: number; rateNow: number; paused: boolean; pinned?: boolean } | null;
}
export interface FloorPlanWithOrders { id: number; name: string; bgColor?: string | null; pattern?: string; tables: FloorTable[]; }

export interface SnookerPriceRow { days: string; from: string; to: string; rate: number }
export interface SnookerPricelist { id: number; name: string; minPrice: number; graceMin: number; tableIds: number[]; rows: SnookerPriceRow[] }
