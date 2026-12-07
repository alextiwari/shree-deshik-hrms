'use client';
// Post-sales → Clients: every buyer project-wise, birthday & anniversary wishes, app login (payments, demands, documents, construction updates).
import { useState } from 'react';
import * as I from 'lucide-react';
import { DataTable } from '@/components/DataTable';
import { Badge, ErrorBox, Modal, PageHead, Stat, useLoad, useToast } from '@/components/ui';
import { api, post, inr, fmtDate, fmtDT } from '@/lib/api';
import { LoginShare } from '@/components/Crm2';

const wa = (ph: string, t: string) => `https://wa.me/91${String(ph ?? '').replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(t)}`;
const WISH = { birthday: (n: string) => `🎂 Happy Birthday ${n} ji! 🎉\nShree Deshik Infra parivaar ki taraf se aapko janmdin ki dher saari shubhkamnayein. Aapka har din khushiyon se bhara rahe! 🙏`,
  anniversary: (n: string) => `💐 Happy Anniversary ${n} ji! 💑\nShree Deshik Infra parivaar ki taraf se aap dono ko shaadi ki saalgirah ki hardik shubhkamnayein. 🙏` };

export function Clients() {
  const [pid, setPid] = useState(''); const D = useLoad<any>(`/crm/clients${pid ? `?project_id=${pid}` : ''}`); const toast = useToast();
  const [ed, setEd] = useState<any>(null); const [login, setLogin] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const d = D.data; const rows: any[] = d?.rows ?? [];
  const wish = async (r: any, kind: 'birthday' | 'anniversary') => { window.open(wa(r.phone, WISH[kind](String(r.name ?? r.buyer_name).split(' ')[0])), '_blank'); try { await post(`/crm/clients/${r.id}/wished`, { kind }); } catch { } };
  return <><PageHead title="Clients" sub="All buyers project-wise. Add birthday & anniversary to send wishes; give each client an app login to see payments, demands, receipts, documents and construction updates.">
      <select value={pid} onChange={e => setPid(e.target.value)} style={{ minWidth: 200 }}><option value="">All projects</option>{(d?.projects ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></PageHead>
    <ErrorBox e={err} />
    <div className="grid g3 mb"><Stat icon={<I.Users size={18} />} label="Clients" value={rows.length} /><Stat icon={<I.Smartphone size={18} />} label="With app login" value={rows.filter(r => r.has_login).length} /><Stat icon={<I.Cake size={18} />} label="Birthdays / anniversaries – next 7 days" value={d?.events.length ?? 0} color="#E4773C" /></div>
    {(d?.events ?? []).length > 0 && <div className="card mb"><div className="card-h"><h3>🎉 Wishes due</h3></div><div className="card-b">{d.events.map((e: any, i: number) => <div key={i} className="kv">
      <span>{e.kind === 'birthday' ? '🎂' : '💐'} <b>{e.name}</b> · {e.project} {e.unit} · {e.today ? <Badge c="b-orange">today</Badge> : <span className="muted">{new Date('2000-' + e.day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>}</span>
      <button className="btn sm" style={{ background: '#25D366', color: '#fff' }} onClick={() => wish(e, e.kind)}><I.Send size={13} />Wish on WhatsApp</button></div>)}</div></div>}
    <div className="card"><DataTable rows={rows} loading={D.loading} exportName="clients" cols={[
      { key: 'buyer_name', label: 'Client', render: r => <div><b>{r.buyer_name}</b><div className="small muted">{r.phone}{r.buyer_email ? ` · ${r.buyer_email}` : ''}</div></div> },
      { key: 'unit', label: 'Project · unit', render: r => `${r.project} · ${r.unit}${r.config ? ` (${r.config})` : ''}` },
      { key: 'buyer_dob', label: 'Birthday', render: r => r.buyer_dob ? fmtDate(r.buyer_dob) : <span className="muted">—</span> },
      { key: 'buyer_anniversary', label: 'Anniversary', render: r => r.buyer_anniversary ? fmtDate(r.buyer_anniversary) : <span className="muted">—</span> },
      { key: 'bal', label: 'Balance', num: true, render: r => r.price_pending_only ? <span title="Imported: pending amount only">{inr(r.net - r.received)}*</span> : inr(r.net - r.received) },
      { key: 'has_login', label: 'App login', render: r => r.has_login ? <span className="small">✅ {r.last_login_at ? `seen ${fmtDT(r.last_login_at)}` : 'not opened yet'}</span> : <span className="muted small">none</span> },
      { key: 'a', label: '', sort: false, render: r => <span className="row" style={{ gap: 4 }}>
        <button className="btn sm" onClick={() => setEd({ id: r.id, name: r.buyer_name, buyer_dob: r.buyer_dob?.slice(0, 10) ?? '', buyer_anniversary: r.buyer_anniversary?.slice(0, 10) ?? '', buyer_email: r.buyer_email ?? '' })}><I.Pencil size={13} />Details</button>
        <button className="btn sm" onClick={async () => { try { setLogin({ ...(await post(`/crm/bookings/${r.id}/login`, {})), _name: r.buyer_name }); D.reload(); } catch (x) { setErr(x); } }}><I.KeyRound size={13} />{r.has_login ? 'Login' : 'Create login'}</button>
        {r.buyer_dob && <button className="iconbtn" title="Birthday wish" onClick={() => wish(r, 'birthday')}>🎂</button>}{r.buyer_anniversary && <button className="iconbtn" title="Anniversary wish" onClick={() => wish(r, 'anniversary')}>💐</button>}</span> }]} /></div>
    {ed && <Modal title={`Client details · ${ed.name}`} onClose={() => setEd(null)} footer={<button className="btn primary" onClick={async () => { try { await api(`/crm/clients/${ed.id}`, { method: 'PATCH', body: { buyer_dob: ed.buyer_dob || undefined, buyer_anniversary: ed.buyer_anniversary || undefined, buyer_email: ed.buyer_email || undefined } }); toast('Saved'); setEd(null); D.reload(); } catch (x) { setErr(x); } }}>Save</button>}>
      <div className="form"><div className="fld"><label>Birthday</label><input type="date" value={ed.buyer_dob} onChange={e => setEd({ ...ed, buyer_dob: e.target.value })} /></div>
        <div className="fld"><label>Marriage anniversary</label><input type="date" value={ed.buyer_anniversary} onChange={e => setEd({ ...ed, buyer_anniversary: e.target.value })} /></div>
        <div className="fld full"><label>Email</label><input value={ed.buyer_email} onChange={e => setEd({ ...ed, buyer_email: e.target.value })} /></div></div>
      <p className="small muted">On the day, the sales person and sales heads get a reminder, and the client shows under "Wishes due".</p></Modal>}
    {login && <LoginShare r={login} name={login._name} onClose={() => setLogin(null)} />}
  </>;
}
