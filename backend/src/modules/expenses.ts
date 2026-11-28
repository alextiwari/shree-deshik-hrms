import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, OnModuleInit, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Approvals } from '../core/approvals';
import { Notify } from '../core/notify';
import { Files } from '../core/files';
import { AuthUser, Perm, User, can, requireEmployee, scopeFilter } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { toCsv } from './payroll';

const CLAIM = { category_id: { type: 'int', required: true }, project_id: 'int', site_id: 'int', expense_date: { type: 'date', required: true }, purpose: { type: 'string', required: true }, description: 'text', vendor: 'string', submitted_amount: { type: 'money', required: true, min: 0.01 }, pay_via: { type: 'string', enum: ['direct', 'payroll'] } } as const;

@Controller()
export class ExpensesController implements OnModuleInit {
  constructor(private db: Db, private audit: Audit, private approvals: Approvals, private notify: Notify, private files: Files) {}

  onModuleInit() {
    this.approvals.register('expense', {
      title: async (id, c) => { const r = (await c.query(`SELECT x.*, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.employee_code, cat.name category FROM expense_claims x JOIN employees e ON e.id=x.employee_id JOIN expense_categories cat ON cat.id=x.category_id WHERE x.id=$1`, [id])).rows[0];
        const files = (await c.query('SELECT f.id, f.original_name, f.mime_type FROM expense_attachments a JOIN files f ON f.id=a.file_id WHERE a.claim_id=$1', [id])).rows;
        return { title: `Expense ${r.claim_no} ${r.category} ₹${r.submitted_amount} – ${r.name} (${r.employee_code})`, employee_id: r.employee_id, summary: { claim_no: r.claim_no, amount: r.submitted_amount, approved_amount: r.approved_amount, purpose: r.purpose, date: r.expense_date, attachments: files } }; },
      onStepApproved: async (id, c, _by, extra) => {
        await c.query(`UPDATE expense_claims SET status='under_review' WHERE id=$1 AND status='submitted'`, [id]);
        if (extra?.approved_amount != null) {
          const x = (await c.query('SELECT submitted_amount FROM expense_claims WHERE id=$1', [id])).rows[0];
          if (extra.approved_amount > Number(x.submitted_amount)) throw new BadRequestException('Approved amount cannot exceed the submitted amount');
          await c.query('UPDATE expense_claims SET approved_amount=$2 WHERE id=$1', [id, extra.approved_amount]);
        }
      },
      onApproved: async (id, c, by) => {
        const x = (await c.query(`UPDATE expense_claims SET status='approved', approved_amount=COALESCE(approved_amount, submitted_amount), decided_at=now() WHERE id=$1 RETURNING *`, [id])).rows[0];
        // Ledger: amount payable to employee (one entry per claim — unique constraint prevents duplicates)
        await c.query(`INSERT INTO ledger_entries(employee_id, project_id, entry_date, entry_kind, credit, ref_type, ref_id, narration, created_by) VALUES ($1,$2,$3,'expense_approved',$4,'expense_claim',$5,$6,$7)`,
          [x.employee_id, x.project_id, istDate(), x.approved_amount, x.id, `Approved ${x.claim_no}: ${x.purpose}`, by.userId]);
        if (x.pay_via === 'direct') {
          const acct = (await c.query(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('*' = ANY(r.permissions) OR 'payments.record' = ANY(r.permissions))`)).rows.map(r => r.id);
          await this.notify.send(acct, `Reimbursement due: ${x.claim_no}`, `₹${x.approved_amount} approved — record payment`, 'payment', { type: 'expense', id: x.id }, c);
        }
      },
      onRejected: async (id, c, _by, comment) => { await c.query(`UPDATE expense_claims SET status='rejected', review_comment=$2, decided_at=now() WHERE id=$1`, [id, comment]); },
    });
  }

  // -------- Employee self-service (Module 16, 17)
  @Post('me/expenses') async create(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, CLAIM);
    if (d.expense_date > istDate()) throw new BadRequestException('Expense date cannot be in the future');
    const cat = await this.db.one('SELECT * FROM expense_categories WHERE id=$1 AND is_active', [d.category_id]); if (!cat) throw new BadRequestException('Invalid category');
    if (cat.max_amount && d.submitted_amount > Number(cat.max_amount)) throw new BadRequestException(`${cat.name} claims are limited to ₹${cat.max_amount}`);
    const files: string[] = Array.isArray(b?.attachment_file_ids) ? b.attachment_file_ids : [];
    return this.db.tx(async c => {
      const no = (await c.query(`SELECT 'EXP-' || lpad(nextval('expense_no_seq')::text,5,'0') n`)).rows[0].n;
      const x = (await c.query(`INSERT INTO expense_claims(claim_no, employee_id, category_id, project_id, site_id, expense_date, purpose, description, vendor, submitted_amount, pay_via) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [no, eid, d.category_id, d.project_id ?? null, d.site_id ?? null, d.expense_date, d.purpose, d.description ?? null, d.vendor ?? null, d.submitted_amount, d.pay_via ?? 'direct'])).rows[0];
      for (const f of files) await this.attachFile(x.id, String(f), eid, c);
      if (b?.submit === true) return this.doSubmit(x.id, eid, c);
      return x;
    });
  }
  private async attachFile(claimId: number, fileId: string, eid: number, c: Q) {
    const f = (await c.query(`SELECT id FROM files WHERE id=$1 AND owner_employee_id=$2 AND purpose='receipt'`, [fileId, eid])).rows[0];
    if (!f) throw new BadRequestException('Attachment not found or not yours');
    await c.query('INSERT INTO expense_attachments(claim_id, file_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [claimId, fileId]);
  }
  private async doSubmit(id: number, eid: number, c: Q) {
    const x = (await c.query('SELECT x.*, cat.requires_receipt FROM expense_claims x JOIN expense_categories cat ON cat.id=x.category_id WHERE x.id=$1 AND x.employee_id=$2 FOR UPDATE OF x', [id, eid])).rows[0];
    if (!x) throw new NotFoundException(); if (!['draft', 'info_requested'].includes(x.status)) throw new BadRequestException(`Claim is ${x.status}`);
    if (x.requires_receipt && !(await c.query('SELECT 1 FROM expense_attachments WHERE claim_id=$1', [id])).rowCount) throw new BadRequestException('Attach the bill / receipt before submitting');
    // duplicate guard: same employee, date, category, amount already submitted/approved/paid
    const dup = (await c.query(`SELECT claim_no FROM expense_claims WHERE employee_id=$1 AND expense_date=$2 AND category_id=$3 AND submitted_amount=$4 AND id<>$5 AND status NOT IN ('draft','rejected')`, [eid, x.expense_date, x.category_id, x.submitted_amount, id])).rows[0];
    if (dup) throw new ConflictException(`Possible duplicate of ${dup.claim_no} (same date, category and amount)`);
    const dupBill = (await c.query(`SELECT x2.claim_no FROM expense_attachments a JOIN files f ON f.id=a.file_id JOIN files f2 ON f2.sha256=f.sha256 AND f2.id<>f.id JOIN expense_attachments a2 ON a2.file_id=f2.id JOIN expense_claims x2 ON x2.id=a2.claim_id AND x2.status NOT IN ('draft','rejected') WHERE a.claim_id=$1 LIMIT 1`, [id])).rows[0];
    if (dupBill) throw new ConflictException(`This bill image was already used in claim ${dupBill.claim_no}`);
    const resubmit = x.status === 'info_requested';
    await c.query(`UPDATE expense_claims SET status='submitted', submitted_at=now() WHERE id=$1`, [id]);
    if (resubmit) { await c.query(`UPDATE approval_tasks SET status='pending' WHERE request_type='expense' AND request_id=$1 AND status='waiting' AND comment LIKE '[info requested]%'`, [id]); return { id, status: 'submitted' }; }
    const wf = await this.approvals.start('expense', id, eid, c);
    return { id, claim_no: x.claim_no, status: 'submitted', workflow: wf };
  }
  @Post('me/expenses/:id/submit') submit(@Param('id') id: string, @User() u: AuthUser) { const eid = requireEmployee(u); return this.db.tx(c => this.doSubmit(idParam(id), eid, c)); }
  @Post('me/expenses/:id/attachments') async attach(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const x = await this.db.one('SELECT * FROM expense_claims WHERE id=$1 AND employee_id=$2', [idParam(id), eid]);
    if (!x || !['draft', 'info_requested'].includes(x.status)) throw new BadRequestException('Attachments can be added to drafts only');
    await this.db.tx(c => this.attachFile(x.id, String(b?.file_id), eid, c)); return { ok: true };
  }
  @Patch('me/expenses/:id') async edit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const x = await this.db.one('SELECT * FROM expense_claims WHERE id=$1 AND employee_id=$2', [idParam(id), eid]);
    if (!x || !['draft', 'info_requested'].includes(x.status)) throw new BadRequestException('Only drafts can be edited');
    const d = pick(b, CLAIM, true); const keys = Object.keys(d); if (!keys.length) return x;
    return (await this.db.q(`UPDATE expense_claims SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`, [x.id, ...keys.map(k => d[k])]))[0];
  }
  @Get('me/expenses') mine(@User() u: AuthUser) {
    return this.db.q(`SELECT x.*, cat.name category, p.name project, s.name site, (SELECT count(*) FROM expense_attachments a WHERE a.claim_id=x.id) attachments FROM expense_claims x JOIN expense_categories cat ON cat.id=x.category_id LEFT JOIN projects p ON p.id=x.project_id LEFT JOIN sites s ON s.id=x.site_id WHERE x.employee_id=$1 ORDER BY x.id DESC`, [requireEmployee(u)]);
  }
  @Get('me/expenses/summary') async mySummary(@User() u: AuthUser) {
    return this.db.one(`SELECT COALESCE(sum(submitted_amount) FILTER (WHERE status<>'draft'),0) submitted, COALESCE(sum(approved_amount) FILTER (WHERE status IN ('approved','payment_processing','paid')),0) approved, COALESCE(sum(paid_amount),0) paid,
      COALESCE(sum(approved_amount - paid_amount) FILTER (WHERE status IN ('approved','payment_processing')),0) payable, count(*) FILTER (WHERE status IN ('submitted','under_review')) pending FROM expense_claims WHERE employee_id=$1`, [requireEmployee(u)]);
  }
  @Get('expenses/:id') async one(@Param('id') id: string, @User() u: AuthUser) {
    const x = await this.db.one(`SELECT x.*, cat.name category, p.name project, s.name site, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name FROM expense_claims x JOIN expense_categories cat ON cat.id=x.category_id JOIN employees e ON e.id=x.employee_id LEFT JOIN projects p ON p.id=x.project_id LEFT JOIN sites s ON s.id=x.site_id WHERE x.id=$1`, [idParam(id)]);
    if (!x) throw new NotFoundException();
    if (x.employee_id !== u.employeeId && !can(u, 'expenses.read_all')) {
      const isApprover = await this.db.one(`SELECT 1 FROM approval_tasks WHERE request_type='expense' AND request_id=$1 AND approver_user_id=$2`, [x.id, u.userId]);
      if (!isApprover) throw new ForbiddenException();
    }
    const attachments = await this.db.q('SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.created_at FROM expense_attachments a JOIN files f ON f.id=a.file_id WHERE a.claim_id=$1', [x.id]);
    const payments = await this.db.q('SELECT p.*, u.email paid_by_email FROM reimbursement_payments p JOIN users u ON u.id=p.paid_by WHERE claim_id=$1 ORDER BY id', [x.id]);
    return { ...x, attachments, payments, trail: await this.approvals.trail('expense', x.id) };
  }

  // -------- Admin / Accountant (Module 18)
  @Perm('expenses.read_all') @Get('expenses') list(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [scopeFilter(u, 'e', p)];
    for (const f of ['status', 'employee_id', 'project_id', 'category_id']) if (q[f]) { p.push(q[f]); w.push(`x.${f}::text=$${p.length}`); }
    if (q.from) { p.push(q.from); w.push(`x.expense_date >= $${p.length}`); } if (q.to) { p.push(q.to); w.push(`x.expense_date <= $${p.length}`); }
    return this.db.q(`SELECT x.*, cat.name category, p.name project, s.name site, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name, (SELECT count(*) FROM expense_attachments a WHERE a.claim_id=x.id) attachments
      FROM expense_claims x JOIN expense_categories cat ON cat.id=x.category_id JOIN employees e ON e.id=x.employee_id LEFT JOIN projects p ON p.id=x.project_id LEFT JOIN sites s ON s.id=x.site_id WHERE ${w.join(' AND ')} ORDER BY x.id DESC LIMIT 1000`, p);
  }
  @Perm('expenses.review') @Post('expenses/:id/request-info') async requestInfo(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { comment: { type: 'text', required: true } });
    return this.db.tx(async c => {
      const x = (await c.query(`UPDATE expense_claims SET status='info_requested', review_comment=$2 WHERE id=$1 AND status IN ('submitted','under_review') RETURNING *`, [idParam(id), d.comment])).rows[0];
      if (!x) throw new BadRequestException('Claim is not under review');
      await c.query(`UPDATE approval_tasks SET status='waiting', comment='[info requested] ' || $2 WHERE request_type='expense' AND request_id=$1 AND status='pending'`, [x.id, d.comment]);
      const eu = await this.notify.userOfEmployee(x.employee_id, c);
      if (eu) await this.notify.send([eu], `More information needed: ${x.claim_no}`, d.comment, 'decision', { type: 'expense', id: x.id }, c);
      await this.audit.log(u, 'request_info', 'expense_claims', x.id, null, d, c); return x;
    });
  }
  /** Record a reimbursement payment. Row lock + payable check + unique (method, reference) prevent duplicate payments. */
  @Perm('payments.record') @Post('expenses/:id/payments') async pay(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { amount: { type: 'money', required: true, min: 0.01 }, payment_date: { type: 'date', required: true }, method: { type: 'string', required: true, enum: ['bank_transfer', 'upi', 'cash', 'cheque'] }, reference: { type: 'string', required: true } });
    return this.db.tx(async c => {
      const x = (await c.query('SELECT * FROM expense_claims WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!x) throw new NotFoundException();
      if (!['approved', 'payment_processing'].includes(x.status)) throw new BadRequestException(`Claim is ${x.status}; only approved claims can be paid`);
      if (x.pay_via === 'payroll') throw new BadRequestException('This claim is set to be paid through payroll');
      const payable = Math.round((Number(x.approved_amount) - Number(x.paid_amount)) * 100) / 100;
      if (d.amount > payable) throw new ConflictException(`Payment ₹${d.amount} exceeds payable balance ₹${payable}. Duplicate payment blocked.`);
      const pay = (await c.query(`INSERT INTO reimbursement_payments(claim_id, amount, payment_date, method, reference, paid_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [x.id, d.amount, d.payment_date, d.method, d.reference, u.userId])).rows[0];
      const paidNow = Math.round((Number(x.paid_amount) + d.amount) * 100) / 100;
      await c.query(`UPDATE expense_claims SET paid_amount=$2, status=$3 WHERE id=$1`, [x.id, paidNow, paidNow >= Number(x.approved_amount) ? 'paid' : 'payment_processing']);
      await c.query(`INSERT INTO ledger_entries(employee_id, project_id, entry_date, entry_kind, debit, ref_type, ref_id, narration, created_by) VALUES ($1,$2,$3,'reimbursement_paid',$4,'reimbursement_payment',$5,$6,$7)`,
        [x.employee_id, x.project_id, d.payment_date, d.amount, pay.id, `Paid ${x.claim_no} via ${d.method} ref ${d.reference}`, u.userId]);
      const eu = await this.notify.userOfEmployee(x.employee_id, c);
      if (eu) await this.notify.send([eu], `Reimbursement paid: ${x.claim_no}`, `₹${d.amount} via ${d.method.replace('_', ' ')} (ref ${d.reference})`, 'payment', { type: 'expense', id: x.id }, c);
      await this.audit.log(u, 'payment', 'expense_claims', x.id, null, pay, c);
      return { payment: pay, claim_status: paidNow >= Number(x.approved_amount) ? 'paid' : 'payment_processing', remaining: Math.round((Number(x.approved_amount) - paidNow) * 100) / 100 };
    });
  }

  // -------- Ledgers
  @Get('me/ledger') myLedger(@User() u: AuthUser) { return this.ledgerRows('employee_id', requireEmployee(u)); }
  @Perm('ledger.read') @Get('ledger/employee/:id') empLedger(@Param('id') id: string) { return this.ledgerRows('employee_id', idParam(id)); }
  @Perm('ledger.read') @Get('ledger/project/:id') projLedger(@Param('id') id: string) { return this.ledgerRows('project_id', idParam(id)); }
  private async ledgerRows(col: 'employee_id' | 'project_id', id: number) {
    const rows = await this.db.q(`SELECT l.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name, p.name project FROM ledger_entries l LEFT JOIN employees e ON e.id=l.employee_id LEFT JOIN projects p ON p.id=l.project_id WHERE l.${col}=$1 ORDER BY l.entry_date, l.id`, [id]);
    let bal = 0; for (const r of rows) { bal = Math.round((bal + Number(r.credit) - Number(r.debit)) * 100) / 100; r.balance = bal; }
    const tot = (k: string) => rows.filter(r => r.entry_kind === k).reduce((a, r) => a + Number(r.credit) + Number(r.debit), 0);
    return { entries: rows, totals: { expense_approved: tot('expense_approved'), reimbursement_paid: tot('reimbursement_paid'), salary_net: tot('salary_net'), outstanding_reimbursement: Math.round((tot('expense_approved') - tot('reimbursement_paid')) * 100) / 100 } };
  }
  @Perm('ledger.read') @Get('ledger/summary') summary() {
    return this.db.q(`SELECT e.id employee_id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, COALESCE(sum(l.credit) FILTER (WHERE entry_kind='expense_approved'),0) approved, COALESCE(sum(l.debit) FILTER (WHERE entry_kind='reimbursement_paid'),0) paid,
      COALESCE(sum(l.credit) FILTER (WHERE entry_kind='expense_approved'),0) - COALESCE(sum(l.debit) FILTER (WHERE entry_kind='reimbursement_paid'),0) outstanding, COALESCE(sum(l.credit) FILTER (WHERE entry_kind='salary_net'),0) salary_paid
      FROM employees e JOIN ledger_entries l ON l.employee_id=e.id GROUP BY e.id ORDER BY outstanding DESC`);
  }
  @Perm('ledger.read') @Get('ledger/projects') projects() {
    return this.db.q(`SELECT p.id, p.code, p.name, COALESCE(sum(x.approved_amount) FILTER (WHERE x.status IN ('approved','payment_processing','paid')),0) approved_expenses, COALESCE(sum(x.paid_amount),0) paid, COALESCE(sum(x.submitted_amount) FILTER (WHERE x.status IN ('submitted','under_review')),0) pending, p.budget
      FROM projects p LEFT JOIN expense_claims x ON x.project_id=p.id GROUP BY p.id ORDER BY p.id`);
  }
  @Perm('expenses.read_all', 'reports.read') @Get('expenses-export.csv') async exportCsv(@Res() res: any) {
    const rows = await this.db.q(`SELECT x.claim_no, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee, cat.name category, p.name project, x.expense_date, x.purpose, x.submitted_amount, x.approved_amount, x.paid_amount, x.status FROM expense_claims x JOIN employees e ON e.id=x.employee_id JOIN expense_categories cat ON cat.id=x.category_id LEFT JOIN projects p ON p.id=x.project_id ORDER BY x.id`);
    res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', 'attachment; filename="expenses.csv"'); res.send(toCsv(rows));
  }
}
