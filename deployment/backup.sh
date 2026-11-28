#!/bin/sh
# Nightly backup: database + uploaded files. Cron: 30 1 * * * /opt/sdi-hrms/deployment/backup.sh
set -eu
DIR=${BACKUP_DIR:-/var/backups/sdi-hrms}; STAMP=$(date +%Y%m%d-%H%M); mkdir -p "$DIR"
cd "$(dirname "$0")"
docker compose --env-file .env exec -T db pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$DIR/db-$STAMP.dump"
docker compose --env-file .env exec -T api tar -czf - -C /data storage > "$DIR/files-$STAMP.tgz"
find "$DIR" -name 'db-*.dump' -mtime +30 -delete; find "$DIR" -name 'files-*.tgz' -mtime +30 -delete
echo "backup ok $STAMP"
