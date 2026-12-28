'use client';
import { useMemo, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { DataTable } from '@/components/DataTable';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { api, post, upload, inr, fmtDate, fmtDT, fileUrl } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { NumCards } from '@/components/EasyView';
import { BuyerPossession } from '@/components/CrmCustomers';
import { CustomerLoan, PartnerLoans } from '@/components/LoanConnect';
import { PartnerProfile } from '@/components/SalesExtras';

/* Sales CRM part 2: payment schedule & demands, documents, buyer / partner logins, help desk, and the two outside portals. */
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(1)} L` : inr(x); };
const SCH_C: Record<string, string> = { paid: 'b-green', part: 'b-amber', due: 'b-orange', overdue: 'b-red', upcoming: 'plain' };
export const SchState = ({ s, late }: { s: string; late?: number }) => <Badge c={SCH_C[s] ?? ''}>{s === 'overdue' ? `late ${late} days` : s === 'part' ? 'part paid' : s}</Badge>;
const wa = (p: string, t: string) => `https://wa.me/91${p}?text=${encodeURIComponent(t)}`;
/** Payment status for the customer: sale value, received, balance, due now, next instalment + a statement PDF link (works 15 days). Needs payment rights. */
export function StatementShare({ bookingId, onClose }: { bookingId: number; onClose: () => void }) {
  const [r, setR] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const make = async () => { setBusy(true); setErr(null); try { setR(await post(`/crm/bookings/${bookingId}/statement-share`)); } catch (e) { setErr(e); } setBusy(false); };
  const msg = r ? `${r.text}\n${location.origin}${r.path}` : '';
  return <Modal title="Send payment statement" onClose={onClose}><ErrorBox e={err} />
    {!r ? <><p className="muted small">The customer gets a short WhatsApp message with sale value, received, balance, amount due now and the next instalment, plus a link to the full statement (PDF, works for 15 days).</p>
      <button className="btn primary" disabled={busy} onClick={make}><I.FileText size={15} />Prepare statement</button></> : <>
      <div className="grid g2">{[['Sale value', r.summary.net], ['Received', r.summary.received], ['Balance', r.summary.balance], ['Due now', r.summary.overdue]].map(([k, v]) => <div key={k as string} className="kv"><span className="muted">{k}</span><b>{inr(v)}</b></div>)}</div>
      {r.summary.next && <div className="small mt">Next: {r.summary.next.stage} – {inr(r.summary.next.amount)}{r.summary.next.due_date ? ` (${fmtDate(r.summary.next.due_date)})` : ''}</div>}
      <textarea readOnly value={msg} rows={8} className="mt" style={{ width: '100%' }} />
      <div className="row mt"><a className="btn primary" href={wa(String(r.phone ?? '').replace(/\D/g, '').slice(-10), msg)} target="_blank" rel="noreferrer"><WaIcon size={15} />Send on WhatsApp</a>
        <a className="btn" href={`${location.origin}${r.path}`} target="_blank" rel="noreferrer"><I.Eye size={15} />Open PDF</a></div></>}
  </Modal>;
}

/** One-time password for a buyer / partner login: shown once, sent privately to that person's own WhatsApp. */
export function LoginShare({ r, name, onClose }: { r: any; name: string; onClose: () => void }) {
  const toast = useToast();
  return <Modal title={`Login for ${name}`} onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
    {r.error ? <div className="err">{r.error}</div> : !r.temporary_password ? <div className="note">This person already has a login (mobile <b>{r.login}</b>). Use “Reset password” only if they forgot it.</div> : <>
      <div className="warn">Shown only once. Send it only to <b>{name}</b>'s own WhatsApp – never in a group.</div>
      <div className="grid g2 mt"><div className="card card-in"><div className="small muted">Login (mobile)</div><div className="mono" style={{ fontSize: 20 }}>{r.login}</div></div><div className="card card-in"><div className="small muted">Temporary password</div><div className="mono" style={{ fontSize: 20 }}>{r.temporary_password}</div></div></div>
      <div className="row mt"><a className="btn primary" href={wa(r.phone ?? r.login, r.whatsapp_text)} target="_blank" rel="noreferrer"><WaIcon size={15} />Send on WhatsApp</a><button className="btn" onClick={() => navigator.clipboard?.writeText(r.whatsapp_text).then(() => toast('Copied'))}><I.Copy size={14} />Copy message</button></div>
      {r.link && <div className="small mt">Login link: <a href={r.link} target="_blank" rel="noreferrer">{r.link}</a></div>}
      <p className="small muted mt">They open {r.link ? 'the link' : 'the app or sdihrms.com'}, log in with this mobile number and password, and can change the password themselves.</p></>}
  </Modal>;
}

