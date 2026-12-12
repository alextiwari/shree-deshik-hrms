'use client';
/** Issue #39 — marketing campaigns, hoardings & other placements, bills (Accounts approves), report; Admin-managed lead sources. Leads stay in the one CRM list. */
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import QRCode from 'qrcode';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { apiBase, fileUrl, fmtDate, inr, patch, post, today, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const CS: Record<string, string> = { planned: 'b-gray', running: 'b-green', paused: 'b-amber', completed: 'b-blue', cancelled: 'b-red' };
const CS_LABEL: Record<string, string> = { planned: 'Planned', running: 'Running', paused: 'Paused', completed: 'Completed', cancelled: 'Cancelled' };
const CT_LABEL: Record<string, string> = { digital: 'Digital', portal: 'Property portal', physical: 'Hoarding / banner', print: 'Print', event: 'Expo / event', other: 'Other' };
const PK_LABEL: Record<string, string> = { hoarding: 'Hoarding', banner: 'Banner', flex: 'Flex', pamphlet: 'Pamphlet area', expo: 'Expo stall', newspaper: 'Newspaper ad', event: 'Event', other: 'Other' };
const SK_LABEL: Record<string, string> = { digital: 'Digital', portal: 'Property portal', physical: 'Hoarding / banner', print: 'Print', event: 'Expo / event', direct: 'Direct', partner: 'Partner', other: 'Other' };
const origin = () => typeof window === 'undefined' ? '' : (apiBase().startsWith('http') ? apiBase() : location.origin + apiBase());

function Qr({ text, name }: { text: string; name: string }) {
  const [src, setSrc] = useState(''); useEffect(() => { QRCode.toDataURL(text, { width: 640, margin: 2 }).then(setSrc).catch(() => setSrc('')); }, [text]);
  if (!src) return null;
  return <div style={{ textAlign: 'center' }}><img src={src} width={150} height={150} alt="QR code" /><div><a className="btn sm" href={src} download={`QR-${name}.png`}><I.Download size={12} />QR</a></div></div>;
}

/** Admin / Super Admin: the list of lead sources everyone picks from. */
export function SourceManager() {
  const { can } = useApp(); const toast = useToast(); const l = useLoad<any[]>('/crm/lead-sources'); const [n, setN] = useState({ name: '', kind: 'physical' }); const [err, setErr] = useState<any>(null);
  const admin = can('settings.manage');
  const run = async (fn: () => Promise<any>, msg: string) => { setErr(null); try { await fn(); toast(msg); l.reload(); } catch (e) { setErr(e); } };
  return <div className="card mb"><div className="card-b">
    <div className="row"><b>Source list</b><span className="small muted">· chosen on every lead; reports group by it</span></div>
    <ErrorBox e={err || l.error} />
    {admin && <div className="row mt" style={{ gap: 6, flexWrap: 'wrap' }}><input style={{ flex: 1, minWidth: 220 }} placeholder="New source, e.g. Hoarding – Vapi highway, 99acres – Diwali" value={n.name} onChange={e => setN({ ...n, name: e.target.value })} />
      <select value={n.kind} onChange={e => setN({ ...n, kind: e.target.value })}>{Object.entries(SK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <button className="btn primary" disabled={n.name.trim().length < 2} onClick={() => run(async () => { await post('/crm/lead-sources', n); setN({ ...n, name: '' }); }, 'Source added ✓')}><I.Plus size={14} />Add</button></div>}
    <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Source</th><th>Type</th><th>Leads</th><th>Status</th><th></th></tr></thead><tbody>
      {l.data?.map(s => <tr key={s.id}><td><b>{s.name}</b>{s.is_system && <span className="small muted"> · built-in</span>}</td><td>{SK_LABEL[s.kind] ?? s.kind}</td><td>{s.leads}</td>
        <td>{s.is_active ? <Badge c="b-green">On</Badge> : <Badge c="b-gray">Off</Badge>}</td>
        <td>{admin && <div className="row" style={{ gap: 4 }}>
          {!s.is_system && <button className="btn sm" onClick={() => { const v = prompt('New name (leads keep it)', s.name); if (v && v !== s.name) run(() => patch(`/crm/lead-sources/${s.id}`, { name: v }), 'Renamed ✓'); }}><I.Pencil size={12} /></button>}
          <button className="btn sm" onClick={() => run(() => patch(`/crm/lead-sources/${s.id}`, { is_active: !s.is_active }), s.is_active ? 'Switched off' : 'Switched on')}>{s.is_active ? 'Switch off' : 'Switch on'}</button></div>}</td></tr>)}
    </tbody></table></div>
    {!admin && <div className="small muted mt">Only Admin / Super Admin can add sources.</div>}
  </div></div>;
}

function CampaignForm({ c, onClose, onSaved }: { c: any; onClose: () => void; onSaved: (id: number) => void }) {
  const meta = useLoad<any>('/crm/meta'); const toast = useToast(); const [err, setErr] = useState<any>(null);
  const [v, setV] = useState<any>(() => ({ name: c.name ?? '', source: c.source ?? '', ctype: c.ctype ?? 'physical', project_id: c.project_id ?? '', start_date: c.start_date?.slice(0, 10) ?? today(), end_date: c.end_date?.slice(0, 10) ?? '', budget: c.budget ?? '', agency: c.agency ?? '', department: c.department ?? 'Marketing', status: c.status ?? 'planned', notes: c.notes ?? '' }));
  const set = (k: string, x: any) => setV((o: any) => ({ ...o, [k]: x }));
  const save = async () => { setErr(null); try {
    const b: any = { ...v, project_id: v.project_id ? Number(v.project_id) : undefined, budget: v.budget === '' ? undefined : Number(v.budget), end_date: v.end_date || undefined, agency: v.agency || undefined, notes: v.notes || undefined };
    const r = c.id ? await patch(`/crm/campaigns/${c.id}`, b) : await post('/crm/campaigns', b); toast('Saved ✓'); onSaved(r.id); onClose(); } catch (e) { setErr(e); } };
  return <Modal size="lg" title={c.id ? `Edit · ${c.name}` : 'New campaign'} onClose={onClose} footer={<button className="btn primary" onClick={save}><I.Save size={14} />Save</button>}>
    <ErrorBox e={err} />
    <div className="form">
      <div className="fld full"><label>Campaign name</label><input value={v.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Diwali hoardings – Vapi" /></div>
      <div className="fld"><label>Lead source</label><select value={v.source} onChange={e => set('source', e.target.value)}><option value="">Choose…</option>{meta.data?.sources.map((s: string) => <option key={s}>{s}</option>)}</select><div className="small muted">Leads from this campaign get this source</div></div>
      <div className="fld"><label>Type</label><select value={v.ctype} onChange={e => set('ctype', e.target.value)}>{Object.entries(CT_LABEL).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
      <div className="fld"><label>Project</label><select value={v.project_id} onChange={e => set('project_id', e.target.value)}><option value="">All projects</option>{meta.data?.projects?.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <div className="fld"><label>Status</label><select value={v.status} onChange={e => set('status', e.target.value)}>{Object.entries(CS_LABEL).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
      <div className="fld"><label>Start</label><input type="date" value={v.start_date} onChange={e => set('start_date', e.target.value)} /></div>
      <div className="fld"><label>End</label><input type="date" value={v.end_date} onChange={e => set('end_date', e.target.value)} /></div>
      <div className="fld"><label>Budget ₹</label><input type="number" value={v.budget} onChange={e => set('budget', e.target.value)} /></div>
      <div className="fld"><label>Agency / vendor</label><input value={v.agency} onChange={e => set('agency', e.target.value)} /></div>
      <div className="fld full"><label>Notes</label><textarea value={v.notes} onChange={e => set('notes', e.target.value)} /></div>
    </div>
  </Modal>;
}

function PlacementForm({ campaignId, p, onClose, onSaved }: { campaignId: number; p: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const [err, setErr] = useState<any>(null);
  const [v, setV] = useState<any>(() => ({ kind: p.kind ?? 'hoarding', title: p.title ?? '', address: p.address ?? '', lat: p.lat ?? '', lng: p.lng ?? '', vendor: p.vendor ?? '', cost: p.cost ?? '', installed_on: p.installed_on?.slice(0, 10) ?? today(), expires_on: p.expires_on?.slice(0, 10) ?? '', notes: p.notes ?? '' }));
  const set = (k: string, x: any) => setV((o: any) => ({ ...o, [k]: x }));
  const here = () => navigator.geolocation?.getCurrentPosition(g => { set('lat', Number(g.coords.latitude.toFixed(6))); set('lng', Number(g.coords.longitude.toFixed(6))); }, () => toast('Location not available'));
  const save = async () => { setErr(null); try {
    const b: any = { ...v, lat: v.lat === '' ? undefined : Number(v.lat), lng: v.lng === '' ? undefined : Number(v.lng), cost: v.cost === '' ? undefined : Number(v.cost), expires_on: v.expires_on || undefined, installed_on: v.installed_on || undefined, address: v.address || undefined, vendor: v.vendor || undefined, notes: v.notes || undefined };
    if (p.id) await patch(`/crm/placements/${p.id}`, b); else await post(`/crm/campaigns/${campaignId}/placements`, b); toast('Saved ✓'); onSaved(); onClose(); } catch (e) { setErr(e); } };
  return <Modal size="lg" title={p.id ? `Edit · ${p.title}` : 'Add hoarding / placement'} onClose={onClose} footer={<button className="btn primary" onClick={save}><I.Save size={14} />Save</button>}>
    <ErrorBox e={err} />
    <div className="form">
      <div className="fld"><label>Kind</label><select value={v.kind} onChange={e => set('kind', e.target.value)}>{Object.entries(PK_LABEL).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
      <div className="fld"><label>Name / spot</label><input value={v.title} onChange={e => set('title', e.target.value)} placeholder="e.g. NH48 near Vapi toll" /></div>
      <div className="fld full"><label>Address</label><input value={v.address} onChange={e => set('address', e.target.value)} /></div>
      <div className="fld"><label>Latitude</label><input value={v.lat} onChange={e => set('lat', e.target.value)} /></div>
      <div className="fld"><label>Longitude</label><input value={v.lng} onChange={e => set('lng', e.target.value)} /><button className="btn sm mt" type="button" onClick={here}><I.LocateFixed size={12} />Use my location</button></div>
      <div className="fld"><label>Vendor</label><input value={v.vendor} onChange={e => set('vendor', e.target.value)} /></div>
      <div className="fld"><label>Rent / cost ₹</label><input type="number" value={v.cost} onChange={e => set('cost', e.target.value)} /></div>
      <div className="fld"><label>Installed on</label><input type="date" value={v.installed_on} onChange={e => set('installed_on', e.target.value)} /></div>
      <div className="fld"><label>Expires / remove on</label><input type="date" value={v.expires_on} onChange={e => set('expires_on', e.target.value)} /><div className="small muted">Reminder 7 days and 1 day before</div></div>
      <div className="fld full"><label>Notes</label><input value={v.notes} onChange={e => set('notes', e.target.value)} /></div>
    </div>
  </Modal>;
}

function CampaignDetail({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const toast = useToast(); const d = useLoad<any>(`/crm/campaigns/${id}`, [id]); const [tab, setTab] = useState('placements'); const [edit, setEdit] = useState(false); const [pl, setPl] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const [sp, setSp] = useState<any>(null);
  const reload = () => { d.reload(); onChanged(); };
  const c = d.data; if (!c) return <Modal title="Campaign" onClose={onClose}><ErrorBox e={d.error} /></Modal>;
  const link = (code: string) => c.tracking.form_path ? `${origin()}${c.tracking.form_path.replace(`c=${c.code}`, `c=${code}`)}` : '';
  const addSpend = async () => { setErr(null); try { const f = sp.file as File | undefined; const fields = { amount: sp.amount, spent_on: sp.spent_on, vendor: sp.vendor || undefined, note: sp.note || undefined, placement_id: sp.placement_id || undefined };
    if (f) await upload(`/crm/campaigns/${id}/spends`, f, fields); else await post(`/crm/campaigns/${id}/spends`, { ...fields, amount: Number(sp.amount), placement_id: sp.placement_id ? Number(sp.placement_id) : undefined });
    toast('Bill sent to Accounts ✓'); setSp(null); reload(); } catch (e) { setErr(e); } };
  return <Modal size="xl" title={<span>{c.name} <Badge c={CS[c.status]}>{CS_LABEL[c.status]}</Badge> <span className="small muted">{c.code}</span></span>} onClose={onClose}
    footer={<><button className="btn" onClick={() => setEdit(true)}><I.Pencil size={14} />Edit</button></>}>
    <ErrorBox e={err} />
    <div className="grid g4 mb">
      <Stat icon={<I.Users size={18} />} label="Leads" value={c.leads} sub={`${c.enquiries} enquiries`} />
      <Stat icon={<I.MapPinned size={18} />} label="Site visits" value={c.visits} />
      <Stat icon={<I.BadgeCheck size={18} />} label="Booked" value={c.booked} color="var(--c-success)" />
      <Stat icon={<I.IndianRupee size={18} />} label="Spent" value={inr(c.spent)} sub={`${c.budget ? `of ${inr(c.budget)} · ` : ''}${c.leads ? `${inr(Math.round(c.spent / c.leads))} per lead` : ''}`} color="var(--c-warning)" />
    </div>
    <div className="row mb" style={{ gap: 12, alignItems: 'flex-start' }}>
      {c.tracking.form_path ? <><Qr text={link(c.code)} name={c.code} /><div className="small"><b>Campaign enquiry link</b><div><code style={{ wordBreak: 'break-all' }}>{link(c.code)}</code></div>
        <div className="muted mt">Put this QR on pamphlets / ads or use the link in posts. Each hoarding below has its own QR, so you see which spot brought the lead.</div></div></> : <div className="small muted">Open Sales CRM → Lead sources once to create the enquiry link.</div>}
    </div>
    <Tabs tabs={[['placements', `Hoardings / placements (${c.placements.length})`], ['spends', `Bills (${c.spends.length})`], ['leads', `Leads (${c.lead_list.length})`]]} value={tab} onChange={setTab} />
    {tab === 'placements' && <><div className="row mt mb"><button className="btn sm primary" onClick={() => setPl({})}><I.Plus size={13} />Add hoarding / placement</button></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Spot</th><th>Vendor · cost</th><th>Dates</th><th>Last check</th><th>Leads</th><th>QR</th><th></th></tr></thead><tbody>
        {c.placements.map((x: any) => <tr key={x.id}><td><div className="row" style={{ gap: 8 }}>{x.photo_file_id && <a href={fileUrl(x.photo_file_id)} target="_blank" rel="noreferrer"><img src={fileUrl(x.photo_file_id)} width={44} height={44} style={{ objectFit: 'cover', borderRadius: 6 }} alt="" /></a>}
          <div><b>{x.title}</b> <span className="small muted">{PK_LABEL[x.kind]}</span><div className="small muted">{x.address ?? ''}{x.lat != null && <> · <a href={`https://maps.google.com/?q=${x.lat},${x.lng}`} target="_blank" rel="noreferrer">map</a></>}</div></div></div></td>
          <td className="small">{x.vendor ?? '—'}<div>{x.cost != null ? inr(x.cost) : ''}</div></td>
          <td className="small">{x.installed_on ? fmtDate(x.installed_on) : '—'} → {x.expires_on ? fmtDate(x.expires_on) : '—'}{x.removed_on ? <div><Badge c="b-gray">Removed</Badge></div> : x.days_left != null && x.days_left <= 7 ? <div><Badge c={x.days_left < 0 ? 'b-red' : 'b-amber'}>{x.days_left < 0 ? 'Expired' : `${x.days_left} days left`}</Badge></div> : null}</td>
          <td className="small">{x.last_check ? <><Badge c={x.last_check.condition === 'ok' ? 'b-green' : 'b-red'}>{x.last_check.condition}</Badge> {fmtDate(x.last_check.at)}{x.last_check.note && <div className="muted">{x.last_check.note}</div>}</> : '—'}</td>
          <td>{x.leads}</td><td>{c.tracking.form_path && <Qr text={link(x.code)} name={x.code} />}</td>
          <td><div className="row" style={{ gap: 4 }}><button className="btn sm" onClick={() => setPl(x)}><I.Pencil size={12} /></button>
            <label className="btn sm"><I.Camera size={12} /><input type="file" hidden accept="image/*" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { await upload(`/crm/placements/${x.id}/photo`, f); toast('Photo saved ✓'); reload(); } catch (er) { setErr(er); } }} /></label></div></td></tr>)}
        {!c.placements.length && <tr><td colSpan={7} className="muted">No hoardings or placements yet.</td></tr>}
      </tbody></table></div></>}
    {tab === 'spends' && <><div className="row mt mb"><button className="btn sm primary" onClick={() => setSp({ spent_on: today() })}><I.Plus size={13} />Add bill</button><span className="small muted">Bills go to Accounts for approval. Only approved bills count as spent.</span></div>
      {sp && <div className="card mb"><div className="card-b form">
        <div className="fld"><label>Amount ₹</label><input type="number" value={sp.amount ?? ''} onChange={e => setSp({ ...sp, amount: e.target.value })} /></div>
        <div className="fld"><label>Date</label><input type="date" value={sp.spent_on} onChange={e => setSp({ ...sp, spent_on: e.target.value })} /></div>
        <div className="fld"><label>Vendor</label><input value={sp.vendor ?? ''} onChange={e => setSp({ ...sp, vendor: e.target.value })} /></div>
        <div className="fld"><label>For hoarding</label><select value={sp.placement_id ?? ''} onChange={e => setSp({ ...sp, placement_id: e.target.value })}><option value="">Whole campaign</option>{c.placements.map((x: any) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></div>
        <div className="fld full"><label>Note</label><input value={sp.note ?? ''} onChange={e => setSp({ ...sp, note: e.target.value })} /></div>
        <div className="fld"><label>Bill (photo / PDF)</label><input type="file" accept="image/*,.pdf" onChange={e => setSp({ ...sp, file: e.target.files?.[0] })} /></div>
        <div className="fld"><button className="btn primary" disabled={!sp.amount} onClick={addSpend}><I.Send size={14} />Send to Accounts</button> <button className="btn" onClick={() => setSp(null)}>Cancel</button></div>
      </div></div>}
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Date</th><th>Amount</th><th>Vendor</th><th>Bill</th><th>Status</th></tr></thead><tbody>
        {c.spends.map((s: any) => <tr key={s.id}><td>{fmtDate(s.spent_on)}</td><td><b>{inr(s.amount)}</b></td><td>{s.vendor ?? ''}<div className="small muted">{s.note ?? ''}</div></td>
          <td>{s.bill_file_id ? <a className="btn sm" href={fileUrl(s.bill_file_id)} target="_blank" rel="noreferrer"><I.Eye size={12} /></a> : '—'}</td>
          <td><Badge c={s.status === 'approved' ? 'b-green' : s.status === 'rejected' ? 'b-red' : 'b-amber'}>{s.status}</Badge>{s.review_note && <div className="small muted">{s.review_note}</div>}</td></tr>)}
        {!c.spends.length && <tr><td colSpan={5} className="muted">No bills yet.</td></tr>}
      </tbody></table></div></>}
    {tab === 'leads' && <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Lead</th><th>From</th><th>Status</th><th>Date</th></tr></thead><tbody>
      {c.lead_list.map((l: any) => <tr key={l.id}><td><a href={`/crm/leads/?id=${l.id}`}><b>{l.name}</b></a></td><td>{l.placement ?? l.source}</td><td><Badge s={l.status}>{l.status}</Badge></td><td>{fmtDate(l.created_at)}</td></tr>)}
      {!c.lead_list.length && <tr><td colSpan={4} className="muted">No leads yet.</td></tr>}
    </tbody></table></div>}
    {edit && <CampaignForm c={c} onClose={() => setEdit(false)} onSaved={reload} />}
    {pl && <PlacementForm campaignId={id} p={pl} onClose={() => setPl(null)} onSaved={reload} />}
  </Modal>;
}

function Report() {
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const r = useLoad<any>(`/crm/campaign-report?from=${from}&to=${to}`, [from, to]);
  if (r.error) return <ErrorBox e={r.error} />; const x = r.data; if (!x) return null;
  return <>
    <div className="row mb" style={{ gap: 6 }}><span className="small muted">From</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><span className="small muted">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>
    <div className="grid g2 mb">
      <div className="card"><div className="card-b"><b>Leads by source</b><div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Source</th><th>Leads</th><th>Visits</th><th>Booked</th></tr></thead><tbody>
        {x.by_source.map((s: any) => <tr key={s.source}><td>{s.source}</td><td>{s.leads}</td><td>{s.visits}</td><td>{s.booked}</td></tr>)}</tbody></table></div></div></div>
      <div className="card"><div className="card-b"><b>Hoardings ending in 30 days</b><div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Spot</th><th>Campaign</th><th>Ends</th></tr></thead><tbody>
        {x.expiring.map((p: any) => <tr key={p.id}><td>{p.title}</td><td>{p.campaign}</td><td><Badge c={p.days_left < 0 ? 'b-red' : p.days_left <= 7 ? 'b-amber' : 'b-gray'}>{p.days_left < 0 ? 'Expired' : `${p.days_left} days`}</Badge></td></tr>)}
        {!x.expiring.length && <tr><td colSpan={3} className="muted">None</td></tr>}</tbody></table></div></div></div>
    </div>
    <div className="card mb"><div className="card-b"><b>Campaigns</b><div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Campaign</th><th>Project</th><th>Leads</th><th>Booked</th><th>Spent</th><th>Per lead</th><th>Per booking</th></tr></thead><tbody>
      {x.by_campaign.map((c: any) => <tr key={c.id}><td><b>{c.name}</b> <span className="small muted">{c.source}</span></td><td>{c.project ?? 'All'}</td><td>{c.leads}</td><td>{c.booked}</td><td>{inr(c.spent)}</td><td>{c.cost_per_lead != null ? inr(c.cost_per_lead) : '—'}</td><td>{c.cost_per_booking != null ? inr(c.cost_per_booking) : '—'}</td></tr>)}
    </tbody></table></div></div></div>
    <div className="card"><div className="card-b"><b>Marketing spend by project</b><div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Project</th><th>Campaigns</th><th>Spent</th></tr></thead><tbody>
      {x.by_project.map((p: any) => <tr key={p.id}><td>{p.name}</td><td>{p.campaigns}</td><td>{inr(p.spent)}</td></tr>)}{!x.by_project.length && <tr><td colSpan={3} className="muted">None</td></tr>}</tbody></table></div></div></div>
  </>;
}

/** Accounts: marketing bills waiting for approval. */
export function MarketingBills() {
  const toast = useToast(); const [st, setSt] = useState('pending'); const l = useLoad<any[]>(`/crm/campaign-spends?status=${st}`, [st]); const [err, setErr] = useState<any>(null);
  const decide = async (id: number, decision: string) => { const note = decision === 'reject' ? prompt('Why is it rejected?') : undefined; if (decision === 'reject' && !note) return;
    setErr(null); try { await post(`/crm/campaign-spends/${id}/review`, { decision, note }); toast(decision === 'approve' ? 'Approved ✓' : 'Rejected'); l.reload(); } catch (e) { setErr(e); } };
  return <><ErrorBox e={err || l.error} /><Tabs tabs={[['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected']]} value={st} onChange={setSt} />
    <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Date</th><th>Campaign</th><th>Amount</th><th>Vendor</th><th>Bill</th><th>Added by</th><th></th></tr></thead><tbody>
      {l.data?.map(s => <tr key={s.id}><td>{fmtDate(s.spent_on)}</td><td><b>{s.campaign}</b><div className="small muted">{s.project ?? ''}</div></td><td><b>{inr(s.amount)}</b></td><td>{s.vendor ?? ''}<div className="small muted">{s.note ?? ''}</div></td>
        <td>{s.bill_file_id ? <a className="btn sm" href={fileUrl(s.bill_file_id)} target="_blank" rel="noreferrer"><I.Eye size={12} /></a> : '—'}</td><td className="small">{s.created_by_email}</td>
        <td>{s.status === 'pending' && <div className="row" style={{ gap: 4 }}><button className="btn sm success" onClick={() => decide(s.id, 'approve')}><I.Check size={12} />Approve</button><button className="btn sm" onClick={() => decide(s.id, 'reject')}><I.X size={12} />Reject</button></div>}</td></tr>)}
      {l.data && !l.data.length && <tr><td colSpan={7} className="muted">Nothing here.</td></tr>}
    </tbody></table></div></>;
}

export function CampaignsPage() {
  const { can } = useApp(); const isMkt = can('crm.campaigns', 'crm.leads.all'); const isAcc = can('payments.record', 'accounts.manage');
  const [tab, setTab] = useState(isMkt ? 'campaigns' : 'bills'); const [st, setSt] = useState('');
  const l = useLoad<any[]>(isMkt ? `/crm/campaigns${st ? `?status=${st}` : ''}` : null, [st, isMkt]); const [open, setOpen] = useState<number | null>(null); const [neu, setNeu] = useState(false);
  const all = l.data ?? []; const sum = (k: string) => all.reduce((a, c) => a + Number(c[k] ?? 0), 0);
  return <>
    <PageHead title="Marketing campaigns" sub="Every enquiry from a campaign goes into the same CRM lead list with its source, campaign and hoarding.">
      {isMkt && <button className="btn primary" onClick={() => setNeu(true)}><I.Plus size={14} />New campaign</button>}</PageHead>
    <Tabs tabs={[...(isMkt ? [['campaigns', 'Campaigns'], ['report', 'Report'], ['sources', 'Lead sources']] as [string, string][] : []), ...(isAcc || can('crm.leads.all') ? [['bills', 'Marketing bills'] as [string, string]] : [])]} value={tab} onChange={setTab} />
    <div className="mt" />
    {tab === 'campaigns' && <>
      <div className="grid g4 mb">
        <Stat icon={<I.Megaphone size={20} />} label="Running" value={all.filter(c => c.status === 'running').length} color="var(--c-success)" onClick={() => setSt('running')} />
        <Stat icon={<I.Users size={20} />} label="Leads" value={sum('leads')} />
        <Stat icon={<I.BadgeCheck size={20} />} label="Booked" value={sum('booked')} color="var(--c-primary)" />
        <Stat icon={<I.IndianRupee size={20} />} label="Spent" value={inr(sum('spent'))} sub={sum('spend_pending') ? `${inr(sum('spend_pending'))} waiting approval` : undefined} color="var(--c-warning)" />
      </div>
      <div className="card"><div className="card-b">
        <Tabs tabs={[['', 'All'], ['running', 'Running'], ['planned', 'Planned'], ['completed', 'Completed']]} value={st} onChange={setSt} />
        <ErrorBox e={l.error} />
        <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Campaign</th><th>Source</th><th>Project</th><th>Dates</th><th>Placements</th><th>Leads</th><th>Booked</th><th>Spent / budget</th></tr></thead><tbody>
          {all.map(c => <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(c.id)}><td><b>{c.name}</b> <Badge c={CS[c.status]}>{CS_LABEL[c.status]}</Badge><div className="small muted">{CT_LABEL[c.ctype]} · {c.owner_name ?? ''}</div></td>
            <td>{c.source}</td><td>{c.project ?? 'All'}</td><td className="small">{c.start_date ? fmtDate(c.start_date) : '—'} → {c.end_date ? fmtDate(c.end_date) : '—'}</td><td>{c.placements}</td><td>{c.leads}</td><td>{c.booked}</td>
            <td>{inr(c.spent)}{c.budget ? <span className="small muted"> / {inr(c.budget)}</span> : null}</td></tr>)}
          {l.data && !all.length && <tr><td colSpan={8} className="muted">No campaigns yet.</td></tr>}
        </tbody></table></div></div></div></>}
    {tab === 'report' && <Report />}
    {tab === 'sources' && <SourceManager />}
    {tab === 'bills' && <MarketingBills />}
    {open && <CampaignDetail id={open} onClose={() => setOpen(null)} onChanged={l.reload} />}
    {neu && <CampaignForm c={{}} onClose={() => setNeu(false)} onSaved={id => { l.reload(); setOpen(id); }} />}
  </>;
}
