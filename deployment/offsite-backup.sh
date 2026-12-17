#!/bin/sh
# Copy the nightly backups (database dump + uploaded files) to Google Drive (or any rclone remote), encrypted.
# One-time setup on the server (owner, in the Hostinger terminal):
#   1. curl https://rclone.org/install.sh | sudo bash
#   2. rclone config   → new remote "gdrive" (Google Drive, sign in with the company Google account)
#                      → new remote "sdibackup" of type "crypt" over "gdrive:SDI-HRMS-Backups" (choose a password, keep it safe – without it the copy cannot be opened)
#   3. sudo sh deployment/offsite-backup.sh --install     (adds a daily 03:30 run; the server backup runs at 02:15)
# Restore: rclone copy sdibackup:<file> /tmp/  then follow the restore line at the end of backup.sh.
set -e
REMOTE="${RCLONE_REMOTE:-sdibackup:}"
if [ "$1" = "--install" ]; then
  DIR=$(cd "$(dirname "$0")" && pwd)
  ( crontab -l 2>/dev/null | grep -v offsite-backup.sh; echo "30 3 * * * RCLONE_REMOTE=$REMOTE sh $DIR/offsite-backup.sh >> /var/log/sdi-offsite-backup.log 2>&1" ) | crontab -
  echo "Daily off-site backup at 03:30 is on. Log: /var/log/sdi-offsite-backup.log"; exit 0
fi
command -v rclone >/dev/null || { echo "rclone is not installed – see the steps at the top of this file"; exit 1; }
VOL=$(docker volume ls -q | grep -E '(^|_)backups$' | head -1)
SRC=$(docker volume inspect -f '{{ .Mountpoint }}' "$VOL")
[ -d "$SRC" ] || { echo "backups volume not found"; exit 1; }
# newest dump + newest files archive only (keeps Drive small); Drive keeps the last 30 days
D=$(ls -t "$SRC"/hrms-*.dump 2>/dev/null | head -1); F=$(ls -t "$SRC"/storage-*.tar.gz 2>/dev/null | head -1)
[ -n "$D" ] || { echo "no dump yet"; exit 1; }
rclone copy "$D" "$REMOTE" && rclone copy "$F" "$REMOTE" && rclone copy "$SRC/status.json" "$REMOTE"
rclone delete --min-age 30d "$REMOTE" || true
printf '{"at":"%s","file":"%s","remote":"%s","ok":true}' "$(date -Iseconds)" "$(basename "$D")" "$REMOTE" > "$SRC/offsite.json"
echo "off-site copy done: $(basename "$D")"
