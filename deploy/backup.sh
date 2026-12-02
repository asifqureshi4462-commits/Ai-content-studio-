#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${1:-./backups}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
mkdir -p "$BACKUP_DIR"

if [ -f "./data/studio.db" ]; then
  sqlite3 ./data/studio.db ".backup '${BACKUP_DIR}/studio_${TIMESTAMP}.db'"
  gzip -f "${BACKUP_DIR}/studio_${TIMESTAMP}.db"
  echo "Backed up database to ${BACKUP_DIR}/studio_${TIMESTAMP}.db.gz"
else
  echo "No database file found at ./data/studio.db" >&2
  exit 1
fi
