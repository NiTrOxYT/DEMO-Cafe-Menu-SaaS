import crypto from "crypto";
import { Router, Request, Response, NextFunction } from "express";
import { pool, query } from "../db/index.js";
import { applyJobStatusToDb, reconcileStaleProcessingJobs, waitForPrintAgentJob } from "../lib/printerClient.js";

const router = Router();

function hashAgentToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

async function getSettingsPayload() {
  const res = await query(
    `SELECT auto_print_kot, allow_customer_bill_print, selected_printer_name,
            printer_paper_width_mm, printer_printable_width_mm, printer_columns,
            printer_left_margin_dots, printer_printable_width_dots, printer_horizontal_offset_mm,
            printer_font, printer_cut_enabled
     FROM restaurant_settings LIMIT 1`,
  );
  const row = res.rows[0] || {};
  return {
    autoPrintKot: row.auto_print_kot !== false,
    allowCustomerBillPrint: row.allow_customer_bill_print !== false,
    selectedPrinterName: row.selected_printer_name || null,
    paperWidthMm: Number(row.printer_paper_width_mm) === 58 ? 58 : 80,
    printableWidthMm: Number(row.printer_printable_width_mm) || 72,
    columns: Number(row.printer_columns) || 48,
    leftMarginDots: Number(row.printer_left_margin_dots ?? 0),
    printableWidthDots: Number(row.printer_printable_width_dots ?? 0),
    horizontalOffsetMm: Number(row.printer_horizontal_offset_mm ?? -4.1),
    font: String(row.printer_font || "A").toUpperCase() === "B" ? "B" : "A",
    cutEnabled: row.printer_cut_enabled !== false,
  };
}

/**
 * Dedicated authentication middleware for outbound Windows Print Agents.
 * Expects `x-agent-id` header and `Authorization: Bearer <agentToken>` (or `x-agent-token`).
 */
export async function requirePrintAgent(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const agentId = String(req.get("x-agent-id") || "").trim();
    const bearer = req.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
    const token = bearer || String(req.get("x-agent-token") || "").trim();

    if (!agentId || !token) {
      res.status(401).json({ error: "Missing print agent credentials." });
      return;
    }

    const agentRes = await query(
      `SELECT id, agent_id, token_hash, label, is_active
       FROM print_agents
       WHERE agent_id = $1`,
      [agentId],
    );

    if (agentRes.rows.length === 0 || !agentRes.rows[0].is_active) {
      res.status(401).json({ error: "Invalid or revoked print agent." });
      return;
    }

    const agent = agentRes.rows[0];
    const incomingHash = hashAgentToken(token);
    if (!timingSafeHexEqual(incomingHash, agent.token_hash)) {
      res.status(401).json({ error: "Invalid print agent token." });
      return;
    }

    (req as any).printAgent = agent;
    next();
  } catch (err) {
    res.status(500).json({ error: "Agent authentication error" });
  }
}

