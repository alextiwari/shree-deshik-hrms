import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Db, Q } from './db';
import { config } from './config';
import { AuthUser, can } from './auth';
import { sniffAudio } from '@sdi/audio-studio';

export type Purpose = 'receipt' | 'selfie' | 'audio' | 'logo' | 'favicon' | 'document' | 'payslip' | 'task' | 'asset_invoice' | 'resume' | 'photo' | 'material' | 'crm' | 'project' | 'loan' | 'construction' | 'accounts' | 'marketing' | 'model3d' | 'petty';
const IMG = ['image/jpeg', 'image/png', 'image/webp'];
const ALLOWED: Record<Purpose, string[]> = {
  marketing: [...IMG, 'application/pdf'],
  petty: [...IMG, 'application/pdf'], receipt: [...IMG, 'application/pdf'], selfie: IMG, photo: IMG, audio: ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/webm'],
  logo: IMG, favicon: ['image/png', 'image/x-icon'], document: [...IMG, 'application/pdf'], payslip: ['application/pdf'],
  task: [...IMG, 'application/pdf'], asset_invoice: [...IMG, 'application/pdf'], resume: ['application/pdf'], material: [...IMG, 'application/pdf'], crm: [...IMG, 'application/pdf'], project: [...IMG, 'application/pdf', 'video/mp4'], model3d: ['model/gltf-binary', 'model/gltf+json'], loan: [...IMG, 'application/pdf'], construction: [...IMG, 'application/pdf'], accounts: [...IMG, 'application/pdf'],
};
const MAX: Partial<Record<Purpose, number>> = { construction: 15 << 20, accounts: 15 << 20, project: 40 << 20, model3d: 100 << 20, loan: 15 << 20, audio: 5 << 20, logo: 2 << 20, favicon: 512 << 10, selfie: 3 << 20 };

export function sniff(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  // 3D models: binary glTF (GLB) starts with "glTF" + version 2; a .gltf is JSON with an "asset" block
  if (buf.subarray(0, 4).toString() === 'glTF' && buf.readUInt32LE(4) === 2) return 'model/gltf-binary';
  if (buf[0] === 0x7b && /"asset"\s*:/.test(buf.subarray(0, 4096).toString('utf8'))) return 'model/gltf+json';
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon';
  if (buf.subarray(4, 8).toString() === 'ftyp' && /^(isom|iso2|mp41|mp42|avc1|M4V |dash)/.test(buf.subarray(8, 12).toString())) return 'video/mp4';
  return sniffAudio(new Uint8Array(buf));
}

