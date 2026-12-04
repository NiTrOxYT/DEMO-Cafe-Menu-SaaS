import { Router, Request, Response } from "express";
import crypto from "crypto";
import { pool, query } from "../db/index.js";
import { hasAnyPermission, requirePermission, resolveAdminFromRequest } from "../lib/auth.js";
import {
  extractCsvText,
  parseCsvBoolean,
  parseCsvRows,
  parseCsvSizes,
  uploadCsvMiddleware,
} from "../lib/csv.js";
import { requireCustomerLocationOrAdmin } from "../lib/location.js";
import { sanitizeSafeUrl } from "../lib/security.js";

const router = Router();

function normalizeSizes(raw: unknown): { label: string; price: number }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry: any) => ({
      label: typeof entry?.label === "string" ? entry.label.trim() : "",
      price: Number(entry?.price),
    }))
    .filter((entry) => entry.label.length > 0 && Number.isFinite(entry.price) && entry.price >= 0);
}

async function canIncludeWalkinOnly(req: Request): Promise<boolean> {
  if (String(req.query.includeWalkinOnly) !== "true") return false;
  const admin = await resolveAdminFromRequest(req);
  return hasAnyPermission(admin, ["menu", "orders", "overview"]);
}

// ==========================================
// CATEGORIES
// ==========================================

// GET /api/categories
router.get("/categories", requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  try {
    const includeWalkinOnly = await canIncludeWalkinOnly(req);
    const result = await query(
      `SELECT id, name, sort_order, walkin_only AS "walkinOnly"
       FROM categories
       ${includeWalkinOnly ? "" : "WHERE walkin_only = FALSE"}
       ORDER BY sort_order ASC, id ASC`,
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch categories", details: err.message });
  }
});

// POST /api/categories (Admin only)
router.post("/categories", requirePermission("menu"), async (req: Request, res: Response) => {
  try {
    const { name, sort_order, walkinOnly = false } = req.body || {};
    if (!name || typeof name !== "string") {
      res.status(400).json({ error: "Category name is required." });
      return;
    }

    const sortOrder = typeof sort_order === "number" ? sort_order : 0;
    const result = await query(
      'INSERT INTO categories (name, sort_order, walkin_only) VALUES ($1, $2, $3) RETURNING id, name, sort_order, walkin_only AS "walkinOnly"',
      [name.trim(), sortOrder, Boolean(walkinOnly)]
    );

    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to create category", details: err.message });
  }
});

// PATCH /api/categories/:id (Admin only)
router.patch("/categories/:id", requirePermission("menu"), async (req: Request, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const { name, sort_order, walkinOnly } = req.body || {};

    const updates: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (name !== undefined) {
      const trimmedName = String(name).trim();
      if (!trimmedName) {
        res.status(400).json({ error: "Category name cannot be empty." });
        return;
      }
      updates.push(`name = $${idx++}`);
      values.push(trimmedName);
    }
    if (sort_order !== undefined) {
      updates.push(`sort_order = $${idx++}`);
      values.push(Number(sort_order));
    }
    if (walkinOnly !== undefined) {
      updates.push(`walkin_only = $${idx++}`);
      values.push(Boolean(walkinOnly));
    }

    if (updates.length === 0) {
      res.status(400).json({ error: "No fields provided to update." });
      return;
    }

    values.push(id);
    const result = await query(
      `UPDATE categories SET ${updates.join(", ")} WHERE id = $${idx} RETURNING id, name, sort_order, walkin_only AS "walkinOnly"`,
      values
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: "Category not found." });
      return;
    }

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to update category", details: err.message });
  }
});

// DELETE /api/categories/:id (Admin only)
router.delete("/categories/:id", requirePermission("menu"), async (req: Request, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);

    // Check if items reference this category
    const countRes = await query("SELECT count(*) AS count FROM menu_items WHERE category_id = $1", [id]);
    if (parseInt(countRes.rows[0]?.count || "0", 10) > 0) {
      res.status(400).json({ error: "Cannot delete category with associated menu items. Reassign or delete items first." });
      return;
    }

    const result = await query("DELETE FROM categories WHERE id = $1 RETURNING id", [id]);
    if (result.rows.length === 0) {
      res.status(404).json({ error: "Category not found." });
      return;
    }

    res.json({ success: true, message: "Category deleted", id });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to delete category", details: err.message });
  }
});

