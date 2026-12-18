import fs from "fs/promises";
import os from "os";
import path from "path";
import zlib from "zlib";
import { pool, query } from "../db/index.js";
import { UPLOAD_DIR } from "./storage.js";

// Foreign-key topological order (parents before children)
export const BACKUP_TABLES = [
  "cafes",
  "restaurant_tables",
  "restaurant_settings",
  "admin_roles",
  "admin_users",
  "rewards_users",
  "categories",
  "menu_items",
  "menu_item_reviews",
  "offers",
  "raw_materials",
  "menu_item_recipes",
  "table_sessions",
  "table_session_members",
  "table_scan_links",
  "orders",
  "order_items",
  "inventory_movements",
  "raw_material_movements",
  "kot_records",
  "kot_order_items",
  "invoice_records",
  "print_jobs",
  "print_agents",
  "business_expenses",
] as const;

export interface BackupSnapshot {
  version: 1;
  app: "local-cafe";
  createdAt: string;
  tables: Record<string, Record<string, any>[]>;
  sequences?: {
    kot_number_seq?: { last_value: string | number; is_called: boolean };
    invoice_number_seq?: { last_value: string | number; is_called: boolean };
  };
  uploads: Record<string, string>;
}

const BACKUP_FILE_RE = /^local-cafe-backup-[A-Za-z0-9._-]+\.lcbackup\.gz$/;

export function resolveBackupDir(): string {
  if (process.env.BACKUP_DIR) return path.resolve(process.env.BACKUP_DIR);
  return path.resolve(UPLOAD_DIR, "..", "backups");
}

async function ensureWritableBackupDir(): Promise<string> {
  const primary = resolveBackupDir();
  try {
    await fs.mkdir(primary, { recursive: true });
    return primary;
  } catch {
    const fallback = path.join(os.tmpdir(), "local-cafe-backups");
    await fs.mkdir(fallback, { recursive: true });
    return fallback;
  }
}

export function formatBackupFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `local-cafe-backup-${stamp}.lcbackup.gz`;
}

export function isValidBackupFilename(name: string): boolean {
  return BACKUP_FILE_RE.test(name) && path.basename(name) === name;
}

export async function getBackupSummary() {
  const [ordersRes, itemsRes, catRes, sessRes, dbSizeRes] = await Promise.all([
    query("SELECT COUNT(*)::int AS count FROM orders"),
    query("SELECT COUNT(*)::int AS count FROM menu_items"),
    query("SELECT COUNT(*)::int AS count FROM categories"),
    query("SELECT COUNT(*)::int AS count FROM table_sessions"),
    query("SELECT pg_size_pretty(pg_database_size(current_database())) AS size"),
  ]);

  let uploadsCount = 0;
  let uploadsBytes = 0;
  try {
    const entries = await fs.readdir(UPLOAD_DIR, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isFile()) {
        const st = await fs.stat(path.join(UPLOAD_DIR, ent.name));
        uploadsCount++;
        uploadsBytes += st.size;
      }
    }
  } catch {
    // UPLOAD_DIR may not exist yet in dev
  }

  return {
    ordersCount: ordersRes.rows[0]?.count ?? 0,
    menuItemsCount: itemsRes.rows[0]?.count ?? 0,
    categoriesCount: catRes.rows[0]?.count ?? 0,
    sessionsCount: sessRes.rows[0]?.count ?? 0,
    uploadsCount,
    uploadsBytes,
    dbSizePretty: dbSizeRes.rows[0]?.size ?? "0 bytes",
  };
}

