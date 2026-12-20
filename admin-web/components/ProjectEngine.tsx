'use client';
import { Fragment, useEffect, useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, Modal, PageHead, Tabs, useLoad, useToast } from '@/components/ui';
import { api, download, fileUrl, fmtDate, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';

/* ============================================================ shared bits */
const STATUS: Record<string, [string, string]> = {
  available: ['Available', 'pe-s-available'], hold: ['Hold', 'pe-s-hold'], booked: ['Booked', 'pe-s-booked'], sold: ['Sold', 'pe-s-sold'], blocked: ['Blocked', 'pe-s-blocked'],
};
const MODES: [string, string, string][] = [
  ['fixed', 'Fixed price', 'One agreed amount. Area never changes it.'],
  ['rate', 'Rate × area', 'Rate per sq ft / sq m / gaj … on the area you choose.'],
  ['hybrid', 'Hybrid', 'Fixed base + extra parts (fixed ₹ or per area).'],
  ['formula', 'Formula', 'Your own formula, e.g. area * rate + floor * 25000'],
];
const FIELD_TYPES: [string, string][] = [['text', 'Text'], ['textarea', 'Long text'], ['number', 'Number'], ['decimal', 'Decimal'], ['currency', 'Amount ₹'], ['percentage', 'Percentage'], ['area', 'Area'], ['dropdown', 'Dropdown'],
  ['multiselect', 'Multi-select'], ['radio', 'Radio'], ['boolean', 'Yes / No'], ['checkbox', 'Checkbox'], ['date', 'Date'], ['file', 'File'], ['image', 'Image'], ['address', 'Address'], ['formula', 'Formula'], ['table', 'Table']];
const AREA_BASES: [string, string][] = [['saleable', 'Saleable / super built-up'], ['carpet', 'Carpet'], ['plot', 'Land / plot'], ['construction', 'Construction']];
export const inr = (n: any) => n == null || n === '' ? '—' : `₹${Math.round(Number(n)).toLocaleString('en-IN')}`;
export const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
const Icon = ({ name, size = 18 }: { name?: string | null; size?: number }) => { const C = (I as any)[name || ''] ?? I.Building2; return <C size={size} strokeWidth={1.8} />; };

function useProjects() { return useLoad<any[]>('/projects-hub'); }
function ProjectPicker({ value, onChange }: { value: number | null; onChange: (id: number) => void }) {
  const P = useProjects();
  useEffect(() => { if (!value && P.data?.length) { const q = Number(new URLSearchParams(location.search).get('project')); onChange(P.data.find(p => p.id === q)?.id ?? P.data[0].id); } }, [P.data]);
  return <select className="pe-select" value={value ?? ''} onChange={e => onChange(Number(e.target.value))}>{(P.data ?? []).filter(p => !p.archived_at).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>;
}
function StatusPill({ s }: { s: string }) { const x = STATUS[s] ?? [s, '']; return <span className={`pe-pill ${x[1]}`}>{x[0]}</span>; }

/** Shows a field the way it will be typed in (also used for the live preview in the builder). */
function FileValue({ v }: { v: any }) { if (!v) return <span className="muted small">No file</span>; const href = /^https?:/.test(String(v)) ? String(v) : fileUrl(String(v)); return <a href={href} target="_blank" rel="noreferrer" className="btn sm"><I.FileText size={13} />Open</a>; }
function FieldInput({ f, v, set, uoms, unitId, onFile }: { f: any; v: any; set: (v: any, extra?: Record<string, any>) => void; uoms?: any[]; unitId?: number; onFile?: () => void }) {
  const opts: string[] = f.options ?? []; const toast = useToast();
  switch (f.type) {
    case 'file': case 'image': return <div className="row" style={{ gap: 6 }}><FileValue v={v} />{unitId ? <label className="btn sm"><I.Upload size={13} />{v ? 'Replace' : 'Upload'}<input type="file" hidden accept={f.type === 'image' ? 'image/*' : 'application/pdf,image/*'} onChange={async e => { const file = e.target.files?.[0]; if (!file) return; try { const r = await upload(`/project-engine/units/${unitId}/files/${f.key}`, file); set(r.file_id); toast(`${f.label} uploaded`); onFile?.(); } catch (err: any) { toast(err.message, true); } }} /></label>
      : <input value={/^https?:/.test(String(v ?? '')) ? v : ''} onChange={e => set(e.target.value)} placeholder="Link (Drive) – or upload from the unit" />}</div>;
    case 'dropdown': return <select value={v ?? ''} disabled={f.read_only} onChange={e => set(e.target.value)}><option value="">—</option>{opts.map(o => <option key={o}>{o}</option>)}</select>;
    case 'radio': return <div className="row wrap">{opts.map(o => <label key={o} className="pe-chk"><input type="radio" checked={v === o} onChange={() => set(o)} />{o}</label>)}</div>;
    case 'multiselect': { const a: string[] = Array.isArray(v) ? v : []; return <div className="row wrap">{opts.map(o => <label key={o} className="pe-chk"><input type="checkbox" checked={a.includes(o)} onChange={e => set(e.target.checked ? [...a, o] : a.filter(x => x !== o))} />{o}</label>)}</div>; }
    case 'boolean': case 'checkbox': return <label className="pe-chk"><input type="checkbox" checked={!!v} onChange={e => set(e.target.checked)} />{f.type === 'boolean' ? 'Yes' : f.label}</label>;
    case 'textarea': case 'address': return <textarea value={v ?? ''} onChange={e => set(e.target.value)} placeholder={f.placeholder ?? ''} />;
    case 'date': return <input type="date" value={v ?? ''} onChange={e => set(e.target.value)} />;
    case 'formula': return <input value={f.formula ?? ''} disabled />;
    case 'area': return <div className="pe-area"><input type="number" min={0} step="any" value={v ?? ''} onChange={e => set(e.target.value === '' ? '' : Number(e.target.value))} placeholder={f.placeholder ?? 'Area'} />
      {uoms ? <select value={f.__uom ?? 'sqft'} onChange={e => set(v, { [`${f.key}__uom`]: e.target.value })}>{uoms.filter(u => u.is_active).map(u => <option key={u.code} value={u.code}>{u.name}</option>)}</select> : <span className="muted small">sq ft</span>}</div>;
    case 'number': case 'decimal': case 'currency': case 'percentage': return <div className="pe-area"><input type="number" step="any" min={f.min_value ?? undefined} max={f.max_value ?? undefined} value={v ?? ''} onChange={e => set(e.target.value === '' ? '' : Number(e.target.value))} placeholder={f.placeholder ?? ''} />{(f.unit || f.type === 'percentage' || f.type === 'currency') && <span className="muted small">{f.type === 'percentage' ? '%' : f.type === 'currency' ? '₹' : f.unit}</span>}</div>;
    default: return <input value={v ?? ''} onChange={e => set(e.target.value)} placeholder={f.placeholder ?? ''} />;
  }
}
/** Same show-if rule as the server (core/field-engine.ts). */
export function shown(f: any, values: Record<string, any>) {
  if (f.hidden) return false; const c = f.show_if; if (!c?.field) return true; const v = values[c.field]; const list = Array.isArray(c.value) ? c.value.map(String) : [String(c.value ?? '')];
  const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
  switch (c.op) { case 'eq': return String(v ?? '') === String(c.value ?? ''); case 'neq': return String(v ?? '') !== String(c.value ?? ''); case 'in': return list.includes(String(v ?? '')); case 'not_in': return !list.includes(String(v ?? ''));
    case 'filled': return !empty; case 'empty': return empty; case 'gt': return Number(v) > Number(c.value); case 'lt': return Number(v) < Number(c.value); }
  return true;
}

/* ============================================================ 1. Category & field builder */
const blankField = () => ({ key: '', label: '', type: 'text', options: [], required: false, grp: '', unit: null, show_if: null, _new: true });
function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 40); }