/** Inside a booking: instalments, demand reminder, documents, buyer login, requests. */
/** `part`: 'pay' = schedule and demand only, 'docs' = documents, buyer login and requests only. */
export function PostSales({ booking, onChanged, part }: { booking: any; onChanged?: () => void; part?: 'pay' | 'docs' }) {
  const docTypes = useLoad<any>('/crm/masters'); const [stm, setStm] = useState(false);
  const P = useLoad<any>(`/crm/bookings/${booking.id}/post-sales`); const plans = useLoad<any[]>('/crm/plans'); const { can } = useApp(); const toast = useToast();
  const [doc, setDoc] = useState<{ title: string; file: File | null } | null>(null); const [login, setLogin] = useState<any>(null); const [err, setErr] = useState<any>(null); const p = P.data;
  if (!p) return <div className="muted mt">Loading payment schedule…</div>;
  const due = p.schedule.filter((s: any) => ['due', 'overdue', 'part'].includes(s.state));
  const demandText = `Namaste ${booking.buyer_name.split(' ')[0]} ji, Shree Deshik Infra – ${booking.project} unit ${booking.unit}.\nPayment due: ${due.map((s: any) => `${s.stage} ₹${Math.round(s.balance).toLocaleString('en-IN')}`).join(', ')}\nTotal ₹${Math.round(p.due_now).toLocaleString('en-IN')}. Please pay by RTGS / UPI and share the reference. Thank you.`;
  return <>{stm && <StatementShare bookingId={booking.id} onClose={() => setStm(false)} />}
    <ErrorBox e={err} />
    {part !== 'docs' && <><h3>Payment schedule <span className="muted small">({booking.plan})</span>{(can('crm.leads.all') || can('crm.receipts')) && <select className="right" style={{ fontSize: 12 }} value="" onChange={async e => { if (!e.target.value || !confirm('Re-create the schedule with this plan?')) return; try { await post(`/crm/bookings/${booking.id}/schedule`, { plan_id: Number(e.target.value) }); toast('Payment plan changed'); P.reload(); } catch (x) { setErr(x); } }}><option value="">Change plan…</option>{plans.data?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</h3>
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>#</th><th>Stage</th><th className="num">%</th><th className="num">Amount</th><th>Due date</th><th className="num">Paid</th><th>Status</th></tr></thead>
      <tbody>{p.schedule.map((s: any) => <tr key={s.id}><td>{s.seq}</td><td>{s.stage}<div className="small muted">{s.trigger === 'stage' ? 'when construction stage is done' : s.trigger === 'days' ? 'fixed date' : 'on booking'}</div></td><td className="num">{s.pct}</td><td className="num">{inr(s.amount)}</td><td>{s.due_date ? fmtDate(s.due_date) : '—'}</td><td className="num">{inr(s.paid)}</td><td><SchState s={s.state} late={s.late_days} /></td></tr>)}</tbody></table></div>
    {p.due_now > 0 && <div className="row mt"><b style={{ color: 'var(--c-danger)' }}>Due now {inr(p.due_now)}</b><a className="btn sm" href={wa(booking.phone, demandText)} target="_blank" rel="noreferrer"><I.Send size={13} />Send demand on WhatsApp</a>{can('crm.field.payments') && <button className="btn sm" onClick={() => setStm(true)}><I.FileText size={13} />Full statement</button>}</div>}
    </>}
    {part !== 'pay' && <><h3>Documents <button className="btn sm right" onClick={() => setDoc({ title: 'Allotment letter', file: null })}><I.Upload size={13} />Upload</button></h3>
    {doc && <div className="card card-in mb"><div className="form"><div className="fld"><label>Title</label><select value={doc.title} onChange={e => setDoc({ ...doc, title: e.target.value })}>{[...new Set(['Allotment letter', 'Agreement for sale', 'Booking form', 'Payment receipt', 'Demand letter', 'Sale deed', 'NOC for bank loan', 'Possession letter', ...(docTypes.data?.document_type ?? []).map((x: any) => x.name), 'Other'])].map(x => <option key={x}>{x}</option>)}</select></div><div className="fld"><label>PDF or photo</label><input type="file" accept=".pdf,image/*" onChange={e => setDoc({ ...doc, file: e.target.files?.[0] ?? null })} /></div></div>
      <div className="row mt"><button className="btn primary" disabled={!doc.file} onClick={async () => { try { await upload(`/crm/bookings/${booking.id}/documents`, doc.file!, { title: doc.title }); toast('Uploaded – buyer can see it in the app'); setDoc(null); P.reload(); } catch (x) { setErr(x); } }}>Save</button><button className="btn" onClick={() => setDoc(null)}>Cancel</button></div></div>}
    {p.documents.map((d: any) => <div key={d.id} className="kv"><a href={fileUrl(d.file_id)} target="_blank" rel="noreferrer">{d.title}</a><span className="muted small">{fmtDT(d.created_at)}{d.visible_to_buyer ? ' · buyer can see' : ''}</span></div>)}{!p.documents.length && !doc && <div className="muted small">No documents yet</div>}
    <h3>Buyer login</h3>
    <div className="kv"><span>{p.login ? <>Mobile <b>{booking.phone}</b> · {p.login.last_login_at ? `last seen ${fmtDT(p.login.last_login_at)}` : 'not logged in yet'}</> : 'No login yet – the buyer can see payments, documents and construction updates in the app'}</span>
      <span className="row"><button className="btn sm" onClick={async () => { try { setLogin(await post(`/crm/bookings/${booking.id}/login`, {})); P.reload(); } catch (x) { setErr(x); } }}>{p.login ? 'Check' : 'Create login'}</button>{p.login && <button className="btn sm" onClick={async () => { if (!confirm('Make a new password for the buyer?')) return; try { setLogin(await post(`/crm/bookings/${booking.id}/login`, { reset: true })); } catch (x) { setErr(x); } }}>Reset password</button>}</span></div>
    {p.requests.length > 0 && <><h3>Buyer requests</h3>{p.requests.map((q: any) => <div key={q.id} className="kv"><span><b>{q.subject}</b> – {q.message}{q.reply && <div className="small muted">↳ {q.reply}</div>}</span><Badge s={q.status === 'open' ? 'pending' : 'approved'}>{q.status}</Badge></div>)}</>}
    </>}
    {login && <LoginShare r={login} name={booking.buyer_name} onClose={() => { setLogin(null); onChanged?.(); }} />}
  </>;
}

/** Inventory setup: mark a construction stage done (raises the demand to every buyer) and post construction updates. */
export function StagesAndUpdates({ projectId }: { projectId: number }) {
  const S = useLoad<any[]>(`/crm/projects/${projectId}/stages`, [projectId]); const U = useLoad<any[]>(`/crm/projects/${projectId}/updates`, [projectId]); const toast = useToast();
  const [txt, setTxt] = useState(''); const [photo, setPhoto] = useState<File | null>(null); const [err, setErr] = useState<any>(null);
  return <><h3>Construction stages → demands</h3><p className="muted small">When a stage is finished at site, press <b>Done</b>: every buyer of this project gets the instalment for that stage (due in 15 days) and a notification in the app.</p><ErrorBox e={err} />
    {S.data?.map(s => <div key={s.stage} className="kv"><span><b>{s.stage}</b> <span className="muted small">{s.bookings} buyers · {inr(s.pending_amount)} to demand</span></span>{s.done ? <Badge c="b-green">done {fmtDate(s.done.done_on)}</Badge> : <button className="btn sm primary" onClick={async () => { if (!confirm(`Mark "${s.stage}" done and send the demand to ${s.bookings} buyers?`)) return; try { const r = await post(`/crm/projects/${projectId}/stage-done`, { stage: s.stage }); toast(`Demand sent to ${r.demands} buyers (${cr(r.amount)})`); S.reload(); U.reload(); } catch (x) { setErr(x); } }}>Done</button>}</div>)}
    <h3>Construction update for buyers</h3>
    <div className="form"><div className="fld full"><label>Update</label><input value={txt} onChange={e => setTxt(e.target.value)} placeholder="e.g. 3rd floor slab cast today" /></div><div className="fld"><label>Photo (optional)</label><input type="file" accept="image/*" onChange={e => setPhoto(e.target.files?.[0] ?? null)} /></div></div>
    <button className="btn primary mt" disabled={!txt.trim()} onClick={async () => { try { if (photo) await upload(`/crm/projects/${projectId}/updates`, photo, { text: txt }); else { const f = new FormData(); f.append('text', txt); await api(`/crm/projects/${projectId}/updates`, { method: 'POST', form: f }); } toast('Posted – buyers notified'); setTxt(''); setPhoto(null); U.reload(); } catch (x) { setErr(x); } }}><I.Send size={14} />Post to buyers</button>
    {U.data?.slice(0, 8).map(u => <div key={u.id} className="kv"><span>{u.text}{u.photo_file_id && <> · <a href={fileUrl(u.photo_file_id)} target="_blank" rel="noreferrer">photo</a></>}</span><span className="muted small">{fmtDT(u.created_at)}</span></div>)}
  </>;
}

/** Channel partner: login and commission statement / payouts (inside the Partners page). */
function PartnerProjects({ p }: { p: any }) {
  const P = useLoad<any[]>('/crm/all-projects'); const toast = useToast(); const [ids, setIds] = useState<number[] | null>(p.project_ids ?? null); const [err, setErr] = useState<any>(null);
  const save = async (x: number[] | null) => { setErr(null); try { await api(`/crm/partners/${p.id}/projects`, { method: 'PATCH', body: { project_ids: x } }); setIds(x); toast('Saved – the partner sees only these projects'); } catch (e) { setErr(e); } };
  const list = (P.data ?? []).filter((x: any) => x.for_sale !== false);
  return <><h3>Projects this partner can see</h3><ErrorBox e={err} />
    <div className="row wrap" style={{ gap: 12 }}><label className="check"><input type="radio" checked={!ids} onChange={() => save(null)} /> All projects for sale</label><label className="check"><input type="radio" checked={!!ids} onChange={() => save(list.slice(0, 1).map((x: any) => x.id))} /> Only selected</label></div>
    {ids && <div className="row wrap mt" style={{ gap: 12 }}>{list.map((x: any) => <label key={x.id} className="check"><input type="checkbox" checked={ids.includes(x.id)} onChange={e => { const n = e.target.checked ? [...ids, x.id] : ids.filter(i => i !== x.id); if (n.length) save(n); }} /> {x.name}</label>)}</div>}
    <p className="small muted">The partner app shows inventory (available / sold) only of these projects.</p></>;
}

export function PartnerDetail({ p, onClose }: { p: any; onClose: () => void }) {
  const S = useLoad<any>(`/crm/partners/${p.id}/statement`); const toast = useToast(); const [login, setLogin] = useState<any>(null); const [pay, setPay] = useState<any>(null); const [err, setErr] = useState<any>(null); const s = S.data;
  const earned = s?.bookings.reduce((a: number, b: any) => a + b.commission, 0) ?? 0, paid = s?.payouts.reduce((a: number, b: any) => a + b.amount, 0) ?? 0;
  return <Modal size="lg" title={p.name} onClose={onClose}><ErrorBox e={err} />
    <div className="grid g3 mb"><Stat icon={<I.BadgeCheck size={18} />} label="Bookings" value={s?.bookings.length ?? '…'} /><Stat icon={<I.IndianRupee size={18} />} label="Commission earned" value={cr(earned)} color="#E4773C" /><Stat icon={<I.Wallet size={18} />} label="Paid" value={cr(paid)} sub={`Due ${cr(earned - paid)}`} color="var(--c-success)" /></div>
    <div className="kv"><span>Partner login: {s?.login ? <b>mobile {s.login.login_phone}{s.login.last_login_at ? ` · last seen ${fmtDT(s.login.last_login_at)}` : ''}</b> : <span className="muted">none yet – the partner can add leads and see inventory & commission in the app</span>}</span>
      <span className="row"><button className="btn sm primary" onClick={async () => { try { setLogin(await post(`/crm/partners/${p.id}/login`, {})); S.reload(); } catch (x) { setErr(x); } }}>{s?.login ? 'Check' : 'Create login'}</button>{s?.login && <button className="btn sm" onClick={async () => { if (!confirm('New password for this partner?')) return; try { setLogin(await post(`/crm/partners/${p.id}/login`, { reset: true })); } catch (x) { setErr(x); } }}>Reset password</button>}</span></div>
    <PartnerProfile p={p} />
    <PartnerProjects p={p} />
    <h3>Bookings & commission <button className="btn sm right" onClick={() => setPay({ amount: '', paid_on: new Date().toISOString().slice(0, 10) })}><I.Plus size={13} />Record payout</button></h3>
    {pay && <div className="card card-in mb"><div className="form"><div className="fld"><label>Booking</label><select value={pay.booking_id ?? ''} onChange={e => setPay({ ...pay, booking_id: Number(e.target.value) || undefined })}><option value="">General</option>{s?.bookings.map((b: any) => <option key={b.id} value={b.id}>{b.buyer_name} – {b.unit}</option>)}</select></div><div className="fld"><label>Amount (₹)</label><input type="number" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} /></div><div className="fld"><label>Date</label><input type="date" value={pay.paid_on} onChange={e => setPay({ ...pay, paid_on: e.target.value })} /></div><div className="fld"><label>Reference</label><input value={pay.reference ?? ''} onChange={e => setPay({ ...pay, reference: e.target.value })} /></div></div>
      <div className="row mt"><button className="btn primary" onClick={async () => { try { await post(`/crm/partners/${p.id}/payouts`, { ...pay, amount: Number(pay.amount) }); toast('Payout recorded – partner notified'); setPay(null); S.reload(); } catch (x) { setErr(x); } }}>Save</button><button className="btn" onClick={() => setPay(null)}>Cancel</button></div></div>}
    {s && <DataTable rows={s.bookings} search={false} cols={[{ key: 'buyer_name', label: 'Buyer', render: r => <b>{r.buyer_name}</b> }, { key: 'unit', label: 'Unit', render: r => `${r.project} · ${r.unit}` }, { key: 'booked_on', label: 'Booked', render: r => fmtDate(r.booked_on) }, { key: 'net', label: 'Sale', num: true, render: r => cr(r.net) }, { key: 'commission', label: 'Commission', num: true, render: r => inr(r.commission) }, { key: 'paid', label: 'Paid', num: true, render: r => inr(r.paid) }]} />}
    {login && <LoginShare r={login} name={p.contact_person || p.name} onClose={() => setLogin(null)} />}
  </Modal>;
}

/** Customer help desk. */
export function CrmRequests() {
  const [tab, setTab] = useState('open'); const R = useLoad<any[]>(`/crm/requests?status=${tab}`, [tab]); const toast = useToast(); const [r, setR] = useState<any>(null); const [txt, setTxt] = useState('');
  return <><PageHead title="Buyer requests" sub="Questions buyers send from their app – reply here, they get a notification." />
    <Tabs tabs={[['open', 'Open'], ['replied', 'Replied'], ['closed', 'Closed'], ['', 'All']]} value={tab} onChange={setTab} />
    <div className="card"><DataTable rows={R.data} loading={R.loading} onRow={x => { setR(x); setTxt(x.reply ?? ''); }} cols={[{ key: 'created_at', label: 'When', render: x => fmtDT(x.created_at) }, { key: 'buyer_name', label: 'Buyer', render: x => <div><b>{x.buyer_name}</b><div className="small muted">{x.project} · {x.unit}</div></div> }, { key: 'subject', label: 'Subject', render: x => <div><b>{x.subject}</b><div className="small muted">{x.message}</div></div> }, { key: 'status', label: 'Status', render: x => <Badge s={x.status === 'open' ? 'pending' : 'approved'}>{x.status}</Badge> }]} /></div>
    {r && <Modal title={r.subject} onClose={() => setR(null)} footer={<><button className="btn" onClick={async () => { await post(`/crm/requests/${r.id}/reply`, { reply: txt, close: true }); toast('Closed'); setR(null); R.reload(); }}>Reply & close</button><button className="btn primary" disabled={!txt.trim()} onClick={async () => { await post(`/crm/requests/${r.id}/reply`, { reply: txt }); toast('Reply sent'); setR(null); R.reload(); }}>Send reply</button></>}>
      <p><b>{r.buyer_name}</b> ({r.phone}) · {r.project} {r.unit}</p><div className="note">{r.message}</div><div className="fld mt"><label>Reply</label><textarea value={txt} onChange={e => setTxt(e.target.value)} /></div></Modal>}</>;
}

/** Accounts: instalments due / late across all buyers. */
function PayFollowUp({ r, onClose, onDone }: { r: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const d = new Date(Date.now() + 3 * 864e5); d.setHours(11, 0, 0, 0);
  const [note, setNote] = useState(''); const [next, setNext] = useState(new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16)); const [err, setErr] = useState<any>(null); const [hist, setHist] = useState<any[] | null>(null);
  const save = async () => { setErr(null); try { const x = await post(`/crm/bookings/${r.id}/followup`, { note, next_at: next ? new Date(next).toISOString() : undefined }); setHist(x.history); toast('Follow-up saved'); onDone(); } catch (e) { setErr(e); } };
  return <Modal title={`Payment follow-up · ${r.buyer_name} · ${r.unit}`} onClose={onClose} footer={<><a className="btn" href={`tel:${r.phone}`}><I.Phone size={14} />Call</a><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={!note.trim()} onClick={save}>Save</button></>}>
    <ErrorBox e={err} /><p className="small muted" style={{ marginTop: 0 }}>Balance {inr(r.balance)} · last remark: {r.last_note ?? '—'}</p>
    <div className="form"><div className="fld full"><label>What did the buyer say? *</label><textarea value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Loan sanction next week, will pay ₹2 L on 10th" /></div>
      <div className="fld"><label>Next follow-up</label><input type="datetime-local" value={next} onChange={e => setNext(e.target.value)} /></div></div>
    {hist && <div className="mt small">{hist.map((h, i) => <div key={i}>• {fmtDT(h.at)} – {h.note}</div>)}</div>}
  </Modal>;
}

export function CrmDues() {
  const D = useLoad<any[]>('/crm/dues'); const rows = D.data ?? []; const late = rows.filter(r => r.state === 'overdue' || (r.state === 'part' && r.late_days > 0));
  const [fu, setFu] = useState<any>(null); const [st, setSt] = useState<number | null>(null); const { can } = useApp(); const [q, setQ] = useState(''); const today = new Date(); today.setHours(23, 59, 59);
  const shown = useMemo(() => (D.data ?? []).filter(r => !q || (q === 'today' ? r.pay_followup_at && new Date(r.pay_followup_at) <= today : q === 'multi' ? r.units_of_buyer > 1 : true)), [D.data, q]);
  return <><PageHead title="Dues & demands" sub="Instalments due now, late, or falling due in the next 7 days. Buyers get automatic reminders in the app at 1, 7 and 15 days late." />
    {fu && <PayFollowUp r={fu} onClose={() => setFu(null)} onDone={() => { setFu(null); D.reload(); }} />}
    <div className="grid g3 mb"><Stat icon={<I.AlertTriangle size={18} />} label="Late" value={cr(late.reduce((a, r) => a + r.balance, 0))} sub={`${late.length} instalments`} color="var(--c-danger)" /><Stat icon={<I.Clock size={18} />} label="Due now" value={cr(rows.filter(r => ['due', 'part'].includes(r.state) && !r.late_days).reduce((a, r) => a + r.balance, 0))} color="#E4773C" /><Stat icon={<I.CalendarClock size={18} />} label="Next 7 days" value={cr(rows.filter(r => r.state === 'upcoming').reduce((a, r) => a + r.balance, 0))} /></div>
    <div className="card"><div className="toolbar"><div className="seg">{[['', 'All'], ['today', `Follow-up due (${rows.filter(r => r.pay_followup_at && new Date(r.pay_followup_at) <= today).length})`], ['multi', 'Buyers with 2+ units']].map(([k, l]) => <button key={k} className={q === k ? 'on' : ''} onClick={() => setQ(k)}>{l}</button>)}</div></div>
      <DataTable rows={shown} loading={D.loading} exportName="dues" cols={[{ key: 'buyer_name', label: 'Buyer', render: r => <div><b>{r.buyer_name}</b>{r.units_of_buyer > 1 && <> <Badge c="b-blue">{r.units_of_buyer} units</Badge></>}<div className="small muted">{r.phone}</div></div> }, { key: 'unit', label: 'Unit', render: r => `${r.project} · ${r.unit}` },
      { key: 'last_note', label: 'Last remark / next follow-up', render: r => <div style={{ maxWidth: 260 }}><div className="small">{r.last_note ?? '—'}</div>{r.pay_followup_at && <div className="small" style={{ color: new Date(r.pay_followup_at) <= today ? 'var(--c-danger)' : 'var(--c-muted)' }}>Next: {fmtDT(r.pay_followup_at)}</div>}</div> }, { key: 'stage', label: 'Instalment' }, { key: 'due_date', label: 'Due', render: r => fmtDate(r.due_date) }, { key: 'balance', label: 'Balance', num: true, render: r => <b>{inr(r.balance)}</b> }, { key: 'state', label: 'Status', render: r => <SchState s={r.state} late={r.late_days} /> },
      { key: 'a', label: '', sort: false, render: r => <a className="btn sm" href={wa(r.phone, `Namaste ${r.buyer_name.split(' ')[0]} ji, Shree Deshik Infra – ${r.project} unit ${r.unit}: ${r.stage} ₹${Math.round(r.balance).toLocaleString('en-IN')} is ${r.late_days ? `${r.late_days} days late` : 'due'}. Please pay at the earliest. Thank you.`)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}><I.Send size={13} />Remind</a> },
      { key: 'f', label: '', sort: false, render: r => <button className="btn sm" onClick={e => { e.stopPropagation(); setFu(r); }}><I.MessageSquarePlus size={13} />Follow-up</button> },
      { key: 's', label: '', sort: false, render: r => can('crm.field.payments') ? <button className="btn sm" title="Send full payment statement" onClick={e => { e.stopPropagation(); setSt(r.id); }}><I.FileText size={13} />Statement</button> : null }]} /></div>{st && <StatementShare bookingId={st} onClose={() => setSt(null)} />}</>;
}

/* ============================================================ outside portals */
export function PartnerPortal() {
  const M = useLoad<any>('/partner/me'); const L = useLoad<any[]>('/partner/leads'); const B = useLoad<any>('/partner/bookings'); const INV = useLoad<any>('/partner/inventory'); const toast = useToast();
  const [tab, setTab] = useState(() => typeof window !== 'undefined' && new URLSearchParams(location.search).get('tab') === 'loans' ? 'loans' : 'leads'); const [n, setN] = useState<any>(null); const [err, setErr] = useState<any>(null); const [pid, setPid] = useState<number | null>(null); const m = M.data;
  const units = (INV.data?.units ?? []).filter((u: any) => u.project_id === (pid ?? INV.data?.projects?.[0]?.id));
  return <><PageHead title={m ? `Namaste, ${m.partner.contact_person || m.partner.name}` : 'Partner'} sub={m ? `${m.partner.name} · commission ${m.partner.commission_pct}%` : ''}><button className="btn primary" onClick={() => setN({})}><I.UserPlus size={15} />Submit a customer</button></PageHead>
    {m && <div className="grid g4 mb"><Stat icon={<I.Users size={18} />} label="My customers" value={m.leads.total} sub={`${m.leads.open} in progress · ${m.leads.visited} visited`} /><Stat icon={<I.BadgeCheck size={18} />} label="Bookings" value={m.bookings} sub={cr(m.sales) + ' sales'} color="var(--c-success)" /><Stat icon={<I.IndianRupee size={18} />} label="Commission earned" value={cr(m.earned)} color="#E4773C" /><Stat icon={<I.Wallet size={18} />} label="Paid to you" value={cr(m.paid)} sub={`Due ${cr(m.due)}`} color="#7c3aed" /></div>}
    <Tabs tabs={[['leads', 'My customers'], ['inventory', 'Available units'], ['bookings', 'Bookings & commission'], ['team', 'My team'], ['loans', 'Home loans']]} value={tab} onChange={setTab} />
    {tab === 'leads' && <div className="card"><DataTable rows={L.data} loading={L.loading} cols={[{ key: 'name', label: 'Customer', render: r => <div><b>{r.name}</b><div className="small muted">{r.phone}</div></div> }, { key: 'project', label: 'Project' }, { key: 'created_at', label: 'Submitted', render: r => fmtDate(r.created_at) }, { key: 'last_visit', label: 'Site visit', render: r => r.last_visit ? fmtDT(r.last_visit) : '—' }, { key: 'status', label: 'Status', render: r => <Badge c={r.status === 'booked' ? 'b-green' : r.status === 'lost' ? 'b-red' : 'b-blue'}>{r.status.replace(/_/g, ' ')}{r.booked_unit ? ` · ${r.booked_unit}` : ''}</Badge> }]} /></div>}
    {tab === 'inventory' && INV.data && <div className="card"><div className="toolbar"><select value={pid ?? INV.data.projects?.[0]?.id ?? ''} onChange={e => setPid(Number(e.target.value))}>{INV.data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name} – {p.available} free</option>)}</select><span className="crm-legend right"><span><i className="available" />Available</span><span><i className="hold" />Hold</span><span><i className="sold" />Sold</span></span></div>
      <div className="card-b crm-units">{units.map((u: any) => <div key={u.id} className={`crm-unit ${u.status}`} title={`${u.config ?? ''} ${u.area_sqft ?? ''} sq ft ${u.facing ?? ''}`}>{u.label}<small>{u.status === 'available' && u.rate ? cr(u.rate) : u.status}</small></div>)}</div></div>}
    {tab === 'bookings' && B.data && <div className="card"><DataTable rows={B.data.bookings} cols={[{ key: 'buyer_name', label: 'Buyer', render: r => <b>{r.buyer_name}</b> }, { key: 'unit', label: 'Unit', render: r => `${r.project} · ${r.unit}` }, { key: 'booked_on', label: 'Booked', render: r => fmtDate(r.booked_on) }, { key: 'net', label: 'Sale value', num: true, render: r => cr(r.net) }, { key: 'commission', label: 'Commission', num: true, render: r => inr(r.commission) }, { key: 'paid', label: 'Paid', num: true, render: r => inr(r.paid) }]} /></div>}
    {tab === 'loans' && <PartnerLoans />}
    {tab === 'team' && <PartnerTeam />}
    {n && <Modal title="Submit a customer" onClose={() => setN(null)} footer={<button className="btn primary" onClick={async () => { try { await post('/partner/leads', { ...n, project_id: n.project_id || undefined, budget: n.budget || undefined }); toast('Customer submitted – our sales team will call within 15 minutes'); setN(null); setErr(null); L.reload(); M.reload(); } catch (e) { setErr(e); } }}>Submit</button>}>
      <ErrorBox e={err} /><div className="form"><div className="fld"><label>Customer name *</label><input value={n.name ?? ''} onChange={e => setN({ ...n, name: e.target.value })} /></div><div className="fld"><label>Mobile *</label><input inputMode="numeric" value={n.phone ?? ''} onChange={e => setN({ ...n, phone: e.target.value })} /></div>
        <div className="fld"><label>Project</label><select value={n.project_id ?? ''} onChange={e => setN({ ...n, project_id: Number(e.target.value) || undefined })}><option value="">—</option>{INV.data?.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div><div className="fld"><label>Budget (₹)</label><input type="number" value={n.budget ?? ''} onChange={e => setN({ ...n, budget: Number(e.target.value) || undefined })} /></div>
        <div className="fld full"><label>Note</label><textarea value={n.note ?? ''} onChange={e => setN({ ...n, note: e.target.value })} /></div></div></Modal>}
  </>;
}

