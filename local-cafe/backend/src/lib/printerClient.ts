import { query } from "../db/index.js";
import { broadcastPrintJobUpdated } from "../socket.js";

const jobWaiters = new Set<() => void>();
const jobSettlementWaiters = new Map<number, Set<(job: any) => void>>();

function notifyJobSettlement(job: any): void {
  if (!job?.id) return;
  const listeners = jobSettlementWaiters.get(job.id);
  if (!listeners || listeners.size === 0) return;
  if (job.status !== "PENDING" || job.error_message || job.next_retry_at) {
    const callbacks = Array.from(listeners);
    jobSettlementWaiters.delete(job.id);
    for (const cb of callbacks) cb(job);
  }
}

export function waitForJobSettlement(jobId: number, timeoutMs = 4500): Promise<any | null> {
  if (timeoutMs <= 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (job: any | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const set = jobSettlementWaiters.get(jobId);
      if (set) {
        set.delete(onSettled);
        if (set.size === 0) jobSettlementWaiters.delete(jobId);
      }
      resolve(job);
    };
    const onSettled = (job: any) => finish(job);
    const timer = setTimeout(() => finish(null), timeoutMs);
    let set = jobSettlementWaiters.get(jobId);
    if (!set) {
      set = new Set();
      jobSettlementWaiters.set(jobId, set);
    }
    set.add(onSettled);
  });
}

export function notifyPrintAgentJobReady(): void {
  if (jobWaiters.size === 0) return;
  const waiters = Array.from(jobWaiters);
  jobWaiters.clear();
  for (const wake of waiters) wake();
}