export function CategoryBuilder() {
  const { can } = useApp(); const edit = can('project.categories'); const toast = useToast();
  const C = useLoad<any[]>('/project-engine/categories?all=1'); const U = useLoad<any[]>('/project-engine/uoms');
  const [sel, setSel] = useState<number | null>(null); const [newCat, setNewCat] = useState<any>(null); const [uomOpen, setUomOpen] = useState(false);
  const flat = useMemo(() => (C.data ?? []).flatMap(c => [c, ...(c.children ?? [])]), [C.data]);
  useEffect(() => { if (!sel && flat.length) setSel(flat.find(c => c.parent_id)?.id ?? flat[0].id); }, [flat]);
  const cur = flat.find(c => c.id === sel);
  return <>
    <PageHead title="Project categories & fields" sub="Make any category or property type yourself – fields, show-if rules, pricing method. No code change needed. Templates are used by projects; a project can change its own copy.">
      <button className="btn" onClick={() => setUomOpen(true)}><I.Ruler size={15} />Area units</button>
      {edit && <button className="btn primary" onClick={() => setNewCat({ parent_id: null, name: '', code: '', default_price_mode: 'fixed', color: '#E8611A', icon: 'Building2' })}><I.Plus size={15} />New category</button>}
    </PageHead>
    <ErrorBox e={C.error} />
    <div className="pe-split">
      <div className="card pe-tree">
        {(C.data ?? []).map(c => <div key={c.id} className="pe-tree-g">
          <button className={`pe-tree-top ${sel === c.id ? 'on' : ''} ${c.is_active ? '' : 'off'}`} onClick={() => setSel(c.id)}>
            <span className="pe-cat-ic" style={{ ['--pc' as any]: c.color ?? '#64748B' }}><Icon name={c.icon} /></span><span><b>{c.name}</b><small>{c.code} · {c.children?.length ?? 0} types</small></span></button>
          {(c.children ?? []).map((s: any) => <button key={s.id} className={`pe-tree-sub ${sel === s.id ? 'on' : ''} ${s.is_active ? '' : 'off'}`} onClick={() => setSel(s.id)}>
            <span>{s.name}{s.project_id ? <em> · {s.project_name}</em> : ''}</span><small>{s.field_count} fields</small></button>)}
          {edit && <button className="pe-tree-add" onClick={() => setNewCat({ parent_id: c.id, name: '', code: '', default_price_mode: c.code === 'RES' ? 'fixed' : 'rate' })}><I.Plus size={13} />Add type under {c.name}</button>}
        </div>)}
      </div>
      {cur ? <CategoryEditor key={cur.id} cat={cur} all={flat} uoms={U.data ?? []} edit={edit} reload={C.reload} /> : <div className="card card-b muted">Choose a category.</div>}
    </div>
    {newCat && <Modal title={newCat.parent_id ? `New type under ${flat.find(c => c.id === newCat.parent_id)?.name}` : 'New category'} onClose={() => setNewCat(null)}
      footer={<><button className="btn" onClick={() => setNewCat(null)}>Cancel</button><button className="btn primary" onClick={async () => {
        try { const r = await api('/project-engine/categories', { body: newCat }); toast('Category created'); setNewCat(null); await C.reload(); setSel(r.id); } catch (e: any) { toast(e.message, true); } }}>Create</button></>}>
      <div className="form">
        <div className="fld"><label>Name <span className="req">*</span></label><input autoFocus value={newCat.name} onChange={e => setNewCat({ ...newCat, name: e.target.value, code: newCat._codeTouched ? newCat.code : e.target.value.split(/\s+/).filter(Boolean).map((w: string) => w[0]).join('').toUpperCase().slice(0, 6) })} placeholder="e.g. Premium Row Villa" /></div>
        <div className="fld"><label>Code <span className="req">*</span></label><input value={newCat.code} onChange={e => setNewCat({ ...newCat, code: e.target.value.toUpperCase(), _codeTouched: true })} placeholder="PRV" /><div className="hint">Used in inventory codes, e.g. SDI-AV-PRV-008</div></div>
        <div className="fld"><label>One unit is called</label><input value={newCat.unit_word ?? ''} onChange={e => setNewCat({ ...newCat, unit_word: e.target.value })} placeholder="Villa / Flat / Plot / Shop" /></div>
        <div className="fld"><label>Default pricing</label><select value={newCat.default_price_mode} onChange={e => setNewCat({ ...newCat, default_price_mode: e.target.value })}>{MODES.map(m => <option key={m[0]} value={m[0]}>{m[1]}</option>)}</select></div>
        {newCat.parent_id && <div className="fld full"><label>Start with fields of</label><select value={newCat._copy ?? ''} onChange={async e => { const id = Number(e.target.value); if (!id) return setNewCat({ ...newCat, _copy: '', fields: [] }); const r = await api(`/project-engine/categories/${id}/fields`); setNewCat({ ...newCat, _copy: id, fields: r.fields.map(({ id: _i, project_only: _p, show: _s, ...f }: any) => f) }); }}>
          <option value="">Empty – I will add fields</option>{flat.filter(c => c.parent_id).map(c => <option key={c.id} value={c.id}>{c.name} ({c.field_count} fields)</option>)}</select></div>}
      </div></Modal>}
    {uomOpen && <UomEditor list={U.data ?? []} edit={edit} onClose={() => setUomOpen(false)} reload={U.reload} />}
  </>;
}

