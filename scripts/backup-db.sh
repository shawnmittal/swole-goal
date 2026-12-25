#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DATABASE_PATH:-./data/swole-goal.db}"
BACKUP_DIR="$(dirname "$DB_PATH")/backups"
mkdir -p "$BACKUP_DIR"

if [ ! -f "$DB_PATH" ]; then
  echo "Database not found at $DB_PATH"
  exit 1
fi

STAMP="$(date +%Y-%m-%d_%H%M%S)"
TARGET="$BACKUP_DIR/swole-goal-$STAMP.db"
sqlite3 "$DB_PATH" ".backup '$TARGET'"
echo "Created backup: $TARGET"

# Retain 30 most recent backups
ls -1t "$BACKUP_DIR"/swole-goal-*.db 2>/dev/null | tail -n +31 | xargs -r rm --
