import api, { platform, getBranch } from './client';
import type {
  LoginRequest, LoginResponse, DashboardKPIs, MenuGroup, MenuItem, Order,
  PaymentMethod, SnookerPriceRow, SnookerPricelist, OrderBoardItem, FloorPlanWithOrders, EodReport, EodStatus, ZReportListItem, TipSettings,
} from '@imenu25/shared';

// ── Auth ──────────────────────────────────────────────────────
export const authApi = {
  login: (data: LoginRequest) => api.post<LoginResponse>('/auth/login', { ...data, branchId: getBranch(), platform: platform() }).then(r => r.data),
  logout: () => api.post('/auth/logout'),
  me: () => api.get('/auth/me').then(r => r.data),
};

// ── Dashboard ─────────────────────────────────────────────────
export const dashboardApi = {
  kpis: () => api.get<DashboardKPIs>('/dashboard/kpis').then(r => r.data),
  floor: () => api.get('/dashboard/floor').then(r => r.data),
  clockIn: () => api.post('/dashboard/clock', { eventType: 'clock_in' }).then(r => r.data),
  clockOut: () => api.post('/dashboard/clock', { eventType: 'clock_out' }).then(r => r.data),
};

// ── Menu ──────────────────────────────────────────────────────
export const menuApi = {
  groups: (all = false) => api.get<MenuGroup[]>('/menu/groups', { params: all ? { all: 1 } : {} }).then(r => r.data),
  items: (groupId?: number, all = false) =>
    api.get<MenuItem[]>('/menu/items', { params: { ...(groupId ? { groupId } : {}), ...(all ? { all: 1 } : {}) } }).then(r => r.data),
  byBarcode: (code: string) => api.get<MenuItem[]>('/menu/items', { params: { barcode: code } }).then(r => r.data[0] ?? null),
  choices: (itemId: number) => api.get(`/menu/items/${itemId}/choices`).then(r => r.data),
  choiceGroups: () => api.get<any[]>('/menu/choice-groups').then(r => r.data),
  createChoiceGroup: (data: any) => api.post<{ id: number }>('/menu/choice-groups', data).then(r => r.data),
  updateChoiceGroup: (id: number, data: any) => api.put(`/menu/choice-groups/${id}`, data).then(r => r.data),
  setItemChoiceGroups: (itemId: number, groupIds: number[]) => api.put(`/menu/items/${itemId}/choice-groups`, { groupIds }).then(r => r.data),
  createItem: (data: any) => api.post<{ id: number }>('/menu/items', data).then(r => r.data),
  updateItem: (id: number, data: any) => api.put(`/menu/items/${id}`, data).then(r => r.data),
  setPrice: (id: number, price: number) => api.put(`/menu/items/${id}/price`, { price }).then(r => r.data),
  createGroup: (data: any) => api.post<{ id: number }>('/menu/groups', data).then(r => r.data),
  applyGroupVat: (id: number) => api.post<{ items: number; share: number }>(`/menu/groups/${id}/apply-vat`).then(r => r.data),
  applyGroupPrinters: (id: number) => api.post<{ items: number; printers: number }>(`/menu/groups/${id}/apply-printers`).then(r => r.data),
  updateGroup: (id: number, data: any) => api.put(`/menu/groups/${id}`, data).then(r => r.data),
  uploadImage: (kind: 'groups' | 'items', id: number, dataUrl: string, pop = false) => api.post<{ imageUrl: string }>(`/menu/${kind}/${id}/image`, { dataUrl, pop }).then(r => r.data),
  webSources: () => api.get<any[]>('/menu/web-sources').then(r => r.data),
  webSearch: (q: string, source: string) => api.get<any[]>('/menu/web-images', { params: { q, source }, timeout: 20_000 }).then(r => r.data),
  webFetch: (url: string) => api.post<{ dataUrl: string }>('/menu/web-image', { url }, { timeout: 30_000 }).then(r => r.data),
  setItemPop: (id: number, pop: boolean) => api.put(`/menu/items/${id}/pop`, { pop }).then(r => r.data),
  deleteImage: (kind: 'groups' | 'items', id: number) => api.delete(`/menu/${kind}/${id}/image`).then(r => r.data),
};

// ── Orders ────────────────────────────────────────────────────
export interface OrderSearchRow {
  id: number; orderNumber: string; tableLabel: string | null; status: string; orderType: string; employeeName: string; guestCount: number;
  subtotal: number; discountTotal: number; lineDiscountTotal: number; vatTotal: number; total: number; tipTotal: number; notes: string | null;
  openedAt: string; closedAt: string | null; zNumber: number | null; itemCount: number; methods: string[]; docs: { type: string; number: number }[]; customer: string | null;
}
export interface OrderSearchResult { total: number; sum: number; page: number; limit: number; rows: OrderSearchRow[] }
export interface OrderSearchOptions { employees: { id: number; name: string }[]; tables: { id: number; label: string }[]; zReports: { id: number; number: number; periodStart: string; periodEnd: string }[] }
export const ordersApi = {
  list: (params?: { status?: string; tableId?: number }) =>
    api.get<Order[]>('/orders', { params }).then(r => r.data),
  board: (params?: Record<string, string>) => api.get<OrderBoardItem[]>('/orders/board', { params }).then(r => r.data),
  search: (params: Record<string, string | number>) => api.get<OrderSearchResult>('/orders/search', { params }).then(r => r.data),
  searchOptions: () => api.get<OrderSearchOptions>('/orders/search/options').then(r => r.data),
  get: (id: number) => api.get<Order>(`/orders/${id}`).then(r => r.data),
  setInfo: (id: number, b: { waiterId?: number; guestCount?: number }) => api.patch(`/orders/${id}/info`, b).then(r => r.data),
  discardEmpty: (id: number) => api.post<{ discarded: boolean }>(`/orders/${id}/discard-empty`).then(r => r.data),
  create: (data: { tableId?: number; orderType?: string; guestCount?: number; waiterId?: number; pricelistId?: number | null }) =>
    api.post('/orders', data).then(r => r.data),
  addItem: (orderId: number, item: {
    menuItemId: number; quantity: number; unitPrice: number; choices?: any[]; notes?: string; tareId?: number; tareLabel?: string; priceOverride?: number;
  }) => api.post(`/orders/${orderId}/items`, item).then(r => r.data),
  addGeneralItem: (orderId: number, d: { amount: number; note?: string; vat: boolean; name?: string }) => api.post(`/orders/${orderId}/items/general`, d).then(r => r.data),
  updateItemQty: (orderId: number, itemId: number, quantity: number) =>
    api.put(`/orders/${orderId}/items/${itemId}`, { quantity }).then(r => r.data),
  setItemNotes: (orderId: number, itemId: number, notes: string) =>
    api.put(`/orders/${orderId}/items/${itemId}/notes`, { notes }).then(r => r.data),
  setItemChoices: (orderId: number, itemId: number, choices: (number | { choiceId: number; slices?: number[] })[]) =>
    api.put(`/orders/${orderId}/items/${itemId}/choices`, { choices }).then(r => r.data),
  voidItem: (orderId: number, itemId: number, reason?: string, lang?: string) =>
    api.delete(`/orders/${orderId}/items/${itemId}`, { data: { reason, lang } }).then(r => r.data),
  cancel: (orderId: number) => api.post(`/orders/${orderId}/cancel`).then(r => r.data),
  sendToKitchen: (orderId: number, terminalId?: number | null, lang?: string, reprint = false, hold: string[] = []) => api.post(`/orders/${orderId}/send`, { ...(terminalId ? { terminalId } : {}), ...(lang ? { lang } : {}), ...(reprint ? { reprint: true } : {}), ...(hold.length ? { hold } : {}) }).then(r => r.data),
  bill: (orderId: number, terminalId?: number | null, lang?: string) => api.post<{ success: boolean; printer: string | null }>(`/orders/${orderId}/bill`, { ...(terminalId ? { terminalId } : {}), ...(lang ? { lang } : {}) }).then(r => r.data),
  fire: (orderId: number, course: string, terminalId?: number | null, lang?: string) => api.post(`/orders/${orderId}/fire`, { course, ...(terminalId ? { terminalId } : {}), ...(lang ? { lang } : {}) }).then(r => r.data),
  setItemCourse: (orderId: number, itemId: number, course: string | null) => api.put(`/orders/${orderId}/items/${itemId}/course`, { course }).then(r => r.data),
  setDiscount: (orderId: number, body: { presetId?: number; type?: 'percent' | 'fixed'; value?: number }) =>
    api.post(`/orders/${orderId}/discount`, body).then(r => r.data),
  setItemDiscount: (orderId: number, itemId: number, body: { presetId?: number; type?: 'percent' | 'fixed'; value?: number }) =>
    api.post(`/orders/${orderId}/items/${itemId}/discount`, body).then(r => r.data),
  removeItemDiscount: (orderId: number, itemId: number) => api.delete(`/orders/${orderId}/items/${itemId}/discount`).then(r => r.data),
  removeDiscount: (orderId: number) => api.delete(`/orders/${orderId}/discount`).then(r => r.data),
  pay: (orderId: number, payments: { method: string; amount: number; tip?: number; reference?: string; customerId?: number }[], lang?: string, terminalId?: number | null, extra?: { overrideCredit?: boolean; managerPin?: string }) =>
    api.post<{ success: boolean; documents: AutoDoc[] }>(`/orders/${orderId}/pay`, { payments, lang, terminalId, ...extra }).then(r => r.data),
};

