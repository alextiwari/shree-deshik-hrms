#!/bin/sh
# Nightly PostgreSQL dump + uploaded-files archive, with retention. Copy /backups off-server (rclone/S3) for disaster recovery.
set -e
TS=$(date +%Y%m%d-%H%M%S)
pg_dump -h db -U hrms -d hrms -Fc -f /backups/hrms-$TS.dump
tar -czf /backups/storage-$TS.tar.gz -C /data storage
# check the dump can be read back (a broken backup is found the same night, not on the day it is needed)
if pg_restore --list /backups/hrms-$TS.dump > /dev/null 2>&1; then OK=true; else OK=false; fi
TABLES=$(pg_restore --list /backups/hrms-$TS.dump 2>/dev/null | grep -c "TABLE DATA" || true)
printf '{"at":"%s","file":"hrms-%s.dump","size":%s,"ok":%s,"tables":%s}' "$(date -Iseconds)" "$TS" "$(stat -c %s /backups/hrms-$TS.dump)" "$OK" "${TABLES:-0}" > /backups/status.json
find /backups -type f -name '*.dump' -mtime +${RETENTION_DAYS:-30} -delete
find /backups -type f -name '*.tar.gz' -mtime +${RETENTION_DAYS:-30} -delete
echo "backup $TS done (readable: $OK)"
# Restore: pg_restore -h db -U hrms -d hrms --clean --if-exists /backups/hrms-<ts>.dump ; tar -xzf storage-<ts>.tar.gz -C /data
