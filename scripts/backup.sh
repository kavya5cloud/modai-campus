#!/usr/bin/env bash
# Back up modAI: the database (pg_dump) and uploaded files (the MinIO volume).
# Models are not backed up; they can be downloaded again.
#
#   scripts/backup.sh            writes $BACKUP_DIR/<timestamp>/ and prunes backups older than $BACKUP_KEEP_DAYS
#
# Schedule it nightly, e.g. in root's crontab:  15 2 * * *  /opt/modai/scripts/backup.sh >> /var/log/modai-backup.log 2>&1
# Backups contain a copy of .env (secrets), so keep the backup folder private and encrypt off-site copies
# (restic, or the campus backup system).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "No .env here. Run ./install.sh first." >&2; exit 1; }
getvar() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
export COMPOSE_FILE="$(getvar COMPOSE_FILE)"; COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
DIR="$(getvar BACKUP_DIR)"; DIR="${DIR:-./backups}"
KEEP="$(getvar BACKUP_KEEP_DAYS)"; KEEP="${KEEP:-14}"
TAR_IMAGE="$(getvar NGINX_IMAGE)"; TAR_IMAGE="${TAR_IMAGE:-nginx:1.27-alpine}"   # already on the server; has tar

umask 077
OUT="$DIR/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"

echo "Database..."
docker compose exec -T db pg_dump -U modai -d modai -Fc > "$OUT/db.dump"

# Files after the database: every file the dump refers to is in the archive.
echo "Files..."
docker run --rm --entrypoint tar -v modai_miniodata:/data:ro -v "$OUT":/out "$TAR_IMAGE" czf /out/files.tar.gz -C /data .

chmod 600 "$OUT/files.tar.gz"
cp .env "$OUT/env.backup"
{
  echo "created=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "host=$(hostname)"
  echo "git=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
} > "$OUT/manifest.txt"
( cd "$OUT" && { sha256sum db.dump files.tar.gz 2>/dev/null || shasum -a 256 db.dump files.tar.gz; } > SHA256SUMS )

echo "Backup written to $OUT ($(du -sh "$OUT" | cut -f1))"
find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$KEEP" -print -exec rm -rf {} + | sed 's/^/Pruned /'
