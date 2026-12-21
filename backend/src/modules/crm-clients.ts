import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { phone10 } from './crm-lib';

/* ------------------------------------------------------------------ ready-made sample Excel files for every bulk upload */
const SAMPLES: Record<string, { perm: string[]; title: string; head: string[]; rows: any[][]; notes: string[] }> = {
  employees: { perm: ['employees.write'], title: 'Employees', head: ['first_name', 'last_name', 'phone', 'email', 'date_of_birth', 'gender', 'joining_date', 'employment_type', 'department', 'designation', 'site', 'project', 'shift', 'address', 'emergency_contact_name', 'emergency_contact_phone'],
    rows: [['Ramesh', 'Patel', '9800000001', 'ramesh@example.com', '1990-05-14', 'male', '2026-12-01', 'full_time', 'Sales', 'Sales Executive', 'Head Office', '', 'General', 'Vapi', 'Suresh Patel', '9800000002']],
    notes: ['Row 1 = column names (keep them). One employee per row from row 2.', 'Dates as YYYY-MM-DD. employment_type: full_time, part_time, contract, intern, consultant, daily_wage.', 'department / designation / site / project / shift must match the names already in the software.', 'Delete the example row before uploading.'] },
  leads: { perm: ['crm.leads.all'], title: 'Leads', head: ['Name', 'Mobile', 'Email', 'City', 'Project', 'Budget', 'Source', 'Note'],
    rows: [['Rakesh Shah', '9800000011', '', 'Vapi', 'Ayodhya Villa', '6000000', 'Facebook', 'Wants 3 BHK, site visit Sunday']],
    notes: ['Mobile is required (10 digits). Duplicates are not added twice.', 'Source: Facebook, Instagram, WhatsApp, Website, 99acres, MagicBricks, Walk-in, Reference …', 'Delete the example row before uploading.'] },
  bookings: { perm: ['crm.bookings'], title: 'Units & bookings', head: ['UNIT NO.', 'FLOOR', 'TYPE', 'CARPET AREA (SQ.FT.)', 'SALEABLE AREA (SQ.FT.)', 'CUSTOMER / BOOKING NAME', 'CONTACT NO.', 'AGREEMENT VALUE (₹)', 'TOTAL PENDING (₹)', 'PAYMENT / FOLLOW-UP NOTE', 'LOAN AMOUNT (₹)', 'BANK', 'LOAN REMARKS'],
    rows: [['101', 1, '2BHK', 643, 1093, 'Sample Buyer', '9800000021', 3200000, 2036000, 'Will pay after loan', '15 lacs', 'HDFC', 'Salary slip pending'], ['102', 1, '1BHK', 444, 755, 'NA', '', '', '', '', '', '', ''], ['Shop 01', 'Ground', 'Shop', 250, 300, '', '', '', '', '', '', '', '']],
    notes: ['One row per unit (flat, shop, row house, plot). Units that are not in the software are created.', 'Customer name blank or NA = unit available. With a name + mobile = booked. Agreement value: the price (paid so far = agreement − pending goes in as one opening receipt). Without it, price = pending for now.', 'Upload in Sales → Bookings & buyers → Import from Excel. Delete the example rows first.'] },
  units: { perm: ['crm.inventory.manage'], title: 'Inventory', head: ['PROJECT', 'UNIT NO.', 'CATEGORY', 'TYPE', 'BLOCK / WING', 'FLOOR', 'CARPET AREA (SQ.FT.)', 'SALEABLE AREA (SQ.FT.)', 'CONSTRUCTION AREA (SQ.FT.)', 'JANTRI RATE (₹/SQ.FT.)', 'PRICE (₹)', 'FACING', 'STATUS', 'OWNERSHIP / ALLOCATED TO', 'REMARKS'],
    rows: [['Divine Enclave', '101', 'Flat', '2BHK', 'A', 1, 643, 1093, '', 2200, 3200000, 'East', 'Available', 'Builder', ''], ['Divine Enclave', 'Shop 01', 'Shop', '', '', 'Ground', 250, 300, '', '', 2500000, 'North', 'Hold', 'Land Owner', 'Road facing'], ['Ayodhya Villa', '12', 'Row house', '3BHK', '', '', 980, '', 1170, 2200, 2574000, '', 'Available', 'Unallocated', '']],
    notes: ['One row per unit. Unit no. is required; the rest can be blank.', 'Project: exact project name (leave the column empty when you import into one chosen project). A new name can create a new project if you tick that option.', 'Facing: East, West, North, South, North-East, North-West, South-East, South-West. Floor: number (0 = ground).', 'Category: Flat, Shop, Office, Row house, Villa, Plot, Industrial plot, Shed. Type: 1BHK … 5BHK.', 'Status: Available, Hold or Blocked (Booked units are kept as they are – bookings come from Bookings → Import).', 'Same unit no. again = it is updated, not added twice. Delete the example rows first.', 'JV projects: Ownership = Builder, Land Owner, Joint, Unallocated or the exact name of a partner added in Project Command Center → JV. Jantri rate (optional) overrides the project rate for that unit; row houses use the construction area.'] },
  loans: { perm: ['loan.manage', 'loan.work'], title: 'Loan files', head: ['UNIT NO.', 'CUSTOMER NAME', 'MOBILE', 'CUSTOMER TYPE', 'CO-APPLICANT', 'CO-APPLICANT TYPE', 'LOAN REQUIRED (₹)', 'AGENT MOBILE'],
    rows: [['101', 'Sample Buyer', '9800000041', 'Salaried', 'Wife name', 'Self-employed', 2000000, '9800000051']],
    notes: ['One row per customer. Choose the project when uploading (Home loans → Loan files → Excel upload).', 'Customer type: Salaried or Self-employed – the document checklist is made from it.', 'Agent mobile: an agent already added in Loan agents (blank = assign later).', 'Delete the example row before uploading.'] },
  partners: { perm: ['crm.leads.all'], title: 'Brokers & channel partners', head: ['Name', 'Contact person', 'Mobile', 'Email', 'RERA no.', 'Commission %', 'Projects allowed'],
    rows: [['Shree Realty', 'Mahesh Desai', '9800000031', 'mahesh@example.com', 'AG/GJ/VALSAD/123', 1.5, 'Ayodhya Villa, Divine Enclave']],
    notes: ['Projects allowed: project names separated by comma. Empty = all projects for sale.', 'Commission % between 0 and 20.', 'Delete the example row before uploading.'] },
};

