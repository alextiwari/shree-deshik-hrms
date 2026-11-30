'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, Modal, PageHead, Person, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { post, fmtDate, fmtDT, inr } from '@/lib/api';
import { useApp } from '@/lib/ctx';

/** Employee requests desk: advance / loan (3), complaints & suggestions (6), company rules & training acks (21), urgent message (96), Shree log (90). */
function Desk() {
  const { can } = useApp(); const toast = useToast(); const [tab, setTab] = useState(can('payroll.run') ? 'advance' : 'complaints');
  const adv = useLoad<any[]>(tab === 'advance' ? '/advance-requests' : null, [tab]); const cmp = useLoad<any[]>(tab === 'complaints' ? '/complaints' : null, [tab]);
  const pol = useLoad<any[]>(tab === 'rules' ? '/company-policies' : null, [tab]); const shree = useLoad<any[]>(tab === 'shree' ? '/assistant/log' : null, [tab]);
  const [edit, setEdit] = useState<any>(null); const [acks, setAcks] = useState<any>(null); const ackList = useLoad<any[]>(acks ? `/company-policies/${acks.id}/acks` : null, [acks]);
  const [urgent, setUrgent] = useState<any>({ audience: 'all' }); const [err, setErr] = useState<any>(null);
  const tabs: [string, string][] = [...(can('payroll.run') ? [['advance', 'Advance / loan'] as [string, string]] : []), ['complaints', 'शिकायत / सुझाव'], ['rules', 'Company नियम'], ['urgent', '🚨 Urgent message'], ...(can('audit.read') ? [['shree', 'Shree log'] as [string, string]] : [])];
  return <>
    <PageHead title="Employee requests" sub="Advance, शिकायत, नियम पढ़ने की पुष्टि और ज़रूरी सूचना" />
    <Tabs tabs={tabs} value={tab} onChange={setTab} />
    {tab === 'advance' && <div className="card"><DataTable rows={adv.data} loading={adv.loading} empty="कोई request नहीं" cols={[{ key: 'created_at', label: 'Date', render: r => fmtDate(r.created_at) }, { key: 'name', label: 'Employee', render: r => <Person name={r.name} sub={r.employee_code} /> },
      { key: 'amount', label: 'माँगा', render: r => <b>{inr(r.amount)}</b> }, { key: 'installments', label: 'किस्त', num: true }, { key: 'monthly_salary', label: 'Salary', render: r => inr(r.monthly_salary) }, { key: 'outstanding', label: 'पहले का बाकी', render: r => inr(r.outstanding) }, { key: 'reason', label: 'कारण' },
      { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }, { key: 'x', label: '', render: r => r.status === 'pending' && <div className="row" style={{ gap: 4 }}>
        <button className="btn sm success" onClick={async () => { const a = prompt('कितना approve करें (₹)?', String(r.amount)); if (!a) return; try { await post(`/advance-requests/${r.id}/decide`, { decision: 'approve', amount: Number(a) }); toast('Approved – salary से किस्त में कटेगा'); adv.reload(); } catch (e: any) { toast(e.message); } }}>Approve</button>
        <button className="btn sm" onClick={async () => { const n = prompt('Reject का कारण'); if (!n) return; await post(`/advance-requests/${r.id}/decide`, { decision: 'reject', note: n }); adv.reload(); }}>Reject</button></div> }]} /></div>}
    {tab === 'complaints' && <div className="card"><DataTable rows={cmp.data} loading={cmp.loading} empty="कोई शिकायत नहीं 👍" cols={[{ key: 'created_at', label: 'Date', render: r => fmtDT(r.created_at) }, { key: 'name', label: 'किसने', render: r => r.anonymous ? <i className="muted">बिना नाम</i> : <Person name={r.name} sub={r.employee_code} /> },
      { key: 'category', label: 'Type', render: r => <Badge>{r.category}</Badge> }, { key: 'subject', label: 'बात', render: r => <div><b>{r.subject}</b><div className="small">{r.body}</div>{r.reply && <div className="small" style={{ color: 'var(--c-success)' }}>जवाब: {r.reply}</div>}</div> },
      { key: 'status', label: 'Status', render: r => <Badge s={r.status === 'resolved' ? 'approved' : r.status === 'open' ? 'pending' : r.status}>{r.status}</Badge> }, { key: 'x', label: '', render: r => r.status !== 'resolved' && can('hr.lifecycle') && <button className="btn sm" onClick={async () => { const t = prompt('जवाब लिखें'); if (!t) return; await post(`/complaints/${r.id}/reply`, { reply: t }); toast('जवाब भेजा'); cmp.reload(); }}>जवाब दें</button> }]} /></div>}
    {tab === 'rules' && <><div className="row mb"><button className="btn primary" onClick={() => setEdit({ kind: 'rule', require_ack: true })}><I.Plus size={14} />नया नियम / training</button></div>
      <div className="card"><DataTable rows={pol.data} loading={pol.loading} cols={[{ key: 'title', label: 'नियम', render: r => <div><b>{r.title}</b> <Badge>{r.kind}</Badge>{!r.is_active && <Badge>बंद</Badge>}<div className="small muted" style={{ whiteSpace: 'pre-wrap', maxWidth: 520 }}>{String(r.body).slice(0, 200)}</div></div> },
        { key: 'acked', label: 'पढ़ लिया', render: r => <button className="btn sm ghost" onClick={() => setAcks(r)}>{r.acked}/{r.total} ({r.total ? Math.round(r.acked / r.total * 100) : 0}%)</button> }, { key: 'version', label: 'Ver', num: true }, { key: 'x', label: '', render: r => <button className="btn sm" onClick={() => setEdit(r)}>Edit</button> }]} /></div></>}
    {tab === 'urgent' && <div className="card" style={{ maxWidth: 640 }}><div className="card-h"><h3>🚨 ज़रूरी सूचना – सबके phone पर ring बजेगी</h3></div><div className="card-b form"><ErrorBox e={err} />
      <div className="fld full"><label>Title</label><input value={urgent.title ?? ''} onChange={e => setUrgent({ ...urgent, title: e.target.value })} placeholder="जैसे: आज तेज़ बारिश – सब sites बंद" /></div>
      <div className="fld full"><label>Message</label><textarea value={urgent.body ?? ''} onChange={e => setUrgent({ ...urgent, body: e.target.value })} /></div>
      <button className="btn danger" onClick={async () => { if (!confirm('सबके phone पर ring के साथ भेजें?')) return; try { const r = await post('/announcements/urgent', urgent); toast(`${r.sent_to} लोगों को भेजा ✓`); setUrgent({ audience: 'all' }); setErr(null); } catch (e) { setErr(e); } }}><I.Siren size={15} />भेजें</button>
      <div className="note">App खुलते ही (या 1 मिनट में) phone पर ring बजेगी जब तक employee "पढ़ लिया" न दबाए।</div></div></div>}
    {tab === 'shree' && <div className="card"><DataTable rows={shree.data} loading={shree.loading} cols={[{ key: 'at', label: 'When', render: r => fmtDT(r.at) }, { key: 'who', label: 'Who' }, { key: 'question', label: 'सवाल' }, { key: 'intent', label: 'Type', render: r => <Badge>{r.intent}</Badge> }, { key: 'reply', label: 'Shree का जवाब', render: r => <span className="small">{r.reply}</span> }]} /></div>}
    {edit && <Modal size="lg" title={edit.id ? 'नियम बदलें' : 'नया नियम'} onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={async () => { try { await post('/company-policies', edit); toast('Saved – सबको सूचना गई'); setEdit(null); pol.reload(); } catch (e: any) { toast(e.message); } }}>Save</button>}>
      <div className="form"><div className="fld full"><label>Title</label><input value={edit.title ?? ''} onChange={e => setEdit({ ...edit, title: e.target.value })} /></div>
        <div className="fld"><label>Type</label><select value={edit.kind} onChange={e => setEdit({ ...edit, kind: e.target.value })}><option value="rule">नियम</option><option value="safety">Safety</option><option value="training">Training</option></select></div>
        <label className="check"><input type="checkbox" checked={edit.require_ack !== false} onChange={e => setEdit({ ...edit, require_ack: e.target.checked })} />"मैंने पढ़ लिया" ज़रूरी</label>
        {edit.id && <label className="check"><input type="checkbox" checked={edit.is_active !== false} onChange={e => setEdit({ ...edit, is_active: e.target.checked })} />चालू</label>}
        <div className="fld full"><label>पूरा नियम</label><textarea style={{ minHeight: 220 }} value={edit.body ?? ''} onChange={e => setEdit({ ...edit, body: e.target.value })} /></div></div>
      <div className="note">Text बदलने पर version बढ़ेगा और सबको फिर से पढ़कर confirm करना होगा।</div></Modal>}
    {acks && <Modal title={`${acks.title} – किसने पढ़ा`} onClose={() => setAcks(null)}><DataTable rows={ackList.data} search={false} cols={[{ key: 'name', label: 'Employee' }, { key: 'acked_at', label: 'पढ़ा', render: r => r.acked_at ? fmtDT(r.acked_at) : <Badge c="b-red">अभी नहीं</Badge> }]} /></Modal>}
  </>;
}
export default function Page() { return <AdminPage><Desk /></AdminPage>; }
