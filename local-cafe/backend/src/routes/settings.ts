import { Router, Request, Response } from "express";
import { query } from "../db/index.js";
import { requireAdmin } from "../lib/auth.js";
import { sanitizeSafeUrl } from "../lib/security.js";

const router = Router();

async function getOrCreateSettings() {
  const existing = await query("SELECT * FROM restaurant_settings LIMIT 1");
  if (existing.rows.length > 0) {
    return existing.rows[0];
  }

  const created = await query(`
    INSERT INTO restaurant_settings (
      restaurant_name, address, whatsapp_number, opening_hours, logo_url, banner_url, primary_color, tagline
    ) VALUES (
      'Kusum Kunja Café', '', '', 'Mon–Sun: 8 AM – 10 PM', NULL, NULL, '#c9a96e', 'Crafted with passion, served with love'
    ) RETURNING *
  `);
  return created.rows[0];
}

// GET /api/settings
router.get("/settings", async (_req: Request, res: Response) => {
  try {
    const settings = await getOrCreateSettings();
    const hasLocation =
      settings.latitude !== null &&
      settings.latitude !== undefined &&
      settings.longitude !== null &&
      settings.longitude !== undefined;

    res.json({
      id: settings.id,
      restaurantName: settings.restaurant_name,
      address: settings.address,
      gstin: settings.gstin,
      phoneNumber: settings.phone_number,
      whatsappNumber: settings.whatsapp_number,
      openingHours: settings.opening_hours,
      logoUrl: settings.logo_url,
      bannerUrl: settings.banner_url,
      primaryColor: settings.primary_color,
      tagline: settings.tagline,
      latitude: settings.latitude !== null && settings.latitude !== undefined ? Number(settings.latitude) : null,
      longitude: settings.longitude !== null && settings.longitude !== undefined ? Number(settings.longitude) : null,
      hasLocationConfigured: hasLocation,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch settings", details: err.message });
  }
});

// PATCH /api/settings (Admin only)
router.patch("/settings", requireAdmin, async (req: Request, res: Response) => {
  try {
    const settings = await getOrCreateSettings();
    const {
      restaurantName,
      address,
      gstin,
      phoneNumber,
      whatsappNumber,
      openingHours,
      logoUrl,
      bannerUrl,
      primaryColor,
      tagline,
      latitude,
      longitude,
    } = req.body || {};

    const updates: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (restaurantName !== undefined) { updates.push(`restaurant_name = $${idx++}`); values.push(restaurantName); }
    if (address !== undefined) { updates.push(`address = $${idx++}`); values.push(address); }
    if (gstin !== undefined) { updates.push(`gstin = $${idx++}`); values.push(gstin); }
    if (phoneNumber !== undefined) { updates.push(`phone_number = $${idx++}`); values.push(phoneNumber); }
    if (whatsappNumber !== undefined) { updates.push(`whatsapp_number = $${idx++}`); values.push(whatsappNumber); }
    if (openingHours !== undefined) { updates.push(`opening_hours = $${idx++}`); values.push(openingHours); }
    if (logoUrl !== undefined) {
      const checked = sanitizeSafeUrl(logoUrl);
      if (!checked.ok) {
        res.status(400).json({ error: `Invalid logoUrl: ${checked.error}` });
        return;
      }
      updates.push(`logo_url = $${idx++}`);
      values.push(checked.value);
    }
    if (bannerUrl !== undefined) {
      const checked = sanitizeSafeUrl(bannerUrl);
      if (!checked.ok) {
        res.status(400).json({ error: `Invalid bannerUrl: ${checked.error}` });
        return;
      }
      updates.push(`banner_url = $${idx++}`);
      values.push(checked.value);
    }
    if (primaryColor !== undefined) { updates.push(`primary_color = $${idx++}`); values.push(primaryColor); }
    if (tagline !== undefined) { updates.push(`tagline = $${idx++}`); values.push(tagline); }

    if (latitude !== undefined) {
      if (latitude === null || latitude === "") {
        updates.push(`latitude = $${idx++}`);
        values.push(null);
      } else {
        const parsedLat = parseFloat(String(latitude));
        if (isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90) {
          res.status(400).json({ error: "Invalid latitude. Must be a decimal number between -90 and 90." });
          return;
        }
        updates.push(`latitude = $${idx++}`);
        values.push(parsedLat);
      }
    }

    if (longitude !== undefined) {
      if (longitude === null || longitude === "") {
        updates.push(`longitude = $${idx++}`);
        values.push(null);
      } else {
        const parsedLon = parseFloat(String(longitude));
        if (isNaN(parsedLon) || parsedLon < -180 || parsedLon > 180) {
          res.status(400).json({ error: "Invalid longitude. Must be a decimal number between -180 and 180." });
          return;
        }
        updates.push(`longitude = $${idx++}`);
        values.push(parsedLon);
      }
    }

    if (updates.length === 0) {
      res.status(400).json({ error: "No fields to update." });
      return;
    }

    values.push(settings.id);
    const result = await query(
      `UPDATE restaurant_settings SET ${updates.join(", ")} WHERE id = $${idx} RETURNING *`,
      values
    );

    const updated = result.rows[0];
    const hasLocation =
      updated.latitude !== null &&
      updated.latitude !== undefined &&
      updated.longitude !== null &&
      updated.longitude !== undefined;

    res.json({
      id: updated.id,
      restaurantName: updated.restaurant_name,
      address: updated.address,
      gstin: updated.gstin,
      phoneNumber: updated.phone_number,
      whatsappNumber: updated.whatsapp_number,
      openingHours: updated.opening_hours,
      logoUrl: updated.logo_url,
      bannerUrl: updated.banner_url,
      primaryColor: updated.primary_color,
      tagline: updated.tagline,
      latitude: updated.latitude !== null && updated.latitude !== undefined ? Number(updated.latitude) : null,
      longitude: updated.longitude !== null && updated.longitude !== undefined ? Number(updated.longitude) : null,
      hasLocationConfigured: hasLocation,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to update settings", details: err.message });
  }
});

export default router;

