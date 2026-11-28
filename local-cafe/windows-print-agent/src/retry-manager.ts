import fs from "fs";
import path from "path";

export type InFlightPhase = "SPOOLING" | "SPOOLED";

export interface InFlightJobRecord {
  jobId: number;
  idempotencyKey: string;
  printerName: string | null;
  phase: InFlightPhase;
  updatedAt: string;
}

export class RetryManager {
  private readonly journalPath: string;
  private readonly historyPath: string;
  private printedKeys: string[] = [];
  private printedSet: Set<string> = new Set();

  constructor(
    logDir: string,
    private readonly maxRetries: number,
    private readonly baseDelayMs = 3000,
    private readonly maxDelayMs = 120_000,
  ) {
    fs.mkdirSync(logDir, { recursive: true });
    this.journalPath = path.join(logDir, "in-flight-journal.json");
    this.historyPath = path.join(logDir, "printed-idempotency.json");
    this.loadPrintedHistory();
  }

  private loadPrintedHistory(): void {
    try {
      if (!fs.existsSync(this.historyPath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.historyPath, "utf8"));
      if (Array.isArray(parsed)) {
        this.printedKeys = parsed.slice(-500).map(String);
        this.printedSet = new Set(this.printedKeys);
      }
    } catch {
      this.printedKeys = [];
      this.printedSet = new Set();
    }
  }

  private savePrintedHistory(): void {
    try {
      fs.writeFileSync(this.historyPath, JSON.stringify(this.printedKeys.slice(-500)), "utf8");
    } catch {
      // Best-effort local deduplication journal
    }
  }

  hasAlreadyPrinted(idempotencyKey: string): boolean {
    return Boolean(idempotencyKey) && this.printedSet.has(idempotencyKey);
  }

  recordPrinted(idempotencyKey: string): void {
    if (!idempotencyKey || this.printedSet.has(idempotencyKey)) return;
    this.printedKeys.push(idempotencyKey);
    if (this.printedKeys.length > 500) {
      const removed = this.printedKeys.shift();
      if (removed) this.printedSet.delete(removed);
    }
    this.printedSet.add(idempotencyKey);
    this.savePrintedHistory();
  }

  readInFlightJournal(): Record<string, InFlightJobRecord> {
    try {
      if (!fs.existsSync(this.journalPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.journalPath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  private writeInFlightJournal(entries: Record<string, InFlightJobRecord>): void {
    const tmp = `${this.journalPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), "utf8");
    fs.renameSync(tmp, this.journalPath);
  }

  setInFlight(jobId: number, idempotencyKey: string, printerName: string | null, phase: InFlightPhase): void {
    const entries = this.readInFlightJournal();
    entries[String(jobId)] = {
      jobId,
      idempotencyKey,
      printerName,
      phase,
      updatedAt: new Date().toISOString(),
    };
    this.writeInFlightJournal(entries);
  }

  clearInFlight(jobId: number): void {
    const entries = this.readInFlightJournal();
    if (String(jobId) in entries) {
      delete entries[String(jobId)];
      this.writeInFlightJournal(entries);
    }
  }

  shouldRetry(currentRetryCount: number): boolean {
    return currentRetryCount < this.maxRetries;
  }

  getNextDelayMs(currentRetryCount: number): number {
    const exp = Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, Math.max(0, currentRetryCount)));
    const jitter = Math.floor(Math.random() * 500);
    return Math.min(this.maxDelayMs, exp + jitter);
  }
}
