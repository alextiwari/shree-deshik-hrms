'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, Modal, ErrorBox, useLoad, useToast } from '@/components/ui';
import { api, post, patch, del, upload, fmtDate, inr, fileUrl } from '@/lib/api';

/** Employee → Family & Insurance tab (family members with Aadhaar, health policies with members, nominee, PDF). */
export function FamilyInsurance({ id, canWrite }: { id: number; canWrite: boolean }) {
  const toast = useToast(); const { data, reload, error } = useLoad<any>(`/employees/${id}/family-insurance`, [id]);
  const [edit, setEdit] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const [showPolicy, setShowPolicy] = useState(false); const [policyBusy, setPolicyBusy] = useState(false);
  const [policy, setPolicy] = useState<any>({ premium_status: 'pending', members_text: '' });
  const setP = (k: string, v: any) => setPolicy((p: any) => ({ ...p, [k]: v }));
  const savePolicy = async () => {
    setErr(null); setPolicyBusy(true);
    try {
      const members = String(policy.members_text ?? '').split('\n').map((line: string) => line.trim()).filter(Boolean).map((line: string) => {
        const [name, relation, date_of_birth] = line.split(',').map((x: string) => x.trim());
        return { name, relation: relation || 'Other', date_of_birth: date_of_birth || null };
      });
      await post('/employees/' + id + '/insurance', { ...policy, members, members_text: undefined, premium: policy.premium ? Number(policy.premium) : undefined });
      setShowPolicy(false); setPolicy({ premium_status: 'pending', members_text: '' }); reload(); toast('Insurance policy saved ✓');
    } catch (e) { setErr(e); } finally { setPolicyBusy(false); }
  };
  if (error) return <ErrorBox e={error} />; if (!data) return <div className="empty">Loading…</div>;
  const saveFam = async () => {
    setErr(null); const b: any = { name: edit.name, relation: edit.relation, date_of_birth: edit.date_of_birth || null, phone: edit.phone || null };
    if (edit.aadhaar && !String(edit.aadhaar).includes('•')) b.aadhaar = edit.aadhaar;
    try { if (edit.id) await patch(`/employees/${id}/family/${edit.id}`, b); else await post(`/employees/${id}/family`, b); setEdit(null); reload(); toast('Saved'); } catch (e) { setErr(e); }
  };
  return <>
    <div className="row mb"><h3 style={{ margin: 0 }}><I.Users size={16} /> Family</h3><span className="right" />
      {canWrite && <button className="btn sm" onClick={() => setEdit({ relation: 'Wife' })}><I.Plus size={13} />Add family member</button>}</div>
    <div className="card mb"><table className="tbl"><thead><tr><th>Name</th><th>Relation</th><th>Date of birth</th><th>Aadhaar</th><th>Mobile</th>{canWrite && <th />}</tr></thead><tbody>
      {data.family.length === 0 && <tr><td colSpan={6} className="empty">No family members yet</td></tr>}
      {data.family.map((f: any) => <tr key={f.id}><td><b>{f.name}</b></td><td>{f.relation}</td><td>{fmtDate(f.date_of_birth)}</td><td className="mono">{f.aadhaar ?? '—'}</td><td>{f.phone ?? '—'}</td>
        {canWrite && <td className="right"><button className="btn sm" onClick={() => setEdit({ ...f, date_of_birth: f.date_of_birth?.slice(0, 10) })}><I.Pencil size={13} /></button>{' '}
          <button className="btn sm" onClick={async () => { if (!confirm(`Remove ${f.name}?`)) return; await del(`/employees/${id}/family/${f.id}`); reload(); }}><I.Trash2 size={13} /></button></td>}</tr>)}
    </tbody></table></div>

    <div className="row mb"><h3 style={{ margin: 0 }}><I.HeartPulse size={16} /> Health insurance</h3><span className="right" />{canWrite && <button className="btn sm primary" onClick={() => { setPolicy({ premium_status: 'pending', members_text: '' }); setShowPolicy(true); }}><I.Plus size={13} />Add policy</button>}</div>
    {showPolicy && <div className="card mb" style={{ padding: 16 }}>
      <div className="row mb"><b>Add / update health policy</b><span className="right" /><button className="btn sm" onClick={() => setShowPolicy(false)}>Close</button></div>
      <ErrorBox e={err} />
      <div className="form">
        <label>Insurance Company *<input value={policy.insurer ?? ''} onChange={e => setP('insurer', e.target.value)} placeholder="e.g. Care Health Insurance" /></label>
        <label>Plan Name<input value={policy.plan ?? ''} onChange={e => setP('plan', e.target.value)} /></label>
        <label>Policy Number *<input value={policy.policy_no ?? ''} onChange={e => setP('policy_no', e.target.value.toUpperCase())} /></label>
        <label>Policy / Cover Type<input value={policy.cover_type ?? ''} onChange={e => setP('cover_type', e.target.value)} placeholder="Group Mediclaim / Family Floater" /></label>
        <label>Valid From<input type="date" value={policy.start_date ?? ''} onChange={e => setP('start_date', e.target.value)} /></label>
        <label>Valid Until<input type="date" value={policy.end_date ?? ''} onChange={e => setP('end_date', e.target.value)} /></label>
        <label>Total Premium (₹)<input type="number" min="0" value={policy.premium ?? ''} onChange={e => setP('premium', e.target.value)} /></label>
        <label>Premium Payment Mode<input value={policy.payment_mode ?? ''} onChange={e => setP('payment_mode', e.target.value)} placeholder="Annual / Half-yearly / Monthly" /></label>
        <label>Next Premium Due Date<input type="date" value={policy.premium_due_date ?? ''} onChange={e => setP('premium_due_date', e.target.value)} /></label>
        <label>Premium Status<select value={policy.premium_status ?? 'pending'} onChange={e => setP('premium_status', e.target.value)}><option value="pending">Pending</option><option value="paid">Paid</option><option value="not_applicable">Not applicable</option></select></label>
        <label>Premium Paid Date<input type="date" value={policy.premium_paid_at ?? ''} onChange={e => setP('premium_paid_at', e.target.value)} /></label>
        <label>Sum Insured / Cover Amount<input value={policy.sum_insured ?? ''} onChange={e => setP('sum_insured', e.target.value)} placeholder="₹5,00,000" /></label>
        <label>Insurance Contact Name<input value={policy.insurer_contact_name ?? ''} onChange={e => setP('insurer_contact_name', e.target.value)} /></label>
        <label>Insurance Contact Mobile<input value={policy.insurer_contact_phone ?? ''} onChange={e => setP('insurer_contact_phone', e.target.value)} /></label>
        <label>Insurance Contact Email<input type="email" value={policy.insurer_email ?? ''} onChange={e => setP('insurer_email', e.target.value)} /></label>
        <label>TPA / cashless helpline name<input value={policy.tpa_name ?? ''} onChange={e => setP('tpa_name', e.target.value)} placeholder="e.g. Medi Assist" /></label>
        <label>TPA / cashless helpline number<input value={policy.tpa_phone ?? ''} onChange={e => setP('tpa_phone', e.target.value)} /></label>
        <label>Nominee<input value={policy.nominee ?? ''} onChange={e => setP('nominee', e.target.value)} /></label>
        <label>Nominee Share<input value={policy.nominee_share ?? ''} onChange={e => setP('nominee_share', e.target.value)} /></label>
        <label style={{ gridColumn: '1 / -1' }}>Covered Members (one per line: Name, Relation, DOB)<textarea rows={3} value={policy.members_text ?? ''} onChange={e => setP('members_text', e.target.value)} placeholder={'Employee Name, Self, 1990-05-15\nFamily Name, Wife, 1992-01-01'} /></label>
        <label style={{ gridColumn: '1 / -1' }}>Notes<textarea rows={2} value={policy.medical_notes ?? ''} onChange={e => setP('medical_notes', e.target.value)} /></label>
      </div>
      <div className="row mt"><span className="right" /><button className="btn primary" disabled={policyBusy || !policy.policy_no?.trim()} onClick={savePolicy}>{policyBusy ? 'Saving…' : 'Save Policy'}</button></div>
    </div>}
    {data.policies.length === 0 && <div className="note">No policy yet. Use <b>Employees → Insurance import</b> to load the Excel and PDFs.</div>}
    {data.policies.map((p: any) => <div key={p.id} className="card mb" style={{ padding: 16 }}>
      <div className="row"><div><div style={{ fontWeight: 800, fontSize: 16 }}>{p.insurer} · {p.plan ?? ''}</div><div className="small muted">Policy <b className="mono">{p.policy_no}</b> · {p.cover_type ?? ''}</div></div>
        <span className="right" /><Badge c={p.status === 'expired' ? 'b-red' : p.status === 'renew_soon' ? 'b-amber' : 'b-green'}>{p.status === 'renew_soon' ? 'renew soon' : p.status}</Badge>{canWrite && <button className="btn sm" onClick={() => { setPolicy({ ...p, members_text: '', medical_notes: p.medical_notes === '(restricted)' ? '' : (p.medical_notes ?? '') }); setShowPolicy(true); }}>Edit policy</button>}</div>
      <div className="dl mt"><dt>Valid</dt><dd>{fmtDate(p.start_date)} → {fmtDate(p.end_date)}</dd><dt>Premium</dt><dd>{inr(p.premium)}{p.payment_mode ? (' · ' + p.payment_mode) : ''}</dd>
        <dt>Next premium due</dt><dd>{fmtDate(p.premium_due_date)} · <Badge c={p.premium_status === 'paid' ? 'b-green' : p.premium_status === 'pending' ? 'b-amber' : 'b-gray'}>{p.premium_status ?? 'pending'}</Badge></dd>{p.premium_paid_at && <><dt>Paid date</dt><dd>{fmtDate(p.premium_paid_at)}</dd></>}
        <dt>Sum insured</dt><dd>{p.sum_insured ?? '—'}</dd><dt>Nominee</dt><dd>{p.nominee ?? '—'}{p.nominee_share ? ` (${p.nominee_share})` : ''}</dd>
        {p.medical_notes && <><dt>Medical declaration</dt><dd>{p.medical_notes}</dd></>}</div>
      {(p.tpa_name || p.tpa_phone) && <div className="small muted mt">TPA / cashless helpline: {[p.tpa_name, p.tpa_phone].filter(Boolean).join(' · ')}</div>}
      {(p.insurer_contact_name || p.insurer_contact_phone || p.insurer_email) && <div className="small muted mt">Insurance contact: {[p.insurer_contact_name, p.insurer_contact_phone, p.insurer_email].filter(Boolean).join(' · ')}</div>}
            <div className="small muted mt">Covered: {p.members.map((m: any) => `${m.name} (${m.relation}${m.medical_note && m.medical_note !== '(restricted)' ? ` – ${m.medical_note}` : ''})`).join(', ') || '—'}</div>
      <div className="row mt">{p.file_id ? <a className="btn sm" href={fileUrl(p.file_id)} target="_blank" rel="noreferrer"><I.FileText size={13} />Open policy PDF</a> : <span className="small muted">PDF not uploaded</span>}
        {canWrite && <label className="btn sm"><I.Upload size={13} />{p.file_id ? 'Replace PDF' : 'Upload PDF'}<input hidden type="file" accept="application/pdf" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { await upload(`/insurance/${p.id}/file`, f); reload(); toast('PDF saved ✓'); } catch (x: any) { toast(x.message, true); } }} /></label>}</div>
    </div>)}

    {edit && <Modal title={edit.id ? 'Edit family member' : 'Add family member'} onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={saveFam}>Save</button></>}>
      <ErrorBox e={err} /><div className="form">
        <label>Name<input value={edit.name ?? ''} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
        <label>Relation<select value={edit.relation ?? ''} onChange={e => setEdit({ ...edit, relation: e.target.value })}>{['Wife', 'Husband', 'Son', 'Daughter', 'Mother', 'Father', 'Brother', 'Sister', 'Other'].map(r => <option key={r}>{r}</option>)}</select></label>
        <label>Date of birth<input type="date" value={edit.date_of_birth ?? ''} onChange={e => setEdit({ ...edit, date_of_birth: e.target.value })} /></label>
        <label>Aadhaar (12 digits)<input value={edit.aadhaar ?? ''} onChange={e => setEdit({ ...edit, aadhaar: e.target.value })} placeholder="1234 5678 9012" /></label>
        <label>Mobile<input value={edit.phone ?? ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} /></label>
      </div></Modal>}
  </>;
}