// POST /api/print-agent/register - Register/refresh Windows agent presence and printers
router.post("/register", requirePrintAgent, async (req: Request, res: Response) => {
  try {
    const agent = (req as any).printAgent;
    const {
      label,
      printerName,
      printerOnline = false,
      printerReason = null,
      availablePrinters = [],
      agentVersion = null,
    } = req.body || {};

    await query(
      `UPDATE print_agents
       SET label = COALESCE($1, label),
           printer_name = COALESCE($2, printer_name),
           printer_online = $3,
           printer_reason = $4,
           available_printers = $5,
           agent_version = COALESCE($6, agent_version),
           status = 'ONLINE',
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE agent_id = $7`,
      [
        label ? String(label).trim().slice(0, 100) : null,
        printerName ? String(printerName).trim().slice(0, 200) : null,
        Boolean(printerOnline),
        printerReason ? String(printerReason).slice(0, 300) : null,
        JSON.stringify(Array.isArray(availablePrinters) ? availablePrinters.slice(0, 50) : []),
        agentVersion ? String(agentVersion).slice(0, 40) : null,
        agent.agent_id,
      ],
    );

    await reconcileStaleProcessingJobs().catch(() => {});
    const settings = await getSettingsPayload();

    res.json({
      registered: true,
      agentId: agent.agent_id,
      settings,
      serverTime: new Date().toISOString(),
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to register print agent", details: err.message });
  }
});

// POST /api/print-agent/heartbeat - Periodic liveness & Windows printer state update
router.post("/heartbeat", requirePrintAgent, async (req: Request, res: Response) => {
  try {
    const agent = (req as any).printAgent;
    const {
      printerName,
      printerOnline = false,
      printerReason = null,
      availablePrinters,
      agentVersion,
    } = req.body || {};

    await query(
      `UPDATE print_agents
       SET printer_name = COALESCE($1, printer_name),
           printer_online = $2,
           printer_reason = $3,
           available_printers = COALESCE($4, available_printers),
           agent_version = COALESCE($5, agent_version),
           status = 'ONLINE',
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE agent_id = $6`,
      [
        printerName !== undefined ? (printerName ? String(printerName).trim().slice(0, 200) : null) : null,
        Boolean(printerOnline),
        printerReason ? String(printerReason).slice(0, 300) : null,
        Array.isArray(availablePrinters) ? JSON.stringify(availablePrinters.slice(0, 50)) : null,
        agentVersion ? String(agentVersion).slice(0, 40) : null,
        agent.agent_id,
      ],
    );

    await reconcileStaleProcessingJobs().catch(() => {});
    const settings = await getSettingsPayload();

    res.json({
      ok: true,
      serverTime: new Date().toISOString(),
      settings,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Heartbeat failed", details: err.message });
  }
});

// GET /api/print-agent/jobs/pending - Non-destructive check for pending jobs count
router.get("/jobs/pending", requirePrintAgent, async (_req: Request, res: Response) => {
  try {
    const pendingRes = await query(
      `SELECT id, print_type, table_number, is_reprint, retry_count, created_at
       FROM print_jobs
       WHERE status = 'PENDING'
         AND (next_retry_at IS NULL OR next_retry_at <= NOW())
       ORDER BY id ASC
       LIMIT 20`,
    );
    res.json({ count: pendingRes.rows.length, jobs: pendingRes.rows });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to check pending print jobs", details: err.message });
  }
});

async function claimPendingJobs(agentId: string, limit: number) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const settingsRes = await client.query(
      "SELECT selected_printer_name FROM restaurant_settings LIMIT 1",
    );
    const defaultPrinterName = settingsRes.rows[0]?.selected_printer_name || null;

    const claimRes = await client.query(
      `WITH next_jobs AS (
         SELECT id
         FROM print_jobs
         WHERE status = 'PENDING'
           AND (next_retry_at IS NULL OR next_retry_at <= NOW())
         ORDER BY id ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE print_jobs pj
       SET status = 'PROCESSING',
           claimed_by_agent_id = $2,
           claimed_at = NOW(),
           error_message = NULL
       FROM next_jobs
       WHERE pj.id = next_jobs.id
       RETURNING pj.*`,
      [limit, agentId],
    );

    // Update kot_records status to PROCESSING for first-time KOT jobs
    const kotIds = claimRes.rows.filter((j) => j.kot_id && !j.is_reprint).map((j) => j.kot_id);
    if (kotIds.length > 0) {
      await client.query(
        `UPDATE kot_records SET status = 'PROCESSING' WHERE id = ANY($1) AND status = 'PENDING'`,
        [kotIds],
      );
    }

    await client.query("COMMIT");

    return claimRes.rows.map((job) => ({
      id: job.id,
      idempotencyKey: job.idempotency_key,
      printType: job.print_type,
      isReprint: Boolean(job.is_reprint),
      orderId: job.order_id,
      sessionId: job.session_id,
      tableNumber: job.table_number,
      printerName: job.printer_name || defaultPrinterName || null,
      retryCount: Number(job.retry_count || 0),
      escposPayload: job.escpos_payload,
      previewText: job.preview_text,
      payloadJson: job.escpos_payload ? null : (job.payload_json || null),
      createdAt: job.created_at,
    }));
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// POST /api/print-agent/jobs/claim - Atomically claims PENDING -> PROCESSING jobs (supports long-polling via waitMs)
router.post("/jobs/claim", requirePrintAgent, async (req: Request, res: Response) => {
  const agent = (req as any).printAgent;
  const limit = Math.min(10, Math.max(1, parseInt(String(req.body?.limit || "5"), 10)));
  const waitMs = Math.min(20000, Math.max(0, parseInt(String(req.body?.waitMs || "0"), 10) || 0));

  try {
    let jobs = await claimPendingJobs(agent.agent_id, limit);

    if (jobs.length === 0 && waitMs > 0) {
      const ac = new AbortController();
      const onClose = () => ac.abort();
      res.on("close", onClose);
      try {
        const woken = await waitForPrintAgentJob(waitMs, ac.signal);
        if (woken && !ac.signal.aborted && !res.writableEnded) {
          jobs = await claimPendingJobs(agent.agent_id, limit);
        }
      } finally {
        res.off("close", onClose);
      }
    }

    if (!res.writableEnded) {
      res.json({ jobs });
    }
  } catch (err: any) {
    if (!res.writableEnded) {
      res.status(500).json({ error: "Failed to claim print jobs", details: err.message });
    }
  }
});

// POST /api/print-agent/jobs/:id/status - Report PRINTED / FAILED / PENDING retry / UNCERTAIN
router.post("/jobs/:id/status", requirePrintAgent, async (req: Request, res: Response) => {
  try {
    const jobId = parseInt(String(req.params.id), 10);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      res.status(400).json({ error: "Invalid print job ID." });
      return;
    }

    const {
      status,
      printerName,
      errorMessage,
      retryCount,
      printedAt,
      nextRetryDelayMs,
      uncertainReason,
    } = req.body || {};

    const allowed = new Set(["PRINTED", "FAILED", "PENDING", "UNCERTAIN"]);
    if (!allowed.has(String(status))) {
      res.status(400).json({ error: "Invalid status value." });
      return;
    }

    const existingRes = await query("SELECT * FROM print_jobs WHERE id = $1", [jobId]);
    if (existingRes.rows.length === 0) {
      res.status(404).json({ error: "Print job not found." });
      return;
    }
    const existing = existingRes.rows[0];

    // Never allow late status callback to overwrite an already-PRINTED job
    if (existing.status === "PRINTED") {
      res.json({ printJob: existing, alreadyFinalized: true });
      return;
    }

    const nextRetryAt =
      status === "PENDING" && Number(nextRetryDelayMs) > 0
        ? new Date(Date.now() + Math.min(300_000, Number(nextRetryDelayMs))).toISOString()
        : null;

    const updated = await applyJobStatusToDb(jobId, {
      status,
      printerName: printerName || null,
      errorMessage: errorMessage ? String(errorMessage).slice(0, 500) : null,
      retryCount: typeof retryCount === "number" ? retryCount : undefined,
      printedAt: printedAt || null,
      nextRetryAt,
      uncertainReason: uncertainReason ? String(uncertainReason).slice(0, 400) : null,
    });

    res.json({ printJob: updated });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to update print job status", details: err.message });
  }
});

export default router;
