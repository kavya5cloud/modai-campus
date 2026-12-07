#!/usr/bin/env bash
# Restore modAI from a backup made by scripts/backup.sh. This REPLACES the current database and files.
#
#   scripts/restore.sh backups/20261207-021500
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="${1:?usage: scripts/restore.sh <backup folder>}"
[ -f "$SRC/db.dump" ] && [ -f "$SRC/files.tar.gz" ] || { echo "$SRC is not a modAI backup (needs db.dump and files.tar.gz)." >&2; exit 1; }
SRC="$(cd "$SRC" && pwd)"
[ -f .env ] || { echo "No .env here. Copy $SRC/env.backup to .env (or run ./install.sh) first." >&2; exit 1; }
getvar() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
export COMPOSE_FILE="$(getvar COMPOSE_FILE)"; COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
TAR_IMAGE="$(getvar NGINX_IMAGE)"; TAR_IMAGE="${TAR_IMAGE:-nginx:1.27-alpine}"

( cd "$SRC" && { sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS; } ) || { echo "Checksums do not match. Not restoring." >&2; exit 1; }

echo "This replaces ALL current modAI documents, users and files with the backup from:"
echo "  $SRC ($(grep created "$SRC/manifest.txt" 2>/dev/null | cut -d= -f2))"
read -r -p "Type RESTORE to continue: " answer
[ "$answer" = RESTORE ] || { echo "Cancelled."; exit 1; }

echo "Stopping the application..."
docker compose stop proxy web worker backend minio
docker compose up -d db
until docker compose exec -T db pg_isready -U modai -d modai >/dev/null 2>&1; do sleep 1; done

echo "Restoring the database..."
docker compose exec -T db psql -U modai -d postgres -qc "DROP DATABASE IF EXISTS modai WITH (FORCE);" -c "CREATE DATABASE modai OWNER modai;"
docker compose exec -T db pg_restore -U modai -d modai --no-owner < "$SRC/db.dump"

echo "Restoring files..."
docker run --rm --entrypoint sh -v modai_miniodata:/data -v "$SRC":/in:ro "$TAR_IMAGE" \
  -c 'find /data -mindepth 1 -delete && tar xzf /in/files.tar.gz -C /data'

echo "Starting..."
docker compose up -d
echo "Restore finished. Check: docker compose ps"