// ── Customers on account (הקפה) ─────────────────────────────────
export interface Customer {
  id: number; name: string; phone: string | null; taxId: string | null; address: string | null; email: string | null; notes: string | null;
  groupId: number | null; groupName: string | null; creditLimit: number; docMode: 'delivery_note' | 'invoice'; lang: string; isActive: boolean; balance: number; openCount: number; lastActivity: string | null;
}
export interface CustomerGroup { id: number; name: string; name2: string | null; isActive: boolean; customers: number }
export interface LedgerLine {
  id: number; kind: 'charge' | 'payment' | 'adjust'; docType: string | null; documentId: number | null; docNo: number | null; orderNo: string | null; invoiceId: number | null; invoiceNo: number | null;
  amount: number; paidAmount: number; open: number; method: string | null; note: string | null; createdAt: string; byName: string | null; balanceAfter: number;
}
export interface PendingNote { documentId: number; docType: string; docNo: number; total: number; createdAt: string; orderNo: string | null }
export interface StatementSel { ids?: number[]; from?: string; to?: string; groupByDay?: boolean }
export const customersApi = {
  groups: () => api.get<CustomerGroup[]>('/customers/groups').then(r => r.data),
  saveGroup: (g: { id?: number; name: string; name2?: string; isActive?: boolean }) =>
    (g.id ? api.put(`/customers/groups/${g.id}`, g) : api.post('/customers/groups', g)).then(r => r.data),
  deleteGroup: (id: number) => api.delete(`/customers/groups/${id}`).then(r => r.data),
  list: (q = '', active = false) => api.get<Customer[]>('/customers', { params: { q: q || undefined, active: active ? 1 : undefined } }).then(r => r.data),
  get: (id: number) => api.get<{ customer: Customer; ledger: LedgerLine[]; open: LedgerLine[]; pending: PendingNote[] }>(`/customers/${id}`).then(r => r.data),
  create: (c: Partial<Customer>) => api.post<Customer>('/customers', c).then(r => r.data),
  update: (id: number, c: Partial<Customer>) => api.put<Customer>(`/customers/${id}`, c).then(r => r.data),
  settle: (id: number, d: { chargeIds: number[]; amount: number; method: string; lang?: string; terminalId?: number | null; allocationNumber?: string }) =>
    api.post<{ documents: AutoDoc[]; applied: number; credit: number; balance: number }>(`/customers/${id}/settle`, d).then(r => r.data),
  printStatement: (id: number, sel: StatementSel, terminalId?: number | null, lang?: string) =>
    api.post(`/customers/${id}/statement/print`, { ...sel, terminalId, lang }).then(r => r.data),
  sendStatement: (id: number, channel: 'sms' | 'whatsapp' | 'email', to: string, sel: StatementSel, lang?: string) =>
    api.post<{ success: boolean; response: string }>(`/customers/${id}/statement/send`, { ...sel, channel, to, lang }).then(r => r.data),
  adjust: (id: number, amount: number, note: string) => api.post(`/customers/${id}/adjust`, { amount, note }).then(r => r.data),
};

// ── Settings ──────────────────────────────────────────────────
export const vatApi = {
  list: () => api.get<{ current: number; rates: { id: number; effectiveFrom: string; percent: number }[] }>('/vat').then(r => r.data),
  add: (effectiveFrom: string, percent: number) => api.post('/vat', { effectiveFrom, percent }).then(r => r.data),
  remove: (id: number) => api.delete(`/vat/${id}`).then(r => r.data),
};

/** Packages (tares) of items sold by weight: the package weight and its price. `mode` says how the minus line of the order is worked out. */
export type Tare = { id: number; name: string; tareKg: number; price: number; isActive: boolean };
export type TareMode = 'price' | 'weight';
export const quickNotesApi = {
  get: () => api.get<{ phrases: string[] | null }>('/settings/quick-notes').then(r => r.data.phrases),
  save: (phrases: string[] | null) => api.put('/settings/quick-notes', { phrases }).then(r => r.data),
};

