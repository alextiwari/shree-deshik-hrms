'use client';
/** Insurance self-service (employee mobile web) and HR tools: incomplete profiles + reminders, hospital guide editor. */
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, useLoad, useToast } from '@/components/ui';
import { post, put, fmtDate, fileUrl } from '@/lib/api';

/** Employee: completeness bar, policy e-cards, PDF, helplines, hospital steps, correction request. */
export function MyInsuranceWeb() {
  const toast = useToast();
  const c = useLoad<any>('/me/profile-completeness'); const d = useLoad<any>('/me/family-insurance'); const g = useLoad<any>('/insurance/guide');
  const [fix, setFix] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const send = async () => { setErr(null); try { await post('/me/insurance/correction', fix); toast('Sent to HR ✓'); setFix(null); } catch (e) { setErr(e); } };
  return <div>
    {c.data && <div className="m-card"><div className="row mb"><b>My details: {c.data.percent}% complete</b></div>
      <div style={{ height: 10, borderRadius: 6, background: 'var(--c-border, #eee)', overflow: 'hidden' }}><div style={{ width: `${c.data.percent}%`, height: '100%', background: c.data.percent === 100 ? '#1F7A4D' : '#E4773C' }} /></div>
      {c.data.items.filter((i: any) => i.status !== 'done').map((i: any) => <div key={i.key} className="kv small"><span>{i.en}</span><Badge c={i.status === 'pending' ? 'b-amber' : 'b-red'}>{i.status === 'pending' ? 'With HR for approval' : 'Missing'}</Badge></div>)}
    </div>}
    {(d.data?.policies ?? []).map((p: any) => <div key={p.id} className="m-card" style={{ background: 'linear-gradient(135deg,#E4773C,#8E2E12)', color: '#fff' }}>
      <div className="row"><b style={{ fontSize: 16 }}>{p.insurer}</b><span className="right" /><Badge c={p.status === 'expired' ? 'b-red' : p.status === 'renew_soon' ? 'b-amber' : 'b-green'}>{p.status === 'renew_soon' ? 'renew soon' : p.status}</Badge></div>
      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, margin: '10px 0' }}>{p.policy_no}</div>
      <div className="small">Valid: {fmtDate(p.start_date)} → {fmtDate(p.end_date)} · Cover: {p.sum_insured ?? '—'}</div>
      <div className="small">Covered: {p.members.map((m: any) => `${m.name} (${m.relation})`).join(', ') || '—'}</div>
      <div className="row wrap mt" style={{ gap: 6 }}>
        {p.file_id && <a className="btn sm" href={fileUrl(p.file_id)} target="_blank" rel="noreferrer"><I.FileText size={13} />Policy PDF</a>}
        {p.tpa_phone && <a className="btn sm" href={`tel:${String(p.tpa_phone).replace(/[^\d+]/g, '')}`}><I.Phone size={13} />{p.tpa_name ?? 'TPA'} helpline</a>}
        {p.insurer_contact_phone && <a className="btn sm" href={`tel:${String(p.insurer_contact_phone).replace(/[^\d+]/g, '')}`}><I.Phone size={13} />Insurance company</a>}
        <button className="btn sm" onClick={() => setFix({ policy_id: p.id, message: '' })}><I.MessageSquareWarning size={13} />Something wrong?</button>
      </div></div>)}
    {d.data && !d.data.policies.length && <div className="m-card small muted">No health policy yet – HR will add it.</div>}
    {g.data && <div className="m-card"><b>At the hospital – what to do</b><ol className="small" style={{ paddingLeft: 18 }}>{(g.data.steps_en ?? []).map((s: string, i: number) => <li key={i} style={{ marginTop: 6 }}>{s}</li>)}</ol>
      {g.data.hr_phone && <a className="btn sm" href={`tel:${String(g.data.hr_phone).replace(/[^\d+]/g, '')}`}><I.Phone size={13} />{g.data.hr_name ?? 'HR'}: {g.data.hr_phone}</a>}</div>}
    {fix && <div className="m-card"><b>Tell HR what is wrong</b><ErrorBox e={err} />
      <textarea rows={3} style={{ width: '100%', marginTop: 8 }} value={fix.message} onChange={e => setFix({ ...fix, message: e.target.value })} placeholder="e.g. my daughter is missing from the policy" />
      <div className="row mt"><button className="btn sm" onClick={() => setFix(null)}>Cancel</button><span className="right" /><button className="btn sm primary" disabled={!fix.message.trim()} onClick={send}>Send to HR</button></div></div>}
  </div>;
}

