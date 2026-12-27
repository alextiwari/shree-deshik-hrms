import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam } from '../core/validate';

/**
 * Menu show / hide (each person for themselves; Super Admin / Admin also for others) and the Super Admin "reset sales data"
 * tool (removes test sales data – leads, inventory, bookings, receipts … – while HR, attendance, payroll and settings stay).
 * Hiding a menu item only tidies the screen; rights are still checked on the server.
 */
const cleanHidden = (v: any) => { if (!Array.isArray(v)) throw new BadRequestException('hidden must be a list of menu links');
  return [...new Set(v.map(String).filter(s => /^\/[\w\-/?=&.]*$/.test(s) && s.length <= 120))].slice(0, 300); };
const isAdmin = (u: AuthUser) => ['super_admin', 'admin'].includes(u.role) || (u.extraRoles ?? []).some(r => ['super_admin', 'admin'].includes(r)) || u.permissions.includes('*');

/** Parts of the sales data that can be removed, and their tables (deleted in a safe order inside one transaction). */
export const RESET_PARTS: Record<string, { label: string; tables: string[] }> = {
  leads: { label: 'Leads, calls, site visits, quotations and campaigns', tables: ['crm_outbox', 'crm_ai_calls', 'crm_tokens', 'crm_activities', 'crm_calls', 'crm_qr_checkins', 'crm_visits', 'crm_quotations', 'crm_lead_touches', 'crm_brochure_reads', 'crm_doc_views', 'crm_share_links', 'crm_inventory_shares', 'crm_placement_checks', 'crm_campaign_spends', 'crm_campaign_placements', 'crm_campaigns', 'crm_leads'] },
  bookings: { label: 'Bookings, receipts, customers, refunds, documents and possession', tables: ['crm_tokens', 'crm_booking_owners', 'crm_booking_docs', 'crm_cheques', 'crm_booking_followups', 'crm_booking_forms', 'crm_booking_charges', 'crm_booking_schedule', 'crm_customer_changes', 'crm_generated_docs', 'crm_documents', 'crm_handover', 'crm_possession_items', 'crm_possession_status', 'crm_snags', 'crm_requests', 'crm_refunds', 'crm_receipts', 'crm_bookings'] },
  inventory: { label: 'Inventory (units, price requests, unit history, construction stages raised)', tables: ['crm_tokens', 'crm_price_requests', 'crm_unit_history', 'crm_units_bin', 'crm_stage_done', 'crm_project_updates', 'crm_units'] },
  partners: { label: 'Associates / brokers and their payouts', tables: ['crm_partner_payouts', 'crm_partners'] },
  loans: { label: 'Home loan files', tables: ['loan_stage_log', 'loan_queries', 'loan_doc_versions', 'loan_docs', 'loan_disbursements', 'loan_change_requests', 'loan_commission_payouts', 'loan_reports', 'loan_apps', 'loan_files'] },
};

@Controller()
export class UiAdminController {
  constructor(private db: Db, private audit: Audit) {}