export interface CourseInfo { key: string; sort: number; names: { he: string; en: string; ar: string; ru: string } }
export type Modules = Record<string, boolean>;
export const modulesApi = {
  get: () => api.get<Modules>('/modules').then((r) => r.data),
  save: (m: Modules) => api.put<Modules>('/modules', m).then((r) => r.data),
};
export interface InvSupplier { id: number; name: string; phone: string | null; email: string | null; contact: string | null; payTerms: string | null; deliveryDays: string | null; notes: string | null; isActive: boolean }
export interface InvItem { id: number; name: string; unit: string; category: string | null; supplierId: number | null; supplierName: string | null; minQty: number; lastCost: number; vatExempt: boolean; isActive: boolean; qty: number; low: boolean; value: number }
export interface InvMove { id: number; itemId: number; itemName: string; unit: string; kind: string; qty: number; unitCost: number; expiry: string | null; note: string | null; createdAt: string; employee: string | null }
export interface InvPo { id: number; supplierId: number; supplierName: string; status: 'draft' | 'sent' | 'partial' | 'received' | 'cancelled'; expected: string | null; note: string | null; createdAt: string; sentAt: string | null; lineCount: number; total: number }
export interface InvPoLine { id?: number; itemId: number; name: string; unit: string; qty: number; unitCost: number; received?: number }
export interface InvAlerts { low: { itemId: number; name: string; unit: string; qty: number; minQty: number }[]; expiring: { itemId: number; name: string; unit: string; qty: number; expiry: string; days: number }[]; expired: { itemId: number; name: string; unit: string; qty: number; expiry: string; days: number }[]; credits: { count: number; amount: number }; latePos: number }
export interface InvCredit { id: number; reason: 'shortage' | 'price'; qty: number; amount: number; status: 'open' | 'done'; createdAt: string; supplierName: string; itemName: string; unit: string }
export interface RecipeDish { id: number; name: string; groupId: number; group: string; price: number; hasRecipe: boolean; cost: number | null; foodCostPct: number | null; missingPrices: boolean }
export interface RecipeLineV { itemId: number; name: string; unit: string; qty: number; wastePct: number; unitCost: number; cost: number; missingPrice: boolean }
export interface RecipeV { yieldQty: number; lines: RecipeLineV[]; total: number; perPortion: number; net: number; foodCostPct: number | null; profit: number; suggestedPrice: number | null; target: number }
export interface RecipePrep { itemId: number; name: string; unit: string; yieldQty: number; batchCost: number; unitCost: number; lineCount: number; missingPrices: boolean }
type RecipeBody = { yieldQty: number; lines: { itemId: number; qty: number; wastePct: number }[] };
export interface SalesReport { days: number; sample: boolean; totals: { revenue: number; cost: number; profit: number; foodCostPct: number | null; coveragePct: number | null; noRecipeRevenue: number }; dishes: { id: number; name: string; qty: number; revenue: number; cost: number | null; profit: number | null; foodCostPct: number | null; noRecipe: boolean }[]; daily: { day: string; revenue: number; cost: number; profit: number }[] }
export const salesApi = {
  report: (days: number) => api.get<SalesReport>('/inventory/sales/report', { params: { days } }).then((r) => r.data),
  demo: () => api.post('/inventory/sales/demo').then((r) => r.data),
  clearDemo: () => api.delete('/inventory/sales/demo').then((r) => r.data),
};
export const recipesApi = {
  dishes: () => api.get<{ target: number; dishes: RecipeDish[]; summary: { total: number; withRecipe: number; over: number; avgPct: number | null } }>('/inventory/recipes/dishes').then((r) => r.data),
  dish: (id: number) => api.get<RecipeV & { id: number; name: string; price: number; sameItemId: number | null }>(`/inventory/recipes/dish/${id}`).then((r) => r.data),
  saveDish: (id: number, b: RecipeBody) => api.put<RecipeV>(`/inventory/recipes/dish/${id}`, b).then((r) => r.data),
  copy: (id: number, from: number) => api.post<RecipeV>(`/inventory/recipes/dish/${id}/copy-from/${from}`).then((r) => r.data),
  preps: () => api.get<RecipePrep[]>('/inventory/recipes/preps').then((r) => r.data),
  prep: (itemId: number) => api.get<RecipeV & { id: number; name: string; unit: string; perUnit: number }>(`/inventory/recipes/prep/${itemId}`).then((r) => r.data),
  savePrep: (itemId: number, b: RecipeBody) => api.put<RecipeV & { perUnit: number }>(`/inventory/recipes/prep/${itemId}`, b).then((r) => r.data),
  setTarget: (target: number) => api.put<{ target: number }>('/inventory/recipes/settings', { target }).then((r) => r.data),
  demo: () => api.post('/inventory/recipes/demo').then((r) => r.data),
};
export const inventoryApi = {
  pos: () => api.get<InvPo[]>('/inventory/pos').then((r) => r.data),
  po: (id: number) => api.get<InvPo & { items: InvPoLine[] }>(`/inventory/pos/${id}`).then((r) => r.data),
  suggest: (supplierId: number) => api.get<{ itemId: number; name: string; unit: string; unitCost: number; qty: number }[]>('/inventory/pos/suggest', { params: { supplierId } }).then((r) => r.data),
  savePo: (id: number | null, b: { supplierId: number; expected?: string | null; note?: string; lines: { itemId: number; qty: number; unitCost?: number }[] }) => (id ? api.put(`/inventory/pos/${id}`, b) : api.post<{ id: number }>('/inventory/pos', b)).then((r) => r.data),
  sendPo: (id: number, lang: string) => api.post<{ text: string; whatsapp: string | null; mailto: string | null }>(`/inventory/pos/${id}/send`, { lang }).then((r) => r.data),
  cancelPo: (id: number) => api.post(`/inventory/pos/${id}/cancel`).then((r) => r.data),
  receive: (b: { poId?: number; supplierId: number; docNo?: string; lines: { itemId: number; noteQty: number; receivedQty: number; noteCost: number; expiry?: string }[] }) => api.post<{ id: number; total: number; flags: { name: string; kind: string; qty?: number; from?: number; to?: number }[] }>('/inventory/receipts', b).then((r) => r.data),
  credits: () => api.get<InvCredit[]>('/inventory/credits').then((r) => r.data),
  creditDone: (id: number) => api.post(`/inventory/credits/${id}/done`).then((r) => r.data),
  count: (counts: { itemId: number; qty: number }[]) => api.post<{ changes: { itemId: number; name: string; diff: number; value: number }[]; diffValue: number }>('/inventory/count', { counts }).then((r) => r.data),
  alerts: () => api.get<InvAlerts>('/inventory/alerts').then((r) => r.data),
  demo: () => api.post('/inventory/demo').then((r) => r.data),
  suppliers: () => api.get<InvSupplier[]>('/inventory/suppliers').then((r) => r.data),
  saveSupplier: (id: number | null, b: Partial<InvSupplier>) => (id ? api.put(`/inventory/suppliers/${id}`, b) : api.post('/inventory/suppliers', b)).then((r) => r.data),
  removeSupplier: (id: number) => api.delete(`/inventory/suppliers/${id}`).then((r) => r.data),
  items: () => api.get<InvItem[]>('/inventory/items').then((r) => r.data),
  saveItem: (id: number | null, b: Partial<InvItem>) => (id ? api.put(`/inventory/items/${id}`, b) : api.post('/inventory/items', b)).then((r) => r.data),
  removeItem: (id: number) => api.delete(`/inventory/items/${id}`).then((r) => r.data),
  move: (b: { itemId: number; kind: 'receive' | 'waste' | 'count' | 'adjust'; qty: number; unitCost?: number; expiry?: string; note?: string }) => api.post('/inventory/moves', b).then((r) => r.data),
  moves: (itemId?: number) => api.get<InvMove[]>('/inventory/moves', { params: itemId ? { itemId } : undefined }).then((r) => r.data),
};
export const zOpenApi = {
  get: () => api.get<{ enabled: boolean }>('/settings/z-open-orders').then(r => r.data),
  save: (enabled: boolean) => api.put('/settings/z-open-orders', { enabled }).then(r => r.data),
};
export const coursesApi = {
  get: () => api.get<{ enabled: boolean; courses: CourseInfo[] }>('/settings/courses').then(r => r.data),
  save: (enabled: boolean) => api.put('/settings/courses', { enabled }).then(r => r.data),
};
export const taresApi = {
  list: (all = false) => api.get<{ enabled: boolean; mode: TareMode; tares: Tare[] }>('/tares', { params: all ? { all: 1 } : {} }).then(r => r.data),
  create: (d: { name: string; tareKg: number; price: number; isActive?: boolean }) => api.post('/tares', d).then(r => r.data),
  update: (id: number, d: { name: string; tareKg: number; price: number; isActive?: boolean }) => api.put(`/tares/${id}`, d).then(r => r.data),
  remove: (id: number) => api.delete(`/tares/${id}`).then(r => r.data),
  saveMode: (mode: TareMode) => api.put('/settings/tare-mode', { mode }).then(r => r.data),
  saveEnabled: (enabled: boolean) => api.put('/settings/tare-mode', { enabled }).then(r => r.data),
};

