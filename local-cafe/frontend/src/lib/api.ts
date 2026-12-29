// Local Cafe Express API Client
import { useQuery, useMutation, type QueryClient } from "@tanstack/react-query";

export interface Category {
  id: number;
  name: string;
  sort_order: number;
  walkinOnly?: boolean;
}

export interface MenuItemSize {
  label: string;
  price: number;
}

export interface MenuItem {
  id: number;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  categoryId: number;
  categoryName?: string;
  available: boolean;
  walkinOnly?: boolean;
  categoryWalkinOnly?: boolean;
  sortOrder: number;
  isVeg: boolean;
  isBestseller: boolean;
  isSpicy: boolean;
  reviewCount?: number;
  averageRating?: number;
  badge?: string;
  trackInventory?: boolean;
  inventoryQuantity?: number;
  inventoryUnit?: string;
  lowStockThreshold?: number;
  stockStatus?: "in_stock" | "low_stock" | "out_of_stock" | "untracked";
  sizes?: MenuItemSize[];
}

export interface SocialLinkItem {
  label: string;
  url: string;
}

export interface RestaurantSettings {
  id: number;
  restaurantName: string;
  address: string | null;
  gstin?: string | null;
  phoneNumber?: string | null;
  whatsappNumber: string | null;
  openingHours: string | null;
  logoUrl: string | null;
  bannerUrl: string | null;
  primaryColor: string;
  tagline: string | null;
  latitude?: number | null;
  longitude?: number | null;
  hasLocationConfigured?: boolean;
  discoverCategoryId?: number | null;
  discoverButtonLabel?: string | null;
  instagramUrl?: string | null;
  facebookUrl?: string | null;
  googleReviewUrl?: string | null;
  socialLinks?: SocialLinkItem[];
}

export interface OrderItem {
  id: number;
  order_id: number;
  menu_item_id?: number | null;
  item_name: string;
  quantity: number;
  price: number;
  variations?: any;
  special_instructions?: string | null;
  is_served?: boolean;
  kot_id?: number | null;
  kot_status?: "PENDING" | "PROCESSING" | "PRINTED" | "FAILED" | "UNCERTAIN" | null;
  kot_number?: string | null;
}

export function getOrderDisplayNumber(order?: { id: number; daily_order_number?: number | null } | null): number {
  if (!order) return 0;
  return Number(order.daily_order_number || order.id);
}

export interface Order {
  id: number;
  daily_order_number?: number | null;
  cafe_id?: number;
  table_id?: number;
  table_number?: string;
  customer_name?: string;
  customer_phone?: string;
  pickup_time?: string | null;
  subtotal: number;
  discount?: number;
  promo_code?: string | null;
  offer_id?: number | null;
  tax: number;
  total: number;
  status: "pending" | "accepted" | "preparing" | "ready" | "served" | "completed" | "cancelled";
  is_active: boolean;
  is_paid: boolean;
  updated?: boolean;
  is_updated?: boolean;
  latest_added_items?: string[] | any;
  whatsapp_sent: boolean;
  notes?: string;
  created_at: string;
  order_items?: OrderItem[];
  orderAccessToken?: string;
  session_id?: number | null;
  session_status?: string | null;
  session_created_at?: string | null;
  session_finished_at?: string | null;
  session_created_by?: string | null;
  session_is_paid?: boolean;
  session_payment_method?: string | null;
  session_upi_amount?: number | string | null;
  session_cash_amount?: number | string | null;
  session_manual_discount?: number | string;
  bill_generated?: boolean;
  kot_job_id?: number | null;
  kot_print_status?: "PENDING" | "PROCESSING" | "PRINTED" | "FAILED" | "UNCERTAIN" | null;
  kot_print_error?: string | null;
  bill_job_id?: number | null;
  bill_print_status?: "PENDING" | "PROCESSING" | "PRINTED" | "FAILED" | "UNCERTAIN" | null;
  bill_print_error?: string | null;
  autoKot?: {
    kotNumber?: string;
    jobId?: number;
    status?: string;
    errorMessage?: string | null;
    printerOnline?: boolean;
  } | null;
  guest_member_id?: number | null;
  guest_name?: string;
  is_mine?: boolean;
}

export interface TableSession {
  id: number;
  tableNumber: string;
  partySize: number;
  status: "active" | "finished" | "closed";
  joinCode?: string | null;
  createdAt: string;
}

export interface TableSessionStatusResponse {
  active: boolean;
  session?: TableSession;
  membersCount?: number;
  isFull?: boolean;
  isMember?: boolean;
  partnerScanPending?: boolean;
  requiresJoinCode?: boolean;
  cartItems?: any[];
  member?: {
    id: number;
    isFirstGuest: boolean;
    guestName?: string;
  } | null;
}

export interface ActiveTableSessionSummary {
  id: number;
  tableNumber: string;
  partySize: number;
  status: string;
  joinCode?: string | null;
  createdBy?: "qr" | "admin" | "pickup";
  createdAt: string;
  membersCount: number;
  ordersCount: number;
  totalAmount: number;
  unservedOrdersCount?: number;
  unprintedItemsCount?: number;
  kotsCount?: number;
  latestInvoiceNumber?: string | null;
  autoCloseAt?: string | null;
  isPaid?: boolean;
}

export interface RewardsUser {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  stars: number;
  total_visits: number;
  reward_available: boolean;
  rewards_claimed: number;
  last_star_date?: string | null;
  last_visit_date?: string | null;
}

export interface ComboItemEntry {
  menuItemId?: number;
  name: string;
  quantity: number;
}

