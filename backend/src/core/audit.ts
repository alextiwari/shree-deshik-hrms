import { Injectable } from '@nestjs/common';
import { Db, Q } from './db';
import { AuthUser } from './auth';
const REDACT = ['password_hash', 'bank_account_enc', 'pan_enc', 'aadhaar_enc'];
function clean(o: any) { if (!o) return null; const c = { ...o }; for (const k of REDACT) if (k in c) c[k] = '[redacted]'; return c; }
@Injectable()
export class Audit {
  constructor(private db: Db) {}
  async log(user: AuthUser | null, action: string, entity: string, entityId: any, before?: any, after?: any, client?: Q) {
    await (client ?? this.db.pool).query('INSERT INTO audit_logs(user_id, action, entity, entity_id, before, after) VALUES ($1,$2,$3,$4,$5,$6)',
      [user?.userId ?? null, action, entity, entityId == null ? null : String(entityId), before ? JSON.stringify(clean(before)) : null, after ? JSON.stringify(clean(after)) : null]);
  }
}
