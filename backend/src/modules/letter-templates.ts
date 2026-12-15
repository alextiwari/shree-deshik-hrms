import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam } from '../core/validate';

/**
 * Company letter formats: the text of each letter (allotment, possession, NOC, demand, receipt, welcome, cancellation, custom)
 * with {placeholders}. One for all projects and, if needed, a different one for a project. Letters are printed on the letterhead.
 */
export const KINDS = ['receipt', 'allotment', 'demand', 'noc', 'possession', 'welcome', 'cancellation', 'custom'] as const;
export const PLACEHOLDERS: Record<string, string> = {
  buyer_name: 'Buyer name', co_buyer: 'Co-applicant', phone: 'Buyer mobile', email: 'Buyer email', address: 'Buyer address', unit: 'Unit number', config: 'Type (2 BHK …)', area: 'Area (sq ft)',
  project: 'Project name', project_location: 'Project location', rera: 'RERA number', booked_on: 'Booking date', agreement_value: 'Agreement value ₹', agreement_value_words: 'Agreement value in words',
  received: 'Received till date ₹', balance: 'Balance ₹', plan: 'Payment plan', due_total: 'Amount due now ₹', due_total_words: 'Amount due in words', due_table: 'Table of dues',
  receipt_no: 'Receipt number', receipt_amount: 'Receipt amount ₹', receipt_amount_words: 'Receipt amount in words', receipt_mode: 'Payment mode', receipt_date: 'Payment date', receipt_ref: 'Cheque / UTR ref.',
  loan_bank: 'Loan bank', possession_date: 'Possession date', today: 'Today’s date', company: 'Company name', ref_no: 'Letter reference', sales_person: 'Sales person',
};
export const DEFAULTS: Record<string, { title: string; body: string; footer?: string; show_schedule?: boolean }> = {
  allotment: { title: 'ALLOTMENT LETTER', body: 'To,\n**{buyer_name}**\nMobile: {phone}\n\nDear Sir / Madam,\n\nWe are pleased to allot you unit **{unit}** ({config}, {area} sq ft) in our project **{project}**, {project_location}, booked on {booked_on}, for a total agreement value of **{agreement_value}** (Rupees {agreement_value_words} only), under the **{plan}** payment plan.\n\nYou have paid **{received}** till date. The balance is payable as per the payment schedule shared with you. Government charges (stamp duty, registration, GST as applicable) are payable separately as per the cost sheet.\n\nThis allotment is subject to timely payment of the instalments and the terms of the agreement for sale. We thank you for choosing {company}.' },
  possession: { title: 'POSSESSION LETTER', body: 'To,\n**{buyer_name}**\nUnit {unit}, {project}\n\nDear Sir / Madam,\n\nWe are happy to inform you that unit **{unit}** ({config}, {area} sq ft) in **{project}** is ready, and we hereby hand over its **peaceful possession** to you on **{possession_date}**.\n\nYou have inspected the unit and found the construction, fittings and finishes as per the agreement. The keys of the unit are handed over to you today.\n\nFrom the date of possession, the maintenance charges, property tax, electricity and water bills of the unit will be borne by you. Please follow the rules of the society for any changes inside the unit.\n\nWe congratulate you on your new home and thank you for your trust in {company}.', footer: 'I have received the possession and keys of the above unit in good condition.' },
  noc: { title: 'NO OBJECTION CERTIFICATE', body: 'To whomsoever it may concern,\n\nThis is to certify that unit **{unit}** in our project **{project}** (RERA {rera}) has been allotted to **{buyer_name}** for an agreement value of **{agreement_value}**, of which **{received}** has been received till date.\n\nWe have **no objection** to the allottee availing a home loan from **{loan_bank}** against the said unit, and the bank\'s charge on the unit will be noted in our records. Disbursements may be made directly to our project account.\n\nThis certificate is issued on the request of the allottee.' },
  demand: { title: 'DEMAND LETTER', body: 'To,\n**{buyer_name}**\nUnit {unit}, {project}\n\nDear Sir / Madam,\n\nAs per the payment schedule of your unit, the following amount is now due. Kindly pay **{due_total}** (Rupees {due_total_words} only) at the earliest.\n\n{due_table}\n\nPlease ignore this letter if the payment has already been made. Delay may attract interest as per the agreement.', show_schedule: true },
  receipt: { title: 'PAYMENT RECEIPT', body: 'Received with thanks from **{buyer_name}** (mobile {phone}) a sum of **{receipt_amount}** (Rupees {receipt_amount_words} only) by **{receipt_mode}** (ref. {receipt_ref}) on {receipt_date} towards unit **{unit}** in our project **{project}**.\n\nAgreement value: {agreement_value} · Received till date: {received} · Balance: {balance}\n\nThis receipt is valid subject to realisation of the cheque / transfer.', footer: 'Customer signature' },
  welcome: { title: 'WELCOME LETTER', body: 'Dear **{buyer_name}**,\n\nWelcome to the {company} family! Thank you for booking unit **{unit}** in **{project}** on {booked_on}.\n\nYour relationship manager is {sales_person}. For any help, please call us or use the customer app.\n\nWe look forward to handing over your new home.' },
  cancellation: { title: 'CANCELLATION LETTER', body: 'To,\n**{buyer_name}**\n\nDear Sir / Madam,\n\nAs per your request / the terms of the agreement, the booking of unit **{unit}** in **{project}** dated {booked_on} stands **cancelled**.\n\nThe refundable amount, after deductions as per the booking terms, will be paid to you as per company policy.' },
  custom: { title: 'LETTER', body: 'To,\n**{buyer_name}**\nUnit {unit}, {project}\n\nDear Sir / Madam,\n\n…' },
};