/** Employees → Insurance import: Excel (preview → match → save) then policy PDFs (auto-matched). */
export function InsuranceImport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const [file, setFile] = useState<File | null>(null); const [pv, setPv] = useState<any>(null); const [map, setMap] = useState<Record<string, string>>({});
  const [res, setRes] = useState<any>(null); const [pdfRes, setPdfRes] = useState<any[] | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<any>(null);
  const missing = useLoad<any[]>(res ? '/insurance/missing' : null, [res]);
  const preview = async (f: File, mapping = map) => { setBusy(true); setErr(null); try { const r = await upload('/insurance-import', f, { mapping: JSON.stringify(mapping) }); setPv(r); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const apply = async () => { if (!file) return; setBusy(true); setErr(null); try { const r = await upload('/insurance-import', file, { apply: 1, mapping: JSON.stringify(Object.fromEntries(pv.preview.map((p: any) => [p.key, map[p.key] ?? p.employee_id ?? null]))) }); setRes(r); onDone(); toast('Saved ✓'); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const pdfs = async (fl: FileList) => {
    const f = new FormData(); Array.from(fl).forEach(x => f.append('files', x)); setBusy(true);
    try { setPdfRes(await api('/insurance-pdfs', { method: 'POST', form: f })); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return <Modal size="xl" title="Insurance & family import" onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
    <ErrorBox e={err} />
    <div className="note mb"><b>Step 1:</b> Choose the Excel (Health Insurance details or Employee Records). Check that every name is matched to the right employee, then press <b>Save</b>.<br />
      <b>Step 2:</b> Choose all policy PDFs together — each goes to the right employee by policy number. Aadhaar is saved encrypted; only HR, Accountant, Founder / Director and Super Admin can see it in full.</div>
    {!res && <label className="btn primary"><I.FileSpreadsheet size={15} />{file ? `Change Excel (${file.name})` : 'Step 1: Choose Excel'}<input hidden type="file" accept=".xlsx" onChange={e => { const f = e.target.files?.[0]; if (f) { setFile(f); setMap({}); preview(f, {}); } }} /></label>}
    {busy && <div className="empty">Working…</div>}
    {pv && !res && <>
      <table className="tbl mt"><thead><tr><th>Name in Excel</th><th>HRMS employee</th><th>Aadhaar</th><th>Date of birth</th><th>Family</th><th>Policy</th></tr></thead><tbody>
        {pv.preview.map((p: any) => <tr key={p.key} style={!(map[p.key] ?? p.employee_id) ? { background: 'rgba(192,54,44,.07)' } : undefined}>
          <td><b>{p.excel_name}</b></td>
          <td><select value={map[p.key] ?? p.employee_id ?? ''} onChange={e => setMap({ ...map, [p.key]: e.target.value })}><option value="">— skip (not matched) —</option>{pv.employees.map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.code})</option>)}</select></td>
          <td>{p.self_aadhaar ? '✓' : '—'}</td><td>{fmtDate(p.dob)}</td><td className="small">{p.family.join(', ') || '—'}</td><td className="mono small">{p.policies.join(', ') || '—'}</td></tr>)}
      </tbody></table>
      <div className="row mt"><span className="small muted">{pv.preview.filter((p: any) => !(map[p.key] ?? p.employee_id)).length} not matched — choose the employee, or leave as skip.</span><span className="right" /><button className="btn primary" disabled={busy} onClick={apply}><I.Check size={15} />Save to HRMS</button></div>
    </>}
    {res && <><div className="note mb" style={{ borderColor: "#16834A" }}>✓ Saved: {res.employees_updated} employees (Aadhaar / date of birth), {res.family_saved} family members, {res.policies_saved} policies.{res.skipped?.length ? ` Skipped: ${res.skipped.join(', ')}` : ''}</div>
      <label className="btn primary"><I.FileUp size={15} />Step 2: Choose policy PDFs (all together)<input hidden multiple type="file" accept="application/pdf" onChange={e => e.target.files?.length && pdfs(e.target.files)} /></label>
      {pdfRes && <table className="tbl mt"><thead><tr><th>PDF</th><th>Result</th></tr></thead><tbody>{pdfRes.map((r, i) => <tr key={i}><td>{r.file}</td><td>{r.ok ? <span>✓ {r.employee} – policy {r.policy_no}</span> : <span className="muted">✗ {r.reason}</span>}</td></tr>)}</tbody></table>}
      {missing.data && missing.data.length > 0 && <div className="warn mt"><b>No health policy yet:</b> {missing.data.map(m => m.name.trim()).join(', ')}</div>}
    </>}
  </Modal>;
}
