import { Controller, ForbiddenException, Get, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { AuthUser, User, can } from '../core/auth';
import { maskPhone, fieldRights } from '../core/fields';

/**
 * Global search (top bar): projects, units, leads, customers / bookings, booking documents and employees.
 * Each group is searched only if the person has the right, with the same "own records only" rules as the screens.
 */
@Controller()
export class SearchController {
  constructor(private db: Db) {}
  @Get('search') async search(@Query('q') q: string, @User() u: AuthUser) {
    const t = String(q ?? '').trim().slice(0, 60); if (t.length < 2) return { q: t, groups: [] };
    const like = `%${t.replace(/[%_\\]/g, m => '\\' + m)}%`; const digits = t.replace(/\D/g, ''); const contact = fieldRights(u).contact;
    const all = can(u, 'crm.leads.all'); const groups: { key: string; label: string; items: any[] }[] = [];
    const add = (key: string, label: string, items: any[]) => { if (items.length) groups.push({ key, label, items }); };
    if (can(u, 'crm.inventory') || can(u, 'org.manage') || can(u, 'construction.view')) {
      add('projects', 'Projects', (await this.db.q(`SELECT id, name, location, crm_type FROM projects WHERE name ILIKE $1 OR COALESCE(location,'') ILIKE $1 OR COALESCE(code,'') ILIKE $1 ORDER BY name LIMIT 6`, [like]))
        .map((r: any) => ({ id: r.id, title: r.name, sub: [r.crm_type, r.location].filter(Boolean).join(' · '), kind: 'project' })));
    }
    if (can(u, 'crm.inventory')) {
      add('units', 'Units', (await this.db.q(`SELECT x.id, x.label, x.status, x.config, x.category, p.name project, p.id project_id FROM crm_units x JOIN projects p ON p.id=x.project_id
        WHERE x.label ILIKE $1 OR (p.name || ' ' || x.label) ILIKE $1 ORDER BY p.name, x.label LIMIT 8`, [like])).map((r: any) => ({ id: r.id, project_id: r.project_id, title: `${r.project} · ${r.label}`, sub: [r.config ?? r.category, r.status].filter(Boolean).join(' · '), kind: 'unit', status: r.status })));
    }
    if (can(u, 'crm.leads.own') || all) {
      const p: any[] = [like, digits.length >= 4 ? `%${digits}%` : null]; let w = `(l.name ILIKE $1 OR COALESCE(l.email,'') ILIKE $1${contact ? ` OR ($2::text IS NOT NULL AND l.phone LIKE $2)` : ''})`;
      if (!all) { p.push(u.userId); w += ` AND l.owner_user_id=$3`; }
      add('leads', 'Leads', (await this.db.q(`SELECT l.id, l.name, l.phone, l.status, pr.name project FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id WHERE ${w} ORDER BY l.last_activity_at DESC NULLS LAST LIMIT 6`, p))
        .map((r: any) => ({ id: r.id, title: r.name, sub: [contact ? r.phone : maskPhone(r.phone), r.project, r.status].filter(Boolean).join(' · '), kind: 'lead' })));
    }
    if (can(u, 'crm.bookings') || can(u, 'crm.receipts')) {
      const p: any[] = [like, digits.length >= 4 ? `%${digits}%` : null]; let w = `(b.buyer_name ILIKE $1 OR x.label ILIKE $1 OR ('BK-' || b.id) ILIKE $1${contact ? ` OR ($2::text IS NOT NULL AND b.phone LIKE $2)` : ''})`;
      if (!all && !can(u, 'crm.receipts')) { p.push(u.userId); w += ` AND b.owner_user_id=$3`; }
      add('bookings', 'Customers & bookings', (await this.db.q(`SELECT b.id, b.buyer_name, b.phone, b.status, x.label unit, p.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE ${w} ORDER BY b.id DESC LIMIT 6`, p))
        .map((r: any) => ({ id: r.id, title: r.buyer_name, sub: [`${r.project} · ${r.unit}`, contact ? r.phone : maskPhone(r.phone), r.status === 'active' ? null : r.status].filter(Boolean).join(' · '), kind: 'booking' })));
      const p2: any[] = [like]; let w2 = `d.title ILIKE $1`; if (!all && !can(u, 'crm.receipts')) { p2.push(u.userId); w2 += ` AND b.owner_user_id=$2`; }
      add('documents', 'Booking documents', (await this.db.q(`SELECT d.id, d.title, d.booking_id, b.buyer_name, x.label unit FROM crm_documents d JOIN crm_bookings b ON b.id=d.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE ${w2} ORDER BY d.id DESC LIMIT 6`, p2))
        .map((r: any) => ({ id: r.booking_id, doc_id: r.id, title: r.title, sub: `${r.buyer_name} · ${r.unit}`, kind: 'booking' })));
    }
    if (can(u, 'employees.read')) {
      add('employees', 'Employees', (await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department FROM employees e LEFT JOIN departments d ON d.id=e.department_id
        WHERE (e.first_name || ' ' || COALESCE(e.last_name,'')) ILIKE $1 OR e.employee_code ILIKE $1 ORDER BY e.status='active' DESC, name LIMIT 6`, [like])).map((r: any) => ({ id: r.id, title: String(r.name).trim(), sub: [r.employee_code, r.department].filter(Boolean).join(' · '), kind: 'employee' })));
    }
    return { q: t, groups };
  }

  /** Inventory overview (premium dashboard): counts by status, project-wise table, booked value, holds ending soon, recent unit changes. */
  @Get('crm/inventory/overview') async overview(@Query('project_id') pid: string, @User() u: AuthUser) {
    if (!can(u, 'crm.inventory') && !can(u, 'crm.bookings')) throw new ForbiddenException();
    const p: any[] = []; let w = 'TRUE'; if (Number(pid)) { p.push(Number(pid)); w = 'x.project_id=$1'; }
    const t = await this.db.one(`SELECT count(*)::int total, count(*) FILTER (WHERE x.status='available')::int available, count(*) FILTER (WHERE x.status='hold')::int hold,
      count(*) FILTER (WHERE x.status='booked')::int booked, count(*) FILTER (WHERE x.status='sold')::int sold, count(*) FILTER (WHERE x.status='blocked')::int blocked,
      COALESCE(sum(x.rate) FILTER (WHERE x.status IN ('booked','sold')),0)::float sold_value, COALESCE(sum(x.rate) FILTER (WHERE x.status='available'),0)::float unsold_value,
      count(*) FILTER (WHERE x.status='hold' AND x.hold_until < now() + interval '1 day')::int hold_ending FROM crm_units x WHERE ${w}`, p);
    const projects = await this.db.q(`SELECT pr.id, pr.name, pr.location, pr.crm_type, pr.cover_file_id, pr.logo_file_id, count(x.id)::int total, count(x.id) FILTER (WHERE x.status='available')::int available,
      count(x.id) FILTER (WHERE x.status='hold')::int hold, count(x.id) FILTER (WHERE x.status='booked')::int booked, count(x.id) FILTER (WHERE x.status='sold')::int sold
      FROM projects pr JOIN crm_units x ON x.project_id=pr.id GROUP BY pr.id ORDER BY pr.name`);
    const recent = await this.db.q(`SELECT h.id, h.action, h.label, h.at, h.new, pr.name project, COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), u2.email) by_name
      FROM crm_unit_history h LEFT JOIN projects pr ON pr.id=h.project_id LEFT JOIN users u2 ON u2.id=h.by_user LEFT JOIN employees e ON e.id=u2.employee_id ${Number(pid) ? 'WHERE h.project_id=$1' : ''} ORDER BY h.id DESC LIMIT 8`, p).catch(() => []);
    return { totals: t, projects, recent };
  }
}