export const settingsApi = {
  tips: () => api.get<TipSettings>('/settings/tips').then(r => r.data),
  rounding: () => api.get<{ step: number }>('/settings/rounding').then(r => r.data),
  saveRounding: (step: number) => api.put('/settings/rounding', { step }).then(r => r.data),
  saveTips: (d: TipSettings) => api.put('/settings/tips', d).then(r => r.data),
  tipValues: () => api.get<{ id: number; type: 'percent' | 'fixed'; value: number }[]>('/settings/tip-values').then(r => r.data),
  saveTipValues: (values: { type: 'percent' | 'fixed'; value: number }[]) => api.put('/settings/tip-values', { values }).then(r => r.data),
};

// ── Printers / KDS stations ───────────────────────────────────
export type Printer = { id: number; name: string; kind: 'kds' | 'network'; address: string | null; paperDots: number; lang: string | null; isDefault: boolean; isActive: boolean; sortOrder: number };
export type PrintFunction = { id: number; name: string; nameSecondary: string | null; isDefault: boolean; isActive: boolean; sortOrder: number; mappings: { terminalId: number | null; printerIds: number[] }[] };
export type Terminal = { id: number; name: string; ip: string | null; isActive: boolean; configured: boolean; map: Record<number, number[]>; scale: import('@/utils/scale').ScaleConfig };
export type TerminalSetup = { defaults: Record<number, number[]>; terminals: Terminal[] };
/** Which till this device is: its orders print on that terminal's printers. Kept on the device. */
export const deviceTerminal = {
  get: (): number | null => { try { const v = Number(localStorage.getItem('imenu.terminal')); return v > 0 ? v : null; } catch { return null; } },
  set: (id: number | null) => { try { id ? localStorage.setItem('imenu.terminal', String(id)) : localStorage.removeItem('imenu.terminal'); } catch { /* private mode */ } },
};
export type PreviewMode = 'off' | 'also' | 'only';
export const printPreviewApi = {
  status: () => api.get<{ mode: PreviewMode; lastId: number }>('/print-preview').then(r => r.data),
  setMode: (mode: PreviewMode) => api.put('/print-preview', { mode }).then(r => r.data),
  list: () => api.get<{ id: number; at: string; address: string; width: number; height: number }[]>('/print-preview/list').then(r => r.data),
  get: (id: number) => api.get<{ id: number; at: string; address: string; width: number; height: number; png: string }>(`/print-preview/${id}`).then(r => r.data),
};
export const devicePrintApi = {
  test: (terminalId: number, lang?: string) => api.post<{ success: boolean; message?: string }>('/device-print/test', { terminalId, lang }).then(r => r.data).catch((e) => ({ success: false, message: e?.response?.data?.code === 'BAD_TERMINAL' ? `BAD_TERMINAL: terminal #${terminalId} does not exist in this business` : e?.response?.status === 401 ? 'NOT_SIGNED_IN' : (e?.response?.data?.message || e?.message) })),
  online: () => api.get<{ online: number[] }>('/device-print/online').then(r => r.data.online),
};
export const printersApi = {
  relay: () => api.get<{ configured: boolean; online: boolean; lastSeenSec: number | null; copies?: number }>('/printers/relay').then(r => r.data),
  alerts: () => api.get<{ enabled: boolean; phones: string[]; relayEverSeen: boolean; alerts: { id: number; kind: string; title: string; detail: string; openedAt: string; resolvedAt: string | null; branchName: string | null }[] }>('/ops-alerts').then(r => r.data),
  saveAlerts: (enabled: boolean, phones: string[]) => api.put('/ops-alerts', { enabled, phones }).then(r => r.data),
  testAlert: () => api.post<{ success: boolean; response: string }>('/ops-alerts/test').then(r => r.data),
  functions: (all = false) => api.get<PrintFunction[]>('/printers/functions', { params: all ? { all: 1 } : {} }).then(r => r.data),
  saveFunction: (id: number | null, d: Partial<PrintFunction>) => (id ? api.put(`/printers/functions/${id}`, d) : api.post('/printers/functions', d)).then(r => r.data),
  removeFunction: (id: number) => api.delete(`/printers/functions/${id}`).then(r => r.data),
  terminals: (all = false) => api.get<TerminalSetup>('/printers/terminals', { params: all ? { all: 1 } : {} }).then(r => r.data),
  saveTerminal: (id: number | null, d: { name: string; ip?: string | null; isActive?: boolean; scale?: import('@/utils/scale').ScaleConfig }) => (id ? api.put(`/printers/terminals/${id}`, d) : api.post('/printers/terminals', d)).then(r => r.data),
  saveTerminalMap: (id: number, map: Record<number, number[]>) => api.put(`/printers/terminals/${id}/map`, { map }).then(r => r.data),
  list: (all = false) => api.get<Printer[]>('/printers', { params: all ? { all: 1 } : {} }).then(r => r.data),
  create: (d: Partial<Printer>) => api.post('/printers', d).then(r => r.data),
  update: (id: number, d: Partial<Printer>) => api.put(`/printers/${id}`, d).then(r => r.data),
  remove: (id: number) => api.delete(`/printers/${id}`).then(r => r.data),
  test: (id: number) => api.post(`/printers/${id}/test`).then(r => r.data),
};

// ── Ready-made discounts ──────────────────────────────────────
export type DiscountPreset = { id: number; namePrimary: string; nameSecondary: string | null; type: 'percent' | 'fixed'; value: number; requiresManager: boolean; isActive: boolean };
export const discountsApi = {
  list: (all = false) => api.get<DiscountPreset[]>('/discounts', { params: all ? { all: 1 } : {} }).then(r => r.data),
  create: (d: Partial<DiscountPreset>) => api.post('/discounts', d).then(r => r.data),
  update: (id: number, d: Partial<DiscountPreset>) => api.put(`/discounts/${id}`, d).then(r => r.data),
  remove: (id: number) => api.delete(`/discounts/${id}`).then(r => r.data),
};

// ── Employees ─────────────────────────────────────────────────
export interface EmployeeRow {
  id: number; code: string; firstName: string; lastName: string; role: string; language: string; phone: string | null; email: string | null;
  isActive: boolean; hireDate: string | null; hourlyRate: number | null; idNumber: string | null; dailyNormHours: number | null; groupId?: number | null; fingerprintId: string | null; inShift: boolean;
}
export interface EmployeeGroup { id: number; name: string; role: string; hourlyRate: number | null; isActive: boolean; members: number }
export const employeesApi = {
  list: () => api.get<EmployeeRow[]>('/employees').then(r => r.data),
  create: (data: any) => api.post('/employees', data).then(r => r.data),
  update: (id: number, data: any) => api.put(`/employees/${id}`, data).then(r => r.data),
  rates: (id: number) => api.get<{ effectiveFrom: string; hourlyRate: number }[]>(`/employees/${id}/rates`).then(r => r.data),
  groups: () => api.get<EmployeeGroup[]>('/employees/groups/list').then(r => r.data),
  createGroup: (data: any) => api.post('/employees/groups', data).then(r => r.data),
  updateGroup: (id: number, data: any) => api.put(`/employees/groups/${id}`, data).then(r => r.data),
  clockHistory: (id: number) => api.get(`/employees/${id}/clock-history`).then(r => r.data),
};

