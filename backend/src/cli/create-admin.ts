/** Create the first Super Admin from the server console (alternative to the web setup screen).
 *  Usage: node dist/cli/create-admin.js admin@company.com "Full Name"   (password is prompted, never defaulted) */
import { Client } from 'pg';
import bcrypt from 'bcryptjs';
import readline from 'node:readline';
import { config } from '../core/config';
import { migrate } from '../db/migrate';
import { validatePassword } from '../modules/auth';

async function ask(q: string): Promise<string> { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); return new Promise(r => rl.question(q, a => { rl.close(); r(a); })); }
(async () => {
  const [email, ...name] = process.argv.slice(2); if (!email) { console.error('Usage: create-admin <email> "<Full Name>"'); process.exit(1); }
  const pw = process.env.ADMIN_PASSWORD || await ask('New Super Admin password (min 10 chars, letters+digits): ');
  validatePassword(pw); await migrate(() => {});
  const c = new Client({ connectionString: config.databaseUrl }); await c.connect();
  try {
    await c.query('BEGIN');
    if ((await c.query(`SELECT 1 FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key='super_admin'`)).rowCount) throw new Error('A Super Admin already exists');
    const [first, ...last] = (name.join(' ') || 'Administrator').split(' ');
    const e = (await c.query(`INSERT INTO employees(employee_code, first_name, last_name, email, joining_date, company_id) VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text,4,'0'),$1,$2,$3,CURRENT_DATE,1) RETURNING id, employee_code`, [first, last.join(' ') || null, email.toLowerCase()])).rows[0];
    await c.query(`INSERT INTO users(email, password_hash, role_id, employee_id) VALUES ($1,$2,(SELECT id FROM roles WHERE key='super_admin'),$3)`, [email.toLowerCase(), await bcrypt.hash(pw, 12), e.id]);
    await c.query('COMMIT'); console.log(`Super Admin created: ${email} (${e.employee_code})`);
  } catch (err) { await c.query('ROLLBACK'); console.error((err as Error).message); process.exitCode = 1; } finally { await c.end(); }
})();