/** HR: employees with incomplete details (lowest first) + one-click reminders. */
export function IncompleteProfiles() {
  const toast = useToast(); const r = useLoad<any[]>('/insurance/incomplete'); const [busy, setBusy] = useState(false);
  const remind = async (ids?: number[]) => { setBusy(true); try { const x = await post('/insurance/incomplete/remind', ids ? { employee_ids: ids } : {}); toast(`Reminder sent to ${x.sent}${x.without_login ? ` · ${x.without_login} without app login` : ''}`); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); } };
  const LABEL: any = { phone: 'Mobile', date_of_birth: 'DOB', address: 'Address', emergency_contact: 'Emergency contact', photo: 'Photo', aadhaar: 'Aadhaar', pan: 'PAN', bank: 'Bank', family: 'Family' };
  return <div className="card mb"><div className="card-b"><div className="row"><b>Employees with incomplete details</b><span className="right" />{!!r.data?.length && <button className="btn sm primary" disabled={busy} onClick={() => remind()}><I.BellRing size={13} />Remind all</button>}</div>
    {r.data && !r.data.length && <div className="small muted mt">Everyone's details are complete ✓</div>}
    <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Employee</th><th>Complete</th><th>Missing</th><th /></tr></thead><tbody>
      {(r.data ?? []).map(e => <tr key={e.id}><td><b>{e.name}</b><div className="small muted">{e.employee_code}{e.department ? ` · ${e.department}` : ''}</div></td>
        <td><Badge c={e.percent < 50 ? 'b-red' : 'b-amber'}>{e.percent}%</Badge></td>
        <td className="small">{e.missing.map((m: string) => LABEL[m] ?? m).join(', ')}</td>
        <td>{e.has_login ? <button className="btn sm" disabled={busy} onClick={() => remind([e.id])}><I.Bell size={12} />Remind</button> : <span className="small muted">no app login</span>}</td></tr>)}
    </tbody></table></div></div></div>;
}

/** HR: hospital / cashless steps shown to employees, and the HR helpline. */
export function InsuranceGuideEditor() {
  const toast = useToast(); const g = useLoad<any>('/insurance/guide'); const [f, setF] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const v = f ?? (g.data ? { hr_name: g.data.hr_name ?? '', hr_phone: g.data.hr_phone ?? '', steps_hi: (g.data.steps_hi ?? []).join('\n'), steps_en: (g.data.steps_en ?? []).join('\n') } : null);
  if (!v) return null;
  const save = async () => { setErr(null); try { await put('/insurance/guide', { hr_name: v.hr_name || null, hr_phone: v.hr_phone || null, steps_hi: v.steps_hi.split('\n'), steps_en: v.steps_en.split('\n') }); toast('Saved ✓'); setF(null); g.reload(); } catch (e) { setErr(e); } };
  return <div className="card mb"><div className="card-b"><b>Hospital guide shown to employees</b><div className="small muted">One step per line. Employees see it under "Meri Insurance".</div><ErrorBox e={err} />
    <div className="form mt">
      <label>HR contact name<input value={v.hr_name} onChange={e => setF({ ...v, hr_name: e.target.value })} /></label>
      <label>HR helpline number<input value={v.hr_phone} onChange={e => setF({ ...v, hr_phone: e.target.value })} /></label>
      <label style={{ gridColumn: '1 / -1' }}>Steps (Hindi)<textarea rows={6} value={v.steps_hi} onChange={e => setF({ ...v, steps_hi: e.target.value })} /></label>
      <label style={{ gridColumn: '1 / -1' }}>Steps (English)<textarea rows={6} value={v.steps_en} onChange={e => setF({ ...v, steps_en: e.target.value })} /></label>
    </div><div className="row mt"><span className="right" /><button className="btn primary" disabled={!f} onClick={save}>Save guide</button></div></div></div>;
}
