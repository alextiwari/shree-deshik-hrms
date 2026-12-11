#!/usr/bin/env bash
# SDI HRMS self-update: new code + new Android app, with backup and automatic rollback.
#   auto-update.sh            → update now if GitHub has something new (cron: every night)
#   auto-update.sh --if-asked → update only if the Super Admin pressed "Update now" (cron: every 5 minutes)
#   auto-update.sh --force    → rebuild even if nothing changed
# Log: /var/log/sdi-auto-update.log
set -uo pipefail
APP=/opt/sdi-hrms; DEP=$APP/deployment; REPO=alextiwari/shree-deshik-hrms
LOCK=/tmp/sdi-auto-update.lock; LOG=/var/log/sdi-auto-update.log
exec 9>"$LOCK"; flock -n 9 || exit 0
cd "$DEP" || exit 1
dc() { docker compose "$@"; }
say() { echo "$(date '+%F %T') $*" | tee -a "$LOG"; }
status() { # status json visible in Admin → Settings → Updates
  printf '{"status":"%s","message":"%s","at":"%s","commit":"%s"}' "$1" "$2" "$(date -Iseconds)" "$(git -C $APP rev-parse --short HEAD)" > /tmp/update-log.json
  dc cp /tmp/update-log.json api:/data/storage/update-log.json >/dev/null 2>&1 || true
}

if [ "${1:-}" = "--if-asked" ]; then
  dc exec -T api test -f /data/storage/.update-now 2>/dev/null || exit 0
  dc exec -T api rm -f /data/storage/.update-now
  say "Update requested from Admin panel"
fi

# ---- 1) server code
OLD=$(git -C $APP rev-parse HEAD)
git -C $APP fetch -q origin main || { say "git fetch failed"; status failed "Could not reach GitHub"; exit 1; }
NEW=$(git -C $APP rev-parse origin/main)

# Only install code whose automatic tests passed on GitHub (job "test" in build.yml).
#   pass / unknown (GitHub not reachable, no test run found) → update as before
#   wait (tests still running) → skip now; an "Update now" request is kept and retried in 5 minutes
#   fail → do not install; Settings → Updates shows why
tests_state() {
  local J; J=$(curl -4 -fsS --connect-timeout 15 "https://api.github.com/repos/$REPO/commits/$1/check-runs?check_name=test" 2>/dev/null) || { echo unknown; return; }
  [ "$(echo "$J" | sed -n 's/.*"total_count": *\([0-9]*\).*/\1/p' | head -1)" = "0" ] && { echo unknown; return; }
  local ST CO; ST=$(echo "$J" | grep -o '"status": *"[a-z_]*"' | head -1 | sed 's/.*"\([a-z_]*\)"$/\1/')
  CO=$(echo "$J" | grep -o '"conclusion": *"[a-z_]*"' | head -1 | sed 's/.*"\([a-z_]*\)"$/\1/')
  if [ -z "$ST" ]; then echo unknown; elif [ "$ST" != "completed" ]; then echo wait; elif [ "$CO" = "success" ]; then echo pass; else echo fail; fi
}
if [ "$OLD" != "$NEW" ] && [ "${1:-}" != "--force" ]; then
  TS=$(tests_state "$NEW")
  if [ "$TS" = "fail" ]; then
    say "New code ${NEW:0:7} FAILED its tests on GitHub – not installed"; status failed "New code failed its automatic tests – not installed (website keeps the old version)"; NEW=$OLD
  elif [ "$TS" = "wait" ]; then
    say "Tests for ${NEW:0:7} still running – will try again"; status running "Waiting for automatic tests to finish"
    [ "${1:-}" = "--if-asked" ] && dc exec -T api touch /data/storage/.update-now >/dev/null 2>&1
    NEW=$OLD
  else say "Tests for ${NEW:0:7}: $TS"; fi
fi
if [ "$OLD" != "$NEW" ] || [ "${1:-}" = "--force" ]; then
  say "Updating server ${OLD:0:7} → ${NEW:0:7}"
  status running "Backing up and updating"
  dc exec -T backup sh /backup.sh >>"$LOG" 2>&1 && say "Backup done" || say "WARNING: backup failed (continuing)"
  git -C $APP merge -q --ff-only "$NEW" || { say "git merge failed"; status failed "Code update failed"; exit 1; }
  if dc up -d --build api >>"$LOG" 2>&1; then
    ok=0; for i in $(seq 1 40); do curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1 && { ok=1; break; }; sleep 3; done
  else ok=0; fi
  if [ $ok = 1 ]; then
    say "Server updated OK"
    RUNNO=$(curl -4 -fsS --connect-timeout 15 "https://api.github.com/repos/$REPO/actions/runs?head_sha=$(git -C $APP rev-parse HEAD)&per_page=1" 2>/dev/null | sed -n 's/.*"run_number": *\([0-9]*\).*/\1/p' | head -1)
    printf '{"commit":"%s","updated_at":"%s","build":%s}' "$(git -C $APP rev-parse --short HEAD)" "$(date -Iseconds)" "${RUNNO:-null}" > /tmp/server-version.json
    dc cp /tmp/server-version.json api:/data/storage/server-version.json >/dev/null 2>&1
  else
    say "Health check FAILED – rolling back to ${OLD:0:7}"
    git -C $APP reset -q --hard "$OLD"; dc up -d --build api >>"$LOG" 2>&1
    status failed "New version did not start – old version restored"; exit 1
  fi
else
  say "Server already up to date (${OLD:0:7})"
fi

# ---- 2) Android app: newest GitHub release → https://<domain>/download/SDI-Employee.apk + app-version.json
REL=$(curl -4 -fsS --retry 3 --connect-timeout 20 https://api.github.com/repos/$REPO/releases/latest) || { say "Could not read latest release"; [ "${TS:-}" = "fail" ] || [ "${TS:-}" = "wait" ] || status done "Server OK – app release not checked"; exit 0; }
TAG=$(echo "$REL" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1); BUILD=${TAG##*.}
PUB=$(echo "$REL" | sed -n 's/.*"published_at": *"\([^"]*\)".*/\1/p' | head -1)
CUR=$(dc exec -T api sh -c 'cat /data/storage/public/app-version.json 2>/dev/null' | sed -n 's/.*"build": *\([0-9]*\).*/\1/p')
if [ -n "$BUILD" ] && [ "$BUILD" != "${CUR:-}" ]; then
  say "Downloading app build $BUILD ($TAG)"
  if curl -4 -fL --retry 5 --retry-delay 5 --connect-timeout 20 -o /tmp/SDI-Employee.apk "https://github.com/$REPO/releases/download/$TAG/SDI-Employee.apk" && [ "$(stat -c%s /tmp/SDI-Employee.apk)" -gt 5000000 ]; then
    dc cp /tmp/SDI-Employee.apk api:/data/storage/public/SDI-Employee.apk
    printf '{"build":%s,"version":"1.1.%s","tag":"%s","published_at":"%s"}' "$BUILD" "$BUILD" "$TAG" "$PUB" > /tmp/app-version.json
    dc cp /tmp/app-version.json api:/data/storage/public/app-version.json
    say "App build $BUILD published – phones will be offered the update"
  else say "App download failed – will retry next run"; fi
fi
[ "${TS:-}" = "fail" ] || [ "${TS:-}" = "wait" ] || status done "Up to date"
