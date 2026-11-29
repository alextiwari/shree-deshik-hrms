#!/usr/bin/env bash
# Runs every time the Codespace starts: database migrations, demo data (first time only), API on :4000, admin web on :3000.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . .devcontainer/demo.env; set +a
mkdir -p "$UPLOAD_DIR" .demo-logs
for i in $(seq 1 60); do node -e "new (require('./backend/node_modules/pg').Client)({connectionString:process.env.DATABASE_URL}).connect().then(()=>process.exit(0),()=>process.exit(1))" && break; sleep 2; done
(cd backend && npm run --silent migrate)
pkill -f "dist/backend/src/main.js" 2>/dev/null || true; pkill -f "next start" 2>/dev/null || true; pkill -f next-server 2>/dev/null || true; pkill -f ".devcontainer/proxy.js" 2>/dev/null || true
(cd backend && nohup node dist/backend/src/main.js > ../.demo-logs/api.log 2>&1 &)
for i in $(seq 1 60); do curl -fs http://localhost:4000/api/v1/health >/dev/null && break; sleep 1; done
if [ ! -f .demo-seeded ]; then
  (cd backend && API_URL=http://localhost:4000 npm run --silent seed:demo) 2>&1 | tee .demo-logs/seed.log
  [ "${PIPESTATUS[0]}" = 0 ] && touch .demo-seeded || echo "Demo data load FAILED – see .demo-logs/seed.log"
fi
(cd admin-web && API_INTERNAL_URL=http://localhost:4000 nohup npx next start -p 3001 > ../.demo-logs/web.log 2>&1 &)
nohup node .devcontainer/proxy.js > .demo-logs/proxy.log 2>&1 &
for i in $(seq 1 60); do curl -fs -o /dev/null http://localhost:3000/login && break; sleep 1; done
echo "HRMS demo is running – open the PORTS tab → port 3000. Logins: .devcontainer/DEMO.md"
