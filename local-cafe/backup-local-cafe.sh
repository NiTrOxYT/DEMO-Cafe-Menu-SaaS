#!/usr/bin/env bash
set -euo pipefail

# Back up PostgreSQL (orders, menu, sessions, settings, users), uploaded images, and .env
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/local-cafe-backups}"
KEEP_COUNT="${KEEP_COUNT:-28}"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
STAGE_DIR="$(mktemp -d)"
ARCHIVE_PATH="$BACKUP_DIR/local-cafe-$STAMP.tar.gz"

trap 'rm -rf "$STAGE_DIR"' EXIT

mkdir -p "$BACKUP_DIR"

# 1. Full PostgreSQL logical dump
docker exec local_cafe_db sh -c 'pg_dump -U "$POSTGRES_USER" --clean --if-exists "$POSTGRES_DB"' > "$STAGE_DIR/db.sql"

# 2. Uploaded menu images from backend volume
mkdir -p "$STAGE_DIR/uploads"
docker cp local_cafe_backend:/app/uploads/. "$STAGE_DIR/uploads/" 2>/dev/null || true

# 3. Environment config & secrets (.env)
if [ -f "$SCRIPT_DIR/.env" ]; then
  cp "$SCRIPT_DIR/.env" "$STAGE_DIR/.env"
fi

tar -czf "$ARCHIVE_PATH" -C "$STAGE_DIR" .

# Prune older archives beyond KEEP_COUNT
ls -1t "$BACKUP_DIR"/local-cafe-*.tar.gz 2>/dev/null | tail -n +"$((KEEP_COUNT + 1))" | xargs -r rm -f

# Optional off-machine copy (e.g. BACKUP_REMOTE_DEST="sourik@100.67.82.44:/home/sourik/vm-backups/")
if [ -n "${BACKUP_REMOTE_DEST:-}" ]; then
  scp -q "$ARCHIVE_PATH" "$BACKUP_REMOTE_DEST"
fi

echo "Backup saved: $ARCHIVE_PATH ($(du -h "$ARCHIVE_PATH" | cut -f1))"