// ── Attendance & payroll ──────────────────────────────────────
export interface ShiftState { employeeId: number; name: string; inShift: boolean; since: string | null; shiftId: number | null }
export interface ShiftRow { id: number; employeeId: number; name: string; clockIn: string; clockOut: string | null; inSource: string; outSource: string | null; autoClosed: boolean; notes: string | null }
export interface PaySettings {
  dailyNorm: number; weeklyNorm: number; ot1Hours: number; pctOt1: number; pctOt2: number; pctRest: number; pctRestOt1: number; pctRestOt2: number;
  maxShiftHours: number; city: string; candleMinutes: number; havdalahMinutes: number; cities?: { key: string; candle: number }[];
}
export type PayCat = 'n100' | 'n125' | 'n150' | 'r150' | 'r175' | 'r200';
export interface PayDay { date: string; shifts: { id: number; clockIn: string; clockOut: string | null; autoClosed: boolean }[]; hours: number; cats: Record<PayCat, number>; pay: number | null }
export interface PayEmployee { employeeId: number; code: string; name: string; hourlyRate: number | null; hours: number; days: number; cats: Record<PayCat, number>; idNumber: string | null; catPay: Record<PayCat, number>; gross: number | null; openShifts: number; autoClosed: number; noRate: boolean; dayRows: PayDay[] }
export interface RestPeriod { id: number; kind: 'shabbat' | 'holiday'; label: string | null; startsAt: string; endsAt: string }
export interface BioDevice { id: number; name: string; driver: string; host: string | null; port: number | null; deviceKey: string; isActive: boolean; lastSeenAt: string | null }
export const attendanceApi = {
  identify: (pin: string) => api.post<ShiftState>('/attendance/identify', { pin, branchId: getBranch() }).then(r => r.data),
  punch: (pin: string, action: 'in' | 'out') => api.post<{ ok: true; action: 'in' | 'out'; time: string; state: ShiftState }>('/attendance/punch', { pin, action, branchId: getBranch() }).then(r => r.data),
  me: () => api.get<ShiftState>('/attendance/me').then(r => r.data),
  mePunch: (action: 'in' | 'out') => api.post('/attendance/me/punch', { action }).then(r => r.data),
  now: () => api.get<{ employeeId: number; name: string; since: string }[]>('/attendance/now').then(r => r.data),
  shifts: (p: { from: string; to: string; employeeId?: number }) => api.get<ShiftRow[]>('/attendance/shifts', { params: p }).then(r => r.data),
  addShift: (d: { employeeId: number; clockIn: string; clockOut: string | null; notes?: string }) => api.post('/attendance/shifts', d).then(r => r.data),
  updateShift: (id: number, d: { clockIn: string; clockOut: string | null; notes?: string }) => api.put(`/attendance/shifts/${id}`, d).then(r => r.data),
  deleteShift: (id: number) => api.delete(`/attendance/shifts/${id}`).then(r => r.data),
  report: (year: number, month: number) => api.get<{ settings: PaySettings; business: { name: string; address: string | null; taxId: string | null }; employees: PayEmployee[] }>('/attendance/report', { params: { year, month } }).then(r => r.data),
  settings: () => api.get<PaySettings>('/attendance/settings').then(r => r.data),
  saveSettings: (d: PaySettings) => api.put('/attendance/settings', d).then(r => r.data),
  restPeriods: (year: number) => api.get<RestPeriod[]>('/attendance/rest-periods', { params: { year } }).then(r => r.data),
  generateRest: (year: number, overwrite: boolean) => api.post<{ added: number; kept: number }>('/attendance/rest-periods/generate', { year, overwrite }).then(r => r.data),
  addRest: (d: Partial<RestPeriod>) => api.post('/attendance/rest-periods', d).then(r => r.data),
  updateRest: (id: number, d: Partial<RestPeriod>) => api.put(`/attendance/rest-periods/${id}`, d).then(r => r.data),
  deleteRest: (id: number) => api.delete(`/attendance/rest-periods/${id}`).then(r => r.data),
  devices: () => api.get<BioDevice[]>('/attendance/devices').then(r => r.data),
  addDevice: (d: { name: string; driver?: string; host?: string; port?: number }) => api.post<{ id: number; deviceKey: string }>('/attendance/devices', d).then(r => r.data),
  updateDevice: (id: number, d: Partial<BioDevice>) => api.put(`/attendance/devices/${id}`, d).then(r => r.data),
  deleteDevice: (id: number) => api.delete(`/attendance/devices/${id}`).then(r => r.data),
};

// ── End of day (X / Z reports) ────────────────────────────────
export const eodApi = {
  status: () => api.get<EodStatus>('/eod/status').then(r => r.data),
  x: () => api.get<EodReport>('/eod/x').then(r => r.data),
  declaration: () =>
    api.get<{ methods: PaymentMethod[]; declarations: { method: PaymentMethod; amount: number }[] }>(
      '/eod/declaration').then(r => r.data),
  saveDeclaration: (declarations: { method: PaymentMethod; amount: number | null }[]) =>
    api.post('/eod/declaration', { declarations }).then(r => r.data),
  runZ: (lang: string, terminalId?: number | null) => api.post<{ id: number; report: EodReport; print?: { status: 'printed' | 'error'; printerName?: string | null; code?: string } }>('/eod/z', { lang, terminalId }).then(r => r.data),
  zList: () => api.get<ZReportListItem[]>('/eod/z').then(r => r.data),
  printX: (lang: string, terminalId?: number | null) => api.post<{ status: string; printerName: string | null }>('/eod/x/print', { lang, terminalId }).then(r => r.data),
  recipients: () => api.get<{ id: number; name: string; email: string | null; phone: string | null }[]>('/eod/recipients').then(r => r.data),
  sendX: (channel: string, to: string, lang: string) => api.post<{ success: boolean; response: string }>('/eod/x/send', { channel, to, lang }).then(r => r.data),
  sendZ: (id: number, channel: string, to: string, lang: string) => api.post<{ success: boolean; response: string }>(`/eod/z/${id}/send`, { channel, to, lang }).then(r => r.data),
  printZ: (id: number, lang: string, terminalId?: number | null) => api.post<{ status: string; printerName: string | null }>(`/eod/z/${id}/print`, { lang, terminalId }).then(r => r.data),
  zGet: (id: number) => api.get<{ id: number; report: EodReport }>(`/eod/z/${id}`).then(r => r.data),
};

export const tablesApi = {
  list: () => api.get<FloorPlanWithOrders[]>('/tables').then(r => r.data),
  createPlan: (name: string) => api.post('/tables/plans', { name }).then(r => r.data),
  renamePlan: (id: number, name: string) => api.put(`/tables/plans/${id}`, { name }).then(r => r.data),
  stylePlan: (id: number, b: { bgColor?: string | null; pattern?: string }) => api.put(`/tables/plans/${id}`, b).then(r => r.data),
  waiters: () => api.get<{ id: number; firstName: string; lastName: string; role: string }[]>('/tables/waiters').then(r => r.data),
  deletePlan: (id: number) => api.delete(`/tables/plans/${id}`).then(r => r.data),
  create: (b: any) => api.post('/tables', b).then(r => r.data),
  update: (id: number, b: any) => api.put(`/tables/${id}`, b).then(r => r.data),
  remove: (id: number) => api.delete(`/tables/${id}`).then(r => r.data),
};

