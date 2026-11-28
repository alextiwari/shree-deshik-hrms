// Applies database/migrations/*.sql once each, in order, inside transactions.
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';

export async function migrate(url = process.env.DATABASE_URL!, dir = process.env.MIGRATIONS_DIR || join(__dirname, '../../database/migrations')) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      if ((await c.query('SELECT 1 FROM schema_migrations WHERE name=$1', [f])).rows.length) continue;
      await c.query('BEGIN');
      try { await c.query(readFileSync(join(dir, f), 'utf8')); await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]); await c.query('COMMIT'); console.log('applied', f); }
      catch (e) { await c.query('ROLLBACK'); throw e; }
    }
  } finally { await c.end(); }
}
if (require.main === module) migrate().catch((e) => { console.error(e); process.exit(1); });