export async function buildBackupArchive(): Promise<{
  filename: string;
  buffer: Buffer;
  summary: { totalRows: number; uploadsCount: number; sizeBytes: number };
}> {
  const tables: Record<string, Record<string, any>[]> = {};
  let totalRows = 0;

  for (const table of BACKUP_TABLES) {
    const res = await query(`SELECT * FROM "${table}"`);
    tables[table] = res.rows;
    totalRows += res.rows.length;
  }

  const sequences: BackupSnapshot["sequences"] = {};
  try {
    const kotSeq = await query("SELECT last_value, is_called FROM kot_number_seq");
    if (kotSeq.rows[0]) sequences.kot_number_seq = kotSeq.rows[0];
  } catch {}
  try {
    const invSeq = await query("SELECT last_value, is_called FROM invoice_number_seq");
    if (invSeq.rows[0]) sequences.invoice_number_seq = invSeq.rows[0];
  } catch {}

  const uploads: Record<string, string> = {};
  let uploadsCount = 0;
  try {
    const entries = await fs.readdir(UPLOAD_DIR, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isFile()) {
        const raw = await fs.readFile(path.join(UPLOAD_DIR, ent.name));
        uploads[ent.name] = raw.toString("base64");
        uploadsCount++;
      }
    }
  } catch {
    // ignore missing uploads dir
  }

  const snapshot: BackupSnapshot = {
    version: 1,
    app: "local-cafe",
    createdAt: new Date().toISOString(),
    tables,
    sequences,
    uploads,
  };

  const buffer = zlib.gzipSync(Buffer.from(JSON.stringify(snapshot), "utf8"), { level: 6 });
  return {
    filename: formatBackupFilename(),
    buffer,
    summary: { totalRows, uploadsCount, sizeBytes: buffer.length },
  };
}

export async function listServerBackups() {
  const dir = await ensureWritableBackupDir();
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files: { filename: string; sizeBytes: number; createdAt: string }[] = [];

  for (const ent of entries) {
    if (!ent.isFile() || !isValidBackupFilename(ent.name)) continue;
    const st = await fs.stat(path.join(dir, ent.name));
    files.push({
      filename: ent.name,
      sizeBytes: st.size,
      createdAt: st.mtime.toISOString(),
    });
  }

  files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return files;
}

export async function pruneServerBackups(keepCount = 1): Promise<number> {
  const dir = await ensureWritableBackupDir();
  const safeKeep = Math.max(1, Math.floor(keepCount));
  const all = await listServerBackups();
  let removed = 0;
  for (const old of all.slice(safeKeep)) {
    try {
      await fs.unlink(path.join(dir, old.filename));
      removed++;
    } catch {
      // ignore missing/busy files
    }
  }
  return removed;
}

export async function createServerBackup(keepCount = 1) {
  const dir = await ensureWritableBackupDir();
  const { filename, buffer, summary } = await buildBackupArchive();
  const target = path.join(dir, filename);
  const tmpTarget = path.join(dir, `.${filename}.tmp`);
  await fs.writeFile(tmpTarget, buffer);
  await fs.rename(tmpTarget, target);

  // Prune older server snapshots beyond keepCount (default: always keep only the latest backup)
  await pruneServerBackups(keepCount);

  return { filename, ...summary, createdAt: new Date().toISOString() };
}

export async function readServerBackupFile(filename: string): Promise<Buffer> {
  if (!isValidBackupFilename(filename)) {
    throw Object.assign(new Error("Invalid backup filename"), { status: 400 });
  }
  const dir = await ensureWritableBackupDir();
  const target = path.join(dir, filename);
  return fs.readFile(target);
}

export async function deleteServerBackupFile(filename: string): Promise<void> {
  if (!isValidBackupFilename(filename)) {
    throw Object.assign(new Error("Invalid backup filename"), { status: 400 });
  }
  const dir = await ensureWritableBackupDir();
  await fs.unlink(path.join(dir, filename));
}

