// Starts a local PostgreSQL (embedded binaries) for development / automated tests.
// Usage: node tests/support/embedded-db.mjs  → postgres://hrms:hrms@127.0.0.1:54329/hrms
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
const dir = process.env.PGDATA_DIR || './.pgdata';
const fresh = !fs.existsSync(dir);
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'hrms', password: 'hrms', port: Number(process.env.PGPORT || 54329), persistent: true });
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase('hrms');
console.log('PostgreSQL ready on port', process.env.PGPORT || 54329);
const stop = async () => { await pg.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
