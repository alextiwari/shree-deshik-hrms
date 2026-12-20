/**
 * Field builder rules: which fields a unit has (template fields + project changes + project-only fields),
 * show-if conditions and checking the values a person typed. Nothing here is per category in code –
 * everything comes from category_fields rows the Super Admin makes.
 */
export const FIELD_TYPES = ['text', 'textarea', 'number', 'decimal', 'currency', 'percentage', 'area', 'dropdown', 'multiselect', 'radio', 'checkbox', 'boolean', 'date', 'file', 'image', 'formula', 'address', 'table'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export type FieldDef = { id?: number; key: string; label: string; type: FieldType; unit?: string | null; options?: string[]; placeholder?: string | null; default_value?: string | null;
  required?: boolean; read_only?: boolean; hidden?: boolean; min_value?: number | null; max_value?: number | null; formula?: string | null; show_if?: ShowIf | null; grp?: string | null; sort?: number; project_only?: boolean };
export type ShowIf = { field: string; op: 'eq' | 'neq' | 'in' | 'not_in' | 'filled' | 'empty' | 'gt' | 'lt'; value?: any };
const SHOW_OPS = ['eq', 'neq', 'in', 'not_in', 'filled', 'empty', 'gt', 'lt'];
/** Keys a field may not use (they are the unit's own columns, set elsewhere). */
const RESERVED = ['label', 'status', 'rate', 'block', 'floor', 'facing', 'note', 'category', 'id', 'project_id', 'price', 'area', 'inv_code'];

export function cleanField(x: any, i: number): FieldDef {
  const key = String(x?.key ?? '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(key)) throw new Error(`Field ${i + 1}: key must start with a letter and use only a-z, 0-9, _ (e.g. land_area)`);
  if (RESERVED.includes(key)) throw new Error(`Field ${i + 1}: “${key}” is already a standard unit column – choose another key`);
  const label = String(x?.label ?? '').trim().slice(0, 80); if (!label) throw new Error(`Field “${key}”: enter a name`);
  const type = String(x?.type ?? 'text') as FieldType; if (!FIELD_TYPES.includes(type)) throw new Error(`Field “${label}”: type “${type}” is not known`);
  const options = Array.isArray(x?.options) ? x.options.map((o: any) => String(o).trim().slice(0, 60)).filter(Boolean).slice(0, 60) : [];
  if (['dropdown', 'multiselect', 'radio'].includes(type) && !options.length) throw new Error(`Field “${label}”: add at least one option`);
  const nmin = x?.min_value === '' || x?.min_value == null ? null : Number(x.min_value), nmax = x?.max_value === '' || x?.max_value == null ? null : Number(x.max_value);
  if ((nmin != null && !Number.isFinite(nmin)) || (nmax != null && !Number.isFinite(nmax))) throw new Error(`Field “${label}”: min / max must be numbers`);
  if (nmin != null && nmax != null && nmin > nmax) throw new Error(`Field “${label}”: minimum is more than maximum`);
  let show_if: ShowIf | null = null;
  if (x?.show_if && x.show_if.field) {
    const op = String(x.show_if.op ?? 'eq'); if (!SHOW_OPS.includes(op)) throw new Error(`Field “${label}”: show-if rule is not valid`);
    show_if = { field: String(x.show_if.field).toLowerCase().slice(0, 40), op: op as ShowIf['op'], value: x.show_if.value ?? null };
    if (show_if.field === key) throw new Error(`Field “${label}”: it cannot depend on itself`);
  }
  if (type === 'formula' && !String(x?.formula ?? '').trim()) throw new Error(`Field “${label}”: enter the formula`);
  return { key, label, type, unit: x?.unit ? String(x.unit).slice(0, 20) : null, options, placeholder: x?.placeholder ? String(x.placeholder).slice(0, 120) : null,
    default_value: x?.default_value != null && x.default_value !== '' ? String(x.default_value).slice(0, 200) : null, required: !!x?.required, read_only: !!x?.read_only || type === 'formula',
    hidden: !!x?.hidden, min_value: nmin, max_value: nmax, formula: type === 'formula' ? String(x.formula).slice(0, 300) : null, show_if, grp: x?.grp ? String(x.grp).slice(0, 40) : null, sort: i + 1 };
}
/** Checks a whole list: unique keys, show-if points to a field that exists. */
export function cleanFields(list: any[]): FieldDef[] {
  if (!Array.isArray(list)) throw new Error('Fields must be a list'); if (list.length > 80) throw new Error('At most 80 fields in one category');
  const out = list.map(cleanField); const keys = new Set<string>();
  for (const f of out) { if (keys.has(f.key)) throw new Error(`Two fields use the key “${f.key}”`); keys.add(f.key); }
  for (const f of out) if (f.show_if && !keys.has(f.show_if.field) && !['config', 'category', 'floor', 'block', 'facing'].includes(f.show_if.field)) throw new Error(`“${f.label}”: show-if uses “${f.show_if.field}”, which is not a field`);
  return out;
}

const empty = (v: any) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
export function visible(f: FieldDef, values: Record<string, any>): boolean {
  if (f.hidden) return false; const c = f.show_if; if (!c) return true;
  const v = values[c.field]; const list = Array.isArray(c.value) ? c.value.map(String) : [String(c.value ?? '')];
  switch (c.op) {
    case 'eq': return String(v ?? '') === String(c.value ?? ''); case 'neq': return String(v ?? '') !== String(c.value ?? '');
    case 'in': return list.includes(String(v ?? '')); case 'not_in': return !list.includes(String(v ?? ''));
    case 'filled': return !empty(v); case 'empty': return empty(v);
    case 'gt': return Number(v) > Number(c.value); case 'lt': return Number(v) < Number(c.value);
  }
  return true;
}

/** Checks values against the fields. Returns cleaned values (hidden fields dropped) or throws with every problem listed. */
/** `untouched`: keys not typed in this save – an old value outside today's options is kept as it is (old data never blocks a save). */
export function checkValues(fields: FieldDef[], values: Record<string, any>, ctx: Record<string, any> = {}, untouched: Set<string> = new Set(), onlyRequire?: Set<string>): Record<string, any> {
  const all = { ...ctx, ...values }; const out: Record<string, any> = {}; const errs: string[] = [];
  for (const f of fields) {
    if (f.type === 'formula') continue;
    if (!visible(f, all)) continue;
    let v = values[f.key];
    if (empty(v)) { if (f.required && (!onlyRequire || onlyRequire.has(f.key))) errs.push(`${f.label} is required`); continue; }
    switch (f.type) {
      case 'number': case 'decimal': case 'currency': case 'percentage': case 'area': {
        const n = Number(v); if (!Number.isFinite(n)) { errs.push(`${f.label} must be a number`); continue; }
        if (f.type === 'area' && n < 0) { errs.push(`${f.label} cannot be negative`); continue; }
        if (f.type === 'percentage' && (n < 0 || n > 100)) { errs.push(`${f.label} must be 0–100`); continue; }
        if (f.min_value != null && n < Number(f.min_value)) errs.push(`${f.label} must be at least ${f.min_value}`);
        if (f.max_value != null && n > Number(f.max_value)) errs.push(`${f.label} must be at most ${f.max_value}`);
        v = n; break;
      }
      case 'dropdown': case 'radio': if (!(f.options ?? []).includes(String(v)) && !untouched.has(f.key)) { errs.push(`${f.label}: “${v}” is not one of the options`); continue; } v = String(v); break;
      case 'multiselect': { const a = (Array.isArray(v) ? v : [v]).map(String); const bad = a.filter(x => !(f.options ?? []).includes(x)); if (bad.length) { errs.push(`${f.label}: ${bad.join(', ')} not in options`); continue; } v = a; break; }
      case 'checkbox': case 'boolean': v = v === true || v === 'true' || v === 1 || v === '1' || v === 'Yes'; break;
      case 'date': if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || isNaN(Date.parse(String(v)))) { errs.push(`${f.label} must be a date (YYYY-MM-DD)`); continue; } v = String(v); break;
      case 'table': if (!Array.isArray(v)) { errs.push(`${f.label} must be a table`); continue; } v = v.slice(0, 50); break;
      default: v = String(v).slice(0, f.type === 'textarea' || f.type === 'address' ? 2000 : 300);
    }
    out[f.key] = v;
  }
  if (errs.length) { const e: any = new Error(errs.join('; ')); e.errors = errs; throw e; }
  return out;
}
