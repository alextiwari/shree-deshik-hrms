'use client';
import { useEffect, useState } from 'react';
import { get } from '@/lib/api';

export interface FieldDef { name: string; label: string; type?: 'text' | 'number' | 'date' | 'time' | 'email' | 'textarea' | 'select' | 'bool' | 'color' | 'json' | 'days' | 'datetime'; required?: boolean; options?: [any, string][]; source?: string; sourceLabel?: (r: any) => string; hint?: string; full?: boolean; step?: string; showIf?: (v: any) => boolean }
const optionCache = new Map<string, Promise<any[]>>();
export function useOptions(source?: string) {
  const [opts, setOpts] = useState<any[]>([]);
  useEffect(() => { if (!source) return; if (!optionCache.has(source)) optionCache.set(source, get(source).catch(() => [])); optionCache.get(source)!.then(setOpts); }, [source]);
  return opts;
}
export function clearOptionCache() { optionCache.clear(); }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function Field({ f, v, set }: { f: FieldDef; v: any; set: (v: any) => void }) {
  const opts = useOptions(f.source);
  const options: [any, string][] = f.options ?? opts.map((o: any) => [o.id, f.sourceLabel ? f.sourceLabel(o) : (o.name ?? o.full_name ?? o.title ?? o.email ?? o.id)]);
  let input;
  switch (f.type) {
    case 'textarea': input = <textarea value={v ?? ''} onChange={e => set(e.target.value)} />; break;
    case 'json': input = <textarea className="mono" style={{ minHeight: 120 }} value={typeof v === 'string' ? v : JSON.stringify(v ?? '', null, 2)} onChange={e => set(e.target.value)} />; break;
    case 'select': input = <select value={v ?? ''} onChange={e => set(e.target.value === '' ? null : (typeof options[0]?.[0] === 'number' ? Number(e.target.value) : e.target.value))}><option value="">— Select —</option>{options.map(([k, l]) => <option key={String(k)} value={k}>{l}</option>)}</select>; break;
    case 'bool': return <div className={`fld ${f.full ? 'full' : ''}`}><label>&nbsp;</label><label className="check"><input type="checkbox" checked={!!v} onChange={e => set(e.target.checked)} />{f.label}</label></div>;
    case 'days': input = <div className="row wrap">{DAYS.map((d, i) => <label key={d} className="check" style={{ fontSize: 12.5 }}><input type="checkbox" checked={(v ?? []).includes(i)} onChange={e => set(e.target.checked ? [...(v ?? []), i].sort() : (v ?? []).filter((x: number) => x !== i))} />{d}</label>)}</div>; break;
    case 'color': input = <div className="row"><input type="color" value={v ?? '#000000'} onChange={e => set(e.target.value.toUpperCase())} style={{ width: 46, padding: 2, height: 36 }} /><input value={v ?? ''} onChange={e => set(e.target.value)} className="mono" /></div>; break;
    default: input = <input type={f.type === 'datetime' ? 'datetime-local' : f.type ?? 'text'} step={f.step} value={v ?? ''} onChange={e => set(f.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />;
  }
  return <div className={`fld ${f.full || f.type === 'textarea' || f.type === 'json' ? 'full' : ''}`}><label>{f.label}{f.required && <span className="req"> *</span>}</label>{input}{f.hint && <div className="hint">{f.hint}</div>}</div>;
}
export function FormFields({ fields, value, onChange }: { fields: FieldDef[]; value: any; onChange: (v: any) => void }) {
  return <div className="form">{fields.filter(f => !f.showIf || f.showIf(value)).map(f => <Field key={f.name} f={f} v={value?.[f.name]} set={x => onChange({ ...value, [f.name]: x })} />)}</div>;
}
/** Prepare payload: parse JSON fields, drop untouched empties. */
export function payload(fields: FieldDef[], v: any) {
  const o: any = {};
  for (const f of fields) { if (!(f.name in (v ?? {}))) continue; let x = v[f.name]; if (f.type === 'json' && typeof x === 'string') { try { x = JSON.parse(x); } catch { throw new Error(`${f.label} must be valid JSON`); } } o[f.name] = x; }
  return o;
}