@Injectable()
export class Files {
  constructor(private db: Db) {}
  async save(file: { buffer: Buffer; originalname: string } | undefined, purpose: Purpose, ownerEmployeeId: number | null, user: AuthUser | null, client?: Q) {
    if (!file?.buffer?.length) throw new BadRequestException('File is required');
    const mime = sniff(file.buffer);
    if (!mime || !ALLOWED[purpose].includes(mime)) throw new BadRequestException(`File type not allowed for ${purpose}. Allowed: ${ALLOWED[purpose].join(', ')}`);
    const max = MAX[purpose] ?? (10 << 20);
    if (file.buffer.length > max) throw new BadRequestException(`File too large (max ${Math.round(max / 1048576 * 10) / 10} MB)`);
    const now = new Date(); const rel = path.join(String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'));
    const stored = `${crypto.randomUUID()}${{ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf', 'image/x-icon': '.ico', 'model/gltf-binary': '.glb', 'model/gltf+json': '.gltf', 'video/mp4': '.mp4' }[mime] ?? '.bin'}`;
    fs.mkdirSync(path.join(config.storageDir, rel), { recursive: true });
    fs.writeFileSync(path.join(config.storageDir, rel, stored), file.buffer, { flag: 'wx' });
    const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const name = path.basename(file.originalname || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 120);
    const r = await (client ?? this.db.pool).query(`INSERT INTO files(original_name, stored_name, mime_type, size_bytes, sha256, purpose, owner_employee_id, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, original_name, mime_type, size_bytes, sha256, purpose, created_at`,
      [name, path.join(rel, stored), mime, file.buffer.length, sha, purpose, ownerEmployeeId, user?.userId ?? null]);
    return r.rows[0];
  }
  async saveBuffer(buffer: Buffer, name: string, mime: string, purpose: Purpose, ownerEmployeeId: number | null, client?: Q) {
    const rel = 'generated'; fs.mkdirSync(path.join(config.storageDir, rel), { recursive: true });
    const stored = path.join(rel, `${crypto.randomUUID()}${path.extname(name)}`);
    fs.writeFileSync(path.join(config.storageDir, stored), buffer);
    const r = await (client ?? this.db.pool).query(`INSERT INTO files(original_name, stored_name, mime_type, size_bytes, sha256, purpose, owner_employee_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [name, stored, mime, buffer.length, crypto.createHash('sha256').update(buffer).digest('hex'), purpose, ownerEmployeeId]);
    return r.rows[0].id as string;
  }
  /** Authorization for downloads. */
  async open(id: string, user: AuthUser | null) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    const f = await this.db.one('SELECT * FROM files WHERE id=$1', [id]);
    if (!f) throw new NotFoundException('File not found');
    const isPublic = ['logo', 'favicon'].includes(f.purpose);
    if (!isPublic) {
      if (!user) throw new ForbiddenException();
      const own = f.owner_employee_id != null && f.owner_employee_id === user.employeeId;
      const permByPurpose: Record<string, string[]> = {
        receipt: ['expenses.read_all'], selfie: ['attendance.manage', 'attendance.read'], audio: ['audio.manage'], document: ['hr.lifecycle', 'employees.write'],
        payslip: ['payroll.run', 'payroll.lock'], task: ['tasks.manage'], asset_invoice: ['assets.manage'], resume: ['hr.lifecycle'], photo: ['employees.read'], material: ['materials.read'], crm: ['crm.bookings', 'crm.receipts', 'crm.inventory.manage', 'crm.leads.all'],
        // project logo, cover photo, layout plan and brochure: marketing material for everyone who sells or buys
        project: ['crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all', 'partner.portal', 'customer.portal'],
        model3d: ['crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all', 'partner.portal', 'customer.portal'],
        // home-loan documents (Aadhaar, PAN, salary slips …): only the loan team – an agent only for files assigned to him (below)
        loan: ['loan.manage', 'loan.work', 'loan.view'],
        construction: ['construction.view', 'construction.manage', 'purchase.manage', 'accounts.read'], accounts: ['accounts.read'],
        // campaign photos (hoardings), field-check photos and marketing bills
        marketing: ['crm.campaigns', 'crm.leads.all', 'payments.record', 'accounts.manage'],
      };
      let ok = own || (permByPurpose[f.purpose] ?? []).some(p => can(user, p)) || (f.uploaded_by != null && f.uploaded_by === user.userId && ['construction', 'accounts'].includes(f.purpose));
      // checklist photo: the employee's reporting manager / department head may see it
      if (!ok && f.purpose === 'task' && user.employeeId) ok = !!(await this.db.one(`SELECT 1 FROM checklist_run_items i JOIN checklist_runs r ON r.id=i.run_id JOIN employees e ON e.id=r.employee_id
          WHERE i.file_id=$1 AND (e.reporting_manager_id=$2 OR EXISTS (SELECT 1 FROM departments d WHERE d.id=e.department_id AND d.head_employee_id=$2))`, [id, user.employeeId]));
      // a site photo shared with buyers as a construction update
      if (!ok && f.purpose === 'construction' && (can(user, 'customer.portal') || can(user, 'partner.portal'))) ok = !!(await this.db.one('SELECT 1 FROM crm_project_updates WHERE photo_file_id=$1', [id]));
      if (!ok && f.purpose === 'audio') ok = !!(await this.db.one(`SELECT 1 FROM audio_clips WHERE file_id=$1 AND status='active' AND (owner_employee_id IS NULL OR owner_employee_id=$2)`, [id, user.employeeId]));
      if (!ok && f.purpose === 'loan' && can(user, 'loan.agent')) ok = !!(await this.db.one(`SELECT 1 FROM loan_agents a JOIN loan_files lf ON lf.agent_id=a.id AND lf.closed_at IS NULL WHERE a.user_id=$2 AND a.is_active AND (
          EXISTS (SELECT 1 FROM loan_docs d WHERE d.file_id=lf.id AND (d.current_file=$1 OR EXISTS (SELECT 1 FROM loan_doc_versions v WHERE v.doc_id=d.id AND v.file=$1)))
          OR EXISTS (SELECT 1 FROM loan_reports r WHERE r.file_id=lf.id AND $1 = ANY(r.evidence)) OR EXISTS (SELECT 1 FROM loan_stage_log g WHERE g.file_id=lf.id AND g.evidence_file_id=$1)
          OR EXISTS (SELECT 1 FROM files x WHERE x.id=$1 AND x.uploaded_by=$2 AND x.purpose='loan'))`, [id, user.userId]));
      // buyers open their own booking documents and the construction photos of their project
      if (!ok && f.purpose === 'crm') ok = !!(await this.db.one(`SELECT 1 FROM users u WHERE u.id=$2 AND u.login_phone IS NOT NULL AND (
          EXISTS (SELECT 1 FROM crm_documents d JOIN crm_bookings b ON b.id=d.booking_id WHERE d.file_id=$1 AND d.visible_to_buyer AND b.phone=u.login_phone AND b.status='active')
          OR EXISTS (SELECT 1 FROM crm_project_updates pu JOIN crm_units x ON x.project_id=pu.project_id JOIN crm_bookings b ON b.unit_id=x.id WHERE pu.photo_file_id=$1 AND b.phone=u.login_phone AND b.status='active'))`, [id, user.userId]));
      // a buyer opens a loan document he uploaded himself (#42)
      if (!ok && f.purpose === 'loan' && f.uploaded_by === user.userId && can(user, 'customer.portal')) ok = true;
      // the PDF of an active company policy: everyone it is shown to may open it
      if (!ok && f.purpose === 'document') ok = !!(await this.db.one('SELECT 1 FROM company_policies WHERE file_id=$1 AND is_active', [id]));
      // profile photo on that person's birthday: shown on everyone's birthday card when announcements are on
      if (!ok && f.purpose === 'photo') ok = !!(await this.db.one(`SELECT 1 FROM employees e WHERE e.photo_file_id=$1 AND e.status <> 'exited'
          AND to_char(e.date_of_birth,'MM-DD') = to_char((now() AT TIME ZONE 'Asia/Kolkata')::date,'MM-DD')
          AND COALESCE((SELECT (value->>'announce')::boolean FROM system_settings WHERE key='birthdays'), true)`, [id]));
      // PTKS petty cash bills: like the book itself, only Admin and Super Admin
      if (f.purpose === 'petty') ok = [user.role, ...(user.extraRoles ?? [])].some(r => r === 'admin' || r === 'super_admin');
      if (!ok) throw new ForbiddenException('You are not allowed to open this file');
    }
    const full = path.join(config.storageDir, f.stored_name);
    if (!full.startsWith(path.resolve(config.storageDir)) || !fs.existsSync(full)) throw new NotFoundException('File missing from storage');
    // view / download history of buyer documents (#41)
    if (f.purpose === 'crm' && user) await this.db.q(`INSERT INTO crm_doc_views(document_id, file_id, user_id) SELECT d.id, d.file_id, $2 FROM crm_documents d WHERE d.file_id=$1`, [id, user.userId]).catch(() => undefined);
    return { meta: f, path: full };
  }
}
