#!/usr/bin/env bash
# Rebuild a clean demo database, start the API, run E2E tests. Requires local PostgreSQL at $DATABASE_URL.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DEMO_PASSWORD:?set DEMO_PASSWORD}"
PGURL=${DATABASE_URL:-postgres://hrms:hrms@127.0.0.1:54329/hrms}
psql "${PGURL%/*}/postgres" -q -c "DROP DATABASE IF EXISTS hrms" -c "CREATE DATABASE hrms"
rm -rf "${STORAGE_DIR:-/tmp/sdi-storage}"
node backend/dist/cli/seed-demo.js
