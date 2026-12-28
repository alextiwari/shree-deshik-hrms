'use client';
import { ReactNode, useEffect, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { DataTable } from '@/components/DataTable';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { InventoryShareModal } from '@/components/InventoryShare';
import { api, get, post, patch, put, upload, inr, fmtDate, fmtDT, apiBase, fileUrl } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { SourceManager } from '@/components/Campaigns';
import { CustomerEdit, PossessionPanel } from '@/components/CrmCustomers';
import { SampleBtn } from '@/components/Sample';
import { QuotationModal, shareOnWhatsApp } from '@/components/Quotes';
import { BookingFormPanel, TemplatePick } from '@/components/BookingForm';
import { LoginShare, PartnerDetail, PostSales, StagesAndUpdates } from '@/components/Crm2';
import { CallBtns, MicBtn, WaSend } from '@/components/CallBtns';
import { ProjectLocation } from '@/components/ProjectLocation';
import { BookingEditor, fromPlan, PaymentsEditor, StagesEditor, toApi, type Pay, type Stage } from '@/components/BookingEdit';
import { AddCheque, ChequeList, PayDetails, useAccounts } from '@/components/Payments';
import { BookingExtras } from '@/components/BookingExtras';
import { BookingStages, NumCards, OpenItems, openItems } from '@/components/EasyView';

/* ============================================================ helpers */
export const ST_LABEL: Record<string, string> = { new: 'New', very_interested: 'Very interested', warm: 'Warm', cold: 'Cold', in_followup: 'In follow-up', ready_to_visit: 'Ready to visit', visit_done: 'Visit done', negotiation: 'Negotiation', booked: 'Booked', lost: 'Lost',
  scheduled: 'Scheduled', done_good: 'Visit done – good client', not_interested: 'Not interested', cancelled: 'Cancelled', available: 'Available', hold: 'Hold', sold: 'Sold (registry)', blocked: 'Blocked' };
const ST_C: Record<string, string> = { new: 'b-blue', very_interested: 'b-orange', warm: 'b-amber', cold: 'plain', in_followup: 'b-amber', ready_to_visit: 'b-green', visit_done: 'b-green', negotiation: 'b-navy', booked: 'b-green', lost: 'b-red',
  scheduled: 'plain', done_good: 'b-green', not_interested: 'b-red', cancelled: 'plain', available: 'b-green', hold: 'b-amber', sold: 'plain', blocked: 'b-red' };
export const St = ({ s }: { s: string }) => <Badge c={ST_C[s] ?? ''}>{ST_LABEL[s] ?? s}</Badge>;
export const Score = ({ v }: { v: number }) => <span className={`crm-score ${v >= 75 ? 'hot' : v >= 50 ? 'warm' : ''}`} title="Lead score – higher means more likely to buy">{v}</span>;
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(1)} L` : inr(x); };
const localDT = (d = new Date(Date.now() + 864e5)) => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 6e4); return z.toISOString().slice(0, 16); };
const iso = (v: string) => v ? new Date(v).toISOString() : undefined;
const PT: Record<string, [string, string]> = { plot: ['Plot', '📍'], row_house: ['Row House', '🏘'], apartment: ['Apartment', '🏢'], mixed: ['Residential + Commercial', '🏙'], commercial: ['Commercial / shops', '🏬'], industrial: ['Industrial', '🏭'], farm_land: ['Farm-Land', '🌄'] };
const tel = (p: string) => `tel:+91${p}`; const wa = (p: string, t = '') => `https://wa.me/91${p}${t ? '?text=' + encodeURIComponent(t) : ''}`;
export function useMeta() { return useLoad<any>('/crm/meta'); }
const BUDGETS: [number, string][] = [[1000000, '10 Lacs'], [2000000, '20 Lacs'], [3000000, '30 Lacs'], [4000000, '40 Lacs'], [5000000, '50 Lacs'], [7500000, '75 Lacs'], [10000000, '1 Cr+']];
const INTEREST = ['PLOT', 'VILLA', 'ROW HOUSE', '2BHK', '3BHK', '4BHK', 'SHOP', 'INDUSTRIAL'];
function Chips({ opts, value, onChange }: { opts: [any, string][]; value: any; onChange: (v: any) => void }) {
  return <div className="crm-chips">{opts.map(([v, l]) => <button type="button" key={String(v)} className={value === v ? 'on' : ''} onClick={() => onChange(value === v ? null : v)}>{l}</button>)}</div>;
}
function Fld({ label, req, err, children, full }: { label: string; req?: boolean; err?: boolean; children: ReactNode; full?: boolean }) {
  return <div className={`fld${full ? ' full' : ''}${err ? ' crm-err' : ''}`}><label>{label}{req && <b style={{ color: 'var(--c-danger)' }}> *</b>}</label>{children}</div>;
}
const fieldErr = (e: any, k: string) => !!e?.errors?.some((x: string) => x.startsWith(k + ' '));

