import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, types } from 'pg';
import { config } from './config';
// Return NUMERIC as JS number (values are within safe range for INR amounts with 2 decimals) and DATE as 'YYYY-MM-DD'
types.setTypeParser(1700, v => (v === null ? null : Number(v)));
types.setTypeParser(1082, v => v);
types.setTypeParser(20, v => Number(v));

export type Q = { query: (sql: string, params?: any[]) => Promise<{ rows: any[]; rowCount: number | null }> };

@Injectable()
export class Db implements OnModuleDestroy {
  pool = new Pool({ connectionString: config.databaseUrl, max: 20 });
  async q<T = any>(sql: string, params: any[] = []): Promise<T[]> { return (await this.pool.query(sql, params)).rows; }
  async one<T = any>(sql: string, params: any[] = []): Promise<T | null> { return (await this.pool.query(sql, params)).rows[0] ?? null; }
  async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
    catch (e) { await c.query('ROLLBACK'); throw e; }
    finally { c.release(); }
  }
  async onModuleDestroy() { await this.pool.end(); }
}
