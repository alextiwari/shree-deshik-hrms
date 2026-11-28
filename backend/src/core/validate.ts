import { BadRequestException } from '@nestjs/common';
export type FieldType = 'string' | 'text' | 'int' | 'number' | 'money' | 'bool' | 'date' | 'time' | 'json' | 'int[]' | 'string[]' | 'uuid' | 'email';
export interface FieldSpec { type: FieldType; required?: boolean; enum?: readonly string[]; min?: number; max?: number; maxLen?: number }
export type Schema = Record<string, FieldType | FieldSpec>;

const DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, UUID = /^[0-9a-f-]{36}$/i, EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validates & picks only declared fields. partial=true for PATCH. Unknown fields are ignored (mass-assignment safe). */
export function pick(body: any, schema: Schema, partial = false): Record<string, any> {
  if (body == null || typeof body !== 'object') throw new BadRequestException('Request body must be a JSON object');
  const out: Record<string, any> = {}; const errs: string[] = [];
  for (const [k, s] of Object.entries(schema)) {
    const spec: FieldSpec = typeof s === 'string' ? { type: s } : s;
    let v = body[k];
    if (v === undefined || v === '' ) { if (spec.required && !partial) errs.push(`${k} is required`); if (v === '' && !spec.required) out[k] = null; continue; }
    if (v === null) { if (spec.required) errs.push(`${k} cannot be null`); else out[k] = null; continue; }
    switch (spec.type) {
      case 'string': case 'text': case 'email':
        if (typeof v !== 'string') { errs.push(`${k} must be text`); continue; }
        v = v.trim(); if (spec.maxLen && v.length > spec.maxLen) errs.push(`${k} too long`);
        if (spec.type === 'string' && v.length > 500) errs.push(`${k} too long`);
        if (spec.type === 'email' && !EMAIL.test(v)) errs.push(`${k} must be an email`);
        if (spec.type === 'email') v = v.toLowerCase();
        break;
      case 'int': v = Number(v); if (!Number.isInteger(v)) errs.push(`${k} must be an integer`); break;
      case 'number': case 'money': v = Number(v); if (!Number.isFinite(v)) errs.push(`${k} must be a number`); else if (spec.type === 'money') v = Math.round(v * 100) / 100; break;
      case 'bool': if (typeof v !== 'boolean') { if (v === 'true' || v === 'false') v = v === 'true'; else errs.push(`${k} must be true/false`); } break;
      case 'date': if (typeof v !== 'string' || !DATE.test(v) || isNaN(Date.parse(v))) errs.push(`${k} must be YYYY-MM-DD`); break;
      case 'time': if (typeof v !== 'string' || !TIME.test(v)) errs.push(`${k} must be HH:MM`); break;
      case 'uuid': if (typeof v !== 'string' || !UUID.test(v)) errs.push(`${k} must be a file id`); break;
      case 'json': if (typeof v !== 'object') errs.push(`${k} must be an object`); else v = JSON.stringify(v); break;
      case 'int[]': if (!Array.isArray(v) || !v.every((x: any) => Number.isInteger(Number(x)))) errs.push(`${k} must be a list of integers`); else v = v.map(Number); break;
      case 'string[]': if (!Array.isArray(v) || !v.every((x: any) => typeof x === 'string')) errs.push(`${k} must be a list of text`); break;
    }
    if (spec.enum && !spec.enum.includes(v)) errs.push(`${k} must be one of: ${spec.enum.join(', ')}`);
    if (spec.min != null && typeof v === 'number' && v < spec.min) errs.push(`${k} must be ≥ ${spec.min}`);
    if (spec.max != null && typeof v === 'number' && v > spec.max) errs.push(`${k} must be ≤ ${spec.max}`);
    out[k] = v;
  }
  if (errs.length) throw new BadRequestException({ message: 'Validation failed', errors: errs });
  return out;
}

export function idParam(v: any): number { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new BadRequestException('Invalid id'); return n; }
export function periodParam(v: any): string { if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new BadRequestException('period must be YYYY-MM'); return v; }

export function insertSql(table: string, data: Record<string, any>) {
  const keys = Object.keys(data);
  return { sql: `INSERT INTO ${table} (${keys.map(k => `"${k}"`).join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`, params: keys.map(k => data[k]) };
}
export function updateSql(table: string, id: number, data: Record<string, any>, extraSet = '') {
  const keys = Object.keys(data);
  if (!keys.length && !extraSet) throw new BadRequestException('Nothing to update');
  const sets = keys.map((k, i) => `"${k}"=$${i + 1}`); if (extraSet) sets.push(extraSet);
  return { sql: `UPDATE ${table} SET ${sets.join(',')} WHERE id=$${keys.length + 1} RETURNING *`, params: [...keys.map(k => data[k]), id] };
}
