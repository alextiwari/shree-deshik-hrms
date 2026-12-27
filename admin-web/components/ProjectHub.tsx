'use client';
import { SocietyPanel } from '@/components/Society';
// Project Command Center: one project, one place. Everything here saves to the database and is used by the rest of the
// system (inventory, bookings, WhatsApp kit, letters, collections …) through the same project and unit records.
import { SmartProjectUpload, UnitTypes } from './ProjectSmart';
import { ProjectExcel } from './ProjectExcel';
import { ReactNode, useEffect, useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, useLoad, useToast } from './ui';
import { api, download, patch, post, put, upload, inr, fmtDate, fmtDT, fileUrl } from '@/lib/api';
import { ProjectLocation } from './ProjectLocation';
import { StagesAndUpdates } from './Crm2';
import { ChargeEditor } from './ChargeEditor';
import { useApp } from '@/lib/ctx';
import { PlanOcr, SmartExcelUpload } from './SmartUpload';
import { CrmInventory } from './Crm';
import { UnitGenerator } from './UnitGenerator';
import { ProjectsPlan } from './Plan';
import { InventoryHub } from './InventoryHub';
import { ProjectInventory } from '@/components/ProjectInventory';

/* ------------------------------------------------------------------ shared bits */
export const PTYPE: Record<string, [string, any, string]> = {
  row_house: ['Row house / villa', I.Home, '#E8611A'], apartment: ['Apartment / tower', I.Building2, '#2563EB'], mixed: ['Residential + commercial', I.Building, '#7C3AED'],
  commercial: ['Commercial / shops', I.Store, '#0D9488'], industrial: ['Industrial park', I.Factory, '#475569'], plot: ['Plots', I.Grid3x3, '#16A34A'], farm_land: ['Farm land', I.Trees, '#65A30D'],
};
const STATUS: Record<string, [string, string]> = { planned: ['Planned', 'b-blue'], active: ['Active', 'b-green'], on_hold: ['On hold', 'b-amber'], completed: ['Completed', 'b-navy'] };
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
export function TypeIcon({ t, size = 22 }: { t?: string | null; size?: number }) { const x = PTYPE[t ?? ''] ?? ['Project', I.Building, '#64748B']; const Ic = x[1];
  return <span className="ptype-ic" style={{ ['--pc' as any]: x[2], width: size + 18, height: size + 18 }}><Ic size={size} strokeWidth={1.8} /></span>; }
type F = { k: string; label: string; type?: 'text' | 'number' | 'date' | 'textarea' | 'select' | 'lines' | 'url'; options?: [string, string][]; full?: boolean; hint?: string };

/** One profile section as a form: shows the saved values, Save writes projects.profile[section]. */
function SectionForm({ title, icon, pid, section, fields, value, onSaved, can, extra }: { title: string; icon?: ReactNode; pid: number; section: string; fields: F[]; value: any; onSaved: () => void; can: boolean; extra?: ReactNode }) {
  const toast = useToast(); const [v, setV] = useState<any>(value ?? {}); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  useEffect(() => setV(value ?? {}), [value]);
  const dirty = JSON.stringify(v) !== JSON.stringify(value ?? {});
  return <div className="card pc-sec"><div className="card-h">{icon}<h3>{title}</h3>{can && <button className={`btn sm ${dirty ? 'primary' : ''} right`} disabled={busy || !dirty} onClick={async () => { setBusy(true); try { await patch(`/projects-hub/${pid}`, { profile: { [section]: v } }); toast(`${title} saved`); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); } }}><I.Check size={14} />Save</button>}</div>
    <div className="card-b"><ErrorBox e={err} /><div className="form">{fields.map(f => <div key={f.k} className={`fld${f.full || f.type === 'textarea' || f.type === 'lines' ? ' full' : ''}`}><label>{f.label}</label>
      {f.type === 'textarea' || f.type === 'lines' ? <textarea rows={f.type === 'lines' ? 4 : 3} disabled={!can} value={f.type === 'lines' ? (v[f.k] ?? []).join('\n') : v[f.k] ?? ''} placeholder={f.type === 'lines' ? 'One per line' : ''} onChange={e => setV({ ...v, [f.k]: f.type === 'lines' ? e.target.value.split('\n') : e.target.value })} onBlur={e => f.type === 'lines' && setV({ ...v, [f.k]: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) })} />
        : f.type === 'select' ? <select disabled={!can} value={v[f.k] ?? ''} onChange={e => setV({ ...v, [f.k]: e.target.value || null })}><option value="">—</option>{f.options!.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>
        : <input disabled={!can} type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={v[f.k] ?? ''} onChange={e => setV({ ...v, [f.k]: f.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value })} />}
      {f.hint && <div className="hint">{f.hint}</div>}</div>)}</div>{extra}</div></div>;
}

/* ------------------------------------------------------------------ project list + create */
export function ProjectsHubList() {
  const L = useLoad<any[]>('/projects-hub'); const { can } = useApp(); const [q, setQ] = useState(''); const [t, setT] = useState(''); const [nw, setNw] = useState(false); const [xl, setXl] = useState(false); const [px, setPx] = useState(false);
  useEffect(() => { if (new URLSearchParams(location.search).get('new')) setNw(true); }, []);
  const rows = (L.data ?? []).filter(p => (!t || p.crm_type === t) && (!q || `${p.name} ${p.code} ${p.location}`.toLowerCase().includes(q.toLowerCase())));
  return <>
    <PageHead title="Projects" sub="Every project in one place – open a project to manage its details, inventory, JV, charges, plans, documents and more.">{can('crm.inventory.manage', 'org.manage') && <button className="btn" onClick={() => setPx(true)}><I.Sheet size={15} />Project Excel (details)</button>}<button className="btn" onClick={() => setXl(true)}><I.FileSpreadsheet size={15} />Upload inventory Excel</button><a className="btn" href="/projects-hub/templates/"><I.LayoutTemplate size={15} />Templates</a><button className="btn primary" onClick={() => setNw(true)}><I.Plus size={15} />Create project</button></PageHead>
    <ErrorBox e={L.error} />
    {px && <ProjectExcel onClose={() => setPx(false)} onDone={id => { location.href = `/projects-hub/view/?id=${id}`; }} />}
    <div className="ptype-row mb">{[['', 'All', I.LayoutGrid, '#0F1B2D'] as any, ...Object.entries(PTYPE).map(([k, v]) => [k, v[0], v[1], v[2]])].map(([k, l, Ic, c]) => { const n = (L.data ?? []).filter(p => !k || p.crm_type === k).length;
      return <button key={k} className={`ptype-chip${t === k ? ' on' : ''}`} style={{ ['--pc' as any]: c }} onClick={() => setT(k)}><Ic size={16} />{l}<b>{n}</b></button>; })}
      <input className="right" placeholder="Search project" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 240 }} /></div>
    <div className="proj-grid">{rows.map(p => { const st = STATUS[p.status] ?? [p.status, ''];
      return <a key={p.id} className="proj-card" href={`/projects-hub/view/?id=${p.id}`}>
        <div className="proj-cover" style={p.cover_file_id ? { backgroundImage: `url(${fileUrl(p.cover_file_id)})` } : undefined}>{!p.cover_file_id && <TypeIcon t={p.crm_type} size={30} />}{p.logo_file_id && <img className="proj-logo" src={fileUrl(p.logo_file_id)} alt="" />}<span className={`badge ${st[1]}`}>{st[0]}</span>{p.is_jv && <span className="badge b-orange jv">JV</span>}</div>
        <div className="proj-body"><b>{p.name}</b><div className="small muted">{p.code ?? '—'} · {PTYPE[p.crm_type]?.[0] ?? 'Type not set'}</div>{p.location && <div className="small muted"><I.MapPin size={12} /> {p.location}</div>}
          <div className="proj-stats"><span><b>{p.total}</b>units</span><span style={{ color: '#16a34a' }}><b>{p.available}</b>free</span><span style={{ color: '#dc2626' }}><b>{p.booked + p.sold}</b>sold</span><span><b>{cr(p.received)}</b>received</span></div>
          {p.total > 0 && <div className="pbar"><i className="g" style={{ width: `${(p.booked + p.sold) / p.total * 100}%` }} /><i className="a" style={{ width: `${p.hold / p.total * 100}%` }} /></div>}</div></a>; })}
      {L.data && !rows.length && <div className="card empty" style={{ gridColumn: '1/-1' }}>No project here yet. <button className="btn sm primary" onClick={() => setNw(true)}>Create project</button></div>}</div>
    {can('crm.inventory', 'crm.inventory.manage') && <><div className="row mt mb" style={{ gap: 8 }}><h2 style={{ margin: 0, fontSize: 18 }}>Inventory, bookings & clients – all projects</h2><span className="small muted">Click a project card or row to see only that project · double-click a row to open its Command Center</span></div>
    <InventoryHub embed /></>}
    {nw && <CreateProject onClose={() => setNw(false)} />}
    {xl && <SmartExcelUpload projects={L.data ?? []} onClose={() => setXl(false)} onDone={() => { setXl(false); L.reload(); }} />}
  </>;
}
function CreateProject({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState<any>({ name: '', crm_type: 'row_house', status: 'active', location: '', subtype: '', code: '', is_jv: false, template: '' }); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const TL = useLoad<any[]>('/project-templates'); const tp = (TL.data ?? []).find(t => t.key === v.template);
  const smart = v.crm_type === 'mixed' ? 'Residential + commercial: shops on ground / first floor and flats above are kept as two groups everywhere (inventory, charges, reports).' : v.crm_type === 'row_house' ? 'Row houses / villas: agreement value (Jantri) uses the construction area.' : v.crm_type === 'apartment' ? 'Apartments: agreement value (Jantri) uses the saleable area.' : 'Plots / commercial: agreement value uses the plot area (changeable).';
  return <Modal title="Create project" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !v.name.trim()} onClick={async () => { setBusy(true); try { const r = await post('/projects-hub', { ...v, code: v.code || undefined, subtype: v.subtype || undefined, location: v.location || undefined, template: v.template || undefined }); location.href = `/projects-hub/view/?id=${r.project.id}`; } catch (e) { setErr(e); setBusy(false); } }}><I.Check size={15} />Create and open</button></>}>
    <ErrorBox e={err} />
    <label className="small muted">Project type</label>
    <div className="ptype-pick">{Object.entries(PTYPE).map(([k, [l, Ic, c]]) => <button key={k} type="button" className={v.crm_type === k ? 'on' : ''} style={{ ['--pc' as any]: c }} onClick={() => setV({ ...v, crm_type: k })}><span><Ic size={22} strokeWidth={1.8} /></span>{l}</button>)}</div>
    <div className="note small mt">{smart}</div>
    <div className="fld mt"><label>Start from a template (charges, payment plans, amenities, sections…)</label><select value={v.template} onChange={e => { const t = (TL.data ?? []).find(x => x.key === e.target.value); setV({ ...v, template: e.target.value, ...(t?.crm_type && PTYPE[t.crm_type] ? { crm_type: t.crm_type } : {}) }); }}>
      <option value="">Blank project</option>{(TL.data ?? []).map(t => <option key={t.key} value={t.key}>{t.name}{t.builtin ? ' (ready-made)' : ''}</option>)}</select>
      {tp && <div className="hint">{tp.description ?? ''} Adds {tp.summary.charges} charges, {tp.summary.plans} plans, {tp.summary.amenities} amenities, {tp.summary.custom_sections + tp.summary.about_sections} sections.</div>}</div>
    <div className="form mt"><div className="fld full"><label>Project name *</label><input autoFocus value={v.name} onChange={e => setV({ ...v, name: e.target.value })} placeholder="Ayodhya Villa" /></div>
      <div className="fld"><label>Project code</label><input value={v.code} onChange={e => setV({ ...v, code: e.target.value })} placeholder="Auto (PRJ-00012)" /></div>
      <div className="fld"><label>Sub-type</label><input value={v.subtype} onChange={e => setV({ ...v, subtype: e.target.value })} placeholder="G+4 tower with shops" /></div>
      <div className="fld"><label>Status</label><select value={v.status} onChange={e => setV({ ...v, status: e.target.value })}>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></div>
      <div className="fld"><label>Location</label><input value={v.location} onChange={e => setV({ ...v, location: e.target.value })} placeholder="Namdha, Vapi" /></div>
      <label className="fld full row" style={{ gap: 8 }}><input type="checkbox" checked={v.is_jv} onChange={e => setV({ ...v, is_jv: e.target.checked })} style={{ width: 'auto' }} />This is a JV (joint venture) project – builder and land owner share the inventory</label></div>
  </Modal>;
}