export interface Offer {
  id: number;
  cafeId?: number;
  title: string;
  description: string | null;
  code: string | null;
  couponOnly?: boolean;
  badge: string | null;
  offerType: "discount" | "combo";
  discountType: "percentage" | "flat";
  discountValue: number;
  minOrderAmount: number;
  comboPrice: number | null;
  comboItems: ComboItemEntry[];
  imageUrl: string | null;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  daysOfWeek: number[] | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface ValidateOfferResponse {
  valid: boolean;
  error?: string;
  offer?: {
    id: number;
    title: string;
    code: string | null;
    couponOnly?: boolean;
    badge?: string;
    offerType: "discount" | "combo";
    discountType: "percentage" | "flat";
    discountValue: number;
    minOrderAmount: number;
    comboPrice?: number | null;
  };
  discountAmount?: number;
  finalTotal?: number;
  minOrderAmount?: number;
  currentSubtotal?: number;
}

let inMemoryCustomerToken: string | null = null;
const CUSTOMER_TOKEN_STORAGE_KEY = "local_cafe_customer_token";

export function setCustomerAccessToken(token: string | null) {
  inMemoryCustomerToken = token;
  if (typeof window !== "undefined") {
    try {
      if (token) {
        sessionStorage.setItem(CUSTOMER_TOKEN_STORAGE_KEY, token);
      } else {
        sessionStorage.removeItem(CUSTOMER_TOKEN_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors in restricted webviews
    }
  }
}

export function getCustomerAccessToken(): string | null {
  if (inMemoryCustomerToken) return inMemoryCustomerToken;
  if (typeof window !== "undefined") {
    try {
      const saved = sessionStorage.getItem(CUSTOMER_TOKEN_STORAGE_KEY);
      if (saved) {
        inMemoryCustomerToken = saved;
        return saved;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const url = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const customerToken = getCustomerAccessToken();
  const res = await fetch(url, {
    cache: "no-store",
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(customerToken ? { "x-customer-token": customerToken } : {}),
      ...options.headers,
    },
  });

  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(errorBody.error || `Request failed with status ${res.status}`);
  }

  return res.json();
}

// ==========================================
// AUTH & SETUP
// ==========================================

export async function getAuthStatus(): Promise<{ initialized: boolean; adminCount: number }> {
  return request("/api/auth/status");
}

export async function firstRunSetup(data: { email: string; password: string; restaurantName?: string }): Promise<any> {
  return request("/api/auth/first-run-setup", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function adminLogin(email: string, password: string): Promise<any> {
  return request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export async function adminLogout(): Promise<any> {
  return request("/api/auth/logout", { method: "POST" });
}

export type AdminPermissionKey =
  | "overview"
  | "menu"
  | "orders"
  | "offers"
  | "raw_materials"
  | "analytics"
  | "expenses"
  | "qr"
  | "printers"
  | "backups"
  | "settings"
  | "users";

export interface AdminUserSession {
  id: number;
  email: string;
  name?: string;
  roleId?: number | null;
  roleName?: string;
  isSystemAdmin?: boolean;
  permissions?: AdminPermissionKey[];
}

export function hasUserPermission(
  user: AdminUserSession | null | undefined,
  ...required: AdminPermissionKey[]
): boolean {
  if (!user) return false;
  if (user.isSystemAdmin) return true;
  if (required.length === 0) return true;
  const perms = user.permissions || [];
  return required.some((p) => perms.includes(p));
}

export function isCashierRole(user: AdminUserSession | null | undefined): boolean {
  if (!user || user.isSystemAdmin) return false;
  return /\bcashier\b/i.test(String(user.roleName || ""));
}

export async function getAdminMe(): Promise<{ user: AdminUserSession }> {
  return request("/api/auth/me");
}

// ==========================================
// CATEGORIES & MENU
// ==========================================

export async function getCategories(includeWalkinOnly = false): Promise<Category[]> {
  return request(`/api/categories${includeWalkinOnly ? "?includeWalkinOnly=true" : ""}`);
}

export async function createCategory(name: string, sort_order = 0, walkinOnly = false): Promise<Category> {
  return request("/api/categories", {
    method: "POST",
    body: JSON.stringify({ name, sort_order, walkinOnly }),
  });
}

export async function updateCategory(id: number, data: Partial<Category>): Promise<Category> {
  return request(`/api/categories/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteCategory(id: number): Promise<any> {
  return request(`/api/categories/${id}`, { method: "DELETE" });
}

export async function getMenu(
  categoryId?: number,
  available?: boolean,
  includeWalkinOnly = false,
): Promise<MenuItem[]> {
  const params = new URLSearchParams();
  if (categoryId !== undefined && categoryId !== 0) params.set("categoryId", String(categoryId));
  if (available !== undefined) params.set("available", String(available));
  if (includeWalkinOnly) params.set("includeWalkinOnly", "true");
  const queryStr = params.toString() ? `?${params.toString()}` : "";
  return request(`/api/menu${queryStr}`);
}

export interface MenuItemReview {
  rating: number;
  reviewText: string;
  createdAt: string;
  updatedAt?: string;
}

export async function getMenuItemReviews(
  menuItemId: number,
  reviewerKey: string,
): Promise<{ reviews: MenuItemReview[]; myReview: MenuItemReview | null }> {
  return request(`/api/menu/${menuItemId}/reviews`, {
    headers: { "x-reviewer-key": reviewerKey },
  });
}

export async function submitMenuItemReview(
  menuItemId: number,
  payload: { rating: number; reviewText: string; reviewerKey: string },
): Promise<{ review: MenuItemReview; reviewCount: number; averageRating: number }> {
  return request(`/api/menu/${menuItemId}/reviews`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function getMenuSummary(): Promise<{ totalItems: number; totalCategories: number; availableItems: number }> {
  return request("/api/menu/summary");
}

export async function createMenuItem(data: any): Promise<MenuItem> {
  return request("/api/menu", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function updateMenuItem(id: number, data: any): Promise<MenuItem> {
  return request(`/api/menu/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteMenuItem(id: number): Promise<any> {
  return request(`/api/menu/${id}`, { method: "DELETE" });
}

// ==========================================
// SETTINGS
// ==========================================

export async function getSettings(): Promise<RestaurantSettings> {
  return request("/api/settings");
}

export async function updateSettings(data: Partial<RestaurantSettings>): Promise<RestaurantSettings> {
  return request("/api/settings", {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// ==========================================
// ORDERS
// ==========================================

export async function getAdminOrders(): Promise<Order[]> {
  return request("/api/orders");
}

export async function getOrder(id: number, token?: string, guestToken?: string): Promise<Order> {
  const headers: Record<string, string> = {};
  if (token) headers["x-order-token"] = token;
  if (guestToken) headers["x-guest-token"] = guestToken;
  return request(`/api/orders/${id}`, { headers });
}

export async function createManualOrder(data: {
  tableNumber: string;
  sessionId?: number;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  enqueueKot?: boolean;
  initialStatus?: "accepted" | "served";
  items: Array<{
    menuItemId: number;
    name: string;
    quantity: number;
    price: number;
    variations?: any;
    specialInstructions?: string;
  }>;
}): Promise<{
  order: Order;
  sessionId: number;
  tableNumber: string;
  autoKot?: {
    kotNumber?: string;
    jobId?: number;
    status?: string;
    errorMessage?: string | null;
    printerOnline?: boolean;
  } | null;
}> {
  return request("/api/orders/manual", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function createOrder(
  data: {
    tableNumber: string | number;
    tableId?: number;
    orderType?: "dine_in" | "pickup";
    customerName?: string;
    customerPhone?: string;
    pickupTime?: string;
    items: Array<{ menuItemId?: number; name: string; quantity: number; price: number; specialInstructions?: string }>;
    notes?: string;
    subtotal?: number;
    discount?: number;
    promoCode?: string;
    offerId?: number;
    tax?: number;
    total?: number;
  },
  guestToken?: string,
  idempotencyKey?: string
): Promise<Order> {
  const headers: Record<string, string> = {};
  if (guestToken) headers["x-guest-token"] = guestToken;
  if (idempotencyKey) headers["x-idempotency-key"] = idempotencyKey;
  return request("/api/orders", {
    method: "POST",
    headers,
    body: JSON.stringify({ ...data, idempotencyKey }),
  });
}

// ==========================================
// OFFERS & COMBOS
// ==========================================

export async function getOffers(all = false): Promise<Offer[]> {
  return request(`/api/offers${all ? "?all=true" : ""}`);
}

export async function validateOffer(
  target: string | { code?: string; offerId?: number },
  subtotal: number,
  items?: any[],
): Promise<ValidateOfferResponse> {
  const payload = typeof target === "string" ? { code: target } : target;
  return request("/api/offers/validate", {
    method: "POST",
    body: JSON.stringify({ ...payload, subtotal, items }),
  });
}

export async function evaluateOffers(
  subtotal: number,
  items?: Array<{ menuItemId?: number; name?: string; quantity: number; price: number }>
): Promise<{
  bestOffer: Offer | null;
  discountAmount: number;
  finalTotal: number;
}> {
  return request("/api/offers/evaluate", {
    method: "POST",
    body: JSON.stringify({ subtotal, items: items || [] }),
  });
}

export async function createOffer(data: Partial<Offer>): Promise<Offer> {
  return request("/api/offers", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function updateOffer(id: number, data: Partial<Offer>): Promise<Offer> {
  return request(`/api/offers/${id}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export async function toggleOffer(id: number): Promise<Offer> {
  return request(`/api/offers/${id}/toggle`, {
    method: "PATCH",
  });
}

export async function deleteOffer(id: number): Promise<{ success: boolean }> {
  return request(`/api/offers/${id}`, {
    method: "DELETE",
  });
}

export async function appendOrder(
  orderId: number,
  items: Array<{ menuItemId?: number; name: string; quantity: number; price: number }>,
  token?: string,
  guestToken?: string
): Promise<Order> {
  const headers: Record<string, string> = {};
  if (token) headers["x-order-token"] = token;
  if (guestToken) headers["x-guest-token"] = guestToken;
  return request(`/api/orders/${orderId}/append`, {
    method: "POST",
    headers,
    body: JSON.stringify({ items }),
  });
}

export async function cancelOrder(orderId: number, guestToken?: string): Promise<any> {
  const headers: Record<string, string> = {};
  if (guestToken) headers["x-guest-token"] = guestToken;
  return request(`/api/orders/${orderId}/cancel`, {
    method: "POST",
    headers,
  });
}

export async function updateOrderStatus(id: number, status: string): Promise<Order> {
  return request(`/api/orders/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export async function updateOrderItemServed(
  orderId: number,
  itemId: number,
  isServed: boolean,
): Promise<{ orderId: number; itemId: number; is_served: boolean; session_id?: number | null }> {
  return request(`/api/orders/${orderId}/items/${itemId}/served`, {
    method: "PATCH",
    body: JSON.stringify({ isServed }),
  });
}

export async function editOrder(
  id: number,
  data: {
    items: Array<{
      id?: number;
      menuItemId?: number | null;
      name: string;
      quantity: number;
      price: number;
      variations?: any;
      specialInstructions?: string | null;
    }>;
    notes?: string | null;
  },
): Promise<Order> {
  return request(`/api/orders/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteOrder(id: number): Promise<any> {
  return request(`/api/orders/${id}`, { method: "DELETE" });
}

// ==========================================
// TABLE SESSIONS
// ==========================================

export async function getTableSession(
  tableNumber: string,
  guestToken?: string,
  silent?: boolean
): Promise<TableSessionStatusResponse> {
  const headers: Record<string, string> = {};
  if (guestToken) headers["x-guest-token"] = guestToken;
  const query = silent ? "?silent=1" : "";
  return request(`/api/tables/${encodeURIComponent(tableNumber)}/session${query}`, { headers });
}

export async function createTableSession(
  tableNumber: string,
  partySize: number = 1,
  guestName?: string
): Promise<{ session: TableSession; guestToken: string; customerToken?: string; member: any; membersCount: number; cartItems?: any[] }> {
  const data = await request<{ session: TableSession; guestToken: string; customerToken?: string; member: any; membersCount: number; cartItems?: any[] }>(
    `/api/tables/${encodeURIComponent(tableNumber)}/session`,
    {
      method: "POST",
      body: JSON.stringify({ partySize, guestName }),
    },
  );
  if (data.customerToken) {
    setCustomerAccessToken(data.customerToken);
  }
  return data;
}

export async function joinTableSession(
  tableNumber: string,
  guestToken?: string,
  guestName?: string,
  joinCode?: string
): Promise<{ session: TableSession; guestToken: string; customerToken?: string; member: any; membersCount: number; cartItems?: any[]; alreadyMember?: boolean }> {
  const headers: Record<string, string> = {};
  if (guestToken) headers["x-guest-token"] = guestToken;
  const data = await request<{ session: TableSession; guestToken: string; customerToken?: string; member: any; membersCount: number; cartItems?: any[]; alreadyMember?: boolean }>(
    `/api/tables/${encodeURIComponent(tableNumber)}/session/join`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ guestName, joinCode }),
    },
  );
  if (data.customerToken) {
    setCustomerAccessToken(data.customerToken);
  }
  return data;
}

export async function mutateSessionCart(
  sessionId: number,
  payload:
    | { action: "add"; item: { id: number; name: string; price: number; imageUrl?: string; sizeLabel?: string } }
    | { action: "remove"; id: number; sizeLabel?: string }
    | { action: "clear" },
  guestToken?: string
): Promise<{ items: any[] }> {
  const headers: Record<string, string> = {};
  if (guestToken) headers["x-guest-token"] = guestToken;
  return request(`/api/sessions/${sessionId}/cart`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

export async function getSessionOrders(sessionId: number, guestToken?: string): Promise<Order[]> {
  const headers: Record<string, string> = {};
  if (guestToken) headers["x-guest-token"] = guestToken;
  return request(`/api/sessions/${sessionId}/orders`, { headers });
}

export async function getActiveSessions(): Promise<ActiveTableSessionSummary[]> {
  return request("/api/sessions/active");
}

export async function payTableSession(
  sessionId: number,
  payload?: {
    paymentMethod?: "Cash" | "UPI" | "Partial";
    discount?: number;
    upiAmount?: number;
    cashAmount?: number;
  }
): Promise<any> {
  return request(`/api/sessions/${sessionId}/pay`, {
    method: "POST",
    body: JSON.stringify(payload || {}),
  });
}

export async function closeTableSession(sessionId: number): Promise<any> {
  return request(`/api/sessions/${sessionId}/close`, { method: "POST" });
}

export async function closeTableByNumber(tableNumber: string): Promise<any> {
  return request(`/api/tables/${encodeURIComponent(tableNumber)}/close-session`, { method: "POST" });
}

export async function finishTableSession(sessionId: number): Promise<any> {
  return request(`/api/sessions/${sessionId}/finish`, { method: "POST" });
}

export async function finishTableByNumber(tableNumber: string): Promise<any> {
  return request(`/api/tables/${encodeURIComponent(tableNumber)}/finish-session`, { method: "POST" });
}

export async function updateSessionName(
  sessionId: number,
  name: string,
): Promise<{ success: boolean; sessionId: number; tableNumber: string }> {
  return request(`/api/sessions/${sessionId}/name`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

// ==========================================
// REWARDS
// ==========================================

export async function enrollRewards(data: { name: string; email?: string; phone?: string; pin?: string }): Promise<RewardsUser> {
  return request("/api/rewards/enroll", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function loginRewards(data: { identifier: string; pin?: string }): Promise<RewardsUser> {
  return request("/api/rewards/login", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function getRewardsMember(identifier: string): Promise<RewardsUser> {
  return request(`/api/rewards/me?identifier=${encodeURIComponent(identifier)}`);
}

export async function claimReward(userId: number): Promise<{ success: boolean; user: RewardsUser }> {
  return request("/api/rewards/claim", {
    method: "POST",
    body: JSON.stringify({ userId }),
  });
}

// ==========================================
// ANALYTICS
// ==========================================

export async function getAnalytics(range = "all"): Promise<any> {
  return request(`/api/analytics?range=${encodeURIComponent(range)}`);
}

// ==========================================
// EXPENSES
// ==========================================

export const EXPENSE_CATEGORIES = [
  "Raw Materials & Milk",
  "Rent & Utilities",
  "Staff & Payroll",
  "Packaging & Supplies",
  "Equipment & Maintenance",
  "Marketing & Offers",
  "Software & Hosting",
  "Other",
] as const;

export interface BusinessExpense {
  id: number;
  title: string;
  category: string;
  amount: number;
  expenseDate: string;
  notes?: string;
  createdBy?: string | null;
  createdAt?: string;
}

export const getExpensesQueryKey = (params?: Record<string, unknown>) =>
  ["admin", "expenses", params ?? {}] as const;

export async function listExpenses(params?: {
  startDate?: string;
  endDate?: string;
  category?: string;
}): Promise<{ expenses: BusinessExpense[]; totalExpenses: number }> {
  const qs = new URLSearchParams();
  if (params?.startDate) qs.set("startDate", params.startDate);
  if (params?.endDate) qs.set("endDate", params.endDate);
  if (params?.category && params.category !== "all") qs.set("category", params.category);
  const queryStr = qs.toString() ? `?${qs.toString()}` : "";
  return request(`/api/expenses${queryStr}`);
}

export async function createExpense(payload: {
  title: string;
  category: string;
  amount: number;
  expenseDate?: string;
  notes?: string;
}): Promise<{ expense: BusinessExpense }> {
  return request("/api/expenses", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteExpense(id: number): Promise<{ success: boolean; id: number }> {
  return request(`/api/expenses/${id}`, {
    method: "DELETE",
  });
}

// ==========================================
// STORAGE / FILE UPLOAD
// ==========================================

export async function uploadImage(file: File): Promise<{ url: string; filename: string }> {
  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch("/api/storage/upload", {
    method: "POST",
    credentials: "include",
    body: formData,
  });

  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({ error: "Image upload failed" }));
    throw new Error(errorBody.error || "Image upload failed");
  }

  return res.json();
}

// ==========================================
// TANSTACK REACT QUERY HOOKS & QUERY KEYS
// ==========================================

export const getGetMeQueryKey = () => ["/api/auth/me"] as const;
export function useGetMe(options?: { query?: any }) {
  return useQuery<{ user: AdminUserSession }>({
    queryKey: getGetMeQueryKey(),
    queryFn: () => getAdminMe(),
    staleTime: 0,
    refetchOnMount: "always",
    ...options?.query,
  });
}

export const getListCategoriesQueryKey = (includeWalkinOnly?: boolean) =>
  ["/api/categories", ...(includeWalkinOnly ? [{ includeWalkinOnly }] : [])] as const;
export function useListCategories(options?: { includeWalkinOnly?: boolean; query?: any }) {
  return useQuery<Category[]>({
    queryKey: getListCategoriesQueryKey(options?.includeWalkinOnly),
    queryFn: () => getCategories(Boolean(options?.includeWalkinOnly)),
    ...options?.query,
  });
}

export const getListMenuItemsQueryKey = (params?: {
  categoryId?: number;
  available?: boolean;
  includeWalkinOnly?: boolean;
}) => ["/api/menu", ...(params ? [params] : [])] as const;

export function useListMenuItems(
  params?: { categoryId?: number; available?: boolean; includeWalkinOnly?: boolean },
  options?: { query?: any }
) {
  return useQuery<MenuItem[]>({
    queryKey: getListMenuItemsQueryKey(params),
    queryFn: () => getMenu(params?.categoryId, params?.available, Boolean(params?.includeWalkinOnly)),
    ...options?.query,
  });
}

export const getGetMenuSummaryQueryKey = () => ["/api/menu/summary"] as const;
export function useGetMenuSummary(options?: { query?: any }) {
  return useQuery<{ totalItems: number; totalCategories: number; availableItems: number }>({
    queryKey: getGetMenuSummaryQueryKey(),
    queryFn: () => getMenuSummary(),
    ...options?.query,
  });
}

export const getGetSettingsQueryKey = () => ["/api/settings"] as const;
export function useGetSettings(options?: { query?: any }) {
  return useQuery<RestaurantSettings>({
    queryKey: getGetSettingsQueryKey(),
    queryFn: () => getSettings(),
    ...options?.query,
  });
}

export const getListOrdersQueryKey = () => ["/api/orders"] as const;
export function useListOrders(options?: { query?: any }) {
  return useQuery<Order[]>({
    queryKey: getListOrdersQueryKey(),
    queryFn: () => getAdminOrders(),
    staleTime: 15_000,
    ...options?.query,
  });
}

export function applyOrderStatusPatchInCache(
  queryClient: QueryClient,
  patch: {
    id: number;
    status: string;
    is_active?: boolean;
    is_paid?: boolean;
    autoKot?: {
      kotNumber?: string;
      jobId?: number;
      status?: string;
      errorMessage?: string | null;
    } | null;
  },
): Order[] | undefined {
  const key = getListOrdersQueryKey();
  const prev = queryClient.getQueryData<Order[]>(key);
  queryClient.setQueryData<Order[]>(key, (current) => {
    if (!Array.isArray(current)) return current;
    return current.map((o) => {
      if (o.id !== patch.id) return o;
      const nextIsActive =
        patch.is_active !== undefined
          ? patch.is_active
          : patch.status !== "cancelled" && patch.status !== "completed";
      const nextIsPaid =
        patch.is_paid !== undefined
          ? patch.is_paid
          : patch.status === "completed"
          ? true
          : o.is_paid;
      return {
        ...o,
        status: patch.status,
        is_active: nextIsActive,
        is_paid: nextIsPaid,
        ...(patch.status === "preparing" ? { is_updated: false, latest_added_items: [] } : {}),
        ...(patch.autoKot
          ? {
              kot_job_id: patch.autoKot.jobId ?? o.kot_job_id,
              kot_print_status: patch.autoKot.status ?? o.kot_print_status,
              kot_print_error: patch.autoKot.errorMessage ?? null,
            }
          : {}),
      };
    });
  });
  return prev;
}

export function applyOrderItemServedPatchInCache(
  queryClient: QueryClient,
  patch: { orderId: number; itemId: number; is_served: boolean },
): Order[] | undefined {
  const key = getListOrdersQueryKey();
  const prev = queryClient.getQueryData<Order[]>(key);
  queryClient.setQueryData<Order[]>(key, (current) => {
    if (!Array.isArray(current)) return current;
    return current.map((o) => {
      if (o.id !== patch.orderId || !Array.isArray(o.order_items)) return o;
      return {
        ...o,
        order_items: o.order_items.map((item) =>
          item.id === patch.itemId ? { ...item, is_served: patch.is_served } : item,
        ),
      };
    });
  });
  return prev;
}

export function upsertOrderInCache(queryClient: QueryClient, order: Partial<Order> & { id: number }): void {
  const key = getListOrdersQueryKey();
  queryClient.setQueryData<Order[]>(key, (current) => {
    if (!Array.isArray(current)) return current;
    const idx = current.findIndex((o) => o.id === order.id);
    if (idx === -1) {
      return [order as Order, ...current];
    }
    const next = [...current];
    next[idx] = { ...next[idx], ...order };
    return next;
  });
}

export function removeOrderFromCache(queryClient: QueryClient, orderId: number): Order[] | undefined {
  const key = getListOrdersQueryKey();
  const prev = queryClient.getQueryData<Order[]>(key);
  queryClient.setQueryData<Order[]>(key, (current) =>
    Array.isArray(current) ? current.filter((o) => o.id !== orderId) : current,
  );
  return prev;
}

export function applyPrintJobUpdateInCache(
  queryClient: QueryClient,
  job: { id?: number; status?: string; error_message?: string | null; print_type?: string; order_id?: number | null; session_id?: number | null },
): void {
  if (!job || !job.id) return;
  const key = getListOrdersQueryKey();
  queryClient.setQueryData<Order[]>(key, (current) => {
    if (!Array.isArray(current)) return current;
    return current.map((o) => {
      if (job.print_type === "KOT" && (o.kot_job_id === job.id || (job.order_id && o.id === job.order_id))) {
        return {
          ...o,
          kot_job_id: job.id,
          kot_print_status: job.status || o.kot_print_status,
          kot_print_error: job.error_message ?? null,
        };
      }
      if (job.print_type === "INVOICE" && (o.bill_job_id === job.id || (job.session_id && o.session_id === job.session_id))) {
        return {
          ...o,
          bill_job_id: job.id,
          bill_print_status: job.status || o.bill_print_status,
          bill_print_error: job.error_message ?? null,
        };
      }
      return o;
    });
  });
}

export function useLogout(options?: { mutation?: any }) {
  return useMutation({
    mutationFn: () => adminLogout(),
    ...options?.mutation,
  });
}

export function useCreateMenuItem(options?: { mutation?: any }) {
  return useMutation({
    mutationFn: ({ data }: { data: any }) => createMenuItem(data),
    ...options?.mutation,
  });
}

export function useUpdateMenuItem(options?: { mutation?: any }) {
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: any }) => updateMenuItem(id, data),
    ...options?.mutation,
  });
}

export function useDeleteMenuItem(options?: { mutation?: any }) {
  return useMutation({
    mutationFn: ({ id }: { id: number }) => deleteMenuItem(id),
    ...options?.mutation,
  });
}

export function useCreateCategory(options?: { mutation?: any }) {
  return useMutation({
    mutationFn: ({ data }: { data: { name: string; sortOrder?: number; walkinOnly?: boolean } }) =>
      createCategory(data.name, data.sortOrder, Boolean(data.walkinOnly)),
    ...options?.mutation,
  });
}

export function useUpdateCategory(options?: { mutation?: any }) {
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<Category> }) =>
      updateCategory(id, data),
    ...options?.mutation,
  });
}

export function useDeleteCategory(options?: { mutation?: any }) {
  return useMutation({
    mutationFn: ({ id }: { id: number }) => deleteCategory(id),
    ...options?.mutation,
  });
}

export function useCreateOrder(options?: { mutation?: any }) {
  return useMutation({
    mutationFn: (data: any) => createOrder(data),
    ...options?.mutation,
  });
}

// ==========================================
// INVENTORY API & REACT QUERY HOOKS
// ==========================================

export interface InventorySummary {
  totalTrackedItems: number;
  totalStockOnHand: number;
  stockOnHandByUnit?: Array<{ unit: string; quantity: number }>;
  totalStockIn: number;
  stockInByUnit?: Array<{ unit: string; quantity: number }>;
  totalStockOut: number;
  stockOutByUnit?: Array<{ unit: string; quantity: number }>;
  outOfStockCount: number;
  lowStockCount: number;
  alerts: Array<{
    id: number;
    name: string;
    categoryId: number;
    categoryName?: string;
    inventoryQuantity: number;
    inventoryUnit: string;
    lowStockThreshold: number;
    alertType: "out_of_stock" | "low_stock";
  }>;
}

export interface InventoryMovement {
  id: number;
  menuItemId: number;
  menuItemName: string;
  categoryName?: string;
  movementType: "stock_in" | "stock_out" | "order_deduction" | "order_reversal" | "opening_stock" | "adjustment";
  quantity: number;
  balanceAfter: number;
  unit: string;
  reason?: string | null;
  orderId?: number | null;
  performedBy: string;
  createdAt: string;
}

export async function getInventorySummary(params?: {
  startDate?: string;
  endDate?: string;
  categoryId?: number;
  menuItemId?: number;
}): Promise<InventorySummary> {
  const queryParams = new URLSearchParams();
  if (params?.startDate) queryParams.set("startDate", params.startDate);
  if (params?.endDate) queryParams.set("endDate", params.endDate);
  if (params?.categoryId) queryParams.set("categoryId", String(params.categoryId));
  if (params?.menuItemId) queryParams.set("menuItemId", String(params.menuItemId));

  const qs = queryParams.toString();
  return request<InventorySummary>(`/api/inventory/summary${qs ? `?${qs}` : ""}`);
}

export async function getInventoryItems(params?: {
  categoryId?: number;
  search?: string;
  status?: string;
}): Promise<MenuItem[]> {
  const queryParams = new URLSearchParams();
  if (params?.categoryId) queryParams.set("categoryId", String(params.categoryId));
  if (params?.search) queryParams.set("search", params.search);
  if (params?.status) queryParams.set("status", params.status);

  const qs = queryParams.toString();
  return request<MenuItem[]>(`/api/inventory/items${qs ? `?${qs}` : ""}`);
}

export async function getInventoryMovements(params?: {
  menuItemId?: number;
  movementType?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  offset?: number;
}): Promise<{ total: number; movements: InventoryMovement[] }> {
  const queryParams = new URLSearchParams();
  if (params?.menuItemId) queryParams.set("menuItemId", String(params.menuItemId));
  if (params?.movementType) queryParams.set("movementType", params.movementType);
  if (params?.startDate) queryParams.set("startDate", params.startDate);
  if (params?.endDate) queryParams.set("endDate", params.endDate);
  if (params?.limit) queryParams.set("limit", String(params.limit));
  if (params?.offset) queryParams.set("offset", String(params.offset));

  const qs = queryParams.toString();
  return request<{ total: number; movements: InventoryMovement[] }>(`/api/inventory/movements${qs ? `?${qs}` : ""}`);
}

export async function adjustInventory(payload: {
  menuItemId: number;
  movementType: "stock_in" | "stock_out" | "opening_stock" | "adjustment";
  quantity: number;
  unit?: string;
  reason?: string;
  date?: string;
}): Promise<{ success: boolean; movement: InventoryMovement; item: Partial<MenuItem> }> {
  return request(`/api/inventory/adjust`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateInventorySettings(
  id: number,
  payload: {
    trackInventory: boolean;
    inventoryQuantity?: number;
    inventoryUnit?: string;
    lowStockThreshold?: number;
  }
): Promise<MenuItem> {
  return request(`/api/inventory/items/${id}/settings`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function useInventorySummary(params?: {
  startDate?: string;
  endDate?: string;
  categoryId?: number;
  menuItemId?: number;
}) {
  return useQuery<InventorySummary>({
    queryKey: ["inventory", "summary", params],
    queryFn: () => getInventorySummary(params),
    refetchInterval: 15000,
  });
}

export function useInventoryItems(params?: {
  categoryId?: number;
  search?: string;
  status?: string;
}) {
  return useQuery<MenuItem[]>({
    queryKey: ["inventory", "items", params],
    queryFn: () => getInventoryItems(params),
    refetchInterval: 15000,
  });
}

export function useInventoryMovements(params?: {
  menuItemId?: number;
  movementType?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  offset?: number;
}) {
  return useQuery<{ total: number; movements: InventoryMovement[] }>({
    queryKey: ["inventory", "movements", params],
    queryFn: () => getInventoryMovements(params),
  });
}

// ==========================================
// RAW MATERIALS & SUPPLIES INVENTORY API
// ==========================================

export interface RawMaterial {
  id: number;
  name: string;
  category: string;
  sku?: string | null;
  baseUnit: string;
  currentStock: number;
  lowStockThreshold: number;
  supplier?: string | null;
  unitCost?: number | null;
  batchNumber?: string | null;
  expiryDate?: string | null;
  isArchived: boolean;
  totalValue?: number | null;
  status: "in_stock" | "low_stock" | "out_of_stock" | "expiring_soon" | "archived";
  recipeUsageCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface RawMaterialsSummary {
  totalItems: number;
  totalInventoryValue: number;
  outOfStockCount: number;
  lowStockCount: number;
  expiringSoonCount: number;
  stockByUnit: Array<{ unit: string; quantity: number }>;
  stockInByUnit: Array<{ unit: string; quantity: number }>;
  stockOutByUnit: Array<{ unit: string; quantity: number }>;
  alerts: Array<{
    id: number;
    name: string;
    category: string;
    currentStock: number;
    baseUnit: string;
    lowStockThreshold: number;
    expiryDate?: string | null;
    batchNumber?: string | null;
    supplier?: string | null;
    alertType: "out_of_stock" | "low_stock" | "expiring_soon" | "normal";
  }>;
}

export interface RawMaterialMovement {
  id: number;
  rawMaterialId: number;
  rawMaterialName: string;
  category: string;
  movementType: "stock_in" | "stock_out" | "adjustment" | "recipe_consumption" | "order_reversal" | "opening_stock";
  quantity: number;
  unit: string;
  baseQuantity: number;
  baseUnit: string;
  balanceBefore: number;
  balanceAfter: number;
  unitCost?: number | null;
  totalCost?: number | null;
  supplier?: string | null;
  invoiceRef?: string | null;
  batchNumber?: string | null;
  expiryDate?: string | null;
  reason?: string | null;
  orderId?: number | null;
  performedBy: string;
  createdAt: string;
}

export interface RecipeIngredient {
  id?: number;
  rawMaterialId: number;
  rawMaterialName?: string;
  baseUnit?: string;
  currentStock?: number;
  isArchived?: boolean;
  quantity: number;
  unit: string;
  notes?: string | null;
}

export interface MenuItemRecipeItem {
  menuItemId: number;
  menuItemName: string;
  menuItemPrice: number;
  categoryName?: string;
  available: boolean;
  hasRecipe: boolean;
  ingredients: RecipeIngredient[];
}

export async function getRawMaterialsSummary(params?: {
  startDate?: string;
  endDate?: string;
  category?: string;
  supplier?: string;
}): Promise<RawMaterialsSummary> {
  const queryParams = new URLSearchParams();
  if (params?.startDate) queryParams.set("startDate", params.startDate);
  if (params?.endDate) queryParams.set("endDate", params.endDate);
  if (params?.category) queryParams.set("category", params.category);
  if (params?.supplier) queryParams.set("supplier", params.supplier);

  const qs = queryParams.toString();
  return request<RawMaterialsSummary>(`/api/raw-materials/summary${qs ? `?${qs}` : ""}`);
}

export async function getRawMaterials(params?: {
  search?: string;
  category?: string;
  supplier?: string;
  status?: string;
  includeArchived?: boolean;
}): Promise<RawMaterial[]> {
  const queryParams = new URLSearchParams();
  if (params?.search) queryParams.set("search", params.search);
  if (params?.category) queryParams.set("category", params.category);
  if (params?.supplier) queryParams.set("supplier", params.supplier);
  if (params?.status) queryParams.set("status", params.status);
  if (params?.includeArchived) queryParams.set("includeArchived", "true");

  const qs = queryParams.toString();
  return request<RawMaterial[]>(`/api/raw-materials${qs ? `?${qs}` : ""}`);
}

export async function createRawMaterial(payload: {
  name: string;
  category?: string;
  sku?: string;
  baseUnit?: string;
  currentStock?: number;
  lowStockThreshold?: number;
  supplier?: string;
  unitCost?: number;
  batchNumber?: string;
  expiryDate?: string;
}): Promise<RawMaterial> {
  return request<RawMaterial>("/api/raw-materials", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateRawMaterial(
  id: number,
  payload: Partial<{
    name: string;
    category: string;
    sku: string;
    baseUnit: string;
    lowStockThreshold: number;
    supplier: string;
    unitCost: number | null;
    batchNumber: string;
    expiryDate: string | null;
    isArchived: boolean;
  }>
): Promise<RawMaterial> {
  return request<RawMaterial>(`/api/raw-materials/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function archiveRawMaterial(id: number): Promise<{ success: boolean; item?: RawMaterial }> {
  return request<{ success: boolean; item?: RawMaterial }>(`/api/raw-materials/${id}`, {
    method: "DELETE",
  });
}

export async function restoreRawMaterial(id: number): Promise<{ success: boolean; item?: RawMaterial }> {
  return request<{ success: boolean; item?: RawMaterial }>(`/api/raw-materials/${id}/restore`, {
    method: "POST",
  });
}

export async function recordRawMaterialMovement(
  id: number,
  payload: {
    movementType: "stock_in" | "stock_out" | "adjustment";
    quantity: number;
    unit?: string;
    reason?: string;
    supplier?: string;
    invoiceRef?: string;
    unitCost?: number;
    batchNumber?: string;
    expiryDate?: string;
    date?: string;
  }
): Promise<{ success: boolean; movement: RawMaterialMovement; item: Partial<RawMaterial> }> {
  return request(`/api/raw-materials/${id}/movements`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function getRawMaterialMovements(params?: {
  rawMaterialId?: number;
  movementType?: string;
  startDate?: string;
  endDate?: string;
  supplier?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<{ total: number; movements: RawMaterialMovement[] }> {
  const queryParams = new URLSearchParams();
  if (params?.rawMaterialId) queryParams.set("rawMaterialId", String(params.rawMaterialId));
  if (params?.movementType) queryParams.set("movementType", params.movementType);
  if (params?.startDate) queryParams.set("startDate", params.startDate);
  if (params?.endDate) queryParams.set("endDate", params.endDate);
  if (params?.supplier) queryParams.set("supplier", params.supplier);
  if (params?.search) queryParams.set("search", params.search);
  if (params?.limit) queryParams.set("limit", String(params.limit));
  if (params?.offset) queryParams.set("offset", String(params.offset));

  const qs = queryParams.toString();
  return request<{ total: number; movements: RawMaterialMovement[] }>(
    `/api/raw-materials/movements${qs ? `?${qs}` : ""}`
  );
}

export async function getRecipes(): Promise<MenuItemRecipeItem[]> {
  return request<MenuItemRecipeItem[]>("/api/raw-materials/recipes");
}

export async function getRecipeForMenuItem(menuItemId: number): Promise<RecipeIngredient[]> {
  return request<RecipeIngredient[]>(`/api/raw-materials/recipes/${menuItemId}`);
}

export async function saveRecipeForMenuItem(
  menuItemId: number,
  ingredients: Array<{ rawMaterialId: number; quantity: number; unit: string; notes?: string }>
): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/api/raw-materials/recipes/${menuItemId}`, {
    method: "PUT",
    body: JSON.stringify({ ingredients }),
  });
}

export function useRawMaterials(params?: {
  search?: string;
  category?: string;
  supplier?: string;
  status?: string;
  includeArchived?: boolean;
}) {
  return useQuery({
    queryKey: ["raw-materials", "items", params],
    queryFn: () => getRawMaterials(params),
    refetchInterval: 15000,
  });
}

export function useRawMaterialsSummary(params?: {
  startDate?: string;
  endDate?: string;
  category?: string;
  supplier?: string;
}) {
  return useQuery({
    queryKey: ["raw-materials", "summary", params],
    queryFn: () => getRawMaterialsSummary(params),
    refetchInterval: 15000,
  });
}

export function useRawMaterialMovements(params?: {
  rawMaterialId?: number;
  movementType?: string;
  startDate?: string;
  endDate?: string;
  supplier?: string;
  search?: string;
  limit?: number;
  offset?: number;
}) {
  return useQuery({
    queryKey: ["raw-materials", "movements", params],
    queryFn: () => getRawMaterialMovements(params),
  });
}

export function useRecipes() {
  return useQuery({
    queryKey: ["raw-materials", "recipes"],
    queryFn: () => getRecipes(),
  });
}

// ==========================================
// CUSTOMER LOCATION GATE & SINGLE-USE QR SCAN
// ==========================================

export interface LocationStatusResponse {
  configured: boolean;
  restaurantName: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  maxDistanceMetres: number;
  directionsUrl: string | null;
}

export interface VerifyLocationResponse {
  success: boolean;
  message?: string;
  distance?: number;
  token?: string;
  expiresAt?: number;
  reason?: string;
  directionsUrl?: string | null;
}

export interface RequestScanLinkResponse {
  success: boolean;
  tableNumber: string;
  scanToken: string;
  scanUrl: string;
  expiresAt: string;
}

export interface RedeemScanLinkResponse {
  success: boolean;
  tableNumber: string;
  token: string;
  expiresAt: number;
}

export async function getLocationStatus(): Promise<LocationStatusResponse> {
  return request<LocationStatusResponse>("/api/customer/location-status");
}

export function useLocationStatus() {
  return useQuery({
    queryKey: ["customer", "location-status"],
    queryFn: () => getLocationStatus(),
    staleTime: 60000,
  });
}

export async function verifyCustomerLocation(coords: {
  tableNumber?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
} = {}): Promise<VerifyLocationResponse> {
  const data = await request<VerifyLocationResponse>("/api/customer/verify-location", {
    method: "POST",
    body: JSON.stringify(coords),
  });
  if (data.token) {
    setCustomerAccessToken(data.token);
  }
  return data;
}

export async function requestScanLink(payload: {
  tableNumber: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
}): Promise<RequestScanLinkResponse> {
  return request<RequestScanLinkResponse>("/api/qr/request-scan-link", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function redeemScanLink(payload: {
  token: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
}): Promise<RedeemScanLinkResponse> {
  const data = await request<RedeemScanLinkResponse>("/api/qr/redeem-scan-link", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (data.token) {
    setCustomerAccessToken(data.token);
  }
  return data;
}

// ==========================================
// USB THERMAL PRINTING (KOT, BILL & QUEUE)
// ==========================================

export interface PrinterLayoutProfile {
  paperWidthMm: 80 | 58;
  printableWidthMm: number;
  columns: number;
  font: "A" | "B";
  leftMarginDots: number;
  printableWidthDots: number;
  horizontalOffsetMm: number;
  marginLeftChars: number;
  cutEnabled: boolean;
}

export interface PrinterStatusResponse {
  serviceOnline: boolean;
  agentOnline?: boolean;
  driver?: string;
  printer: {
    online: boolean;
    reason: string;
    printerName: string;
    portName?: string | null;
  };
  agent?: {
    agentId: string;
    label: string;
    agentVersion: string | null;
    lastHeartbeatAt: string | null;
    availablePrinters: Array<{
      name: string;
      portName?: string;
      driverName?: string;
      isDefault?: boolean;
      online?: boolean;
      reason?: string;
    }>;
    printerName?: string | null;
  } | null;
  settings?: {
    autoPrintKot: boolean;
    allowCustomerBillPrint: boolean;
    selectedPrinterName: string | null;
    layout?: PrinterLayoutProfile;
  };
  dbQueue: {
    pendingCount: number;
    processingCount?: number;
    failedCount: number;
    printedCount: number;
    uncertainCount?: number;
    lastPrintedAt?: string | null;
  };
}

export interface PrintAgentRecord {
  id: number;
  agent_id: string;
  label: string;
  printer_name: string | null;
  printer_online: boolean;
  printer_reason: string | null;
  available_printers: any[];
  status: string;
  agent_version: string | null;
  is_active: boolean;
  is_live: boolean;
  last_heartbeat_at: string | null;
  created_at: string;
}

export interface PrintJobRecord {
  id: number;
  session_id: number | null;
  table_number: string | null;
  print_type: "KOT" | "INVOICE" | "TEST" | "CALIBRATION";
  kot_id: number | null;
  invoice_id: number | null;
  kot_number?: string | null;
  invoice_number?: string | null;
  is_reprint: boolean;
  status: "PENDING" | "PROCESSING" | "PRINTED" | "FAILED" | "UNCERTAIN";
  printer_name: string | null;
  created_at: string;
  printed_at: string | null;
  error_message: string | null;
  uncertain_reason?: string | null;
  claimed_by_agent_id?: string | null;
  claimed_at?: string | null;
  retry_count: number;
  preview_text?: string | null;
  invoice_items?: Array<{ itemName: string; quantity: number; unitPrice: number; lineTotal: number }> | null;
  invoice_subtotal?: number | string | null;
  invoice_discount?: number | string | null;
  invoice_tax?: number | string | null;
  invoice_total?: number | string | null;
  invoice_payment_status?: "paid" | "unpaid" | null;
  invoice_payment_method?: string | null;
  invoice_discount_breakdown?: { promoCodes?: string[] } | null;
  invoice_created_at?: string | null;
}

export interface PrintCafeBranding {
  name: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  gstin: string | null;
  logoUrl: string | null;
}

export interface KotRecord {
  id: number;
  kot_number: string;
  session_id: number;
  table_number: string;
  order_ids: number[];
  items_snapshot: any;
  status: "PENDING" | "PROCESSING" | "PRINTED" | "FAILED";
  is_reprint: boolean;
  reprint_count: number;
  created_at: string;
}

export interface InvoiceRecord {
  id: number;
  invoice_number: string;
  session_id: number;
  table_number: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  grand_total: number;
  payment_status: "unpaid" | "paid";
  is_superseded: boolean;
  reprint_count: number;
  created_at: string;
}

export interface SessionPrintSummary {
  cafe?: PrintCafeBranding;
  kots: KotRecord[];
  invoices: InvoiceRecord[];
  jobs: PrintJobRecord[];
  unprintedItemsCount: number;
}

export async function getPrinterStatus(): Promise<PrinterStatusResponse> {
  return request<PrinterStatusResponse>("/api/printing/status");
}

export async function getPrintHistory(sessionId?: number): Promise<{ cafe?: PrintCafeBranding; jobs: PrintJobRecord[] }> {
  const qs = sessionId ? `?sessionId=${sessionId}` : "";
  return request<{ cafe?: PrintCafeBranding; jobs: PrintJobRecord[] }>(`/api/printing/history${qs}`);
}

export async function getSessionPrintSummary(sessionId: number): Promise<SessionPrintSummary> {
  return request<SessionPrintSummary>(`/api/sessions/${sessionId}/print-summary`);
}

export interface KotPreviewResponse {
  mode: "NEW" | "REPRINT";
  orderId: number;
  orderDisplayNumber?: number;
  sessionId: number | null;
  tableNumber: string;
  kotId: number | null;
  kotNumber: string | null;
  unprintedCount: number;
  totalItemsCount: number;
  previewText: string;
  printerLayout?: PrinterLayoutProfile;
}

export interface BillPreviewResponse {
  mode: "NEW" | "EXISTING";
  alreadyPrinted: boolean;
  existingInvoiceId: number | null;
  existingInvoiceNumber: string | null;
  sessionId: number;
  tableNumber: string;
  createdAt: string;
  cafe: {
    name: string;
    tagline: string | null;
    address: string | null;
    phone: string | null;
    gstin: string | null;
    logoUrl: string | null;
  };
  items: Array<{
    itemName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountAmount: number;
  promoCodes: string[];
  taxAmount: number;
  grandTotal: number;
  paymentStatus: "paid" | "unpaid";
  paymentMethod?: string | null;
  previewText: string;
  printerLayout?: PrinterLayoutProfile;
}

export async function getOrderKotPreview(orderId: number): Promise<KotPreviewResponse> {
  return request<KotPreviewResponse>(`/api/orders/${orderId}/kot-preview`);
}

export async function printOrderKot(orderId: number): Promise<{ kot: KotRecord; printJob: PrintJobRecord }> {
  return request(`/api/orders/${orderId}/kot`, { method: "POST" });
}

export async function getSessionBillPreview(sessionId: number): Promise<BillPreviewResponse> {
  return request<BillPreviewResponse>(`/api/sessions/${sessionId}/bill-preview`);
}

export async function printSessionKot(sessionId: number): Promise<{ kot: KotRecord; printJob: PrintJobRecord }> {
  return request(`/api/sessions/${sessionId}/kot`, { method: "POST" });
}

export async function reprintKot(
  kotId: number,
  orderId?: number
): Promise<{ kot: KotRecord; printJob: PrintJobRecord }> {
  return request(`/api/kots/${kotId}/reprint`, {
    method: "POST",
    body: orderId ? JSON.stringify({ orderId }) : undefined,
  });
}

export async function generateSessionBill(
  sessionId: number,
  reprint = false
): Promise<{
  invoice: InvoiceRecord;
  printJob: PrintJobRecord | null;
  alreadyGenerated?: boolean;
  message?: string;
  printerOnline?: boolean;
}> {
  return request(`/api/sessions/${sessionId}/bill`, {
    method: "POST",
    body: JSON.stringify({ reprint }),
  });
}

export async function reprintInvoice(invoiceId: number): Promise<{ invoice: InvoiceRecord; printJob: PrintJobRecord }> {
  return request(`/api/invoices/${invoiceId}/reprint`, { method: "POST" });
}

export async function retryPrintJob(jobId: number): Promise<{ printJob: PrintJobRecord }> {
  return request(`/api/print-jobs/${jobId}/retry`, { method: "POST" });
}

export async function getPrintAgents(): Promise<{ agents: PrintAgentRecord[] }> {
  return request(`/api/printing/agents`);
}

export async function createPrintAgent(label?: string): Promise<{
  agent: PrintAgentRecord;
  agentId: string;
  agentToken: string;
  configTemplate: Record<string, any>;
}> {
  return request(`/api/printing/agents`, {
    method: "POST",
    body: JSON.stringify({ label }),
  });
}

export async function deletePrintAgent(agentId: string): Promise<{ ok: boolean }> {
  return request(`/api/printing/agents/${encodeURIComponent(agentId)}`, { method: "DELETE" });
}

export async function updatePrinterSettings(payload: {
  autoPrintKot?: boolean;
  allowCustomerBillPrint?: boolean;
  selectedPrinterName?: string | null;
  paperWidthMm?: 80 | 58;
  printableWidthMm?: number;
  columns?: number;
  leftMarginDots?: number;
  printableWidthDots?: number;
  horizontalOffsetMm?: number;
  font?: "A" | "B";
  cutEnabled?: boolean;
}): Promise<{
  autoPrintKot: boolean;
  allowCustomerBillPrint: boolean;
  selectedPrinterName: string | null;
  layout?: PrinterLayoutProfile;
}> {
  return request(`/api/printing/settings`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function triggerTestPrint(printerName?: string): Promise<{ printJob: PrintJobRecord }> {
  return request(`/api/printing/test-print`, {
    method: "POST",
    body: JSON.stringify({ printerName }),
  });
}

export async function triggerCalibrationPrint(
  profile?: Partial<PrinterLayoutProfile>,
): Promise<{ printJob: PrintJobRecord; previewText: string; profile: PrinterLayoutProfile }> {
  return request(`/api/printing/calibration-print`, {
    method: "POST",
    body: JSON.stringify({ profile }),
  });
}

export async function resolveUncertainPrintJob(
  jobId: number,
  resolution: "MARK_PRINTED" | "REPRINT",
): Promise<{ printJob: PrintJobRecord }> {
  return request(`/api/print-jobs/${jobId}/resolve-uncertain`, {
    method: "POST",
    body: JSON.stringify({ resolution }),
  });
}

// ==========================================
// BACKUPS & RESTORE
// ==========================================

export interface BackupSummaryStats {
  ordersCount: number;
  menuItemsCount: number;
  categoriesCount: number;
  sessionsCount: number;
  uploadsCount: number;
  uploadsBytes: number;
  dbSizePretty: string;
}

export interface ServerBackupFile {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export async function getBackupSummary(): Promise<{
  summary: BackupSummaryStats;
  serverBackups: ServerBackupFile[];
}> {
  return request("/api/backups/summary");
}

export async function exportBackupBlob(): Promise<{ filename: string; blob: Blob }> {
  const res = await fetch("/api/backups/export", {
    method: "GET",
    credentials: "include",
  });
  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({ error: "Failed to export backup" }));
    throw new Error(errorBody.error || "Failed to export backup");
  }
  const headerName = res.headers.get("X-Backup-Filename");
  const filename =
    headerName && headerName.trim()
      ? headerName.trim()
      : `local-cafe-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.lcbackup.gz`;
  const blob = await res.blob();
  return { filename, blob };
}

export async function createServerBackup(): Promise<{
  filename: string;
  totalRows: number;
  uploadsCount: number;
  sizeBytes: number;
  createdAt: string;
}> {
  return request("/api/backups/server", { method: "POST" });
}

export async function restoreFromFile(file: Blob | File, filename = "backup.lcbackup.gz"): Promise<{
  ok: boolean;
  restoredRows: number;
  restoredUploads: number;
  createdAt: string;
}> {
  const formData = new FormData();
  formData.append("file", file, filename);
  const res = await fetch("/api/backups/restore", {
    method: "POST",
    credentials: "include",
    body: formData,
  });
  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({ error: "Restore failed" }));
    throw new Error(errorBody.error || "Restore failed");
  }
  return res.json();
}

export async function restoreFromServerBackup(filename: string): Promise<{
  ok: boolean;
  restoredRows: number;
  restoredUploads: number;
  createdAt: string;
}> {
  return request(`/api/backups/server/${encodeURIComponent(filename)}/restore`, {
    method: "POST",
  });
}

export async function deleteServerBackup(filename: string): Promise<{ deleted: boolean }> {
  return request(`/api/backups/server/${encodeURIComponent(filename)}`, {
    method: "DELETE",
  });
}

export function downloadServerBackupUrl(filename: string): string {
  return `/api/backups/server/${encodeURIComponent(filename)}`;
}

export function isLiveSessionOrder(order: Order, activeSessionIds?: Set<number>): boolean {
  if (order.is_paid || order.session_is_paid) return false;
  if (order.session_id) {
    if (order.session_status) return order.session_status === "active";
    return activeSessionIds ? activeSessionIds.has(order.session_id) : true;
  }
  return order.is_active !== false;
}

// ==========================================
// USERS & ROLES (RBAC)
// ==========================================

export interface PermissionDefinition {
  key: AdminPermissionKey;
  label: string;
  description: string;
}

export interface AdminRoleRecord {
  id: number;
  name: string;
  description: string | null;
  permissions: AdminPermissionKey[];
  isSystem: boolean;
  userCount: number;
  createdAt: string;
}

export interface StaffUserRecord {
  id: number;
  email: string;
  name: string;
  roleId: number | null;
  roleName: string | null;
  isSystemRole: boolean;
  permissions: AdminPermissionKey[];
  isActive: boolean;
  createdAt: string;
}

export async function getRbacPermissions(): Promise<{ permissions: PermissionDefinition[] }> {
  return request("/api/rbac/permissions");
}

export async function getRoles(): Promise<{ roles: AdminRoleRecord[] }> {
  return request("/api/rbac/roles");
}

export async function createRole(payload: {
  name: string;
  description?: string | null;
  permissions: AdminPermissionKey[];
}): Promise<{ role: AdminRoleRecord }> {
  return request("/api/rbac/roles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateRole(
  id: number,
  payload: { name?: string; description?: string | null; permissions?: AdminPermissionKey[] },
): Promise<{ role: AdminRoleRecord }> {
  return request(`/api/rbac/roles/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteRole(id: number): Promise<{ deleted: boolean }> {
  return request(`/api/rbac/roles/${id}`, { method: "DELETE" });
}

export async function getStaffUsers(): Promise<{ users: StaffUserRecord[] }> {
  return request("/api/rbac/users");
}

export async function createStaffUser(payload: {
  name?: string;
  email: string;
  password: string;
  roleId: number;
  isActive?: boolean;
}): Promise<{ user: StaffUserRecord }> {
  return request("/api/rbac/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateStaffUser(
  id: number,
  payload: {
    name?: string;
    email?: string;
    password?: string;
    roleId?: number;
    isActive?: boolean;
  },
): Promise<{ user: StaffUserRecord }> {
  return request(`/api/rbac/users/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteStaffUser(id: number): Promise<{ deleted: boolean }> {
  return request(`/api/rbac/users/${id}`, { method: "DELETE" });
}

// ==========================================
// BULK CSV IMPORT (MENU, RAW MATERIALS, RECIPES)
// ==========================================

export interface CsvImportResult {
  created?: number;
  updated?: number;
  categoriesCreated?: number;
  recipesSaved?: number;
  ingredientLinks?: number;
  errors: { line: number; message: string }[];
}

async function uploadCsvToEndpoint(endpoint: string, file: File): Promise<CsvImportResult> {
  const formData = new FormData();
  formData.append("file", file, file.name);
  const res = await fetch(endpoint, {
    method: "POST",
    credentials: "include",
    body: formData,
  });
  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({ error: "CSV import failed" }));
    throw new Error(errorBody.error || "CSV import failed");
  }
  return res.json();
}

export function importMenuCsv(file: File): Promise<CsvImportResult> {
  return uploadCsvToEndpoint("/api/menu/import", file);
}

export function importRawMaterialsCsv(file: File): Promise<CsvImportResult> {
  return uploadCsvToEndpoint("/api/raw-materials/import", file);
}

export function importRecipesCsv(file: File): Promise<CsvImportResult> {
  return uploadCsvToEndpoint("/api/raw-materials/recipes/import", file);
}