export interface LightSettings { enabled: boolean; host: string; port: number; who: string; autoLight: boolean; hasPassword: boolean; password?: string }
export const snookerApi = {
  light: () => api.get<LightSettings>('/snooker/light').then(r => r.data),
  saveLight: (b: any) => api.put('/snooker/light', b).then(r => r.data),
  testLight: (where: string, on: boolean) => api.post<{ ok: boolean; error: string | null }>('/snooker/light/test', { where, on }).then(r => r.data),
  start: (tableId: number, orderId: number) => api.post<{ id: number; light: { ok: boolean; error?: string; skipped?: boolean } }>('/snooker/start', { tableId, orderId }).then(r => r.data),
  stop: (tableId: number) => api.post<{ minutes: number; amount: number; orderId: number; light: { ok: boolean; error?: string; skipped?: boolean } }>('/snooker/stop', { tableId }).then(r => r.data),
  setPricelist: (tableId: number, pricelistId: number | null) => api.post('/snooker/pricelist', { tableId, pricelistId }).then(r => r.data),
  pause: (tableId: number) => api.post<{ light: { ok: boolean; error?: string; skipped?: boolean } }>('/snooker/pause', { tableId }).then(r => r.data),
  resume: (tableId: number) => api.post<{ light: { ok: boolean; error?: string; skipped?: boolean } }>('/snooker/resume', { tableId }).then(r => r.data),
  pricelists: () => api.get<SnookerPricelist[]>('/snooker/pricelists').then(r => r.data),
  createPricelist: (name: string, copyFrom?: number) => api.post<SnookerPricelist>('/snooker/pricelists', { name, copyFrom }).then(r => r.data),
  savePricelist: (id: number, b: { name: string; minPrice: number; graceMin: number; tableIds: number[]; rows: SnookerPriceRow[] }) => api.put<SnookerPricelist>(`/snooker/pricelists/${id}`, b).then(r => r.data),
  deletePricelist: (id: number) => api.delete(`/snooker/pricelists/${id}`).then(r => r.data),
  running: () => api.get<any[]>('/snooker/running').then(r => r.data),
  setLight: (tableId: number, on: boolean) => api.post<{ ok: boolean; error?: string; skipped?: boolean }>(`/snooker/light/${tableId}`, { on }).then(r => r.data),
};

// ── Migration from the old (Delphi) database ──────────────────
export const migrationApi = {
  get: () => api.get('/migration').then(r => r.data),
  save: (c: any) => api.put('/migration', c).then(r => r.data),
  test: (c: any) => api.post('/migration/test', c).then(r => r.data),
  imagesCheck: (dir: string) => api.post('/migration/images-check', { dir }).then(r => r.data),
  reset: () => api.post('/migration/reset', { confirm: 'DELETE' }).then(r => r.data),
  discover: () => api.post('/migration/discover', {}, { timeout: 60_000 }).then(r => r.data),
  sync: (dryRun: boolean) =>
    api.post('/migration/sync', { dryRun }, { timeout: 120_000, validateStatus: () => true }).then(r => r.data),
};

// ── Administrator panel ───────────────────────────────────────
export const adminApi = {
  summary: () => api.get('/admin/summary').then(r => r.data as { pendingDevices: number }),
  users: () => api.get('/admin/users').then(r => r.data),
  createUser: (b: any) => api.post('/admin/users', b).then(r => r.data),
  updateUser: (id: number, b: any) => api.patch(`/admin/users/${id}`, b).then(r => r.data),
  devices: () => api.get('/admin/devices').then(r => r.data),
  updateDevice: (id: number, b: any) => api.patch(`/admin/devices/${id}`, b).then(r => r.data),
  deleteDevice: (id: number) => api.delete(`/admin/devices/${id}`).then(r => r.data),
  settings: () => api.get('/admin/settings').then(r => r.data as { requireDeviceApproval: boolean }),
  saveSettings: (b: { requireDeviceApproval: boolean }) => api.put('/admin/settings', b).then(r => r.data),
};

export const kitchenApi = {
  printers: () => api.get<any[]>('/kitchen/printers').then(r => r.data),
  tickets: () => api.get<any[]>('/kitchen/tickets').then(r => r.data),
  done: (id: number) => api.post(`/kitchen/tickets/${id}/done`).then(r => r.data),
  clear: (printerId?: number | null, groupId?: number | null) => api.post<{ cleared: number }>('/kitchen/tickets/clear', { printerId: printerId || undefined, groupId: groupId || undefined }).then(r => r.data),
  undo: (id: number) => api.post(`/kitchen/tickets/${id}/undo`).then(r => r.data),
  reprint: (id: number) => api.post<{ status: string | null; error: string | null }>(`/kitchen/tickets/${id}/reprint`).then(r => r.data),
};

// ── Documents (receipt, invoice-receipt, tax invoice, delivery note) ──
export interface AutoDoc { id: number; type: DocType; number: number; printed: boolean; printerName: string | null; error?: string }
export type DocType = 'receipt' | 'invoice_receipt' | 'invoice' | 'delivery_note';
/** What can have a chosen printer: the documents plus the X / Z reports. */
export type PrintType = DocType | 'x_report' | 'z_report' | 'statement';
export interface DocSettings {
  types: { type: PrintType; kind?: 'document' | 'report'; enabled: boolean; printerId: number | null; autoPrint: boolean; copies: number; startNo: number; lastNo: number }[];
  printers: { id: number; name: string }[];
  terminals: { id: number; name: string; map: Partial<Record<DocType, number>> }[];
  business: { name: string; legalName: string; taxId: string; address: string; phone: string; email: string; footer: string };
}
export interface MessagingSettings { baseUrl: string; authHeader: string; apiKey: string; username: string; password: string; sender: string; waFrom: string; smsOn: boolean; smsPath: string; smsBody: string; waOn: boolean; waPath: string; waBody: string; publicUrl: string; mail?: MailSettings; ftp?: FtpSettings }
export interface FtpSettings { ftpOn: boolean; ftpHost: string; ftpPort: number; ftpSecure: boolean; ftpSelfSigned: boolean; ftpUser: string; ftpPass: string; ftpDir: string; ftpUrl: string; ftpKeepDays: number }
export interface MailSettings { mailOn: boolean; smtpHost: string; smtpPort: number; smtpSecure: boolean; smtpUser: string; smtpPass: string; mailFrom: string }
export const documentsApi = {
  settings: () => api.get<DocSettings>('/documents/settings').then(r => r.data),
  saveSettings: (d: { types?: any[]; business?: any; terminalPrinters?: { terminalId: number; type: PrintType; printerId: number | null }[] }) => api.put('/documents/settings', d).then(r => r.data),
  messaging: () => api.get<MessagingSettings & { defaults: Partial<MessagingSettings> }>('/documents/messaging').then(r => r.data),
  saveMessaging: (d: Partial<MessagingSettings>) => api.put('/documents/messaging', d).then(r => r.data),
  testMessaging: (channel: 'sms' | 'whatsapp', phone: string) => api.post<{ ok: boolean; status: number; response: string }>('/documents/messaging/test', { channel, phone }).then(r => r.data),
  recentMessages: () => api.get<{ id: number; channel: string; phone: string; status: string; response: string; createdAt: string; docType: string; number: number }[]>('/documents/messages/recent').then(r => r.data),
  testFtp: () => api.post<{ ok: boolean; response: string }>('/documents/messaging/test', { channel: 'ftp' }).then(r => r.data),
  testEmail: (to: string) => api.post<{ ok: boolean; response: string }>('/documents/messaging/test', { channel: 'email', to }).then(r => r.data),
  list: (orderId: number) => api.get<{ id: number; type: DocType; number: number; customerName: string | null; customerPhone: string | null; total: number; sent: number }[]>('/documents', { params: { orderId } }).then(r => r.data),
  issue: (d: { orderId: number; type: DocType; lang: string; customer?: { name?: string; taxId?: string; phone?: string } }) => api.post<{ id: number; number: number }>('/documents', d).then(r => r.data),
  print: (id: number, printerId?: number, terminalId?: number | null) => api.post(`/documents/${id}/print`, { printerId, terminalId }).then(r => r.data),
  send: (id: number, channel: 'sms' | 'whatsapp' | 'email', phone: string) => api.post<{ success: boolean; response: string }>(`/documents/${id}/send`, { channel, phone, to: phone }).then(r => r.data),
};

