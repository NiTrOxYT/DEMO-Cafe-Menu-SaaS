export type RangeKey = "today" | "yesterday" | "7d" | "30d" | "thisMonth" | "prevMonth" | "all" | "custom";

export interface CustomDateRange {
  from?: string;
  to?: string;
}

export interface OrderItem {
  id?: number;
  menu_item_id?: number | null;
  item_name?: string | null;
  name?: string | null;
  price?: number | string | null;
  quantity?: number | string | null;
  special_instructions?: string | null;
  menu_items?: { name?: string | null } | null;
}

export interface Order {
  id: number;
  daily_order_number?: number | null;
  status?: string | null;
  subtotal?: number | string | null;
  discount?: number | string | null;
  promo_code?: string | null;
  tax?: number | string | null;
  total?: number | string | null;
  total_amount?: number | string | null;
  totalAmount?: number | string | null;
  table_id?: number | string | null;
  table_number?: string | null;
  tableNumber?: string | null;
  pickup_time?: string | null;
  customer_name?: string | null;
  customerName?: string | null;
  guest_name?: string | null;
  notes?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
  is_paid?: boolean | null;
  is_active?: boolean | null;
  session_id?: number | null;
  session_status?: string | null;
  session_is_paid?: boolean | null;
  session_payment_method?: string | null;
  session_upi_amount?: number | string | null;
  session_cash_amount?: number | string | null;
  invoice_payment_method?: string | null;
  session_manual_discount?: number | string | null;
  order_items?: OrderItem[] | null;
  cafe_id?: number | string | null;
}

export interface Category {
  id: number;
  name: string;
}

export interface MenuItem {
  id: number;
  name: string;
  price: number;
  category_id: number;
}

export interface CategoryStat {
  name: string;
  revenue: number;
  ordersCount: number;
  itemsCount?: number;
  percent: number;
}

export interface CustomerStats {
  totalCustomers: number;
  returningCustomers: number;
  newCustomers: number;
  repeatPurchaseRate: number;
}

export interface RevenueStats {
  grossRevenue: number;
  paidRevenue: number;
  pendingRevenue: number;
  cancelledValue: number;
  avgOrder: number;
}

export interface ChartDayTrend {
  label: string;
  revenue: number;
  orders: number;
}

export interface ChartHourlyDemand {
  hour: string;
  orders: number;
}

export interface TableStat {
  table: string;
  orders: number;
  revenue: number;
}

export interface ItemStat {
  name: string;
  category?: string;
  quantity: number;
  revenue: number;
  orders: number;
}

export interface PaymentModeStat {
  mode: string;
  orders: number;
  revenue: number;
  percent: number;
}

export interface AnalyticsResult {
  scopedOrders: Order[];
  activeOrders: Order[];
  completedOrders: Order[];
  revenue: number; // compatible with existing tile (PaidRevenue)
  grossRevenue: number;
  paidRevenue: number;
  pendingRevenue: number;
  cancelledValue: number;
  todayRevenue: number;
  yesterdayRevenue: number;
  revenueDelta: number;
  avgOrder: number;
  avgItems: number;
  completionRate: number;
  topItem?: ItemStat;
  topTables: TableStat[];
  peakHour: string;
  dayTrend: ChartDayTrend[];
  statusMix: { name: string; key: string; value: number }[];
  hourlyDemand: ChartHourlyDemand[];
  revenueItems: ItemStat[];
  quantityItems: ItemStat[];
  itemsByOrder?: ItemStat[];
  highValueOrders: Order[];
  customers: CustomerStats;
  categories: CategoryStat[];
  paymentModes: PaymentModeStat[];
  fetchTimeMs?: number;
  calcTimeMs?: number;
  processedCount?: number;
}