@Controller()
export class LetterTemplatesController {
  constructor(private db: Db, private audit: Audit) {}
  @Perm('crm.bookings', 'crm.receipts', 'crm.inventory', 'settings.manage') @Get('letter-templates') async list() {
    return { templates: await this.db.q(`SELECT t.*, p.name project FROM letter_templates t LEFT JOIN projects p ON p.id=t.project_id WHERE t.is_active ORDER BY t.kind, t.project_id NULLS FIRST, t.title`), defaults: DEFAULTS, placeholders: PLACEHOLDERS, kinds: KINDS };
  }
  /** The format to print for a booking: the project's own, else the company one, else the built-in text. */
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.own') @Get('letter-templates/for') async pick(@Query('kind') kind: string, @Query('project_id') pid: string, @Query('id') tid?: string) {
    if (!(KINDS as readonly string[]).includes(kind)) throw new BadRequestException('Unknown letter');
    if (tid) { const t = await this.db.one('SELECT * FROM letter_templates WHERE id=$1 AND is_active', [idParam(tid)]); if (t) return t; }
    const t = await this.db.one('SELECT * FROM letter_templates WHERE is_active AND kind=$1 AND (project_id=$2 OR project_id IS NULL) ORDER BY project_id NULLS LAST, id LIMIT 1', [kind, pid ? idParam(pid) : 0]);
    return t ?? { id: null, kind, project_id: null, builtin: true, show_schedule: false, show_cost_sheet: false, ...DEFAULTS[kind] };
  }
  @Perm('settings.manage', 'crm.inventory.manage') @Post('letter-templates') async create(@Body() b: any, @User() u: AuthUser) { return this.save(null, b, u); }
  @Perm('settings.manage', 'crm.inventory.manage') @Put('letter-templates/:id') async update(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) { return this.save(idParam(id), b, u); }
  @Perm('settings.manage', 'crm.inventory.manage') @Post('letter-templates/:id/remove') async remove(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one('UPDATE letter_templates SET is_active=false WHERE id=$1 AND is_active RETURNING id, kind', [idParam(id)]); if (!r) throw new NotFoundException('Letter format not found');
    await this.audit.log(u, 'letter_template.remove', 'letter_template', r.id); return { ok: true };
  }
  private async save(id: number | null, b: any, u: AuthUser) {
    const kind = String(b?.kind ?? ''); if (!(KINDS as readonly string[]).includes(kind)) throw new BadRequestException('Choose the letter type');
    const title = String(b?.title ?? '').trim().slice(0, 100); if (!title) throw new BadRequestException('Title is required');
    const body = String(b?.body ?? '').slice(0, 12000); if (!body.trim()) throw new BadRequestException('Letter text is required');
    if (/<\s*(script|iframe|object|embed)/i.test(body + (b?.footer ?? ''))) throw new BadRequestException('Scripts are not allowed in a letter');
    const unknown = [...body.matchAll(/\{([a-z_]+)\}/g)].map(m => m[1]).filter(k => !(k in PLACEHOLDERS)); if (unknown.length) throw new BadRequestException(`Unknown placeholder {${unknown[0]}}`);
    const pid = b?.project_id ? idParam(String(b.project_id)) : null; if (pid && !await this.db.one('SELECT 1 FROM projects WHERE id=$1', [pid])) throw new NotFoundException('Project not found');
    const dup = await this.db.one('SELECT id FROM letter_templates WHERE is_active AND kind=$1 AND COALESCE(project_id,0)=$2 AND lower(title)=lower($3) AND id<>$4', [kind, pid ?? 0, title, id ?? 0]); if (dup) throw new BadRequestException('This letter format already exists – edit it instead');
    const vals = [kind, pid, title, body, b?.footer ? String(b.footer).slice(0, 500) : null, !!b?.show_schedule, !!b?.show_cost_sheet, u.userId];
    const r = id ? await this.db.one('UPDATE letter_templates SET kind=$2, project_id=$3, title=$4, body=$5, footer=$6, show_schedule=$7, show_cost_sheet=$8, updated_by=$9, updated_at=now() WHERE id=$1 AND is_active RETURNING *', [id, ...vals])
      : await this.db.one('INSERT INTO letter_templates(kind, project_id, title, body, footer, show_schedule, show_cost_sheet, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', vals);
    if (!r) throw new NotFoundException('Letter format not found');
    await this.audit.log(u, id ? 'letter_template.update' : 'letter_template.create', 'letter_template', r.id, null, { kind, project: pid }); return r;
  }
}