  @Get('me/menu') async myMenu(@User() u: AuthUser) { return { hidden: (await this.db.one('SELECT menu_hidden FROM users WHERE id=$1', [u.userId]))?.menu_hidden ?? [] }; }
  @Put('me/menu') async setMyMenu(@Body() b: any, @User() u: AuthUser) {
    const hidden = cleanHidden(b?.hidden); await this.db.q('UPDATE users SET menu_hidden=$2 WHERE id=$1', [u.userId, hidden]); return { hidden };
  }
  /** Super Admin / Admin: menu of another person. */
  @Perm('roles.manage') @Get('users/:id/menu') async userMenu(@Param('id') id: string, @User() u: AuthUser) {
    if (!isAdmin(u)) throw new ForbiddenException('Only Super Admin or Admin can change another person\'s menu');
    const r = await this.db.one('SELECT id, menu_hidden FROM users WHERE id=$1', [idParam(id)]); if (!r) throw new NotFoundException('User not found'); return { hidden: r.menu_hidden ?? [] };
  }
  @Perm('roles.manage') @Put('users/:id/menu') async setUserMenu(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!isAdmin(u)) throw new ForbiddenException('Only Super Admin or Admin can change another person\'s menu');
    const uid = idParam(id); const t = await this.db.one(`SELECT u.id, r.key role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1`, [uid]); if (!t) throw new NotFoundException('User not found');
    if (t.role === 'super_admin' && u.role !== 'super_admin' && uid !== u.userId) throw new ForbiddenException('Only a Super Admin can change a Super Admin\'s menu');
    const hidden = cleanHidden(b?.hidden); await this.db.q('UPDATE users SET menu_hidden=$2 WHERE id=$1', [uid, hidden]);
    await this.audit.log(u, 'menu.set', 'users', uid, null, { hidden: hidden.length }); return { hidden };
  }

  /** Super Admin: how many rows each part would remove (shown before the reset). */
  @Get('admin/sales-reset') async resetPreview(@User() u: AuthUser) {
    if (u.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can reset sales data');
    const out: any[] = [];
    for (const [key, p] of Object.entries(RESET_PARTS)) { let rows = 0; for (const t of p.tables) rows += Number((await this.db.one(`SELECT count(*)::int n FROM ${t}`)).n); out.push({ key, label: p.label, rows }); }
    return { parts: out, keeps: 'Employees, attendance, leave, payroll, accounts settings, projects & sites, sales masters, payment plans, charges and all settings stay.' };
  }
  /** Super Admin: remove the chosen sales data. Type DELETE SALES DATA to confirm. Accounts entries of removed bookings / receipts are reversed by the next accounts sync. */
  @Post('admin/sales-reset') async reset(@Body() b: any, @User() u: AuthUser) {
    if (u.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can reset sales data');
    if (String(b?.confirm ?? '').trim().toUpperCase() !== 'DELETE SALES DATA') throw new BadRequestException('Type DELETE SALES DATA to confirm');
    const parts: string[] = Array.isArray(b?.parts) ? b.parts.filter((k: any) => k in RESET_PARTS) : []; if (!parts.length) throw new BadRequestException('Choose what to remove');
    // bookings cannot stay without their units, units cannot go while bookings stay
    if (parts.includes('inventory') && !parts.includes('bookings')) parts.push('bookings');
    const removed: Record<string, number> = {};
    await this.db.tx(async c => {
      if (parts.includes('bookings')) { await c.query('DELETE FROM incentive_entries'); await c.query('UPDATE loan_files SET booking_id=NULL WHERE booking_id IS NOT NULL'); await c.query('UPDATE loan_disbursements SET crm_receipt_id=NULL WHERE crm_receipt_id IS NOT NULL');
        await c.query(`UPDATE users SET is_active=false WHERE role_id=(SELECT id FROM roles WHERE key='customer')`); }
      if (parts.includes('leads') && !parts.includes('bookings')) await c.query('UPDATE crm_bookings SET lead_id=NULL WHERE lead_id IS NOT NULL');
      if (parts.includes('inventory')) { await c.query('UPDATE loan_files SET unit_id=NULL WHERE unit_id IS NOT NULL'); await c.query('UPDATE con_issues SET unit_id=NULL WHERE unit_id IS NOT NULL'); }
      if (parts.includes('partners')) { await c.query('UPDATE loan_files SET partner_id=NULL WHERE partner_id IS NOT NULL'); await c.query('UPDATE crm_leads SET partner_id=NULL WHERE partner_id IS NOT NULL'); await c.query('UPDATE crm_bookings SET partner_id=NULL WHERE partner_id IS NOT NULL');
        await c.query(`UPDATE users SET is_active=false, crm_partner_id=NULL WHERE crm_partner_id IS NOT NULL`); }
      // delete in passes: a table that is still referenced waits for the next pass (savepoints keep the transaction usable)
      let left = parts.flatMap(k => RESET_PARTS[k].tables);
      for (let pass = 0; pass < 6 && left.length; pass++) {
        const next: string[] = [];
        for (const t of left) { await c.query('SAVEPOINT r'); try { const r = await c.query(`DELETE FROM ${t}`); removed[t] = (removed[t] ?? 0) + (r.rowCount ?? 0); await c.query('RELEASE SAVEPOINT r'); }
          catch (e: any) { await c.query('ROLLBACK TO SAVEPOINT r'); if (e?.code !== '23503') throw e; next.push(t); } }
        left = next;
      }
      if (left.length) throw new BadRequestException(`Could not remove ${left.join(', ')} – other data still points to it. Choose the related parts too.`);
    });
    const total = Object.values(removed).reduce((a, n) => a + n, 0);
    await this.audit.log(u, 'sales.reset', 'crm', null, null, { parts, rows: total, tables: removed });
    return { parts, rows: total, tables: removed };
  }
}
