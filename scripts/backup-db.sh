#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DATABASE_PATH:-/app/data/swole-goal.db}"
UPLOADS_PATH="${UPLOADS_DIR:-$(dirname "$DB_PATH")/uploads}"
BACKUP_DIR="$(dirname "$DB_PATH")/backups"
mkdir -p "$BACKUP_DIR"

if [ ! -f "$DB_PATH" ]; then
  echo "[backup] Database not found at $DB_PATH" >&2
  exit 1
fi

DATE_DAY="$(date -u +%Y-%m-%d)"
STAMP="$(date -u +%Y-%m-%d_%H%M%S)"
SNAPSHOT="$BACKUP_DIR/swole-goal-$STAMP.db"
LATEST="$BACKUP_DIR/swole-goal-latest.db"

# Online WAL-safe SQLite backup (captures uncommitted WAL frames cleanly).
sqlite3 "$DB_PATH" ".backup '$SNAPSHOT'"
INTEGRITY="$(sqlite3 "$SNAPSHOT" "PRAGMA integrity_check;")"
if [ "$INTEGRITY" != "ok" ]; then
  echo "[backup] Integrity check failed: $INTEGRITY" >&2
  rm -f "$SNAPSHOT"
  exit 1
fi
cp -f "$SNAPSHOT" "$LATEST"
echo "[backup] Verified WAL-safe snapshot: $SNAPSHOT ($(stat -c %s "$SNAPSHOT") bytes)"

# Retain 30 most recent local snapshots
ls -1t "$BACKUP_DIR"/swole-goal-2*.db 2>/dev/null | tail -n +31 | xargs -r rm --

# Push off-node to an rsync backup receiver when configured
if [ -n "${BACKUP_RSYNC_TARGET:-}" ]; then
  STAGE_DIR="$(mktemp -d)"
  trap 'rm -rf "$STAGE_DIR"' EXIT
  cp "$SNAPSHOT" "$STAGE_DIR/swole-goal.db"
  if [ -d "$UPLOADS_PATH" ]; then
    rsync -a "$UPLOADS_PATH/" "$STAGE_DIR/uploads/"
  fi
  date -u +"%Y-%m-%dT%H:%M:%SZ" > "$STAGE_DIR/BACKUP_TIMESTAMP"

  export RSYNC_PASSWORD
  for attempt in 1 2 3; do
    if rsync -a --partial --timeout=120 --delete "$STAGE_DIR/" "${BACKUP_RSYNC_TARGET}/${DATE_DAY}/" \
      && rsync -a --partial --timeout=120 --delete "$STAGE_DIR/" "${BACKUP_RSYNC_TARGET}/latest/"; then
      echo "[backup] Pushed off-node to ${BACKUP_RSYNC_TARGET}/${DATE_DAY}/ and /latest/"
      exit 0
    fi
    echo "[backup] Off-node rsync attempt $attempt failed; retrying in 15s..." >&2
    sleep 15
  done
  echo "[backup] Off-node rsync failed after 3 attempts" >&2
  exit 1
fi
