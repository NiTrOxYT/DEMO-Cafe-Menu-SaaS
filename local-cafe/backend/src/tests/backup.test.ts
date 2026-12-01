import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-backup-checks";

import {
  formatBackupFilename,
  isValidBackupFilename,
  restoreBackupArchive,
} from "../lib/backup.js";

test("backup filename formatting and path-traversal validation", () => {
  const name = formatBackupFilename(new Date(2026, 10, 30, 14, 5, 9));
  assert.equal(name, "local-cafe-backup-2026-11-30_14-05-09.lcbackup.gz");
  assert.equal(isValidBackupFilename(name), true);

  assert.equal(isValidBackupFilename("../local-cafe-backup-2026-11-30.lcbackup.gz"), false);
  assert.equal(isValidBackupFilename("local-cafe-backup-2026.tar.gz"), false);
  assert.equal(isValidBackupFilename(""), false);
});

test("restoreBackupArchive rejects corrupt gzip or mismatched snapshot header", async () => {
  await assert.rejects(
    () => restoreBackupArchive(Buffer.from("not-a-gzip-file")),
    (err: any) => err?.status === 400,
  );

  const wrongApp = zlib.gzipSync(
    Buffer.from(JSON.stringify({ version: 1, app: "other-app", tables: {} }), "utf8"),
  );
  await assert.rejects(
    () => restoreBackupArchive(wrongApp),
    (err: any) => err?.status === 400,
  );
});