function CategoryEditor({ cat, all, uoms, edit, reload }: { cat: any; all: any[]; uoms: any[]; edit: boolean; reload: () => void }) {
  const toast = useToast(); const [tab, setTab] = useState('fields'); const [d, setD] = useState<any>({ ...cat }); const [projectId, setProjectId] = useState<number | null>(null);
  const F = useLoad<any>(`/project-engine/categories/${cat.id}/fields`); const [fields, setFields] = useState<any[]>([]); const [dirty, setDirty] = useState(false);
  const V = useLoad<any[]>(tab === 'versions' ? `/project-engine/categories/${cat.id}/versions` : null, [tab]);
  const [preview, setPreview] = useState<Record<string, any>>({});
  useEffect(() => { if (F.data) { setFields(F.data.fields.map(({ id: _i, project_only: _p, show: _s, ...f }: any) => f)); setDirty(false); } }, [F.data]);
  const upd = (i: number, p: any) => { setFields(fields.map((f, j) => (j === i ? { ...f, ...p } : f))); setDirty(true); };
  const move = (i: number, d: number) => { const a = [...fields]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setFields(a); setDirty(true); };
  const saveFields = async () => { try { await api(`/project-engine/categories/${cat.id}/fields`, { method: 'PUT', body: { fields } }); toast('Fields saved – a new version is kept'); F.reload(); reload(); } catch (e: any) { toast(e.message + (e.errors ? ': ' + e.errors.join(', ') : ''), true); } };
  const saveCat = async () => { try { const { name, code, description, icon, color, unit_word, default_price_mode, default_area_basis, is_active, sort } = d; await api(`/project-engine/categories/${cat.id}`, { method: 'PATCH', body: { name, code, description, icon, color, unit_word, default_price_mode, default_area_basis, is_active, sort } }); toast('Saved'); reload(); } catch (e: any) { toast(e.message, true); } };
  const fieldKeys = fields.map(f => f.key).filter(Boolean);
  return <div className="card">
    <div className="card-h"><span className="pe-cat-ic" style={{ ['--pc' as any]: cat.color ?? all.find(x => x.id === cat.parent_id)?.color ?? '#64748B' }}><Icon name={cat.icon ?? all.find(x => x.id === cat.parent_id)?.icon} /></span>
      <div><h3 style={{ margin: 0 }}>{cat.name}</h3><div className="small muted">{cat.parent_id ? `${all.find(x => x.id === cat.parent_id)?.name} → ` : 'Main category · '}{cat.code} · used by {cat.project_count} projects, {cat.unit_count} units · v{cat.version}</div></div>
      {edit && <div className="right row"><button className="btn sm" onClick={async () => { const code = prompt('Code for the copy (e.g. PRV2)'); if (!code) return; try { await api(`/project-engine/categories/${cat.id}/duplicate`, { body: { code, name: `${cat.name} (copy)` } }); toast('Copied'); reload(); } catch (e: any) { toast(e.message, true); } }}><I.Copy size={13} />Duplicate</button></div>}</div>
    <div className="card-b">
      <Tabs tabs={[['fields', `Fields (${fields.length})`], ['details', 'Details & pricing'], ['project', 'Project-wise changes'], ['preview', 'Form preview'], ['versions', 'History']]} value={tab} onChange={setTab} />
      {tab === 'details' && <div className="form mt">
        <div className="fld"><label>Name</label><input disabled={!edit} value={d.name} onChange={e => setD({ ...d, name: e.target.value })} /></div>
        <div className="fld"><label>Code</label><input disabled={!edit} value={d.code} onChange={e => setD({ ...d, code: e.target.value.toUpperCase() })} /></div>
        <div className="fld full"><label>Description</label><input disabled={!edit} value={d.description ?? ''} onChange={e => setD({ ...d, description: e.target.value })} /></div>
        <div className="fld"><label>One unit is called</label><input disabled={!edit} value={d.unit_word ?? ''} onChange={e => setD({ ...d, unit_word: e.target.value })} /></div>
        <div className="fld"><label>Icon</label><select disabled={!edit} value={d.icon ?? ''} onChange={e => setD({ ...d, icon: e.target.value })}>{['', 'Home', 'Building', 'Building2', 'Store', 'Factory', 'Warehouse', 'Trees', 'Grid3x3', 'Castle', 'Hotel', 'LandPlot'].map(x => <option key={x} value={x}>{x || '(same as main)'}</option>)}</select></div>
        <div className="fld"><label>Colour</label><input disabled={!edit} type="color" value={d.color ?? '#E8611A'} onChange={e => setD({ ...d, color: e.target.value })} /></div>
        <div className="fld"><label>Order</label><input disabled={!edit} type="number" value={d.sort ?? 0} onChange={e => setD({ ...d, sort: Number(e.target.value) })} /></div>
        <div className="fld"><label>Default pricing method</label><select disabled={!edit} value={d.default_price_mode} onChange={e => setD({ ...d, default_price_mode: e.target.value })}>{MODES.map(m => <option key={m[0]} value={m[0]}>{m[1]}</option>)}</select><div className="hint">{MODES.find(m => m[0] === d.default_price_mode)?.[2]}</div></div>
        <div className="fld"><label>Default area for rate / reverse rate</label><select disabled={!edit} value={d.default_area_basis ?? ''} onChange={e => setD({ ...d, default_area_basis: e.target.value || null })}><option value="">—</option>{AREA_BASES.map(a => <option key={a[0]} value={a[0]}>{a[1]}</option>)}{fields.filter(f => f.type === 'area' && !AREA_BASES.some(a => a[0] === f.key)).map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></div>
        <div className="fld"><label>Status</label><label className="pe-chk"><input disabled={!edit} type="checkbox" checked={d.is_active} onChange={e => setD({ ...d, is_active: e.target.checked })} />Active (shown for new projects)</label></div>
        {edit && <div className="full"><button className="btn primary" onClick={saveCat}><I.Save size={14} />Save details</button></div>}
      </div>}
      {tab === 'fields' && <>
        <p className="small muted mt">Areas with keys <b>carpet, saleable, plot, construction</b> are the unit's main areas (used for price and Jantri). Any other key is a custom field. Drag order with the arrows.</p>
        <div className="tbl-wrap"><table className="tbl pe-ftbl"><thead><tr><th></th><th>Field name</th><th>Key</th><th>Type</th><th>Options / unit</th><th>Group</th><th>Required</th><th>Show only if</th><th></th></tr></thead>
          <tbody>{fields.map((f, i) => <tr key={i}>
            <td className="pe-ord"><button disabled={!edit} onClick={() => move(i, -1)}><I.ChevronUp size={13} /></button><button disabled={!edit} onClick={() => move(i, 1)}><I.ChevronDown size={13} /></button></td>
            <td><input disabled={!edit} value={f.label} onChange={e => upd(i, { label: e.target.value, ...(f._new ? { key: slug(e.target.value) } : {}) })} placeholder="e.g. Land area" /></td>
            <td><input disabled={!edit || !f._new} className="mono" value={f.key} onChange={e => upd(i, { key: slug(e.target.value) })} /></td>
            <td><select disabled={!edit} value={f.type} onChange={e => upd(i, { type: e.target.value })}>{FIELD_TYPES.map(t => <option key={t[0]} value={t[0]}>{t[1]}</option>)}</select></td>
            <td>{['dropdown', 'multiselect', 'radio'].includes(f.type) ? <input disabled={!edit} value={(f.options ?? []).join(', ')} onChange={e => upd(i, { options: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} placeholder="G+1, G+2, G+3" />
              : f.type === 'formula' ? <input disabled={!edit} value={f.formula ?? ''} onChange={e => upd(i, { formula: e.target.value })} placeholder="plot * 0.6" />
              : ['number', 'decimal', 'area'].includes(f.type) ? <div className="row" style={{ gap: 4 }}><input disabled={!edit} style={{ width: 70 }} value={f.unit ?? ''} onChange={e => upd(i, { unit: e.target.value || null })} placeholder={f.type === 'area' ? 'sqft' : 'ft / kW'} /><input disabled={!edit} style={{ width: 60 }} type="number" value={f.min_value ?? ''} onChange={e => upd(i, { min_value: e.target.value === '' ? null : Number(e.target.value) })} placeholder="min" /><input disabled={!edit} style={{ width: 60 }} type="number" value={f.max_value ?? ''} onChange={e => upd(i, { max_value: e.target.value === '' ? null : Number(e.target.value) })} placeholder="max" /></div> : <span className="muted small">—</span>}</td>
            <td><input disabled={!edit} style={{ width: 110 }} value={f.grp ?? ''} onChange={e => upd(i, { grp: e.target.value })} placeholder="Areas" /></td>
            <td className="c"><input disabled={!edit} type="checkbox" checked={!!f.required} onChange={e => upd(i, { required: e.target.checked })} /></td>
            <td><div className="row" style={{ gap: 4 }}><select disabled={!edit} value={f.show_if?.field ?? ''} onChange={e => upd(i, { show_if: e.target.value ? { field: e.target.value, op: f.show_if?.op ?? 'eq', value: f.show_if?.value ?? '' } : null })}><option value="">Always</option>{['config', ...fieldKeys].filter(k => k !== f.key).map(k => <option key={k} value={k}>{fields.find(x => x.key === k)?.label ?? k}</option>)}</select>
              {f.show_if && <><select disabled={!edit} value={f.show_if.op} onChange={e => upd(i, { show_if: { ...f.show_if, op: e.target.value } })}>{[['eq', '='], ['neq', '≠'], ['in', 'is one of'], ['filled', 'has value'], ['gt', '>'], ['lt', '<']].map(o => <option key={o[0]} value={o[0]}>{o[1]}</option>)}</select>
                {!['filled', 'empty'].includes(f.show_if.op) && <input disabled={!edit} style={{ width: 90 }} value={Array.isArray(f.show_if.value) ? f.show_if.value.join(', ') : f.show_if.value ?? ''} onChange={e => upd(i, { show_if: { ...f.show_if, value: f.show_if.op === 'in' ? e.target.value.split(',').map(s => s.trim()) : e.target.value } })} placeholder="G+3" />}</>}</div></td>
            <td>{edit && <button className="iconbtn" title="Remove" onClick={() => { setFields(fields.filter((_, j) => j !== i)); setDirty(true); }}><I.Trash2 size={14} /></button>}</td></tr>)}
            {!fields.length && <tr><td colSpan={9} className="muted c">No fields yet. Add the first one.</td></tr>}</tbody></table></div>
        {edit && <div className="row mt"><button className="btn" onClick={() => { setFields([...fields, blankField()]); setDirty(true); }}><I.Plus size={14} />Add field</button>
          <button className="btn primary right" disabled={!dirty} onClick={saveFields}><I.Save size={14} />Save fields</button></div>}
      </>}
      {tab === 'preview' && <div className="mt"><p className="small muted">How the unit form looks. Change values to see show-if rules work.</p><UnitFieldsForm fields={fields} values={preview} setValues={setPreview} uoms={uoms} /></div>}
      {tab === 'project' && <div className="mt">
        <div className="row"><span className="small muted">Project</span><ProjectPicker value={projectId} onChange={setProjectId} /></div>
        {projectId && <ProjectFieldChanges key={projectId} catId={cat.id} projectId={projectId} edit={edit} />}
      </div>}
      {tab === 'versions' && <div className="mt"><ErrorBox e={V.error} /><table className="tbl"><thead><tr><th>Version</th><th>What</th><th>Fields</th><th>By</th><th>When</th><th></th></tr></thead><tbody>
        {(V.data ?? []).map((v, i) => <tr key={v.id}><td>v{v.version}</td><td>{v.note}</td><td>{v.fields}</td><td>{v.by_name ?? '—'}</td><td>{fmtDate(v.created_at)}</td>
          <td>{edit && i > 0 && <button className="btn sm" onClick={async () => { if (!confirm(`Put the fields back as in v${v.version}? Current fields are kept in history.`)) return; try { await api(`/project-engine/categories/${cat.id}/versions/${v.id}/restore`, { method: 'POST' }); toast('Restored'); F.reload(); V.reload(); } catch (e: any) { toast(e.message, true); } }}><I.RotateCcw size={13} />Restore</button>}</td></tr>)}</tbody></table></div>}
    </div></div>;
}

function ProjectFieldChanges({ catId, projectId, edit }: { catId: number; projectId: number; edit: boolean }) {
  const toast = useToast(); const L = useLoad<any>(`/project-engine/categories/${catId}/fields?project_id=${projectId}`);
  const [rows, setRows] = useState<any[]>([]); const [extra, setExtra] = useState<any[]>([]);
  useEffect(() => { if (L.data) { setRows(L.data.fields.filter((f: any) => !f.project_only)); setExtra(L.data.fields.filter((f: any) => f.project_only).map(({ id: _i, project_only: _p, show: _s, ...f }: any) => f)); } }, [L.data]);
  const save = async () => { try { await api(`/project-engine/projects/${projectId}/categories/${catId}/fields`, { method: 'PUT', body: { overrides: rows.map((f, i) => ({ field_id: f.id, label: f.label, hidden: f.hidden, required: f.required, sort: i + 1 })), extra } }); toast('Saved for this project only'); L.reload(); } catch (e: any) { toast(e.message, true); } };
  return <><p className="small muted mt">Changes here apply to this project only. The template and other projects stay the same.</p>
    <table className="tbl"><thead><tr><th>Field</th><th>Name in this project</th><th>Show</th><th>Required</th></tr></thead><tbody>
      {rows.map((f, i) => <tr key={f.id}><td className="mono small">{f.key}</td><td><input disabled={!edit} value={f.label} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} /></td>
        <td className="c"><input disabled={!edit} type="checkbox" checked={!f.hidden} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, hidden: !e.target.checked } : x))} /></td>
        <td className="c"><input disabled={!edit} type="checkbox" checked={!!f.required} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, required: e.target.checked } : x))} /></td></tr>)}</tbody></table>
    <h4 className="mt">Extra fields only in this project</h4>
    {extra.map((f, i) => <div key={i} className="row mt" style={{ gap: 6 }}><input value={f.label} onChange={e => setExtra(extra.map((x, j) => j === i ? { ...x, label: e.target.value, key: x._new ? slug(e.target.value) : x.key } : x))} placeholder="Field name" />
      <select value={f.type} onChange={e => setExtra(extra.map((x, j) => j === i ? { ...x, type: e.target.value } : x))}>{FIELD_TYPES.map(t => <option key={t[0]} value={t[0]}>{t[1]}</option>)}</select>
      {['dropdown', 'multiselect', 'radio'].includes(f.type) && <input value={(f.options ?? []).join(', ')} onChange={e => setExtra(extra.map((x, j) => j === i ? { ...x, options: e.target.value.split(',').map(s => s.trim()).filter(Boolean) } : x))} placeholder="Options, comma separated" />}
      <button className="iconbtn" onClick={() => setExtra(extra.filter((_, j) => j !== i))}><I.X size={14} /></button></div>)}
    {edit && <div className="row mt"><button className="btn" onClick={() => setExtra([...extra, blankField()])}><I.Plus size={14} />Add field</button><button className="btn primary right" onClick={save}><I.Save size={14} />Save for this project</button></div>}</>;
}

