#!/usr/bin/env bash
# Nightly backup: compressed DB dump + photos, keeps the last 14 days.
# Schedule on macOS:  crontab -e  →  15 3 * * * /path/to/smokemap-india/deploy/backup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DEST="${BACKUP_DIR:-$HOME/smokemap-backups}"
STAMP="$(date +%Y%m%d-%H%M)"
mkdir -p "$DEST" && chmod 700 "$DEST"

docker compose exec -T db pg_dump -U postgres -Fc smokemap > "$DEST/db-$STAMP.dump"
docker compose run --rm --no-deps -T --entrypoint tar api -C /data -cz media > "$DEST/media-$STAMP.tgz"

find "$DEST" -name 'db-*.dump' -o -name 'media-*.tgz' | sort | head -n -28 | xargs -r rm --
echo "backup ok → $DEST"
# Restore: docker compose exec -T db pg_restore -U postgres -d smokemap --clean < db-XXXX.dump