export function CustomerPortal() {
  const C = useLoad<any>('/customer/me'); const toast = useToast(); const [i, setI] = useState(0); const [tab, setTab] = useState(() => typeof window !== 'undefined' && new URLSearchParams(location.search).get('tab') === 'loan' ? 'loan' : 'home'); const [q, setQ] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const bs = C.data?.bookings ?? []; const b = bs[i];
  if (C.data && !b) return <><PageHead title="My home" /><div className="card empty" style={{ padding: 40 }}>No active booking is linked to your mobile number yet. Please contact the sales team.</div></>;
  if (!b) return <div className="empty">Loading…</div>;
  const pct = b.net ? Math.round(b.received / b.net * 100) : 0;
  return <><PageHead title={`Namaste, ${b.buyer_name.split(' ')[0]} ji`} sub="Your home at Shree Deshik Infra">{bs.length > 1 && <select value={i} onChange={e => setI(Number(e.target.value))}>{bs.map((x: any, k: number) => <option key={x.id} value={k}>{x.project} · {x.unit}</option>)}</select>}<button className="btn primary" onClick={() => setQ({ subject: '', message: '' })}><I.LifeBuoy size={15} />Ask / request</button></PageHead>
    <div className="crm-hero rise"><div><small>{b.project}{b.location ? ` · ${b.location}` : ''}</small><h2>Unit {b.unit} · {b.config ?? ''}</h2><div className="row wrap" style={{ gap: 8 }}><span>Paid <b>{cr(b.received)}</b> of {cr(b.net)} ({pct}%)</span><span>Construction <b>{b.progress_pct}%</b></span>{b.due_now > 0 && <span style={{ background: '#e5544a' }}>Due now <b>{inr(b.due_now)}</b></span>}</div></div>
      <div style={{ textAlign: 'right' }}><div className="small" style={{ opacity: .8 }}>Your sales contact</div><b>{b.sales_person ?? '—'}</b>{b.sales_phone && <div><a style={{ color: '#fff' }} href={`tel:${b.sales_phone}`}>{b.sales_phone}</a></div>}</div></div>
    <div className="mt mb"><NumCards cards={[
      { k: 'v', label: 'Home value', value: cr(b.net), sub: `Booked ${fmtDate(b.booked_on)}`, color: '#14264B', icon: I.Home },
      { k: 'p', label: 'Paid so far', value: `${pct}%`, sub: `${cr(b.received)} paid · ${cr(b.balance)} left`, color: '#16a34a', icon: I.CircleCheck, pct },
      { k: 'n', label: b.due_now > 0 ? 'Pay now' : 'Next payment', value: b.due_now > 0 ? cr(b.due_now) : b.next ? cr(b.next.balance ?? b.next.amount) : 'All paid', sub: b.next ? `${b.next.stage}${b.next.due_date ? ` · ${fmtDate(b.next.due_date)}` : ''}` : 'Thank you', tone: b.due_now > 0 ? 'bad' : undefined, color: '#E06A37', icon: I.CalendarClock },
      { k: 'c', label: 'Construction', value: `${b.progress_pct ?? 0}%`, sub: b.updates[0] ? b.updates[0].text : 'Work progress at site', color: '#F2A33A', icon: I.HardHat, pct: b.progress_pct ?? 0 }]} /></div>
    <Tabs tabs={[['home', 'My home'], ['payments', 'Payments'], ['documents', `Documents (${b.documents.length})`], ['updates', 'Construction updates'], ['possession', 'Possession'], ['loan', 'Home loan'], ['help', `Requests (${b.requests.length})`]]} value={tab} onChange={setTab} />
    {tab === 'home' && <div className="ev-two">
      <section className="ev-card"><h3>My payment schedule</h3>{b.schedule.map((x: any) => <div key={x.id} className="ev-line"><span>{x.stage}<small>{x.due_date ? fmtDate(x.due_date) : 'when this stage is built'}</small></span><b>{inr(x.amount)}</b><SchState s={x.state} late={x.late_days} /></div>)}{!b.schedule.length && <p className="muted">Your schedule will appear here.</p>}
        {b.due_now > 0 && <button className="btn mt" onClick={() => setQ({ subject: 'Payment / receipt', message: `I want to pay ${inr(b.due_now)}. Please send the bank / UPI details.` })}><I.IndianRupee size={14} />Ask how to pay {inr(b.due_now)}</button>}</section>
      <div className="ev-stack"><section className="ev-card"><h3>Construction updates</h3>{b.updates.slice(0, 3).map((u: any) => <div key={u.id} className="ev-line"><span>{u.text}<small>{fmtDate(u.created_at)}{u.photo_file_id ? ' · photo' : ''}</small></span></div>)}{!b.updates.length && <p className="muted">No updates yet.</p>}{b.updates.length > 0 && <button className="btn sm mt" onClick={() => setTab('updates')}>See all with photos</button>}</section>
        <section className="ev-card"><h3>My documents</h3>{b.documents.slice(0, 5).map((d: any) => <div key={d.id} className="ev-line"><span>{d.title}</span><a className="btn sm" href={fileUrl(d.file_id)} target="_blank" rel="noreferrer"><I.Download size={13} />Open</a></div>)}{!b.documents.length && <p className="muted">Allotment letter, agreement and receipts will appear here.</p>}</section></div></div>}
    {tab === 'payments' && <div className="grid g2"><div className="card"><div className="card-h"><h3>Payment schedule – {b.plan}</h3></div><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Stage</th><th className="num">Amount</th><th>Due</th><th>Status</th></tr></thead><tbody>{b.schedule.map((s: any) => <tr key={s.id}><td>{s.stage}</td><td className="num">{inr(s.amount)}</td><td>{s.due_date ? fmtDate(s.due_date) : 'at stage'}</td><td><SchState s={s.state} late={s.late_days} /></td></tr>)}</tbody></table></div></div>
      {b.cost_sheet?.charges?.length > 0 && <div className="card"><div className="card-h"><h3>Cost sheet</h3></div><div className="card-b"><div className="kv"><span>Agreement value</span><b>{inr(b.cost_sheet.agreement_value)}</b></div>{b.cost_sheet.charges.map((x: any, i: number) => <div key={i} className="kv"><span>{x.name}</span><span>{inr(x.amount)}</span></div>)}<div className="kv"><b>Total cost</b><b>{inr(b.cost_sheet.total)}</b></div></div></div>}
      <div className="card"><div className="card-h"><h3>Receipts</h3></div><div className="card-b">{b.receipts.map((r: any) => <div key={r.receipt_no} className="kv"><span>{r.receipt_no} · {fmtDate(r.paid_on)} · {r.mode}</span><b>{inr(r.amount)}</b></div>)}{!b.receipts.length && <div className="muted">No payment yet</div>}
        {b.loan_bank && <div className="note mt">Home loan: {b.loan_bank} · {String(b.loan_status ?? '').replace('_', ' ')}</div>}</div></div></div>}
    {tab === 'documents' && <div className="card card-b">{b.documents.map((d: any) => <div key={d.id} className="kv"><span><I.FileText size={14} /> {d.title}</span><a className="btn sm" href={fileUrl(d.file_id)} target="_blank" rel="noreferrer">Open</a></div>)}{!b.documents.length && <div className="muted">Documents (allotment letter, agreement, receipts) will appear here.</div>}</div>}
    {tab === 'updates' && <div className="grid g2">{b.updates.map((u: any) => <div key={u.id} className="card">{u.photo_file_id && <img src={fileUrl(u.photo_file_id)} alt="" style={{ width: '100%', maxHeight: 260, objectFit: 'cover', borderRadius: '12px 12px 0 0' }} />}<div className="card-b"><b>{u.text}</b><div className="small muted">{fmtDT(u.created_at)}</div></div></div>)}{!b.updates.length && <div className="card empty">No updates yet</div>}</div>}
    {tab === 'possession' && <BuyerPossession bookingId={b.id} />}
    {tab === 'loan' && <CustomerLoan />}
    {tab === 'help' && <div className="card card-b">{b.requests.map((r: any) => <div key={r.id} className="kv"><span><b>{r.subject}</b> – {r.message}{r.reply && <div style={{ color: 'var(--c-success)' }}>↳ {r.reply}</div>}</span><Badge s={r.status === 'open' ? 'pending' : 'approved'}>{r.status}</Badge></div>)}{!b.requests.length && <div className="muted">No requests yet</div>}</div>}
    {q && <Modal title="Ask Shree Deshik Infra" onClose={() => setQ(null)} footer={<button className="btn primary" disabled={!q.subject || !q.message} onClick={async () => { try { await post('/customer/requests', { booking_id: b.id, ...q }); toast('Sent – we will reply soon'); setQ(null); C.reload(); } catch (e) { setErr(e); } }}>Send</button>}>
      <ErrorBox e={err} /><div className="fld"><label>Subject</label><select value={q.subject} onChange={e => setQ({ ...q, subject: e.target.value })}><option value="">Choose…</option>{['Payment / receipt', 'Home loan papers', 'Agreement / documents', 'Site visit', 'Change request', 'Possession', 'Other'].map(x => <option key={x}>{x}</option>)}</select></div>
      <div className="fld mt"><label>Message</label><textarea value={q.message} onChange={e => setQ({ ...q, message: e.target.value })} /></div></Modal>}
  </>;
}
export function Portal() { const { can, me } = useApp(); if (!me) return null; return me.role === 'channel_partner' || (can('partner.portal') && !can('customer.portal')) ? <PartnerPortal /> : <CustomerPortal />; }

