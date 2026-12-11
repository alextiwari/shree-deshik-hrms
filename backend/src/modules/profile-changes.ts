import { BadRequestException, Body, Controller, Get, OnModuleInit, Post } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { Approvals } from '../core/approvals';
import { Audit } from '../core/audit';
import { AuthUser, User, requireEmployee } from '../core/auth';
import { encrypt, decrypt, mask } from '../core/crypto';
import { pick } from '../core/validate';

const CHANGE_SCHEMA: any = {
  bank_name: 'string', ifsc: 'string', bank_account: 'string', pan: 'string',
  aadhaar: 'string', date_of_birth: 'date', address: 'text',
};
const SECRET = ['bank_account','pan','aadhaar'];

@Controller()
export class ProfileChangesController implements OnModuleInit {
  constructor(private db: Db, private approvals: Approvals, private audit: Audit) {}
  onModuleInit() {
    this.approvals.register('profile_change', {
      title: async (id: number, c: Q) => {
        const r = (await c.query(`SELECT r.id,r.employee_id,r.changed_fields,r.reason,r.status,
          e.first_name,e.last_name,e.employee_code FROM employee_profile_change_requests r
          JOIN employees e ON e.id=r.employee_id WHERE r.id=$1`, [id])).rows[0];
        if (!r) throw new BadRequestException('Profile change request not found');
        const values = JSON.parse(decrypt((await c.query('SELECT changes_enc FROM employee_profile_change_requests WHERE id=$1',[id])).rows[0]?.changes_enc || '{}') || '{}');
        const detail = Object.entries(values).map(([k,v]) => {
          const label = k.replace(/_/g,' ');
          const shown = SECRET.includes(k) ? mask(String(v)) : String(v ?? '—').slice(0,180);
          return `${label}: ${shown}`;
        }).join(' · ');
        return { title: `Profile update · ${r.first_name} ${r.last_name ?? ''} (${r.employee_code})`,
          employee_id: r.employee_id, summary: { fields: r.changed_fields.join(', '), requested_changes: detail, reason: r.reason, request_id: r.id } };
      },
      onApproved: async (id: number, c: Q, by: AuthUser) => {
        const r = (await c.query('SELECT * FROM employee_profile_change_requests WHERE id=$1 FOR UPDATE',[id])).rows[0];
        if (!r || r.status !== 'pending') throw new BadRequestException('Request is no longer pending');
        const values = JSON.parse(decrypt(r.changes_enc) || '{}');
        const set: string[] = []; const params: any[] = [];
        for (const [key,value] of Object.entries(values)) {
          if (!Object.prototype.hasOwnProperty.call(CHANGE_SCHEMA,key)) throw new BadRequestException('Invalid stored profile field');
          const col = SECRET.includes(key) ? key + '_enc' : key;
          params.push(SECRET.includes(key) ? encrypt(String(value)) : value);
          set.push(`"${col}"=$${params.length}`);
        }
        if (set.length) await c.query(`UPDATE employees SET ${set.join(',')},updated_at=now() WHERE id=$${params.length+1}`, [...params,r.employee_id]);
        await c.query(`UPDATE employee_profile_change_requests SET status='approved',decided_at=now(),decided_by=$2 WHERE id=$1 AND status='pending'`,[id,by.userId]);
        await this.audit.log(by,'profile_change.approved','employee_profile_change_requests',id,null,{employee_id:r.employee_id,fields:r.changed_fields},c);
      },
      onRejected: async (id: number,c: Q,by: AuthUser,comment: string|null) => {
        await c.query(`UPDATE employee_profile_change_requests SET status='rejected',decided_at=now(),decided_by=$2,decision_comment=$3 WHERE id=$1 AND status='pending'`,[id,by.userId,comment]);
        await this.audit.log(by,'profile_change.rejected','employee_profile_change_requests',id,null,{comment},c);
      },
    });
  }
  @Post('me/profile-change-requests') async submit(@Body() b:any,@User() u:AuthUser) {
    const eid=requireEmployee(u);
    const changes=pick(b,CHANGE_SCHEMA,true);
    if (!Object.keys(changes).length) throw new BadRequestException('Select at least one profile field to change');
    if (!String(b.reason ?? '').trim()) throw new BadRequestException('Please enter a reason for this change');
    if (changes.ifsc && !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(changes.ifsc)) throw new BadRequestException('IFSC format is invalid');
    if (changes.pan && !/^[A-Za-z]{5}\\d{4}[A-Za-z]$/.test(changes.pan)) throw new BadRequestException('PAN format is invalid');
    if (changes.aadhaar && !/^\\d{12}$/.test(String(changes.aadhaar).replace(/\\s/g,''))) throw new BadRequestException('Aadhaar must be 12 digits');
    if (changes.ifsc) changes.ifsc=changes.ifsc.toUpperCase();
    if (changes.pan) changes.pan=changes.pan.toUpperCase();
    if (changes.aadhaar) changes.aadhaar=String(changes.aadhaar).replace(/\\s/g,'');
    const result=await this.db.tx(async c=>{
      const r=(await c.query(`INSERT INTO employee_profile_change_requests(employee_id,changes_enc,changed_fields,reason)
        VALUES($1,$2,$3,$4) RETURNING id,status,submitted_at`,[eid,encrypt(JSON.stringify(changes)),Object.keys(changes),String(b.reason).trim().slice(0,1000)])).rows[0];
      const workflow=await this.approvals.start('profile_change',r.id,eid,c);
      await this.audit.log(u,'profile_change.submitted','employee_profile_change_requests',r.id,null,{fields:Object.keys(changes)},c);
      return {...r,workflow};
    });
    return result;
  }
  @Get('me/profile-change-requests') async mine(@User() u:AuthUser) {
    const eid=requireEmployee(u);
    return this.db.q(`SELECT id,changed_fields,reason,status,submitted_at,decided_at,decision_comment
      FROM employee_profile_change_requests WHERE employee_id=$1 ORDER BY submitted_at DESC LIMIT 100`,[eid]);
  }
}