export function waitForPrintAgentJob(timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
  if (timeoutMs <= 0 || signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (woken: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      jobWaiters.delete(onWake);
      signal?.removeEventListener("abort", onAbort);
      resolve(woken);
    };
    const onWake = () => finish(true);
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    jobWaiters.add(onWake);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface PrinterServiceStatus {
  serviceOnline: boolean;
  driver?: string;
  printer: {
    online: boolean;
    reason: string;
    printerName: string;
    portName?: string | null;
  };
  queue?: {
    pendingCount: number;
    failedCount: number;
    printedCount: number;
    totalJobs: number;
  };
}

export function getPrinterServiceConfig() {
  return {
    url: (process.env.PRINTER_SERVICE_URL || "http://host.docker.internal:9105").replace(/\/+$/, ""),
    token: process.env.PRINTER_SERVICE_TOKEN || "",
  };
}

async function serviceFetch(path: string, init: RequestInit = {}, timeoutMs = 4000): Promise<Response> {
  const { url, token } = getPrinterServiceConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    return await fetch(`${url}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPrinterStatus(): Promise<PrinterServiceStatus> {
  try {
    const res = await serviceFetch("/status", { method: "GET" }, 3000);
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      return {
        serviceOnline: false,
        printer: {
          online: false,
          reason: `Printer service returned ${res.status}: ${text}`,
          printerName: "Unavailable",
        },
      };
    }
    return (await res.json()) as PrinterServiceStatus;
  } catch (err: any) {
    return {
      serviceOnline: false,
      printer: {
        online: false,
        reason: err?.name === "AbortError"
          ? "Windows printer service timed out"
          : `Windows printer service unreachable (${err?.message || "offline"})`,
        printerName: "Disconnected",
      },
    };
  }
}

export async function fetchAvailablePrinters(): Promise<any[]> {
  const res = await serviceFetch("/printers", { method: "GET" }, 4000);
  if (!res.ok) {
    throw new Error(`Printer service returned ${res.status}`);
  }
  const data = (await res.json()) as { printers?: any[] };
  return data.printers || [];
}

export async function hasRegisteredOutboundAgents(): Promise<boolean> {
  try {
    const res = await query(
      "SELECT EXISTS(SELECT 1 FROM print_agents WHERE is_active = TRUE) AS exists",
    );
    return Boolean(res.rows[0]?.exists);
  } catch {
    return false;
  }
}

export async function hasLiveOnlineOutboundAgent(): Promise<boolean> {
  try {
    const res = await query(
      `SELECT EXISTS(
         SELECT 1
         FROM print_agents
         WHERE is_active = TRUE
           AND printer_online = TRUE
           AND last_heartbeat_at IS NOT NULL
           AND last_heartbeat_at > NOW() - INTERVAL '45 seconds'
       ) AS exists`,
    );
    return Boolean(res.rows[0]?.exists);
  } catch {
    return false;
  }
}

export async function isAnyPrinterOnlineNow(): Promise<boolean> {
  if (await hasLiveOnlineOutboundAgent()) {
    return true;
  }
  if (process.env.DISABLE_LEGACY_PRINTER_PUSH === "true" || (await hasRegisteredOutboundAgents())) {
    return false;
  }
  const legacy = await fetchPrinterStatus();
  return Boolean(legacy.serviceOnline && legacy.printer?.online);
}

export async function dispatchPrintJob(
  jobRow: {
    id: number;
    print_type: "KOT" | "INVOICE" | "TEST" | "CALIBRATION";
    idempotency_key: string;
    escpos_payload: string;
    preview_text: string | null;
    printer_name: string | null;
    session_id: number | null;
    kot_id: number | null;
    invoice_id: number | null;
    metadata?: Record<string, any>;
  },
  options: { waitForSettlement?: boolean } = {}
): Promise<{
  status: "PENDING" | "PROCESSING" | "PRINTED" | "FAILED" | "UNCERTAIN";
  printerName?: string | null;
  errorMessage?: string | null;
  retryCount?: number;
  printedAt?: string | null;
}> {
  const waitForSettlement = options.waitForSettlement !== false;

  // When an outbound Windows Print Agent is registered (recommended for cloud-hosted Docker + café PC),
  // wake the agent poller and optionally await real spooler confirmation if a live printer is connected.
  if (process.env.DISABLE_LEGACY_PRINTER_PUSH === "true" || (await hasRegisteredOutboundAgents())) {
    const liveOnline = waitForSettlement ? await hasLiveOnlineOutboundAgent() : false;
    const waitPromise = waitForSettlement && liveOnline ? waitForJobSettlement(jobRow.id, 4500) : null;
    notifyPrintAgentJobReady();
    if (waitPromise) {
      const settled = await waitPromise;
      if (settled) {
        return {
          status: settled.status,
          printerName: settled.printer_name || jobRow.printer_name,
          errorMessage: settled.error_message || null,
          retryCount: settled.retry_count ?? 0,
          printedAt: settled.printed_at || null,
        };
      }
    }
    return {
      status: "PENDING",
      printerName: jobRow.printer_name,
      errorMessage: null,
    };
  }

  if (!waitForSettlement) {
    setImmediate(() => {
      serviceFetch(
        "/print",
        {
          method: "POST",
          body: JSON.stringify({
            jobId: jobRow.id,
            idempotencyKey: jobRow.idempotency_key,
            printType: jobRow.print_type,
            printerName: jobRow.printer_name || undefined,
            escposBase64: jobRow.escpos_payload,
            previewText: jobRow.preview_text,
            metadata: jobRow.metadata || {},
            immediate: true,
          }),
        },
        12000
      )
        .then(async (res) => {
          const body = (await res.json().catch(() => ({}))) as { job?: any; error?: string };
          if (!res.ok && !body.job) {
            await applyJobStatusToDb(jobRow.id, {
              status: "FAILED",
              errorMessage: body.error || `Printer service HTTP ${res.status}`,
            });
            return;
          }
          const svcJob = body.job;
          await applyJobStatusToDb(jobRow.id, {
            status: svcJob?.status || "PENDING",
            printerName: svcJob?.printerName || jobRow.printer_name,
            errorMessage: svcJob?.errorMessage || null,
            retryCount: svcJob?.retryCount ?? 0,
            printedAt: svcJob?.printedAt || null,
          });
        })
        .catch(() => {
          // Leave PENDING for polling/recovery without failing the caller's HTTP response
        });
    });
    return {
      status: "PENDING",
      printerName: jobRow.printer_name,
      errorMessage: null,
    };
  }

  try {
    const res = await serviceFetch(
      "/print",
      {
        method: "POST",
        body: JSON.stringify({
          jobId: jobRow.id,
          idempotencyKey: jobRow.idempotency_key,
          printType: jobRow.print_type,
          printerName: jobRow.printer_name || undefined,
          escposBase64: jobRow.escpos_payload,
          previewText: jobRow.preview_text,
          metadata: jobRow.metadata || {},
          immediate: true,
        }),
      },
      12000
    );

    const body = (await res.json().catch(() => ({}))) as { job?: any; error?: string };
    if (!res.ok && !body.job) {
      return {
        status: "FAILED",
        errorMessage: body.error || `Printer service HTTP ${res.status}`,
      };
    }

    const svcJob = body.job;
    return {
      status: svcJob?.status || "PENDING",
      printerName: svcJob?.printerName || jobRow.printer_name,
      errorMessage: svcJob?.errorMessage || null,
      retryCount: svcJob?.retryCount ?? 0,
      printedAt: svcJob?.printedAt || null,
    };
  } catch (err: any) {
    // Keep PENDING so outbound polling agent or local recovery handles dispatch without spurious errors.
    return {
      status: "PENDING",
      errorMessage: null,
    };
  }
}

export async function triggerRetryOnService(jobId: number): Promise<any> {
  const res = await serviceFetch(`/jobs/${jobId}/retry`, { method: "POST" }, 12000);
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 202) {
    throw new Error((body as any).error || `Printer service returned ${res.status}`);
  }
  return (body as any).job;
}

export async function applyJobStatusToDb(
  jobId: number,
  result: {
    status: "PENDING" | "PROCESSING" | "PRINTED" | "FAILED" | "UNCERTAIN";
    printerName?: string | null;
    errorMessage?: string | null;
    retryCount?: number;
    printedAt?: string | null;
    nextRetryAt?: string | null;
    uncertainReason?: string | null;
  }
) {
  const updated = await query(
    `UPDATE print_jobs
     SET status = CASE
           WHEN print_jobs.status = 'PRINTED' THEN print_jobs.status
           WHEN $1::text = 'PENDING' AND $3::text IS NULL AND $5::timestamptz IS NULL AND print_jobs.status <> 'PENDING' THEN print_jobs.status
           ELSE $1::text
         END,
         printer_name = COALESCE($2::text, printer_name),
         error_message = CASE
           WHEN print_jobs.status = 'PRINTED' THEN print_jobs.error_message
           WHEN $1::text = 'PENDING' AND $3::text IS NULL AND $5::timestamptz IS NULL AND print_jobs.status <> 'PENDING' THEN print_jobs.error_message
           ELSE $3::text
         END,
         retry_count = COALESCE($4::integer, retry_count),
         next_retry_at = $5::timestamptz,
         uncertain_reason = CASE WHEN $1::text = 'UNCERTAIN' THEN COALESCE($6::text, uncertain_reason) WHEN $1::text = 'PRINTED' THEN NULL ELSE uncertain_reason END,
         printed_at = CASE WHEN $1::text = 'PRINTED' THEN COALESCE($7::timestamptz, NOW()) ELSE printed_at END
     WHERE id = $8::integer
     RETURNING id, session_id, table_number, print_type, kot_id, invoice_id, is_reprint, status, printer_name, created_at, printed_at, error_message, retry_count, next_retry_at, uncertain_reason, claimed_by_agent_id, claimed_at`,
    [
      result.status,
      result.printerName || null,
      result.errorMessage || null,
      result.retryCount ?? null,
      result.nextRetryAt || null,
      result.uncertainReason || null,
      result.printedAt || null,
      jobId,
    ]
  );

  const job = updated.rows[0];
  if (job?.kot_id) {
    await query(
      `UPDATE kot_records SET status = $1 WHERE id = $2 AND is_reprint = FALSE`,
      [job.status, job.kot_id]
    );
  }
  if (job) {
    if (job.status === "PENDING" && !job.error_message && !job.next_retry_at) {
      notifyPrintAgentJobReady();
    }
    notifyJobSettlement(job);
    broadcastPrintJobUpdated(job);
  }
  return job;
}

/**
 * Transitions claimed PROCESSING print jobs whose agent failed to acknowledge within 60s
 * into UNCERTAIN so staff can physically verify receipt output before reprinting.
 */
export async function reconcileStaleProcessingJobs(): Promise<void> {
  const staleRes = await query(
    `UPDATE print_jobs
     SET status = 'UNCERTAIN',
         uncertain_reason = 'Claimed by Windows print agent for >60s without completion acknowledgement (possible crash or disconnect after spooling). Verify printed receipt before reprinting.'
     WHERE status = 'PROCESSING'
       AND claimed_at IS NOT NULL
       AND claimed_at < NOW() - INTERVAL '60 seconds'
     RETURNING id, session_id, table_number, print_type, kot_id, invoice_id, is_reprint, status, printer_name, created_at, printed_at, error_message, retry_count, uncertain_reason`,
  );

  for (const job of staleRes.rows) {
    if (job.kot_id) {
      await query(
        `UPDATE kot_records SET status = 'UNCERTAIN' WHERE id = $1 AND is_reprint = FALSE`,
        [job.kot_id],
      );
    }
    broadcastPrintJobUpdated(job);
  }
}

/**
 * Reconciles PENDING/PROCESSING print jobs in PostgreSQL with legacy local printing service (when no outbound agents exist).
 */
export async function syncPendingPrintJobs(): Promise<void> {
  await reconcileStaleProcessingJobs().catch(() => {});

  if (process.env.DISABLE_LEGACY_PRINTER_PUSH === "true" || (await hasRegisteredOutboundAgents())) {
    return;
  }
  const pendingRes = await query(
    `SELECT id, session_id, table_number, print_type, kot_id, invoice_id, printer_name, idempotency_key, escpos_payload, preview_text, status, retry_count
     FROM print_jobs
     WHERE status IN ('PENDING', 'PROCESSING')
     ORDER BY id ASC
     LIMIT 50`
  );

  if (pendingRes.rows.length === 0) return;

  for (const job of pendingRes.rows) {
    try {
      const checkRes = await serviceFetch(`/jobs/${job.id}`, { method: "GET" }, 3000);
      if (checkRes.status === 404) {
        if (job.escpos_payload) {
          const dispatched = await dispatchPrintJob(job);
          await applyJobStatusToDb(job.id, dispatched);
        }
        continue;
      }

      if (checkRes.ok) {
        const data = (await checkRes.json()) as { job?: any };
        const svcJob = data.job;
        if (
          svcJob &&
          (svcJob.status !== job.status ||
            svcJob.errorMessage !== null ||
            Number(svcJob.retryCount || 0) !== Number(job.retry_count || 0))
        ) {
          await applyJobStatusToDb(job.id, {
            status: svcJob.status,
            printerName: svcJob.printerName,
            errorMessage: svcJob.errorMessage,
            retryCount: svcJob.retryCount,
            printedAt: svcJob.printedAt,
          });
        }
      }
    } catch {
      // Printer service still offline; leave job intact for next recovery pass
      break;
    }
  }
}

let recoveryInterval: ReturnType<typeof setInterval> | null = null;

export function startPrintJobRecoveryLoop(): void {
  if (recoveryInterval) return;
  syncPendingPrintJobs().catch(() => {});
  recoveryInterval = setInterval(() => {
    syncPendingPrintJobs().catch(() => {});
  }, 15000);
  recoveryInterval.unref?.();
}