// ==========================================
// MENU ITEMS
// ==========================================

// GET /api/menu/summary (Admin only)
router.get("/menu/summary", requirePermission("menu", "overview"), async (_req: Request, res: Response) => {
  try {
    const itemsRes = await query("SELECT count(*) as total, count(*) FILTER (WHERE available = true) as available FROM menu_items");
    const catRes = await query("SELECT count(*) as total FROM categories");

    res.json({
      totalItems: parseInt(itemsRes.rows[0]?.total || "0", 10),
      totalCategories: parseInt(catRes.rows[0]?.total || "0", 10),
      availableItems: parseInt(itemsRes.rows[0]?.available || "0", 10),
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to get menu summary", details: err.message });
  }
});

// GET /api/menu
router.get("/menu", requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  try {
    const { categoryId, available } = req.query;
    const includeWalkinOnly = await canIncludeWalkinOnly(req);
    const conditions: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (!includeWalkinOnly) {
      conditions.push("m.walkin_only = FALSE");
      conditions.push("c.walkin_only = FALSE");
    }

    if (categoryId !== undefined && categoryId !== null && categoryId !== "") {
      conditions.push(`m.category_id = $${idx++}`);
      values.push(parseInt(String(categoryId), 10));
    }

    if (available !== undefined && available !== null && available !== "") {
      conditions.push(`m.available = $${idx++}`);
      values.push(String(available) === "true");
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const sql = `
      SELECT 
        m.id,
        m.name,
        m.description,
        m.price,
        m.image_url AS "imageUrl",
        m.category_id AS "categoryId",
        c.name AS "categoryName",
        m.available,
        m.walkin_only AS "walkinOnly",
        c.walkin_only AS "categoryWalkinOnly",
        m.sort_order AS "sortOrder",
        m.is_veg AS "isVeg",
        m.is_bestseller AS "isBestseller",
        m.is_spicy AS "isSpicy",
        m.track_inventory AS "trackInventory",
        m.inventory_quantity AS "inventoryQuantity",
        m.inventory_unit AS "inventoryUnit",
        m.low_stock_threshold AS "lowStockThreshold",
        COALESCE(m.sizes, '[]'::jsonb) AS sizes,
        m.created_at AS "createdAt",
        COALESCE(review_stats.review_count, 0)::INTEGER AS "reviewCount",
        COALESCE(review_stats.average_rating, 0)::DOUBLE PRECISION AS "averageRating"
      FROM menu_items m
      INNER JOIN categories c ON m.category_id = c.id
      LEFT JOIN (
        SELECT menu_item_id,
               COUNT(*)::INTEGER AS review_count,
               ROUND(AVG(rating)::numeric, 1) AS average_rating
        FROM menu_item_reviews
        GROUP BY menu_item_id
      ) review_stats ON review_stats.menu_item_id = m.id
      ${whereClause}
      ORDER BY m.sort_order ASC, m.id ASC
    `;

    const result = await query(sql, values);
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch menu items", details: err.message });
  }
});

// GET /api/menu/:id/reviews
router.get("/menu/:id/reviews", requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  try {
    const menuItemId = Number.parseInt(String(req.params.id), 10);
    if (!Number.isInteger(menuItemId) || menuItemId < 1) {
      res.status(400).json({ error: "Invalid menu item id." });
      return;
    }

    const reviewerKey = String(req.headers["x-reviewer-key"] || "");
    const reviewerKeyHash = /^[0-9a-f-]{36}$/i.test(reviewerKey)
      ? crypto.createHash("sha256").update(reviewerKey).digest("hex")
      : null;
    const [reviewsResult, ownReviewResult] = await Promise.all([
      query(
        `SELECT rating, review_text AS "reviewText", created_at AS "createdAt"
         FROM menu_item_reviews
         WHERE menu_item_id = $1
         ORDER BY created_at DESC
         LIMIT 50`,
        [menuItemId]
      ),
      reviewerKeyHash
        ? query(
            `SELECT rating, review_text AS "reviewText", created_at AS "createdAt"
             FROM menu_item_reviews
             WHERE menu_item_id = $1 AND reviewer_key_hash = $2`,
            [menuItemId, reviewerKeyHash]
          )
        : Promise.resolve({ rows: [] } as any),
    ]);

    res.json({ reviews: reviewsResult.rows, myReview: ownReviewResult.rows[0] || null });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch item reviews", details: err.message });
  }
});

// POST /api/menu/:id/reviews — one editable review per item and browser identity.
router.post("/menu/:id/reviews", requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  try {
    const menuItemId = Number.parseInt(String(req.params.id), 10);
    const { rating, reviewText = "", reviewerKey } = req.body || {};
    const numericRating = Number(rating);
    const text = typeof reviewText === "string" ? reviewText.trim() : "";

    if (!Number.isInteger(menuItemId) || menuItemId < 1) {
      res.status(400).json({ error: "Invalid menu item id." });
      return;
    }
    if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
      res.status(400).json({ error: "Choose a rating from 1 to 5 stars." });
      return;
    }
    if (text.length > 500) {
      res.status(400).json({ error: "Review text must be 500 characters or fewer." });
      return;
    }
    if (typeof reviewerKey !== "string" || !/^[0-9a-f-]{36}$/i.test(reviewerKey)) {
      res.status(400).json({ error: "A valid reviewer identity is required." });
      return;
    }

    const reviewerKeyHash = crypto.createHash("sha256").update(reviewerKey).digest("hex");
    const savedResult = await query(
      `INSERT INTO menu_item_reviews (menu_item_id, reviewer_key_hash, rating, review_text)
       SELECT $1, $2, $3, $4
       WHERE EXISTS (
         SELECT 1
         FROM menu_items mi
         JOIN categories cat ON cat.id = mi.category_id
         WHERE mi.id = $1 AND mi.available = TRUE AND mi.walkin_only = FALSE AND cat.walkin_only = FALSE
       )
       ON CONFLICT (menu_item_id, reviewer_key_hash)
       DO UPDATE SET rating = EXCLUDED.rating,
                     review_text = EXCLUDED.review_text,
                     updated_at = NOW()
       RETURNING rating, review_text AS "reviewText", created_at AS "createdAt", updated_at AS "updatedAt"`,
      [menuItemId, reviewerKeyHash, numericRating, text]
    );

    if (savedResult.rows.length === 0) {
      res.status(404).json({ error: "Available menu item not found." });
      return;
    }

    const summaryResult = await query(
      `SELECT COUNT(*)::INTEGER AS "reviewCount",
              ROUND(AVG(rating)::numeric, 1)::DOUBLE PRECISION AS "averageRating"
       FROM menu_item_reviews WHERE menu_item_id = $1`,
      [menuItemId]
    );
    res.status(201).json({
      review: savedResult.rows[0],
      ...summaryResult.rows[0],
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to save item review", details: err.message });
  }
});

// POST /api/menu (Admin only)
router.post("/menu", requirePermission("menu"), async (req: Request, res: Response) => {
  try {
    const {
      name,
      description,
      price,
      imageUrl,
      categoryId,
      available = true,
      sortOrder = 0,
      isVeg = true,
      isBestseller = false,
      isSpicy = false,
      trackInventory = false,
      inventoryQuantity = 0,
      inventoryUnit = "portions",
      lowStockThreshold = 5,
      sizes = [],
      walkinOnly = false,
    } = req.body || {};

    const normalizedSizes = normalizeSizes(sizes);
    const resolvedPrice =
      (price === undefined || price === null || price === "") && normalizedSizes.length > 0
        ? normalizedSizes[0].price
        : Number(price);

    if (!name || !Number.isFinite(resolvedPrice) || !categoryId) {
      res.status(400).json({ error: "Name, price, and categoryId are required." });
      return;
    }

    const safeImageUrl = sanitizeSafeUrl(imageUrl);
    if (!safeImageUrl.ok) {
      res.status(400).json({ error: `Invalid imageUrl: ${safeImageUrl.error}` });
      return;
    }

    const qty = Math.max(0, Number(inventoryQuantity) || 0);
    const result = await query(
      `INSERT INTO menu_items (
        name, description, price, image_url, category_id, available, sort_order, is_veg, is_bestseller, is_spicy,
        track_inventory, inventory_quantity, inventory_unit, low_stock_threshold, sizes, walkin_only
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16)
      RETURNING 
        id, name, description, price, image_url AS "imageUrl", category_id AS "categoryId",
        available, walkin_only AS "walkinOnly", sort_order AS "sortOrder", is_veg AS "isVeg", is_bestseller AS "isBestseller", is_spicy AS "isSpicy",
        track_inventory AS "trackInventory", inventory_quantity AS "inventoryQuantity",
        inventory_unit AS "inventoryUnit", low_stock_threshold AS "lowStockThreshold",
        COALESCE(sizes, '[]'::jsonb) AS sizes`,
      [
        name.trim(),
        description || null,
        resolvedPrice,
        safeImageUrl.value,
        Number(categoryId),
        Boolean(available),
        Number(sortOrder),
        Boolean(isVeg),
        Boolean(isBestseller),
        Boolean(isSpicy),
        Boolean(trackInventory),
        qty,
        String(inventoryUnit || "portions").trim(),
        Math.max(0, Number(lowStockThreshold) || 5),
        JSON.stringify(normalizedSizes),
        Boolean(walkinOnly),
      ]
    );

    const createdItem = result.rows[0];

    // If opening stock provided with tracking enabled, record initial movement
    if (Boolean(trackInventory) && qty > 0) {
      const adminEmail = (req as any).admin?.email || "admin";
      await query(
        `INSERT INTO inventory_movements (
          menu_item_id, movement_type, quantity, balance_after, unit, reason, performed_by, created_at
        ) VALUES ($1, 'opening_stock', $2, $3, $4, 'Opening stock on creation', $5, NOW())`,
        [createdItem.id, qty, qty, createdItem.inventoryUnit, adminEmail]
      );
    }

    res.status(201).json(createdItem);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to create menu item", details: err.message });
  }
});

// PATCH /api/menu/:id (Admin only)
router.patch("/menu/:id", requirePermission("menu"), async (req: Request, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const {
      name,
      description,
      price,
      imageUrl,
      categoryId,
      available,
      sortOrder,
      isVeg,
      isBestseller,
      isSpicy,
      trackInventory,
      inventoryQuantity,
      inventoryUnit,
      lowStockThreshold,
      sizes,
      walkinOnly,
    } = req.body || {};

    const updates: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (name !== undefined) { updates.push(`name = $${idx++}`); values.push(String(name).trim()); }
    if (description !== undefined) { updates.push(`description = $${idx++}`); values.push(description); }
    if (price !== undefined) { updates.push(`price = $${idx++}`); values.push(Number(price)); }
    if (imageUrl !== undefined) {
      const safeImageUrl = sanitizeSafeUrl(imageUrl);
      if (!safeImageUrl.ok) {
        res.status(400).json({ error: `Invalid imageUrl: ${safeImageUrl.error}` });
        return;
      }
      updates.push(`image_url = $${idx++}`);
      values.push(safeImageUrl.value);
    }
    if (categoryId !== undefined) { updates.push(`category_id = $${idx++}`); values.push(Number(categoryId)); }
    if (available !== undefined) { updates.push(`available = $${idx++}`); values.push(Boolean(available)); }
    if (sortOrder !== undefined) { updates.push(`sort_order = $${idx++}`); values.push(Number(sortOrder)); }
    if (isVeg !== undefined) { updates.push(`is_veg = $${idx++}`); values.push(Boolean(isVeg)); }
    if (isBestseller !== undefined) { updates.push(`is_bestseller = $${idx++}`); values.push(Boolean(isBestseller)); }
    if (isSpicy !== undefined) { updates.push(`is_spicy = $${idx++}`); values.push(Boolean(isSpicy)); }
    if (trackInventory !== undefined) { updates.push(`track_inventory = $${idx++}`); values.push(Boolean(trackInventory)); }
    if (inventoryQuantity !== undefined) { updates.push(`inventory_quantity = $${idx++}`); values.push(Math.max(0, Number(inventoryQuantity))); }
    if (inventoryUnit !== undefined) { updates.push(`inventory_unit = $${idx++}`); values.push(String(inventoryUnit).trim()); }
    if (lowStockThreshold !== undefined) { updates.push(`low_stock_threshold = $${idx++}`); values.push(Math.max(0, Number(lowStockThreshold))); }
    if (sizes !== undefined) { updates.push(`sizes = $${idx++}::jsonb`); values.push(JSON.stringify(normalizeSizes(sizes))); }
    if (walkinOnly !== undefined) { updates.push(`walkin_only = $${idx++}`); values.push(Boolean(walkinOnly)); }

    if (updates.length === 0) {
      res.status(400).json({ error: "No fields provided to update." });
      return;
    }

    values.push(id);
    const result = await query(
      `UPDATE menu_items SET ${updates.join(", ")} WHERE id = $${idx}
       RETURNING id, name, description, price, image_url AS "imageUrl", category_id AS "categoryId",
       available, walkin_only AS "walkinOnly", sort_order AS "sortOrder", is_veg AS "isVeg", is_bestseller AS "isBestseller", is_spicy AS "isSpicy",
       track_inventory AS "trackInventory", inventory_quantity AS "inventoryQuantity",
       inventory_unit AS "inventoryUnit", low_stock_threshold AS "lowStockThreshold",
       COALESCE(sizes, '[]'::jsonb) AS sizes`,
      values
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: "Menu item not found." });
      return;
    }

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to update menu item", details: err.message });
  }
});