/** Partner app: my sub-brokers, their sales and my team commission; ask to add a sub-broker (the sales team approves). */
function PartnerTeam() {
  const T = useLoad<any>('/partner/team'); const toast = useToast(); const [n, setN] = useState<any>(null); const [err, setErr] = useState<any>(null); const d = T.data;
  return <div className="grid" style={{ gap: 12 }}>
    {d && d.mode !== 'off' && <div className="grid g3"><Stat icon={<I.Network size={18} />} label="Team commission earned" value={inr(d.earned)} /><Stat icon={<I.Wallet size={18} />} label="Paid" value={inr(d.paid)} color="var(--c-success)" /><Stat icon={<I.Hourglass size={18} />} label="Due" value={inr(Math.max(0, d.earned - d.paid))} color="var(--c-warning)" /></div>}
    <div className="card"><div className="card-h"><I.Users size={16} /><h3>My sub-brokers</h3><button className="btn sm primary right" onClick={() => { setErr(null); setN({}); }}><I.UserPlus size={14} />Add sub-broker</button></div><div className="card-b">
      {T.error && <ErrorBox e={T.error} />}{d && !d.direct.length && <div className="empty">No sub-brokers yet. Add the brokers who work under you – the sales team approves them.</div>}
      {d?.direct.map((x: any) => <div key={x.id} className="kv"><span><b>{x.name}</b>{x.contact_person ? ` · ${x.contact_person}` : ''}</span><b>{x.is_active ? `${x.bookings} booking(s)` : <span className="badge b-amber">Waiting for approval</span>}</b></div>)}</div></div>
    {d && d.mode !== 'off' && d.bookings.length > 0 && <div className="card"><div className="card-h"><h3>Sales by my team</h3></div><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Sold by</th><th>Unit</th><th className="num">My %</th><th className="num">Earned</th><th className="num">Paid</th></tr></thead><tbody>
      {d.bookings.map((b: any) => <tr key={b.booking_id}><td>{b.seller}</td><td>{b.project} · {b.unit}</td><td className="num">{b.pct}%</td><td className="num">{inr(b.earned)}</td><td className="num">{inr(b.paid)}</td></tr>)}</tbody></table></div></div>}
    {n && <Modal title="Add a sub-broker" onClose={() => setN(null)} footer={<button className="btn primary" onClick={async () => { setErr(null); try { await post('/partner/team', n); toast('Sent – the sales team will approve and set the commission'); setN(null); T.reload(); } catch (e) { setErr(e); } }}>Send for approval</button>}>
      <ErrorBox e={err} /><div className="form">{[['name', 'Firm / name *'], ['contact_person', 'Contact person'], ['phone', 'Mobile *'], ['email', 'Email'], ['rera_no', 'RERA no']].map(([k, l]) => <div key={k} className="fld"><label>{l}</label><input value={n[k] ?? ''} onChange={e => setN({ ...n, [k]: e.target.value })} /></div>)}</div></Modal>}
  </div>;
}
