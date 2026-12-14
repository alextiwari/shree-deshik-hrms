'use client';
// Home loans: dashboard, unit-wise loan files, file profile (stages, documents, banks, disbursements, daily reports), agents & commission, daily report sheet, agent portal.
import { ReactNode, useEffect, useMemo, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { DataTable } from '@/components/DataTable';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { api, download, fileUrl, fmtDate, fmtDT, inr, post, upload } from '@/lib/api';
import { LoginShare } from '@/components/Crm2';
import { SampleBtn } from '@/components/Sample';
import { LoanApprovals, LoanChanges } from '@/components/LoanConnect';

const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(1)} L` : inr(x); };
const DOC_LABEL: Record<string, string> = { not_received: 'Not received', received: 'Received', uploaded: 'Uploaded', under_verification: 'Under verification', approved: 'Approved', rejected: 'Rejected', reupload: 'Re-upload required', na: 'Not applicable' };
const DOC_C: Record<string, string> = { approved: 'b-green', uploaded: 'b-blue', under_verification: 'b-navy', received: 'b-blue', rejected: 'b-red', reupload: 'b-red', na: 'plain', not_received: 'b-amber' };
const ACT: Record<string, string> = { customer_visit: 'Customer visit', phone_call: 'Phone call', bank_visit: 'Bank visit', document_collection: 'Document collection', bank_follow_up: 'Bank follow-up', office_work: 'Office work', no_activity: 'No activity (reason)' };
function stageColor(s: string) { return ['fully_disbursed', 'closed'].includes(s) ? 'b-green' : ['sanctioned', 'pre_disbursement', 'disbursement_requested', 'partly_disbursed'].includes(s) ? 'b-blue' : s === 'bank_query' ? 'b-red' : s === 'rejected' ? 'b-red' : ['bank_applied', 'bank_processing', 'legal_verification', 'technical_verification', 'file_ready'].includes(s) ? 'b-navy' : 'b-amber'; }
function useMeta() { return useLoad<any>('/loan/meta'); }
const stageName = (m: any, s: string) => m?.stages.find((x: any) => x[0] === s)?.[1] ?? s;

/* ======================================================================== dashboard */
export function LoanDashboard() {
  const P = useLoad<any[]>('/crm/projects'); const [pid, setPid] = useState(''); const D = useLoad<any>(`/loan/dashboard${pid ? `?project_id=${pid}` : ''}`); const M = useMeta(); const d = D.data; const k = d?.kpi ?? {};
  return <><PageHead title="Home loans" sub="Every customer loan file from agent assignment to final disbursement – project-wise, agent-wise and bank-wise.">
      <select value={pid} onChange={e => setPid(e.target.value)}><option value="">All projects</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <a className="btn" href="/loan/files/"><I.FolderKanban size={15} />Loan files</a><a className="btn" href="/loan/reports/"><I.ClipboardList size={15} />Daily reports</a><a className="btn" href="/loan/pipeline/"><I.BarChart3 size={15} />Pipeline report</a></PageHead>
    <LoanApprovals />
    {!d ? <div className="empty">{D.error ? <ErrorBox e={D.error} /> : 'Loading…'}</div> : <>
      <div className="grid g4 mb">
        <Stat icon={<I.Folder size={18} />} label="Open loan files" value={k.open} sub={`${k.unassigned} without agent`} />
        <Stat icon={<I.FileWarning size={18} />} label="Documents pending" value={k.docs_pending} color="#B26A00" />
        <Stat icon={<I.BadgeCheck size={18} />} label="Sanctioned" value={cr(k.sanctioned)} sub={`${k.sanctioned_files} files`} color="#2563EB" />
        <Stat icon={<I.Banknote size={18} />} label="Disbursed (reconciled)" value={cr(k.disbursed)} sub={`${k.disbursed_files} fully disbursed`} color="var(--c-success)" />
        <Stat icon={<I.MessageSquareWarning size={18} />} label="Bank queries" value={k.queries} color="var(--c-danger)" />
        <Stat icon={<I.AlarmClock size={18} />} label="Follow-ups overdue" value={k.overdue} color="var(--c-danger)" />
        <Stat icon={<I.ClipboardX size={18} />} label="No report today" value={k.not_reported_today} color="#B26A00" />
        <Stat icon={<I.XCircle size={18} />} label="Rejected files" value={k.rejected} />
      </div>
      <div className="card mb"><div className="card-h"><h3>Files by stage</h3></div><div className="card-b"><div className="loan-funnel">{(M.data?.stages ?? []).map(([s, l]: any) => { const n = d.stages.find((x: any) => x.stage === s)?.n ?? 0; return <a key={s} href={`/loan/files/?stage=${s}`} className={`lf-st ${n ? 'on' : ''}`}><b>{n}</b><span>{l}</span></a>; })}</div></div></div>
      <div className="grid g2 mb">
        <div className="card"><div className="card-h"><h3>Project-wise</h3></div><DataTable rows={d.projects} exportName="loan-projects" cols={[{ key: 'name', label: 'Project' }, { key: 'units', label: 'Units', num: true }, { key: 'files', label: 'Loan files', num: true }, { key: 'sanctioned', label: 'Sanctioned', num: true }, { key: 'disbursed', label: 'Disbursed', num: true }]} /></div>
        <div className="card"><div className="card-h"><h3>Bank-wise</h3></div><DataTable rows={d.banks} exportName="loan-banks" cols={[{ key: 'bank', label: 'Bank' }, { key: 'apps', label: 'Applications', num: true }, { key: 'queries', label: 'Queries', num: true }, { key: 'sanctioned', label: 'Sanctioned', num: true }, { key: 'rejected', label: 'Rejected', num: true }, { key: 'amount', label: 'Amount', num: true, render: r => cr(r.amount) }]} /></div>
      </div>
      <div className="card"><div className="card-h"><h3>Agent performance</h3><a className="btn sm" href="/loan/agents/">Manage agents</a></div><DataTable rows={d.agents} exportName="loan-agents" cols={[{ key: 'name', label: 'Agent', render: r => <div><b>{r.name}</b><div className="small muted">{r.firm ?? (r.kind === 'internal' ? 'Internal' : '')} {r.phone}</div></div> },
        { key: 'files', label: 'Files', num: true }, { key: 'reported_today', label: 'Reported today', num: true, render: r => <span style={{ color: r.files && r.reported_today < r.files ? 'var(--c-warning)' : undefined }}>{r.reported_today}/{r.files}</span> },
        { key: 'sanctioned', label: 'Sanctioned', num: true }, { key: 'disbursed_files', label: 'Disbursed', num: true }, { key: 'commission_due', label: 'Commission due', num: true, render: r => inr(r.commission_due) }]} /></div>
    </>}</>;
}

/* ======================================================================== unit-wise files */
export function LoanFiles({ agentMode = false }: { agentMode?: boolean }) {
  const M = useMeta(); const m = M.data; const toast = useToast();
  const qs = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const [f, setF] = useState<any>({ project_id: '', agent_id: '', stage: qs?.get('stage') ?? '', q: '', due: '' });
  const path = `/loan/files?${Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}`;
  const F = useLoad<any[]>(path, [path]); const P = useLoad<any[]>(agentMode ? null : '/crm/projects'); const A = useLoad<any[]>(agentMode || !m?.me.manage ? null : '/loan/agents', [m?.me.manage]);
  const [open, setOpen] = useState<number | null>(null); const [sel, setSel] = useState<number[]>([]); const [asg, setAsg] = useState<any>(null); const [nf, setNf] = useState<any>(null); const [fb, setFb] = useState<any>(null); const [err, setErr] = useState<any>(null); const [xi, setXi] = useState<any>(null);
  const rows = F.data ?? [];
  return <>{!agentMode && <PageHead title="Loan files" sub="One row per customer / unit. Tick files to give them to an agent (with start & end date).">
      {m?.me.work && <><button className="btn" onClick={() => setXi({ project_id: '', file: null, pv: null })}><I.FileSpreadsheet size={15} />Excel upload</button><button className="btn" onClick={() => setFb({ project_id: '', only_loan: true })}><I.Import size={15} />From bookings</button><button className="btn primary" onClick={() => setNf({ customer_type: 'salaried', consent: true })}><I.Plus size={15} />New loan file</button></>}</PageHead>}
    <ErrorBox e={err} />
    <div className="card"><div className="toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
      <input placeholder="Search customer, mobile, unit" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} style={{ minWidth: 200 }} />
      {!agentMode && <select value={f.project_id} onChange={e => setF({ ...f, project_id: e.target.value })}><option value="">All projects</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
      {!agentMode && A.data && <select value={f.agent_id} onChange={e => setF({ ...f, agent_id: e.target.value })}><option value="">All agents</option><option value="none">— No agent —</option>{A.data.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      <select value={f.stage} onChange={e => setF({ ...f, stage: e.target.value })}><option value="">All stages</option>{(m?.stages ?? []).map(([k, l]: any) => <option key={k} value={k}>{l}</option>)}</select>
      <label className="check"><input type="checkbox" checked={f.due === '1'} onChange={e => setF({ ...f, due: e.target.checked ? '1' : '' })} /> Follow-up overdue</label>
      {m?.me.manage && sel.length > 0 && <button className="btn primary" onClick={() => setAsg({ agent_id: '', assigned_from: new Date().toISOString().slice(0, 10), assigned_to: '' })}><I.UserCheck size={15} />Assign {sel.length} to agent</button>}
    </div>
      <DataTable rows={rows} loading={F.loading} exportName="loan-files" onRow={r => setOpen(r.id)} cols={[
        ...(m?.me.manage && !agentMode ? [{ key: 'sel', label: <input type="checkbox" checked={rows.length > 0 && sel.length === rows.length} onChange={e => setSel(e.target.checked ? rows.map(r => r.id) : [])} onClick={e => e.stopPropagation()} /> as any, sort: false, render: (r: any) => <input type="checkbox" checked={sel.includes(r.id)} onClick={e => e.stopPropagation()} onChange={e => setSel(e.target.checked ? [...sel, r.id] : sel.filter(x => x !== r.id))} /> }] : []),
        { key: 'unit', label: 'Project · unit', render: r => <div><b>{r.unit ?? '—'}</b><div className="small muted">{r.project}</div></div> },
        { key: 'customer_name', label: 'Customer', render: r => <div><b>{r.customer_name}</b><div className="small muted">{r.phone} · {r.customer_type === 'self_employed' ? 'Self-employed' : 'Salaried'}</div></div> },
        ...(!agentMode ? [{ key: 'agent', label: 'Agent', render: (r: any) => r.agent ?? <span className="muted">—</span> }] : []),
        { key: 'stage', label: 'Stage', render: r => <Badge c={stageColor(r.stage)}>{stageName(m, r.stage)}</Badge> },
        { key: 'docs_pending', label: 'Docs', render: r => <span style={{ color: r.docs_pending ? 'var(--c-warning)' : 'var(--c-success)' }}>{r.docs_total - r.docs_pending}/{r.docs_total}</span> },
        { key: 'banks', label: 'Bank', render: r => <div className="small">{r.banks ?? '—'}{r.open_queries > 0 && <Badge c="b-red">{r.open_queries} query</Badge>}</div> },
        { key: 'sanctioned', label: 'Sanctioned / disbursed', num: true, render: r => r.sanctioned ? <span>{cr(r.sanctioned)}<div className="small muted">{cr(r.disbursed)}</div></span> : '—' },
        { key: 'reported_today', label: 'Today', render: r => r.reported_today ? <Badge c="b-green">reported</Badge> : r.agent ? <Badge c="b-amber">pending</Badge> : '' },
        { key: 'next_followup_at', label: 'Next follow-up', render: r => r.next_followup_at ? <span style={{ color: new Date(r.next_followup_at) < new Date() ? 'var(--c-danger)' : undefined }}>{fmtDate(r.next_followup_at)}</span> : '—' }]} /></div>
    {open && <LoanFile id={open} onClose={() => { setOpen(null); F.reload(); }} />}
    {asg && <Modal title={`Assign ${sel.length} file(s)`} onClose={() => setAsg(null)} footer={<button className="btn primary" onClick={async () => { try { const r = await post('/loan/files/assign', { file_ids: sel, agent_id: asg.agent_id ? Number(asg.agent_id) : null, assigned_from: asg.assigned_from || undefined, assigned_to: asg.assigned_to || undefined }); toast(`${r.assigned} files assigned`); setAsg(null); setSel([]); F.reload(); } catch (e) { setErr(e); setAsg(null); } }}>Assign</button>}>
      <div className="form"><div className="fld"><label>Agent</label><select value={asg.agent_id} onChange={e => setAsg({ ...asg, agent_id: e.target.value })}><option value="">— Remove agent —</option>{(A.data ?? []).filter((a: any) => a.is_active).map((a: any) => <option key={a.id} value={a.id}>{a.name}{a.firm ? ` (${a.firm})` : ''}</option>)}</select></div>
        <div className="fld"><label>From</label><input type="date" value={asg.assigned_from} onChange={e => setAsg({ ...asg, assigned_from: e.target.value })} /></div><div className="fld"><label>Till (optional – access ends after this day)</label><input type="date" value={asg.assigned_to} onChange={e => setAsg({ ...asg, assigned_to: e.target.value })} /></div></div></Modal>}
    {fb && <Modal title="Loan files from bookings" onClose={() => setFb(null)} footer={<button className="btn primary" disabled={!fb.project_id} onClick={async () => { try { const r = await post('/loan/files/from-bookings', { project_id: Number(fb.project_id), only_loan: fb.only_loan }); toast(`${r.created} loan files created`); setFb(null); F.reload(); } catch (e) { setErr(e); setFb(null); } }}>Create</button>}>
      <p className="small muted" style={{ marginTop: 0 }}>Makes one loan file (with the document checklist) for every active booking of the project that has none yet.</p>
      <div className="form"><div className="fld"><label>Project</label><select value={fb.project_id} onChange={e => setFb({ ...fb, project_id: e.target.value })}><option value="">Choose…</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <label className="check"><input type="checkbox" checked={fb.only_loan} onChange={e => setFb({ ...fb, only_loan: e.target.checked })} /> Only bookings marked "home loan"</label></div></Modal>}
    {xi && <Modal title="Loan files from Excel" size="xl" onClose={() => setXi(null)} footer={<><button className="btn" onClick={() => setXi(null)}>Close</button>{xi.pv ? <button className="btn primary" disabled={!xi.pv.will_add} onClick={async () => { try { const r = await upload('/loan/files/import', xi.file, { project_id: xi.project_id, dry_run: 'false' }); toast(`${r.created} loan files created`); setXi(null); F.reload(); } catch (e) { setErr(e); setXi(null); } }}>Create {xi.pv.will_add} files</button>
        : <button className="btn primary" disabled={!xi.project_id || !xi.file} onClick={async () => { try { setXi({ ...xi, pv: await upload('/loan/files/import', xi.file, { project_id: xi.project_id, dry_run: 'true' }) }); } catch (e) { setErr(e); } }}>Check the file</button>}</>}>
      <p className="small muted" style={{ marginTop: 0 }}>Columns: Unit no., Customer name, Mobile, Customer type, Co-applicant, Co-applicant type, Loan required, Agent mobile. A unit that is booked is linked to its booking. <SampleBtn kind="loans" label="Download sample file" /></p>
      <div className="form"><div className="fld"><label>Project *</label><select value={xi.project_id} onChange={e => setXi({ ...xi, project_id: e.target.value, pv: null })}><option value="">Choose…</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="fld"><label>Excel file *</label><input type="file" accept=".xlsx" onChange={e => setXi({ ...xi, file: e.target.files?.[0] ?? null, pv: null })} /></div></div>
      {xi.pv && <div style={{ maxHeight: 340, overflow: 'auto', marginTop: 10 }}><table className="tbl"><thead><tr><th>Unit</th><th>Customer</th><th>Mobile</th><th>Type</th><th>Loan</th><th>Agent</th><th /></tr></thead><tbody>{xi.pv.rows.map((r: any, i: number) => <tr key={i}><td>{r.unit}</td><td>{r.name}</td><td>{r.phone}</td><td>{r.type === 'self_employed' ? 'Self-employed' : 'Salaried'}</td><td>{r.loan ? inr(r.loan) : ''}</td><td>{r.agent ?? ''}</td><td><Badge c={r.action === 'add' ? 'b-green' : 'b-red'}>{r.action}</Badge>{r.why && <div className="small muted">{r.why}</div>}</td></tr>)}</tbody></table></div>}
    </Modal>}
    {nf && <NewLoanFile d={nf} setD={setNf} projects={P.data ?? []} agents={A.data ?? []} onDone={() => { setNf(null); F.reload(); }} />}
  </>;
}
function NewLoanFile({ d, setD, projects, agents, onDone }: any) {
  const [err, setErr] = useState<any>(null); const toast = useToast(); const U = useLoad<any[]>(d.project_id ? `/crm/projects/${d.project_id}/units` : null, [d.project_id]);
  const fld = (k: string, l: string, t = 'text') => <div className="fld"><label>{l}</label><input type={t} value={d[k] ?? ''} onChange={e => setD({ ...d, [k]: e.target.value })} /></div>;
  return <Modal title="New loan file" size="lg" onClose={() => setD(null)} footer={<button className="btn primary" onClick={async () => { try { await post('/loan/files', { ...d, project_id: Number(d.project_id), unit_id: d.unit_id ? Number(d.unit_id) : undefined, agent_id: d.agent_id ? Number(d.agent_id) : undefined, loan_required: d.loan_required ? Number(d.loan_required) : undefined, co_applicant: d.co_applicant || undefined, email: d.email || undefined }); toast('Loan file created'); onDone(); } catch (e) { setErr(e); } }}>Create</button>}>
    <ErrorBox e={err} />
    <div className="form f3"><div className="fld"><label>Project *</label><select value={d.project_id ?? ''} onChange={e => setD({ ...d, project_id: e.target.value, unit_id: '' })}><option value="">Choose…</option>{projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <div className="fld"><label>Unit</label><select value={d.unit_id ?? ''} onChange={e => setD({ ...d, unit_id: e.target.value })}><option value="">—</option>{(U.data ?? []).map((u: any) => <option key={u.id} value={u.id}>{u.label} {u.buyer ? `· ${u.buyer}` : ''}</option>)}</select></div>
      {fld('customer_name', 'Customer name *')}{fld('phone', 'Mobile *', 'tel')}{fld('email', 'Email', 'email')}
      <div className="fld"><label>Customer type</label><select value={d.customer_type} onChange={e => setD({ ...d, customer_type: e.target.value })}><option value="salaried">Salaried</option><option value="self_employed">Self-employed</option></select></div>
      {fld('co_applicant', 'Co-applicant name')}<div className="fld"><label>Co-applicant type</label><select value={d.co_applicant_type ?? 'salaried'} onChange={e => setD({ ...d, co_applicant_type: e.target.value })}><option value="salaried">Salaried</option><option value="self_employed">Self-employed</option></select></div>
      {fld('loan_required', 'Loan required (₹)', 'number')}
      <div className="fld"><label>Agent</label><select value={d.agent_id ?? ''} onChange={e => setD({ ...d, agent_id: e.target.value })}><option value="">— later —</option>{agents.filter((a: any) => a.is_active).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div></div>
    <label className="check mt"><input type="checkbox" checked={!!d.consent} onChange={e => setD({ ...d, consent: e.target.checked })} /> Customer agreed to share his documents with the bank / loan agent for this loan</label>
  </Modal>;
}

/* ======================================================================== one file */
export function LoanFile({ id, onClose }: { id: number; onClose: () => void }) {
  const F = useLoad<any>(`/loan/files/${id}`); const M = useMeta(); const m = M.data; const f = F.data; const [tab, setTab] = useState('overview'); const [err, setErr] = useState<any>(null);
  if (!f || !m) return <Modal title="Loan file" onClose={onClose}><div className="empty">{F.error ? <ErrorBox e={F.error} /> : 'Loading…'}</div></Modal>;
  const pend = f.docs.filter((d: any) => d.applicant !== 'project' && !['approved', 'na'].includes(d.status)).length;
  return <Modal size="xl" title={<span>{f.customer_name} <span className="muted small">· {f.project} {f.unit ?? ''} · file #{f.id}</span></span>} onClose={onClose}>
    <ErrorBox e={err} />
    <div className="row wrap mb" style={{ gap: 8 }}><Badge c={stageColor(f.stage)}>{f.stage_label}</Badge><Badge c="plain">{f.customer_type === 'self_employed' ? 'Self-employed' : 'Salaried'}{f.co_applicant ? ` + co-applicant ${f.co_applicant}` : ''}</Badge>{f.agent && <Badge c="b-navy">Agent: {f.agent}</Badge>}{f.partner && <Badge c="b-blue">Partner: {f.partner}</Badge>}{f.loan_required && <Badge c="b-orange">Loan {cr(f.loan_required)}</Badge>}
      <a className="btn sm" href={`tel:${f.phone}`}><I.Phone size={13} />{f.phone}</a><a className="btn sm" target="_blank" rel="noreferrer" href={`https://wa.me/91${f.phone}`}><WaIcon size={13} />WhatsApp</a></div>
    <Tabs tabs={[['overview', 'Stages'], ['docs', `Documents (${pend} pending)`], ['bank', `Bank & disbursement (${f.apps.length})`], ['reports', `Daily reports (${f.reports.length})`], ['changes', `Approvals${f.changes_pending ? ` (${f.changes_pending})` : ''}`]]} value={tab} onChange={setTab} />
    <div className="mt">{tab === 'overview' && <StagesTab f={f} m={m} reload={F.reload} setErr={setErr} />}{tab === 'docs' && <DocsTab f={f} m={m} reload={F.reload} setErr={setErr} />}{tab === 'bank' && <BankTab f={f} m={m} reload={F.reload} setErr={setErr} />}{tab === 'reports' && <ReportsTab f={f} m={m} reload={F.reload} setErr={setErr} />}{tab === 'changes' && <LoanChanges f={f} reload={F.reload} />}</div>
  </Modal>;
}
async function pickUpload(accept = 'application/pdf,image/*'): Promise<string | null> {
  return new Promise(res => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = async () => { const fl = i.files?.[0]; if (!fl) return res(null); try { const r = await upload('/loan/upload', fl); res(r.file_id); } catch (e: any) { alert(e.message); res(null); } }; i.click(); });
}
function StagesTab({ f, m, reload, setErr }: any) {
  const toast = useToast(); const allowed = m.me.work ? m.stages : m.stages.filter((s: any) => m.agent_stages.includes(s[0]));
  const [s, setS] = useState<any>({ stage: f.stage, remarks: '', next_action: f.next_action ?? '', evidence_file_id: null });
  const [nx, setNx] = useState({ next_action: f.next_action ?? '', next_followup_at: f.next_followup_at ? new Date(new Date(f.next_followup_at).getTime() + 330 * 60000).toISOString().slice(0, 16) : '' });
  const idx = m.stages.findIndex((x: any) => x[0] === f.stage);
  return <><div className="loan-steps">{m.stages.filter((x: any) => !['rejected', 'closed'].includes(x[0])).map(([k, l]: any, i: number) => <div key={k} className={`ls ${i < idx ? 'done' : i === idx ? 'cur' : ''}`}><span>{i + 1}</span><small>{l}</small></div>)}</div>
    {(m.me.work || m.me.agent) && !f.closed_at && <div className="card card-in mt"><b>Move the file</b><div className="form f3 mt"><div className="fld"><label>Stage</label><select value={s.stage} onChange={e => setS({ ...s, stage: e.target.value })}>{allowed.map(([k, l]: any) => <option key={k} value={k}>{l}</option>)}</select></div>
      <div className="fld"><label>Remarks</label><input value={s.remarks} onChange={e => setS({ ...s, remarks: e.target.value })} /></div><div className="fld"><label>Next action</label><input value={s.next_action} onChange={e => setS({ ...s, next_action: e.target.value })} /></div></div>
      <div className="row mt"><button className="btn sm" onClick={async () => { const id = await pickUpload(); if (id) setS({ ...s, evidence_file_id: id }); }}><I.Paperclip size={13} />{s.evidence_file_id ? 'Evidence attached ✓' : 'Attach evidence'}</button>
        <button className="btn primary sm" onClick={async () => { try { await post(`/loan/files/${f.id}/stage`, { ...s, remarks: s.remarks || undefined, next_action: s.next_action || undefined, evidence_file_id: s.evidence_file_id || undefined }); toast('Stage saved'); reload(); } catch (e) { setErr(e); } }}>Save stage</button></div></div>}
    <div className="card card-in mt"><b>Next follow-up</b><div className="form mt"><div className="fld"><label>Next action</label><input value={nx.next_action} onChange={e => setNx({ ...nx, next_action: e.target.value })} /></div><div className="fld"><label>Date & time</label><input type="datetime-local" value={nx.next_followup_at} onChange={e => setNx({ ...nx, next_followup_at: e.target.value })} /></div></div>
      <button className="btn sm mt" onClick={async () => { try { await api(`/loan/files/${f.id}`, { method: 'PATCH', body: { next_action: nx.next_action || undefined, next_followup_at: nx.next_followup_at ? new Date(nx.next_followup_at).toISOString() : undefined } }); toast('Saved'); reload(); } catch (e) { setErr(e); } }}>Save</button></div>
    <h3 className="mt">History</h3>{[...f.stages].reverse().map((g: any) => <div key={g.id} className="kv"><span><b>{stageName(m, g.stage)}</b> {g.remarks && `– ${g.remarks}`}{g.next_action && <div className="small muted">Next: {g.next_action}</div>}{g.evidence_file_id && <a className="small" href={fileUrl(g.evidence_file_id)} target="_blank" rel="noreferrer"> 📎 evidence</a>}</span><span className="small muted">{fmtDT(g.at)} · {g.by_name}</span></div>)}</>;
}
function DocsTab({ f, m, reload, setErr }: any) {
  const toast = useToast(); const [add, setAdd] = useState<any>(null);
  const groups: [string, string][] = [['main', `Customer (${f.customer_type === 'self_employed' ? 'self-employed' : 'salaried'})`], ['co', `Co-applicant${f.co_applicant ? ' – ' + f.co_applicant : ''}`], ['project', 'Agreement & project documents']];
  const setSt = async (d: any, status: string) => { let note: string | undefined; if (['rejected', 'reupload'].includes(status)) { const n = prompt('What is wrong / what is needed?'); if (!n) return; note = n; } try { await api(`/loan/docs/${d.id}`, { method: 'PATCH', body: { status, note } }); reload(); } catch (e) { setErr(e); } };
  return <>{groups.map(([g, l]) => { const ds = f.docs.filter((d: any) => d.applicant === g); if (!ds.length) return null; return <div key={g} className="mb"><h3>{l}</h3>
    {ds.map((d: any) => <div key={d.id} className="kv"><span><b>{d.name}</b> <Badge c={DOC_C[d.status] ?? 'plain'}>{DOC_LABEL[d.status]}</Badge>{d.note && <div className="small" style={{ color: 'var(--c-danger)' }}>{d.note}</div>}
      {d.current_file && <div className="small"><a href={fileUrl(d.current_file)} target="_blank" rel="noreferrer">📄 v{d.version} {d.original_name}</a>{(d.versions ?? []).length > 1 && <span className="muted"> · earlier: {d.versions.slice(1).map((v: any) => <a key={v.version} href={fileUrl(v.file)} target="_blank" rel="noreferrer"> v{v.version}</a>)}</span>}</div>}</span>
      <span className="row" style={{ gap: 4 }}>
        {!f.closed_at && <button className="btn sm" onClick={async () => { const id = await pickUpload(); if (!id) return; try { await post(`/loan/docs/${d.id}/file`, { file_id: id }); toast('Uploaded'); reload(); } catch (e) { setErr(e); } }}><I.Upload size={13} />Upload</button>}
        <select value="" onChange={e => e.target.value && setSt(d, e.target.value)} style={{ width: 120 }}><option value="">Status…</option>{m.doc_status.filter((s: string) => m.me.work || ['not_received', 'received', 'na'].includes(s)).map((s: string) => <option key={s} value={s}>{DOC_LABEL[s]}</option>)}</select></span></div>)}</div>; })}
    {add ? <div className="row"><select value={add.applicant} onChange={e => setAdd({ ...add, applicant: e.target.value })}><option value="main">Customer</option><option value="co">Co-applicant</option><option value="project">Project / agreement</option></select><input value={add.name} placeholder="Document name" onChange={e => setAdd({ ...add, name: e.target.value })} />
      <button className="btn primary sm" onClick={async () => { try { await post(`/loan/files/${f.id}/docs`, add); setAdd(null); reload(); } catch (e) { setErr(e); } }}>Add</button></div> : <button className="btn sm" onClick={() => setAdd({ applicant: 'main', name: '' })}><I.Plus size={13} />Add another document</button>}
    <p className="small muted mt">Documents stay private: only the loan team and the agent of this file can open them. Every upload keeps the earlier versions.</p></>;
}
function BankTab({ f, m, reload, setErr }: any) {
  const toast = useToast(); const [na, setNa] = useState<any>(null); const [ds, setDs] = useState<any>(null);
  return <>{f.apps.map((a: any) => <div key={a.id} className="card card-in mb"><div className="row wrap" style={{ gap: 8 }}><b style={{ fontSize: 16 }}>{a.bank}</b><span className="muted">{a.branch ?? ''} {a.app_no ? `· App ${a.app_no}` : ''}</span><Badge c={a.status === 'sanctioned' ? 'b-green' : a.status === 'query' ? 'b-red' : a.status === 'rejected' ? 'b-red' : 'b-navy'}>{a.status}</Badge>
      <span className="small">Legal: <b>{a.legal_status}</b> · Technical: <b>{a.technical_status}</b></span></div>
    <div className="grid g4 mt"><div><div className="small muted">Applied</div><b>{cr(a.applied_amount)}</b></div><div><div className="small muted">Sanctioned</div><b>{a.sanctioned_amount ? cr(a.sanctioned_amount) : '—'}</b></div><div><div className="small muted">Rate · tenure</div><b>{a.rate ? `${a.rate}%` : '—'} · {a.tenure_months ? `${a.tenure_months / 12} yrs` : '—'}</b></div><div><div className="small muted">EMI</div><b>{a.emi ? inr(a.emi) : '—'}</b></div></div>
    {a.officer && <div className="small mt">Loan officer: {a.officer} {a.officer_phone && <a href={`tel:${a.officer_phone}`}>{a.officer_phone}</a>}</div>}
    {a.sanction_conditions && <div className="small mt">Conditions: {a.sanction_conditions}</div>}{a.sanction_file && <a className="small" href={fileUrl(a.sanction_file)} target="_blank" rel="noreferrer">📄 Sanction letter</a>}
    <div className="row wrap mt" style={{ gap: 6 }}>
      <select value="" onChange={async e => { const v = e.target.value; if (!v) return; try { await api(`/loan/apps/${a.id}`, { method: 'PATCH', body: v.startsWith('L:') ? { legal_status: v.slice(2) } : v.startsWith('T:') ? { technical_status: v.slice(2) } : { status: v } }); reload(); } catch (x) { setErr(x); } }}><option value="">Update…</option><option value="processing">Bank processing</option><option value="L:in_progress">Legal – in progress</option><option value="L:cleared">Legal – cleared</option><option value="L:issue">Legal – issue</option><option value="T:in_progress">Technical – in progress</option><option value="T:cleared">Technical – cleared</option><option value="T:issue">Technical – issue</option><option value="rejected">Rejected by bank</option><option value="withdrawn">Withdrawn</option></select>
      <button className="btn sm" onClick={async () => { const q = prompt('Bank query'); if (!q) return; try { await post(`/loan/apps/${a.id}/queries`, { query: q }); reload(); } catch (x) { setErr(x); } }}><I.MessageSquareWarning size={13} />Add query</button>
      {m.me.work && a.status !== 'sanctioned' && <button className="btn sm primary" onClick={async () => { const amt = prompt('Sanctioned amount (₹)', String(a.applied_amount ?? '')); if (!amt) return; const rate = prompt('Interest rate % (optional)') || undefined; const ten = prompt('Tenure in months (optional)') || undefined; const emi = prompt('EMI ₹ (optional)') || undefined; const cond = prompt('Sanction conditions (optional)') || undefined;
        try { await api(`/loan/apps/${a.id}`, { method: 'PATCH', body: { status: 'sanctioned', sanctioned_amount: Number(amt), rate: rate ? Number(rate) : undefined, tenure_months: ten ? Number(ten) : undefined, emi: emi ? Number(emi) : undefined, sanction_date: new Date().toISOString().slice(0, 10), sanction_conditions: cond } }); toast('Sanction recorded'); reload(); } catch (x) { setErr(x); } }}><I.BadgeCheck size={13} />Record sanction</button>}
      {m.me.work && <button className="btn sm" onClick={async () => { const id = await pickUpload(); if (!id) return; try { await api(`/loan/apps/${a.id}`, { method: 'PATCH', body: { sanction_file: id } }); reload(); } catch (x) { setErr(x); } }}><I.Upload size={13} />Sanction letter</button>}
      {m.me.work && a.status === 'sanctioned' && <button className="btn sm primary" onClick={() => setDs({ app: a, requested_amount: '', approved_amount: '', disbursed_amount: '', disbursed_on: new Date().toISOString().slice(0, 10), utr: '', account: '' })}><I.Banknote size={13} />Disbursement</button>}</div>
    {a.queries.length > 0 && <><div className="small muted mt"><b>Queries</b></div>{a.queries.map((q: any) => <div key={q.id} className="kv"><span>{q.query}{q.resolution && <div className="small muted">↳ {q.resolution} ({fmtDate(q.resolved_on)})</div>}</span>{!q.resolved_on ? <button className="btn sm" onClick={async () => { const r = prompt('How was it resolved?'); if (!r) return; try { await api(`/loan/queries/${q.id}`, { method: 'PATCH', body: { resolution: r } }); reload(); } catch (x) { setErr(x); } }}>Resolve</button> : <Badge c="b-green">resolved</Badge>}</div>)}</>}
    {a.disbursements.length > 0 && <><div className="small muted mt"><b>Disbursements</b></div>{a.disbursements.map((d: any) => <div key={d.id} className="kv"><span>{d.disbursed_amount ? <b>{inr(d.disbursed_amount)}</b> : <>Requested {inr(d.requested_amount)}</>} {d.disbursed_on && `on ${fmtDate(d.disbursed_on)}`} {d.utr && `· UTR ${d.utr}`}</span>
      {d.reconciled ? <Badge c="b-green">reconciled{d.crm_receipt_id ? ' · in ledger' : ''}</Badge> : m.me.manage && d.disbursed_amount ? <button className="btn sm success" onClick={async () => { if (!confirm('Has this money really come into the company account?')) return; try { const r = await post(`/loan/disbursements/${d.id}/reconcile`); toast(r.full ? 'Fully disbursed ✅' : 'Reconciled'); reload(); } catch (x) { setErr(x); } }}>Reconcile</button> : <Badge c="b-amber">not reconciled</Badge>}</div>)}</>}
  </div>)}
    {!f.closed_at && (na ? <div className="card card-in"><div className="form f3">{[['bank', 'Bank *'], ['branch', 'Branch'], ['app_no', 'Application no.'], ['officer', 'Loan officer'], ['officer_phone', 'Officer mobile'], ['applied_amount', 'Applied amount (₹)']].map(([k, l]) => <div key={k} className="fld"><label>{l}</label><input value={na[k] ?? ''} onChange={e => setNa({ ...na, [k]: e.target.value })} /></div>)}</div>
      <div className="row mt"><button className="btn primary" onClick={async () => { try { await post(`/loan/files/${f.id}/apps`, { ...na, applied_amount: na.applied_amount ? Number(na.applied_amount) : undefined }); setNa(null); reload(); } catch (x) { setErr(x); } }}>Save</button><button className="btn" onClick={() => setNa(null)}>Cancel</button></div></div>
      : <button className="btn" onClick={() => setNa({ bank: '' })}><I.Plus size={14} />Bank application</button>)}
    {f.booking && <p className="small muted mt">Buyer ledger: agreement {inr(f.booking.net)} · received {inr(f.booking.received)} · balance {inr(f.booking.net - f.booking.received)} (reconciled disbursements are added as "Home loan" receipts).</p>}
    {ds && <Modal title={`Disbursement – ${ds.app.bank}`} onClose={() => setDs(null)} footer={<button className="btn primary" onClick={async () => { try { await post(`/loan/apps/${ds.app.id}/disbursements`, Object.fromEntries(Object.entries(ds).filter(([k, v]) => k !== 'app' && v !== '').map(([k, v]) => [k, k.endsWith('amount') ? Number(v) : v]))); toast('Saved – reconcile when the money is in the account'); setDs(null); reload(); } catch (x) { setErr(x); } }}>Save</button>}>
      <div className="form">{[['requested_amount', 'Requested (₹)'], ['approved_amount', 'Approved (₹)'], ['disbursed_amount', 'Disbursed (₹)'], ['disbursed_on', 'Date', 'date'], ['utr', 'UTR no.'], ['account', 'Developer bank account']].map(([k, l, t]) => <div key={k} className="fld"><label>{l}</label><input type={t ?? 'text'} value={ds[k]} onChange={e => setDs({ ...ds, [k]: e.target.value })} /></div>)}</div>
      <p className="small muted">Sanctioned {inr(ds.app.sanctioned_amount)}. The file becomes "fully disbursed" only after every disbursement is reconciled.</p></Modal>}</>;
}
function ReportsTab({ f, m, reload, setErr }: any) {
  const toast = useToast(); const blank = { activity: 'phone_call', work: '', customer_visit: '', phone_call: '', bank_visit: '', docs_collected: '', docs_pending: '', bank_update: '', bank_query: '', next_action: '', next_followup: '', remarks: '', no_activity_reason: '', evidence: [] as string[] };
  const [r, setR] = useState<any>(null); const [busy, setBusy] = useState(false);
  const submit = async () => { setBusy(true); let gps: any = {};
    if (r.activity === 'customer_visit' && navigator.geolocation) gps = await new Promise(res => navigator.geolocation.getCurrentPosition(p => res({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy_m: p.coords.accuracy }), () => res({}), { timeout: 8000, enableHighAccuracy: true }));
    try { await post(`/loan/files/${f.id}/reports`, { ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '' && !(Array.isArray(v) && !v.length))), ...gps }); toast('Report submitted'); setR(null); reload(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const fld = (k: string, l: string, area = false) => <div className={`fld ${area ? 'full' : ''}`}><label>{l}</label>{area ? <textarea value={r[k]} onChange={e => setR({ ...r, [k]: e.target.value })} /> : <input value={r[k]} onChange={e => setR({ ...r, [k]: e.target.value })} />}</div>;
  return <>{!f.closed_at && (r ? <div className="card card-in mb"><b>Today's report</b> <span className="small muted">– cannot be changed after submitting (add a correction instead)</span>
    <div className="form f3 mt"><div className="fld"><label>Activity *</label><select value={r.activity} onChange={e => setR({ ...r, activity: e.target.value })}>{Object.entries(ACT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      {r.activity === 'no_activity' ? fld('no_activity_reason', 'Reason for no activity *', true) : <>{fld('work', "Today's work *", true)}
        {r.activity === 'customer_visit' && fld('customer_visit', 'Visit details * (location is recorded)')}{r.activity === 'phone_call' && fld('phone_call', 'Call details')}{r.activity === 'bank_visit' && fld('bank_visit', 'Bank visit details')}
        {fld('docs_collected', 'Documents collected')}{fld('docs_pending', 'Documents pending')}{fld('bank_update', 'Bank application update')}{fld('bank_query', 'Bank query')}{fld('next_action', 'Next action')}
        <div className="fld"><label>Next follow-up</label><input type="date" value={r.next_followup} onChange={e => setR({ ...r, next_followup: e.target.value })} /></div>{fld('remarks', 'Remarks')}</>}</div>
    <div className="row mt"><button className="btn sm" onClick={async () => { const id = await pickUpload(); if (id) setR({ ...r, evidence: [...r.evidence, id] }); }}><I.Paperclip size={13} />Photo / PDF evidence ({r.evidence.length})</button><button className="btn primary" disabled={busy} onClick={submit}>{busy ? 'Submitting…' : 'Submit report'}</button><button className="btn" onClick={() => setR(null)}>Cancel</button></div></div>
    : <button className="btn primary mb" onClick={() => setR({ ...blank })}><I.ClipboardPen size={14} />Write today's report</button>)}
    {f.reports.map((x: any) => <div key={x.id} className="card card-in mb"><div className="row wrap" style={{ gap: 8 }}><b>{fmtDate(x.report_date)}</b><Badge c={x.activity === 'no_activity' ? 'b-amber' : 'b-navy'}>{ACT[x.activity]}</Badge>{x.correction_of && <Badge c="b-red">correction</Badge>}<span className="small muted">{x.by_name} · {fmtDT(x.created_at)}</span>{x.lat && <a className="small" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${x.lat},${x.lng}`}>📍 location</a>}</div>
      <div className="small mt">{x.work ?? x.no_activity_reason}</div>
      {[['Visit', x.customer_visit], ['Call', x.phone_call], ['Bank visit', x.bank_visit], ['Collected', x.docs_collected], ['Pending', x.docs_pending], ['Bank update', x.bank_update], ['Query', x.bank_query], ['Next', x.next_action], ['Follow-up', x.next_followup && fmtDate(x.next_followup)], ['Remarks', x.remarks]].filter(([, v]) => v).map(([k, v]) => <div key={k as string} className="small"><span className="muted">{k}:</span> {v}</div>)}
      {(x.evidence ?? []).length > 0 && <div className="small">{x.evidence.map((e: string, i: number) => <a key={e} href={fileUrl(e)} target="_blank" rel="noreferrer">📎 {i + 1} </a>)}</div>}</div>)}</>;
}

/* ======================================================================== agents */
export function LoanAgents() {
  const A = useLoad<any[]>('/loan/agents'); const M = useMeta(); const toast = useToast(); const [n, setN] = useState<any>(null); const [err, setErr] = useState<any>(null); const [login, setLogin] = useState<any>(null); const [pay, setPay] = useState<any>(null); const [inv, setInv] = useState<any>(null);
  const manage = M.data?.me.manage;
  return <><PageHead title="Loan agents & commission" sub="Internal staff or outside loan agents. Each sees only the files given to him and must report daily.">{manage && <button className="btn primary" onClick={() => setN({ kind: 'external', commission_kind: 'pct', commission_value: 0.25, report_by: '20:00' })}><I.Plus size={15} />Add agent</button>}</PageHead>
    <ErrorBox e={err} />
    <div className="card"><DataTable rows={A.data} loading={A.loading} exportName="loan-agents" cols={[
      { key: 'name', label: 'Agent', render: r => <div><b>{r.name}</b> {!r.is_active && <Badge c="b-red">access removed</Badge>}<div className="small muted">{r.kind === 'internal' ? 'Internal' : r.firm ?? 'External'} · {r.phone}</div></div> },
      { key: 'files', label: 'Files', num: true }, { key: 'reported_today', label: 'Reported today', num: true, render: r => `${r.reported_today}/${r.files}` }, { key: 'sanctioned', label: 'Sanctioned', num: true }, { key: 'disbursed_files', label: 'Disbursed', num: true },
      { key: 'commission_value', label: 'Commission', render: r => r.commission_kind === 'pct' ? `${r.commission_value}% of disbursed` : `${inr(r.commission_value)} / file` },
      { key: 'commission_earned', label: 'Earned / paid / due', num: true, render: r => <span>{inr(r.commission_earned)}<div className="small muted">paid {inr(r.paid)} · <b style={{ color: r.commission_due > 0 ? '#E4773C' : undefined }}>due {inr(r.commission_due)}</b></div></span> },
      { key: 'last_login_at', label: 'Login', render: r => r.kind === 'internal' ? 'employee login' : r.login_phone ? (r.last_login_at ? `seen ${fmtDT(r.last_login_at)}` : 'not opened yet') : '—' },
      ...(manage ? [{ key: 'a', label: '', sort: false, render: (r: any) => <span className="row" style={{ gap: 4 }}>
        {r.kind === 'external' && <button className="btn sm" onClick={() => setInv({ id: r.id, name: r.name, phone: r.phone, has: !!r.login_phone, active: r.is_active, mode: 'own', password: '', must_change: false })}><I.KeyRound size={13} />{!r.is_active ? 'Give access again' : r.login_phone ? 'Login / password' : 'Send login link'}</button>}
        {r.commission_due > 0 && <button className="btn sm" onClick={() => setPay({ id: r.id, name: r.name, amount: r.commission_due, paid_on: new Date().toISOString().slice(0, 10), reference: '' })}><I.IndianRupee size={13} />Pay</button>}
        {r.is_active && <button className="btn sm danger" onClick={async () => { if (!confirm(`Remove ${r.name}'s access now? Files stay, he cannot log in.`)) return; try { await post(`/loan/agents/${r.id}/revoke`); A.reload(); } catch (e) { setErr(e); } }}>Revoke</button>}</span> }] : [])]} /></div>
    {n && <Modal title="Add loan agent" onClose={() => setN(null)} footer={<button className="btn primary" onClick={async () => { try { await post('/loan/agents', { ...n, commission_value: Number(n.commission_value || 0) }); toast('Agent added – press Invite to send the login'); setN(null); A.reload(); } catch (e) { setErr(e); setN(null); } }}>Save</button>}>
      <div className="form">{[['name', 'Name *'], ['phone', 'Mobile *'], ['email', 'Email'], ['firm', 'Firm / DSA name']].map(([k, l]) => <div key={k} className="fld"><label>{l}</label><input value={n[k] ?? ''} onChange={e => setN({ ...n, [k]: e.target.value })} /></div>)}
        <div className="fld"><label>Type</label><select value={n.kind} onChange={e => setN({ ...n, kind: e.target.value })}><option value="external">External agent (own login)</option><option value="internal">Internal staff (uses employee login)</option></select></div>
        <div className="fld"><label>Commission</label><select value={n.commission_kind} onChange={e => setN({ ...n, commission_kind: e.target.value })}><option value="pct">% of disbursed amount</option><option value="fixed">₹ per fully disbursed file</option></select></div>
        <div className="fld"><label>{n.commission_kind === 'pct' ? 'Commission %' : 'Commission ₹ per file'}</label><input type="number" step="0.01" value={n.commission_value} onChange={e => setN({ ...n, commission_value: e.target.value })} /></div>
        <div className="fld"><label>Daily report by</label><input type="time" value={n.report_by} onChange={e => setN({ ...n, report_by: e.target.value })} /></div></div></Modal>}
    {pay && <Modal title={`Commission paid – ${pay.name}`} onClose={() => setPay(null)} footer={<button className="btn primary" onClick={async () => { try { await post(`/loan/agents/${pay.id}/payouts`, { amount: Number(pay.amount), paid_on: pay.paid_on, reference: pay.reference || undefined }); toast('Payment recorded'); setPay(null); A.reload(); } catch (e) { setErr(e); setPay(null); } }}>Save</button>}>
      <div className="form"><div className="fld"><label>Amount (₹)</label><input type="number" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} /></div><div className="fld"><label>Paid on</label><input type="date" value={pay.paid_on} onChange={e => setPay({ ...pay, paid_on: e.target.value })} /></div><div className="fld full"><label>UTR / cheque</label><input value={pay.reference} onChange={e => setPay({ ...pay, reference: e.target.value })} /></div></div></Modal>}
    {inv && <Modal title={`Login for ${inv.name}`} onClose={() => setInv(null)} footer={<button className="btn primary" disabled={inv.mode === 'own' && inv.password.length < 10} onClick={async () => { try { const r = await post(`/loan/agents/${inv.id}/invite`, inv.mode === 'own' ? { password: inv.password, must_change: inv.must_change } : { reset: inv.has || !inv.active }); setLogin({ ...r, _name: inv.name, phone: inv.phone }); setInv(null); A.reload(); } catch (e) { setErr(e); setInv(null); } }}>Create & send link</button>}>
      <p className="small muted" style={{ marginTop: 0 }}>Login = mobile <b>{inv.phone}</b>. The agent opens the link, the mobile number is already filled in, he types the password. He can change it any time (key button at the top right, or in the app).</p>
      <div className="seg mb">{([['own', 'I set the password'], ['auto', 'Make a temporary password']] as const).map(([k, l]) => <button key={k} className={inv.mode === k ? 'on' : ''} onClick={() => setInv({ ...inv, mode: k })}>{l}</button>)}</div>
      {inv.mode === 'own' ? <div className="form"><div className="fld full"><label>Password (min 10 characters, letters + numbers)</label><input value={inv.password} onChange={e => setInv({ ...inv, password: e.target.value })} autoComplete="new-password" /></div>
        <label className="check"><input type="checkbox" checked={inv.must_change} onChange={e => setInv({ ...inv, must_change: e.target.checked })} /> Ask him to change it at first login</label></div>
        : <p className="small">A temporary password is made and shown once; he must change it at first login.</p>}
    </Modal>}
    {login && <LoginShare r={login} name={login._name} onClose={() => setLogin(null)} />}</>;
}

/* ======================================================================== daily report sheet */
export function LoanReports() {
  const t = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); const [q, setQ] = useState({ from: t, to: t, project_id: '', agent_id: '' });
  const path = `/loan/reports?${Object.entries(q).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&')}`; const R = useLoad<any>(path, [path]);
  const P = useLoad<any[]>('/crm/projects'); const A = useLoad<any[]>('/loan/agents'); const [open, setOpen] = useState<number | null>(null);
  return <><PageHead title="Agent daily reports" sub="Every report as soon as it is submitted. Reports cannot be changed – corrections are new rows.">
      <a className="btn" target="_blank" rel="noreferrer" href={`/loan/print/?${Object.entries(q).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&')}`}><I.Printer size={15} />PDF / print</a><button className="btn primary" onClick={() => download(`/loan/reports/export?${Object.entries(q).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&')}`, `loan-daily-report-${q.from}.xlsx`)}><I.FileDown size={15} />Excel</button></PageHead>
    <div className="card mb"><div className="toolbar" style={{ flexWrap: 'wrap', gap: 8 }}><label className="small">From <input type="date" value={q.from} onChange={e => setQ({ ...q, from: e.target.value })} /></label><label className="small">To <input type="date" value={q.to} onChange={e => setQ({ ...q, to: e.target.value })} /></label>
      <select value={q.project_id} onChange={e => setQ({ ...q, project_id: e.target.value })}><option value="">All projects</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <select value={q.agent_id} onChange={e => setQ({ ...q, agent_id: e.target.value })}><option value="">All agents</option>{(A.data ?? []).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div></div>
    {(R.data?.missing_today ?? []).length > 0 && <div className="card mb"><div className="card-h"><h3>⚠ No report yet today ({R.data.missing_today.length})</h3></div><div className="card-b small">{R.data.missing_today.map((x: any) => <span key={x.id} className="chip" style={{ marginRight: 6, display: 'inline-block', marginBottom: 4, cursor: 'pointer' }} onClick={() => setOpen(x.id)}>{x.agent}: {x.customer_name} ({x.project} {x.unit ?? ''})</span>)}</div></div>}
    <div className="card"><DataTable rows={R.data?.rows} loading={R.loading} onRow={r => setOpen(r.file_id)} cols={[{ key: 'report_date', label: 'Date', render: r => <div>{fmtDate(r.report_date)}<div className="small muted">{new Date(r.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div></div> },
      { key: 'unit', label: 'Project · unit', render: r => `${r.project} · ${r.unit ?? ''}` }, { key: 'customer_name', label: 'Customer' }, { key: 'agent', label: 'Agent' },
      { key: 'activity', label: 'Activity', render: r => <Badge c={r.activity === 'no_activity' ? 'b-amber' : 'b-navy'}>{ACT[r.activity]}{r.correction_of ? ' · correction' : ''}</Badge> },
      { key: 'work', label: 'Work / reason', render: r => <div className="small" style={{ maxWidth: 280 }}>{r.work ?? r.no_activity_reason}</div> }, { key: 'docs_collected', label: 'Collected', render: r => <span className="small">{r.docs_collected ?? ''}</span> },
      { key: 'docs_pending', label: 'Pending', render: r => <span className="small">{r.docs_pending ?? r.docs_open ?? ''}</span> }, { key: 'bank_status', label: 'Bank', render: r => <span className="small">{r.bank_update ?? r.bank_status ?? ''}</span> },
      { key: 'next_action', label: 'Next', render: r => <span className="small">{r.next_action ?? ''}{r.next_followup ? ` (${fmtDate(r.next_followup)})` : ''}</span> }, { key: 'evidence', label: '', render: r => (r.evidence ?? []).length ? `📎${r.evidence.length}` : '' }]} /></div>
    {open && <LoanFile id={open} onClose={() => { setOpen(null); R.reload(); }} />}</>;
}

/* ======================================================================== agent portal (mobile first) */
export function LoanAgentHome() {
  const D = useLoad<any>('/loan/me'); const d = D.data; const k = d?.kpi ?? {};
  const tiles: [string, any, ReactNode, string][] = [['Total files', k.files, <I.Folder key="a" size={18} />, '#2563EB'], ['Report pending today', k.report_pending, <I.ClipboardPen key="b" size={18} />, '#E4773C'], ['Documents pending', k.docs_pending, <I.FileWarning key="c" size={18} />, '#B26A00'], ['Documents done', k.docs_done, <I.FileCheck2 key="d" size={18} />, '#16834A'],
    ['At bank', k.at_bank, <I.Landmark key="e" size={18} />, '#14264B'], ['Bank queries', k.queries, <I.MessageSquareWarning key="f" size={18} />, '#C0362C'], ['Sanctioned', k.sanctioned, <I.BadgeCheck key="g" size={18} />, '#2563EB'], ['Disbursed', k.disbursed, <I.Banknote key="h" size={18} />, '#16834A'], ['Follow-ups overdue', k.overdue, <I.AlarmClock key="i" size={18} />, '#C0362C']];
  return <><PageHead title={d ? `Namaste ${d.agent.name.split(' ')[0]} 🙏` : 'My loan files'} sub={d ? `Submit a report for every file before ${String(d.agent.report_by).slice(0, 5)} today – work done or the reason for no activity.` : undefined} />
    {D.error && <ErrorBox e={D.error} />}
    <div className="loan-tiles mb">{tiles.map(([l, v, ic, c]) => <div key={l} className="lt" style={{ borderColor: c }}><span style={{ color: c }}>{ic}</span><b>{v ?? '–'}</b><small>{l}</small></div>)}</div>
    <LoanFiles agentMode /></>;
}

/* ======================================================================== printable daily report (Print → Save as PDF) */
export function LoanReportPrint() {
  const qs = typeof window !== 'undefined' ? window.location.search.slice(1) : ''; const R = useLoad<any>(`/loan/reports?${qs}`); const rows = R.data?.rows ?? [];
  const p = new URLSearchParams(qs);
  return <div className="cs-print"><div className="no-print row mb" style={{ gap: 8 }}><button className="btn primary" onClick={() => window.print()}><I.Printer size={15} />Print / Save as PDF</button></div>
    <div className="cs-sheet" style={{ maxWidth: 1100 }}><div className="cs-head"><img src="/sdi-mark.png" alt="" /><div><h2>Home loans – agent daily report</h2><div className="small">{p.get('from') ?? 'today'}{p.get('to') && p.get('to') !== p.get('from') ? ` to ${p.get('to')}` : ''} · {rows.length} reports</div></div></div>
      <table className="cs-tbl" style={{ fontSize: 11 }}><thead><tr><th>Date</th><th>Project · unit</th><th>Customer</th><th>Agent</th><th>Activity</th><th>Work / reason</th><th>Docs collected</th><th>Docs pending</th><th>Bank</th><th>Next action</th><th>Follow-up</th></tr></thead><tbody>
        {rows.map((r: any) => <tr key={r.id}><td>{fmtDate(r.report_date)}</td><td>{r.project} {r.unit ?? ''}</td><td>{r.customer_name}</td><td>{r.agent}</td><td>{ACT[r.activity]}{r.correction_of ? ' (corr.)' : ''}</td><td>{r.work ?? r.no_activity_reason}</td><td>{r.docs_collected ?? ''}</td><td>{r.docs_pending ?? r.docs_open ?? ''}</td><td>{r.bank_update ?? r.bank_status ?? ''}</td><td>{r.next_action ?? ''}</td><td>{r.next_followup ? fmtDate(r.next_followup) : ''}</td></tr>)}</tbody></table>
      {(R.data?.missing_today ?? []).length > 0 && <p className="small"><b>No report today:</b> {R.data.missing_today.map((x: any) => `${x.agent} – ${x.customer_name} (${x.unit ?? ''})`).join('; ')}</p>}</div></div>;
}