function UnitFieldsForm({ fields, values, setValues, uoms, unitId, onFile }: { fields: any[]; values: Record<string, any>; setValues: (v: Record<string, any>) => void; uoms: any[]; unitId?: number; onFile?: () => void }) {
  const groups = useMemo(() => { const m = new Map<string, any[]>(); for (const f of fields) { const g = f.grp || 'Details'; if (!m.has(g)) m.set(g, []); m.get(g)!.push(f); } return [...m.entries()]; }, [fields]);
  return <>{groups.map(([g, list]) => { const vis = list.filter(f => shown(f, values)); if (!vis.length) return null; return <div key={g} className="pe-fgrp"><div className="eyebrow">{g}</div><div className="form f3">
    {vis.map(f => <div key={f.key} className="fld"><label>{f.label}{f.required && <span className="req"> *</span>}</label>
      <FieldInput f={{ ...f, __uom: values[`${f.key}__uom`] }} v={values[f.key]} uoms={uoms} unitId={unitId} onFile={onFile} set={(v, extra) => setValues({ ...values, [f.key]: v, ...(extra ?? {}) })} /></div>)}</div></div>; })}</>;
}

function UomEditor({ list, edit, onClose, reload }: { list: any[]; edit: boolean; onClose: () => void; reload: () => void }) {
  const toast = useToast(); const [rows, setRows] = useState<any[]>(list); const [n, setN] = useState({ code: '', name: '', to_sqft: '' as any });
  const save = async (r: any) => { try { await api(`/project-engine/uoms/${r.code}`, { method: 'PUT', body: r }); toast(`${r.name} saved`); reload(); } catch (e: any) { toast(e.message, true); } };
  return <Modal title="Area units" size="lg" onClose={onClose}><p className="small muted">Every area is stored in sq ft and can be typed and shown in any of these. Bigha and some local units differ by region – set the value used in your area.</p>
    <table className="tbl"><thead><tr><th>Unit</th><th>1 unit = sq ft</th><th>Note</th><th>Use</th><th></th></tr></thead><tbody>{rows.map((r, i) => <tr key={r.code}><td><b>{r.name}</b> <span className="muted small mono">{r.code}</span></td>
      <td><input disabled={!edit || r.code === 'sqft'} type="number" step="any" value={r.to_sqft} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, to_sqft: e.target.value } : x))} style={{ width: 120 }} /></td><td className="small muted">{r.note}</td>
      <td className="c"><input disabled={!edit || r.code === 'sqft'} type="checkbox" checked={r.is_active} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, is_active: e.target.checked } : x))} /></td>
      <td>{edit && r.code !== 'sqft' && <button className="btn sm" onClick={() => save({ ...r, to_sqft: Number(r.to_sqft) })}>Save</button>}</td></tr>)}</tbody></table>
    {edit && <div className="row mt" style={{ gap: 6 }}><input placeholder="code e.g. vigha" value={n.code} onChange={e => setN({ ...n, code: e.target.value.toLowerCase() })} /><input placeholder="Name" value={n.name} onChange={e => setN({ ...n, name: e.target.value })} /><input type="number" placeholder="= sq ft" value={n.to_sqft} onChange={e => setN({ ...n, to_sqft: e.target.value })} />
      <button className="btn primary" onClick={async () => { await save({ ...n, to_sqft: Number(n.to_sqft) }); setN({ code: '', name: '', to_sqft: '' }); onClose(); }}><I.Plus size={14} />Add unit</button></div>}</Modal>;
}

