'use client';
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Avatar, Badge, Modal, PageHead, Stat, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { get, post, upload, fmtDate, fmtTime, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const PURPOSES: [string, string][] = [['client', 'Client (flat / plot)'], ['supplier', 'Supplier'], ['contractor', 'Contractor'], ['bank', 'Bank'], ['government', 'Government office'], ['interview', 'Job interview'], ['payment', 'Payment'], ['personal', 'Personal'], ['other', 'Other']];
const ST: Record<string, [string, string]> = { waiting: ['इंतज़ार – Sir को बताया', 'b-amber'], send_in: ['✅ अंदर भेजो', 'b-green'], wait: ['⏳ 10 मिनट रुकवाओ', 'b-amber'], redirected: ['👤 किसी और से', ''], declined: ['❌ आज नहीं', 'b-red'], in_meeting: ['Meeting में', 'b-navy'], left: ['चले गए', ''] };

function CheckIn({ hosts, onClose, onSaved }: { hosts: any[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const projects = useLoad<any[]>('/m/projects'); const [v, setV] = useState<any>({ host_user_id: hosts[0]?.id, purpose: 'client', people_count: 1 }); const [old, setOld] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const lookup = async (ph: string) => { const d = ph.replace(/\D/g, ''); if (d.length < 10) { setOld(null); return; } const r = await get(`/visitors/lookup?phone=${d}`).catch(() => null); setOld(r); if (r) setV((x: any) => ({ ...x, name: r.name, company: r.company ?? x.company, photo_file_id: r.photo_file_id ?? x.photo_file_id })); };
  return <Modal size="lg" title="Visitor entry" onClose={onClose} footer={<button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); try { const r = await post('/visits', v); toast(r.blacklisted ? '⛔ यह व्यक्ति blacklist में है!' : 'Entry हो गई, Sir को सूचना गई ✓'); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); } }}><I.Send size={14} />Entry करें</button>}><ErrorBox e={err} />
    {old?.blacklisted && <div className="err mb">⛔ यह व्यक्ति BLACKLIST में है: {old.blacklist_reason}</div>}
    {old && !old.blacklisted && <div className="note mb">पुराने visitor ✓ – {old.visits_count} बार आ चुके। पिछली बार: {old.history?.[0] ? `${fmtDate(old.history[0].created_at)} · ${old.history[0].host ?? ''}${old.history[0].outcome_note ? ' · ' + old.history[0].outcome_note : ''}` : '—'}</div>}
    <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
      <label style={{ cursor: 'pointer', textAlign: 'center' }}><Avatar name={v.name ?? '?'} photo={v.photo_file_id} size="lg" /><div className="small muted">📸 Photo</div>
        <input type="file" hidden accept="image/*" capture="user" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { const up = await upload('/me/files?purpose=document', f); setV({ ...v, photo_file_id: up.id }); } catch (x: any) { toast(x.message); } }} /></label>
      <div className="form" style={{ flex: 1 }}>
        <div className="fld"><label>Mobile</label><input value={v.phone ?? ''} onChange={e => { setV({ ...v, phone: e.target.value }); lookup(e.target.value); }} placeholder="10 अंक – पुराना हो तो नाम अपने-आप" /></div>
        <div className="fld"><label>नाम <span className="req">*</span></label><input value={v.name ?? ''} onChange={e => setV({ ...v, name: e.target.value })} /></div>
        <div className="fld"><label>कहाँ से (company / गाँव)</label><input value={v.company ?? ''} onChange={e => setV({ ...v, company: e.target.value })} /></div>
        <div className="fld"><label>किससे मिलना है <span className="req">*</span></label><select value={v.host_user_id ?? ''} onChange={e => setV({ ...v, host_user_id: Number(e.target.value) })}>{hosts.map(h => <option key={h.id} value={h.id}>{h.name?.trim() || h.email}</option>)}</select></div>
        <div className="fld"><label>किस काम से</label><select value={v.purpose} onChange={e => setV({ ...v, purpose: e.target.value })}>{PURPOSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="fld"><label>Project</label><select value={v.project_id ?? ''} onChange={e => setV({ ...v, project_id: e.target.value ? Number(e.target.value) : null })}><option value="">—</option>{projects.data?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="fld"><label>कितने लोग</label><input type="number" min={1} value={v.people_count} onChange={e => setV({ ...v, people_count: Number(e.target.value) })} /></div>
        <div className="fld"><label>गाड़ी नंबर</label><input value={v.vehicle_no ?? ''} onChange={e => setV({ ...v, vehicle_no: e.target.value })} /></div>
      </div></div></Modal>;
}

function Reception() {
  const { can, me } = useApp(); const toast = useToast(); const hosts = useLoad<any[]>('/meetings/hosts'); const [tab, setTab] = useState('today'); const [date, setDate] = useState(today());
  const vis = useLoad<any[]>(tab === 'today' ? `/visits?date=${date}&all=1` : null, [tab, date]); const exp = useLoad<any[]>(tab === 'expected' ? `/meetings?date=${today()}&status=approved&view=all` : null, [tab]); const rep = useLoad<any>(tab === 'report' ? '/visitors/report' : null, [tab]);
  const [n, setN] = useState(false); const amHost = (hosts.data ?? []).some(h => h.id === me?.user_id);
  useEffect(() => { if (tab !== 'today') return; const t = setInterval(() => vis.reload(), 10000); return () => clearInterval(t); }, [tab, vis.reload]);
  const act = async (id: number, action: string, extra: any = {}) => { try { await post(`/visits/${id}/respond`, { action, ...extra }); vis.reload(); } catch (e: any) { toast(e.message); } };
  const rows = vis.data ?? [];
  return <>
    <PageHead title="Reception" sub="Visitor entry, Sir को तुरंत सूचना, जवाब, check-out और रोज़ की list">{can('visitors.manage') && <button className="btn primary" onClick={() => setN(true)}><I.UserPlus size={15} />Visitor entry</button>}</PageHead>
    <Tabs tabs={[['today', 'आज के visitors'], ['expected', 'आज कौन आने वाला है'], ['report', 'महीने की report']]} value={tab} onChange={setTab} />
    {tab === 'today' && <>
      <div className="row mb" style={{ gap: 8 }}><input type="date" className="btn" value={date} max={today()} onChange={e => setDate(e.target.value)} /></div>
      <div className="grid g4 mb"><Stat icon={<I.Users size={20} />} label="आज आए" value={rows.length} /><Stat icon={<I.Hourglass size={20} />} label="इंतज़ार में" value={rows.filter(r => ['waiting', 'wait'].includes(r.status)).length} color="var(--c-warning)" /><Stat icon={<I.Handshake size={20} />} label="मिले" value={rows.filter(r => ['send_in', 'in_meeting', 'left'].includes(r.status) && r.called_in_at).length} color="var(--c-success)" /><Stat icon={<I.UserX size={20} />} label="बिना मिले गए" value={rows.filter(r => r.status === 'left' && !r.called_in_at).length} color="var(--c-danger)" /></div>
      <div className="card"><DataTable rows={rows} loading={vis.loading} empty="आज अभी कोई visitor नहीं" cols={[
        { key: 'created_at', label: 'आए', render: r => <b>{fmtTime(r.created_at)}</b> },
        { key: 'name', label: 'Visitor', render: r => <div className="row" style={{ gap: 8 }}><Avatar name={r.name} photo={r.photo} /><div><b>{r.blacklisted && '⛔ '}{r.name}</b><div className="small muted">{r.company ?? ''}{r.phone ? ` · ${r.phone}` : ''}{r.visits_count > 1 ? ` · ${r.visits_count}वीं बार` : ''}</div></div></div> },
        { key: 'purpose', label: 'काम', render: r => <span>{PURPOSES.find(p => p[0] === r.purpose)?.[1] ?? r.purpose}{r.project ? ` · ${r.project}` : ''}{r.people_count > 1 ? ` · ${r.people_count} लोग` : ''}{r.meeting_at && <div className="small" style={{ color: 'var(--c-success)' }}>appointment {fmtTime(r.meeting_at)}</div>}</span> },
        { key: 'host_name', label: 'किससे', render: r => <span>{r.host_name?.trim()}{r.redirect_name && <div className="small muted">→ {r.redirect_name}</div>}</span> },
        { key: 'status', label: 'Sir का जवाब', render: r => <span><span className={`badge ${ST[r.status]?.[1] ?? ''}`}>{ST[r.status]?.[0] ?? r.status}</span>{r.response_note && <div className="small muted">{r.response_note}</div>}<div className="small muted">इंतज़ार {r.wait_minutes} मिनट</div></span> },
        { key: 'x', label: '', sort: false, render: r => <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
          {(r.host_user_id === me?.user_id || can('*')) && ['waiting', 'wait'].includes(r.status) && <><button className="btn sm success" onClick={() => act(r.id, 'send_in')}>अंदर भेजो</button><button className="btn sm" onClick={() => act(r.id, 'wait', { note: '10 मिनट' })}>10 मिनट</button>
            <select className="btn sm" defaultValue="" onChange={e => { if (e.target.value) act(r.id, 'redirected', { redirect_to_user: Number(e.target.value) }); }}><option value="">👤 किसी और से</option>{(hosts.data ?? []).filter(h => h.id !== r.host_user_id).map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select><button className="btn sm" onClick={() => act(r.id, 'declined', { note: 'कल बुलाएँ' })}>आज नहीं</button></>}
          {r.status !== 'left' && can('visitors.manage') && <button className="btn sm" onClick={() => { const o = prompt('मुलाक़ात में क्या तय हुआ? (optional)') ?? undefined; act(r.id, 'left', { outcome_note: o || undefined }); }}><I.LogOut size={13} />Check-out</button>}
          {(amHost || can('roles.manage')) && <button className="btn sm ghost" title="Blacklist" onClick={async () => { const why = prompt(r.blacklisted ? 'Blacklist हटाएँ? (OK दबाएँ)' : 'Blacklist का कारण'); if (why == null) return; await post(`/visitors/${r.visitor_id}/blacklist`, { blacklisted: !r.blacklisted, reason: why }); vis.reload(); }}><I.Ban size={13} /></button>}</div> }]} /></div></>}
    {tab === 'expected' && <div className="card"><DataTable rows={exp.data} empty="आज कोई appointment नहीं" cols={[{ key: 'start_at', label: 'समय', render: r => <b>{fmtTime(r.start_at)}</b> }, { key: 'title', label: 'कौन', render: r => <div><b>{r.visitor_name ?? r.title}</b><div className="small muted">{r.visitor_company ?? ''} {r.visitor_phone ?? ''}</div></div> }, { key: 'host_name', label: 'किससे' }, { key: 'visit_status', label: '', render: r => r.visit_id ? <Badge s="approved">आ गए</Badge> : can('visitors.manage') && <button className="btn sm primary" onClick={async () => { await post('/visits', { name: r.visitor_name ?? r.title, phone: r.visitor_phone, company: r.visitor_company, host_user_id: r.host_user_id, purpose: r.purpose, meeting_id: r.id }); toast('आ गए ✓ – Sir को सूचना गई'); exp.reload(); }}>आ गए</button> }]} /></div>}
    {tab === 'report' && rep.data && <div className="grid g3"><div className="card"><div className="card-b"><div className="kv"><span>कुल visits</span><b>{rep.data.visits}</b></div><div className="kv"><span>अलग लोग</span><b>{rep.data.people}</b></div><div className="kv"><span>औसत इंतज़ार</span><b>{rep.data.avg_wait ?? '—'} मिनट</b></div></div></div>
      <div className="card"><div className="card-h"><h3>काम के हिसाब से</h3></div><div className="card-b">{rep.data.by_purpose.map((p: any) => <div key={p.purpose} className="kv"><span>{PURPOSES.find(x => x[0] === p.purpose)?.[1] ?? p.purpose}</span><b>{p.n}</b></div>)}</div></div>
      <div className="card"><div className="card-h"><h3>सबसे ज़्यादा आए</h3></div><div className="card-b">{rep.data.top.map((p: any, i: number) => <div key={i} className="kv"><span>{p.name}{p.company ? ` · ${p.company}` : ''}</span><b>{p.n}</b></div>)}</div></div></div>}
    {n && hosts.data && <CheckIn hosts={hosts.data.length ? hosts.data : [{ id: me?.user_id, name: 'Me' }]} onClose={() => setN(false)} onSaved={() => { setN(false); vis.reload(); }} />}
  </>;
}
export default function Page() { return <AdminPage><Reception /></AdminPage>; }
