#!/usr/bin/env bash
# One-time: turn on automatic updates (run as root):  bash /opt/sdi-hrms/deployment/enable-auto-update.sh
#  • every night at 02:15 the server pulls new code + the newest Android app (backup first, rollback if it fails)
#  • every 5 minutes it checks whether the Super Admin pressed "Update now" in the Admin panel
set -e
S=/opt/sdi-hrms/deployment/auto-update.sh
chmod +x "$S"
( crontab -l 2>/dev/null | grep -v sdi-auto-update; echo "15 2 * * * $S >/dev/null 2>&1 # sdi-auto-update"; echo "*/5 * * * * $S --if-asked >/dev/null 2>&1 # sdi-auto-update" ) | crontab -
echo "Automatic updates are ON. Running the first update now…"
"$S" --force
tail -n 8 /var/log/sdi-auto-update.log