/* ------------------------------------------------------------------ the Command Center */
const TABS: [string, string, any][] = [['overview', 'Overview', I.LayoutDashboard], ['details', 'Details', I.ClipboardList], ['types', 'Unit types & floor plans', I.LayoutPanelTop], ['about', 'About', I.BookOpen], ['by', 'Project by', I.Landmark],
  ['amenities', 'Amenities', I.Trees], ['docs', 'Documents & media', I.FolderOpen], ['charges', 'Charges', I.IndianRupee], ['plans', 'Payment plans', I.CalendarClock], ['jv', 'JV & ownership', I.Handshake], ['construction', 'Construction', I.HardHat], ['society', 'Society formation', I.Users], ['custom', 'Custom sections', I.LayoutTemplate],
  ['inventory', 'Add & edit units', I.Box], ['live', 'Live units & booking', I.Grid3x3], ['avail', 'Availability & clients', I.PieChart], ['plan3d', '3D & 2D plans', I.Rotate3d], ['sales', 'Sales', I.TrendingUp]];
/** Five plain steps instead of 18 tabs in a row; every page is still there, under its step (same ?tab= links). */
const STEPS: [string, string, any, string[]][] = [['overview', 'Overview', I.LayoutDashboard, ['overview']], ['units', 'Units & booking', I.Building2, ['live', 'avail', 'inventory', 'plan3d', 'sales']],
  ['price', 'Price & payment plans', I.IndianRupee, ['types', 'charges', 'plans', 'jv']], ['info', 'Project details', I.ClipboardList, ['details', 'about', 'by', 'amenities', 'custom']], ['site', 'Site & documents', I.FolderOpen, ['construction', 'docs', 'society']]];
export function ProjectCommandCenter() {
  const [id, setId] = useState<number | null>(null); const [tab, setTab] = useState('overview'); const appCan = useApp().can; const [smart, setSmart] = useState(false); const [px, setPx] = useState(false);
  useEffect(() => { const q = new URLSearchParams(location.search); setId(Number(q.get('id')) || null); const t = q.get('tab'); if (t) setTab(t); }, []);
  const D = useLoad<any>(id ? `/projects-hub/${id}` : null, [id]);
  const go = (t: string) => { setTab(t); try { const u = new URL(location.href); u.searchParams.set('tab', t); history.replaceState(null, '', u.toString()); } catch {} };
  if (!id) return <div className="empty">Choose a project from <a href="/projects-hub/">Projects</a>.</div>;
  if (D.error) return <ErrorBox e={D.error} />;
  const d = D.data; if (!d) return <div className="empty">Loading…</div>;
  const p = d.project; const k = d.kpis; const can = d.edit_allowed; const useAppCan = appCan; const st = STATUS[p.status] ?? [p.status, ''];
  const tabs = TABS.filter(([t]) => (t !== 'jv' || d.jv_allowed) && (t !== 'society' || useAppCan('crm.bookings', 'crm.inventory.manage', 'crm.possession', 'crm.receipts')) && (t !== 'avail' || useAppCan('crm.inventory', 'crm.inventory.manage')) && (!['live', 'plan3d'].includes(t) || useAppCan('crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all', 'crm.bookings')));
  return <div className="pcc">
    <div className="pcc-crumb small muted"><a href="/projects-hub/">Projects</a> <I.ChevronRight size={12} /> {p.name} <I.ChevronRight size={12} /> <b>{TABS.find(t => t[0] === tab)?.[1]}</b></div>
    <div className="pcc-head card">
      <div className="pcc-cover" style={p.cover_file_id ? { backgroundImage: `url(${fileUrl(p.cover_file_id)})` } : undefined}>{!p.cover_file_id && <TypeIcon t={p.crm_type} size={34} />}{p.logo_file_id && <img src={fileUrl(p.logo_file_id)} alt="" />}</div>
      <div className="pcc-id"><div className="row" style={{ gap: 10, flexWrap: 'wrap' }}><h1>{p.name}</h1><span className={`badge ${st[1]}`}>{st[0]}</span>{p.is_jv && <span className="badge b-orange">JV</span>}</div>
        <div className="pcc-meta"><span>{p.code}</span><span><TypeIcon t={p.crm_type} size={12} /> {PTYPE[p.crm_type]?.[0] ?? 'Type not set'}{p.profile?.details?.subtype ? ` · ${p.profile.details.subtype}` : ''}</span>{p.location && <span><I.MapPin size={13} /> {p.location}</span>}<ProjectLocation p={p} canEdit={can} onSaved={D.reload} compact /></div>
        <div className="pcc-meta">{p.profile?.dates?.launch && <span><I.Calendar size={13} /> Launch {fmtDate(p.profile.dates.launch)}</span>}{p.profile?.dates?.possession_expected && <span><I.KeyRound size={13} /> Possession {fmtDate(p.profile.dates.possession_expected)}</span>}{p.rera_no && <span className="pcc-rera"><I.ShieldCheck size={13} /> RERA {p.rera_no}</span>}{p.profile?.developer?.name && <span><I.Landmark size={13} /> By {p.profile.developer.name}</span>}</div></div>
      {(tab !== 'overview' || !k.total || !useAppCan('crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all', 'crm.bookings')) && <div className="pcc-kpis">{[['Total units', k.total, I.Home, '#2563EB'], ['Available', k.available, I.CircleCheck, '#16A34A'], ['Booked', k.booked, I.CalendarCheck, '#E8611A'], ['Sold', k.sold, I.Handshake, '#DC2626']].map(([l, n, Ic, c]: any) =>
        <div key={l} className="pcc-kpi" style={{ ['--pc' as any]: c }}><span><Ic size={20} /></span><div><b>{n}</b><small>{l}</small></div></div>)}</div>}
    </div>
    {can && <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}><button className="btn primary" onClick={() => setSmart(true)}><I.UploadCloud size={16} />Smart upload – any file</button><button className="btn" onClick={() => setPx(true)}><I.Sheet size={16} />Project Excel – all details</button><span className="small muted">Smart upload reads brochures & files by itself · Project Excel = all details in one sheet</span></div>}
    {(() => { const has = (t: string) => tabs.some(x => x[0] === t); const cur = STEPS.find(x => x[3].includes(tab)) ?? STEPS[0]; const subs = cur[3].filter(has).map(t => tabs.find(x => x[0] === t)!);
      return <><div className="pcc-tabs" role="tablist" aria-label="Project">{STEPS.filter(x => x[3].some(has)).map(([k, l, Ic, list]) => <button key={k} role="tab" aria-selected={cur[0] === k} className={cur[0] === k ? 'on' : ''} onClick={() => go(list.includes(tab) ? tab : list.find(has)!)}><Ic size={17} />{l}</button>)}</div>
        {subs.length > 1 && <div className="pcc-sub">{subs.map(([t, l]) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => go(t)}>{l}</button>)}</div>}</>; })()}
    {smart && <SmartProjectUpload d={d} onClose={() => setSmart(false)} onDone={D.reload} />}
    {px && <ProjectExcel project={{ id: p.id, name: p.name }} onClose={() => setPx(false)} onDone={() => D.reload()} />}
    <div className="pcc-body">
      {tab === 'overview' && <>{useAppCan('crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all', 'crm.bookings') && <ProjectInventory mode="booking" fixedPid={p.id} onChanged={D.reload} />}<Overview d={d} go={go} reload={D.reload} /></>}
      {tab === 'details' && <Details d={d} reload={D.reload} />}
      {tab === 'types' && <UnitTypes d={d} reload={D.reload} />}
      {tab === 'about' && <About d={d} reload={D.reload} />}
      {tab === 'by' && <ProjectBy d={d} reload={D.reload} go={go} />}
      {tab === 'inventory' && <Inventory d={d} reload={D.reload} />}
      {tab === 'avail' && <InventoryHub fixedPid={p.id} />}
      {tab === 'live' && <CrmInventory fixedPid={p.id} />}
      {tab === 'plan3d' && <ProjectsPlan fixedPid={p.id} />}
      {tab === 'jv' && d.jv_allowed && <Jv d={d} reload={D.reload} />}
      {tab === 'charges' && <Charges d={d} />}
      {tab === 'plans' && <Plans d={d} reload={D.reload} />}
      {tab === 'amenities' && <Amenities d={d} reload={D.reload} />}
      {tab === 'docs' && <Docs d={d} reload={D.reload} />}
      {tab === 'construction' && <Construction d={d} reload={D.reload} />}
      {tab === 'sales' && <Sales d={d} />}
      {tab === 'society' && <SocietyPanel pid={p.id} />}
      {tab === 'custom' && <Custom d={d} reload={D.reload} />}
    </div>
  </div>;
}

