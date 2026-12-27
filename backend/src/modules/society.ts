import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Put } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';

/** Formation steps of a co-operative housing society in Gujarat (Gujarat Co-operative Societies Act, 1961, e-Cooperative portal).
 *  Shown as a checklist; the owner's advocate / CA confirms the current forms and fees before filing. */
export const SOCIETY_STEPS: { key: string; label: string; help: string }[] = [
  { key: 'meeting', label: 'Promoters\' meeting', help: 'Owners meet, pass a resolution to form the society, choose the chief promoter and the proposed name.' },
  { key: 'name', label: 'Name approved', help: 'Proposed name applied for and approved by the Registrar.' },
  { key: 'bank', label: 'Bank account opened', help: 'Account in the proposed society\'s name; share money and entrance fee of every member deposited.' },
  { key: 'members', label: 'Membership forms collected', help: 'Signed application of each owner (one per family) with ID / address proof copies.' },
  { key: 'bylaws', label: 'Bye-laws adopted', help: 'Model bye-laws for a housing society adopted and signed by the promoter members.' },
  { key: 'documents', label: 'Documents ready', help: 'Title papers, NA order, approved layout / plan, BU permission, sale deeds and index copies, builder\'s consent / NOC.' },
  { key: 'apply', label: 'Applied online', help: 'Application uploaded on the e-Cooperative portal (ecooperative.gujarat.gov.in) to the District Registrar.' },
  { key: 'inspection', label: 'Registrar\'s checks answered', help: 'Questions or inspection of the Registrar\'s office answered.' },
  { key: 'certificate', label: 'Registration certificate', help: 'Certificate received; registration number and date entered above.' },
  { key: 'agm', label: 'First general meeting', help: 'Managing committee elected (chairman, secretary, treasurer); bank signatories changed.' },
  { key: 'handover', label: 'Builder handed over', help: 'Common areas, club house, maintenance corpus, accounts and project documents handed over to the society.' },
];
const STATUSES = ['planning', 'applied', 'registered', 'handed_over'];
const MEMBER_FIELDS = ['form', 'share_paid', 'deposit_paid', 'bylaws_signed', 'kyc'] as const;

@Controller()
export class SocietyController {
  constructor(private db: Db, private audit: Audit) {}

  private async project(id: number) {
    const p = await this.db.one('SELECT id, name FROM projects WHERE id=$1', [id]);
    if (!p) throw new NotFoundException('Project not found'); return p;
  }

  /** Society checklist + members (one row per booked / sold unit, with the buyer's name). */
  @Perm('crm.bookings', 'crm.inventory.manage', 'crm.possession', 'crm.receipts') @Get('projects/:id/society')
  async get(@Param('id', ParseIntPipe) id: number) {
    const p = await this.project(id);
    const s = await this.db.one(`SELECT project_id, name, reg_no, to_char(reg_date,'YYYY-MM-DD') reg_date, chief_promoter, status, steps, notes, updated_at FROM project_society WHERE project_id=$1`, [id]);
    const members = await this.db.q(`SELECT u.id unit_id, u.label unit, u.status, b.buyer_name owner,
        COALESCE(m.form,false) form, COALESCE(m.share_paid,false) share_paid, COALESCE(m.deposit_paid,false) deposit_paid,
        COALESCE(m.bylaws_signed,false) bylaws_signed, COALESCE(m.kyc,false) kyc, m.remark
      FROM crm_units u
      LEFT JOIN LATERAL (SELECT buyer_name FROM crm_bookings bb WHERE bb.unit_id=u.id AND bb.status <> 'cancelled' ORDER BY bb.id DESC LIMIT 1) b ON true
      LEFT JOIN project_society_members m ON m.project_id=u.project_id AND m.unit_id=u.id
      WHERE u.project_id=$1 AND u.status IN ('booked','sold')
      ORDER BY length(u.label), u.label`, [id]);
    const complete = members.filter((m: any) => MEMBER_FIELDS.every(f => m[f])).length;
    const steps = s?.steps ?? {};
    return { project: p, society: s ?? { project_id: id, status: 'planning', steps: {} }, steps: SOCIETY_STEPS.map(x => ({ ...x, ...(steps[x.key] ?? { done: false }) })),
      members, summary: { members: members.length, complete, steps_done: SOCIETY_STEPS.filter(x => steps[x.key]?.done).length, steps_total: SOCIETY_STEPS.length } };
  }