/* ============================================================ lead detail */
export function LeadModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged?: () => void }) {
  const meta = useMeta(); const L = useLoad<any>(`/crm/leads/${id}`); const toast = useToast(); const [mode, setMode] = useState<'' | 'fu' | 'call' | 'visit' | 'book'>(''); const [f, setF] = useState<any>({}); const [err, setErr] = useState<any>(null); const [quote, setQuote] = useState(false); const [waOpen, setWaOpen] = useState(false);
  const l = L.data; const m = meta.data;
  const done = (msg: string) => { toast(msg); setMode(''); setF({}); setErr(null); L.reload(); onChanged?.(); };
  const run = async (fn: () => Promise<any>, msg: string) => { try { await fn(); done(msg); } catch (e) { setErr(e); } };
  if (!l || !m) return <Modal title="Lead" onClose={onClose}><div className="empty">Loading…</div></Modal>;
  return <Modal size="xl" title={<span className="row" style={{ gap: 10 }}>{l.name} <St s={l.status} /> <Score v={l.score} /></span>} onClose={onClose}>
    <div className="row wrap" style={{ gap: 6, marginBottom: 12 }}>
      <a className="btn sm" href={tel(l.phone)} onClick={() => setMode('call')}><I.Phone size={14} />Call {l.phone}</a>
      <button className="btn sm wa-btn" onClick={() => setWaOpen(true)}><WaIcon size={14} />WhatsApp · brochure</button>
      <button className="btn sm" onClick={() => { setMode('fu'); setF({ status: l.status === 'new' ? 'in_followup' : l.status, next: localDT() }); }}><I.RotateCw size={14} />Follow-up done</button>
      <button className="btn sm" onClick={() => { setMode('visit'); setF({ status: 'scheduled', at: localDT(), project_id: l.project_id }); }}><I.MapPin size={14} />Site visit</button>
      {!l.do_not_call && !['booked', 'lost'].includes(l.status) && <button className="btn sm" onClick={() => run(() => post(`/crm/leads/${id}/ai-call`), 'AI will call this customer')}><I.Bot size={14} />AI call</button>}
      <button className="btn sm" aria-pressed={!!l.do_not_call} onClick={() => run(() => put(`/crm/leads/${id}/do-not-call`, { on: !l.do_not_call }), 'Saved')}><I.PhoneOff size={14} />{l.do_not_call ? 'Allow automatic calls' : 'Stop automatic calls'}</button>
      {l.status !== 'booked' && <button className="btn sm" onClick={() => setQuote(true)}><I.FileSignature size={14} />Quotation</button>}
      {m.me.bookings && l.status !== 'booked' && <button className="btn sm primary" onClick={() => setMode('book')}><I.BadgeCheck size={14} />Book unit</button>}
    </div>
    {quote && <QuotationModal lead={l} onClose={() => setQuote(false)} onDone={() => L.reload()} />}
    <ErrorBox e={err} />
    {mode === 'fu' && <div className="card card-in mb"><div className="form">
      <Fld label="Status" req><select value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>{m.statuses.filter((s: string) => s !== 'booked').map((s: string) => <option key={s} value={s}>{ST_LABEL[s]}</option>)}</select></Fld>
      {f.status !== 'lost' ? <Fld label="Next follow-up" req><input type="datetime-local" value={f.next} onChange={e => setF({ ...f, next: e.target.value })} /></Fld> : <Fld label="Why lost"><input value={f.lost ?? ''} onChange={e => setF({ ...f, lost: e.target.value })} /></Fld>}
      <Fld label="What did the customer say?" req full><div className="row" style={{ gap: 6, alignItems: 'flex-start' }}><textarea style={{ flex: 1 }} value={f.remark ?? ''} onChange={e => setF({ ...f, remark: e.target.value })} /><MicBtn onText={t => setF((x: any) => ({ ...x, remark: `${x.remark ? x.remark + ' ' : ''}${t}` }))} /></div></Fld></div>
      <div className="row mt"><button className="btn primary" onClick={() => run(() => post(`/crm/leads/${id}/followup`, { status: f.status, remark: f.remark, next_followup_at: f.status === 'lost' ? undefined : iso(f.next), lost_reason: f.lost }), 'Follow-up saved – reminder set')}>Save</button><button className="btn" onClick={() => setMode('')}>Cancel</button></div></div>}
    {mode === 'call' && <div className="card card-in mb"><b>How did the call go?</b><div className="crm-dispo mt">{[['interested', '✅ Interested'], ['callback', '⏰ Call back'], ['connected', '💬 Talked'], ['not_reachable', '📵 Not reachable'], ['not_interested', '✖ Not interested'], ['wrong_number', '☒ Wrong number']].map(([k, t]) =>
      <button key={k} onClick={() => run(() => post(`/crm/leads/${id}/call`, { outcome: k, duration_sec: Number(f.min || 0) * 60, note: f.note, next_followup_at: k === 'callback' ? iso(f.next || localDT()) : undefined }), 'Call saved')}>{t}</button>)}</div>
      <div className="form mt"><Fld label="Minutes talked"><input type="number" min={0} value={f.min ?? ''} onChange={e => setF({ ...f, min: e.target.value })} /></Fld><Fld label="Call back at"><input type="datetime-local" value={f.next ?? localDT()} onChange={e => setF({ ...f, next: e.target.value })} /></Fld><Fld label="Note" full><input value={f.note ?? ''} onChange={e => setF({ ...f, note: e.target.value })} /></Fld></div></div>}
    {mode === 'visit' && <div className="card card-in mb"><div className="form">
      <Fld label="Project" req><select value={f.project_id ?? ''} onChange={e => setF({ ...f, project_id: Number(e.target.value) || null })}><option value="">—</option>{m.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Fld>
      <Fld label="Visit" req><select value={f.status} onChange={e => setF({ ...f, status: e.target.value })}><option value="scheduled">Schedule a visit</option>{m.visit_statuses.filter((s: string) => !['scheduled', 'cancelled'].includes(s)).map((s: string) => <option key={s} value={s}>Visited – {ST_LABEL[s]}</option>)}</select></Fld>
      <Fld label={f.status === 'scheduled' ? 'Visit date & time' : 'Next follow-up'} req><input type="datetime-local" value={f.at} onChange={e => setF({ ...f, at: e.target.value })} /></Fld>
      <Fld label="Remark" req><input value={f.remark ?? ''} onChange={e => setF({ ...f, remark: e.target.value })} /></Fld></div>
      <div className="row mt"><button className="btn primary" onClick={() => run(() => post('/crm/visits', { lead_id: id, project_id: f.project_id, status: f.status, remark: f.remark || (f.status === 'scheduled' ? 'Visit fixed' : ''), visit_at: f.status === 'scheduled' ? iso(f.at) : undefined, next_followup_at: iso(f.at) }), 'Site visit saved')}>Save</button><button className="btn" onClick={() => setMode('')}>Cancel</button></div></div>}
    {mode === 'book' && <BookModal lead={l} onClose={() => setMode('')} onDone={() => done('Booked 🎉')} />}
    <div className="grid g2">
      <div className="card card-in"><h3 style={{ marginTop: 0 }}>Details</h3>
        {[['Mobile', <a key="p" href={tel(l.phone)}>{l.phone}</a>], ['Email', l.email], ['Project', l.project], ['Interested in', l.interest], ['Budget', l.budget ? cr(l.budget) : null], ['Source', l.source + (l.partner ? ` · ${l.partner}` : '')], ['City', l.city], ['Profession', l.profession], ['Next follow-up', l.next_followup_at ? fmtDT(l.next_followup_at) : '—'], ['Created', fmtDT(l.created_at)], ...Object.entries(l.details ?? {}).filter(([k]) => DL[k] && k !== 'next_followup_at').map(([k, x]: any) => [DL[k], k === 'budget_max' ? cr(x) : x === true ? 'Yes' : x === false ? 'No' : String(x)])].map(([k, v]: any) => <div key={k} className="kv"><span className="muted">{k}</span><b>{v || '—'}</b></div>)}
        <div className="kv"><span className="muted">Status</span><select value={l.status} disabled={l.status === 'booked'} onChange={e => run(() => patch(`/crm/leads/${id}`, { status: e.target.value }), 'Status updated')}>{m.statuses.filter((s: string) => s !== 'booked' || l.status === 'booked').map((s: string) => <option key={s} value={s}>{ST_LABEL[s]}</option>)}</select></div>
        <div className="kv"><span className="muted">Assigned to</span>{m.me.all ? <select value={l.owner_user_id ?? ''} onChange={e => run(() => patch(`/crm/leads/${id}`, { owner_user_id: Number(e.target.value) || null }), 'Lead re-assigned')}><option value="">—</option>{m.staff.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : <b>{l.owner_name ?? '—'}</b>}</div>
        {l.bookings?.map((b: any) => <div key={b.id} className="kv"><span className="muted">Booking #{b.id}</span><b>{b.project} · {b.unit} <St s={b.status === 'active' ? 'booked' : 'cancelled'} /></b></div>)}
      </div>
      {!!l.touches?.length && <div className="card card-in"><h3 style={{ marginTop: 0 }}>Where this lead came from</h3>{l.campaign && <div className="small mb">Campaign: <b>{l.campaign.name}</b> <span className="muted">{l.campaign.code}</span></div>}
        <div className="crm-tl">{l.touches.map((t: any) => <div key={t.id}><b>{fmtDT(t.at)}</b> · {t.source}{t.first ? ' · first enquiry' : ' · enquired again'}{t.campaign && <div className="small muted">{t.campaign}{t.placement ? ` · ${t.placement}` : ''}</div>}</div>)}</div></div>}
      <div className="card card-in"><h3 style={{ marginTop: 0 }}>History</h3><div className="crm-tl">{l.history.map((h: any) => <div key={h.id}><b>{fmtDT(h.at)}</b> · <span className="muted">{h.by_name ?? 'System'}</span><div>{h.text}</div></div>)}</div>
        <NoteBox onSave={t => run(() => post(`/crm/leads/${id}/note`, { text: t }), 'Note added')} /></div>
    </div>
    {l.visits?.length > 0 && <div className="card card-in mt"><h3 style={{ marginTop: 0 }}>Site visits</h3>{l.visits.map((v: any) => <div key={v.id} className="kv"><span>{fmtDT(v.visit_at)} · {v.project ?? ''} · {v.by_name}<br /><span className="muted small">{v.remark}</span></span><St s={v.status} /></div>)}</div>}
    {waOpen && <WaSend leadId={id} name={l.name} onClose={() => setWaOpen(false)} onSent={what => { post(`/crm/leads/${id}/note`, { text: `WhatsApp sent: ${what || 'message'}` }).catch(() => {}); }} />}
  </Modal>;
}
function NoteBox({ onSave }: { onSave: (t: string) => void }) { const [t, setT] = useState(''); return <div className="row mt"><input style={{ flex: 1 }} placeholder="Add a note…" value={t} onChange={e => setT(e.target.value)} /><button className="btn sm" disabled={!t.trim()} onClick={() => { onSave(t.trim()); setT(''); }}>Add</button></div>; }

/* ============================================================ new lead / site visit form */
const DL: Record<string, string> = { whatsapp: 'WhatsApp', alt_phone: 'Alternate mobile', company: 'Company / business', income: 'Monthly income', anniversary: 'Anniversary', property_type: 'Property type', config: 'Configuration', size_sqft: 'Size wanted (sq ft)', budget_max: 'Budget up to', purpose: 'Purpose', possession: 'Possession needed', loan: 'Home loan', facing: 'Facing / floor', family: 'Family members', campaign: 'Campaign', referred_by: 'Referred by', interest_level: 'Interest', priority: 'Priority', consent: 'WhatsApp / SMS updates', location_pref: 'Preferred location' };
const PROFS = ['Salaried', 'Business', 'Professional (doctor, CA…)', 'NRI', 'Retired', 'Other'];
const INCOMES = ['Below ₹50k', '₹50k – 1 L', '₹1 – 2 L', '₹2 – 5 L', 'Above ₹5 L'];
const PTYPES_F = ['Plot', 'Row house / villa', 'Apartment / flat', 'Shop / office', 'Industrial plot / shed'];
const CFGS = ['1 BHK', '2 BHK', '3 BHK', '4 BHK / villa', 'Plot', 'Shop', 'Shed'];
const CAMPS = ['Facebook ad', 'Instagram ad', 'Google ad', 'Website form', 'Property expo', 'Hoarding / QR', 'Newspaper', 'Referral'];
/** Full New Lead form: everything the customer tells you, in four parts. Only name, mobile and source are required. */
export function NewLead({ onClose, onDone }: { onClose: () => void; onDone: (l: any) => void }) {
  const meta = useMeta(); const [v, setV] = useState<any>({ source: 'Walk-in' }); const [d, setD] = useState<any>({ interest_level: 'Warm', priority: 'Normal', consent: true }); const [err, setErr] = useState<any>(null); const [dup, setDup] = useState<any>(null); const [busy, setBusy] = useState(false); const m = meta.data;
  useEffect(() => { const p = String(v.phone ?? '').replace(/\D/g, ''); if (p.length >= 10) get(`/crm/check-phone?phone=${p}`).then(r => setDup(r.exists ? r.lead : null)).catch(() => {}); else setDup(null); }, [v.phone]);
  const sv = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value }); const sd = (k: string) => (e: any) => setD({ ...d, [k]: e.target.value });
  const chip = (k: string, opts: string[]) => <Chips opts={opts.map(x => [x, x])} value={d[k]} onChange={x => setD({ ...d, [k]: x ?? undefined })} />;
  const local: string[] = []; const ph = String(v.phone ?? '').replace(/\D/g, '');
  if (!String(v.name ?? '').trim()) local.push('name'); if (ph.length !== 10) local.push('phone'); if (d.whatsapp && String(d.whatsapp).replace(/\D/g, '').length !== 10) local.push('whatsapp'); if (d.alt_phone && String(d.alt_phone).replace(/\D/g, '').length !== 10) local.push('alt_phone');
  if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) local.push('email'); if (d.budget_max && v.budget && Number(d.budget_max) < Number(v.budget)) local.push('budget_max');
  const [tried, setTried] = useState(false); const bad = (k: string) => (tried && local.includes(k)) || fieldErr(err, k);
  const all = ['name', 'phone', 'email', 'city', 'address', 'profession', 'dob', 'project_id', 'budget'].filter(k => v[k]).length + Object.keys(d).filter(k => d[k] !== '' && d[k] != null).length; const pct = Math.min(100, Math.round(all / 22 * 100));
  const save = async (more: boolean) => {
    setTried(true); if (local.length || dup) { setErr({ message: dup ? 'This mobile is already a lead' : `Please fix the ${local.length} field(s) marked in red` }); return; }
    setBusy(true); setErr(null);
    try { const det: any = { ...d }; if (det.next_followup_at) det.next_followup_at = iso(det.next_followup_at); if (det.budget_max) det.budget_max = Number(det.budget_max) * 1e5; if (det.size_sqft) det.size_sqft = Number(det.size_sqft); if (det.family) det.family = Number(det.family);
      const l = await post('/crm/leads', { ...v, budget: v.budget ? Number(v.budget) * 1e5 : undefined, interest: d.config, note: d.remark, details: det });
      if (more) { setV({ source: v.source }); setD({ interest_level: 'Warm', priority: 'Normal', consent: true }); setTried(false); } onDone(more ? { ...l, _more: true } : l);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return <Modal size="xl" title="New lead" onClose={onClose} footer={<><span className="muted small" style={{ marginRight: 'auto' }}>Fields with * are needed – fill the rest when you know it.</span><button className="btn" disabled={busy} onClick={() => save(true)}>Save & add another</button><button className="btn primary" disabled={busy} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save lead'}</button></>}>
    <ErrorBox e={err} />{dup && <div className="warn">This mobile is already lead #{dup.id} – <b>{dup.name}</b> ({dup.owner_name ?? 'not assigned'})</div>}
    {m && <div className="nl-grid"><div>
      <div className="nl-sec"><h4><span>👤</span>1. Customer details</h4><div className="form f3">
        <Fld label="Full name" req err={bad('name')}><input value={v.name ?? ''} onChange={sv('name')} placeholder="e.g. Hetal Shah" /></Fld>
        <Fld label="Mobile" req err={bad('phone') || !!dup}><input inputMode="numeric" maxLength={14} value={v.phone ?? ''} onChange={sv('phone')} placeholder="10-digit mobile" /></Fld>
        <Fld label="WhatsApp number" err={bad('whatsapp')}><input inputMode="numeric" value={d.whatsapp ?? ''} onChange={sd('whatsapp')} placeholder="Empty = same as mobile" /></Fld>
        <Fld label="Alternate mobile" err={bad('alt_phone')}><input inputMode="numeric" value={d.alt_phone ?? ''} onChange={sd('alt_phone')} /></Fld>
        <Fld label="Email" err={bad('email')}><input type="email" value={v.email ?? ''} onChange={sv('email')} /></Fld>
        <Fld label="City / area"><input value={v.city ?? ''} onChange={sv('city')} placeholder="e.g. Vapi, Chala" /></Fld>
        <Fld label="Current address" full><input value={v.address ?? ''} onChange={sv('address')} /></Fld>
        <Fld label="Profession"><select value={v.profession ?? ''} onChange={sv('profession')}><option value="">Select…</option>{PROFS.map(x => <option key={x}>{x}</option>)}</select></Fld>
        <Fld label="Company / business"><input value={d.company ?? ''} onChange={sd('company')} /></Fld>
        <Fld label="Monthly income"><select value={d.income ?? ''} onChange={sd('income')}><option value="">Select…</option>{INCOMES.map(x => <option key={x}>{x}</option>)}</select></Fld>
        <Fld label="Date of birth"><input type="date" value={v.dob ?? ''} onChange={sv('dob')} /></Fld>
        <Fld label="Anniversary"><input type="date" value={d.anniversary ?? ''} onChange={sd('anniversary')} /></Fld></div></div>
      <div className="nl-sec"><h4><span>🏠</span>2. Requirement</h4><div className="form f3">
        <Fld label="Project"><select value={v.project_id ?? ''} onChange={e => setV({ ...v, project_id: Number(e.target.value) || undefined })}><option value="">Select…</option>{m.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Fld>
        <Fld label="Property type"><select value={d.property_type ?? ''} onChange={sd('property_type')}><option value="">Select…</option>{PTYPES_F.map(x => <option key={x}>{x}</option>)}</select></Fld>
        <Fld label="Configuration"><select value={d.config ?? ''} onChange={sd('config')}><option value="">Select…</option>{(m?.masters?.interest?.length ? m.masters.interest : CFGS).map((x: string) => <option key={x}>{x}</option>)}</select></Fld>
        <Fld label="Budget from (₹ lakh)"><input type="number" min={0} value={v.budget ?? ''} onChange={sv('budget')} placeholder="e.g. 35" /></Fld>
        <Fld label="Budget up to (₹ lakh)" err={bad('budget_max')}><input type="number" min={0} value={d.budget_max ?? ''} onChange={sd('budget_max')} placeholder="e.g. 50" /></Fld>
        <Fld label="Size wanted (sq ft)"><input type="number" min={0} value={d.size_sqft ?? ''} onChange={sd('size_sqft')} /></Fld>
        <Fld label="Purpose">{chip('purpose', ['Own use', 'Investment', 'Both'])}</Fld>
        <Fld label="Possession needed">{chip('possession', ['Ready', '6 months', '1 year', 'Any time'])}</Fld>
        <Fld label="Home loan needed?">{chip('loan', ['Yes', 'No', 'Not sure'])}</Fld>
        <Fld label="Preferred facing / floor"><input list="m-facing" value={d.facing ?? ''} onChange={sd('facing')} placeholder="e.g. East facing, 2nd floor" /><datalist id="m-facing">{(m?.masters?.facing ?? []).map((x: string) => <option key={x} value={x} />)}</datalist></Fld>
        <Fld label="Preferred location"><input list="m-locality" value={d.location_pref ?? ''} onChange={sd('location_pref')} /><datalist id="m-locality">{[...(m?.masters?.locality ?? []), ...(m?.masters?.sublocality ?? []), ...(m?.masters?.street ?? [])].map((x: string) => <option key={x} value={x} />)}</datalist></Fld>
        <Fld label="Family members"><input type="number" min={0} value={d.family ?? ''} onChange={sd('family')} /></Fld></div></div>
      <div className="nl-sec"><h4><span>📣</span>3. Source</h4><div className="form f3">
        <Fld label="Lead source" req><select value={v.source} onChange={sv('source')}>{m.sources.map((x: string) => <option key={x}>{x}</option>)}</select></Fld>
        <Fld label="Campaign"><select value={d.campaign ?? ''} onChange={sd('campaign')}><option value="">Select…</option>{CAMPS.map(x => <option key={x}>{x}</option>)}</select></Fld>
        {v.source === 'Channel partner' && <Fld label="Channel partner"><select value={v.partner_id ?? ''} onChange={e => setV({ ...v, partner_id: Number(e.target.value) || undefined })}><option value="">Select…</option>{m.partners.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Fld>}
        {v.source === 'Reference' && <Fld label="Referred by (name + mobile)"><input value={d.referred_by ?? ''} onChange={sd('referred_by')} /></Fld>}</div></div>
      <div className="nl-sec"><h4><span>🎧</span>4. Pre-Sales</h4><div className="form f3">
        <Fld label="Interest level">{chip('interest_level', ['Hot', 'Warm', 'Cold'])}</Fld>
        <Fld label="Priority">{chip('priority', ['High', 'Normal', 'Low'])}</Fld>
        {m.me.all ? <Fld label="Assign to"><select value={v.owner_user_id ?? ''} onChange={e => setV({ ...v, owner_user_id: Number(e.target.value) || undefined })}><option value="">Automatic (round-robin)</option>{m.staff.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Fld> : <span />}
        <Fld label="Next follow-up"><input type="datetime-local" value={d.next_followup_at ?? ''} onChange={sd('next_followup_at')} /></Fld>
        <Fld label="First remark – what did the customer say?" full><div className="row" style={{ gap: 6, alignItems: 'flex-start' }}><textarea style={{ flex: 1 }} value={d.remark ?? ''} onChange={sd('remark')} /><MicBtn onText={t => setD((x: any) => ({ ...x, remark: `${x.remark ? x.remark + ' ' : ''}${t}` }))} /></div></Fld>
        <label className="nl-chk full"><input type="checkbox" checked={!!d.consent} onChange={e => setD({ ...d, consent: e.target.checked })} /> Customer agreed to get WhatsApp / SMS updates</label></div></div>
    </div>
    <aside className="nl-side"><div className="card"><b>{v.name || 'New customer'}</b><div className="muted small">{v.phone || 'mobile'} · {m.projects.find((p: any) => p.id === v.project_id)?.name ?? 'project'}</div>
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 12 }}><span className="small"><b>Profile complete</b></span><b className="small">{pct}%</b></div><div className="nl-bar"><i style={{ width: pct + '%' }} /></div>
      <div className="small" style={{ marginTop: 14, fontWeight: 700 }}>On save, this happens by itself</div>
      <ol className="nl-steps"><li>One customer record for every department</li><li>Lead goes to {v.owner_user_id ? m.staff.find((x: any) => x.id === v.owner_user_id)?.name : 'the next salesperson (round-robin)'}</li><li>Follow-up reminder {d.next_followup_at ? 'at ' + fmtDT(iso(d.next_followup_at)) : 'set'}</li><li>{d.consent ? 'Customer may get WhatsApp updates' : 'No WhatsApp updates (no consent)'}</li></ol></div></aside></div>}
  </Modal>;
}

export function VisitForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const meta = useMeta(); const m = meta.data; const { me } = useApp(); const [v, setV] = useState<any>({ status: 'done_good', next: localDT(), by_user: me?.user_id }); const [err, setErr] = useState<any>(null); const [q, setQ] = useState(''); const [list, setList] = useState<any[]>([]);
  useEffect(() => { const t = setTimeout(() => get(`/crm/leads?tab=open&limit=30${q ? '&q=' + encodeURIComponent(q) : ''}`).then(setList).catch(() => {}), 250); return () => clearTimeout(t); }, [q]);
  const pickLead = (l: any) => { setV({ ...v, lead_id: l.id, name: l.name, phone: l.phone, project_id: l.project_id ?? v.project_id, source: l.source, budget: l.budget ?? v.budget, interest: l.interest ?? v.interest }); setQ(''); };
  const save = async () => { try { await post('/crm/visits', { lead_id: v.lead_id, name: v.name, phone: v.phone, email: v.email, dob: v.dob, profession: v.profession, address: v.address, project_id: v.project_id, budget: v.budget, interest: v.interest, source: v.source, by_user: v.by_user, status: v.status, remark: v.remark, next_followup_at: iso(v.next) }); onDone(); } catch (e) { setErr(e); } };
  const e = (k: string) => fieldErr(err, k);
  return <Modal size="lg" title="Add New Site Visit" onClose={onClose} footer={<button className="btn primary" onClick={save}>Submit</button>}>
    {err && <div className="err">{err.errors?.length ? `Please fill the ${err.errors.length} field(s) marked in red` : err.message}</div>}
    {m && <><div className="fld"><label>Select lead</label>{v.lead_id ? <div className="row"><b>#{v.lead_id} – {v.name} – {v.phone}</b><button className="btn sm ghost" onClick={() => setV({ status: v.status, next: v.next, by_user: v.by_user })}>Change</button></div>
      : <><input placeholder="Search name / mobile / lead no. – or fill a new customer below" value={q} onChange={x => setQ(x.target.value)} />{q && <div className="crm-pick">{list.slice(0, 8).map(l => <div key={l.id} onClick={() => pickLead(l)}>{l.id}-{l.name}-{l.phone} <span className="muted small">{ST_LABEL[l.status]}</span></div>)}{!list.length && <div className="muted">Not found</div>}</div>}</>}</div>
      <div className="crm-sect">Customer details</div>
      <div className="form"><Fld label="Full name" req err={e('name')}><input disabled={!!v.lead_id} value={v.name ?? ''} onChange={x => setV({ ...v, name: x.target.value })} /></Fld>
        <Fld label="Mobile number" req err={e('phone')}><input disabled={!!v.lead_id} inputMode="numeric" value={v.phone ?? ''} onChange={x => setV({ ...v, phone: x.target.value })} /></Fld>
        <Fld label="Date of birth"><input type="date" value={v.dob ?? ''} onChange={x => setV({ ...v, dob: x.target.value })} /></Fld><Fld label="Profession"><input value={v.profession ?? ''} onChange={x => setV({ ...v, profession: x.target.value })} /></Fld>
        <Fld label="Email"><input type="email" value={v.email ?? ''} onChange={x => setV({ ...v, email: x.target.value })} /></Fld><Fld label="Address"><input value={v.address ?? ''} onChange={x => setV({ ...v, address: x.target.value })} /></Fld></div>
      <div className="crm-sect">Requirements</div>
      <div className="form"><Fld label="Project" req err={e('project_id')} full><select value={v.project_id ?? ''} onChange={x => setV({ ...v, project_id: Number(x.target.value) || undefined })}><option value="">Select project</option>{m.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Fld>
        <Fld label="Budget up to" full><Chips opts={BUDGETS} value={v.budget} onChange={x => setV({ ...v, budget: x ?? undefined })} /></Fld><Fld label="Interested in" full><Chips opts={(m?.masters?.interest?.length ? m.masters.interest : INTEREST).map((x: string) => [x, x])} value={v.interest} onChange={x => setV({ ...v, interest: x ?? undefined })} /></Fld></div>
      <div className="crm-sect">Other details</div>
      <div className="form"><Fld label="Visited by" req><select value={v.by_user ?? ''} onChange={x => setV({ ...v, by_user: Number(x.target.value) || undefined })}>{m.staff.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}{!m.staff.some((s: any) => s.id === me?.user_id) && <option value={me?.user_id}>Me</option>}</select></Fld>
        <Fld label="Source" req err={e('source')}><select disabled={!!v.lead_id} value={v.source ?? ''} onChange={x => setV({ ...v, source: x.target.value || undefined })}><option value="">Please select source</option>{m.sources.map((s: string) => <option key={s}>{s}</option>)}</select></Fld>
        <Fld label="Follow-up status" req err={e('status')}><select value={v.status} onChange={x => setV({ ...v, status: x.target.value })}>{m.visit_statuses.filter((s: string) => s !== 'cancelled').map((s: string) => <option key={s} value={s}>{ST_LABEL[s]}</option>)}</select></Fld>
        <Fld label="Next follow-up date" req err={e('next_followup_at')}><input type="datetime-local" value={v.next} onChange={x => setV({ ...v, next: x.target.value })} /></Fld>
        <Fld label="Remark" req err={e('remark')} full><textarea value={v.remark ?? ''} onChange={x => setV({ ...v, remark: x.target.value })} /></Fld></div></>}
  </Modal>;
}

/* ============================================================ booking & receipt */
export function BookModal({ lead, unit, onClose, onDone }: { lead?: any; unit?: any; onClose: () => void; onDone: () => void }) {
  const meta = useMeta(); const m = meta.data; const [pid, setPid] = useState<number | null>(unit?.project_id ?? lead?.project_id ?? null); const units = useLoad<any[]>(pid ? `/crm/projects/${pid}/units` : null, [pid]);
  const plans = useLoad<any[]>(pid ? `/crm/plans?project_id=${pid}` : '/crm/plans', [pid]); const [done, setDone] = useState<any>(null);
  const today = new Date().toISOString().slice(0, 10);
  const [v, setV] = useState<any>({ unit_id: unit?.id, lead_id: lead?.id, buyer_name: lead?.name ?? '', phone: lead?.phone ?? '', discount: 0, create_login: true, plan_id: '', agreement_value: '', booked_on: today }); const [err, setErr] = useState<any>(null);
  const [own, setOwn] = useState(false); const [st, setSt] = useState<Stage[]>([]); const [pays, setPays] = useState<Pay[]>([{ paid_on: today, amount: '', mode: 'RTGS' }]); const [busy, setBusy] = useState(false);
  const u = units.data?.find(x => x.id === v.unit_id); const price = Number(v.price || u?.rate || 0); const net = Math.max(0, price - Number(v.discount || 0));
  const plan = plans.data?.find(x => x.id === Number(v.plan_id)) ?? plans.data?.[0];
  const goOwn = () => { setOwn(true); if (!st.length) setSt(plan ? fromPlan(plan) : [{ stage: 'Booking amount', by: 'pct', value: 10, when: 'booking' }, { stage: 'Balance', by: 'pct', value: 90, when: 'stage' }]); };
  const save = async () => { setErr(null); setBusy(true);
    try { const payments = pays.filter(p => Number(p.amount) > 0).map(p => ({ ...p, amount: Number(p.amount) }));
      const r = await post('/crm/bookings', { ...v, price: v.price || undefined, discount: Number(v.discount) || 0, partner_id: v.partner_id || undefined, loan_bank: v.loan_bank || undefined, agreement_value: v.agreement_value === '' ? undefined : Number(v.agreement_value),
        plan_id: own ? undefined : (Number(v.plan_id) || plan?.id), custom_stages: own ? toApi(st) : undefined, custom_plan_name: own ? v.custom_plan_name : undefined, payments });
      if (r.login?.temporary_password || r.login?.error) setDone(r.login); else onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return <Modal size="lg" title="New booking" onClose={onClose} footer={<><span className="small muted" style={{ marginRight: 'auto' }}>Deal value <b>{inr(net)}</b>{pays.some(p => Number(p.amount) > 0) && <> · received <b>{inr(pays.reduce((a, p) => a + (Number(p.amount) || 0), 0))}</b></>}</span><button className="btn primary" disabled={busy} onClick={save}><I.BadgeCheck size={15} />Confirm booking</button></>}>
    <ErrorBox e={err} />{m && <>
    <h3 className="bk-h"><span>1</span>Unit & buyer</h3>
    <div className="form">
      <Fld label="Project" req><select value={pid ?? ''} onChange={e => { setPid(Number(e.target.value) || null); setV({ ...v, unit_id: undefined, plan_id: '' }); }}><option value="">—</option>{m.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Fld>
      <Fld label="Unit" req><select value={v.unit_id ?? ''} onChange={e => setV({ ...v, unit_id: Number(e.target.value) || undefined })}><option value="">—</option>{units.data?.filter(x => ['available', 'hold'].includes(x.status) || x.id === unit?.id).map(x => <option key={x.id} value={x.id}>{x.label} · {x.config ?? ''} · {x.rate ? cr(x.rate) : 'no price'}{x.status === 'hold' ? ' (hold)' : ''}</option>)}</select></Fld>
      <Fld label="Buyer name" req><input value={v.buyer_name} onChange={e => setV({ ...v, buyer_name: e.target.value })} /></Fld><Fld label="Mobile" req><input value={v.phone} onChange={e => setV({ ...v, phone: e.target.value })} /></Fld>
      <Fld label="Email"><input value={v.email ?? ''} onChange={e => setV({ ...v, email: e.target.value || undefined })} /></Fld><Fld label="Booking date"><input type="date" max={today} value={v.booked_on} onChange={e => setV({ ...v, booked_on: e.target.value })} /></Fld>
      <div className="fld full"><label>Address</label><input value={v.buyer_address ?? ''} onChange={e => setV({ ...v, buyer_address: e.target.value || undefined })} /></div>
      <Fld label="Channel partner"><select value={v.partner_id ?? ''} onChange={e => setV({ ...v, partner_id: Number(e.target.value) || undefined })}><option value="">Direct</option>{m.partners.map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.commission_pct}%)</option>)}</select></Fld>
      <Fld label="Booking form template"><TemplatePick value={v.form_template} onChange={t => setV((x: any) => ({ ...x, form_template: t }))} /></Fld></div>
    <h3 className="bk-h"><span>2</span>Price & agreement value</h3>
    <div className="form">
      <Fld label="Price (₹)"><input type="number" placeholder={u?.rate ? String(u.rate) : ''} value={v.price ?? ''} onChange={e => setV({ ...v, price: Number(e.target.value) || undefined })} /></Fld><Fld label="Discount (₹)"><input type="number" value={v.discount} onChange={e => setV({ ...v, discount: e.target.value })} /></Fld>
      <Fld label="Agreement value (₹, registered)"><input type="number" value={v.agreement_value} placeholder={u?.agreement?.value ? String(u.agreement.value) : String(net || '')} onChange={e => setV({ ...v, agreement_value: e.target.value })} /></Fld>
      <div className="fld"><label>Deal value</label><div className="bk-net">{inr(net)}</div></div>
      <Fld label="Home-loan bank"><input list="m-bank" value={v.loan_bank ?? ''} onChange={e => setV({ ...v, loan_bank: e.target.value })} placeholder="Self funded" /><datalist id="m-bank">{(m.masters?.bank ?? []).map((x: string) => <option key={x} value={x} />)}</datalist></Fld><Fld label="Loan amount (₹)"><input type="number" value={v.loan_amount ?? ''} onChange={e => setV({ ...v, loan_amount: Number(e.target.value) || undefined })} /></Fld></div>
    <h3 className="bk-h"><span>3</span>Payment plan of this client</h3>
    <div className="own-pick mb"><button type="button" className={`chip-btn${!own ? ' on' : ''}`} onClick={() => setOwn(false)}>Project plan</button><button type="button" className={`chip-btn${own ? ' on' : ''}`} onClick={goOwn}><I.PencilRuler size={13} /> Own plan for this client</button></div>
    {!own ? <div className="form"><Fld label="Plan"><select value={v.plan_id || plan?.id || ''} onChange={e => setV({ ...v, plan_id: e.target.value })}>{plans.data?.map(x => <option key={x.id} value={x.id}>{x.name} ({x.stages.map((s: any) => s.pct).join('/')}){x.project_id ? '' : ' · all projects'}</option>)}</select></Fld>
      <div className="fld"><label>Instalments</label><div className="small" style={{ paddingTop: 6 }}>{plan?.stages.map((s: any) => `${s.name} ${s.pct}% = ${inr(Math.round(net * s.pct) / 100)}`).join(' · ')}</div></div></div>
      : <><StagesEditor net={net} value={st} onChange={setSt} plans={plans.data ?? []} /><div className="form mt"><Fld label="Plan name"><input value={v.custom_plan_name ?? ''} placeholder={`Own plan – ${v.buyer_name || 'client'}`} onChange={e => setV({ ...v, custom_plan_name: e.target.value })} /></Fld></div></>}
    <h3 className="bk-h"><span>4</span>Payments received till now</h3>
    <PaymentsEditor value={pays} onChange={setPays} modes={m.pay_modes} maxDate={today} />
    <div className="fld full mt"><label className="check"><input type="checkbox" checked={v.create_login} onChange={e => setV({ ...v, create_login: e.target.checked })} />Make an app / website login for the buyer (mobile number) – payments, documents and construction updates</label></div></>}
    {done && <LoginShare r={done} name={v.buyer_name} onClose={() => { setDone(null); onDone(); }} />}
  </Modal>;
}

/** Agreement value + project charges (GST, stamp duty, registration, DGVCL …) = total cost to the buyer. */
export function CostSheet({ b, onChanged }: { b: any; onChanged?: () => void }) {
  const cs = b.cost_sheet; const toast = useToast(); const { can } = useApp(); const [err, setErr] = useState<any>(null);
  if (!cs) return null;
  const PT: Record<string, string> = { builder: 'to builder', government: 'to government', other: 'other' };
  const calc = (x: any) => x.explain || (x.calc === 'pct' ? `${x.value}%` : x.calc === 'per_sqft' ? `₹${x.value}/sq ft` : 'fixed');
  const text = `Cost sheet – ${b.project} ${b.unit}\nAgreement value: ${inr(cs.agreement_value)}\n${cs.charges.map((x: any) => `${x.name} (${calc(x)}): ${inr(x.amount)}`).join('\n')}\nTOTAL COST: ${inr(cs.total)}`;
  return <><h3>Cost sheet {can('crm.bookings') && <button className="btn sm right" onClick={async () => { try { await api(`/crm/bookings/${b.id}/charges`, { method: 'PUT', body: { optional_ids: [] } }); toast('Charges worked out again from the project list'); onChanged?.(); } catch (e) { setErr(e); } }}><I.RefreshCw size={13} />Recalculate</button>}</h3><ErrorBox e={err} />
    <div className="kv"><span>Agreement value</span><b>{inr(cs.agreement_value)}</b></div>
    {cs.charges.map((x: any, i: number) => <div key={i} className="kv"><span>{x.name} <span className="muted small">· {calc(x)} · {PT[x.paid_to] ?? x.paid_to}</span></span><span>{inr(x.amount)}</span></div>)}
    {!cs.charges.length && <div className="muted small">No extra charges. Set them once per project in Sales → Project charges, then press Recalculate.</div>}
    <div className="kv" style={{ borderTop: '2px solid var(--c-border)' }}><b>Total cost to buyer</b><b style={{ color: '#E4773C' }}>{inr(cs.total)}</b></div>
    {cs.charges.length > 0 && <div className="small muted">To builder {inr(cs.builder_charges)} · to government {inr(cs.government_charges)}{cs.other_charges ? ` · other ${inr(cs.other_charges)}` : ''} <button className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(text).then(() => toast('Cost sheet copied – paste on WhatsApp'))}><I.Copy size={12} />Copy</button></div>}
    <a className="btn sm mt" href={`/crm/costsheet/?id=${b.id}`} target="_blank" rel="noreferrer"><I.Printer size={13} />Print / PDF</a></>;
}

/** A booking as a window, or `inline` as a part of the Bookings page. */
function BookingFrame({ inline, title, onClose, children }: { inline?: boolean; title: string; onClose: () => void; children: ReactNode }) {
  return inline ? <section className="card card-b"><h2 style={{ margin: '0 0 12px' }}>{title}</h2>{children}</section> : <Modal size="xl" title={title} onClose={onClose}>{children}</Modal>;
}
export function BookingModal({ id, onClose, onChanged, inline }: { id: number; onClose: () => void; onChanged?: () => void; inline?: boolean }) {
  const B = useLoad<any>(`/crm/bookings/${id}`); const meta = useMeta(); const toast = useToast(); const [r, setR] = useState<any>(null); const [edit, setEdit] = useState(false); const accs = useAccounts(); const [chq, setChq] = useState(false); const [mv, setMv] = useState<any>(null); const [err, setErr] = useState<any>(null); const b = B.data; const m = meta.data;
  const PS = useLoad<any>(`/crm/bookings/${id}/post-sales`); const PO = useLoad<any>(`/crm/bookings/${id}/possession`);
  const [tab, setTab] = useState('sum'); const [seen, setSeen] = useState<string[]>(['sum']); const go = (t: string) => { setTab(t); setSeen(x => x.includes(t) ? x : [...x, t]); };
  useEffect(() => { if (b) { PS.reload(); PO.reload(); } }, [b]);
  if (!b) return <BookingFrame inline={inline} title="Booking" onClose={onClose}><div className="empty">{B.error ? <ErrorBox e={B.error} /> : 'Loading…'}</div></BookingFrame>;
  const bal = b.net - (b.received ?? 0); const ph = !!b.payments_hidden; const next = (PS.data?.schedule ?? []).find((s: any) => s.state !== 'paid');
  const TABS: [string, string, any][] = [['sum', 'Summary', I.LayoutDashboard], ['pay', 'Payments', I.IndianRupee], ['cost', 'Cost sheet, owners & KYC', I.ReceiptText], ['cust', 'Customer & loan', I.UserRound], ['docs', 'Documents & letters', I.FolderOpen], ['poss', 'Possession', I.KeyRound]];
  return <BookingFrame inline={inline} title={`${b.buyer_name} · ${b.project} ${b.unit} (booking #${b.id})`} onClose={onClose}>
    <div className="row mb" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
      <a className="btn" href={`/crm/client/?phone=${encodeURIComponent(b.phone)}`}><I.Contact size={15} />Client page</a>
      <a className="btn" href={`/crm/soa/?id=${b.id}`} target="_blank" rel="noreferrer"><I.FileText size={15} />Statement of account</a>
      {b.status === 'active' && m?.me.bookings && <button className="btn primary" onClick={() => setEdit(true)}><I.PencilLine size={15} />Edit booking (plan, payments, price, unit)</button>}</div>
    {edit && <BookingEditor id={id} onClose={() => setEdit(false)} onChanged={() => { B.reload(); onChanged?.(); }} />}
    <ErrorBox e={err} />
    <BookingStages b={b} handover={PO.data?.handover} />
    <NumCards cards={[
      { k: 'net', label: 'Deal value', value: ph ? '—' : cr(b.net), sub: ph ? 'Hidden for your login' : b.agreement_value ? `Agreement ${cr(b.agreement_value)}` : `${b.project} · ${b.unit}`, color: '#14264B', icon: I.IndianRupee },
      { k: 'got', label: 'Received', value: ph ? '—' : cr(b.received), sub: ph || !b.net ? undefined : `${Math.round(b.received / b.net * 100)}% of the deal`, color: '#16a34a', icon: I.Wallet, pct: ph || !b.net ? undefined : b.received / b.net * 100 },
      { k: 'bal', label: 'Balance', value: ph ? '—' : cr(bal), sub: ph ? undefined : bal > 0 ? 'Still to come' : 'Fully paid', color: '#F2A33A', icon: I.Hourglass },
      { k: 'next', label: PS.data?.due_now > 0 ? 'Due now' : 'Next payment', value: ph ? '—' : PS.data?.due_now > 0 ? cr(PS.data.due_now) : next ? cr(next.balance ?? next.amount) : bal > 0 ? '—' : 'None', sub: ph || !next ? undefined : `${next.stage}${next.due_date ? ` · ${fmtDate(next.due_date)}` : ''}`, tone: PS.data?.due_now > 0 ? 'bad' : undefined, color: '#E06A37', icon: I.CalendarClock, onClick: () => go('pay') }]} />
    <div className="bk-tabs" role="tablist" aria-label="Booking">{TABS.map(([k, l, Ic]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go(k)}><Ic size={16} />{l}</button>)}</div>
    {seen.includes('sum') && <div className="bk-pane" role="tabpanel" hidden={tab !== 'sum'}>
      <div className="ev-two"><section className="ev-card"><h3>Customer & unit</h3>
    {([['Unit', `${b.project} · ${b.unit} · ${b.config ?? ''} ${b.area_sqft ? b.area_sqft + ' sq ft' : ''}`], ['Booked on', fmtDate(b.booked_on)], ['Price / discount', `${inr(b.price)} − ${inr(b.discount)}`], ...(b.agreement_value ? [['Agreement value', inr(b.agreement_value)]] : []), ['Plan', `${b.plan}${b.custom_plan ? ' (own plan)' : ''}`], ['Sales person', b.owner_name], ['Channel partner', b.partner ? `${b.partner} (${b.commission_pct}%)` : 'Direct'], ['Mobile', b.phone], ['Construction', `${b.progress_pct ?? 0}%`]] as [string, any][]).map(([k, v]) => <div key={k} className="kv"><span className="muted">{k}</span><b>{v}</b></div>)}
      </section><OpenItems items={openItems(b, PS.data, ph)} go={go} /></div>
    </div>}
    {seen.includes('pay') && <div className="bk-pane" role="tabpanel" hidden={tab !== 'pay'}>
      <PostSales booking={b} part="pay" onChanged={B.reload} />
    <h3>Receipts</h3>
    {ph && <div className="note">Payment details are hidden for your login.</div>}{(b.receipts ?? []).map((x: any) => <div key={x.id} className="kv"><span>{x.receipt_no} · {fmtDate(x.paid_on)} · {x.mode}{x.instrument_no ? ' · ' + x.instrument_no : x.reference ? ' · ' + x.reference : ''}{x.payer_bank ? ` · ${x.payer_bank}${x.payer_acc_last4 ? ' ··' + x.payer_acc_last4 : ''}` : ''}{x.payer_name ? ` · by ${x.payer_name}` : ''}{!x.verified_at && <span className="badge b-amber" style={{ marginLeft: 4 }}>being checked</span>} <a className="small" href={`/crm/letter/?kind=receipt&id=${id}&receipt=${x.id}`} target="_blank" rel="noreferrer">receipt PDF</a></span><b>{inr(x.amount)}</b></div>)}{!b.receipts.length && <div className="muted">No payment yet</div>}
    {m?.me.receipts && b.status === 'active' && (r ? <div className="card card-in mt"><div className="form"><Fld label="Date" req><input type="date" value={r.paid_on} onChange={e => setR({ ...r, paid_on: e.target.value })} /></Fld><Fld label="Amount (₹)" req><input type="number" value={r.amount} onChange={e => setR({ ...r, amount: e.target.value })} /></Fld>
      <Fld label="Mode" req><select value={r.mode} onChange={e => setR({ ...r, mode: e.target.value })}>{m.pay_modes.map((x: string) => <option key={x}>{x}</option>)}</select></Fld><Fld label="UTR / cheque no."><input value={r.reference ?? ''} onChange={e => setR({ ...r, reference: e.target.value })} /></Fld></div>
      <PayDetails v={r} set={ch => setR({ ...r, ...ch })} mode={r.mode} accounts={accs.data ?? []} />
      <div className="row mt"><button className="btn primary" onClick={async () => { try { await post(`/crm/bookings/${id}/receipts`, { ...r, amount: Number(r.amount) }); toast('Payment recorded'); setR(null); setErr(null); B.reload(); onChanged?.(); } catch (e) { setErr(e); } }}>Save receipt</button><button className="btn" onClick={() => setR(null)}>Cancel</button></div></div>
      : <button className="btn primary mt" onClick={() => setR({ paid_on: new Date().toISOString().slice(0, 10), amount: bal > 0 ? bal : '', mode: 'RTGS' })}><I.Plus size={14} />Record payment</button>)}
    {!ph && <><h3 className="row">Cheques & attempts {b.status === 'active' && (m?.me.receipts || m?.me.bookings) && <button className="btn sm right" onClick={() => setChq(true)}><I.Plus size={13} />Cheque / DD / failed attempt</button>}</h3>
      <ChequeList bookingId={id} canAct={!!m?.me.receipts} onChanged={() => { B.reload(); onChanged?.(); }} /></>}
    {chq && <AddCheque bookingId={id} onClose={() => setChq(false)} onDone={() => { setChq(false); toast('Saved in the cheque register'); B.reload(); }} />}
    {b.status === 'cancelled' && m?.me.receipts && <div className="card card-in mt"><div className="card-b"><b>Use this money for a new booking</b><p className="small muted" style={{ margin: '4px 0 8px' }}>Instead of a refund, move what the client paid here to his new booking. Both bookings keep a history line.</p>
      {mv ? <div className="form"><Fld label="New booking no. (#)"><input type="number" value={mv.to_booking_id} onChange={e => setMv({ ...mv, to_booking_id: e.target.value })} /></Fld><Fld label="Amount ₹"><input type="number" value={mv.amount} onChange={e => setMv({ ...mv, amount: e.target.value })} /></Fld>
        <div className="fld full"><label>Reason *</label><input value={mv.reason} onChange={e => setMv({ ...mv, reason: e.target.value })} /></div><label className="fld full row" style={{ gap: 6 }}><input type="checkbox" checked={!!mv.other_person_ok} onChange={e => setMv({ ...mv, other_person_ok: e.target.checked })} style={{ width: 'auto' }} />The new booking is in another person's name (family member)</label>
        <div className="row"><button className="btn primary" onClick={async () => { try { await api(`/crm/bookings/${id}/transfer-money`, { method: 'POST', body: { ...mv, to_booking_id: Number(mv.to_booking_id), amount: Number(mv.amount) } }); toast('Money moved to the new booking'); setMv(null); B.reload(); onChanged?.(); } catch (e) { setErr(e); } }}>Move money</button><button className="btn" onClick={() => setMv(null)}>Cancel</button></div></div>
        : <button className="btn" onClick={() => setMv({ to_booking_id: '', amount: b.received, reason: '' })}><I.ArrowLeftRight size={14} />Move money to another booking</button>}</div></div>}
    {b.status === 'cancelled' && m?.me.receipts && <Refunds id={id} received={b.received} />}
    </div>}
    {seen.includes('cost') && <div className="bk-pane" role="tabpanel" hidden={tab !== 'cost'}>
    {!ph && <CostSheet b={b} onChanged={() => B.reload()} />}
      {ph && <div className="note">Price details are hidden for your login.</div>}
    {!ph && <BookingExtras id={id} active={b.status === 'active'} canEdit={!!m?.me.bookings} canMoney={!!m?.me.receipts} onChanged={() => { B.reload(); onChanged?.(); }} />}
    </div>}
    {seen.includes('cust') && <div className="bk-pane" role="tabpanel" hidden={tab !== 'cust'}>
    <div className="kv"><span className="muted">Home loan</span><span className="row">{b.loan_bank ? <>{b.loan_bank} · {cr(b.loan_amount)}<select value={b.loan_status ?? 'docs_pending'} onChange={async e => { await patch(`/crm/bookings/${id}`, { loan_status: e.target.value }); B.reload(); }}>{['docs_pending', 'in_process', 'sanctioned', 'disbursed'].map(x => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}</select></> : 'Self funded'}</span></div>
    <CustomerEdit id={id} onSaved={() => { B.reload(); onChanged?.(); }} />
    </div>}
    {seen.includes('docs') && <div className="bk-pane" role="tabpanel" hidden={tab !== 'docs'}>
      <PostSales booking={b} part="docs" onChanged={B.reload} />
    <BookingFormPanel id={id} />
    <div className="row wrap mt" style={{ gap: 6 }}><span className="small muted">Letters (PDF):</span>{[['receipt', 'Last receipt'], ['allotment', 'Allotment letter'], ['demand', 'Demand letter'], ['noc', 'NOC for bank'], ['possession', 'Possession letter'], ['welcome', 'Welcome letter'], ['cancellation', 'Cancellation letter'], ['custom', 'Other letter']].map(([k, l]) => <a key={k} className="btn sm" href={`/crm/letter/?kind=${k}&id=${id}`} target="_blank" rel="noreferrer"><I.FileText size={13} />{l}</a>)}<button className="btn sm" style={{ background: '#25D366', color: '#fff', borderColor: '#25D366' }} onClick={() => shareOnWhatsApp(`/crm/bookings/${id}/demand-share`, toast)}><WaIcon size={13} />Demand on WhatsApp</button></div>
    </div>}
    {seen.includes('poss') && <div className="bk-pane" role="tabpanel" hidden={tab !== 'poss'}>
    <PossessionPanel id={id} onChanged={B.reload} />
    </div>}
    <div className="row mt"><button className="btn" onClick={() => window.print()}><I.Printer size={14} />Print</button>{m?.me.all && b.status === 'active' && <button className="btn right" style={{ color: 'var(--c-danger)' }} onClick={async () => { const why = prompt('Reason for cancelling this booking?'); if (!why) return; try { await post(`/crm/bookings/${id}/cancel`, { reason: why }); toast('Booking cancelled – unit is free again'); onChanged?.(); onClose(); } catch (e) { setErr(e); } }}>Cancel booking</button>}</div>
  </BookingFrame>;
}

/* ============================================================ pages */
/** SellXpert-style overview: six count tiles, today / pending work on the right, star of the week, and a month slider with
 *  booked value, due, received and commission (each with change from the month before). Money follows the field rights; every tile opens its list. */
const MONTHS = (n = 12) => { const out: string[] = []; const d = new Date(Date.now() + 330 * 60000); d.setUTCDate(1); for (let i = 0; i < n; i++) { out.unshift(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() - 1); } return out; };
const mLabel = (m: string) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
function SalesOverview({ d }: { d: any }) {
  const months = MONTHS().reverse(); const [m, setM] = useState(months[0]); const M = useLoad<any>(`/crm/dashboard/month?m=${m}`, [m]); const x = M.data; const t = x?.totals;
  const tile = (label: string, v: any, href: string, color: string, Ic: any) => <a className="sx-tile" href={href}><i style={{ background: color }}><Ic size={24} /></i><div><small>{label}</small><b>{v ?? '—'}</b></div></a>;
  const side = (label: string, v: any, href: string, bg: string, Ic: any) => <a href={href} style={{ background: bg }}><span className="row" style={{ gap: 10 }}><Ic size={20} />{label}</span><b>{v ?? 0}</b></a>;
  const money = (label: string, v: any, href: string, upGood = true) => v && <a className="month-tile" href={href} style={{ color: 'inherit', textDecoration: 'none' }}><div className="small muted">{label}</div><div className="v">{inr(Math.round(v.value))}</div>
    <div className={`ch ${v.change_pct === 0 ? '' : (v.change_pct > 0) === upGood ? 'up' : 'down'}`}>{v.change_pct > 0 ? '▲' : v.change_pct < 0 ? '▼' : '•'} {Math.abs(v.change_pct)}% vs last month</div></a>;
  return <>
    {x?.star && <div className="sx-star"><I.Trophy size={18} color="#F2A33A" /><div className="mq">Star of the week – <b>{x.star.name}</b> · {x.star.bookings} booking(s) · {x.star.visits} site visit(s) in the last 7 days</div></div>}
    <div className="sx-grid">
      <div className="sx-tiles">
        {tile('Associates', t?.associates, '/crm/partners/', '#0ea5b7', I.Handshake)}{tile('Customers', t?.customers, '/crm/clients/', '#0ea5b7', I.Briefcase)}{tile('Projects', t?.projects, '/projects-hub/', '#0ea5b7', I.Building2)}
        {tile('Open leads', t?.leads, '/crm/leads/', '#F2A33A', I.Contact)}{tile('Site visits', t?.visits, '/crm/visits/', '#F2A33A', I.MapPinned)}{tile('Bookings', t?.bookings, '/crm/bookings/', '#F2A33A', I.CalendarCheck)}
      </div>
      <div className="sx-side">
        {side('Today visit', d.visits.today, '/crm/visits/', 'linear-gradient(135deg,#F2A33A,#E06A37)', I.MapPin)}{side('Today follow-up', d.leads.followups_today, '/crm/leads/?tab=today', 'linear-gradient(135deg,#F2A33A,#E06A37)', I.PhoneCall)}
        {side('Pending visit', d.visits.pending, '/crm/visits/', 'linear-gradient(135deg,#14264B,#23407a)', I.Clock)}{side('Pending follow-up', d.leads.followups_pending, '/crm/leads/?tab=pending', 'linear-gradient(135deg,#14264B,#23407a)', I.AlarmClock)}
      </div>
    </div>
    <div className="card mt"><div className="card-h"><h3>Month view</h3><span className="small muted">{x?.counts ? `${x.counts.leads} leads · ${x.counts.visits} visits · ${x.counts.bookings} bookings in ${mLabel(m)}` : ''}</span></div>
      <div className="card-b"><div className="sx-months">{months.map(k => <button key={k} className={k === m ? 'on' : ''} onClick={() => setM(k)}>{mLabel(k)}</button>)}</div>
        {!x ? <div className="muted mt">{M.error ? <ErrorBox e={M.error} /> : 'Loading…'}</div> : <div className="month-strip mt">{money('Booked value', x.revenue, '/crm/bookings/')}{money('Due amount', x.due, '/crm/dues/', false)}{money('Received amount', x.received, '/crm/reports/?r=collection')}{money('Partner commission', x.commission, '/crm/partners/', false)}
          {!x.revenue && !x.due && !x.received && !x.commission && <div className="muted small">Amounts are hidden for your login.</div>}</div>}</div></div>
  </>;
}
export function CrmDashboard() {
  const D = useLoad<any>('/crm/dashboard'); const meta = useMeta(); const [lead, setLead] = useState<number | null>(null); const [visit, setVisit] = useState(false); const [nl, setNl] = useState(false); const d = D.data;
  const go = (h: string) => { location.href = h; };
  return <>
    <PageHead title="Sales CRM" sub="Pre-sales → Sales → Post-sales · leads from Facebook, Instagram, WhatsApp, website & portals">
      <button className="btn" onClick={() => setVisit(true)}><I.MapPin size={15} />Add site visit</button><button className="btn primary" onClick={() => setNl(true)}><I.UserPlus size={15} />New lead</button></PageHead>
    {!d ? <div className="empty">{D.error ? <ErrorBox e={D.error} /> : 'Loading…'}</div> : <>
      <SalesOverview d={d} />
      {meta.data?.me.telecall && <div className="row mt"><a className="btn primary" href="/crm/telecall/"><I.Headphones size={15} />Start calling</a></div>}
      <div className="grid g3 mt">
        <div className="card"><div className="card-h"><h3>🔥 Call first (lead score)</h3></div><div className="card-b">{d.hot.map((l: any) => <div key={l.id} className="kv click" style={{ cursor: 'pointer' }} onClick={() => setLead(l.id)}><span><b>{l.name}</b><br /><span className="muted small">{l.project ?? '—'} · {ST_LABEL[l.status]}</span></span><Score v={l.score} /></div>)}{!d.hot.length && <div className="muted">No open leads</div>}</div></div>
        <div className="card"><div className="card-h"><h3>Lead sources</h3></div><div className="card-b">{d.sources.map((s: any) => <div key={s.source} className="crm-bar"><span>{s.source}</span><div><i style={{ width: `${s.n / Math.max(1, d.sources[0].n) * 100}%` }} /></div><b>{s.n}<small className="muted"> / {s.booked}✓</small></b></div>)}{!d.sources.length && <div className="muted">No leads yet – connect Facebook / website in Lead sources</div>}</div></div>
        <div className="card"><div className="card-h"><h3>Funnel</h3></div><div className="card-b crm-funnel">{['new', 'in_followup', 'ready_to_visit', 'visit_done', 'negotiation', 'booked'].map((s, i) => { const n = d.funnel.find((f: any) => f.status === s)?.n ?? 0; return <div key={s} style={{ width: `${100 - i * 11}%` }}><span>{ST_LABEL[s]}</span><b>{n}</b></div>; })}</div></div>
      </div>
      {d.team.length > 0 && <div className="card mt"><div className="card-h"><h3>Team – last 30 days</h3></div><DataTable rows={d.team} search={false} cols={[{ key: 'name', label: 'Name', render: r => <b>{r.name}</b> }, { key: 'open', label: 'Open leads', num: true }, { key: 'calls', label: 'Calls', num: true }, { key: 'visits', label: 'Visits', num: true }, { key: 'bookings', label: 'Bookings', num: true }]} /></div>}
    </>}
    {lead && <LeadModal id={lead} onClose={() => setLead(null)} onChanged={D.reload} />}{visit && <VisitForm onClose={() => setVisit(false)} onDone={() => { setVisit(false); D.reload(); }} />}{nl && <NewLead onClose={() => setNl(false)} onDone={l => { if (!l._more) setNl(false); D.reload(); }} />}
  </>;
}

const SRC_IC: Record<string, any> = { Facebook: I.ThumbsUp, Instagram: I.Camera, Website: I.Globe, 'Google Ads': I.Search, 'Walk-in': I.DoorOpen, Reference: I.Users, 'Channel partner': I.Handshake, Telecalling: I.PhoneCall, Hoarding: I.Signpost, Newspaper: I.Newspaper, Email: I.Mail, SMS: I.MessageSquare, YouTube: I.Play, '99acres': I.Building, MagicBricks: I.Building2, 'Housing.com': I.House };
const HEAT: [string, string, string][] = [['hot', 'Hot', '#dc2626'], ['warm', 'Warm', '#f59e0b'], ['cold', 'Cold', '#3b82f6']];
const HEAT_ST: Record<string, string[]> = { hot: ['very_interested', 'ready_to_visit', 'negotiation'], warm: ['warm'], cold: ['cold'] };
const hello = (r: any) => `Namaste ${String(r.name ?? '').split(' ')[0]} ji, Shree Deshik Infra se${r.project ? ' – ' + r.project : ''}.`;
export function CrmLeads() {
  const DB = useLoad<any>('/crm/dashboard'); const d = DB.data; const pick = (tab: string) => setF({ ...f, tab, status: '' });
  const meta = useMeta(); const m = meta.data; const toast = useToast();
  const [f, setF] = useState<any>(() => { if (typeof window === 'undefined') return { tab: 'open' }; const p = new URLSearchParams(location.search); return { tab: p.get('tab') ?? (p.get('status') ? '' : 'open'), status: p.get('status') ?? '' }; });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString();
  const L = useLoad<any[]>(`/crm/leads?${qs}`, [qs]); const [lead, setLead] = useState<number | null>(null); const [nl, setNl] = useState(false); const [imp, setImp] = useState(false);
  return <>
    <PageHead title="Leads" sub="Highest score first. Tap a card to see only those leads.">
      {m?.me.all && <button className="btn" onClick={() => setImp(true)}><I.Upload size={15} />Import Excel</button>}{m?.me.telecall && <a className="btn" href="/crm/telecall/"><I.Headphones size={15} />Start calling</a>}<button className="btn primary" onClick={() => setNl(true)}><I.UserPlus size={15} />New lead</button></PageHead>
    {d && <NumCards cards={([['open', 'Open leads', d.leads.open, `${d.leads.new_7d} new this week`, '#14264B', I.Contact], ['today', 'Follow-up today', d.leads.followups_today, 'Call these today', '#E06A37', I.PhoneCall], ['pending', 'Late follow-up', d.leads.followups_pending, 'Date has passed', '#C0362C', I.AlarmClock],
      ['today_visit', 'Visits today', d.visits.today, 'Site visits', '#16a34a', I.MapPin], ['pending_visit', 'Visits to update', d.visits.pending, 'Result not entered', '#F2A33A', I.Clock3]] as [string, string, number, string, string, any][]).map(([k, label, value, sub, color, icon]) => ({ k, label, value, sub, color, icon, on: f.tab === k, onClick: () => pick(f.tab === k ? '' : k) }))} />}
    {d && d.sources.length > 0 && <div className="ld-src" role="group" aria-label="Lead sources">{d.sources.map((x: any) => { const Ic = SRC_IC[x.source] ?? I.Globe; return <button key={x.source} type="button" className={f.source === x.source ? 'on' : ''} aria-pressed={f.source === x.source} onClick={() => setF({ ...f, source: f.source === x.source ? '' : x.source })}><i>{x.source === 'WhatsApp' ? <WaIcon size={16} /> : <Ic size={16} />}</i><span>{x.source}<small>{x.booked ? `${x.booked} booked` : 'none booked'}</small></span><b>{x.n}</b></button>; })}</div>}
    <div className="ld-heat">{HEAT.map(([k, l, c]) => { const on = k === 'hot' ? f.tab === 'hot' : f.status === k; return <button key={k} type="button" className={`bd-chip${on ? ' on' : ''}`} style={{ ['--c' as any]: c }} aria-pressed={on} onClick={() => setF({ ...f, tab: on ? 'open' : k === 'hot' ? 'hot' : 'open', status: on || k === 'hot' ? '' : k })}><i />{l}<b>{(d?.funnel ?? []).filter((x: any) => HEAT_ST[k].includes(x.status)).reduce((a: number, x: any) => a + x.n, 0)}</b></button>; })}
      {(f.tab !== 'open' || f.status || f.source || f.project_id || f.owner) && <button type="button" className="btn sm ghost" onClick={() => setF({ tab: 'open', status: '' })}><I.X size={13} />Clear</button>}</div>
    <div className="ld-mob"><input type="search" placeholder="Name or mobile" aria-label="Search leads" value={f.q ?? ''} onChange={e => setF({ ...f, q: e.target.value })} />{m && <select aria-label="Project" value={f.project_id ?? ''} onChange={e => setF({ ...f, project_id: e.target.value })}><option value="">All projects</option>{m.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}{m?.me.all && <select aria-label="Assigned to" value={f.owner ?? ''} onChange={e => setF({ ...f, owner: e.target.value })}><option value="">Everyone</option><option value="none">Not assigned</option>{m.staff.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</div>
    <div className="ld-cards">{(L.data ?? []).slice(0, 60).map(r => <div key={r.id} className="ld-card" role="button" tabIndex={0} onClick={() => setLead(r.id)} onKeyDown={ev => ev.key === 'Enter' && setLead(r.id)}><Score v={r.score} /><div><b>{r.name}</b><small>{[r.project, r.source].filter(Boolean).join(' · ')}</small><span><St s={r.status} />{r.next_followup_at && !['booked', 'lost'].includes(r.status) && <em className={new Date(r.next_followup_at) < new Date() ? 'late' : ''}>{fmtDT(r.next_followup_at)}</em>}</span></div><CallBtns phone={r.phone} text={hello(r)} /></div>)}
      {L.data && !L.data.length && <div className="card empty">No leads here.</div>}</div>
    <div className="card ld-table"><DataTable rows={L.data} loading={L.loading} exportName="leads" onRow={r => setLead(r.id)}
      filters={m && <><select value={f.status ?? ''} onChange={e => setF({ ...f, status: e.target.value })}><option value="">All status</option>{m.statuses.map((s: string) => <option key={s} value={s}>{ST_LABEL[s]}</option>)}</select>
        <select value={f.project_id ?? ''} onChange={e => setF({ ...f, project_id: e.target.value })}><option value="">All projects</option>{m.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        {m.me.all && <select value={f.owner ?? ''} onChange={e => setF({ ...f, owner: e.target.value })}><option value="">Everyone</option><option value="none">Not assigned</option>{m.staff.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</>}
      cols={[{ key: 'score', label: 'Score', num: true, render: r => <Score v={r.score} /> }, { key: 'name', label: 'Lead', render: r => <div><b>{r.name}</b><div className="small muted">#{r.id} · {r.phone}</div></div> },
        { key: 'project', label: 'Project' }, { key: 'source', label: 'Source', render: r => <>{r.source}{r.partner ? <div className="small muted">{r.partner}</div> : null}</> }, { key: 'budget', label: 'Budget', num: true, render: r => r.budget ? cr(r.budget) : '—' },
        { key: 'status', label: 'Status', render: r => <St s={r.status} /> }, { key: 'owner_name', label: 'Assigned to' },
        { key: 'next_followup_at', label: 'Next follow-up', render: r => r.next_followup_at && !['booked', 'lost'].includes(r.status) ? <span style={{ color: new Date(r.next_followup_at) < new Date() ? 'var(--c-danger)' : undefined, fontWeight: 600 }}>{fmtDT(r.next_followup_at)}</span> : '—' },
        { key: 'a', label: 'Call / WhatsApp', sort: false, render: r => <CallBtns phone={r.phone} text={hello(r)} /> }]} /></div>
    {lead && <LeadModal id={lead} onClose={() => setLead(null)} onChanged={() => { L.reload(); DB.reload(); }} />}{nl && <NewLead onClose={() => setNl(false)} onDone={l => { if (!l._more) setNl(false); toast(`Lead #${l.id} added${l._more ? ' – add the next one' : ''}`); L.reload(); DB.reload(); }} />}
    {imp && <ImportLeads onClose={() => setImp(false)} onDone={() => { L.reload(); DB.reload(); }} />}
  </>;
}
function ImportLeads({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const meta = useMeta(); const [file, setFile] = useState<File | null>(null); const [src, setSrc] = useState('99acres'); const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null);
  return <Modal title="Import leads from Excel / CSV" onClose={onClose} footer={<button className="btn primary" disabled={!file} onClick={async () => { try { setRes(await upload('/crm/leads/import', file!, { source: src })); onDone(); } catch (e) { setErr(e); } }}>Import</button>}>
    <p className="muted">Columns: <b>Name, Mobile</b> (needed), Email, City, Project, Budget, Source, Remark. A mobile number already in the CRM is not added again – the enquiry is noted on the existing lead.</p><div className="mb"><SampleBtn kind="leads" label="Download sample file" /></div><ErrorBox e={err} />
    <div className="form"><Fld label="File (.xlsx or .csv)" req><input type="file" accept=".xlsx,.csv" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Fld><Fld label="Source if not in the file"><select value={src} onChange={e => setSrc(e.target.value)}>{meta.data?.sources.map((s: string) => <option key={s}>{s}</option>)}</select></Fld></div>
    {res && <div className="note mt">Added <b>{res.added}</b> · already there <b>{res.duplicates}</b> · rows {res.total}{res.errors.length > 0 && <ul>{res.errors.map((e: string) => <li key={e}>{e}</li>)}</ul>}</div>}
  </Modal>;
}

export function CrmTelecall() {
  const Q = useLoad<any[]>('/crm/telecall/queue'); const S = useLoad<any>('/crm/telecall/stats'); const toast = useToast(); const [state, setState] = useState<'idle' | 'calling' | 'dispo'>('idle'); const [t0, setT0] = useState(0); const [sec, setSec] = useState(0); const [visitAt, setVisitAt] = useState(localDT(new Date(Date.now() + 2 * 864e5))); const [err, setErr] = useState<any>(null); const [lead, setLead] = useState<number | null>(null);
  useEffect(() => { if (state !== 'calling') return; const i = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 500); return () => clearInterval(i); }, [state, t0]);
  const [heat, setHeat] = useState(''); const [want, setWant] = useState<number | null>(null);
  const queue = (Q.data ?? []).filter(x => !heat || (heat === 'new' ? x.status === 'new' : HEAT_ST[heat].includes(x.status))); const l = queue.find(x => x.id === want) ?? queue[0]; const s = S.data;
  const dispo = async (outcome: string) => { try { await post(`/crm/leads/${l.id}/call`, { outcome, duration_sec: outcome === 'not_reachable' ? 0 : Math.max(sec, 15), visit_at: outcome === 'interested' ? iso(visitAt) : undefined }); toast({ interested: 'Site visit fixed – sales person informed', callback: 'Call-back set for tomorrow', not_reachable: 'Will come back in 4 hours', not_interested: 'Marked not interested', connected: 'Saved', wrong_number: 'Marked wrong number' }[outcome] as string); setState('idle'); setSec(0); setErr(null); setWant(null); Q.reload(); S.reload(); } catch (e) { setErr(e); } };
  return <>
    <PageHead title="Telecalling" sub="New leads and due follow-ups, best first. Call → choose what happened → next lead comes automatically." />
    <ErrorBox e={err} />
    {Q.data && <div className="ld-heat">{([['', 'All', '#14264B'], ['new', 'New', '#2563eb'], ...HEAT] as [string, string, string][]).map(([k, t, c]) => <button key={k} type="button" className={`bd-chip${heat === k ? ' on' : ''}`} style={{ ['--c' as any]: c }} disabled={state !== 'idle'} aria-pressed={heat === k} onClick={() => { setHeat(k); setWant(null); }}><i />{t}<b>{Q.data!.filter(x => !k || (k === 'new' ? x.status === 'new' : HEAT_ST[k].includes(x.status))).length}</b></button>)}</div>}
    {!Q.data ? <div className="empty">Loading…</div> : !l ? <div className="card empty" style={{ padding: 50 }}><b>Queue finished</b><p className="muted">No more leads to call right now.</p></div> :
      <div className="crm-tele">
        <div className="card card-in rise" key={l.id}><div className="row"><div className="avatar lg">{l.name.split(' ').map((x: string) => x[0]).slice(0, 2).join('')}</div><div><h2 style={{ margin: 0 }}>{l.name}</h2><span className="muted">#{l.id} · {l.source} · <St s={l.status} /></span></div><span className="right"><Score v={l.score} /></span></div>
          <div className="grid g2 mt">{[['Project', l.project], ['Interested in', l.interest], ['Budget', l.budget ? cr(l.budget) : null], ['Assigned to', l.owner_name]].map(([k, v]) => <div key={k}><div className="small muted">{k}</div><b>{v || '—'}</b></div>)}</div>
          <div className="crm-script mt"><b>Script</b><br />“Namaste {l.name.split(' ')[0]} ji, main Shree Deshik Infra se bol raha / rahi hoon. Aapne {l.source} par {l.project ?? 'hamare project'} ke baare mein poocha tha. Kya aap is Sunday site visit kar sakte hain?”</div>
          {l.last_note && <p className="small muted">Last: {l.last_note}</p>}<button className="link-btn small" onClick={() => setLead(l.id)}>Open full lead →</button></div>
        <div className="card card-in crm-dialer"><div className="num">{l.phone.replace(/(\d{5})(\d{5})/, '$1 $2')}</div><div className="muted">{state === 'calling' ? `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}` : state === 'dispo' ? 'Call ended' : 'Ready'}</div>
          {state === 'idle' && <><a className="dial" href={tel(l.phone)} onClick={() => { setState('calling'); setT0(Date.now()); }}><I.Phone size={30} /></a><button className="btn sm" onClick={() => dispo('not_reachable')}>Skip – not reachable</button></>}
          {state === 'calling' && <button className="dial end" onClick={() => setState('dispo')}><I.PhoneOff size={28} /></button>}
          {state === 'dispo' && <div className="crm-dispo">{[['interested', '✅ Interested – fix site visit'], ['callback', '⏰ Call back tomorrow'], ['connected', '💬 Talked – keep following'], ['not_reachable', '📵 Not reachable'], ['not_interested', '✖ Not interested'], ['wrong_number', '☒ Wrong number']].map(([k, t]) => <button key={k} onClick={() => dispo(k)}>{t}</button>)}
            <label className="small muted">Site visit on <input type="datetime-local" value={visitAt} onChange={e => setVisitAt(e.target.value)} /></label></div>}</div>
        <div className="card card-in"><h3 style={{ marginTop: 0 }}>Today</h3>{s && <div className="grid g2">{[['Calls', s.calls], ['Connected', s.connected], ['Interested', s.interested], ['Talk time', `${Math.round(s.talk_sec / 60)} min`]].map(([k, v]) => <div key={k as string} className="crm-mini"><b>{v}</b><span>{k}</span></div>)}</div>}
          <h3>Next in queue <Badge c="b-orange">{queue.length}</Badge></h3>{queue.filter(x => x.id !== l.id).slice(0, 8).map(x => <button key={x.id} type="button" className="bd-old" disabled={state !== 'idle'} title="Call this person next" onClick={() => setWant(x.id)}><span><b>{x.name}</b><small>{x.project ?? '—'} · {ST_LABEL[x.status]}</small></span><Score v={x.score} /></button>)}</div>
      </div>}
    {lead && <LeadModal id={lead} onClose={() => setLead(null)} onChanged={Q.reload} />}
  </>;
}

export function CrmVisits() {
  const [tab, setTab] = useState('upcoming'); const V = useLoad<any[]>(`/crm/visits?tab=${tab}`, [tab]); const toast = useToast(); const [add, setAdd] = useState(false); const [lead, setLead] = useState<number | null>(null);
  const mark = async (id: number, status: string) => { const remark = prompt('Remark (what did the customer say?)') ?? undefined; await patch(`/crm/visits/${id}`, { status, remark }); toast('Visit updated'); V.reload(); };
  return <><PageHead title="Site visits" sub="Upcoming visits get a reminder 1 hour before. Mark each visit after it happens."><button className="btn primary" onClick={() => setAdd(true)}><I.Plus size={15} />Add New Site Visit</button></PageHead>
    <Tabs tabs={[['upcoming', 'Upcoming'], ['today', 'Today'], ['pending', 'Not updated'], ['', 'All visits']]} value={tab} onChange={setTab} />
    <div className="card"><DataTable rows={V.data} loading={V.loading} exportName="site-visits" onRow={r => setLead(r.lead_id)} cols={[{ key: 'visit_at', label: 'When', render: r => <b>{fmtDT(r.visit_at)}</b> }, { key: 'lead_name', label: 'Customer', render: r => <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><div><b>{r.lead_name}</b><div className="small muted">{r.phone} · {r.source}</div></div><CallBtns phone={r.phone} /></div> }, { key: 'project', label: 'Project' }, { key: 'by_name', label: 'Visited by' },
      { key: 'status', label: 'Status', render: r => <St s={r.status} /> }, { key: 'remark', label: 'Remark' },
      { key: 'a', label: '', sort: false, render: r => r.status === 'scheduled' ? <div className="row" onClick={e => e.stopPropagation()}><button className="btn sm" style={{ color: 'var(--c-success)' }} onClick={() => mark(r.id, 'done_good')}>Done – good</button><button className="btn sm" onClick={() => mark(r.id, 'warm')}>Warm</button><button className="btn sm" onClick={() => mark(r.id, 'cold')}>Cold</button></div> : null }]} /></div>
    {add && <VisitForm onClose={() => setAdd(false)} onDone={() => { setAdd(false); toast('Site visit saved'); V.reload(); }} />}{lead && <LeadModal id={lead} onClose={() => setLead(null)} onChanged={V.reload} />}
  </>;
}

function UnitsImport({ projects, first, onClose, onDone }: { projects: any[]; first?: number; onClose: () => void; onDone: () => void }) {
  const A = useLoad<any[]>('/crm/all-projects'); const toast = useToast(); const [pid, setPid] = useState(first ? String(first) : ''); const [file, setFile] = useState<File | null>(null); const [pv, setPv] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const list = A.data ?? projects;
  const run = async (dry: boolean) => { if (!pid || !file) return; setErr(null); setBusy(true); try { const r = await upload(`/crm/projects/${pid}/units/import`, file, { dry_run: String(dry) }); if (dry) setPv(r); else { toast(`${r.added} units added, ${r.updated} updated`); onDone(); } } catch (e) { setErr(e); } finally { setBusy(false); } };
  return <Modal title="Inventory from Excel" size="xl" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Close</button>{pv ? <button className="btn primary" disabled={busy || !(pv.will_add + pv.will_update)} onClick={() => run(false)}>{busy ? 'Saving…' : `Save ${pv.will_add} new + ${pv.will_update} updated`}</button> : <button className="btn primary" disabled={busy || !pid || !file} onClick={() => run(true)}>{busy ? 'Reading…' : 'Check the file'}</button>}</>}>
    <ErrorBox e={err} /><p className="small muted" style={{ marginTop: 0 }}>One row per unit: <b>Unit no.</b>, Category, Type (BHK), Block, Floor, Carpet, Saleable, Price, Facing, Status. Same unit no. = updated. Booked units keep their booking. <SampleBtn kind="units" label="Download sample file" /></p>
    <div className="form"><div className="fld"><label>Project *</label><select value={pid} onChange={e => { setPid(e.target.value); setPv(null); }}><option value="">Choose…</option>{list.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <div className="fld"><label>Excel file *</label><input type="file" accept=".xlsx" onChange={e => { setFile(e.target.files?.[0] ?? null); setPv(null); }} /></div></div>
    {pv && <><div className="pl-note mt"><b>{pv.will_add}</b> new · <b>{pv.will_update}</b> updated{pv.skipped ? <> · <b style={{ color: 'var(--c-danger)' }}>{pv.skipped} skipped</b></> : ''} – {pv.project}</div>
      <div style={{ maxHeight: 360, overflow: 'auto', marginTop: 10 }}><table className="tbl"><thead><tr><th>Unit</th><th>Category</th><th>Type</th><th>Floor</th><th>Carpet</th><th>Saleable</th><th>Price</th><th>Status</th><th /></tr></thead><tbody>
        {pv.rows.map((r: any, i: number) => <tr key={i}><td><b>{r.unit}</b></td><td>{r.category ?? ''}</td><td>{r.config ?? ''}</td><td>{r.floor ?? ''}</td><td>{r.carpet_sqft ?? ''}</td><td>{r.saleable_sqft ?? ''}</td><td>{r.rate ? inr(r.rate) : ''}</td><td>{r.status ?? ''}</td><td><Badge c={r.action === 'add' ? 'b-green' : r.action === 'update' ? 'b-blue' : 'b-red'}>{r.action}</Badge>{(r.why || r.note) && <div className="small muted">{r.why ?? r.note}</div>}</td></tr>)}</tbody></table></div></>}
  </Modal>;
}

/** Logo and cover photo of a project – shown in the app, the website, WhatsApp shares and the cost sheet. */
function ProjectImages({ p, onDone }: { p: any; onDone: () => void }) {
  const toast = useToast(); const [err, setErr] = useState<any>(null); const [v, setV] = useState(0);
  const pick = (kind: 'logo' | 'cover') => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.onchange = async () => { const f = i.files?.[0]; if (!f) return; try { await upload(`/crm/projects/${p.id}/files`, f, { kind }); toast(kind === 'logo' ? 'Logo saved' : 'Photo saved'); setV(v + 1); onDone(); } catch (e) { setErr(e); } }; i.click(); };
  const D = useLoad<any>(`/crm/projects/${p.id}/plan`, [p.id, v]); const pr = D.data?.project ?? {};
  return <div className="card card-in mt"><ErrorBox e={err} /><div className="row wrap" style={{ gap: 16, alignItems: 'center' }}>
    <div style={{ textAlign: 'center' }}><div style={{ width: 84, height: 84, borderRadius: 14, border: '1px dashed var(--c-border)', display: 'grid', placeItems: 'center', overflow: 'hidden', background: '#fff' }}>{pr.logo_file_id ? <img src={fileUrl(pr.logo_file_id)} alt="" style={{ maxWidth: '100%', maxHeight: '100%' }} /> : <I.ImagePlus size={26} />}</div><button className="btn sm mt" onClick={() => pick('logo')}><I.Upload size={12} />{pr.logo_file_id ? 'Change logo' : 'Upload logo'}</button></div>
    <div style={{ textAlign: 'center' }}><div style={{ width: 170, height: 84, borderRadius: 14, border: '1px dashed var(--c-border)', display: 'grid', placeItems: 'center', overflow: 'hidden' }}>{pr.cover_file_id ? <img src={fileUrl(pr.cover_file_id)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <I.Image size={26} />}</div><button className="btn sm mt" onClick={() => pick('cover')}><I.Upload size={12} />{pr.cover_file_id ? 'Change photo' : 'Upload project photo'}</button></div>
    <p className="small muted" style={{ flex: 1, minWidth: 180 }}>Logo (PNG with transparent background is best) and a main photo / render. They appear on the app project cards, website, WhatsApp shares and cost sheet.</p></div></div>;
}

export function CrmInventory({ fixedPid }: { fixedPid?: number } = {}) {
  const P = useLoad<any[]>('/crm/projects'); const meta = useMeta(); const m = meta.data; const toast = useToast(); const [type, setType] = useState(''); const [pid, setPid] = useState<number | null>(() => { if (fixedPid) return fixedPid; if (typeof window === 'undefined') return null; const v = Number(new URLSearchParams(location.search).get('project')); return v || null; }); const [fs, setFs] = useState(''); const [face, setFace] = useState(''); const [use, setUse] = useState('');
  const projs = (P.data ?? []).filter(p => fixedPid ? p.id === fixedPid : !type || p.crm_type === type); const cur = projs.find(p => p.id === pid) ?? projs[0]; const U = useLoad<any[]>(cur ? `/crm/projects/${cur.id}/units` : null, [cur?.id]);
  const [unit, setUnit] = useState<any>(null); const [book, setBook] = useState<any>(null); const [setup, setSetup] = useState(false); const [imp, setImp] = useState(false); const [share, setShare] = useState<any>(null);
  const COMM = ['Shop', 'Office', 'Showroom', 'Industrial plot', 'Shed']; const isComm = (u: any) => COMM.includes(u.category) || /shop|office/i.test(u.config ?? '');
  const units = (U.data ?? []).filter(u => (!fs || u.status === fs) && (!face || u.facing === face) && (!use || (use === 'c' ? isComm(u) : !isComm(u))));
  const mixCount = { r: (U.data ?? []).filter(u => !isComm(u)), c: (U.data ?? []).filter(isComm) }; const floors = [...new Set(units.map(u => u.floor).filter(x => x != null))].sort((a, b) => b - a);
  const act = async (b: any, msg: string) => { try { const rr: any = await patch(`/crm/units/${unit.id}`, b); toast(rr?.price_requested ? 'Price change sent for approval (Price approvals)' : msg); setUnit(null); U.reload(); P.reload(); } catch (e: any) { toast(e.message, true); } };
  const cell = (u: any) => <button key={u.id} className={`crm-unit ${u.status}`} onClick={() => setUnit(u)} title={`${u.config ?? ''} ${u.area_sqft ?? ''} sq ft ${u.facing ?? ''}`}>{u.label}<small>{u.rate ? cr(u.rate) : u.area_sqft ? u.area_sqft + ' ft²' : ''}</small></button>;
  return <><PageHead title={fixedPid ? 'Live units & booking' : 'Projects & inventory'} sub="Live unit status. Tap a unit to hold, book or see the buyer."><a className="btn" href="/crm/units/"><I.Table2 size={15} />Inventory manager</a><a className="btn" href="/crm/plans/"><I.Box size={15} />3D & site plan</a>{m?.me.manage_inventory && <><button className="btn" onClick={() => setImp(true)}><I.FileSpreadsheet size={15} />Excel upload</button><button className="btn" onClick={() => setSetup(true)}><I.Settings2 size={15} />Projects & units setup</button></>}</PageHead>
    {imp && <UnitsImport projects={P.data ?? []} first={cur?.id} onClose={() => setImp(false)} onDone={() => { setImp(false); U.reload(); P.reload(); }} />}
    {!fixedPid && <div className="crm-types">{Object.entries(PT).map(([k, [n, ic]]) => { const c = (P.data ?? []).filter(p => p.crm_type === k).length; return <button key={k} className={type === k ? 'on' : ''} onClick={() => { setType(type === k ? '' : k); setPid(null); }}><span>{ic}</span>{n}<small>{c ? `${c} project${c > 1 ? 's' : ''}` : '—'}</small></button>; })}</div>}
    {!projs.length ? <div className="card empty" style={{ padding: 40 }}>No project for sale yet.{m?.me.manage_inventory ? ' Press “Projects & units setup” to add units.' : ''}</div> : <div className="card">
      <div className="toolbar">{!fixedPid && <select value={cur?.id ?? ''} onChange={e => setPid(Number(e.target.value))}>{projs.map(p => <option key={p.id} value={p.id}>{p.name}{p.location ? ' – ' + p.location : ''}</option>)}</select>}
        {cur && <ProjectLocation p={cur} canEdit={!!m?.me.manage_inventory} onSaved={P.reload} />}
        {mixCount.r.length > 0 && mixCount.c.length > 0 && <div className="seg">{([['', `All ${(U.data ?? []).length}`], ['r', `🏠 Residential ${mixCount.r.length} (${mixCount.r.filter(u => u.status === 'available').length} free)`], ['c', `🏬 Commercial ${mixCount.c.length} (${mixCount.c.filter(u => u.status === 'available').length} free)`]] as const).map(([k, l]) => <button key={k} className={use === k ? 'on' : ''} onClick={() => setUse(k)}>{l}</button>)}</div>}
        <select value={fs} onChange={e => setFs(e.target.value)}><option value="">All units</option>{['available', 'hold', 'booked', 'sold', 'blocked'].map(s => <option key={s} value={s}>{ST_LABEL[s]}</option>)}</select>
        <select value={face} onChange={e => setFace(e.target.value)}><option value="">All facing</option>{['East', 'West', 'North', 'South'].map(s => <option key={s}>{s}</option>)}</select>
        {cur && <span className="crm-legend right">{['available', 'hold', 'booked', 'sold', 'blocked'].map(s => <span key={s}><i className={s} />{ST_LABEL[s]} {cur[s]}</span>)}</span>}
        {cur && <span className="row" style={{ gap: 6 }}><button className="btn sm" onClick={() => setShare(cur)}><I.Share2 size={14} />Share available units</button>{m?.me.bookings && <a className="btn sm" href={`/crm/bookings/?project=${cur.id}`}><I.BadgeCheck size={14} />Bookings of this project</a>}</span>}</div>
      <div className="card-b">{U.loading && !U.data ? 'Loading…' : floors.length && !fs ? floors.map(f => <div key={f}><div className="crm-floor">Floor {f}</div><div className="crm-units">{units.filter(u => u.floor === f).map(cell)}</div></div>).concat(units.some(u => u.floor == null) ? [<div key="x" className="crm-units mt">{units.filter(u => u.floor == null).map(cell)}</div>] : []) : <div className="crm-units">{units.map(cell)}</div>}
        {cur && <div className="muted small mt">{cur.total} units · {cur.progress_pct}% construction · from {cur.price_from ? cr(cur.price_from) : '—'}</div>}</div></div>}
    {unit && <Modal title={`${cur?.name} · ${unit.label}`} onClose={() => setUnit(null)}>
      {[['Status', <St key="s" s={unit.status} />], ['Type', unit.config], ['Area', unit.area_sqft ? `${unit.area_sqft} sq ft` : null], ['Facing', unit.facing], ['Price', unit.rate ? inr(unit.rate) : null], ['Rate / sq ft', unit.rate && unit.area_sqft ? inr(Math.round(unit.rate / unit.area_sqft)) : null], ['Buyer', unit.buyer_name], ['On hold by', unit.hold_by_name ? `${unit.hold_by_name} till ${fmtDT(unit.hold_until)}` : null]].map(([k, v]: any) => v ? <div key={k} className="kv"><span className="muted">{k}</span><b>{v}</b></div> : null)}
      <div className="row wrap mt">{['available', 'hold'].includes(unit.status) && m?.me.bookings && <button className="btn primary" onClick={() => { setBook({ ...unit, project_id: cur.id }); setUnit(null); }}><I.BadgeCheck size={14} />Book</button>}
        {unit.status === 'available' && <button className="btn" onClick={() => act({ status: 'hold', hold_hours: 48 }, 'On hold for 48 hours')}>Hold 48 h</button>}
        {['hold', 'blocked'].includes(unit.status) && <button className="btn" onClick={() => act({ status: 'available' }, 'Released')}>Release</button>}
        {unit.status === 'booked' && m?.me.manage_inventory && <button className="btn" onClick={() => act({ status: 'sold' }, 'Marked sold (sale deed done)')}>Mark sold</button>}
        {unit.status === 'available' && m?.me.manage_inventory && <button className="btn" onClick={() => act({ status: 'blocked' }, 'Blocked')}>Block</button>}
        {m?.me.manage_inventory && <button className="btn" onClick={() => { const r = prompt('New price (₹)', String(unit.rate ?? '')); if (r && Number(r) > 0) act({ rate: Number(r) }, 'Price updated'); }}>Change price</button>}
        <a className="btn" href={wa('', `${cur?.name} – unit ${unit.label}: ${unit.config ?? ''}, ${unit.area_sqft ?? ''} sq ft, ${unit.facing ?? ''} facing, ₹${Number(unit.rate || 0).toLocaleString('en-IN')}`)} target="_blank" rel="noreferrer">Share on WhatsApp</a></div></Modal>}
    {book && <BookModal unit={book} onClose={() => setBook(null)} onDone={() => { setBook(null); toast('Booked 🎉'); U.reload(); P.reload(); }} />}
    {setup && <InventorySetup onClose={() => { setSetup(false); P.reload(); U.reload(); meta.reload(); }} />}
    {share && <InventoryShareModal project={share} onClose={() => setShare(null)} />}
  </>;
}
function InventorySetup({ onClose }: { onClose: () => void }) {
  const A = useLoad<any[]>('/crm/all-projects'); const toast = useToast(); const [pid, setPid] = useState<number | null>(null); const [b, setB] = useState<any>({ prefix: '', from: 1, to: 10 }); const [err, setErr] = useState<any>(null);
  const p = A.data?.find(x => x.id === pid);
  return <Modal size="lg" title="Projects & units setup" onClose={onClose}>
    <ErrorBox e={err} /><div className="fld"><label>Project</label><select value={pid ?? ''} onChange={e => setPid(Number(e.target.value) || null)}><option value="">Choose…</option>{A.data?.map(x => <option key={x.id} value={x.id}>{x.name}{x.for_sale ? ' ✓' : ''}</option>)}</select></div>
    {p && <ProjectImages p={p} onDone={() => A.reload()} />}
    {p && <><div className="form mt"><Fld label="Type"><select value={p.crm_type ?? ''} onChange={async e => { await patch(`/crm/projects/${p.id}`, { crm_type: e.target.value || null }); A.reload(); }}><option value="">—</option>{Object.entries(PT).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select></Fld>
      <Fld label="Location"><div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><input defaultValue={p.location ?? ''} onBlur={async e => { await patch(`/crm/projects/${p.id}`, { location: e.target.value }); A.reload(); }} /><ProjectLocation p={p} canEdit compact onSaved={A.reload} /></div></Fld>
      <Fld label="Construction done (%)"><input type="number" min={0} max={100} defaultValue={p.progress_pct} onBlur={async e => { await patch(`/crm/projects/${p.id}`, { progress_pct: Number(e.target.value) }); A.reload(); }} /></Fld>
      <Fld label="For sale"><label className="check"><input type="checkbox" checked={p.for_sale} onChange={async e => { await patch(`/crm/projects/${p.id}`, { for_sale: e.target.checked }); A.reload(); }} />Show in CRM</label></Fld></div>
      <h3>Add units</h3><p className="muted small">Plots / villas: prefix "Plot " from 1 to 51. Flats: floors 5 × from 1 to 8 → 101…508.</p>
      <div className="form"><Fld label="Prefix"><input value={b.prefix} onChange={e => setB({ ...b, prefix: e.target.value })} placeholder='e.g. "Plot " or "A-"' /></Fld><Fld label="Floors (flats only)"><input type="number" value={b.floors ?? ''} onChange={e => setB({ ...b, floors: Number(e.target.value) || undefined })} /></Fld>
        <Fld label="From" req><input type="number" value={b.from} onChange={e => setB({ ...b, from: Number(e.target.value) })} /></Fld><Fld label="To" req><input type="number" value={b.to} onChange={e => setB({ ...b, to: Number(e.target.value) })} /></Fld>
        <Fld label="Type"><input value={b.config ?? ''} onChange={e => setB({ ...b, config: e.target.value })} placeholder="2BHK / 3BHK Villa / Plot" /></Fld><Fld label="Area (sq ft)"><input type="number" value={b.area_sqft ?? ''} onChange={e => setB({ ...b, area_sqft: Number(e.target.value) || undefined })} /></Fld>
        <Fld label="Price (₹)"><input type="number" value={b.rate ?? ''} onChange={e => setB({ ...b, rate: Number(e.target.value) || undefined })} /></Fld><Fld label="Facing"><select value={b.facing ?? ''} onChange={e => setB({ ...b, facing: e.target.value || undefined })}><option value="">—</option>{['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'].map(x => <option key={x}>{x}</option>)}</select></Fld></div>
      {p.for_sale && <StagesAndUpdates projectId={p.id} />}
      <button className="btn primary mt" onClick={async () => { try { const r = await post(`/crm/projects/${p.id}/units/bulk`, b); toast(`${r.added} units added${r.skipped ? `, ${r.skipped} already there` : ''}`); setErr(null); A.reload(); } catch (e) { setErr(e); } }}><I.Plus size={14} />Add units</button>
      <a className="btn ghost mt" href={`/crm/units/?project=${p.id}`}><I.Table2 size={14} />Edit / bulk edit / delete units (Inventory manager)</a></>}
  </Modal>;
}

export function BookingImport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const P = useLoad<any[]>('/crm/all-projects'); const toast = useToast(); const [pid, setPid] = useState(''); const [file, setFile] = useState<File | null>(null); const [pv, setPv] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const run = async (dry: boolean) => { if (!pid || !file) return; setErr(null); setBusy(true); try { const r = await upload('/crm/bookings/import', file, { project_id: pid, dry_run: String(dry) }); if (dry) setPv(r); else { toast(`${r.booked} bookings added to ${r.project}`); onDone(); } } catch (e) { setErr(e); } finally { setBusy(false); } };
  const ACT: Record<string, string> = { book: 'b-green', 'new unit + book': 'b-green', skip: 'b-red', available: 'b-navy', 'new unit (available)': 'b-navy' };
  return <Modal title="Bookings from your Excel register" size="xl" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Close</button>{pv ? <button className="btn primary" disabled={busy || !pv.will_book} onClick={() => run(false)}>{busy ? 'Adding…' : `Add ${pv.will_book} bookings`}</button> : <button className="btn primary" disabled={busy || !pid || !file} onClick={() => run(true)}>{busy ? 'Reading…' : 'Check the file'}</button>}</>}>
    <ErrorBox e={err} />
    <p className="small muted" style={{ marginTop: 0 }}>Use the unit-wise sheet with columns <b>Unit no., Customer name, Contact no., Total pending</b> (Floor, Type, Carpet, Saleable, Loan amount, Bank and Remarks are read too). If the file has an <b>Agreement value</b> column, that is the price and the amount already paid goes in as one opening receipt; otherwise price = the <b>pending amount</b>. The pending amount is due today, so it shows in Dues & demands for follow-up. Project charges (GST, stamp duty …) are added to each cost sheet. Units not yet in the software are created. <SampleBtn kind="bookings" label="Download sample file" /></p>
    <div className="form"><div className="fld"><label>Project *</label><select value={pid} onChange={e => { setPid(e.target.value); setPv(null); }}><option value="">Choose…</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <div className="fld"><label>Excel file *</label><input type="file" accept=".xlsx" onChange={e => { setFile(e.target.files?.[0] ?? null); setPv(null); }} /></div></div>
    {pv && <><div className="pl-note mt"><b>{pv.will_book}</b> bookings will be added (total pending {inr(pv.total_pending)}) · {pv.available} units stay available · <b style={{ color: pv.skipped ? 'var(--c-danger)' : undefined }}>{pv.skipped} skipped</b> · sheet "{pv.sheet}"</div>
      <div style={{ maxHeight: 360, overflow: 'auto', marginTop: 10 }}><table className="tbl"><thead><tr><th>Unit</th><th>Customer</th><th>Mobile</th><th>Agreement</th><th>Pending</th><th>What happens</th><th>Remark</th></tr></thead><tbody>
        {pv.rows.filter((r: any) => !r.action.includes('available')).map((r: any, i: number) => <tr key={i}><td><b>{r.unit}</b></td><td>{r.name}</td><td>{r.phone}</td><td>{r.agreement ? inr(r.agreement) : '—'}</td><td>{r.pending ? inr(r.pending) : '—'}</td><td><Badge c={ACT[r.action] ?? 'b-navy'}>{r.action}</Badge>{r.why && <div className="small" style={{ color: 'var(--c-danger)' }}>{r.why}</div>}</td><td className="small muted">{r.remark}</td></tr>)}</tbody></table></div></>}
  </Modal>;
}


export function CrmPartners() {
  const P = useLoad<any[]>('/crm/partners'); const { can } = useApp(); const toast = useToast(); const [n, setN] = useState<any>(null); const [err, setErr] = useState<any>(null); const [sel, setSel] = useState<any>(null);
  return <><PageHead title="Channel partners" sub="Brokers who bring buyers – their leads, bookings and commission.">{can('crm.leads.all') && <><SampleBtn kind="partners" /><label className="btn"><I.Upload size={15} />Upload Excel<input hidden type="file" accept=".xlsx" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { const r = await upload('/crm/partners/import', f); toast(`Added ${r.added}, updated ${r.updated}${r.errors.length ? ` · ${r.errors.length} rows with problems: ${r.errors.slice(0, 3).join('; ')}` : ''}`); P.reload(); } catch (x) { setErr(x); } }} /></label><button className="btn primary" onClick={() => setN({ commission_pct: 1.5 })}><I.Plus size={15} />Add partner</button></>}</PageHead><ErrorBox e={err} />
    <div className="card"><DataTable rows={P.data} loading={P.loading} onRow={r => can('crm.leads.all', 'crm.receipts') && setSel(r)} cols={[{ key: 'name', label: 'Partner', render: r => <div><b>{r.name}</b><div className="small muted">{r.contact_person ?? ''} {r.phone ?? ''}</div></div> }, { key: 'rera_no', label: 'RERA no.' }, { key: 'commission_pct', label: 'Commission %', num: true },
      { key: 'leads', label: 'Leads', num: true }, { key: 'bookings', label: 'Bookings', num: true }, { key: 'commission', label: 'Commission earned', num: true, render: r => inr(r.commission) }, { key: 'is_active', label: 'Status', render: r => <Badge s={r.is_active ? 'active' : 'inactive'} /> }]} /></div>
    {n && <Modal title="Add channel partner" onClose={() => setN(null)} footer={<button className="btn primary" onClick={async () => { try { await post('/crm/partners', n); toast('Partner added'); setN(null); P.reload(); } catch (e) { setErr(e); } }}>Save</button>}><ErrorBox e={err} />
      <div className="form">{[['name', 'Firm name', true], ['contact_person', 'Contact person'], ['phone', 'Mobile'], ['email', 'Email'], ['rera_no', 'RERA no.']].map(([k, l, r]: any) => <Fld key={k} label={l} req={r}><input value={n[k] ?? ''} onChange={e => setN({ ...n, [k]: e.target.value })} /></Fld>)}
        <Fld label="Commission %"><input type="number" step="0.25" value={n.commission_pct} onChange={e => setN({ ...n, commission_pct: Number(e.target.value) })} /></Fld>
        <Fld label="Commission is earned on"><select value={n.commission_basis ?? 'collection'} onChange={e => setN({ ...n, commission_basis: e.target.value })}><option value="collection">Money the buyer has paid (collection)</option><option value="booking">Full booking value at booking</option></select></Fld></div></Modal>}
    {sel && <PartnerDetail p={sel} onClose={() => { setSel(null); P.reload(); }} />}</>;
}

/** Lead sources: website form link + embed code, Facebook / Instagram Lead Ads, WhatsApp, counts. */
const CH_HELP: Record<string, string> = { '99acres': '99acres → Response Manager → CRM integration: ask your 99acres manager to send leads to the webhook link below (or set e-mail forwarding).', MagicBricks: 'MagicBricks → MyMagicBox → Lead management / CRM integration: share the webhook link with your MagicBricks relationship manager.',
  'Housing.com': 'Housing.com → Seller dashboard → Leads → Integrations: give them the webhook link.', Instagram: 'Instagram Lead Ads come through the Facebook connection below. Put your profile link here and use the enquiry link in your bio.', YouTube: 'Put the enquiry link in the video description – leads arrive tagged "YouTube".',
  'Google Ads': 'Google Ads → Lead form asset → Webhook: paste the webhook link and use the key as the "Key".', 'Google My Business': 'Add the enquiry link as the website / booking link of your Google business profile.', JustDial: 'Ask JustDial to push leads to the webhook link, or import their Excel.', NoBroker: 'Ask NoBroker support to push leads to the webhook link, or import their Excel.' };
function LeadChannels({ s, origin, onSaved }: { s: any; origin: string; onSaved: (x: any) => void }) {
  const toast = useToast(); const [pf, setPf] = useState(''); const [edit, setEdit] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const plats = (s.all_sources ?? ['Instagram', 'WhatsApp', '99acres', 'MagicBricks', 'Housing.com', 'NoBroker', 'Square Yards', 'PropTiger', 'JustDial', 'Google Ads', 'Google My Business', 'YouTube', 'LinkedIn', 'Website', 'Property expo', 'Newspaper', 'SMS', 'Email', 'Other']) as string[];
  const hook = (p: string) => `${origin}/public/crm/lead/${s.website_key}?source=${encodeURIComponent(p)}`; const form = (p: string) => `${origin}/public/crm/form/${s.website_key}?src=${encodeURIComponent(p)}`;
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast('Copied'));
  const save = async (b: any) => { setErr(null); try { onSaved(await put('/crm/sources/connections', b)); setEdit(null); setPf(''); toast('Saved'); } catch (e) { setErr(e); } };
  return <div className="card mb"><div className="card-h"><h3>🔗 All lead channels</h3><span className="muted small">pick a platform, paste its link and key – every lead arrives tagged with that platform</span></div><div className="card-b">
    <ErrorBox e={err} />
    <div className="row wrap" style={{ gap: 8 }}><select value={pf} onChange={e => setPf(e.target.value)} style={{ minWidth: 220 }}><option value="">+ Add a channel…</option>{plats.filter(p => !['Facebook', 'Reference', 'Walk-in', 'Telecalling', 'Channel partner'].includes(p)).map(p => <option key={p}>{p}</option>)}</select>
      {pf && <button className="btn primary" onClick={() => setEdit({ platform: pf, link: '', key: '', label: '', note: '' })}>Set up {pf}</button>}</div>
    {edit && <div className="card mt" style={{ padding: 14 }}><b>{edit.platform}</b>{CH_HELP[edit.platform] && <p className="small muted" style={{ margin: '4px 0 8px' }}>{CH_HELP[edit.platform]}</p>}
      <div className="form"><Fld label="Name (optional)"><input value={edit.label ?? ''} onChange={e => setEdit({ ...edit, label: e.target.value })} placeholder={`e.g. ${edit.platform} – Ayodhya Villa`} /></Fld>
        <Fld label="Page / profile / listing link"><input value={edit.link ?? ''} onChange={e => setEdit({ ...edit, link: e.target.value })} placeholder="https://…" /></Fld>
        <Fld label={`API key / token ${edit.has_key ? '(saved – leave empty to keep)' : '(if the platform gives one)'}`}><input type="password" autoComplete="off" value={edit.key ?? ''} onChange={e => setEdit({ ...edit, key: e.target.value })} /></Fld>
        <Fld label="Note"><input value={edit.note ?? ''} onChange={e => setEdit({ ...edit, note: e.target.value })} /></Fld></div>
      <div className="row mt"><button className="btn primary" onClick={() => save({ id: edit.id, platform: edit.platform, label: edit.label, link: edit.link || null, key: edit.key || undefined, note: edit.note })}>Save</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button></div></div>}
    {(s.connections ?? []).length > 0 && <div className="mt">{s.connections.map((c: any) => <div key={c.id} className="crm-chan"><div className="row" style={{ gap: 8 }}><b>{c.platform}</b>{c.label && <span className="muted">{c.label}</span>}{c.has_key && <Badge c="b-green">key saved</Badge>}{!c.active && <Badge c="b-amber">paused</Badge>}
        <span style={{ marginLeft: 'auto' }} /><button className="btn sm" onClick={() => setEdit({ ...c, key: '' })}>Edit</button><button className="btn sm" onClick={() => save({ id: c.id, platform: c.platform, active: !c.active })}>{c.active ? 'Pause' : 'Resume'}</button>
        <button className="btn sm danger" onClick={async () => { if (!confirm(`Remove ${c.platform}?`)) return; try { onSaved(await post(`/crm/sources/connections/${c.id}/remove`)); } catch (e) { setErr(e); } }}>Remove</button></div>
      {c.link && <div className="small"><a href={c.link} target="_blank" rel="noreferrer">{c.link}</a></div>}
      <div className="small muted mt">Webhook for {c.platform} (they POST name, phone, email, message):</div><div className="crm-copy"><code>{hook(c.platform)}</code><button className="btn sm" onClick={() => copy(hook(c.platform))}><I.Copy size={13} />Copy</button></div>
      <div className="small muted">Enquiry form link for {c.platform} (bio, description, QR):</div><div className="crm-copy"><code>{form(c.platform)}</code><button className="btn sm" onClick={() => copy(form(c.platform))}><I.Copy size={13} />Copy</button></div></div>)}</div>}
  </div></div>;
}

export function CrmSources() {
  const S = useLoad<any>('/crm/sources'); const toast = useToast(); const [f, setF] = useState<any>({}); const [forms, setForms] = useState<any[] | null>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const s = S.data;
  const origin = typeof window === 'undefined' ? '' : (apiBase().startsWith('http') ? apiBase() : location.origin + apiBase());
  const link = s ? `${origin}/public/crm/form/${s.website_key}` : ''; const hook = `${origin}/public/crm/meta-webhook`;
  const copy = (t: string) => { navigator.clipboard?.writeText(t).then(() => toast('Copied')); };
  const save = async (b: any, msg = 'Saved') => { try { S.setData(await put('/crm/sources', b)); setF({}); setErr(null); toast(msg); } catch (e) { setErr(e); } };
  if (!s) return <><PageHead title="Lead sources" /><div className="empty">{S.error ? <ErrorBox e={S.error} /> : 'Loading…'}</div></>;
  const Copy = ({ t }: { t: string }) => <div className="crm-copy"><code>{t}</code><button className="btn sm" onClick={() => copy(t)}><I.Copy size={13} />Copy</button></div>;
  return <><PageHead title="Lead sources" sub="Leads come into the CRM by themselves, are given to a sales person (round-robin) and he gets a notification to call within 15 minutes." /><ErrorBox e={err} />
    <SourceManager />
    <LeadChannels s={s} origin={origin} onSaved={(x: any) => S.setData(x)} />
    <div className="grid g4 mb">{(s.counts as any[]).slice(0, 8).map(c => <Stat key={c.source} icon={<I.Inbox size={18} />} label={c.source} value={c.n} sub={`${c.week} this week`} />)}</div>
    <div className="grid g2">
      <div className="card"><div className="card-h"><h3>🌐 Website & enquiry link</h3></div><div className="card-b">
        <p><b>1. Enquiry page link</b> – share on WhatsApp status, Instagram bio, SMS, or print as a QR code. Add <code>?src=Instagram</code> to know where it came from.</p><Copy t={link} />
        <p className="mt"><b>2. Put the form on your website</b> – give this code to the website person:</p><Copy t={`<iframe src="${link}" style="width:100%;max-width:460px;height:560px;border:0"></iframe>`} />
        <p className="mt small muted"><b>3. For a developer:</b> POST <code>name, phone, email, project, message, source</code> to</p><Copy t={`${origin}/public/crm/lead/${s.website_key}`} />
        <div className="row mt"><a className="btn sm" href={link} target="_blank" rel="noreferrer"><I.ExternalLink size={13} />Open form</a><button className="btn sm" onClick={() => confirm('Make a new link? The old link and website form will stop working.') && save({ regenerate_website_key: true }, 'New link made')}>New link</button></div></div></div>
      <div className="card"><div className="card-h"><h3>📘 Facebook & Instagram Lead Ads</h3>{s.has_fb_token ? <Badge c="b-green">connected</Badge> : <Badge c="b-amber">not connected</Badge>}</div><div className="card-b">
        <p className="small muted">Pasting only the page link is not enough – Facebook gives leads only with a <b>Page access token</b>. Steps: developers.facebook.com → My Apps → Create app (Business) → add “Webhooks” and “Facebook Login for Business” → Graph API Explorer → choose your Page → permissions <code>leads_retrieval, pages_manage_metadata, pages_show_list, pages_read_engagement</code> → Generate token → make it long-lived. Never send the token to anyone on chat – paste it only here.</p>
        <div className="form"><Fld label="Facebook Page ID"><input value={f.fb_page_id ?? s.fb_page_id ?? ''} onChange={e => setF({ ...f, fb_page_id: e.target.value })} /></Fld>
          <Fld label={`Page access token ${s.has_fb_token ? '(saved – leave empty to keep)' : ''}`}><input type="password" autoComplete="off" value={f.fb_token ?? ''} onChange={e => setF({ ...f, fb_token: e.target.value })} /></Fld>
          <Fld label={`App secret ${s.has_app_secret ? '(saved)' : '(recommended)'}`}><input type="password" autoComplete="off" value={f.app_secret ?? ''} onChange={e => setF({ ...f, app_secret: e.target.value })} /></Fld>
          <Fld label="Lead form IDs (comma separated, empty = all)"><input value={f.forms ?? (s.fb_form_ids ?? []).join(', ')} onChange={e => setF({ ...f, forms: e.target.value })} /></Fld></div>
        <div className="row wrap mt"><button className="btn primary" onClick={() => save({ fb_page_id: f.fb_page_id ?? s.fb_page_id, fb_token: f.fb_token || undefined, app_secret: f.app_secret || undefined, fb_form_ids: (f.forms ?? (s.fb_form_ids ?? []).join(',')).split(',').map((x: string) => x.trim()).filter(Boolean) })}>Save</button>
          <button className="btn" disabled={!s.has_fb_token} onClick={async () => { try { setForms(await get('/crm/sources/facebook/forms')); } catch (e) { setErr(e); } }}>Show my lead forms</button>
          <button className="btn" disabled={!s.has_fb_token || busy} onClick={async () => { setBusy(true); try { const r = await post('/crm/sources/facebook/pull'); toast(`${r.added} new leads, ${r.duplicates} already there`); if (r.errors.length) setErr({ message: r.errors.join(' · ') }); S.reload(); } catch (e) { setErr(e); } setBusy(false); }}><I.Download size={14} />Fetch leads now</button></div>
        {forms && <div className="mt">{forms.map(x => <div key={x.id} className="kv"><span>{x.name} <span className="muted small">{x.id}</span></span><b>{x.leads_count ?? ''} {x.status}</b></div>)}</div>}
        <p className="small mt"><b>Instant leads (webhook):</b> in the app → Webhooks → Page → subscribe to <code>leadgen</code> with</p><Copy t={hook} /><Copy t={s.verify_token} />
      </div></div>
      <div className="card"><div className="card-h"><h3>💬 WhatsApp</h3></div><div className="card-b">
        <p className="small muted">Uses the official WhatsApp Business Cloud API (same Meta app). Every new number that messages the company WhatsApp becomes a lead with the message as a note; existing customers' messages are added to their history.</p>
        <p className="small">Meta app → WhatsApp → Configuration → Webhook: callback URL and verify token below, subscribe to <code>messages</code>.</p><Copy t={hook} /><Copy t={s.verify_token} />
        <div className="form mt"><Fld label="WhatsApp phone number ID"><input value={f.wa ?? s.wa_phone_number_id ?? ''} onChange={e => setF({ ...f, wa: e.target.value })} /></Fld></div><button className="btn mt" onClick={() => save({ wa_phone_number_id: f.wa ?? s.wa_phone_number_id })}>Save</button>
        <p className="small muted mt">Click-to-WhatsApp ads (Facebook / Instagram ads with a WhatsApp button) also arrive here.</p></div></div>
      <div className="card"><div className="card-h"><h3>🏠 99acres, MagicBricks, Housing.com</h3></div><div className="card-b"><p className="small muted">Download the enquiries from the portal as Excel and press <b>Leads → Import Excel</b>. Mobile numbers already in the CRM are not added twice. (Direct portal connection needs their paid API – can be added later.)</p>
        <label className="check mt"><input type="checkbox" checked={s.auto_assign} onChange={e => save({ auto_assign: e.target.checked })} />Give new leads to sales staff automatically (round-robin)</label>
        <div className="row mt"><span className="small">Max open leads per person (0 = no limit):</span><input type="number" min="0" style={{ width: 90 }} defaultValue={s.active_lead_limit ?? 0} onBlur={e => Number(e.target.value) !== (s.active_lead_limit ?? 0) && save({ active_lead_limit: Number(e.target.value) || 0 })} /></div></div></div>
    </div></>;
}

/** Refunds on a cancelled booking (cannot be more than what the buyer paid). */
function Refunds({ id, received }: { id: number; received: number }) {
  const R = useLoad<any[]>(`/crm/bookings/${id}/refunds`); const toast = useToast(); const [f, setF] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const done = (R.data ?? []).reduce((s: number, x: any) => s + x.amount, 0); const left = Math.max(0, received - done);
  return <div className="card card-in mt"><div className="card-b"><h3 style={{ marginTop: 0 }}>Refunds</h3><ErrorBox e={err} />
    {(R.data ?? []).map(x => <div key={x.id} className="kv"><span>{fmtDate(x.paid_on)} · {x.mode}{x.reference ? ' · ' + x.reference : ''} · {x.reason}</span><b>{inr(x.amount)}</b></div>)}
    <div className="muted small">Received {inr(received)} · refunded {inr(done)} · left to refund {inr(left)}</div>
    {left > 0 && (f ? <><div className="form mt"><Fld label="Amount" req><input type="number" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></Fld><Fld label="Date"><input type="date" value={f.paid_on} onChange={e => setF({ ...f, paid_on: e.target.value })} /></Fld>
      <Fld label="Mode"><select value={f.mode} onChange={e => setF({ ...f, mode: e.target.value })}>{['NEFT', 'RTGS', 'UPI', 'Cheque', 'DD', 'Cash'].map(x => <option key={x}>{x}</option>)}</select></Fld><Fld label="UTR / cheque no."><input value={f.reference ?? ''} onChange={e => setF({ ...f, reference: e.target.value })} /></Fld>
      <Fld label="Reason" req><input value={f.reason ?? ''} onChange={e => setF({ ...f, reason: e.target.value })} /></Fld></div>
      <div className="row mt"><button className="btn primary" onClick={async () => { try { await post(`/crm/bookings/${id}/refunds`, { ...f, amount: Number(f.amount) }); toast('Refund recorded – books updated'); setF(null); setErr(null); R.reload(); } catch (e) { setErr(e); } }}>Save refund</button><button className="btn" onClick={() => setF(null)}>Cancel</button></div></>
      : <button className="btn mt" onClick={() => setF({ amount: left, paid_on: new Date().toISOString().slice(0, 10), mode: 'NEFT' })}><I.Undo2 size={14} />Record refund</button>)}</div></div>;
}
