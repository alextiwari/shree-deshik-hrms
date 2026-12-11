'use client';
import { useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, ErrorBox, Modal, PageHead, Person, Stat, useLoad, useToast } from '@/components/ui';
import { fmtDate, inr, fileUrl, post, patch, del, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import * as I from 'lucide-react';
import { IncompleteProfiles, InsuranceGuideEditor } from '@/components/InsuranceSelf';
import { InsuranceImport } from '@/components/FamilyInsurance';

const d10 = (x: any) => (x ? String(x).slice(0, 10) : '');
const membersText = (ms: any[]) => (ms ?? []).map((m: any) => [m.name, m.relation, d10(m.date_of_birth)].filter(Boolean).join(', ')).join('\n');
const parseMembers = (t: string) => String(t ?? '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [name, relation, date_of_birth] = l.split(',').map(x => x.trim()); return { name, relation: relation || 'Other', date_of_birth: date_of_birth || null }; });

/** Add a new policy (any employee) or edit one – including moving it to the right employee when it was put on the wrong person. */
function PolicyForm({ p, onClose, onSaved }: { p: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const emps = useLoad<any[]>('/employees');
  const editing = !!p?.id;
  const [v, setV] = useState<any>(() => editing ? { ...p, start_date: d10(p.start_date), end_date: d10(p.end_date), premium_due_date: d10(p.premium_due_date), premium_paid_at: d10(p.premium_paid_at), members_text: membersText(p.covered_members) }
    : { insurer: 'Care Health Insurance', premium_status: 'pending', members_text: '' });
  const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const set = (k: string, x: any) => setV((o: any) => ({ ...o, [k]: x }));
  const moving = editing && v.employee_id && Number(v.employee_id) !== p.employee_id;
  const save = async () => {
    setErr(null); setBusy(true);
    const body: any = { insurer: v.insurer, plan: v.plan, policy_no: v.policy_no, cover_type: v.cover_type, start_date: v.start_date || null, end_date: v.end_date || null, premium: v.premium === '' || v.premium == null ? null : Number(v.premium),
      payment_mode: v.payment_mode, sum_insured: v.sum_insured, nominee: v.nominee, nominee_share: v.nominee_share, premium_due_date: v.premium_due_date || null, premium_paid_at: v.premium_paid_at || null, premium_status: v.premium_status,
      insurer_contact_name: v.insurer_contact_name, insurer_contact_phone: v.insurer_contact_phone, insurer_email: v.insurer_email || null, tpa_name: v.tpa_name, tpa_phone: v.tpa_phone, members: parseMembers(v.members_text) };
    try {
      if (editing) { const r = await patch(`/insurance/${p.id}`, { ...body, employee_id: Number(v.employee_id), move_reason: moving ? v.move_reason : undefined }); toast(r.moved ? 'Policy moved to the right employee ✓' : 'Policy updated ✓'); }
      else { if (!v.employee_id) throw new Error('Choose the employee'); await post(`/employees/${v.employee_id}/insurance`, body); toast('Policy added ✓'); }
      onSaved(); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return <Modal title={editing ? `Edit policy ${p.policy_no}` : 'Add health policy'} size="xl" onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !String(v.policy_no ?? '').trim() || !v.employee_id || (moving && !String(v.move_reason ?? '').trim())} onClick={save}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add policy'}</button></>}>
    <ErrorBox e={err} />
    <div className="form">
      <label style={{ gridColumn: '1 / -1' }}>Employee (policy holder) *<select value={v.employee_id ?? ''} onChange={e => set('employee_id', e.target.value)}><option value="">— choose —</option>{(emps.data ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.full_name ?? `${e.first_name} ${e.last_name ?? ''}`} · {e.employee_code}</option>)}</select></label>
      {moving && <div className="note" style={{ gridColumn: '1 / -1' }}>This policy will move from <b>{p.employee}</b> to the employee chosen above – together with its PDF and covered members.
        <input style={{ width: '100%', marginTop: 6 }} placeholder="Reason (required) – e.g. put on the wrong employee by mistake" value={v.move_reason ?? ''} onChange={e => set('move_reason', e.target.value)} /></div>}
      <label>Insurance company *<input value={v.insurer ?? ''} onChange={e => set('insurer', e.target.value)} /></label>
      <label>Plan<input value={v.plan ?? ''} onChange={e => set('plan', e.target.value)} placeholder="Ultimate Care" /></label>
      <label>Policy number *<input value={v.policy_no ?? ''} onChange={e => set('policy_no', e.target.value.toUpperCase())} /></label>
      <label>Cover type<input value={v.cover_type ?? ''} onChange={e => set('cover_type', e.target.value)} placeholder="Family floater" /></label>
      <label>Valid from<input type="date" value={v.start_date ?? ''} onChange={e => set('start_date', e.target.value)} /></label>
      <label>Valid until<input type="date" value={v.end_date ?? ''} onChange={e => set('end_date', e.target.value)} /></label>
      <label>Sum insured / cover<input value={v.sum_insured ?? ''} onChange={e => set('sum_insured', e.target.value)} placeholder="₹5,00,000" /></label>
      <label>Premium (₹)<input type="number" min="0" value={v.premium ?? ''} onChange={e => set('premium', e.target.value)} /></label>
      <label>Payment mode<input value={v.payment_mode ?? ''} onChange={e => set('payment_mode', e.target.value)} placeholder="Annual" /></label>
      <label>Premium status<select value={v.premium_status ?? 'pending'} onChange={e => set('premium_status', e.target.value)}><option value="pending">Pending</option><option value="paid">Paid</option><option value="not_applicable">Not applicable</option></select></label>
      <label>Next premium due<input type="date" value={v.premium_due_date ?? ''} onChange={e => set('premium_due_date', e.target.value)} /></label>
      <label>Premium paid on<input type="date" value={v.premium_paid_at ?? ''} onChange={e => set('premium_paid_at', e.target.value)} /></label>
      <label>Nominee<input value={v.nominee ?? ''} onChange={e => set('nominee', e.target.value)} /></label>
      <label>Nominee share<input value={v.nominee_share ?? ''} onChange={e => set('nominee_share', e.target.value)} /></label>
      <label>TPA / cashless helpline name<input value={v.tpa_name ?? ''} onChange={e => set('tpa_name', e.target.value)} /></label>
      <label>TPA / cashless helpline number<input value={v.tpa_phone ?? ''} onChange={e => set('tpa_phone', e.target.value)} /></label>
      <label>Insurance contact name<input value={v.insurer_contact_name ?? ''} onChange={e => set('insurer_contact_name', e.target.value)} /></label>
      <label>Insurance contact mobile<input value={v.insurer_contact_phone ?? ''} onChange={e => set('insurer_contact_phone', e.target.value)} /></label>
      <label>Insurance contact email<input type="email" value={v.insurer_email ?? ''} onChange={e => set('insurer_email', e.target.value)} /></label>
      <label style={{ gridColumn: '1 / -1' }}>Covered members – one per line: Name, Relation, Date of birth (YYYY-MM-DD)<textarea rows={4} value={v.members_text ?? ''} onChange={e => set('members_text', e.target.value)} placeholder={'Ajay Maurya, Self, 1990-05-15\nKhushboo Maurya, Spouse, 1992-01-01'} /></label>
    </div>
  </Modal>;
}

function InsuranceRegister() {
  const toast = useToast(); const { can } = useApp(); const canWrite = can('employees.write');
  const policies = useLoad<any[]>('/insurance');
  const missing = useLoad<any[]>('/insurance/missing');
  const [form, setForm] = useState<any>(null); const [imp, setImp] = useState(false);
  const rows = policies.data ?? [];
  const reload = () => { policies.reload(); missing.reload(); };
  const isoToday = new Date().toISOString().slice(0, 10);
  const active = rows.filter(p => !p.end_date || String(p.end_date).slice(0, 10) >= isoToday);
  const expired = rows.filter(p => p.end_date && String(p.end_date).slice(0, 10) < isoToday);
  const due = rows.filter(p => (p.premium_status ?? 'pending') === 'pending');
  const pdf = (p: any) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'application/pdf'; i.onchange = async () => { const f = i.files?.[0]; if (!f) return; try { await upload(`/insurance/${p.id}/file`, f); toast('PDF saved ✓'); reload(); } catch (e: any) { toast(e.message, true); } }; i.click(); };
  const remove = async (p: any) => { if (!confirm(`Delete policy ${p.policy_no} of ${p.employee}? This cannot be undone.`)) return; try { await del(`/insurance/${p.id}`); toast('Deleted'); reload(); } catch (e: any) { toast(e.message, true); } };
  return <>
    <PageHead title="Employee Health Insurance" sub="Company health policies, insured employees and family members, policy documents, premium status and renewal dates.">
      {canWrite && <><button className="btn" onClick={() => setImp(true)}><I.FileSpreadsheet size={14} />Import Excel / PDFs</button><button className="btn primary" onClick={() => setForm({})}><I.Plus size={14} />Add policy</button></>}
    </PageHead>
    <div className="grid g4 mb">
      <Stat icon={<I.ShieldCheck size={20} />} label="Total policies" value={rows.length} />
      <Stat icon={<I.HeartPulse size={20} />} label="Active policies" value={active.length} color="var(--c-success)" />
      <Stat icon={<I.CalendarClock size={20} />} label="Premium pending" value={due.length} color="var(--c-warning)" />
      <Stat icon={<I.AlertTriangle size={20} />} label="Employees without active cover" value={missing.data?.length ?? '—'} color="var(--c-danger)" />
    </div>
    {missing.data?.length > 0 && <div className="card mb"><div className="card-b"><b>Employees without an active policy</b><div className="small muted mt">Check eligibility and add the policy where applicable{canWrite ? ' – click a name to add it.' : '.'}</div><div className="row wrap mt">{missing.data.map((e: any) => <button key={e.id} className="link-btn" disabled={!canWrite} onClick={() => setForm({ employee_id: e.id })}><Badge c="b-amber">{e.name} · {e.employee_code}{canWrite ? ' +' : ''}</Badge></button>)}</div></div></div>}
    <IncompleteProfiles />
    <div className="card mb"><div className="card-b"><b>Policy register</b><div className="small muted">Expired policies: {expired.length} · Covered lives are shown under each policy.{canWrite ? ' Edit a row to change details, members, or move it to the right employee.' : ''}</div>
      <DataTable rows={rows} loading={policies.loading} exportName="employee-health-insurance"
        cols={[
          { key: 'employee', label: 'Employee', render: r => <Person name={r.employee} sub={r.employee_code} /> },
          { key: 'insurer', label: 'Insurance company', render: r => <div><b>{r.insurer}</b><div className="small muted">{r.plan ?? ''}</div></div> },
          { key: 'policy_no', label: 'Policy number', render: r => <span className="mono">{r.policy_no}</span> },
          { key: 'validity', label: 'Policy validity', render: r => <div>{fmtDate(r.start_date)} – {fmtDate(r.end_date)}<div className="small"><Badge s={r.end_date && String(r.end_date).slice(0, 10) < isoToday ? 'expired' : 'active'} /></div></div> },
          { key: 'premium', label: 'Premium', num: true, render: r => <div>{inr(r.premium)}<div className="small muted">Due: {fmtDate(r.premium_due_date)}</div><Badge c={r.premium_status === 'paid' ? 'b-green' : r.premium_status === 'pending' ? 'b-amber' : 'b-gray'}>{r.premium_status ?? 'pending'}</Badge></div> },
          { key: 'members', label: 'Covered members', render: r => <div><b>{r.members}</b><div className="small muted">{(r.covered_members ?? []).map((m: any) => m.name + (m.relation ? ' (' + m.relation + ')' : '')).join(', ')}</div></div> },
          { key: 'file_id', label: 'Policy PDF', render: r => <div className="row" style={{ gap: 4 }}>{r.file_id ? <a className="btn sm" href={fileUrl(r.file_id)} target="_blank" rel="noreferrer"><I.FileText size={13} />Open</a> : <span className="muted small">Not uploaded</span>}
            {canWrite && <button className="btn sm" title={r.file_id ? 'Replace PDF' : 'Upload PDF'} onClick={() => pdf(r)}><I.Upload size={13} /></button>}</div> },
          ...(canWrite ? [{ key: 'act', label: '', render: (r: any) => <div className="row" style={{ gap: 4 }}><button className="btn sm primary" onClick={() => setForm(r)}><I.Pencil size={13} />Edit</button><button className="btn sm" title="Delete policy" onClick={() => remove(r)}><I.Trash2 size={13} /></button></div> }] : []),
        ]} />
    </div></div>
    {canWrite && <InsuranceGuideEditor />}
    {form && <PolicyForm p={form} onClose={() => setForm(null)} onSaved={reload} />}
    {imp && <InsuranceImport onClose={() => setImp(false)} onDone={reload} />}
  </>;
}
export default function Page() { return <AdminPage><InsuranceRegister /></AdminPage>; }