  /** Society details and checklist. */
  @Perm('crm.inventory.manage', 'crm.possession') @Put('projects/:id/society')
  async save(@Param('id', ParseIntPipe) id: number, @Body() b: any, @User() u: AuthUser) {
    await this.project(id);
    const before = await this.db.one(`SELECT project_id, name, reg_no, to_char(reg_date,'YYYY-MM-DD') reg_date, chief_promoter, status, steps, notes, updated_at FROM project_society WHERE project_id=$1`, [id]);
    const steps: any = { ...(before?.steps ?? {}) };
    if (b.steps !== undefined) {
      if (typeof b.steps !== 'object' || Array.isArray(b.steps)) throw new BadRequestException('steps must be an object');
      for (const [k, v] of Object.entries<any>(b.steps)) {
        if (!SOCIETY_STEPS.some(x => x.key === k)) throw new BadRequestException(`Unknown step: ${k}`);
        const date = v?.date ? String(v.date) : null; if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('Step date must be YYYY-MM-DD');
        steps[k] = { done: !!v?.done, date, note: v?.note ? String(v.note).slice(0, 500) : null, by: u.email ?? null };
      }
    }
    const status = b.status ?? before?.status ?? 'planning'; if (!STATUSES.includes(status)) throw new BadRequestException('Unknown status');
    const regDate = b.reg_date === undefined ? before?.reg_date ?? null : (b.reg_date || null);
    if (regDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(regDate))) throw new BadRequestException('Registration date must be YYYY-MM-DD');
    const txt = (k: string, max = 200) => b[k] === undefined ? before?.[k] ?? null : (String(b[k] ?? '').trim().slice(0, max) || null);
    const row = await this.db.one(`INSERT INTO project_society(project_id, name, reg_no, reg_date, chief_promoter, status, steps, notes, updated_at, updated_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9)
      ON CONFLICT (project_id) DO UPDATE SET name=$2, reg_no=$3, reg_date=$4, chief_promoter=$5, status=$6, steps=$7, notes=$8, updated_at=now(), updated_by=$9 RETURNING *`,
      [id, txt('name'), txt('reg_no', 80), regDate, txt('chief_promoter'), status, JSON.stringify(steps), txt('notes', 2000), u.userId]);
    await this.audit.log(u, 'society_update', 'project', id, before, row);
    return this.get(id);
  }

  /** One member's paperwork (a booked / sold unit of this project). */
  @Perm('crm.inventory.manage', 'crm.possession', 'crm.bookings') @Put('projects/:id/society/members/:unitId')
  async member(@Param('id', ParseIntPipe) id: number, @Param('unitId', ParseIntPipe) unitId: number, @Body() b: any, @User() u: AuthUser) {
    const unit = await this.db.one(`SELECT id FROM crm_units WHERE id=$1 AND project_id=$2 AND status IN ('booked','sold')`, [unitId, id]);
    if (!unit) throw new BadRequestException('Only booked or sold units of this project can be society members');
    const before = await this.db.one('SELECT * FROM project_society_members WHERE project_id=$1 AND unit_id=$2', [id, unitId]);
    const val = (f: string) => b[f] === undefined ? !!before?.[f] : !!b[f];
    const remark = b.remark === undefined ? before?.remark ?? null : (String(b.remark ?? '').trim().slice(0, 300) || null);
    const row = await this.db.one(`INSERT INTO project_society_members(project_id, unit_id, form, share_paid, deposit_paid, bylaws_signed, kyc, remark, updated_at, updated_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9)
      ON CONFLICT (project_id, unit_id) DO UPDATE SET form=$3, share_paid=$4, deposit_paid=$5, bylaws_signed=$6, kyc=$7, remark=$8, updated_at=now(), updated_by=$9 RETURNING *`,
      [id, unitId, val('form'), val('share_paid'), val('deposit_paid'), val('bylaws_signed'), val('kyc'), remark, u.userId]);
    await this.audit.log(u, 'society_member', 'crm_unit', unitId, before, row);
    return row;
  }
}
