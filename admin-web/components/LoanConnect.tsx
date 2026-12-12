'use client';
/** Issue #42 — approvals for material loan changes, sanction verification, pipeline report, customer loan screen, partner loan progress. */
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, Tabs, useLoad, useToast } from '@/components/ui';
import { download, fmtDate, fmtDT, inr, post, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(1)} L` : inr(x); };
const FIELD: Record<string, string> = { app_no: 'Application no.', applied_amount: 'Applied amount', sanctioned_amount: 'Sanctioned amount', sanction_date: 'Sanction date', rate: 'Interest rate %', tenure_months: 'Tenure (months)', emi: 'EMI', status: 'Bank status',
  booking_id: 'Booking no.', unit_id: 'Unit', project_id: 'Project', loan_required: 'Loan required', customer_name: 'Customer name', phone: 'Mobile', partner_id: 'Channel partner', co_applicant: 'Co-applicant', co_applicant_type: 'Co-applicant type' };
const KIND: Record<string, string> = { mapping: 'File / booking', application: 'Bank application', customer: 'Customer details' };
const showChanges = (r: any) => Object.entries(r.changes).map(([k, v]) => <div key={k} className="small">{FIELD[k] ?? k}: <s className="muted">{String(r.old_values?.[k] ?? '—')}</s> → <b>{String(v ?? '—')}</b></div>);

function Decide({ id, onDone }: { id: number; onDone: () => void }) {
  const toast = useToast(); const [err, setErr] = useState<string | null>(null);
  const go = async (decision: string) => { const note = decision === 'reject' ? prompt('Why is it rejected?') : undefined; if (decision === 'reject' && !note) return;
    try { await post(`/loan/change-requests/${id}/decide`, { decision, note }); toast(decision === 'approve' ? 'Approved ✓' : 'Rejected'); onDone(); } catch (e: any) { setErr(e.message); } };
  return <span className="row" style={{ gap: 4 }}><button className="btn sm success" onClick={() => go('approve')}><I.Check size={12} />Approve</button><button className="btn sm" onClick={() => go('reject')}><I.X size={12} /></button>{err && <span className="small" style={{ color: 'var(--c-danger)' }}>{err}</span>}</span>;
}

/** Inside a loan file: ask for a material change, see / decide requests, verify sanctions. */
export function LoanChanges({ f, reload }: { f: any; reload: () => void }) {
  const { can, me } = useApp(); const toast = useToast(); const L = useLoad<any[]>(`/loan/change-requests?file_id=${f.id}&status=pending`, [f.id]); const H = useLoad<any[]>(`/loan/change-requests?file_id=${f.id}&status=approved`, [f.id]);
  const [ask, setAsk] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const unverified = f.apps.filter((a: any) => a.status === 'sanctioned' && !a.sanction_verified_at);
  const fields = ask?.kind === 'application' ? ['app_no', 'applied_amount', 'status', 'sanctioned_amount', 'sanction_date', 'rate', 'tenure_months', 'emi'] : ['booking_id', 'loan_required', 'customer_name', 'phone'];
  const send = async () => { setErr(null); try {
    const changes = Object.fromEntries(Object.entries(ask.values ?? {}).filter(([, v]) => v !== '' && v != null)); if (!Object.keys(changes).length) throw new Error('Fill at least one new value');
    await post(`/loan/files/${f.id}/change-requests`, { kind: ask.kind, app_id: ask.kind === 'application' ? Number(ask.app_id) : undefined, changes, reason: ask.reason }); toast('Sent for approval ✓'); setAsk(null); L.reload(); reload(); } catch (e) { setErr(e); } };
  return <div className="card card-in mt">
    <div className="row"><h3 style={{ margin: 0 }}>Changes needing approval</h3><span className="right" />{!f.closed_at && <button className="btn sm" onClick={() => setAsk({ kind: f.apps.length ? 'application' : 'mapping', app_id: f.apps[0]?.id ?? '', values: {}, reason: '' })}><I.FilePen size={13} />Ask for a change</button>}</div>
    <div className="small muted">Booking / unit mapping, bank application identity and sanction / money figures change only after a Loan Manager (another person) approves.</div>
    <ErrorBox e={err || L.error} />
    {unverified.map((a: any) => <div key={a.id} className="note mt">Sanction of {a.bank} ({cr(a.sanctioned_amount)}) is not verified yet.{can('loan.manage') && a.sanction_recorded_by !== me?.user_id && <button className="btn sm success" style={{ marginLeft: 8 }} onClick={async () => { try { await post(`/loan/apps/${a.id}/verify-sanction`); toast('Verified ✓'); reload(); } catch (e) { setErr(e); } }}><I.ShieldCheck size={12} />Verify</button>}</div>)}
    {(L.data ?? []).map(r => <div key={r.id} className="kv"><span><Badge c="b-amber">{KIND[r.kind]}</Badge>{r.bank ? ` ${r.bank}` : ''} · {r.reason}<div className="small muted">{r.requested_by_email} · {fmtDT(r.requested_at)}</div>{showChanges(r)}</span>
      {can('loan.manage') && r.requested_by !== me?.user_id ? <Decide id={r.id} onDone={() => { L.reload(); H.reload(); reload(); }} /> : <span className="small muted">waiting</span>}</div>)}
    {L.data && !L.data.length && <div className="small muted mt">Nothing waiting.</div>}
    {(H.data ?? []).length > 0 && <details className="mt"><summary className="small">Approved changes ({H.data!.length})</summary>{H.data!.map(r => <div key={r.id} className="kv"><span>{KIND[r.kind]} · {r.reason}{showChanges(r)}</span><span className="small muted">{r.decided_by_email} · {fmtDT(r.decided_at)}</span></div>)}</details>}
    {ask && <Modal title="Ask for a change" onClose={() => setAsk(null)} footer={<button className="btn primary" disabled={!ask.reason?.trim()} onClick={send}><I.Send size={14} />Send for approval</button>}>
      <ErrorBox e={err} />
      <div className="form"><div className="fld"><label>What</label><select value={ask.kind} onChange={e => setAsk({ ...ask, kind: e.target.value, values: {} })}><option value="application" disabled={!f.apps.length}>Bank application</option><option value="mapping">File / booking</option></select></div>
        {ask.kind === 'application' && <div className="fld"><label>Bank</label><select value={ask.app_id} onChange={e => setAsk({ ...ask, app_id: e.target.value })}>{f.apps.map((a: any) => <option key={a.id} value={a.id}>{a.bank}</option>)}</select></div>}
        {fields.map(k => <div key={k} className="fld"><label>{FIELD[k]}</label>{k === 'status' ? <select value={ask.values[k] ?? ''} onChange={e => setAsk({ ...ask, values: { ...ask.values, [k]: e.target.value } })}><option value="">No change</option>{['processing', 'query', 'sanctioned', 'rejected', 'withdrawn'].map(s => <option key={s}>{s}</option>)}</select>
          : <input type={k === 'sanction_date' ? 'date' : ['customer_name', 'app_no', 'phone'].includes(k) ? 'text' : 'number'} value={ask.values[k] ?? ''} onChange={e => setAsk({ ...ask, values: { ...ask.values, [k]: e.target.value } })} />}</div>)}
        <div className="fld full"><label>Why *</label><input value={ask.reason} onChange={e => setAsk({ ...ask, reason: e.target.value })} placeholder="e.g. Sanction letter received – attached in documents" /></div></div>
    </Modal>}
  </div>;
}

/** Loan home: everything waiting for a Loan Manager. */
export function LoanApprovals() {
  const { can, me } = useApp(); const L = useLoad<any[]>('/loan/change-requests?status=pending');
  if (!can('loan.manage', 'loan.work') || !L.data?.length) return null;
  return <div className="card mb"><div className="card-h"><h3>Waiting for approval ({L.data.length})</h3></div><div className="card-b">
    {L.data.map(r => <div key={r.id} className="kv"><span><b>{r.customer_name}</b> <span className="small muted">{r.project} · {r.unit ?? ''} · file #{r.file_id}</span> <Badge c="b-amber">{KIND[r.kind]}</Badge>{r.bank ? ` ${r.bank}` : ''}<div className="small">{r.reason} – {r.requested_by_email}</div>{showChanges(r)}</span>
      {can('loan.manage') && r.requested_by !== me?.user_id ? <Decide id={r.id} onDone={L.reload} /> : <span className="small muted">waiting</span>}</div>)}
  </div></div>;
}

/** Bank-wise, pending documents, queries, follow-ups, agents, disbursements, partner commission. */
export function LoanPipeline() {
  const [pid, setPid] = useState(''); const P = useLoad<any[]>('/crm/projects'); const R = useLoad<any>(`/loan/pipeline-report${pid ? `?project_id=${pid}` : ''}`, [pid]); const [tab, setTab] = useState('banks');
  const x = R.data;
  const table = (head: [string, string, ((r: any) => any)?][], rows: any[]) => <div className="tbl-wrap"><table className="tbl"><thead><tr>{head.map(h => <th key={h[0]}>{h[1]}</th>)}</tr></thead><tbody>
    {rows.map((r, i) => <tr key={i}>{head.map(([k, , fn]) => <td key={k}>{fn ? fn(r) : r[k] ?? '—'}</td>)}</tr>)}{!rows.length && <tr><td colSpan={head.length} className="muted">Nothing here.</td></tr>}</tbody></table></div>;
  return <><PageHead title="Loan pipeline report" sub="Bank-wise applications, pending documents, open queries, overdue follow-ups, agent workload, disbursements and partner commission.">
    <select value={pid} onChange={e => setPid(e.target.value)}><option value="">All projects</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
    <button className="btn primary" onClick={() => download(`/loan/pipeline-report?format=xlsx${pid ? `&project_id=${pid}` : ''}`)}><I.FileSpreadsheet size={15} />Excel</button></PageHead>
    <ErrorBox e={R.error} />
    {x && <><Tabs tabs={[['banks', 'Banks'], ['pipeline', 'Pipeline'], ['docs', `Pending documents (${x.pending_docs.length})`], ['queries', `Open queries (${x.queries.length})`], ['follow', `Overdue follow-ups (${x.followups.length})`], ['agents', 'Agents'], ['disb', 'Disbursements'], ['partners', 'Partner commission']]} value={tab} onChange={setTab} />
      <div className="card mt"><div className="card-b">
        {tab === 'banks' && table([['bank', 'Bank'], ['applications', 'Applications'], ['sanctioned', 'Sanctioned'], ['unverified', 'Not verified'], ['rejected', 'Rejected'], ['open_query', 'Query'], ['applied', 'Applied', r => cr(r.applied)], ['sanctioned_amount', 'Sanctioned ₹', r => cr(r.sanctioned_amount)], ['disbursed', 'Disbursed ₹', r => cr(r.disbursed)]], x.banks)}
        {tab === 'pipeline' && table([['label', 'Stage'], ['files', 'Files'], ['required', 'Loan required', r => cr(r.required)]], x.pipeline)}
        {tab === 'docs' && table([['customer_name', 'Customer', r => <>{r.customer_name} <span className="small muted">#{r.file_id}</span></>], ['project', 'Project', r => `${r.project} ${r.unit ?? ''}`], ['agent', 'Agent'], ['document', 'Document', r => `${r.document}${r.applicant === 'co' ? ' (co-applicant)' : ''}`], ['status', 'Status']], x.pending_docs)}
        {tab === 'queries' && table([['customer_name', 'Customer'], ['bank', 'Bank'], ['query', 'Query'], ['raised_on', 'Raised', r => fmtDate(r.raised_on)], ['days_open', 'Days open'], ['agent', 'Agent']], x.queries)}
        {tab === 'follow' && table([['customer_name', 'Customer'], ['project', 'Project', r => `${r.project} ${r.unit ?? ''}`], ['agent', 'Agent'], ['next_action', 'Next action'], ['next_followup_at', 'Was due', r => fmtDT(r.next_followup_at)]], x.followups)}
        {tab === 'agents' && table([['name', 'Agent'], ['open_files', 'Open files'], ['docs_pending', 'Documents pending'], ['overdue', 'Overdue follow-ups'], ['disbursed', 'Fully disbursed']], x.agents)}
        {tab === 'disb' && table([['customer_name', 'Customer'], ['bank', 'Bank'], ['amount', 'Amount', r => inr(r.amount)], ['disbursed_on', 'Date', r => r.disbursed_on ? fmtDate(r.disbursed_on) : '—'], ['utr', 'UTR'], ['reconciled', 'Reconciled', r => r.reconciled ? <Badge c="b-green">{`yes · ${r.reconciled_by ?? ''}`}</Badge> : <Badge c="b-amber">no</Badge>]], x.disbursements)}
        {tab === 'partners' && table([['name', 'Channel partner'], ['bookings', 'Bookings'], ['loan_files', 'Loan files'], ['sale_value', 'Sale value', r => cr(r.sale_value)], ['commission_pct', '%'], ['commission_earned', 'Earned', r => inr(r.commission_earned)], ['commission_paid', 'Paid', r => inr(r.commission_paid)], ['commission_pending', 'Pending', r => <b>{inr(r.commission_pending)}</b>]], x.partners)}
      </div></div></>}
  </>;
}

/** Customer portal: own home-loan file. */
export function CustomerLoan() {
  const L = useLoad<any>('/customer/loans'); const toast = useToast(); const [err, setErr] = useState<any>(null); const [co, setCo] = useState<any>(null);
  if (L.error) return <ErrorBox e={L.error} />; const files = L.data?.files; if (!files) return null;
  if (!files.length) return <div className="card card-b muted">No home-loan file yet. If you need a loan, ask your sales contact – the loan team will help.</div>;
  return <>{files.map((f: any) => <div key={f.id} className="grid g2 mb">
    <div className="card"><div className="card-h"><h3>Home loan · {f.project} {f.unit ?? ''}</h3><Badge c="b-blue">{f.stage_label}</Badge></div><div className="card-b">
      <ErrorBox e={err} />
      {f.agent && <div className="kv"><span>Your loan agent</span><b>{f.agent}{f.agent_phone && <> · <a href={`tel:${f.agent_phone}`}>{f.agent_phone}</a></>}</b></div>}
      {f.loan_required && <div className="kv"><span>Loan required</span><b>{cr(f.loan_required)}</b></div>}
      {f.next_action && <div className="kv"><span>Next step</span><b>{f.next_action}</b></div>}
      <h4 className="mt">Banks</h4>{f.banks.map((b: any) => <div key={b.id} className="kv"><span>{b.bank}</span><span>{b.status === 'sanctioned' && b.sanctioned_amount ? <Badge c="b-green">{`Sanctioned ${cr(b.sanctioned_amount)}`}</Badge> : <Badge c="b-gray">{b.status}</Badge>}</span></div>)}{!f.banks.length && <div className="small muted">Not applied yet.</div>}
      {f.queries.length > 0 && <><h4 className="mt">Questions from the bank</h4>{f.queries.map((q: any) => <div key={q.id} className="kv"><span>{q.bank}: {q.query}</span><Badge c={q.resolved_on ? 'b-green' : 'b-amber'}>{q.resolved_on ? 'Answered' : 'Open'}</Badge></div>)}</>}
      <h4 className="mt">Co-applicant</h4><div className="kv"><span>{f.co_applicant ?? 'None'}{f.co_applicant_type ? ` · ${f.co_applicant_type === 'self_employed' ? 'Self-employed' : 'Salaried'}` : ''}</span><button className="btn sm" onClick={() => setCo({ file: f.id, co_applicant: f.co_applicant ?? '', co_applicant_type: f.co_applicant_type ?? 'salaried', reason: '' })}>Change</button></div>
      {f.changes.filter((c: any) => c.status === 'pending').length > 0 && <div className="small muted">A change is waiting for the loan team.</div>}
    </div></div>
    <div className="card"><div className="card-h"><h3>Documents</h3><Badge c={f.pending ? 'b-amber' : 'b-green'}>{f.pending ? `${f.pending} needed` : 'All given'}</Badge></div><div className="card-b">
      {f.docs.map((d: any) => <div key={d.id} className="kv"><span>{d.status === 'approved' ? '✅' : ['uploaded', 'under_verification'].includes(d.status) ? '🕒' : d.status === 'na' ? '➖' : '📎'} {d.name}{d.applicant === 'co' && <span className="small muted"> · co-applicant</span>}
        {d.note && <div className="small" style={{ color: 'var(--c-danger)' }}>{d.note}</div>}</span>
        {['approved', 'na'].includes(d.status) ? <span className="small muted">{d.status === 'na' ? 'Not needed' : 'Approved'}</span>
          : <label className="btn sm">{['uploaded', 'under_verification'].includes(d.status) ? 'Upload again' : 'Upload'}<input type="file" hidden accept="application/pdf,image/*" onChange={async e => { const fl = e.target.files?.[0]; if (!fl) return; setErr(null); try { await upload(`/customer/loans/docs/${d.id}/upload`, fl); toast('Uploaded – the loan team will check it'); L.reload(); } catch (x) { setErr(x); } }} /></label>}</div>)}
      <div className="small muted mt">Your documents stay inside Shree Deshik Infra's system and are seen only by the loan team and your loan agent.</div>
    </div></div>
  </div>)}
    {co && <Modal title="Change co-applicant" onClose={() => setCo(null)} footer={<button className="btn primary" disabled={!co.reason.trim()} onClick={async () => { try { await post(`/loan/files/${co.file}/change-requests`, { kind: 'customer', changes: { co_applicant: co.co_applicant || null, co_applicant_type: co.co_applicant ? co.co_applicant_type : null }, reason: co.reason }); toast('Sent to the loan team'); setCo(null); L.reload(); } catch (x) { setErr(x); } }}>Send</button>}>
      <ErrorBox e={err} /><div className="form"><div className="fld"><label>Co-applicant name</label><input value={co.co_applicant} onChange={e => setCo({ ...co, co_applicant: e.target.value })} /></div>
        <div className="fld"><label>Works as</label><select value={co.co_applicant_type} onChange={e => setCo({ ...co, co_applicant_type: e.target.value })}><option value="salaried">Salaried</option><option value="self_employed">Self-employed</option></select></div>
        <div className="fld full"><label>Why *</label><input value={co.reason} onChange={e => setCo({ ...co, reason: e.target.value })} /></div></div></Modal>}
  </>;
}

/** Channel partner portal: loan progress of own referrals only. */
export function PartnerLoans() {
  const L = useLoad<any>('/partner/loans'); if (L.error) return <ErrorBox e={L.error} />; const rows = L.data?.files; if (!rows) return null;
  return <div className="card"><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Customer</th><th>Unit</th><th>Loan stage</th><th>Banks</th><th>Documents pending</th><th>Loan agent</th></tr></thead><tbody>
    {rows.map((r: any) => <tr key={r.id}><td><b>{r.customer_name}</b></td><td>{r.project} · {r.unit ?? ''}</td><td>{r.sanctioned ? <Badge c="b-green">Sanctioned</Badge> : <Badge c="b-blue">{r.stage_label}</Badge>}</td><td>{r.banks}</td><td>{r.docs_pending}</td><td className="small">{r.agent ?? '—'}{r.agent_phone && <div><a href={`tel:${r.agent_phone}`}>{r.agent_phone}</a></div>}</td></tr>)}
    {!rows.length && <tr><td colSpan={6} className="muted">No loan files for your customers yet.</td></tr>}</tbody></table></div></div>;
}

/** One link for customers and loan agents: after login each person goes to his own screen. */
export function LoanStart() {
  const { me, can } = useApp();
  useEffect(() => { if (!me) return; const to = can('loan.manage', 'loan.work', 'loan.view') ? '/loan/' : can('loan.agent') ? '/loan/my/' : can('customer.portal') ? '/portal/?tab=loan' : can('partner.portal') ? '/portal/?tab=loans' : '/'; location.replace(to); }, [me, can]);
  return <div className="empty">Opening your loan screen…</div>;
}
