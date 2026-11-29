/** One-command company setup: departments, designations, projects, sites, people, roles and logins from database/setup/sdi-org.json.
 *  Server:  cd /opt/sdi-hrms/deployment && docker compose exec api node backend/dist/cli/setup-org.js
 *  Safe to run again: existing records (matched by name / phone) are updated, never duplicated. Existing passwords are never changed. */
import { Client } from 'pg';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config';
import { migrate } from '../db/migrate';
import { tempPassword } from '../modules/auth';

const file = process.argv[2] || path.resolve(__dirname, '../../../database/setup/sdi-org.json');
const norm = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const phone10 = (p?: string) => (p ? String(p).replace(/\D/g, '').slice(-10) : null);

(async () => {
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  await migrate(() => {});
  const c = new Client({ connectionString: config.databaseUrl }); await c.connect();
  const created: any[] = []; const log = (m: string) => console.log('  ' + m);
  try {
    await c.query('BEGIN');
    const company = (await c.query('SELECT id FROM companies ORDER BY id LIMIT 1')).rows[0]?.id ?? 1;
    const id = async (sql: string, p: any[]) => (await c.query(sql, p)).rows[0]?.id as number | undefined;

    console.log('Departments'); const dept: Record<string, number> = {};
    for (const n of cfg.departments) { dept[n] = (await id(`SELECT id FROM departments WHERE lower(name)=lower($1)`, [n])) ?? (await id(`INSERT INTO departments(company_id, name) VALUES ($1,$2) RETURNING id`, [company, n]))!; log(n); }

    console.log('Designations'); const desig: Record<string, number> = {};
    for (const d of cfg.designations) { const ex = await id(`SELECT id FROM designations WHERE lower(name)=lower($1)`, [d.name]);
      desig[d.name] = ex ? (await c.query('UPDATE designations SET level=$2 WHERE id=$1', [ex, d.level]), ex) : (await id(`INSERT INTO designations(name, level) VALUES ($1,$2) RETURNING id`, [d.name, d.level]))!; log(`${d.name} (level ${d.level})`); }

    console.log('Projects & sites'); const site: Record<string, number> = {}; const proj: Record<string, number> = {};
    const findBy = async (table: string, names: string[]) => { const rows = (await c.query(`SELECT id, name FROM ${table}`)).rows; return rows.find((r: any) => names.some(m => norm(r.name).includes(norm(m))))?.id as number | undefined; };
    for (const p of cfg.projects) {
      let pid = await findBy('projects', [p.name, ...(p.match ?? [])]);
      if (pid) await c.query('UPDATE projects SET name=$2 WHERE id=$1', [pid, p.name]); else pid = await id(`INSERT INTO projects(company_id, code, name, status) VALUES ($1,$2,$3,'active') ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [company, p.code, p.name]);
      proj[p.name] = pid!;
      let sid = await findBy('sites', [p.site, ...(p.match ?? [])]);
      if (sid) await c.query('UPDATE sites SET name=$2, project_id=$3, address=COALESCE(NULLIF(address,\'\'), $4) WHERE id=$1', [sid, p.site, pid, p.address]); else sid = await id(`INSERT INTO sites(project_id, name, address) VALUES ($1,$2,$3) RETURNING id`, [pid, p.site, p.address]);
      site[p.site] = sid!; log(`${p.name} — ${p.address}`);
    }
    for (const s of cfg.extra_sites ?? []) { let sid = await findBy('sites', [s.name, ...(s.match ?? [])]); if (!sid) sid = await id(`INSERT INTO sites(name, address) VALUES ($1,$2) RETURNING id`, [s.name, s.address]); site[s.name] = sid!; log(s.name); }

    console.log('People');
    for (const p of cfg.people) {
      const full = `${p.first_name} ${p.last_name ?? ''}`.trim();
      let emp: any;
      if (p.who === 'super_admin_account') emp = (await c.query(`SELECT e.* FROM users u JOIN roles r ON r.id=u.role_id JOIN employees e ON e.id=u.employee_id WHERE r.key='super_admin' ORDER BY u.id LIMIT 1`)).rows[0];
      else {
        const all = (await c.query(`SELECT e.*, (SELECT r.key FROM users u JOIN roles r ON r.id=u.role_id WHERE u.employee_id=e.id) role FROM employees e WHERE e.status <> 'exited'`)).rows.filter((e: any) => e.role !== 'super_admin');
        emp = all.find((e: any) => norm(`${e.first_name}${e.last_name ?? ''}`) === norm(full) || (p.match ?? []).some((m: string) => norm(`${e.first_name}${e.last_name ?? ''}`) === norm(m)))
          ?? (phone10(p.phone) ? all.find((e: any) => phone10(e.phone) === phone10(p.phone) && norm(e.first_name) === norm(p.first_name)) : undefined);
      }
      const vals = [p.first_name, p.last_name || null, phone10(p.phone), dept[p.department] ?? null, desig[p.designation] ?? null, site[p.site] ?? null, p.project ? proj[p.project] ?? null : null, !!p.attendance_exempt];
      if (emp) {
        await c.query(`UPDATE employees SET first_name=$2, last_name=$3, phone=COALESCE($4, phone), department_id=$5, designation_id=$6, site_id=COALESCE($7, site_id), project_id=COALESCE($8, project_id), attendance_exempt=$9, updated_at=now() WHERE id=$1`, [emp.id, ...vals]);
        log(`updated  ${full} (${emp.employee_code}) – ${p.designation}`);
      } else {
        emp = (await c.query(`INSERT INTO employees(employee_code, first_name, last_name, phone, department_id, designation_id, site_id, project_id, attendance_exempt, joining_date, company_id, status)
          VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text,4,'0'),$1,$2,$3,$4,$5,$6,$7,$8,CURRENT_DATE,$9,'active') RETURNING *`, [...vals, company])).rows[0];
        await c.query(`INSERT INTO leave_balances(employee_id, leave_type_id, year, allocated) SELECT $1, id, extract(year from now())::int, annual_quota FROM leave_types WHERE is_active AND deducts_balance ON CONFLICT DO NOTHING`, [emp.id]);
        log(`created  ${full} (${emp.employee_code}) – ${p.designation}`);
      }
      if (p.who === 'super_admin_account' || !p.role) continue;
      const role = (await c.query('SELECT id FROM roles WHERE key=$1', [p.role])).rows[0]; if (!role) throw new Error(`Unknown role ${p.role}`);
      const user = (await c.query('SELECT id FROM users WHERE employee_id=$1', [emp.id])).rows[0];
      if (user) { await c.query('UPDATE users SET role_id=$2 WHERE id=$1', [user.id, role.id]); log(`         login exists → role ${p.role}`); }
      else {
        const pw = tempPassword(); const email = `${String(p.login || emp.employee_code).toLowerCase()}@sdihrms.local`;
        await c.query('INSERT INTO users(email, password_hash, role_id, employee_id, must_change_password) VALUES ($1,$2,$3,$4,true)', [email, await bcrypt.hash(pw, 12), role.id, emp.id]);
        created.push({ name: full, id: emp.employee_code, phone: phone10(p.phone) ?? '', role: p.role, password: pw });
      }
    }
    // Reporting line for the task hierarchy: supervisors → Manager → Director → Founder
    const byDesig = async (n: string) => (await c.query(`SELECT e.id FROM employees e JOIN designations g ON g.id=e.designation_id WHERE g.name=$1 AND NOT e.attendance_exempt AND e.status='active' ORDER BY e.id LIMIT 1`, [n])).rows[0]?.id;
    const mgr = await byDesig('Manager');
    if (mgr) await c.query(`UPDATE employees e SET reporting_manager_id=$1 FROM designations g WHERE g.id=e.designation_id AND g.level >= 4 AND e.reporting_manager_id IS NULL AND e.id <> $1`, [mgr]);
    await c.query('COMMIT');
    console.log('\nDone ✓  New logins (Employee ID + temporary password — each person sets a new password at first login):');
    if (created.length) console.table(created); else console.log('  (no new logins – everyone already had one)');
  } catch (e) { await c.query('ROLLBACK'); console.error('Setup failed, nothing was changed:', (e as Error).message); process.exitCode = 1; }
  finally { await c.end(); }
})();