function Overview({ d, go, reload }: { d: any; go: (t: string) => void; reload: () => void }) {
  const p = d.project, k = d.kpis; const toast = useToast();
  const slot = async (kind: string, f?: File | null) => { if (!f) return; try { await upload(`/crm/projects/${p.id}/files`, f, { kind }); toast('Saved'); reload(); } catch (e: any) { toast(e.message, true); } };
  const QA: [string, any, () => void][] = [['Add units', I.PlusSquare, () => go('inventory')], ['Bulk upload inventory', I.FileSpreadsheet, () => { location.href = `/crm/inventory/?project=${p.id}`; }], ['Create JV deal', I.Handshake, () => go('jv')], ['Create charge', I.IndianRupee, () => go('charges')],
    ['Create payment plan', I.CalendarPlus, () => go('plans')], ['Add amenity', I.Trees, () => go('amenities')], ['Upload brochure / plans', I.Upload, () => go('docs')], ['Photos & videos', I.Images, () => go('docs')], ['Construction update', I.HardHat, () => go('construction')],
    ['3D & site plan', I.Box, () => { location.href = `/crm/plans/?project=${p.id}`; }], ['Add custom section', I.LayoutTemplate, () => go('custom')], ['Project details', I.ClipboardList, () => go('details')]];
  return <div className="grid g2" style={{ alignItems: 'start' }}>
    <div className="grid" style={{ gap: 16 }}>
      <div className="pcc-money">{[['Agreement value (Jantri)', cr(k.agreement_value), `${k.priced_units} of ${k.total} units priced`], ['Booking value', cr(k.booking_value), `${k.bookings} bookings`], ['Collection', cr(k.received), k.booking_value ? `${Math.round(k.received / k.booking_value * 100)}% of booked` : ''], ['Outstanding', cr(k.outstanding), ''], ['Construction', `${k.progress}%`, ''], ['Hold', k.hold, `${k.blocked} blocked`]].map(([l, v, s]) =>
        <div key={l as string}><small>{l}</small><b>{v}</b>{s && <em>{s}</em>}</div>)}</div>
      <div className="card"><div className="card-h"><I.Zap size={16} style={{ color: 'var(--c-primary)' }} /><h3>Quick actions</h3></div><div className="card-b pcc-qa">{QA.map(([l, Ic, f]) => <button key={l} onClick={f}><Ic size={18} />{l}</button>)}</div></div>
    </div>
    <div className="grid" style={{ gap: 16 }}>
      <div className="card"><div className="card-h"><I.Palette size={16} style={{ color: 'var(--c-primary)' }} /><h3>Branding & key files</h3><span className="small muted right">Used in WhatsApp, letters, receipts, website</span></div>
        <div className="card-b pcc-slots">{[['logo', 'Project logo', p.logo_file_id, 'image/*'], ['cover', 'Cover image', p.cover_file_id, 'image/*'], ['plan', 'Layout / master plan', p.plan_file_id, 'image/*'], ['brochure', 'Brochure (PDF)', p.brochure_file_id, 'application/pdf']].map(([kind, l, fid, acc]: any) =>
          <label key={kind} className="pcc-slot">{fid && kind !== 'brochure' ? <img src={fileUrl(fid)} alt="" /> : <span className="pcc-slot-ic">{kind === 'brochure' ? <I.FileText size={24} /> : <I.ImagePlus size={24} />}</span>}
            <b>{l}</b><small>{fid ? (kind === 'brochure' ? <a href={fileUrl(fid)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>Open</a> : 'Replace') : 'Upload'}</small>{d.edit_allowed && <input type="file" accept={acc} hidden onChange={e => slot(kind, e.target.files?.[0])} />}</label>)}</div></div>
      <div className="card"><div className="card-h"><I.BookOpen size={16} style={{ color: 'var(--c-primary)' }} /><h3>About</h3><button className="btn sm right" onClick={() => go('about')}>Edit</button></div><div className="card-b">{p.profile?.about?.intro ? <p style={{ marginTop: 0 }}>{p.profile.about.intro}</p> : <p className="muted" style={{ marginTop: 0 }}>No introduction yet.</p>}
        {(p.profile?.about?.highlights ?? []).length > 0 && <ul className="pcc-hl">{p.profile.about.highlights.map((h: string) => <li key={h}><I.Check size={14} />{h}</li>)}</ul>}
        <div className="small muted">Created {p.created_by_name ? `by ${p.created_by_name}` : ''} {p.created_at ? fmtDate(p.created_at) : ''}</div></div></div>
      {d.edit_allowed && <TemplateCard d={d} reload={reload} />}
    </div>
  </div>;
}

function TemplateCard({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const toast = useToast(); const [m, setM] = useState<'' | 'save' | 'apply'>(''); const [v, setV] = useState<any>({ name: `${p.name} setup`, description: '', template: '' }); const [err, setErr] = useState<any>(null);
  const TL = useLoad<any[]>(m === 'apply' ? '/project-templates' : null, [m]);
  return <div className="card"><div className="card-h"><I.LayoutTemplate size={16} style={{ color: 'var(--c-primary)' }} /><h3>Templates</h3><a className="small right" href="/projects-hub/templates/">All templates</a></div>
    <div className="card-b row" style={{ gap: 8, flexWrap: 'wrap' }}><button className="btn" onClick={() => setM('save')}><I.Save size={14} />Save this setup as a template</button><button className="btn" onClick={() => setM('apply')}><I.Wand2 size={14} />Apply a template</button>
      <div className="small muted" style={{ flexBasis: '100%' }}>A template keeps charges, payment plans, amenities, Jantri basis, custom sections and document categories – never units, buyers or money.</div></div>
    {m && <Modal title={m === 'save' ? 'Save as template' : 'Apply a template'} onClose={() => { setM(''); setErr(null); }} footer={<><button className="btn" onClick={() => setM('')}>Cancel</button><button className="btn primary" onClick={async () => { setErr(null);
        try { if (m === 'save') { await post('/project-templates', { project_id: p.id, name: v.name, description: v.description || undefined }); toast('Template saved'); }
          else { const r = await post(`/projects-hub/${p.id}/apply-template`, { template: v.template }); toast(`Added: ${Object.entries(r.added).filter(([, n]) => n).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ') || 'nothing new'}`); reload(); }
          setM(''); } catch (e) { setErr(e); } }}><I.Check size={15} />{m === 'save' ? 'Save template' : 'Apply'}</button></>}>
      <ErrorBox e={err} />
      {m === 'save' ? <div className="form"><div className="fld full"><label>Template name</label><input value={v.name} onChange={e => setV({ ...v, name: e.target.value })} /></div><div className="fld full"><label>Description</label><input value={v.description} onChange={e => setV({ ...v, description: e.target.value })} placeholder="When to use it" /></div></div>
        : <><div className="fld"><label>Template</label><select value={v.template} onChange={e => setV({ ...v, template: e.target.value })}><option value="">Choose…</option>{(TL.data ?? []).map(t => <option key={t.key} value={t.key}>{t.name}{t.builtin ? ' (ready-made)' : ''}</option>)}</select></div>
          <p className="small muted">Only adds what this project does not have yet (same names are skipped). Nothing is deleted or changed.</p></>}</Modal>}</div>;
}

function Details({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project, can = d.edit_allowed; const toast = useToast(); const [b, setB] = useState<any>({}); const [err, setErr] = useState<any>(null);
  useEffect(() => setB({ name: p.name, code: p.code, crm_type: p.crm_type ?? '', status: p.status, rera_no: p.rera_no ?? '', for_sale: p.for_sale, total_units_planned: p.total_units_planned ?? '', land_details: p.land_details ?? '' }), [p]);
  const pf = p.profile ?? {};
  return <div className="grid" style={{ gap: 16 }}>
    <div className="card pc-sec"><div className="card-h"><I.ClipboardList size={16} /><h3>Basic details</h3>{can && <button className="btn sm primary right" onClick={async () => { try { await patch(`/projects-hub/${p.id}`, { ...b, crm_type: b.crm_type || undefined, total_units_planned: b.total_units_planned === '' ? undefined : Number(b.total_units_planned), land_details: b.land_details || undefined, rera_no: b.rera_no || undefined }); toast('Saved'); reload(); } catch (e) { setErr(e); } }}><I.Check size={14} />Save</button>}</div>
      <div className="card-b"><ErrorBox e={err} /><div className="form">
        <div className="fld"><label>Project name</label><input disabled={!can} value={b.name ?? ''} onChange={e => setB({ ...b, name: e.target.value })} /></div>
        <div className="fld"><label>Project code</label><input disabled={!can} value={b.code ?? ''} onChange={e => setB({ ...b, code: e.target.value })} /></div>
        <div className="fld"><label>Project type</label><select disabled={!can} value={b.crm_type} onChange={e => setB({ ...b, crm_type: e.target.value })}><option value="">—</option>{Object.entries(PTYPE).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></div>
        <div className="fld"><label>Status</label><select disabled={!can} value={b.status} onChange={e => setB({ ...b, status: e.target.value })}>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="fld"><label>RERA number</label><input disabled={!can} value={b.rera_no ?? ''} onChange={e => setB({ ...b, rera_no: e.target.value })} /></div>
        <div className="fld"><label>Total units planned</label><input disabled={!can} type="number" value={b.total_units_planned} onChange={e => setB({ ...b, total_units_planned: e.target.value })} /></div>
        <div className="fld full"><label>Land details</label><textarea disabled={!can} rows={2} value={b.land_details} onChange={e => setB({ ...b, land_details: e.target.value })} /></div>
        <label className="fld full row" style={{ gap: 8 }}><input type="checkbox" disabled={!can} checked={!!b.for_sale} onChange={e => setB({ ...b, for_sale: e.target.checked })} style={{ width: 'auto' }} />Open for sale (shows in Sales, inventory share, WhatsApp kit)</label></div></div></div>
    <SectionForm title="Project type details" icon={<I.Tags size={16} />} pid={p.id} section="details" value={pf.details} onSaved={reload} can={can} fields={[{ k: 'subtype', label: 'Sub-type', hint: 'e.g. G+4 tower, ground & first floor shops' }, { k: 'category', label: 'Category' }, { k: 'description', label: 'Short description', type: 'textarea' }]} />
    <SectionForm title="Dates" icon={<I.Calendar size={16} />} pid={p.id} section="dates" value={pf.dates} onSaved={reload} can={can} fields={[['launch', 'Launch date'], ['booking_start', 'Booking start'], ['construction_start', 'Construction start'], ['completion_expected', 'Expected completion'], ['possession_expected', 'Expected possession'], ['completion_actual', 'Actual completion'], ['possession_actual', 'Actual possession']].map(([k, l]) => ({ k, label: l, type: 'date' as const }))} />
    <SectionForm title="Location" icon={<I.MapPin size={16} />} pid={p.id} section="location" value={pf.location} onSaved={reload} can={can} extra={<div className="mt"><ProjectLocation p={p} canEdit={can} onSaved={reload} /></div>}
      fields={[{ k: 'address', label: 'Full address', full: true }, ...[['area', 'Area / village'], ['city', 'City'], ['district', 'District'], ['state', 'State'], ['pin', 'PIN code'], ['survey_no', 'Survey no.'], ['tp_no', 'TP no.'], ['fp_no', 'FP no.'], ['plot_no', 'Plot no.'], ['land_area', 'Land area'], ['development_area', 'Development area'], ['construction_area', 'Construction area'], ['saleable_area', 'Saleable area']].map(([k, l]) => ({ k, label: l }))]} />
    <SectionForm title="Structure" icon={<I.Layers size={16} />} pid={p.id} section="structure" value={pf.structure} onSaved={reload} can={can} fields={[['buildings', 'Buildings'], ['towers', 'Towers'], ['wings', 'Wings'], ['floors', 'Floors'], ['units', 'Units'], ['flats', 'Flats'], ['shops', 'Shops'], ['parking', 'Parking spaces']].map(([k, l]) => ({ k, label: l, type: 'number' as const }))} />
    <SectionForm title="Legal & RERA" icon={<I.ShieldCheck size={16} />} pid={p.id} section="legal" value={pf.legal} onSaved={reload} can={can} fields={[{ k: 'rera_valid_till', label: 'RERA valid till', type: 'date' }, { k: 'na_permission', label: 'NA permission no. / date' }, { k: 'building_permission', label: 'Building permission' }, { k: 'fire_noc', label: 'Fire NOC' }, { k: 'environment', label: 'Environment approval' }, { k: 'other', label: 'Other approvals', type: 'textarea' }]} />
  </div>;
}

function About({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const a = p.profile?.about ?? {}; const toast = useToast(); const [secs, setSecs] = useState<any[]>(a.sections ?? []);
  useEffect(() => setSecs(p.profile?.about?.sections ?? []), [p]);
  return <div className="grid" style={{ gap: 16 }}>
    <SectionForm title="About project" icon={<I.BookOpen size={16} />} pid={p.id} section="about" value={a} onSaved={reload} can={d.edit_allowed} fields={[{ k: 'intro', label: 'Introduction (short)', type: 'textarea' }, { k: 'description', label: 'Detailed description', type: 'textarea' }, { k: 'vision', label: 'Vision & concept', type: 'textarea' },
      { k: 'highlights', label: 'Highlights', type: 'lines' }, { k: 'usp', label: 'Unique selling points', type: 'lines' }, { k: 'location_advantages', label: 'Location advantages', type: 'lines' }, { k: 'specifications', label: 'Specifications', type: 'lines' }, { k: 'target', label: 'Target customers' }, { k: 'possession', label: 'Possession details' }]} />
    <div className="card"><div className="card-h"><I.Rows3 size={16} /><h3>More sections</h3>{d.edit_allowed && <><button className="btn sm right" onClick={() => setSecs([...secs, { title: 'New section', body: '', published: true }])}><I.Plus size={14} />Create section</button>
      <button className="btn sm primary" onClick={async () => { await patch(`/projects-hub/${p.id}`, { profile: { about: { ...(p.profile?.about ?? {}), sections: secs } } }); toast('Saved'); reload(); }}><I.Check size={14} />Save</button></>}</div>
      <div className="card-b">{secs.map((s, i) => <div key={i} className="pcc-row"><input value={s.title} onChange={e => setSecs(secs.map((x, j) => j === i ? { ...x, title: e.target.value } : x))} style={{ fontWeight: 700 }} />
        <textarea rows={3} value={s.body} onChange={e => setSecs(secs.map((x, j) => j === i ? { ...x, body: e.target.value } : x))} />
        <div className="row" style={{ gap: 8 }}><label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.published !== false} onChange={e => setSecs(secs.map((x, j) => j === i ? { ...x, published: e.target.checked } : x))} style={{ width: 'auto' }} />Published</label>
          <button className="btn sm" disabled={i === 0} onClick={() => { const n = [...secs]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setSecs(n); }}><I.ArrowUp size={13} /></button><button className="btn sm" onClick={() => setSecs(secs.filter((_, j) => j !== i))}><I.Trash2 size={13} /></button></div></div>)}
        {!secs.length && <div className="muted small">Add sections like “Lifestyle”, “Nearby facilities”, “Construction quality” – each can be published or hidden.</div>}</div></div>
  </div>;
}

function ProjectBy({ d, reload, go }: { d: any; reload: () => void; go: (t: string) => void }) {
  const p = d.project;
  return <div className="grid g2" style={{ alignItems: 'start' }}>
    <SectionForm title="Developer / builder" icon={<I.Landmark size={16} />} pid={p.id} section="developer" value={p.profile?.developer} onSaved={reload} can={d.edit_allowed}
      fields={[['name', 'Developer / builder name'], ['company', 'Company'], ['contact', 'Contact person'], ['phone', 'Phone'], ['email', 'Email'], ['website', 'Website'], ['registration', 'Company registration'], ['rera_promoter', 'RERA promoter details'], ['signatory', 'Authorised signatory']].map(([k, l]) => ({ k, label: l } as F)).concat([{ k: 'address', label: 'Address', type: 'textarea' }, { k: 'profile', label: 'Developer profile', type: 'textarea' }, { k: 'previous_projects', label: 'Previous projects', type: 'lines' }])} />
    <div className="grid" style={{ gap: 16 }}>
      <div className="card"><div className="card-h"><I.Users size={16} /><h3>Promoters, land owners & partners</h3>{d.jv_allowed && <button className="btn sm right" onClick={() => go('jv')}><I.Plus size={14} />Add</button>}</div>
        <div className="card-b">{d.partners.length ? d.partners.map((x: any) => <div key={x.id} className="pcc-person"><span className={`own-dot k-${x.kind}`} /><div><b>{x.name}</b><div className="small muted">{KIND[x.kind]}{x.company ? ` · ${x.company}` : ''}{x.phone ? ` · ${x.phone}` : ''}{!x.is_active ? ' · inactive' : ''}</div></div></div>)
          : <div className="muted small">{d.jv_allowed ? 'No partner yet – add land owners / builders in JV & ownership.' : 'Only Admin can see partners.'}</div>}</div></div>
      <div className="card"><div className="card-b small"><b>Managed in SDIHRMS by</b> Shree Deshik Infra<br /><b>Record created by</b> {p.created_by_name ?? '—'}{p.created_at ? ` on ${fmtDate(p.created_at)}` : ''}</div></div>
    </div>
  </div>;
}

/* ------------------------------------------------------------------ inventory with Jantri & ownership */
const KIND: Record<string, string> = { builder: 'Builder / developer', land_owner: 'Land owner', co_builder: 'Co-builder', investor: 'Investor', other: 'Other partner' };
const OWNK: Record<string, string> = { builder: 'Builder', land_owner: 'Land owner', partner: 'JV partner', joint: 'Joint', unallocated: 'Unallocated' };
const ST: Record<string, string> = { available: 'b-green', hold: 'b-amber', booked: 'b-red', sold: 'b-navy', blocked: 'plain' };
function Inventory({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const can = d.edit_allowed; const toast = useToast();
  const U = useLoad<any[]>(`/projects-hub/${p.id}/units`, [p.id]); const [sel, setSel] = useState<Set<number>>(new Set()); const [fs, setFs] = useState(''); const [fo, setFo] = useState(''); const [q, setQ] = useState('');
  const [bulk, setBulk] = useState<any>(null); const [gen, setGen] = useState(false); const [own, setOwn] = useState<any>(null); const [err, setErr] = useState<any>(null); const [ocr, setOcr] = useState(false); const [xl, setXl] = useState(false);
  const [jr, setJr] = useState<any>({ rate: p.profile?.jantri?.rate ?? '', basis: d.jantri.basis, round: p.profile?.jantri?.round ?? 1 });
  const rows = (U.data ?? []).filter(x => (!fs || x.status === fs) && (!fo || (fo === 'none' ? !x.owner_kind && !x.owner_partner_id : String(x.owner_partner_id ?? x.owner_kind) === fo)) && (!q || `${x.label} ${x.block ?? ''} ${x.config ?? ''} ${x.buyer_name ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const all = rows.length > 0 && rows.every(x => sel.has(x.id)); const tv = rows.reduce((a, x) => a + (x.agreement?.value ?? 0), 0);
  return <div className="grid" style={{ gap: 16 }}>
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card"><div className="card-h"><I.Calculator size={16} /><h3>Jantri / agreement value</h3>{can && <button className="btn sm primary right" onClick={async () => { try { await patch(`/projects-hub/${p.id}`, { profile: { jantri: { rate: jr.rate === '' ? null : Number(jr.rate), basis: jr.basis, round: Number(jr.round) || 1 } } }); toast('Jantri saved'); reload(); U.reload(); } catch (e) { setErr(e); } }}><I.Check size={14} />Save</button>}</div>
        <div className="card-b"><ErrorBox e={err} /><div className="form"><div className="fld"><label>Jantri rate (₹ / sq ft)</label><input disabled={!can} type="number" value={jr.rate} onChange={e => setJr({ ...jr, rate: e.target.value })} placeholder="2200" /></div>
          <div className="fld"><label>Area used</label><select disabled={!can} value={jr.basis} onChange={e => setJr({ ...jr, basis: e.target.value })}>{[['construction', 'Construction area (row house / villa)'], ['saleable', 'Saleable area (apartment)'], ['built_up', 'Built-up area'], ['carpet', 'Carpet area'], ['plot', 'Plot area']].map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></div>
          <div className="fld"><label>Round to</label><select disabled={!can} value={jr.round} onChange={e => setJr({ ...jr, round: e.target.value })}>{[1, 10, 100, 1000].map(n => <option key={n} value={n}>₹{n}</option>)}</select></div></div>
          <p className="small muted" style={{ marginBottom: 0 }}>Agreement value = area × Jantri rate. A unit's own Jantri rate (bulk edit) wins over the project rate. Example: 1,170 sq ft × ₹2,200 = ₹25,74,000.</p></div></div>
      <div className="card"><div className="card-b"><div className="pcc-money small-money">{[['Units', rows.length], ['Available', rows.filter(x => x.status === 'available').length], ['Booked / sold', rows.filter(x => ['booked', 'sold'].includes(x.status)).length], ['Agreement value', cr(tv)]].map(([l, v]) => <div key={l as string}><small>{l}</small><b>{v}</b></div>)}</div>
        <div className="row mt" style={{ gap: 6, flexWrap: 'wrap' }}>{can && <button className="btn sm primary" onClick={() => setGen(true)}><I.Wand2 size={14} />Unit generator</button>}{can && <><button className="btn sm" onClick={() => setXl(true)}><I.FileSpreadsheet size={14} />Smart Excel upload</button><button className="btn sm" onClick={() => setOcr(true)}><I.ScanText size={14} />Units from plan photo</button></>}<a className="btn sm" href={`/crm/units/?project=${p.id}`}><I.Table2 size={14} />Bulk edit sheet</a><button className="btn sm" onClick={() => download(`/crm/projects/${p.id}/units/template`, `${p.name} units template.xlsx`).catch(e => toast(e.message, true))}><I.FileDown size={14} />Excel template</button>
          <button className="btn sm" title="Change prices / status / areas in Excel and upload the same file again" onClick={() => download(`/crm/projects/${p.id}/units/template?with_units=1`, `${p.name} units (current).xlsx`).catch(e => toast(e.message, true))}><I.FileDown size={14} />Current units → Excel</button><a className="btn sm" href={`/crm/plans/?project=${p.id}`}><I.Box size={14} />2D / 3D plan</a></div></div></div>
    </div>
    <div className="card"><div className="card-b">
      <div className="row mb" style={{ gap: 6, flexWrap: 'wrap' }}><select value={fs} onChange={e => setFs(e.target.value)} style={{ width: 'auto' }}><option value="">All status</option>{Object.keys(ST).map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select>
        {d.jv_allowed && p.is_jv && <select value={fo} onChange={e => setFo(e.target.value)} style={{ width: 'auto' }}><option value="">All owners</option><option value="none">Unallocated</option><option value="builder">Builder</option><option value="land_owner">Land owner</option><option value="joint">Joint</option>{d.partners.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        <input placeholder="Search unit, type, buyer" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 220 }} />
        <span className="right small muted">{sel.size ? `${sel.size} selected` : 'Tick units to change many at once'}</span>
        {can && sel.size > 0 && <><button className="btn sm primary" onClick={() => setBulk({})}><I.PencilLine size={14} />Bulk update</button>{d.jv_allowed && p.is_jv && <button className="btn sm" onClick={() => setOwn({ kind: 'land_owner' })}><I.UserCheck size={14} />Assign owner</button>}</>}</div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map(x => x.id)))} /></th><th>Unit</th><th>Type</th><th className="num">Carpet</th><th className="num">Saleable</th><th className="num">Construction</th><th className="num">Jantri ₹/sq ft</th><th className="num">Agreement value</th><th>Status</th>{d.jv_allowed && p.is_jv && <th>Ownership</th>}</tr></thead><tbody>
        {rows.map(x => <tr key={x.id} onClick={() => { const s = new Set(sel); s.has(x.id) ? s.delete(x.id) : s.add(x.id); setSel(s); }} style={{ cursor: 'pointer' }}>
          <td><input type="checkbox" checked={sel.has(x.id)} readOnly /></td><td><b>{x.label}</b><div className="small muted">{[x.block, x.floor != null ? `Floor ${x.floor}` : null].filter(Boolean).join(' · ')}</div></td><td>{x.config ?? x.category ?? '—'}</td>
          <td className="num">{x.carpet_sqft ?? '—'}</td><td className="num">{x.saleable_sqft ?? x.area_sqft ?? '—'}</td><td className="num">{x.construction_sqft ?? '—'}</td><td className="num">{x.agreement?.rate ? <>{inr(x.agreement.rate)}{x.jantri_rate ? <sup title="Unit's own rate"> *</sup> : null}</> : '—'}</td>
          <td className="num">{x.agreement?.value ? <b>{inr(x.agreement.value)}</b> : <span className="small muted">{x.agreement?.area ? 'set Jantri rate' : 'area missing'}</span>}</td>
          <td><Badge c={ST[x.status]}>{x.status}</Badge>{x.buyer_name && <div className="small muted">{x.buyer_name}</div>}</td>
          {d.jv_allowed && p.is_jv && <td><OwnerBadge x={x} /></td>}</tr>)}
        {U.data && !rows.length && <tr><td colSpan={10} className="empty">No units yet. Make them with “Unit generator” or upload an Excel sheet.</td></tr>}</tbody></table></div></div></div>
    {bulk && <BulkUnits pid={p.id} ids={[...sel]} onClose={() => setBulk(null)} onDone={() => { setBulk(null); U.reload(); reload(); }} />}
    {ocr && <PlanOcr pid={p.id} ptype={p.crm_type} onClose={() => setOcr(false)} onDone={() => { setOcr(false); U.reload(); reload(); }} />}
    {gen && <UnitGenerator project={{ id: p.id, name: p.name, crm_type: p.crm_type }} onClose={() => setGen(false)} onDone={() => { setGen(false); U.reload(); reload(); }} />}
    {xl && <SmartExcelUpload projects={[{ id: p.id, name: p.name, crm_type: p.crm_type }]} onClose={() => setXl(false)} onDone={() => { setXl(false); U.reload(); reload(); }} />}
    {own && <AssignOwner d={d} ids={[...sel]} onClose={() => setOwn(null)} onDone={() => { setOwn(null); setSel(new Set()); U.reload(); }} />}
  </div>;
}
export function OwnerBadge({ x }: { x: any }) { const k = x.owner_partner_id ? (x.owner_partner_kind === 'builder' ? 'builder' : x.owner_partner_kind === 'land_owner' ? 'land_owner' : 'partner') : x.owner_kind ?? 'unallocated';
  return <span className={`own-badge k-${k}`} title={x.owner_note ?? ''}>{x.owner_name ?? OWNK[x.owner_kind ?? 'unallocated']}</span>; }
function BulkUnits({ pid, ids, onClose, onDone }: { pid: number; ids: number[]; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<any>({}); const [err, setErr] = useState<any>(null); const toast = useToast();
  const F: [string, string, string][] = [['construction_sqft', 'Construction area (sq ft)', 'number'], ['saleable_sqft', 'Saleable area (sq ft)', 'number'], ['carpet_sqft', 'Carpet area (sq ft)', 'number'], ['area_sqft', 'Plot / main area (sq ft)', 'number'], ['jantri_rate', 'Unit Jantri rate (₹/sq ft)', 'number'], ['category', 'Category (Flat, Shop, Row house …)', 'text'], ['config', 'Type (2 BHK …)', 'text'], ['block', 'Block / wing / tower', 'text'], ['floor', 'Floor', 'number']];
  return <Modal title={`Update ${ids.length} unit${ids.length > 1 ? 's' : ''}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={async () => { const set = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null).map(([k, x]) => [k, ['category', 'config', 'block'].includes(k) ? x : Number(x)])); try { const r = await post(`/projects-hub/${pid}/units/update`, { unit_ids: ids, set }); toast(`${r.updated} units updated`); onDone(); } catch (e) { setErr(e); } }}><I.Check size={15} />Update</button></>}>
    <p className="muted small" style={{ marginTop: 0 }}>Fill only what should change – empty boxes keep each unit's own value. Sales status and bookings are not touched.</p><ErrorBox e={err} />
    <div className="form">{F.map(([k, l, t]) => <div key={k} className="fld"><label>{l}</label><input type={t} value={v[k] ?? ''} onChange={e => setV({ ...v, [k]: e.target.value })} /></div>)}</div></Modal>;
}
function AssignOwner({ d, ids, onClose, onDone }: { d: any; ids: number[]; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<any>({ kind: 'land_owner', partner_id: '', deal_id: '', reason: '' }); const [err, setErr] = useState<any>(null); const toast = useToast(); const J = useLoad<any>(`/projects-hub/${d.project.id}/jv`);
  const ps = d.partners.filter((x: any) => x.is_active && (v.kind === 'partner' || v.kind === 'joint' ? true : x.kind === v.kind || (v.kind === 'builder' && x.kind === 'co_builder')));
  return <Modal title={`Assign owner · ${ids.length} unit${ids.length > 1 ? 's' : ''}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={async () => { try { const r = await post(`/projects-hub/${d.project.id}/ownership`, { unit_ids: ids, kind: v.kind, partner_id: v.partner_id || undefined, deal_id: v.deal_id || undefined, reason: v.reason || undefined }); toast(`${r.updated} units assigned`); onDone(); } catch (e) { setErr(e); } }}><I.Check size={15} />Assign</button></>}>
    <ErrorBox e={err} /><div className="own-pick">{Object.entries(OWNK).map(([k, l]) => <button key={k} className={`own-badge k-${k}${v.kind === k ? ' on' : ''}`} onClick={() => setV({ ...v, kind: k, partner_id: '' })}>{l}</button>)}</div>
    {v.kind !== 'unallocated' && <div className="form mt"><div className="fld"><label>Partner {v.kind === 'partner' ? '*' : '(optional)'}</label><select value={v.partner_id} onChange={e => setV({ ...v, partner_id: e.target.value })}><option value="">—</option>{ps.map((x: any) => <option key={x.id} value={x.id}>{x.name} · {KIND[x.kind]}</option>)}</select></div>
      <div className="fld"><label>JV deal</label><select value={v.deal_id} onChange={e => setV({ ...v, deal_id: e.target.value })}><option value="">—</option>{(J.data?.deals ?? []).filter((x: any) => x.status !== 'archived').map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
      <div className="fld full"><label>Reason / agreement reference</label><input value={v.reason} onChange={e => setV({ ...v, reason: e.target.value })} placeholder="As per JV agreement dated …" /></div></div>}
    <p className="small muted">Only ownership changes – sales status (available / booked …) stays. Every change is kept in the history.</p></Modal>;
}

/* ------------------------------------------------------------------ JV */
function Jv({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const can = d.edit_allowed; const toast = useToast(); const J = useLoad<any>(`/projects-hub/${p.id}/jv`, [p.id]);
  const [pe, setPe] = useState<any>(null); const [de, setDe] = useState<any>(null);
  const j = J.data; const pn = (id: number) => j?.partners.find((x: any) => x.id === id)?.name ?? '—';
  if (!p.is_jv) return <div className="card"><div className="card-b" style={{ textAlign: 'center', padding: 40 }}><I.Handshake size={34} style={{ color: 'var(--c-primary)' }} /><h3>This is not marked as a JV project</h3><p className="muted">Switch JV on to add land owners / builders, create the deal terms and assign each unit to its owner.</p>
    {can && <button className="btn primary" onClick={async () => { try { await patch(`/projects-hub/${p.id}`, { is_jv: true }); toast('JV switched on'); reload(); } catch (e: any) { toast(e.message, true); } }}>This is a JV project</button>}</div></div>;
  return <div className="grid" style={{ gap: 16 }}>
    <ErrorBox e={J.error} />
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card"><div className="card-h"><I.Users size={16} /><h3>JV partners</h3>{can && <button className="btn sm primary right" onClick={() => setPe({ kind: 'land_owner' })}><I.Plus size={14} />Add partner</button>}</div>
        <div className="card-b">{j?.partners.map((x: any) => <div key={x.id} className="pcc-person" style={{ opacity: x.is_active ? 1 : .55 }}><span className={`own-dot k-${x.kind}`} /><div style={{ flex: 1 }}><b>{x.name}</b><div className="small muted">{KIND[x.kind]}{x.company ? ` · ${x.company}` : ''}{x.phone ? ` · ${x.phone}` : ''}{!x.is_active ? ' · inactive' : ''}</div></div>{can && <button className="btn sm" onClick={() => setPe(x)}><I.Pencil size={13} /></button>}</div>)}
          {j && !j.partners.length && <div className="muted small">Add every land owner, builder, co-builder or investor of this project.</div>}</div></div>
      <div className="card"><div className="card-h"><I.PieChart size={16} /><h3>Who holds the inventory</h3><span className="small muted right">{j ? `${j.unallocated} of ${j.total} unallocated` : ''}</span></div>
        <div className="card-b">{j?.by_holder.map((g: any) => <div key={g.key} className="hold-row"><OwnerBadge x={{ owner_partner_id: g.partner_id, owner_kind: g.kind, owner_name: g.partner_id ? pn(g.partner_id) : null, owner_partner_kind: j.partners.find((x: any) => x.id === g.partner_id)?.kind }} />
          <div className="bar" style={{ flex: 1, height: 10 }}><i style={{ width: `${g.units / (j.total || 1) * 100}%`, background: 'var(--c-primary)' }} /></div><span className="small"><b>{g.units}</b> units · {g.available} free · {cr(g.value)}</span></div>)}</div></div>
    </div>
    <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}><button className="btn" onClick={() => download(`/projects-hub/${p.id}/jv-report?format=xlsx`, `JV-report-${p.code}.xlsx`).catch((e: any) => toast(e.message, true))}><I.FileSpreadsheet size={15} />JV report Excel</button><a className="btn" href={`/projects-hub/jv-report/?id=${p.id}`}><I.Printer size={15} />JV report PDF</a></div>
    <div className="card"><div className="card-h"><I.FileSignature size={16} /><h3>JV deals</h3><span className="small muted">Create the deal exactly as signed – nothing is fixed</span>{can && <button className="btn sm primary right" onClick={() => setDe({ basis: 'units', status: 'draft', shares: [] })}><I.Plus size={14} />Create deal</button>}</div>
      <div className="card-b">{j?.deals.map((dl: any) => { const al = j.allocation.find((a: any) => a.deal_id === dl.id);
        return <div key={dl.id} className="deal"><div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><b>{dl.name}</b>{dl.ref_no && <span className="small muted">{dl.ref_no}</span>}<Badge s={dl.status === 'active' ? 'active' : dl.status === 'draft' ? 'draft' : 'cancelled'}>{dl.status}</Badge><span className="small muted">basis: {dl.basis}</span>
          {can && <span className="right row" style={{ gap: 6 }}><button className="btn sm" onClick={() => setDe(dl)}><I.Pencil size={13} />Edit</button><button className="btn sm" onClick={async () => { await post(`/projects-hub/deals/${dl.id}/duplicate`); J.reload(); }}><I.Copy size={13} />Duplicate</button></span>}</div>
          {al?.shares.map((s: any) => <div key={s.partner_id} className="share-row"><span>{pn(s.partner_id)}</span><div className="share-bars"><div><i style={{ width: `${s.contract_pct}%` }} /><em>Agreement {s.contract_pct}%</em></div><div className="act"><i style={{ width: `${Math.min(100, s.actual_pct)}%` }} /><em>Allocated {s.actual_pct}%</em></div></div>
            <b style={{ color: Math.abs(s.variance) > 0.5 ? 'var(--c-warning)' : 'var(--c-success)' }}>{s.variance > 0 ? '+' : ''}{s.variance}%</b></div>)}
          {dl.terms && <p className="small muted" style={{ marginBottom: 0 }}>{dl.terms}</p>}</div>; })}
        {j && !j.deals.length && <div className="muted small">No deal yet. Example: “Land owner 40% / Builder 60% by units” – or any other basis (area, value, revenue, manual).</div>}
        <p className="small muted" style={{ marginBottom: 0 }}>Allocated % is worked out from the units actually assigned (Inventory → tick units → Assign owner). The system never moves units by itself to match the agreement.</p></div></div>
    <div className="card"><div className="card-h"><I.History size={16} /><h3>Ownership changes</h3></div><div className="card-b"><div className="tbl-wrap"><table className="tbl"><thead><tr><th>When</th><th>Unit</th><th>From</th><th>To</th><th>Reason</th><th>By</th></tr></thead><tbody>
      {j?.history.map((h: any) => <tr key={h.id}><td className="small">{fmtDT(h.at)}</td><td><b>{h.label}</b></td><td>{h.old_name ?? OWNK[h.old_kind ?? 'unallocated']}</td><td>{h.new_name ?? OWNK[h.new_kind ?? 'unallocated']}</td><td className="small">{h.reason ?? '—'}</td><td className="small">{h.by_name}</td></tr>)}
      {j && !j.history.length && <tr><td colSpan={6} className="muted">No changes yet.</td></tr>}</tbody></table></div></div></div>
    {pe && <PartnerForm pid={p.id} v0={pe} onClose={() => setPe(null)} onDone={() => { setPe(null); J.reload(); reload(); }} />}
    {de && <DealForm pid={p.id} v0={de} partners={j?.partners ?? []} onClose={() => setDe(null)} onDone={() => { setDe(null); J.reload(); }} />}
  </div>;
}
function PartnerForm({ pid, v0, onClose, onDone }: { pid: number; v0: any; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<any>({ ...v0 }); const [err, setErr] = useState<any>(null);
  const body = () => Object.fromEntries(['name', 'company', 'kind', 'phone', 'email', 'address', 'pan', 'gst', 'note', 'is_active'].filter(k => v[k] !== undefined && v[k] !== '').map(k => [k, v[k]]));
  return <Modal title={v0.id ? 'Edit partner' : 'Add partner'} onClose={onClose} footer={<>{v0.id && <button className="btn" style={{ marginRight: 'auto' }} onClick={async () => { try { await post(`/projects-hub/partners/${v0.id}/remove`); onDone(); } catch (e) { setErr(e); } }}><I.Trash2 size={14} />Remove</button>}<button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={async () => { try { v0.id ? await patch(`/projects-hub/partners/${v0.id}`, body()) : await post(`/projects-hub/${pid}/partners`, body()); onDone(); } catch (e) { setErr(e); } }}><I.Check size={15} />Save</button></>}>
    <ErrorBox e={err} /><div className="own-pick">{Object.entries(KIND).map(([k, l]) => <button key={k} className={`own-badge k-${k}${v.kind === k ? ' on' : ''}`} onClick={() => setV({ ...v, kind: k })}>{l}</button>)}</div>
    <div className="form mt">{[['name', 'Name *'], ['company', 'Company'], ['phone', 'Phone'], ['email', 'Email'], ['pan', 'PAN'], ['gst', 'GST']].map(([k, l]) => <div key={k} className="fld"><label>{l}</label><input value={v[k] ?? ''} onChange={e => setV({ ...v, [k]: e.target.value })} /></div>)}
      <div className="fld full"><label>Address</label><input value={v.address ?? ''} onChange={e => setV({ ...v, address: e.target.value })} /></div><div className="fld full"><label>Agreement details / note</label><textarea rows={2} value={v.note ?? ''} onChange={e => setV({ ...v, note: e.target.value })} /></div></div></Modal>;
}
function DealForm({ pid, v0, partners, onClose, onDone }: { pid: number; v0: any; partners: any[]; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<any>({ ...v0, shares: [...(v0.shares ?? [])], agreement_date: v0.agreement_date?.slice?.(0, 10) ?? '', effective_date: v0.effective_date?.slice?.(0, 10) ?? '' }); const [err, setErr] = useState<any>(null);
  const tot = v.shares.reduce((a: number, s: any) => a + (Number(s.pct) || 0), 0);
  const body = () => ({ name: v.name, ref_no: v.ref_no || undefined, basis: v.basis, agreement_date: v.agreement_date || undefined, effective_date: v.effective_date || undefined, applies: v.applies || undefined, terms: v.terms || undefined, status: v.status, shares: v.shares.filter((s: any) => s.partner_id).map((s: any) => ({ partner_id: Number(s.partner_id), pct: Number(s.pct) || 0 })) });
  return <Modal size="lg" title={v0.id ? 'Edit JV deal' : 'Create JV deal'} onClose={onClose} footer={<><span className="small" style={{ marginRight: 'auto', color: Math.abs(tot - 100) < 0.001 ? 'var(--c-success)' : 'var(--c-warning)' }}>Shares total {tot}%</span><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={async () => { try { v0.id ? await patch(`/projects-hub/deals/${v0.id}`, body()) : await post(`/projects-hub/${pid}/deals`, body()); onDone(); } catch (e) { setErr(e); } }}><I.Check size={15} />Save deal</button></>}>
    <ErrorBox e={err} /><div className="form">
      <div className="fld"><label>Deal name *</label><input value={v.name ?? ''} onChange={e => setV({ ...v, name: e.target.value })} placeholder="Main JV agreement" /></div><div className="fld"><label>Reference no.</label><input value={v.ref_no ?? ''} onChange={e => setV({ ...v, ref_no: e.target.value })} /></div>
      <div className="fld"><label>Sharing basis</label><select value={v.basis} onChange={e => setV({ ...v, basis: e.target.value })}>{[['units', 'Unit count'], ['carpet', 'Carpet area'], ['saleable', 'Saleable area'], ['construction', 'Construction area'], ['plot', 'Plot area'], ['value', 'Agreement value'], ['revenue', 'Revenue (bookings)'], ['manual', 'Manual allocation only']].map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></div>
      <div className="fld"><label>Status</label><select value={v.status} onChange={e => setV({ ...v, status: e.target.value })}><option value="draft">Draft</option><option value="active">Active (signed)</option><option value="archived">Archived</option></select></div>
      <div className="fld"><label>Agreement date</label><input type="date" value={v.agreement_date} onChange={e => setV({ ...v, agreement_date: e.target.value })} /></div><div className="fld"><label>Effective date</label><input type="date" value={v.effective_date} onChange={e => setV({ ...v, effective_date: e.target.value })} /></div></div>
    <h3 className="mt">Shares</h3>{v.shares.map((s: any, i: number) => <div key={i} className="row mb" style={{ gap: 8 }}><select value={s.partner_id ?? ''} onChange={e => setV({ ...v, shares: v.shares.map((x: any, j: number) => j === i ? { ...x, partner_id: e.target.value } : x) })}><option value="">Partner…</option>{partners.filter(x => x.is_active).map(x => <option key={x.id} value={x.id}>{x.name} · {KIND[x.kind]}</option>)}</select>
      <input type="number" value={s.pct ?? ''} onChange={e => setV({ ...v, shares: v.shares.map((x: any, j: number) => j === i ? { ...x, pct: e.target.value } : x) })} placeholder="%" style={{ maxWidth: 110 }} /><button className="btn sm" onClick={() => setV({ ...v, shares: v.shares.filter((_: any, j: number) => j !== i) })}><I.X size={13} /></button></div>)}
    <button className="btn sm" onClick={() => setV({ ...v, shares: [...v.shares, { partner_id: '', pct: '' }] })}><I.Plus size={13} />Add share</button>
    <div className="form mt"><div className="fld full"><label>Applies to (floors, wings, unit types … as in the agreement)</label><input value={v.applies ?? ''} onChange={e => setV({ ...v, applies: e.target.value })} placeholder="e.g. Ground & first floor shops; all 2 BHK flats" /></div>
      <div className="fld full"><label>Sharing conditions / special terms</label><textarea rows={3} value={v.terms ?? ''} onChange={e => setV({ ...v, terms: e.target.value })} /></div></div></Modal>;
}

/* ------------------------------------------------------------------ charges (engine) */
function Charges({ d }: { d: any }) { return <ChargeEditor pid={d.project.id} can={d.edit_allowed} jantriBasis={d.jantri.basis} />; }

/* ------------------------------------------------------------------ payment plans */
function Plans({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const toast = useToast(); const [nw, setNw] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const tot = (nw?.stages ?? []).reduce((a: number, s: any) => a + (Number(s.pct) || 0), 0);
  return <div className="grid" style={{ gap: 16 }}>
    <div className="card"><div className="card-h"><I.CalendarClock size={16} /><h3>Payment plans for {p.name}</h3>{d.edit_allowed && <button className="btn sm primary right" onClick={() => setNw({ name: '', stages: [{ name: 'Booking amount', pct: 10, when: 'booking' }, { name: 'Agreement', pct: 20, when: 'days', days: 30 }, { name: 'Possession', pct: 70, when: 'stage' }] })}><I.Plus size={14} />Create payment plan</button>}</div>
      <div className="card-b pcc-plans">{d.plans.map((pl: any) => <div key={pl.id} className="pcc-plan"><div className="row"><b>{pl.name}</b><span className={`badge ${pl.project_id ? 'b-orange' : 'plain'} right`}>{pl.project_id ? 'This project' : 'All projects'}</span></div>
        {(pl.stages ?? []).map((s: any, i: number) => <div key={i} className="pcc-stage"><span>{s.name}</span><span className="small muted">{s.when === 'booking' ? 'at booking' : s.when === 'days' ? `${s.days} days after booking` : 'on construction stage'}</span><b>{s.pct}%</b></div>)}</div>)}</div></div>
    {nw && <Modal size="lg" title="Create payment plan" onClose={() => setNw(null)} footer={<><span className="small" style={{ marginRight: 'auto', color: Math.abs(tot - 100) < 0.01 ? 'var(--c-success)' : 'var(--c-warning)' }}>Total {tot}%</span><button className="btn" onClick={() => setNw(null)}>Cancel</button>
        <button className="btn primary" onClick={async () => { try { await post('/crm/plans', { name: nw.name, project_id: p.id, stages: nw.stages.map((s: any) => ({ name: s.name, pct: Number(s.pct), when: s.when, ...(s.when === 'days' ? { days: Number(s.days) || 30 } : {}) })) }); toast('Plan created – offered in bookings of this project'); setNw(null); reload(); } catch (e) { setErr(e); } }}><I.Check size={15} />Save plan</button></>}>
      <ErrorBox e={err} /><div className="fld"><label>Plan name</label><input value={nw.name} onChange={e => setNw({ ...nw, name: e.target.value })} placeholder="20:80 villa plan" /></div>
      {nw.stages.map((s: any, i: number) => <div key={i} className="row mt" style={{ gap: 6, flexWrap: 'wrap' }}><input value={s.name} onChange={e => setNw({ ...nw, stages: nw.stages.map((x: any, j: number) => j === i ? { ...x, name: e.target.value } : x) })} style={{ flex: 2, minWidth: 140 }} />
        <input type="number" value={s.pct} onChange={e => setNw({ ...nw, stages: nw.stages.map((x: any, j: number) => j === i ? { ...x, pct: e.target.value } : x) })} style={{ maxWidth: 80 }} />%
        <select value={s.when} onChange={e => setNw({ ...nw, stages: nw.stages.map((x: any, j: number) => j === i ? { ...x, when: e.target.value } : x) })} style={{ maxWidth: 190 }}><option value="booking">At booking</option><option value="days">Days after booking</option><option value="stage">On construction stage</option></select>
        {s.when === 'days' && <input type="number" value={s.days ?? 30} onChange={e => setNw({ ...nw, stages: nw.stages.map((x: any, j: number) => j === i ? { ...x, days: e.target.value } : x) })} style={{ maxWidth: 80 }} />}
        <button className="btn sm" onClick={() => setNw({ ...nw, stages: nw.stages.filter((_: any, j: number) => j !== i) })}><I.X size={13} /></button></div>)}
      <button className="btn sm mt" onClick={() => setNw({ ...nw, stages: [...nw.stages, { name: 'Instalment', pct: 0, when: 'stage' }] })}><I.Plus size={13} />Add instalment</button>
      <p className="small muted">“On construction stage”: raised for every buyer when that stage is marked done in Construction. Saved bookings keep their own schedule.</p></Modal>}
  </div>;
}

/* ------------------------------------------------------------------ amenities */
function Amenities({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const toast = useToast(); const can = d.edit_allowed;
  const [rows, setRows] = useState<any[]>([]); const [nm, setNm] = useState('');
  useEffect(() => setRows((p.sale_info?.amenities ?? []).map((a: any) => typeof a === 'string' ? { name: a } : a)), [p]);
  const SUG = ['Club house', 'Swimming pool', 'Banquet hall', 'Garden', 'Open party lawn', 'Gym', 'Temple', 'Children play area', '24×7 security', 'CCTV', 'Covered parking', 'Jogging track', 'Indoor games', 'Power backup', 'Lift', 'Fire safety', 'Rain-water harvesting', 'Solar lights'];
  return <div className="card"><div className="card-h"><I.Trees size={16} /><h3>Amenities</h3><span className="small muted">Shown in WhatsApp shares, brochures and the website</span>{can && <button className="btn sm primary right" onClick={async () => { await patch(`/projects-hub/${p.id}`, { amenities: rows }); toast('Amenities saved'); reload(); }}><I.Check size={14} />Save</button>}</div>
    <div className="card-b">{can && <div className="row mb" style={{ gap: 6 }}><input value={nm} onChange={e => setNm(e.target.value)} placeholder="Create amenity, e.g. Yoga deck" onKeyDown={e => { if (e.key === 'Enter' && nm.trim()) { setRows([...rows, { name: nm.trim(), status: 'planned' }]); setNm(''); } }} style={{ maxWidth: 320 }} /><button className="btn" onClick={() => { if (nm.trim()) { setRows([...rows, { name: nm.trim(), status: 'planned' }]); setNm(''); } }}><I.Plus size={14} />Add</button></div>}
      <div className="amen-grid">{rows.map((a, i) => <div key={i} className="amen"><I.Sparkles size={16} /><b>{a.name}</b><select disabled={!can} value={a.status ?? 'planned'} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, status: e.target.value } : x))}><option value="planned">Planned</option><option value="in_progress">Under construction</option><option value="done">Ready</option></select>
        <label className="small row" style={{ gap: 4 }}><input type="checkbox" disabled={!can} checked={a.published !== false} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, published: e.target.checked } : x))} style={{ width: 'auto' }} />Show</label>{can && <button className="btn sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}><I.X size={13} /></button>}</div>)}</div>
      {can && <><div className="small muted mt">Quick add</div><div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{SUG.filter(s => !rows.some(r => r.name.toLowerCase() === s.toLowerCase())).map(s => <button key={s} className="btn sm" onClick={() => setRows([...rows, { name: s, status: 'planned' }])}><I.Plus size={12} />{s}</button>)}</div></>}</div></div>;
}

/* ------------------------------------------------------------------ documents & media */
function Docs({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const can = d.edit_allowed; const toast = useToast(); const [cat, setCat] = useState(''); const [up, setUp] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const cats = useMemo(() => [...new Set([...d.doc_categories, ...d.docs.map((x: any) => x.category)])], [d]);
  const list = d.docs.filter((x: any) => !cat || x.category === cat);
  const isImg = (x: any) => /^image\//.test(x.mime_type ?? ''); const isVid = (x: any) => x.mime_type === 'video/mp4' || /youtu|vimeo|drive\.google|\.mp4/i.test(x.url ?? '');
  return <div className="grid" style={{ gap: 16 }}>
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><button className={`chip-btn${!cat ? ' on' : ''}`} onClick={() => setCat('')}>All <b>{d.docs.length}</b></button>{cats.filter(c => d.docs.some((x: any) => x.category === c)).map(c => <button key={c} className={`chip-btn${cat === c ? ' on' : ''}`} onClick={() => setCat(c)}>{c} <b>{d.docs.filter((x: any) => x.category === c).length}</b></button>)}
      {can && <button className="btn primary right" onClick={() => setUp({ category: cat || 'Brochure', title: '', url: '', file: null, use_as: '', newCat: '' })}><I.Upload size={15} />Upload / add link</button>}</div>
    <div className="doc-grid">{list.map((x: any) => <div key={x.id} className={`doc${x.published ? '' : ' off'}`}>
      <a className="doc-prev" href={x.file_id ? fileUrl(x.file_id) : x.url} target="_blank" rel="noreferrer">{x.file_id && isImg(x) ? <img src={fileUrl(x.file_id)} alt="" loading="lazy" /> : <span>{isVid(x) ? <I.PlayCircle size={34} /> : x.mime_type === 'application/pdf' ? <I.FileText size={34} /> : <I.Link2 size={34} />}</span>}</a>
      <div className="doc-b"><b title={x.title}>{x.title}</b><div className="small muted">{x.category} · {fmtDate(x.created_at)}{x.size_bytes ? ` · ${(x.size_bytes / 1048576).toFixed(1)} MB` : ''}</div>
        {can && <div className="row" style={{ gap: 4, marginTop: 6, flexWrap: 'wrap' }}><button className="btn sm" onClick={async () => { await patch(`/projects-hub/docs/${x.id}`, { published: !x.published }); reload(); }}>{x.published ? <><I.Eye size={12} />Shown</> : <><I.EyeOff size={12} />Hidden</>}</button>
          {x.file_id && <select className="btn sm" value="" onChange={async e => { if (!e.target.value) return; try { await post(`/projects-hub/docs/${x.id}/use`, { slot: e.target.value }); toast('Set as project ' + e.target.value); reload(); } catch (er: any) { toast(er.message, true); } }} style={{ width: 'auto' }}><option value="">Use as…</option><option value="logo">Logo</option><option value="cover">Cover</option><option value="plan">Layout plan</option><option value="brochure">Brochure</option></select>}
          <button className="btn sm" onClick={async () => { if (!confirm(`Remove “${x.title}”?`)) return; await post(`/projects-hub/docs/${x.id}/remove`); reload(); }}><I.Trash2 size={12} /></button></div>}</div></div>)}
      {!list.length && <div className="card empty" style={{ gridColumn: '1/-1' }}>Nothing here yet. Upload brochures, plans, approvals, photos and videos – or paste a YouTube / Drive link.</div>}</div>
    {up && <Modal title="Upload to the project library" onClose={() => setUp(null)} footer={<><button className="btn" onClick={() => setUp(null)}>Cancel</button><button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); setErr(null);
        try { const category = up.category === '__new' ? up.newCat.trim() : up.category; if (up.file) await upload(`/projects-hub/${p.id}/docs`, up.file, { category, title: up.title, use_as: up.use_as || undefined }); else { const f = new FormData(); f.append('category', category); f.append('title', up.title); f.append('url', up.url); await api(`/projects-hub/${p.id}/docs`, { form: f }); }
          toast('Added to the library'); setUp(null); reload(); } catch (e) { setErr(e); } finally { setBusy(false); } }}><I.Check size={15} />Save</button></>}>
      <ErrorBox e={err} /><div className="form">
        <div className="fld"><label>Category</label><select value={up.category} onChange={e => setUp({ ...up, category: e.target.value })}>{cats.map(c => <option key={c}>{c}</option>)}<option value="__new">+ Create new category…</option></select></div>
        {up.category === '__new' ? <div className="fld"><label>New category name</label><input value={up.newCat} onChange={e => setUp({ ...up, newCat: e.target.value })} placeholder="Gas connection papers" /></div> : <div className="fld"><label>Title</label><input value={up.title} onChange={e => setUp({ ...up, title: e.target.value })} placeholder="File name is used if empty" /></div>}
        <div className="fld full"><label>File (PDF, JPG, PNG, MP4 – up to 40 MB)</label><input type="file" accept="application/pdf,image/*,video/mp4" onChange={e => setUp({ ...up, file: e.target.files?.[0] ?? null })} /></div>
        <div className="fld full"><label>…or a link (YouTube, Drive, 3D tour)</label><input value={up.url} disabled={!!up.file} onChange={e => setUp({ ...up, url: e.target.value })} placeholder="https://" /></div>
        {up.file && <div className="fld full"><label>Also use it as</label><select value={up.use_as} onChange={e => setUp({ ...up, use_as: e.target.value })}><option value="">— (only keep in the library)</option><option value="brochure">Project brochure (PDF)</option><option value="plan">Layout / master plan (image)</option><option value="cover">Cover image</option><option value="logo">Project logo</option></select></div>}</div></Modal>}
  </div>;
}

/* ------------------------------------------------------------------ construction, sales, custom */
function Construction({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const toast = useToast(); const [pc, setPc] = useState<number>(p.progress_pct ?? 0);
  return <div className="grid" style={{ gap: 16 }}>
    <div className="card"><div className="card-h"><I.HardHat size={16} /><h3>Overall progress</h3><a className="btn sm right" href="/construction/">Open construction module</a></div><div className="card-b">
      <div className="row" style={{ gap: 12 }}><input type="range" min={0} max={100} value={pc} disabled={!d.edit_allowed} onChange={e => setPc(Number(e.target.value))} style={{ flex: 1 }} /><b style={{ fontSize: 22, minWidth: 60 }}>{pc}%</b>
        {d.edit_allowed && pc !== p.progress_pct && <button className="btn sm primary" onClick={async () => { await patch(`/projects-hub/${p.id}`, { progress_pct: pc }); toast('Progress saved'); reload(); }}>Save</button>}</div>
      <div className="small muted">Shown to buyers in their app and on the project dashboard.</div></div></div>
    <div className="card"><div className="card-b"><StagesAndUpdates projectId={p.id} /></div></div>
  </div>;
}
function Sales({ d }: { d: any }) {
  const p = d.project, k = d.kpis;
  return <div className="grid" style={{ gap: 16 }}>
    <div className="pcc-money">{[['Leads', k.leads], ['Open leads', k.open_leads], ['Site visits', k.visits], ['Bookings', k.bookings], ['Booking value', cr(k.booking_value)], ['Collected', cr(k.received)]].map(([l, v]) => <div key={l as string}><small>{l}</small><b>{v}</b></div>)}</div>
    <div className="card"><div className="card-b pcc-qa">{[['Leads of this project', I.Contact, `/crm/leads/?project_id=${p.id}`], ['Bookings', I.BadgeCheck, `/crm/bookings/?project=${p.id}`], ['Collections', I.IndianRupee, '/crm/collections/'], ['Inventory & booking', I.LayoutGrid, `/crm/inventory/?project=${p.id}`], ['WhatsApp kit', I.MessageCircle, '/crm/whatsapp/'], ['Targets & incentives', I.Target, '/crm/targets/'], ['Brokers', I.Handshake, '/crm/partners/'], ['Sales reports', I.BarChart3, '/crm/reports/']].map(([l, Ic, h]: any) => <a key={l} href={h}><Ic size={18} />{l}</a>)}</div></div>
  </div>;
}
function Custom({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const toast = useToast(); const can = d.edit_allowed; const [secs, setSecs] = useState<any[]>([]);
  useEffect(() => setSecs(p.profile?.custom_sections ?? []), [p]);
  const setF = (i: number, j: number, ch: any) => setSecs(secs.map((s, a) => a === i ? { ...s, fields: s.fields.map((f: any, b: number) => b === j ? { ...f, ...ch } : f) } : s));
  return <div className="grid" style={{ gap: 16 }}>
    <div className="row" style={{ gap: 8 }}><p className="muted" style={{ margin: 0 }}>Make your own sections and fields for anything this project needs – no developer required.</p>
      {can && <><button className="btn right" onClick={() => setSecs([...secs, { title: 'New section', fields: [{ label: 'Field', type: 'text', value: '' }] }])}><I.Plus size={15} />Create section</button><button className="btn primary" onClick={async () => { await patch(`/projects-hub/${p.id}`, { profile: { custom_sections: secs } }); toast('Custom sections saved'); reload(); }}><I.Check size={15} />Save</button></>}</div>
    {secs.map((s, i) => <div key={i} className="card"><div className="card-h"><I.LayoutTemplate size={16} /><input value={s.title} disabled={!can} onChange={e => setSecs(secs.map((x, a) => a === i ? { ...x, title: e.target.value } : x))} style={{ fontWeight: 700, maxWidth: 320 }} />
      {can && <span className="right row" style={{ gap: 6 }}><button className="btn sm" onClick={() => setSecs(secs.map((x, a) => a === i ? { ...x, fields: [...x.fields, { label: 'New field', type: 'text', value: '' }] } : x))}><I.Plus size={13} />Add field</button><button className="btn sm" onClick={() => setSecs(secs.filter((_, a) => a !== i))}><I.Trash2 size={13} /></button></span>}</div>
      <div className="card-b">{s.fields.map((f: any, j: number) => <div key={j} className="cf-row">{can && <><input value={f.label} onChange={e => setF(i, j, { label: e.target.value })} style={{ maxWidth: 200 }} />
        <select value={f.type} onChange={e => setF(i, j, { type: e.target.value })} style={{ maxWidth: 140 }}>{[['text', 'Text'], ['number', 'Number'], ['currency', '₹ Amount'], ['percent', 'Percent'], ['date', 'Date'], ['dropdown', 'Dropdown'], ['checkbox', 'Yes / no'], ['link', 'Link']].map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></>}
        {!can && <b style={{ minWidth: 160 }}>{f.label}</b>}
        {f.type === 'checkbox' ? <input type="checkbox" disabled={!can} checked={!!f.value} onChange={e => setF(i, j, { value: e.target.checked })} style={{ width: 'auto' }} />
          : f.type === 'dropdown' ? <><select disabled={!can} value={f.value ?? ''} onChange={e => setF(i, j, { value: e.target.value })}><option value="">—</option>{String(f.options ?? '').split(',').map((o: string) => o.trim()).filter(Boolean).map((o: string) => <option key={o}>{o}</option>)}</select>{can && <input value={f.options ?? ''} placeholder="Options, comma separated" onChange={e => setF(i, j, { options: e.target.value })} />}</>
          : <input disabled={!can} type={['number', 'currency', 'percent'].includes(f.type) ? 'number' : f.type === 'date' ? 'date' : 'text'} value={f.value ?? ''} onChange={e => setF(i, j, { value: e.target.value })} />}
        {can && <button className="btn sm" onClick={() => setSecs(secs.map((x, a) => a === i ? { ...x, fields: x.fields.filter((_: any, b: number) => b !== j) } : x))}><I.X size={13} /></button>}</div>)}</div></div>)}
    {!secs.length && <div className="card empty">No custom section yet. Examples: “Gas & electricity connections”, “Society formation”, “Bank approvals”.</div>}
  </div>;
}
