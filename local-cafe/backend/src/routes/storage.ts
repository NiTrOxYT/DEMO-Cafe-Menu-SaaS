import fs from "fs/promises";
import { Router, Request, Response } from "express";
import { upload } from "../lib/storage.js";
import { requirePermission } from "../lib/auth.js";
import { detectImageType } from "../lib/security.js";

const router = Router();

// Standard multipart form file upload
router.post("/upload", requirePermission("menu", "settings"), upload.single("file"), async (req: Request, res: Response) => {
  if (!req.file) {
    res.status(400).json({ error: "No image file provided." });
    return;
  }

  const magicExt = await detectImageType(req.file.path).catch(() => null);
  if (!magicExt) {
    await fs.unlink(req.file.path).catch(() => {});
    res.status(400).json({ error: "Invalid image content. Only real JPEG, PNG, or WebP images are allowed." });
    return;
  }

  const url = `/uploads/${req.file.filename}`;
  res.json({
    url,
    filename: req.file.filename,
    size: req.file.size,
    mimetype: req.file.mimetype,
  });
});

// Presigned URL compatibility endpoint
router.post("/uploads/request-url", requirePermission("menu", "settings"), (_req: Request, res: Response) => {
  res.json({
    uploadURL: "/api/storage/upload",
    method: "POST",
  });
});

export default router;