/* ============================================================ 2. Pricing */
function SetupForm({ s, set, fields, uoms }: { s: any; set: (s: any) => void; fields: [string, string][]; uoms: any[] }) {
  const bases = [...AREA_BASES, ...fields.filter(f => !AREA_BASES.some(a => a[0] === f[0]))];
  const uomSel = (v: string, on: (v: string) => void) => <select value={v ?? 'sqft'} onChange={e => on(e.target.value)}>{uoms.filter(u => u.is_active).map(u => <option key={u.code} value={u.code}>per {u.name}</option>)}</select>;
  const basisSel = (v: string, on: (v: string) => void) => <select value={v ?? ''} onChange={e => on(e.target.value)}><option value="">Choose area…</option>{bases.map(b => <option key={b[0]} value={b[0]}>{b[1]}</option>)}</select>;
  return <>
    <div className="pe-modes">{MODES.map(m => <button key={m[0]} className={s.mode === m[0] ? 'on' : ''} onClick={() => set({ ...s, mode: m[0] })}><b>{m[1]}</b><small>{m[2]}</small></button>)}</div>
    <div className="form mt">
      {(s.mode === 'fixed' || s.mode === 'hybrid') && <div className="fld"><label>{s.mode === 'fixed' ? 'Fixed selling price (₹)' : 'Base price (₹)'}</label><input type="number" value={s.fixed_price ?? ''} onChange={e => set({ ...s, fixed_price: e.target.value === '' ? null : Number(e.target.value) })} placeholder="8500000" /><div className="hint">{cr(s.fixed_price)}</div></div>}
      {(s.mode === 'rate' || s.mode === 'formula') && <><div className="fld"><label>Rate (₹)</label><div className="pe-area"><input type="number" value={s.rate ?? ''} onChange={e => set({ ...s, rate: e.target.value === '' ? null : Number(e.target.value) })} placeholder="2200" />{uomSel(s.uom, v => set({ ...s, uom: v }))}</div></div>
        <div className="fld"><label>On which area</label>{basisSel(s.basis, v => set({ ...s, basis: v }))}</div></>}
      {s.mode === 'formula' && <div className="fld full"><label>Formula</label><input className="mono" value={s.formula ?? ''} onChange={e => set({ ...s, formula: e.target.value })} placeholder="area * rate + max(floor - 1, 0) * 25000" />
        <div className="hint">Use: area (chosen area) · rate · carpet · saleable · plot · construction · floor · any number field key · + − × ÷ ( ) min max round</div></div>}
    </div>
    {s.mode === 'hybrid' && <div className="mt"><div className="eyebrow">Extra parts</div>
      {(s.components ?? []).map((c: any, i: number) => <div key={i} className="row mt" style={{ gap: 6 }}>
        <input value={c.name} placeholder="e.g. Premium location" onChange={e => set({ ...s, components: s.components.map((x: any, j: number) => j === i ? { ...x, name: e.target.value } : x) })} />
        <select value={c.kind} onChange={e => set({ ...s, components: s.components.map((x: any, j: number) => j === i ? { ...x, kind: e.target.value } : x) })}><option value="fixed">Fixed ₹</option><option value="rate">₹ per area</option></select>
        <input type="number" style={{ width: 120 }} value={c.value ?? ''} onChange={e => set({ ...s, components: s.components.map((x: any, j: number) => j === i ? { ...x, value: Number(e.target.value) } : x) })} placeholder="Amount" />
        {c.kind === 'rate' && <>{uomSel(c.uom, v => set({ ...s, components: s.components.map((x: any, j: number) => j === i ? { ...x, uom: v } : x) }))}{basisSel(c.basis, v => set({ ...s, components: s.components.map((x: any, j: number) => j === i ? { ...x, basis: v } : x) }))}</>}
        <button className="iconbtn" onClick={() => set({ ...s, components: s.components.filter((_: any, j: number) => j !== i) })}><I.X size={14} /></button></div>)}
      <button className="btn sm mt" onClick={() => set({ ...s, components: [...(s.components ?? []), { name: '', kind: 'fixed', value: null, uom: 'sqft' }] })}><I.Plus size={13} />Add part</button></div>}
  </>;
}
function ReverseTable({ reverse, highlight }: { reverse: any[]; highlight?: string | null }) {
  if (!reverse?.length) return <div className="small muted">Add an area to see the effective rate.</div>;
  return <div className="tbl-wrap"><table className="tbl pe-rev"><thead><tr><th>Area</th>{reverse[0].rates.map((r: any) => <th key={r.uom} className="num">₹ / {r.name}</th>)}</tr></thead>
    <tbody>{reverse.map(r => <tr key={r.basis} className={highlight === r.basis ? 'pe-hl' : ''}><td><b>{r.label}</b><div className="small muted">{Number(r.area_sqft).toLocaleString('en-IN')} sq ft</div></td>{r.rates.map((x: any) => <td key={x.uom} className="num">{x.rate.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</td>)}</tr>)}</tbody></table>
    <div className="small muted mt"><I.Info size={12} /> Indicative only – the effective rate never changes the price.</div></div>;
}

/** One unit's pricing: setup, live preview, reverse rates and history. */
export function UnitPricing({ unitId, onSaved }: { unitId: number; onSaved?: () => void }) {
  const { can } = useApp(); const edit = can('crm.inventory.manage'); const toast = useToast();
  const L = useLoad<any>(`/project-engine/units/${unitId}/pricing`); const D = useLoad<any>(`/project-engine/units/${unitId}`); const U = useLoad<any[]>('/project-engine/uoms');
  const [s, setS] = useState<any>(null); const [pv, setPv] = useState<any>(null); const [err, setErr] = useState<string | null>(null); const [rb, setRb] = useState<string | null>(null);
  useEffect(() => { if (L.data && !s) { setS({ ...L.data.setup, uom: L.data.setup.uom ?? 'sqft', basis: L.data.setup.basis ?? D.data?.category?.default_area_basis ?? null }); setRb(L.data.reverse_basis); } }, [L.data, D.data]);
  useEffect(() => { if (!s) return; const t = setTimeout(async () => { try { setPv(await api('/project-engine/pricing/preview', { body: { unit_id: unitId, setup: s } })); setErr(null); } catch (e: any) { setPv(null); setErr(e.message); } }, 300); return () => clearTimeout(t); }, [JSON.stringify(s)]);
  if (!L.data || !s) return <div className="muted">Loading…</div>;
  const areaFields: [string, string][] = (D.data?.fields ?? []).filter((f: any) => f.type === 'area').map((f: any) => [f.key, f.label]);
  return <div>
    <div className="pe-pricehead"><div><div className="small muted">Current base price</div><div className="pe-big">{inr(L.data.price)}</div><div className="small muted">{MODES.find(m => m[0] === L.data.setup.mode)?.[1]}</div></div>
      {L.data.needs_update && <div className="pe-warn"><I.TriangleAlert size={15} />Area changed – by the rate setup the price is now {inr(L.data.computed)}. Save the pricing again to update it.</div>}
      {L.data.pending && <div className="pe-warn"><I.Hourglass size={15} />Waiting for approval: {inr(L.data.pending.new_rate)}</div>}</div>
    <SetupForm s={s} set={setS} fields={areaFields} uoms={U.data ?? []} />
    <div className="pe-pv">{err ? <div className="err">{err}</div> : pv && <><div className="row"><span className="muted">New base price</span><b className="right pe-big2">{inr(pv.price)}</b></div>
      {pv.parts.map((p: any, i: number) => <div key={i} className="row small"><span>{p.name}: <span className="muted">{p.how}</span></span><span className="right">{inr(p.amount)}</span></div>)}</>}</div>
    <div className="row mt"><div className="eyebrow">Effective rate (reverse calculation)</div>
      <select className="right" value={rb ?? ''} onChange={e => setRb(e.target.value || null)}><option value="">Highlight area…</option>{(pv?.reverse ?? L.data.reverse).map((r: any) => <option key={r.basis} value={r.basis}>{r.label}</option>)}</select></div>
    <ReverseTable reverse={pv?.reverse ?? L.data.reverse} highlight={rb} />
    {edit && <div className="row mt"><span className="small muted">Charges & taxes are added separately in the cost sheet.</span><button className="btn primary right" disabled={!pv} onClick={async () => {
      try { const r = await api(`/project-engine/units/${unitId}/pricing`, { body: { setup: s, reverse_basis: rb } }); toast(r.status === 'waiting_approval' ? 'Sent for approval' : r.status === 'same' ? 'Saved (price same)' : `Price set to ${inr(r.new_price)}`); L.reload(); onSaved?.(); } catch (e: any) { toast(e.message, true); } }}><I.Save size={14} />Save pricing</button></div>}
    {!!L.data.history.length && <><div className="eyebrow mt">Price history</div><table className="tbl"><tbody>{L.data.history.map((h: any) => <tr key={h.id}><td className="small">{fmtDate(h.created_at)}</td><td className="small">{h.by_name ?? '—'}</td><td className="num">{inr(h.old_price)} → <b>{inr(h.new_price)}</b></td><td className="small muted">{h.mode}{h.status === 'waiting_approval' ? ' · waiting approval' : ''}</td></tr>)}</tbody></table></>}
  </div>;
}

export function PricingPage() {
  const { can } = useApp(); const edit = can('crm.inventory.manage'); const toast = useToast();
  const [pid, setPid] = useState<number | null>(null); const [f, setF] = useState({ q: '', status: '', config: '', floor: '' });
  const L = useLoad<any>(pid ? `/crm/inventory/units?project_id=${pid}&all=1&size=5000` : null, [pid]);
  const [sel, setSel] = useState<Set<number>>(new Set()); const [open, setOpen] = useState<any>(null); const [bulk, setBulk] = useState<any>(null); const [calc, setCalc] = useState(false);
  const U = useLoad<any[]>('/project-engine/uoms');
  const rows = (L.data?.rows ?? []).filter((x: any) => (!f.q || `${x.label} ${x.config ?? ''}`.toLowerCase().includes(f.q.toLowerCase())) && (!f.status || x.status === f.status) && (!f.config || x.config === f.config) && (f.floor === '' || String(x.floor) === f.floor));
  const configs = [...new Set((L.data?.rows ?? []).map((x: any) => x.config).filter(Boolean))] as string[]; const floors = [...new Set((L.data?.rows ?? []).map((x: any) => x.floor).filter((x: any) => x != null))].sort((a: any, b: any) => a - b) as number[];
  return <>
    <PageHead title="Pricing & rate plan" sub="Fixed price, rate × area, hybrid or formula – per unit or for many units at once. Every change is kept in history and goes through price approval.">
      <button className="btn" onClick={() => setCalc(true)}><I.Calculator size={15} />Reverse calculator</button>
      {edit && <button className="btn primary" disabled={!sel.size} onClick={() => setBulk({ setup: { mode: 'rate', uom: 'sqft', basis: 'saleable' } })}><I.Layers size={15} />Price {sel.size || ''} selected</button>}</PageHead>
    <div className="card"><div className="card-h pe-filters"><ProjectPicker value={pid} onChange={id => { setPid(id); setSel(new Set()); }} />
      <input placeholder="Search unit / type" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} />
      <select value={f.config} onChange={e => setF({ ...f, config: e.target.value })}><option value="">All types</option>{configs.map(c => <option key={c}>{c}</option>)}</select>
      <select value={f.floor} onChange={e => setF({ ...f, floor: e.target.value })}><option value="">All floors</option>{floors.map(c => <option key={c} value={String(c)}>Floor {c === 0 ? 'G' : c}</option>)}</select>
      <select value={f.status} onChange={e => setF({ ...f, status: e.target.value })}><option value="">All status</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select>
      <span className="right small muted">{rows.length} units · {cr(rows.reduce((s: number, x: any) => s + (x.rate ?? 0), 0))}</span></div>
      <ErrorBox e={L.error} />
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th><input type="checkbox" checked={!!rows.length && rows.every((x: any) => sel.has(x.id))} onChange={e => setSel(e.target.checked ? new Set(rows.map((x: any) => x.id)) : new Set())} /></th><th>Unit</th><th>Type</th><th>Floor</th><th className="num">Area (sq ft)</th><th className="num">Base price</th><th className="num">₹ / sq ft</th><th>Status</th><th></th></tr></thead>
        <tbody>{rows.map((x: any) => { const a = x.saleable_sqft ?? x.carpet_sqft ?? x.area_sqft; return <tr key={x.id} className="click" onClick={() => setOpen(x)}>
          <td onClick={e => e.stopPropagation()}><input type="checkbox" checked={sel.has(x.id)} onChange={e => { const n = new Set(sel); e.target.checked ? n.add(x.id) : n.delete(x.id); setSel(n); }} /></td>
          <td><b>{x.label}</b></td><td>{x.config ?? x.category ?? '—'}</td><td>{x.floor ?? '—'}</td><td className="num">{a ? Number(a).toLocaleString('en-IN') : '—'}</td><td className="num"><b>{inr(x.rate)}</b>{x.price_pending && <I.Hourglass size={12} className="pe-pend" />}</td>
          <td className="num muted">{a && x.rate ? Math.round(x.rate / a).toLocaleString('en-IN') : '—'}</td><td><StatusPill s={x.status} /></td><td><I.ChevronRight size={15} /></td></tr>; })}
          {!rows.length && <tr><td colSpan={9} className="muted c">No units. Add units from the project first.</td></tr>}</tbody></table></div></div>
    {open && <Modal size="lg" title={<>Pricing · {open.label} <span className="muted small">{open.config ?? ''}</span></>} onClose={() => setOpen(null)}><UnitPricing unitId={open.id} onSaved={L.reload} /></Modal>}
    {bulk && <BulkPricing pid={pid!} ids={[...sel]} uoms={U.data ?? []} onClose={() => setBulk(null)} onDone={() => { setBulk(null); setSel(new Set()); L.reload(); }} />}
    {calc && <ReverseCalc uoms={U.data ?? []} onClose={() => setCalc(false)} />}
  </>;
}
function BulkPricing({ pid, ids, uoms, onClose, onDone }: { pid: number; ids: number[]; uoms: any[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const [s, setS] = useState<any>({ mode: 'rate', uom: 'sqft', basis: 'saleable' }); const [pv, setPv] = useState<any>(null); const [busy, setBusy] = useState(false); const [reason, setReason] = useState('');
  const run = async (dry: boolean) => { setBusy(true); try { const r = await api(`/project-engine/projects/${pid}/pricing/bulk`, { body: { unit_ids: ids, setup: s, dry_run: dry, reason } }); if (dry) setPv(r); else { toast(r.waiting_approval ? `${r.waiting_approval} sent for approval` : `${r.rows.length} units priced`); onDone(); } } catch (e: any) { toast(e.message + (e.errors ? ': ' + e.errors.slice(0, 3).join('; ') : ''), true); } finally { setBusy(false); } };
  return <Modal size="xl" title={`Price ${ids.length} units together`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn" disabled={busy} onClick={() => run(true)}><I.Eye size={14} />Preview</button><button className="btn primary" disabled={busy || !pv || !!pv.errors?.length} onClick={() => run(false)}><I.Check size={14} />Apply to {ids.length} units</button></>}>
    <SetupForm s={s} set={v => { setS(v); setPv(null); }} fields={[]} uoms={uoms} />
    <div className="fld mt"><label>Reason (shown in approval)</label><input value={reason} onChange={e => setReason(e.target.value)} placeholder="New price list from 1 Jan" /></div>
    {pv && <><div className="pe-sim mt"><div><small>Total before</small><b>{cr(pv.total_before)}</b></div><div><small>Total after</small><b>{cr(pv.total_after)}</b></div><div className={pv.change >= 0 ? 'up' : 'down'}><small>Change in inventory value</small><b>{pv.change >= 0 ? '+' : '−'}{cr(Math.abs(pv.change))}</b></div></div>
      {!!pv.errors.length && <div className="err mt">{pv.errors.length} units cannot be priced: {pv.errors.slice(0, 5).map((e: any) => `${e.label} (${e.error})`).join('; ')}</div>}
      <div className="tbl-wrap mt" style={{ maxHeight: 300 }}><table className="tbl"><thead><tr><th>Unit</th><th className="num">Now</th><th className="num">New</th><th>How</th></tr></thead><tbody>{pv.rows.map((r: any) => <tr key={r.unit_id}><td>{r.label}</td><td className="num">{inr(r.old_price)}</td><td className="num"><b>{inr(r.new_price)}</b></td><td className="small muted">{r.explain}</td></tr>)}</tbody></table></div></>}
  </Modal>;
}
function ReverseCalc({ uoms, onClose }: { uoms: any[]; onClose: () => void }) {
  const [p, setP] = useState<number | ''>(8500000); const [a, setA] = useState<number | ''>(1200); const [u, setU] = useState('sqft');
  const sq = a === '' ? 0 : Number(a) * (uoms.find(x => x.code === u)?.to_sqft ?? 1);
  return <Modal title="Reverse rate calculator" onClose={onClose}><div className="form">
    <div className="fld"><label>Price (₹)</label><input type="number" value={p} onChange={e => setP(e.target.value === '' ? '' : Number(e.target.value))} /><div className="hint">{cr(p)}</div></div>
    <div className="fld"><label>Area</label><div className="pe-area"><input type="number" value={a} onChange={e => setA(e.target.value === '' ? '' : Number(e.target.value))} /><select value={u} onChange={e => setU(e.target.value)}>{uoms.filter(x => x.is_active).map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</select></div></div></div>
    {sq > 0 && p !== '' && <table className="tbl mt"><tbody>{uoms.filter(x => x.is_active).map(x => <tr key={x.code}><td>₹ per {x.name}</td><td className="num"><b>{(Number(p) / (sq / x.to_sqft)).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</b></td><td className="num muted small">{(sq / x.to_sqft).toLocaleString('en-IN', { maximumFractionDigits: 4 })} {x.name}</td></tr>)}</tbody></table>}
    <div className="small muted mt">Example: ₹85,00,000 ÷ 1,200 sq ft = ₹7,083.33 per sq ft (indicative only).</div></Modal>;
}

/* ============================================================ 3. Stacking plan + unit drawer + codes */
export function StackingPage() {
  const { can } = useApp(); const edit = can('crm.inventory.manage'); const toast = useToast();
  const [pid, setPid] = useState<number | null>(null); const S = useLoad<any>(pid ? `/project-engine/projects/${pid}/stacking` : null, [pid]);
  const [open, setOpen] = useState<number | null>(null); const [codes, setCodes] = useState<any>(null); const [fmt, setFmt] = useState(false); const [filter, setFilter] = useState('');
  const d = S.data; const dim = (x: any) => (filter && x.status !== filter ? 'dim' : '');
  return <>
    <PageHead title="Inventory stacking plan" sub="Every unit by block and floor, coloured by status. Click a unit for its details, fields and pricing.">
      <button className="btn" onClick={() => setFmt(true)}><I.Barcode size={15} />Code format</button>
      {edit && <button className="btn primary" disabled={!pid} onClick={async () => { try { setCodes(await api(`/project-engine/projects/${pid}/codes`, { body: {} })); } catch (e: any) { toast(e.message, true); } }}><I.Hash size={15} />Make inventory codes</button>}</PageHead>
    <div className="card"><div className="card-h pe-filters"><ProjectPicker value={pid} onChange={setPid} />
      {d && <div className="pe-legend">{Object.entries(STATUS).map(([k, v]) => <button key={k} className={`pe-pill ${v[1]} ${filter && filter !== k ? 'dim' : ''}`} onClick={() => setFilter(filter === k ? '' : k)}>{v[0]} <b>{d.counts[k] ?? 0}</b></button>)}</div>}
      {d && <span className="right small muted">{d.total} units{d.value != null ? ` · ${cr(d.value)}` : ''}</span>}</div>
      <ErrorBox e={S.error} />
      <div className="card-b">{d && <>
        {d.grid.map((b: any) => <div key={b.block} className="pe-block"><div className="pe-block-h"><I.Building2 size={16} />{b.block === '—' ? 'Tower' : `Block / Tower ${b.block}`}<span className="muted small">{b.floors.reduce((s: number, f: any) => s + f.units.length, 0)} units</span></div>
          <div className="pe-stack" style={{ ['--cols' as any]: b.max_per_floor }}>{b.floors.map((f: any) => <Fragment key={f.floor}><div className="pe-fl">{f.floor === 0 ? 'Ground' : `Floor ${f.floor}`}</div>
            {f.units.map((x: any) => <button key={x.id} className={`pe-u ${STATUS[x.status]?.[1] ?? ''} ${dim(x)}`} onClick={() => setOpen(x.id)} title={`${x.label} · ${x.config ?? x.category ?? ''} · ${STATUS[x.status]?.[0] ?? x.status}${x.rate ? ' · ' + cr(x.rate) : ''}`}>
              <b>{x.label}</b><small>{x.config ?? x.cat_name ?? x.category ?? ''}</small>{x.price_pending && <I.Hourglass size={10} className="pe-pend" />}</button>)}
            {Array.from({ length: b.max_per_floor - f.units.length }).map((_, i) => <span key={`e${i}`} />)}</Fragment>)}</div></div>)}
        {!!d.loose.length && <div className="pe-block"><div className="pe-block-h"><I.LayoutGrid size={16} />Villas / row houses / plots<span className="muted small">{d.loose.length} units</span></div>
          <div className="pe-loose">{d.loose.map((x: any) => <button key={x.id} className={`pe-u ${STATUS[x.status]?.[1] ?? ''} ${dim(x)}`} onClick={() => setOpen(x.id)}><b>{x.label}</b><small>{x.config ?? x.cat_name ?? x.category ?? ''}</small>{x.rate ? <small>{cr(x.rate)}</small> : null}</button>)}</div></div>}
        {!d.total && <div className="muted c">No units in this project yet.</div>}</>}</div></div>
    {open && <UnitDrawer id={open} onClose={() => setOpen(null)} onChanged={S.reload} />}
    {codes && <Modal size="lg" title="Inventory codes" onClose={() => setCodes(null)} footer={codes.dry_run ? <><button className="btn" onClick={() => setCodes(null)}>Cancel</button><button className="btn primary" disabled={!codes.count} onClick={async () => { try { const r = await api(`/project-engine/projects/${pid}/codes`, { body: { dry_run: false } }); toast(`${r.count} codes made`); setCodes(null); S.reload(); } catch (e: any) { toast(e.message, true); } }}>Make {codes.count} codes</button></> : undefined}>
      {codes.count ? <><p className="small muted">{codes.count} units have no code yet. First {codes.rows.length}:</p><table className="tbl"><tbody>{codes.rows.map((r: any) => <tr key={r.id}><td>{r.label}</td><td className="mono"><b>{r.code}</b></td></tr>)}</tbody></table></> : <p>Every unit already has a code.</p>}</Modal>}
    {fmt && <CodeFormat pid={pid} onClose={() => setFmt(false)} />}
  </>;
}
function CodeFormat({ pid, onClose }: { pid: number | null; onClose: () => void }) {
  const { can } = useApp(); const edit = can('project.categories'); const toast = useToast(); const L = useLoad<any>('/project-engine/code-format'); const [c, setC] = useState<any>(null);
  useEffect(() => { if (L.data) setC(L.data); }, [L.data]);
  if (!c) return null; const sc = pid ? c.project_codes?.[pid] ?? '' : '';
  return <Modal title="Inventory code format" onClose={onClose} footer={edit ? <button className="btn primary" onClick={async () => { try { await api('/project-engine/code-format', { method: 'PUT', body: c }); toast('Saved'); onClose(); } catch (e: any) { toast(e.message, true); } }}>Save</button> : undefined}>
    <div className="form"><div className="fld"><label>Company prefix</label><input disabled={!edit} value={c.prefix} onChange={e => setC({ ...c, prefix: e.target.value.toUpperCase() })} /></div>
      <div className="fld"><label>Separator</label><select disabled={!edit} value={c.separator} onChange={e => setC({ ...c, separator: e.target.value })}>{['-', '_', '/', '.', ''].map(x => <option key={x} value={x}>{x || '(none)'}</option>)}</select></div>
      {pid && <div className="fld"><label>Short code of this project</label><input disabled={!edit} value={sc} placeholder="AV" onChange={e => setC({ ...c, project_codes: { ...(c.project_codes ?? {}), [pid]: e.target.value.toUpperCase() } })} /><div className="hint">Empty = first letters of the name</div></div>}
      <div className="fld full"><label>Tower units</label><input disabled={!edit} className="mono" value={c.format} onChange={e => setC({ ...c, format: e.target.value })} /><div className="hint">SDI-AV-T01-F05-U03 style. Parts: {'{prefix} {sep} {project} {block} {floor} {unit} {cat}'}</div></div>
      <div className="fld full"><label>Villas / plots (no floor)</label><input disabled={!edit} className="mono" value={c.plot_format} onChange={e => setC({ ...c, plot_format: e.target.value })} /></div>
      <div className="fld"><label>Digits: floor / unit / plot</label><div className="row" style={{ gap: 4 }}>{['pad_floor', 'pad_unit', 'pad_plot'].map(k => <input key={k} disabled={!edit} type="number" min={1} max={6} value={c[k]} onChange={e => setC({ ...c, [k]: Number(e.target.value) })} style={{ width: 60 }} />)}</div></div></div></Modal>;
}

/** Unit details drawer: category, dynamic fields, pricing, code. */
export function UnitDrawer({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged?: () => void }) {
  const { can } = useApp(); const edit = can('crm.inventory.manage'); const toast = useToast();
  const D = useLoad<any>(`/project-engine/units/${id}`); const C = useLoad<any[]>('/project-engine/categories'); const U = useLoad<any[]>('/project-engine/uoms');
  const [tab, setTab] = useState('details'); const [cat, setCat] = useState<number | null>(null); const [vals, setVals] = useState<Record<string, any>>({}); const [fields, setFields] = useState<any[]>([]);
  useEffect(() => { if (D.data) { setCat(D.data.category?.id ?? null); setVals(D.data.values ?? {}); setFields(D.data.fields ?? []); } }, [D.data]);
  useEffect(() => { if (cat && D.data && cat !== D.data.category?.id) api(`/project-engine/categories/${cat}/fields?project_id=${D.data.unit.project_id}`).then(r => setFields(r.fields)); else if (D.data) setFields(D.data.fields); }, [cat]);
  const x = D.data?.unit; const subs = (C.data ?? []).flatMap(c => (c.children ?? []).map((s: any) => ({ ...s, main: c.name })));
  return <div className="inv-drawer-bg" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className="inv-drawer pe-drawer">
    <div className="inv-drawer-h"><div><h2 style={{ margin: 0 }}>{x?.label ?? '…'}</h2>{x && <div className="small muted">{x.inv_code ?? 'No code yet'} · {x.config ?? x.category ?? ''} {x.floor != null ? `· Floor ${x.floor}` : ''}</div>}</div>{x && <StatusPill s={x.status} />}<button className="iconbtn right" onClick={onClose}><I.X size={16} /></button></div>
    <div className="inv-drawer-b">{!x ? <div className="muted">Loading…</div> : <>
      <Tabs tabs={[['details', 'Details'], ['pricing', 'Pricing']]} value={tab} onChange={setTab} />
      {tab === 'details' && <div className="mt">
        <div className="fld"><label>Property type</label><select disabled={!edit} value={cat ?? ''} onChange={e => setCat(Number(e.target.value) || null)}><option value="">— choose —</option>{subs.map(s => <option key={s.id} value={s.id}>{s.main} → {s.name}</option>)}</select></div>
        {cat ? <UnitFieldsForm fields={fields} values={vals} setValues={setVals} uoms={U.data ?? []} unitId={cat === D.data?.category?.id ? id : undefined} onFile={() => { D.reload(); onChanged?.(); }} /> : <p className="small muted">Choose the property type to see its fields.</p>}
        {edit && cat && <button className="btn primary mt" onClick={async () => { try { const r = await api(`/project-engine/units/${id}`, { method: 'PATCH', body: { category_id: cat, values: vals } }); toast(r.price_needs_update ? 'Saved – area changed, please update the price' : 'Saved'); D.reload(); onChanged?.(); if (r.price_needs_update) setTab('pricing'); } catch (e: any) { toast(e.message + (e.errors ? ': ' + e.errors.join('; ') : ''), true); } }}><I.Save size={14} />Save details</button>}
        {x.attrs?.__in && <div className="small muted mt">Typed in other units: {Object.entries(x.attrs.__in).map(([k, v]: any) => `${k} ${v.v} ${v.u}`).join(', ')}</div>}
      </div>}
      {tab === 'pricing' && <div className="mt"><UnitPricing unitId={id} onSaved={() => { D.reload(); onChanged?.(); }} /></div>}
    </>}</div></div></div>;
}

/* ============================================================ 4. Unit details sheet (all units × fields, Excel in / out) */
export function UnitDataPage() {
  const { can } = useApp(); const edit = can('crm.inventory.manage'); const toast = useToast();
  const [pid, setPid] = useState<number | null>(null); const [cat, setCat] = useState<string>(''); const [grp, setGrp] = useState(''); const [q, setQ] = useState('');
  const L = useLoad<any>(pid ? `/project-engine/projects/${pid}/unit-data${cat ? `?category_id=${cat}` : ''}` : null, [pid, cat]);
  const S = useLoad<any>(pid ? `/project-engine/projects/${pid}/setup` : null, [pid]);
  const [open, setOpen] = useState<number | null>(null); const [imp, setImp] = useState<any>(null); const [file, setFile] = useState<File | null>(null);
  const groups = [...new Set((L.data?.fields ?? []).map((f: any) => f.grp || 'Details'))] as string[];
  useEffect(() => { if (groups.length && !groups.includes(grp)) setGrp(groups.includes('Sale deed & handover') ? 'Sale deed & handover' : groups[0]); }, [L.data]);
  const fields = (L.data?.fields ?? []).filter((f: any) => (f.grp || 'Details') === grp);
  const rows = (L.data?.rows ?? []).filter((r: any) => !q || `${r.label} ${JSON.stringify(r.values)}`.toLowerCase().includes(q.toLowerCase()));
  const show = (f: any, v: any) => v == null || v === '' ? <span className="muted">—</span> : ['file', 'image'].includes(f.type) ? <FileValue v={v} /> : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : Array.isArray(v) ? v.join(', ') : f.type === 'currency' ? inr(v) : f.type === 'area' ? `${Number(v).toLocaleString('en-IN')} sq ft` : f.type === 'date' ? fmtDate(v) : String(v);
  const filled = (f: any) => (L.data?.rows ?? []).filter((r: any) => r.values[f.key] != null && r.values[f.key] !== '').length;
  const run = async (dry: boolean) => { if (!file) return; try { const r = await upload(`/project-engine/projects/${pid}/unit-data/import`, file, { dry_run: dry }); if (dry) setImp(r); else { toast(`${r.update} units updated`); setImp(null); setFile(null); L.reload(); } } catch (e: any) { toast(e.message, true); } };
  return <>
    <PageHead title="Unit details sheet" sub="All units of a project with their fields – sale deed, index copy, gas, DGVCL, property tax and more. Fill one by one, or download the Excel, fill it and upload it back.">
      <button className="btn" disabled={!pid} onClick={() => download(`/project-engine/projects/${pid}/unit-data/excel${cat ? `?category_id=${cat}` : ''}`)}><I.Download size={15} />Download Excel</button>
      {edit && <label className="btn primary"><I.Upload size={15} />Upload Excel<input type="file" hidden accept=".xlsx" onChange={e => { const f = e.target.files?.[0]; if (f) { setFile(f); setImp('loading'); } e.target.value = ''; }} /></label>}</PageHead>
    <div className="card"><div className="card-h pe-filters"><ProjectPicker value={pid} onChange={id => { setPid(id); setCat(''); }} />
      <select value={cat} onChange={e => setCat(e.target.value)}><option value="">All property types</option>{(S.data?.categories ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name} ({c.units})</option>)}</select>
      <input placeholder="Search unit / owner / number" value={q} onChange={e => setQ(e.target.value)} />
      {!!S.data?.units_without_category && <span className="pe-warn" style={{ flex: 'none' }}><I.TriangleAlert size={14} />{S.data.units_without_category} units have no property type – set it in Stacking plan</span>}</div>
      {groups.length > 0 && <div className="card-b" style={{ paddingBottom: 0 }}><Tabs tabs={groups.map(g => [g, g])} value={grp} onChange={setGrp} /></div>}
      <ErrorBox e={L.error} />
      <div className="tbl-wrap"><table className="tbl pe-sheet"><thead><tr><th>Unit</th>{fields.map((f: any) => <th key={f.key}>{f.label}<div className="small muted" style={{ fontWeight: 400 }}>{filled(f)}/{L.data?.rows.length ?? 0} filled</div></th>)}</tr></thead>
        <tbody>{rows.map((r: any) => <tr key={r.id} className="click" onClick={() => setOpen(r.id)}><td><b>{r.label}</b><div className="small muted">{r.inv_code ?? ''}</div></td>{fields.map((f: any) => <td key={f.key} onClick={e => ['file', 'image'].includes(f.type) && r.values[f.key] && e.stopPropagation()}>{show(f, r.values[f.key])}</td>)}</tr>)}
          {!rows.length && <tr><td colSpan={fields.length + 1} className="muted c">No units.</td></tr>}</tbody></table></div></div>
    {open && <UnitDrawer id={open} onClose={() => setOpen(null)} onChanged={L.reload} />}
    {imp && <Modal size="xl" title="Upload unit details" onClose={() => { setImp(null); setFile(null); }} footer={<><button className="btn" onClick={() => { setImp(null); setFile(null); }}>Cancel</button>{imp === 'loading' ? <button className="btn primary" onClick={() => run(true)}><I.Eye size={14} />Check the file</button> : <button className="btn primary" disabled={!imp.update} onClick={() => run(false)}><I.Check size={14} />Save {imp.update} units</button>}</>}>
      {imp === 'loading' ? <p>{file?.name} – press <b>Check the file</b> to see what will change. Nothing is saved yet.</p> : <>
        <div className="pe-sim"><div><small>Will update</small><b>{imp.update}</b></div><div><small>No change</small><b>{imp.same}</b></div><div className={imp.skipped ? 'down' : ''}><small>Skipped (see why)</small><b>{imp.skipped}</b></div></div>
        <div className="tbl-wrap mt" style={{ maxHeight: 360 }}><table className="tbl"><thead><tr><th>Row</th><th>Unit</th><th>Result</th><th>Details</th></tr></thead><tbody>{imp.rows.map((r: any) => <tr key={r.row}><td>{r.row}</td><td>{r.unit}</td><td><span className={`badge ${r.action === 'update' ? 'b-green' : r.action === 'skip' ? 'b-red' : ''}`}>{r.action}</span></td><td className="small">{r.why ?? (r.fields ?? []).join(', ')}</td></tr>)}</tbody></table></div></>}</Modal>}
  </>;
}