// ── Management reports (date range) ───────────────────────────
export type AnalyticsReportId = 'summary' | 'items' | 'employees' | 'hours' | 'weekdays' | 'days' | 'exceptions' | 'tips' | 'payments' | 'accounting';
export const analyticsApi = {
  get: (report: AnalyticsReportId, from: string, to: string) => api.get<any>(`/analytics/${report}`, { params: { from, to } }).then((r) => r.data),
  file: (report: AnalyticsReportId, from: string, to: string, format: 'pdf' | 'html', lang: string) => api.get<Blob>(`/analytics/${report}/export`, { params: { from, to, format, lang }, responseType: 'blob' }).then((r) => r.data),
  mailSettings: () => api.get<{ on: boolean; time: string; employeeIds: number[]; candidates: { id: number; name: string; email: string }[] }>('/analytics/mail/settings').then((r) => r.data),
  saveMail: (b: { on: boolean; time: string; employeeIds: number[] }) => api.put('/analytics/mail/settings', b).then((r) => r.data),
  sendNow: (b: { from: string; to: string; employeeIds?: number[]; report?: AnalyticsReportId }) => api.post<{ success: boolean; sent: number; errors: string[] }>('/analytics/mail/send-now', b).then((r) => r.data),
};

// ── AI assistant ──────────────────────────────────────────────
export interface AiChart { type: 'bar' | 'line' | 'donut' | 'hbar'; title: string; money: boolean; points: { label: string; value: number }[] }
export const aiApi = {
  status: () => api.get<{ ready: boolean }>('/ai/status').then((r) => r.data),
  settings: () => api.get<{ enabled: boolean; hasKey: boolean; model: string }>('/ai/settings').then((r) => r.data),
  saveSettings: (b: { enabled: boolean; apiKey?: string; clearKey?: boolean }) => api.put('/ai/settings', b).then((r) => r.data),
  ask: (messages: { role: 'user' | 'assistant'; content: string }[], lang: string) => api.post<{ answer: string; charts: AiChart[] }>('/ai/ask', { messages, lang }, { timeout: 120000 }).then((r) => r.data),
  insight: (report: AnalyticsReportId, from: string, to: string, lang: string) => api.post<{ text: string }>('/ai/insight', { report, from, to, lang }, { timeout: 120000 }).then((r) => r.data),
  translate: () => api.post<{ items: { id: number; name: string; en: string | null; ar: string | null; ru: string | null }[] }>('/ai/menu/translate', {}, { timeout: 180000 }).then((r) => r.data.items),
  applyTranslations: (items: { id: number; en: string | null; ar: string | null; ru: string | null }[]) => api.post<{ updated: number }>('/ai/menu/apply', { items }).then((r) => r.data),
};

// ── Card payment terminals ──────────────────────────────────────
export interface CardField { key: string; label: string; type: 'text' | 'number' | 'password' | 'select' | 'bool'; secret?: boolean; options?: string[]; default?: string | number | boolean }
export interface CardProvider { key: string; label: string; transport: 'network' | 'device' | 'agent' | 'none'; status: 'ready' | 'needs_integration'; description: string; fields: CardField[]; canTest: boolean }
export interface CardTerminal { id: number; name: string; provider: string; isActive: boolean; config: Record<string, any>; transport: string; ready: boolean; canKey?: boolean; canToken?: boolean; keyedOnly?: boolean }
export interface CardResult { unknown?: boolean; canCancel?: boolean; id: number; hasSlip?: boolean; status: string; approved: boolean; amount: number; authCode: string | null; last4: string | null; brand: string | null; installments: number; message: string | null; isTest: boolean; code?: string }
export const cardApi = {
  providers: () => api.get<CardProvider[]>('/card-terminals/providers').then((r) => r.data),
  list: () => api.get<CardTerminal[]>('/card-terminals').then((r) => r.data),
  save: (id: number | null, d: { name: string; provider: string; config: Record<string, any>; isActive: boolean }) => (id ? api.put(`/card-terminals/${id}`, d) : api.post('/card-terminals', d)).then((r) => r.data),
  remove: (id: number) => api.delete(`/card-terminals/${id}`).then((r) => r.data),
  agentKey: (id: number) => api.post<{ terminalId: number; key: string }>(`/card-terminals/${id}/agent-key`).then((r) => r.data),
  action: (id: number, action: 'setup' | 'eod' | 'status') => api.post<{ ok: boolean; message: string }>(`/card-terminals/${id}/action`, { action }).then((r) => r.data).catch((e) => ({ ok: false, message: e?.response?.data?.message || e?.message || 'Error' })),
  shvaPending: (id: number) => api.get<{ pending: number }>(`/card-terminals/${id}/shva/pending`).then((r) => r.data),
  shvaDeposit: (id: number) => api.post<{ ok: boolean; sent: number; bad: number; message: string }>(`/card-terminals/${id}/shva/deposit`).then((r) => r.data).catch(() => ({ ok: false, sent: 0, bad: 0, message: 'Error' })),
  shvaPassword: (id: number, newPassword: string) => api.post<{ ok: boolean; message: string }>(`/card-terminals/${id}/shva/change-password`, { newPassword }).then((r) => r.data).catch(() => ({ ok: false, message: 'Error' })),
  shvaLog: (id: number) => api.get(`/card-terminals/${id}/shva/log`, { responseType: 'blob' }).then((r) => { const u = URL.createObjectURL(r.data as Blob); const a = document.createElement('a'); a.href = u; a.download = 'shva-changepassword.log'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); return true; }).catch(() => false),
  shvaChargeLog: (id: number) => api.get(`/card-terminals/${id}/shva/charge-log`, { responseType: 'blob' }).then((r) => { const u = URL.createObjectURL(r.data as Blob); const a = document.createElement('a'); a.href = u; a.download = 'shva-charge.log'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); return true; }).catch(() => false),
  saved: (phone: string) => api.get<{ id: number; last4: string; brand: string | null; terminalId: number }[]>('/card-terminals/saved', { params: { phone } }).then((r) => r.data).catch(() => []),
  removeSaved: (id: number) => api.delete(`/card-terminals/saved/${id}`).then((r) => r.data),
  test: (id: number) => api.post<{ ok: boolean; message: string }>(`/card-terminals/${id}/test`).then((r) => r.data),
  charge: (b: { terminalId: number; orderId: number; amount: number; tip: number; tillId?: number | null; lang?: string; installments?: number; keyed?: { cardNumber: string; expMMYY: string; cvv?: string; holderId?: string; phone?: string }; saveCard?: boolean; savePhone?: string; savedCardId?: number }) => api.post<CardResult>('/card-terminals/charge', b, { timeout: 200000 }).then((r) => r.data),
  slipPrint: (id: number, copies: 'customer' | 'merchant' | 'both', lang: string) => api.post<{ success: boolean }>(`/card-terminals/payments/${id}/slip/print`, { copies, lang, tillId: deviceTerminal.get() }).then((r) => r.data),
  slipSend: (id: number, phone: string, lang: string) => api.post<{ success: boolean; response?: string }>(`/card-terminals/payments/${id}/slip/send`, { phone, channel: 'sms', lang }).then((r) => r.data),
  cancelCharge: (id: number, lang: string) => api.post<CardResult & { success: boolean }>(`/card-terminals/payments/${id}/cancel`, { lang }).then((r) => r.data),
  resolveUnknown: (id: number) => api.post<{ success: boolean }>(`/card-terminals/payments/${id}/resolve`).then((r) => r.data),
  record: (b: { orderId: number; amount: number; tip: number; last4: string; authCode: string; brand: string; installments: number; terminalId?: number | null }) => api.post<CardResult>('/card-terminals/record', b).then((r) => r.data),
};