// DELETE /api/menu/:id (Admin only)
router.delete("/menu/:id", requirePermission("menu"), async (req: Request, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (!id) {
      res.status(400).json({ error: "Invalid menu item ID." });
      return;
    }

    // Check if menu item has order history or recipes
    const [orderCheck, recipeCheck] = await Promise.all([
      query("SELECT COUNT(*) FROM order_items WHERE menu_item_id = $1", [id]),
      query("SELECT COUNT(*) FROM menu_item_recipes WHERE menu_item_id = $1", [id]),
    ]);

    const orderCount = parseInt(orderCheck.rows[0]?.count || "0", 10);
    const recipeCount = parseInt(recipeCheck.rows[0]?.count || "0", 10);

    if (orderCount > 0 || recipeCount > 0) {
      // Preserve historical orders and recipe configuration: mark unavailable instead of deleting
      await query("UPDATE menu_items SET available = false WHERE id = $1", [id]);
      res.json({
        success: true,
        message: "Menu item has order history or recipes. Marked as unavailable to preserve audit history.",
        id,
        archived: true,
      });
      return;
    }

    const result = await query("DELETE FROM menu_items WHERE id = $1 RETURNING id", [id]);
    if (result.rows.length === 0) {
      res.status(404).json({ error: "Menu item not found." });
      return;
    }
    res.json({ success: true, message: "Menu item deleted", id });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to delete menu item", details: err.message });
  }
});

