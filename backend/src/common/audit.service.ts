import { Injectable } from '@nestjs/common';
import { Db, DbService } from './db.service';
import { AuthUser } from './auth';

@Injectable()
export class AuditService {
  constructor(private db: DbService) {}
  async log(c: Db | null, user: AuthUser | null, action: string, entity: string, entityId: string | number | null, before?: unknown, after?: unknown, ip?: string) {
    await (c || this.db.pool).query(
      `INSERT INTO audit_logs (user_id, role, action, entity, entity_id, before_data, after_data, ip_address) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [user?.id ?? null, user?.role ?? null, action, entity, entityId == null ? null : String(entityId),
        before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), ip ?? null],
    );
  }
}
