#!/usr/bin/env bash
# Runs once when the Codespace is created: install and build. (start.sh starts everything.)
set -euo pipefail
cd "$(dirname "$0")/.."
ENV=.devcontainer/demo.env
if [ ! -f "$ENV" ]; then
  cat > "$ENV" <<EOV
DATABASE_URL=${DEMO_DATABASE_URL:-postgres://hrms:hrms@localhost:5432/sdi_hrms_demo}
JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
ENCRYPTION_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")
UPLOAD_DIR=$PWD/.demo-uploads
PORT=4000
EOV
fi
(cd backend && npm ci --no-audit --no-fund && npm run build)
(cd admin-web && npm ci --no-audit --no-fund && API_INTERNAL_URL=http://localhost:4000 npm run build)
echo "Build done."
