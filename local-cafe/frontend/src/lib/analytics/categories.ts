import { Order, Category, MenuItem, CategoryStat } from "./types";
import {
  buildOrderNetRevenueMap,
  getOrderTotal,
  isCancelledOrder,
  isClosedUnpaidOrder,
  isRevenueOrder,
} from "./revenue";

export interface CategoryLookup {
  resolve: (item: { menu_item_id?: number | null; item_name?: string | null; name?: string | null; menu_items?: { name?: string | null } | null }) => string;
}

export function createCategoryLookup(
  categories: Category[],
  menuItems: MenuItem[]
): CategoryLookup {
  const categoryMap: Record<number, string> = {};
  categories.forEach((cat) => {
    categoryMap[cat.id] = cat.name;
  });

  const itemCategoryById: Record<number, string> = {};
  const itemCategoryMap: Record<string, string> = {};
  menuItems.forEach((item) => {
    const catName = categoryMap[item.category_id] || "Other";
    itemCategoryById[item.id] = catName;
    itemCategoryMap[item.name.trim().toLowerCase()] = catName;
  });

  return {
    resolve(item) {
      const rawName = item.item_name || item.name || item.menu_items?.name || "";
      const name = rawName.trim().toLowerCase();
      const baseName = name.replace(/\s*\([^)]*\)\s*$/, "").trim();
      return (
        (item.menu_item_id ? itemCategoryById[Number(item.menu_item_id)] : undefined) ||
        (name ? itemCategoryMap[name] : undefined) ||
        (baseName ? itemCategoryMap[baseName] : undefined) ||
        "Other"
      );
    },
  };
}

export function calculateCategoryStats(
  orders: Order[],
  categories: Category[],
  menuItems: MenuItem[],
  netRevenueMap: Map<number, number> = buildOrderNetRevenueMap(orders),
  lookup: CategoryLookup = createCategoryLookup(categories, menuItems)
): CategoryStat[] {
  const categoryStats: Record<
    string,
    { name: string; revenue: number; ordersCount: number; itemsCount: number }
  > = {};

  categories.forEach((cat) => {
    categoryStats[cat.name] = { name: cat.name, revenue: 0, ordersCount: 0, itemsCount: 0 };
  });
  categoryStats["Other"] = { name: "Other", revenue: 0, ordersCount: 0, itemsCount: 0 };

  orders.forEach((order) => {
    if (isCancelledOrder(order) || isClosedUnpaidOrder(order)) return;

    const orderCategories = new Set<string>();
    const isPaid = isRevenueOrder(order);
    const items = order.order_items ?? [];
    const lineTotals = items.map((item) => Number(item?.price ?? 0) * Number(item?.quantity ?? 1));
    const sumLineTotals = lineTotals.reduce((a, b) => a + b, 0);
    const orderNet = netRevenueMap.get(order.id) ?? getOrderTotal(order);
    const netScale = sumLineTotals > 0 ? orderNet / sumLineTotals : 1;

    items.forEach((item, idx) => {
      if (!item || typeof item !== "object") return;
      const rawName = item.item_name || item.name || item.menu_items?.name || "";
      const name = rawName.trim().toLowerCase();
      if (!name && !item.menu_item_id) return;

      const catName = lookup.resolve(item);
      const qty = Number(item.quantity ?? 1);

      if (!categoryStats[catName]) {
        categoryStats[catName] = { name: catName, revenue: 0, ordersCount: 0, itemsCount: 0 };
      }

      categoryStats[catName].itemsCount += qty;
      if (isPaid) {
        categoryStats[catName].revenue += lineTotals[idx] * netScale;
      }
      orderCategories.add(catName);
    });

    orderCategories.forEach((catName) => {
      categoryStats[catName].ordersCount += 1;
    });
  });

  const statsList = Object.values(categoryStats).filter(
    (c) => c.revenue > 0 || c.ordersCount > 0
  );

  const totalRevenue = statsList.reduce((sum, c) => sum + c.revenue, 0);

  let tempSum = 0;
  const result: CategoryStat[] = statsList.map((c) => {
    const percent = totalRevenue > 0 ? (c.revenue / totalRevenue) * 100 : 0;
    const roundedPercent = Math.round(percent * 10) / 10;
    tempSum += roundedPercent;
    return {
      ...c,
      percent: roundedPercent,
    };
  });

  if (result.length > 0 && totalRevenue > 0) {
    const difference = 100 - tempSum;
    if (Math.abs(difference) > 0.001) {
      let maxIdx = 0;
      for (let i = 1; i < result.length; i++) {
        if (result[i].revenue > result[maxIdx].revenue) {
          maxIdx = i;
        }
      }
      result[maxIdx].percent = Number(
        (result[maxIdx].percent + difference).toFixed(1)
      );
    }
  }

  return result.sort((a, b) => b.revenue - a.revenue);
}
