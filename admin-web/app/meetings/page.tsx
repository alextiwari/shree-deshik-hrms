'use client';
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, Modal, PageHead, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { get, post, fmtDate, fmtTime, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const PURPOSES: [string, string][] = [['client', 'Client'], ['supplier', 'Supplier'], ['contractor', 'Contractor'], ['bank', 'Bank'], ['government', 'Government'], ['payment', 'Payment'], ['interview', 'Job interview'], ['internal', 'Internal meeting'], ['personal', 'Personal'], ['other', 'Other']];
const ST: Record<string, string> = { requested: 'जवाब बाकी', approved: 'fix ✓', declined: 'मना / सौंपा', cancelled: 'cancel', done: 'पूरी', missed: 'नहीं हुई' };

function MeetingForm({ hosts, defaultHost, onClose, onSaved, busy }: { hosts: any[]; defaultHost?: number; onClose: () => void; onSaved: () => void; busy?: boolean }) {
  const toast = useToast(); const [v, setV] = useState<any>({ host_user_id: defaultHost ?? hosts[0]?.id, date: today(), minutes: 30, priority: 'normal', purpose: 'client', kind: busy ? 'busy' : 'meeting' });
  const [slots, setSlots] = useState<any>(null); const [err, setErr] = useState<any>(null);
  useEffect(() => { if (v.host_user_id) get(`/meetings/slots?host=${v.host_user_id}&date=${v.date}&minutes=${v.minutes}`).then(setSlots).catch(() => setSlots(null)); }, [v.host_user_id, v.date, v.minutes]);
  const save = async () => { try { if (!v.start_at) throw new Error('समय चुनें'); const r = await post('/meetings', v); toast(r.status === 'approved' ? 'Meeting fix ✓' : 'Request भेज दी ✓'); onSaved(); } catch (e: any) { setErr(e); if (e?.status === 409) setSlots((s: any) => s); } };
  return <Modal size="lg" title={busy ? 'Busy समय लगाएँ' : 'Meeting का समय'} onClose={onClose} footer={<button className="btn primary" onClick={save}><I.Send size={14} />{busy ? 'Save' : 'Request भेजें'}</button>}><ErrorBox e={err} />
    <div className="form">
      {!busy && <div className="fld"><label>किससे मिलना है</label><select value={v.host_user_id ?? ''} onChange={e => setV({ ...v, host_user_id: Number(e.target.value), start_at: null })}>{hosts.map(h => <option key={h.id} value={h.id}>{h.name?.trim() || h.email}{h.designation ? ` (${h.designation})` : ''}</option>)}</select></div>}
      {!busy && <div className="fld"><label>Visitor का नाम</label><input value={v.visitor_name ?? ''} onChange={e => setV({ ...v, visitor_name: e.target.value })} /></div>}
      {!busy && <div className="fld"><label>Mobile</label><input value={v.visitor_phone ?? ''} onChange={e => setV({ ...v, visitor_phone: e.target.value })} placeholder="WhatsApp पर समय भेजने के लिए" /></div>}
      {!busy && <div className="fld"><label>Company</label><input value={v.visitor_company ?? ''} onChange={e => setV({ ...v, visitor_company: e.target.value })} /></div>}
      {!busy && <div className="fld"><label>किस काम से</label><select value={v.purpose} onChange={e => setV({ ...v, purpose: e.target.value })}>{PURPOSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>}
      {!busy && <div className="fld"><label>कितना ज़रूरी</label><select value={v.priority} onChange={e => setV({ ...v, priority: e.target.value })}><option value="normal">सामान्य</option><option value="important">ज़रूरी</option><option value="very_important">बहुत ज़रूरी</option></select></div>}
      {busy && <div className="fld full"><label>कारण</label><input value={v.title ?? ''} onChange={e => setV({ ...v, title: e.target.value })} placeholder="जैसे: Site visit" /></div>}
      <div className="fld"><label>Date</label><input type="date" min={today()} value={v.date} onChange={e => setV({ ...v, date: e.target.value, start_at: null })} /></div>
      <div className="fld"><label>कितना समय</label><select value={v.minutes} onChange={e => setV({ ...v, minutes: Number(e.target.value), start_at: null })}>{[15, 30, 45, 60, 90, 120, 180, 240].map(m => <option key={m} value={m}>{m} मिनट</option>)}</select></div>
      <div className="fld full"><label>ख़ाली समय चुनें <span className="muted small">(भरा हुआ समय नहीं दिखता · meetings के बीच {slots?.gap_minutes ?? 10} मिनट gap)</span></label>
        <div className="row wrap" style={{ gap: 6 }}>{slots?.free?.map((s: string) => <button type="button" key={s} className={`btn sm${v.start_at === s ? ' primary' : ''}`} onClick={() => setV({ ...v, start_at: s })}>{fmtTime(s)}</button>)}{slots && !slots.free.length && <span className="muted">इस दिन कोई समय ख़ाली नहीं</span>}</div>
        {slots?.busy?.length > 0 && <div className="small muted mt">Book: {slots.busy.map((b: any) => `${fmtTime(b.start_at)}–${fmtTime(b.end_at)}`).join(', ')}</div>}</div>
      {!busy && <div className="fld full"><label>छोटी जानकारी</label><textarea value={v.note ?? ''} onChange={e => setV({ ...v, note: e.target.value })} placeholder="जैसे: Flat 204 का final rate तय करना है" /></div>}
    </div></Modal>;
}

function Meetings() {
  const { can, me } = useApp(); const toast = useToast(); const hosts = useLoad<any[]>('/meetings/hosts'); const amHost = (hosts.data ?? []).some(h => h.id === me?.user_id) || can('*');
  const [tab, setTab] = useState('today'); const [date, setDate] = useState(today()); const [form, setForm] = useState<'meeting' | 'busy' | null>(null); const [move, setMove] = useState<any>(null);
  const q = tab === 'today' ? `/meetings?date=${date}&view=all` : tab === 'requests' ? '/meetings?status=requested&view=all' : tab === 'mine' ? '/meetings?view=mine' : `/meetings?from=${today()}&view=all`;
  const m = useLoad<any[]>(q, [tab, date]);
  const decide = async (id: number, decision: string, extra: any = {}) => { try { const r = await post(`/meetings/${id}/decide`, { decision, ...extra }); toast('Done ✓'); if (r.whatsapp_url && confirm('Visitor को WhatsApp पर समय भेजें?')) window.open(r.whatsapp_url, '_blank'); m.reload(); } catch (e: any) { toast(e.message); } };
  return <>
    <PageHead title="Meetings" sub="Sir से मिलने का समय: request, approve, एक समय पर दो meeting नहीं">
      {(can('meetings.request') || amHost) && <button className="btn primary" onClick={() => setForm('meeting')}><I.CalendarPlus size={15} />{amHost ? 'नई meeting' : 'Meeting request'}</button>}
      {amHost && <button className="btn" onClick={() => setForm('busy')}><I.Ban size={15} />Busy समय</button>}
    </PageHead>
    <Tabs tabs={[['today', 'दिन के हिसाब से'], ['requests', 'जवाब बाकी'], ['upcoming', 'आने वाली'], ['mine', 'मेरी requests']]} value={tab} onChange={setTab} />
    {tab === 'today' && <div className="row mb" style={{ gap: 8 }}><button className="btn sm" onClick={() => setDate(new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10))}><I.ChevronLeft size={14} /></button><input type="date" className="btn" value={date} onChange={e => setDate(e.target.value)} /><button className="btn sm" onClick={() => setDate(new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10))}><I.ChevronRight size={14} /></button><button className="btn sm" onClick={() => setDate(today())}>आज</button></div>}
    <div className="card"><DataTable rows={m.data} loading={m.loading} empty="कोई meeting नहीं" cols={[
      { key: 'start_at', label: 'समय', render: r => <div><b>{fmtTime(r.start_at)}–{fmtTime(r.end_at)}</b>{tab !== 'today' && <div className="small muted">{fmtDate(r.start_at)}</div>}</div> },
      { key: 'title', label: 'किससे / क्यों', render: r => <div><b>{r.kind === 'busy' ? `⛔ Busy – ${r.title}` : r.title}</b>{r.visitor_company && <span className="muted small"> · {r.visitor_company}</span>}{r.decision_note && <div className="small muted">{r.decision_note}</div>}{r.outcome_note && <div className="small" style={{ color: 'var(--c-success)' }}>तय हुआ: {r.outcome_note}</div>}</div> },
      { key: 'host_name', label: 'Sir', render: r => r.host_name?.trim() }, { key: 'requested_by_name', label: 'Request', render: r => r.requested_by_name?.trim() },
      { key: 'priority', label: '', render: r => r.priority !== 'normal' ? <Badge c={r.priority === 'very_important' ? 'b-red' : 'b-amber'}>{r.priority === 'very_important' ? 'बहुत ज़रूरी' : 'ज़रूरी'}</Badge> : null },
      { key: 'status', label: 'Status', render: r => <span><Badge s={r.status === 'approved' ? 'approved' : r.status === 'requested' ? 'pending' : r.status}>{ST[r.status]}</Badge>{r.redirect_name && <div className="small muted">→ {r.redirect_name}</div>}{r.visit_status && <div className="small muted">Reception: {r.visit_status}</div>}</span> },
      { key: 'x', label: '', sort: false, render: r => (r.host_user_id === me?.user_id || can('*')) && <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
        {r.status === 'requested' && <button className="btn sm success" onClick={() => decide(r.id, 'approve')}><I.Check size={13} />Approve</button>}
        {['requested', 'approved'].includes(r.status) && r.kind === 'meeting' && <button className="btn sm" onClick={() => setMove(r)}><I.Clock size={13} />दूसरा समय</button>}
        {r.status === 'requested' && <select className="btn sm" defaultValue="" onChange={e => { if (e.target.value) decide(r.id, 'redirect', { redirect_to_user: Number(e.target.value) }); }}><option value="">👤 किसी और को</option>{(hosts.data ?? []).filter(h => h.id !== r.host_user_id).map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select>}
        {r.status === 'requested' && <button className="btn sm" onClick={() => { const n = prompt('कारण (optional)') ?? undefined; decide(r.id, 'decline', { note: n }); }}><I.X size={13} />मना</button>}
        {r.status === 'approved' && <button className="btn sm" onClick={() => { const n = prompt('क्या तय हुआ?'); if (n != null) decide(r.id, 'done', { outcome_note: n }); }}>पूरी हुई</button>}
        {r.status === 'approved' && <button className="btn sm ghost" onClick={() => decide(r.id, 'cancel')}>Cancel</button>}</div> }]} /></div>
    {form && hosts.data && <MeetingForm hosts={form === 'busy' ? [{ id: me?.user_id }] : hosts.data} defaultHost={form === 'busy' ? me?.user_id : undefined} busy={form === 'busy'} onClose={() => setForm(null)} onSaved={() => { setForm(null); m.reload(); }} />}
    {move && <Reschedule m={move} onClose={() => setMove(null)} onDone={() => { setMove(null); m.reload(); }} />}
  </>;
}
function Reschedule({ m, onClose, onDone }: { m: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const mins = Math.round((Date.parse(m.end_at) - Date.parse(m.start_at)) / 60000); const [date, setDate] = useState(new Date(Date.parse(m.start_at) + 330 * 60000).toISOString().slice(0, 10)); const s = useLoad<any>(`/meetings/slots?host=${m.host_user_id}&date=${date}&minutes=${mins}`, [date]);
  return <Modal title={`नया समय: ${m.title}`} onClose={onClose}><input type="date" className="btn mb" min={today()} value={date} onChange={e => setDate(e.target.value)} />
    <div className="row wrap" style={{ gap: 6 }}>{s.data?.free?.map((x: string) => <button key={x} className="btn sm" onClick={async () => { try { const r = await post(`/meetings/${m.id}/decide`, { decision: 'reschedule', start_at: x }); toast('नया समय fix ✓'); if (r.whatsapp_url && confirm('Visitor को WhatsApp पर नया समय भेजें?')) window.open(r.whatsapp_url, '_blank'); onDone(); } catch (e: any) { toast(e.message); } }}>{fmtTime(x)}</button>)}</div></Modal>;
}
export default function Page() { return <AdminPage><Meetings /></AdminPage>; }
