import { Router, Request, Response } from "express";
import multer from "multer";
import { requirePermission } from "../lib/auth.js";
import {
  buildBackupArchive,
  createServerBackup,
  deleteServerBackupFile,
  getBackupSummary,
  listServerBackups,
  pruneServerBackups,
  readServerBackupFile,
  restoreBackupArchive,
} from "../lib/backup.js";

const router = Router();
router.use(requirePermission("backups"));

const uploadBackupFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

// GET /api/backups/summary - Live counts & storage sizes + server backup history
router.get("/summary", async (_req: Request, res: Response) => {
  try {
    await pruneServerBackups(1);
    const [summary, backups] = await Promise.all([getBackupSummary(), listServerBackups()]);
    res.json({ summary, serverBackups: backups });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to load backup summary", details: err.message });
  }
});

// GET /api/backups/export - Generate & download complete gzipped snapshot (.lcbackup.gz)
router.get("/export", async (_req: Request, res: Response) => {
  try {
    const { filename, buffer } = await buildBackupArchive();
    res.setHeader("Content-Type", "application/gzip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Backup-Filename", filename);
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to export backup", details: err.message });
  }
});

// POST /api/backups/server - Save a snapshot in the server backup volume (keeps only latest)
router.post("/server", async (_req: Request, res: Response) => {
  try {
    const created = await createServerBackup(1);
    res.status(201).json(created);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to create server backup", details: err.message });
  }
});

// GET /api/backups/server/:filename - Download a specific server snapshot
router.get("/server/:filename", async (req: Request, res: Response) => {
  try {
    const filename = String(req.params.filename || "");
    const buffer = await readServerBackupFile(filename);
    res.setHeader("Content-Type", "application/gzip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err: any) {
    res.status(err.status || 404).json({ error: err.message || "Backup not found" });
  }
});

// POST /api/backups/server/:filename/restore - Restore directly from a server snapshot
router.post("/server/:filename/restore", async (req: Request, res: Response) => {
  try {
    const filename = String(req.params.filename || "");
    const buffer = await readServerBackupFile(filename);
    const result = await restoreBackupArchive(buffer);
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(err.status || 500).json({ error: err.message || "Failed to restore backup" });
  }
});

// DELETE /api/backups/server/:filename - Remove a server snapshot
router.delete("/server/:filename", async (req: Request, res: Response) => {
  try {
    const filename = String(req.params.filename || "");
    await deleteServerBackupFile(filename);
    res.json({ deleted: true });
  } catch (err: any) {
    res.status(err.status || 404).json({ error: err.message || "Backup not found" });
  }
});

// POST /api/backups/restore - Restore full DB + uploaded images from an uploaded .lcbackup.gz file
router.post(
  "/restore",
  uploadBackupFile.single("file"),
  async (req: Request, res: Response) => {
    try {
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: "No backup file uploaded." });
        return;
      }
      const result = await restoreBackupArchive(req.file.buffer);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to restore backup" });
    }
  },
);

export default router;