@Controller()
export class CrmClientsController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  @Get('samples/:kind') async sample(@Param('kind') kind: string, @User() u: AuthUser, @Res() res: any) {
    const s = SAMPLES[kind]; if (!s) throw new NotFoundException('No sample for this');
    if (!s.perm.some(p => can(u, p))) throw new ForbiddenException('Not allowed');
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(s.title);
    ws.addRow(s.head); s.rows.forEach(r => ws.addRow(r));
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
    for (let i = 2; i <= s.rows.length + 1; i++) ws.getRow(i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
    ws.columns.forEach(c => { c.width = 20; }); ws.views = [{ state: 'frozen', ySplit: 1 }];
    const n = wb.addWorksheet('How to fill'); n.addRow(['How to fill this file']).font = { bold: true, size: 13 }; s.notes.forEach(t => n.addRow([t])); n.getColumn(1).width = 110;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="SDIHRMS-sample-${kind}.xlsx"`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  /* ------------------------------------------------------------------ brokers / CP bulk upload */
  @Perm('crm.leads.all') @Post('crm/partners/import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async partners(@UploadedFile() file: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose the Excel file');
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(file.buffer); } catch { throw new BadRequestException('Could not read this Excel file'); }
    const ws = wb.worksheets[0]; const h: string[] = []; ws.getRow(1).eachCell((c, i) => { h[i] = String(c.text ?? '').trim().toLowerCase(); });
    const col = (k: string) => h.findIndex(x => x?.includes(k));
    const projects = await this.db.q('SELECT id, lower(name) n FROM projects');
    let added = 0, updated = 0; const bad: string[] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r); const g = (k: string) => { const i = col(k); return i > 0 ? String(row.getCell(i).text ?? '').trim() : ''; };
      const name = g('name'); if (!name) continue;
      const ph = phone10(g('mobile') || g('phone')); const pct = Number(g('commission') || 0);
      if (!(pct >= 0 && pct <= 20)) { bad.push(`Row ${r}: commission must be 0–20`); continue; }
      const pn = g('project').split(',').map(x => x.trim().toLowerCase()).filter(Boolean); const ids = pn.map(n => projects.find((p: any) => p.n === n)?.id).filter(Boolean);
      if (pn.length && ids.length !== pn.length) { bad.push(`Row ${r}: project not found – ${pn.filter(n => !projects.some((p: any) => p.n === n)).join(', ')}`); continue; }
      const ex = ph ? await this.db.one('SELECT id FROM crm_partners WHERE right(regexp_replace(phone, \'\\D\', \'\', \'g\'), 10)=$1', [ph]) : await this.db.one('SELECT id FROM crm_partners WHERE lower(name)=lower($1)', [name]);
      const v = [name, g('contact') || null, ph || null, g('email') || null, g('rera') || null, pct, ids.length ? ids : null];
      if (ex) { await this.db.q('UPDATE crm_partners SET name=$2, contact_person=$3, phone=$4, email=$5, rera_no=$6, commission_pct=$7, project_ids=$8 WHERE id=$1', [ex.id, ...v]); updated++; }
      else { await this.db.q('INSERT INTO crm_partners(name, contact_person, phone, email, rera_no, commission_pct, project_ids) VALUES ($1,$2,$3,$4,$5,$6,$7)', v); added++; }
    }
    await this.audit.log(u, 'crm.partner.import', 'crm_partner', null, null, { added, updated });
    return { added, updated, errors: bad };
  }
  @Perm('crm.leads.all') @Patch('crm/partners/:id/projects') async partnerProjects(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const ids = b?.project_ids == null ? null : (Array.isArray(b.project_ids) ? b.project_ids : []).map((x: any) => idParam(x));
    const r = await this.db.one('UPDATE crm_partners SET project_ids=$2 WHERE id=$1 RETURNING id, project_ids', [idParam(id), ids && ids.length ? ids : null]); if (!r) throw new NotFoundException('Partner not found');
    await this.audit.log(u, 'crm.partner.projects', 'crm_partner', r.id, null, { project_ids: r.project_ids }); return r;
  }

  /** Who sent which project to which customer on WhatsApp (from the lead history). */
  @Perm('crm.leads.all') @Get('crm/reports/shares') async shares(@Query() q: any) {
    const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to : new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '') ? q.from : new Date(Date.parse(to) - 29 * 864e5).toISOString().slice(0, 10);
    const rows = await this.db.q(`SELECT a.id, a.at, a.text, l.id lead_id, l.name lead, l.phone, l.status, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email) by_name
      FROM crm_activities a JOIN crm_leads l ON l.id=a.lead_id LEFT JOIN users u ON u.id=a.by_user LEFT JOIN employees e ON e.id=u.employee_id
      WHERE a.kind='note' AND (a.text LIKE 'WhatsApp shared:%' OR a.text LIKE 'WhatsApp sent:%') AND (a.at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 ORDER BY a.at DESC LIMIT 3000`, [from, to]);
    const out = rows.map((r: any) => { const m = String(r.text).match(/^WhatsApp (?:shared|sent): ([^(]*)(?:\((.*)\))?/); return { ...r, projects: (m?.[1] ?? '').split(',').map((x: string) => x.trim()).filter(Boolean), parts: m?.[2] ?? '' }; });
    const by = (f: (r: any) => string[]) => { const o: Record<string, number> = {}; for (const r of out) for (const k of f(r)) o[k] = (o[k] ?? 0) + 1; return Object.entries(o).map(([k, n]) => ({ name: k, n })).sort((a, b) => b.n - a.n); };
    return { from, to, rows: out, by_person: by(r => [r.by_name]), by_project: by(r => r.projects), customers: new Set(out.map((r: any) => r.lead_id)).size };
  }

  /* ------------------------------------------------------------------ clients (buyers) */
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.all') @Get('crm/clients') async clients(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [`b.status='active'`];
    if (q.project_id) { p.push(idParam(q.project_id)); w.push(`x.project_id=$${p.length}`); }
    if (!can(u, 'crm.leads.all') && !can(u, 'crm.receipts')) { p.push(u.userId); w.push(`b.owner_user_id=$${p.length}`); }
    const rows = await this.db.q(`SELECT b.id, b.buyer_name, b.phone, b.buyer_email, b.buyer_dob, b.buyer_anniversary, b.booked_on, x.label unit, x.config, p.id project_id, p.name project,
        (b.price-b.discount)::float net, COALESCE((SELECT sum(r.amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received, b.price_pending_only,
        (SELECT u2.last_login_at FROM users u2 JOIN roles r2 ON r2.id=u2.role_id WHERE u2.login_phone=right(regexp_replace(b.phone, '\\D', '', 'g'), 10) AND r2.key='customer' LIMIT 1) last_login_at,
        EXISTS (SELECT 1 FROM users u2 JOIN roles r2 ON r2.id=u2.role_id WHERE u2.login_phone=right(regexp_replace(b.phone, '\\D', '', 'g'), 10) AND r2.key='customer') has_login
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE ${w.join(' AND ')} ORDER BY p.name, length(x.label), x.label`, p);
    const today = new Date(Date.now() + 330 * 60000); const md = (d: any) => d ? String(d instanceof Date ? d.toISOString() : d).slice(5, 10) : '';
    const tm = today.toISOString().slice(5, 10); const in7 = Array.from({ length: 8 }, (_, i) => new Date(today.getTime() + i * 864e5).toISOString().slice(5, 10));
    const events = rows.flatMap((r: any) => [['birthday', r.buyer_dob], ['anniversary', r.buyer_anniversary]].filter(([, d]) => d && in7.includes(md(d))).map(([k, d]) => ({ kind: k, today: md(d) === tm, day: md(d), id: r.id, name: r.buyer_name, phone: r.phone, project: r.project, unit: r.unit })))
      .sort((a: any, b: any) => in7.indexOf(a.day) - in7.indexOf(b.day));
    const projects = await this.db.q(`SELECT id, name FROM projects WHERE for_sale OR id IN (SELECT x.project_id FROM crm_units x JOIN crm_bookings b ON b.unit_id=x.id) ORDER BY name`);
    return { rows, events, projects };
  }
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.all') @Patch('crm/clients/:id') async setClient(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { buyer_dob: 'date', buyer_anniversary: 'date', buyer_email: 'email' }, true); const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to change');
    const r = await this.db.one(`UPDATE crm_bookings SET ${k.map((x, i) => `${x}=$${i + 2}`).join(', ')} WHERE id=$1 AND status='active' RETURNING id`, [idParam(id), ...k.map(x => (d as any)[x] || null)]);
    if (!r) throw new NotFoundException('Client not found'); await this.audit.log(u, 'crm.client.update', 'crm_booking', r.id, null, k); return { ok: true };
  }
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.all') @Post('crm/clients/:id/wished') async wished(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const kind = b?.kind === 'anniversary' ? 'anniversary' : 'birthday';
    const bk = await this.db.one(`SELECT id FROM crm_bookings WHERE id=$1`, [idParam(id)]); if (!bk) throw new NotFoundException('Client not found');
    await this.db.q('INSERT INTO crm_booking_followups(booking_id, note, by_user) VALUES ($1,$2,$3)', [bk.id, kind === 'birthday' ? '🎂 Birthday wish sent on WhatsApp' : '💐 Anniversary wish sent on WhatsApp', u.userId]); return { ok: true };
  }
}

  /** Called once a day (CRM daily job): tell the sales person and sales heads whose birthday / anniversary is today. */
export async function clientWishes(db: Db, notify: Notify) {
    const rows = await db.q(`SELECT b.id, b.buyer_name, b.owner_user_id, p.name project, x.label unit,
        (to_char(b.buyer_dob,'MM-DD') = to_char((now() AT TIME ZONE 'Asia/Kolkata')::date,'MM-DD')) bday, (to_char(b.buyer_anniversary,'MM-DD') = to_char((now() AT TIME ZONE 'Asia/Kolkata')::date,'MM-DD')) anniv
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.status='active'
        AND (to_char(b.buyer_dob,'MM-DD') = to_char((now() AT TIME ZONE 'Asia/Kolkata')::date,'MM-DD') OR to_char(b.buyer_anniversary,'MM-DD') = to_char((now() AT TIME ZONE 'Asia/Kolkata')::date,'MM-DD'))`);
    if (!rows.length) return 0;
    const heads = (await db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('crm.leads.all' = ANY(r.permissions) OR '*' = ANY(r.permissions))`)).map((x: any) => x.id);
    for (const r of rows) {
      const what = [r.bday && '🎂 birthday', r.anniv && '💐 anniversary'].filter(Boolean).join(' & ');
      await notify.send([...new Set([r.owner_user_id, ...heads].filter(Boolean))], `Client ${what} today`, `${r.buyer_name} (${r.project} · ${r.unit}) – send a wish from Clients`, 'crm').catch(() => {});
    }
    return rows.length;
  }
