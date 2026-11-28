// First Super Admin – there is NO default production password.
//   ADMIN_LOGIN=owner ADMIN_PASSWORD='…strong…' ADMIN_NAME='Owner Name' ADMIN_MOBILE=98xxxxxxxx npm run create-admin
import { Client } from 'pg';
import { hash } from '@node-rs/argon2';

async function main() {
  const { DATABASE_URL, ADMIN_LOGIN, ADMIN_PASSWORD, ADMIN_NAME, ADMIN_MOBILE } = process.env;
  if (!ADMIN_LOGIN || !ADMIN_PASSWORD || !ADMIN_NAME || !ADMIN_MOBILE) throw new Error('Set ADMIN_LOGIN, ADMIN_PASSWORD, ADMIN_NAME, ADMIN_MOBILE');
  if (!/^(?=.*[A-Za-z])(?=.*\d).{12,}$/.test(ADMIN_PASSWORD)) throw new Error('ADMIN_PASSWORD: at least 12 characters with letters and numbers');
  const c = new Client({ connectionString: DATABASE_URL }); await c.connect();
  try {
    if ((await c.query(`SELECT 1 FROM users WHERE role='super_admin'`)).rows.length) throw new Error('A Super Admin already exists – use the app to add more');
    await c.query('BEGIN');
    await c.query(`INSERT INTO company (id, name, tagline) VALUES (1, 'Shree Deshik Infra', 'Your Future, Our Foundation') ON CONFLICT (id) DO NOTHING`);
    const e = (await c.query(`INSERT INTO employees (code, full_name, mobile, joining_date) VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text, 4, '0'), $1, $2, CURRENT_DATE) RETURNING id, code`, [ADMIN_NAME, ADMIN_MOBILE])).rows[0];
    await c.query(`INSERT INTO users (employee_id, login, password_hash, role, must_change_password) VALUES ($1,$2,$3,'super_admin', false)`, [e.id, ADMIN_LOGIN, await hash(ADMIN_PASSWORD)]);
    await c.query('COMMIT');
    console.log(`Super Admin created: login ${ADMIN_LOGIN}, employee ${e.code}`);
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err; } finally { await c.end(); }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