export async function restoreBackupArchive(gzBuffer: Buffer): Promise<{
  restoredRows: number;
  restoredUploads: number;
  createdAt: string;
}> {
  let snapshot: BackupSnapshot;
  try {
    const jsonText = zlib.gunzipSync(gzBuffer).toString("utf8");
    snapshot = JSON.parse(jsonText);
  } catch {
    throw Object.assign(new Error("Invalid backup file. Expected a .lcbackup.gz archive."), {
      status: 400,
    });
  }

  if (
    !snapshot ||
    snapshot.version !== 1 ||
    snapshot.app !== "local-cafe" ||
    !snapshot.tables ||
    typeof snapshot.tables !== "object"
  ) {
    throw Object.assign(new Error("Unsupported or corrupted backup snapshot."), { status: 400 });
  }

  const client = await pool.connect();
  let restoredRows = 0;

  try {
    await client.query("BEGIN");

    const truncateList = [...BACKUP_TABLES].reverse().map((t) => `"${t}"`).join(", ");
    await client.query(`TRUNCATE TABLE ${truncateList} RESTART IDENTITY CASCADE`);

    for (const table of BACKUP_TABLES) {
      const rows = snapshot.tables[table];
      if (!Array.isArray(rows) || rows.length === 0) continue;

      const colMetaRes = await client.query(
        `SELECT column_name, data_type
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [table],
      );
      const colTypes = new Map<string, string>();
      for (const c of colMetaRes.rows) {
        colTypes.set(c.column_name, c.data_type);
      }

      const validCols = Object.keys(rows[0]).filter((col) => colTypes.has(col));
      if (validCols.length === 0) continue;

      const colListSql = validCols.map((c) => `"${c}"`).join(", ");
      const batchSize = 100;

      for (let i = 0; i < rows.length; i += batchSize) {
        const batch = rows.slice(i, i + batchSize);
        const values: any[] = [];
        const rowPlaceholders: string[] = [];
        let p = 1;

        for (const row of batch) {
          const ph: string[] = [];
          for (const col of validCols) {
            const dtype = colTypes.get(col);
            let val = row[col];
            if (val === undefined) val = null;
            if (val !== null && (dtype === "jsonb" || dtype === "json")) {
              val = JSON.stringify(val);
            } else if (val !== null && dtype === "ARRAY" && !Array.isArray(val)) {
              val = null;
            }
            values.push(val);
            ph.push(`$${p++}`);
          }
          rowPlaceholders.push(`(${ph.join(", ")})`);
        }

        await client.query(
          `INSERT INTO "${table}" (${colListSql}) VALUES ${rowPlaceholders.join(", ")}`,
          values,
        );
        restoredRows += batch.length;
      }

      // Reset SERIAL sequence for tables with integer id
      if (validCols.includes("id")) {
        const seqRes = await client.query(`SELECT pg_get_serial_sequence($1, 'id') AS seq`, [
          table,
        ]);
        const seqName = seqRes.rows[0]?.seq;
        if (seqName) {
          await client.query(
            `SELECT setval($1, COALESCE((SELECT MAX(id) FROM "${table}"), 1), (SELECT MAX(id) FROM "${table}") IS NOT NULL)`,
            [seqName],
          );
        }
      }
    }

    if (snapshot.sequences?.kot_number_seq) {
      const s = snapshot.sequences.kot_number_seq;
      await client.query(`SELECT setval('kot_number_seq', $1, $2)`, [
        Number(s.last_value) || 1,
        Boolean(s.is_called),
      ]);
    }
    if (snapshot.sequences?.invoice_number_seq) {
      const s = snapshot.sequences.invoice_number_seq;
      await client.query(`SELECT setval('invoice_number_seq', $1, $2)`, [
        Number(s.last_value) || 1,
        Boolean(s.is_called),
      ]);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // Restore uploaded images safely
  let restoredUploads = 0;
  if (snapshot.uploads && typeof snapshot.uploads === "object") {
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    for (const [rawName, b64] of Object.entries(snapshot.uploads)) {
      const safeName = path.basename(rawName);
      if (!safeName || safeName === "." || safeName === ".." || typeof b64 !== "string") continue;
      await fs.writeFile(path.join(UPLOAD_DIR, safeName), Buffer.from(b64, "base64"));
      restoredUploads++;
    }
  }

  return {
    restoredRows,
    restoredUploads,
    createdAt: snapshot.createdAt || new Date().toISOString(),
  };
}

let schedulerStarted = false;

export function startServerBackupScheduler(): void {
  if (schedulerStarted || process.env.NODE_ENV === "test") return;
  schedulerStarted = true;

  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

  const ensureRecentBackup = async () => {
    try {
      await pruneServerBackups(1);
      const existing = await listServerBackups();
      const latestMs = existing[0] ? new Date(existing[0].createdAt).getTime() : 0;
      if (Date.now() - latestMs >= SIX_HOURS_MS) {
        await createServerBackup(1);
      }
    } catch {
      // Non-fatal in background
    }
  };

  setTimeout(() => void ensureRecentBackup(), 30_000).unref();
  setInterval(() => void ensureRecentBackup(), SIX_HOURS_MS).unref();
}