// POST /api/menu/import - Bulk import/upsert categories + menu items from CSV
router.post(
  "/menu/import",
  requirePermission("menu"),
  uploadCsvMiddleware,
  async (req: Request, res: Response) => {
    const csvText = extractCsvText(req);
    if (!csvText.trim()) {
      res.status(400).json({ error: "No CSV file or content uploaded." });
      return;
    }

    const rows = parseCsvRows(csvText);
    if (rows.length === 0) {
      res.status(400).json({ error: "CSV contains no data rows." });
      return;
    }

    const adminEmail = (req as any).admin?.email || "admin";
    const errors: { line: number; message: string }[] = [];
    let created = 0;
    let updated = 0;
    let categoriesCreated = 0;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const catRes = await client.query("SELECT id, name FROM categories");
      const categoryByLowerName = new Map<string, number>();
      let maxCatSort = catRes.rows.length;
      for (const c of catRes.rows) {
        categoryByLowerName.set(String(c.name).trim().toLowerCase(), c.id);
      }

      const itemRes = await client.query("SELECT id, LOWER(TRIM(name)) AS lname, category_id FROM menu_items");
      const existingItemByKey = new Map<string, number>();
      for (const it of itemRes.rows) {
        existingItemByKey.set(`${it.category_id}:${it.lname}`, it.id);
      }

      for (const { lineNumber, data } of rows) {
        const name = (data.name || data.itemname || "").trim();
        const categoryName = (data.category || data.categoryname || "").trim();
        if (!name || !categoryName) {
          errors.push({ line: lineNumber, message: "Missing required name or category." });
          continue;
        }

        const sizes = normalizeSizes(parseCsvSizes(data.sizes));
        const rawPrice = data.price;
        const parsedPrice =
          (!rawPrice || rawPrice.trim() === "") && sizes.length > 0
            ? sizes[0].price
            : Number(rawPrice);

        if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
          errors.push({ line: lineNumber, message: `Invalid price for "${name}".` });
          continue;
        }

        const rawImage = data.imageurl || data.image || "";
        const safeImg = sanitizeSafeUrl(rawImage || null);
        if (!safeImg.ok) {
          errors.push({ line: lineNumber, message: `Invalid image_url for "${name}": ${safeImg.error}` });
          continue;
        }

        const catKey = categoryName.toLowerCase();
        let categoryId = categoryByLowerName.get(catKey);
        if (!categoryId) {
          maxCatSort += 1;
          const newCat = await client.query(
            "INSERT INTO categories (name, sort_order) VALUES ($1, $2) RETURNING id",
            [categoryName, maxCatSort],
          );
          categoryId = newCat.rows[0].id as number;
          categoryByLowerName.set(catKey, categoryId);
          categoriesCreated++;
        }

        const available = parseCsvBoolean(data.available, true);
        const isVeg = parseCsvBoolean(data.isveg ?? data.veg ?? data.diet, true);
        const isBestseller = parseCsvBoolean(data.isbestseller ?? data.bestseller, false);
        const isSpicy = parseCsvBoolean(data.isspicy ?? data.spicy, false);
        const sortOrder = Number.isFinite(Number(data.sortorder)) ? Math.trunc(Number(data.sortorder)) : 0;
        const trackInventory = parseCsvBoolean(data.trackinventory, false);
        const invQty = Math.max(0, Number(data.inventoryquantity) || 0);
        const invUnit = (data.inventoryunit || "portions").trim() || "portions";
        const lowThreshold = Math.max(0, Number(data.lowstockthreshold) || 5);
        const walkinOnly = parseCsvBoolean(data.walkinonly ?? data.walkin_only, false);
        const description = data.description ? data.description.trim() : null;

        const itemKey = `${categoryId}:${name.toLowerCase()}`;
        const existingId = existingItemByKey.get(itemKey);

        if (existingId) {
          await client.query(
            `UPDATE menu_items
             SET description = $1, price = $2, image_url = COALESCE($3, image_url),
                 available = $4, sort_order = $5, is_veg = $6, is_bestseller = $7, is_spicy = $8,
                 track_inventory = $9, inventory_quantity = $10, inventory_unit = $11,
                 low_stock_threshold = $12, sizes = $13::jsonb, walkin_only = $14
             WHERE id = $15`,
            [
              description,
              parsedPrice,
              safeImg.value,
              available,
              sortOrder,
              isVeg,
              isBestseller,
              isSpicy,
              trackInventory,
              invQty,
              invUnit,
              lowThreshold,
              JSON.stringify(sizes),
              walkinOnly,
              existingId,
            ],
          );
          updated++;
        } else {
          const ins = await client.query(
            `INSERT INTO menu_items (
               name, description, price, image_url, category_id, available, sort_order,
               is_veg, is_bestseller, is_spicy, track_inventory, inventory_quantity,
               inventory_unit, low_stock_threshold, sizes, walkin_only
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16)
             RETURNING id`,
            [
              name,
              description,
              parsedPrice,
              safeImg.value,
              categoryId,
              available,
              sortOrder,
              isVeg,
              isBestseller,
              isSpicy,
              trackInventory,
              invQty,
              invUnit,
              lowThreshold,
              JSON.stringify(sizes),
              walkinOnly,
            ],
          );
          const createdId = ins.rows[0].id as number;
          existingItemByKey.set(itemKey, createdId);
          if (trackInventory && invQty > 0) {
            await client.query(
              `INSERT INTO inventory_movements (
                 menu_item_id, movement_type, quantity, balance_after, unit, reason, performed_by, created_at
               ) VALUES ($1, 'opening_stock', $2, $3, $4, 'Opening stock via CSV import', $5, NOW())`,
              [createdId, invQty, invQty, invUnit, adminEmail],
            );
          }
          created++;
        }
      }

      await client.query("COMMIT");
      res.json({ created, updated, categoriesCreated, errors });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      res.status(500).json({ error: "Failed to import menu CSV", details: err.message });
    } finally {
      client.release();
    }
  },
);

export default router;

