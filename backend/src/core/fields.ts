import { AuthUser, can } from './auth';

/**
 * Field-level rights for Sales CRM (they are ordinary permissions: crm.field.*). The server removes or masks what a person
 * may not see, so hiding it in the screen is not the only protection.
 */
export const maskPhone = (s: any) => { const t = String(s ?? ''); return t.length < 6 ? (t ? '••••' : t) : `${t.slice(0, 2)}••••••${t.slice(-2)}`; };
export const maskEmail = (s: any) => { const t = String(s ?? ''); const at = t.indexOf('@'); return at < 1 ? (t ? '••••' : t) : `${t[0]}•••${t.slice(at)}`; };
const PHONE = ['phone', 'alt_phone', 'buyer_phone', 'login_phone'], EMAIL = ['email', 'buyer_email'];
const MONEY = ['received', 'outstanding', 'due_now', 'overdue', 'due_30', 'later', 'next_amount', 'receipts', 'balance', 'collected', 'cost_sheet'];
const LOAN = ['loan_bank', 'loan_amount', 'loan_status'], COMMISSION = ['commission', 'commission_pct'];
export const fieldRights = (u: AuthUser) => ({ contact: can(u, 'crm.field.contact'), payments: can(u, 'crm.field.payments'), loan: can(u, 'crm.field.loan'), commission: can(u, 'crm.field.commission'), price: can(u, 'crm.field.price') });
export function guardRow<T extends Record<string, any>>(u: AuthUser, row: T, opts: { money?: boolean } = {}): T {
  if (!row) return row; const f = fieldRights(u); const out: any = { ...row };
  if (!f.contact) { for (const k of PHONE) if (out[k]) out[k] = maskPhone(out[k]); for (const k of EMAIL) if (out[k]) out[k] = maskEmail(out[k]); out.contact_hidden = true; }
  if (!f.payments && opts.money !== false) { for (const k of MONEY) if (k in out) out[k] = null; out.payments_hidden = true; }
  if (!f.loan) for (const k of LOAN) if (k in out) out[k] = null;
  if (!f.commission) for (const k of COMMISSION) if (k in out) out[k] = null;
  return out;
}
export const guardRows = <T extends Record<string, any>>(u: AuthUser, rows: T[], opts?: { money?: boolean }) => rows.map(r => guardRow(u, r, opts));
/** Drop contact fields from an edit when the person cannot see them (the screen only had the masked value). */
export function dropHidden(u: AuthUser, d: Record<string, any>) { const f = fieldRights(u); if (!f.contact) for (const k of [...PHONE, ...EMAIL]) delete d[k]; if (!f.loan) for (const k of LOAN) delete d[k]; return d; }
