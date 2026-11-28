#!/bin/sh
# Nightly PostgreSQL dump + uploaded-files archive, with retention. Copy /backups off-server (rclone/S3) for disaster recovery.
set -e
TS=$(date +%Y%m%d-%H%M%S)
pg_dump -h db -U hrms -d hrms -Fc -f /backups/hrms-$TS.dump
tar -czf /backups/storage-$TS.tar.gz -C /data storage
find /backups -type f -mtime +${RETENTION_DAYS:-30} -delete
echo "backup $TS done"
# Restore: pg_restore -h db -U hrms -d hrms --clean --if-exists /backups/hrms-<ts>.dump ; tar -xzf storage-<ts>.tar.gz -C /data
