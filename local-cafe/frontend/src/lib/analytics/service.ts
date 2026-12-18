import type { QueryClient } from "@tanstack/react-query";
import {
  getAdminOrders,
  getCategories,
  getListCategoriesQueryKey,
  getListMenuItemsQueryKey,
  getListOrdersQueryKey,
  getMenu,
} from "@/lib/api";
import { RangeKey, CustomDateRange, Category, MenuItem, AnalyticsResult } from "./types";
import { calculateAnalytics } from "./calculations";

export interface AnalyticsRawData {
  orders: any[];
  categories: Category[];
  menuItems: MenuItem[];
  fetchTimeMs: number;
}

export class AnalyticsService {
  /**
   * Fetches raw orders, categories, and menu items once for instant client-side range switching.
   */
  static async fetchRawData(
    injectedCategories?: Category[],
    injectedMenuItems?: MenuItem[],
    queryClient?: QueryClient,
    forceRefresh = false,
  ): Promise<AnalyticsRawData> {
    const t0 = performance.now();

    const fetchOrders = async (): Promise<any[]> => {
      if (queryClient) {
        if (forceRefresh) {
          return queryClient.fetchQuery({
            queryKey: getListOrdersQueryKey(),
            queryFn: getAdminOrders,
          });
        }
        return queryClient.ensureQueryData({
          queryKey: getListOrdersQueryKey(),
          queryFn: getAdminOrders,
          staleTime: 15_000,
        });
      }
      return getAdminOrders();
    };

    const fetchCategories = async (): Promise<Category[]> => {
      if (injectedCategories && injectedCategories.length > 0) return injectedCategories;
      try {
        const data =
          queryClient && !forceRefresh
            ? await queryClient.ensureQueryData({
                queryKey: getListCategoriesQueryKey(true),
                queryFn: () => getCategories(true),
                staleTime: 60_000,
              })
            : await getCategories(true);
        return (data || []).map((c: any) => ({ id: c.id, name: c.name }));
      } catch {
        return [];
      }
    };

    const fetchMenuItems = async (): Promise<MenuItem[]> => {
      if (injectedMenuItems && injectedMenuItems.length > 0) return injectedMenuItems;
      try {
        const data =
          queryClient && !forceRefresh
            ? await queryClient.ensureQueryData({
                queryKey: getListMenuItemsQueryKey({ includeWalkinOnly: true }),
                queryFn: () => getMenu(undefined, undefined, true),
                staleTime: 60_000,
              })
            : await getMenu(undefined, undefined, true);
        return (data || []).map((m: any) => ({
          id: m.id,
          name: m.name,
          price: Number(m.price || 0),
          category_id: m.categoryId ?? m.category_id ?? 0,
        }));
      } catch {
        return [];
      }
    };

    const [allOrders, categories, menuItems] = await Promise.all([
      fetchOrders(),
      fetchCategories(),
      fetchMenuItems(),
    ]);

    return {
      orders: Array.isArray(allOrders) ? allOrders : [],
      categories,
      menuItems,
      fetchTimeMs: Math.round(performance.now() - t0),
    };
  }

  /**
   * Fetches, processes, and normalizes analytics for the given range using local Express APIs.
   */
  static async getReport(
    range: RangeKey,
    _cafeId?: number | string | null,
    injectedCategories?: Category[],
    injectedMenuItems?: MenuItem[],
    customRange?: CustomDateRange
  ): Promise<AnalyticsResult> {
    const raw = await this.fetchRawData(injectedCategories, injectedMenuItems);
    const t2 = performance.now();
    const result = calculateAnalytics(raw.orders, raw.categories, raw.menuItems, range, customRange);
    const t3 = performance.now();

    const report: AnalyticsResult = {
      ...result,
      fetchTimeMs: raw.fetchTimeMs,
      calcTimeMs: Math.round(t3 - t2),
      processedCount: result.scopedOrders.length,
    };

    return report;
  }
}