// ── Gifts and compensations ──
export interface CompCredit { id: number; kind: 'credit' | 'item'; amount: number; menuItemId: number | null; menuName: string | null; reason: string; createdAt: string }
export interface CompReport { days: number; count: number; total: number; byReason: { reason: string; n: number; v: number }[]; byEmployee: { name: string; n: number; v: number }[]; rows: { id: number; at: string; kind: string; value: number; reason: string; note: string | null; phone: string | null; orderId: number | null; mgr: number; employee: string }[] }
export const compApi = {
  settings: () => api.get<{ limit: number; reasons: string[] }>('/comp/settings').then((r) => r.data),
  setLimit: (limit: number) => api.put('/comp/settings', { limit }).then((r) => r.data),
  give: (b: { orderId: number; kind: 'discount' | 'line'; amount?: number; percent?: number; itemId?: number; reason: string; managerPin?: string }) => api.post<{ success: boolean; value: number }>('/comp/give', b).then((r) => r.data),
  credit: (b: { phone: string; kind: 'credit' | 'item'; amount?: number; menuItemId?: number; reason: string; orderId?: number; managerPin?: string }) => api.post<{ success: boolean }>('/comp/credit', b).then((r) => r.data),
  credits: (phone: string) => api.get<CompCredit[]>('/comp/credits', { params: { phone } }).then((r) => r.data).catch(() => [] as CompCredit[]),
  apply: (orderId: number, phone?: string) => api.post<{ applied: { kind: string; value: number; name?: string }[] }>('/comp/apply', { orderId, phone }).then((r) => r.data),
  report: (days: number) => api.get<CompReport>('/comp/report', { params: { days } }).then((r) => r.data),
};

// ── Delivery / take-away ──
export interface DeliveryZone { id: number; name: string; fee: number; minOrder: number; etaMinutes: number; isActive: boolean; sortOrder: number }
export interface Courier { id: number; name: string; phone: string | null; isActive: boolean }
export type DeliveryStatus = 'new' | 'accepted' | 'ready' | 'out' | 'delivered' | 'cancelled';
export interface DeliveryInfo {
  orderId: number; orderNo: string; kind: 'delivery' | 'takeaway'; source: string; externalId: string | null; contactName: string | null; phone: string | null; address: string | null; city: string | null; floorNotes: string | null;
  zoneId: number | null; zoneName: string | null; fee: number; promisedAt: string | null; courierId: number | null; courierName: string | null; courierKind: 'own' | 'platform'; payMode: 'prepaid' | 'card_now' | 'at_door';
  status: DeliveryStatus; createdAt: string; openedAt: string | null; paidAt: string | null; total: number; paid: number; orderStatus: string; unmapped: number; items: { q: number; n: string }[];
}
export interface DeliveryHistory { orderId: number; at: string; total: number; kind: 'delivery' | 'takeaway'; lines: { menuItemId: number; name: string; quantity: number; notes: string | null; choiceIds: number[] }[] }
export interface DeliverySource { code: string; name: string; configured: boolean; enabled: boolean; autoAccept: boolean; keyTail: string | null; wolt?: { keySet: boolean; keyTail: string; secretSet: boolean; venueId: string; publicUrl: string; webhookPath: string; webhookBase: string }; gizra?: { baseUrl: string; tokenSet: boolean; tokenTail: string; secretSet: boolean; webhookPath: string; publicUrl: string; webhookBase: string } }
export interface DeliveryMap { id: number; source: string; extId: string; extName: string | null; menuItemId: number | null; menuName: string | null; seen: number }
export interface DeliveryInput { kind: 'delivery' | 'takeaway'; contactName: string; phone: string; address: string; city: string; floorNotes: string; zoneId: number | null; fee: number | null; promisedAt: string | null; courierId: number | null; payMode: 'prepaid' | 'card_now' | 'at_door' }
export const deliveryApi = {
  history: (phone: string) => api.get<DeliveryHistory[]>('/delivery/history', { params: { phone } }).then(r => r.data),
  zones: () => api.get<DeliveryZone[]>('/delivery/zones').then(r => r.data),
  saveZone: (id: number | 'new', b: Partial<DeliveryZone>) => api.put(`/delivery/zones/${id}`, b).then(r => r.data),
  delZone: (id: number) => api.delete(`/delivery/zones/${id}`).then(r => r.data),
  couriers: () => api.get<Courier[]>('/delivery/couriers').then(r => r.data),
  saveCourier: (id: number | 'new', b: Partial<Courier>) => api.put(`/delivery/couriers/${id}`, b).then(r => r.data),
  lookup: (phone: string) => api.get<{ contact: { name: string } | null; addresses: { name: string | null; address: string; city: string | null; floorNotes: string | null; zoneId: number | null; orders: number }[] }>('/delivery/lookup', { params: { phone } }).then(r => r.data),
  save: (orderId: number, b: DeliveryInput) => api.put<{ success: boolean; fee: number; gifts?: { kind: string; value: number; name?: string }[] }>(`/delivery/orders/${orderId}`, b).then(r => r.data),
  order: (orderId: number) => api.get<DeliveryInfo | null>(`/delivery/orders/${orderId}`).then(r => r.data),
  board: (days = 0) => api.get<DeliveryInfo[]>('/delivery/board', { params: days ? { days } : undefined }).then(r => r.data),
  sources: () => api.get<DeliverySource[]>('/delivery/sources').then(r => r.data),
  saveSource: (code: string, b: { enabled: boolean; autoAccept: boolean }) => api.put(`/delivery/sources/${code}`, b).then(r => r.data),
  saveGizra: (b: { publicUrl?: string; baseUrl?: string; apiToken?: string; signingSecret?: string }) => api.put('/delivery/gizra/config', b).then(r => r.data),
  saveWolt: (b: { apiKey?: string; publicUrl?: string; venueId?: string }) => api.put('/delivery/wolt/config', b).then(r => r.data),
  woltSecret: () => api.post<{ secret: string }>('/delivery/wolt/secret').then(r => r.data.secret),
  gizraStatus: () => api.get<{ httpStatus: number; data: any; msg: string | null }>('/delivery/gizra/pause').then(r => r.data),
  gizraPause: (pauseType: string) => api.post('/delivery/gizra/pause', { pauseType }).then(r => r.data),
  gizraResume: () => api.delete('/delivery/gizra/pause').then(r => r.data),
  newKey: (code: string) => api.post<{ key: string }>(`/delivery/sources/${code}/key`).then(r => r.data.key),
  mapping: () => api.get<DeliveryMap[]>('/delivery/mapping').then(r => r.data),
  setMap: (id: number, menuItemId: number | null) => api.put(`/delivery/mapping/${id}`, { menuItemId }).then(r => r.data),
  simulate: (source: string, kind: 'delivery' | 'takeaway' = 'delivery') => api.post<{ orderId: number }>('/delivery/simulate', { source, kind }).then(r => r.data),
  setStatus: (orderId: number, status: DeliveryStatus, courierId?: number) => api.post(`/delivery/orders/${orderId}/status`, { status, courierId }).then(r => r.data),
};
