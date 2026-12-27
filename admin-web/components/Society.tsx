'use client';
// Co-operative housing society formation per project (API: backend/src/modules/society.ts).
// SocietyPanel = the "Society formation" tab of a project; SocietyPage = Post-sales → Society formation (choose a project).
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, useLoad, useToast } from '@/components/ui';
import { put } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const STATUS: [string, string][] = [['planning', 'Planning'], ['applied', 'Applied to Registrar'], ['registered', 'Registered'], ['handed_over', 'Handed over to society']];
const COLS: [string, string][] = [['form', 'Form'], ['kyc', 'ID copies'], ['share_paid', 'Share money'], ['deposit_paid', 'Maint. deposit'], ['bylaws_signed', 'Bye-laws signed']];

export function SocietyPanel({ pid }: { pid: number }) {
  const { can } = useApp(); const edit = can('crm.inventory.manage', 'crm.possession'); const editMem = edit || can('crm.bookings');
  const D = useLoad<any>(`/projects/${pid}/society`, [pid]); const toast = useToast();
  const [f, setF] = useState<any>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (D.data) setF({ name: D.data.society.name ?? '', reg_no: D.data.society.reg_no ?? '', reg_date: D.data.society.reg_date ?? '', chief_promoter: D.data.society.chief_promoter ?? '', status: D.data.society.status ?? 'planning', notes: D.data.society.notes ?? '' }); }, [D.data]);
  if (D.error) return <ErrorBox e={D.error} />;
  const d = D.data; if (!d || !f) return <div className="empty">Loading…</div>;
  const save = async (extra: any = {}) => { setBusy(true); try { await put(`/projects/${pid}/society`, { ...f, ...extra }); toast('Society details saved'); D.reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); } };
  const step = (k: string, v: any) => save({ steps: { [k]: v } });
  const mem = async (unitId: number, patch: any) => { try { await put(`/projects/${pid}/society/members/${unitId}`, patch); D.reload(); } catch (e: any) { toast(e.message, true); } };
  const s = d.summary;
  return <div className="soc">
    <div className="soc-kpis">
      <div className="card card-b"><div className="small muted">Formation steps</div><b className="soc-n">{s.steps_done} / {s.steps_total}</b><div className="inv-prog"><div style={{ width: `${(s.steps_done / s.steps_total) * 100}%` }} /></div></div>
      <div className="card card-b"><div className="small muted">Members with all papers</div><b className="soc-n">{s.complete} / {s.members}</b><div className="inv-prog"><div style={{ width: `${s.members ? (s.complete / s.members) * 100 : 0}%` }} /></div></div>
      <div className="card card-b"><div className="small muted">Status</div><b className="soc-n">{STATUS.find(x => x[0] === f.status)?.[1]}</b><div className="small muted">{f.reg_no ? `Reg. no. ${f.reg_no}` : 'Not registered yet'}</div></div>
    </div>

    <div className="card mb"><div className="card-h"><h3>Society details</h3></div><div className="card-b">
      <div className="form">
        <div className="fld"><label htmlFor="soc-name">Society name</label><input value={f.name} disabled={!edit} placeholder={`${d.project.name} Co-operative Housing Society Ltd.`} onChange={e => setF({ ...f, name: e.target.value })} /></div>
        <div className="fld"><label htmlFor="soc-chief_promoter">Chief promoter</label><input value={f.chief_promoter} disabled={!edit} onChange={e => setF({ ...f, chief_promoter: e.target.value })} /></div>
        <div className="fld"><label htmlFor="soc-status">Status</label><select value={f.status} disabled={!edit} onChange={e => setF({ ...f, status: e.target.value })}>{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="fld"><label htmlFor="soc-reg_no">Registration no.</label><input value={f.reg_no} disabled={!edit} onChange={e => setF({ ...f, reg_no: e.target.value })} /></div>
        <div className="fld"><label htmlFor="soc-reg_date">Registration date</label><input type="date" value={f.reg_date} disabled={!edit} onChange={e => setF({ ...f, reg_date: e.target.value })} /></div>
        <div className="fld"><label htmlFor="soc-notes">Notes</label><input value={f.notes} disabled={!edit} onChange={e => setF({ ...f, notes: e.target.value })} /></div>
      </div>
      {edit && <button className="btn primary mt" disabled={busy} onClick={() => save()}><I.Save size={15} />Save details</button>}
    </div></div>

    <div className="card mb"><div className="card-h"><h3>Formation checklist</h3><span className="small muted">Gujarat Co-operative Societies Act, 1961 · apply on ecooperative.gujarat.gov.in · confirm forms and fees with your advocate / CA</span></div>
      <ol className="soc-steps">{d.steps.map((x: any, i: number) => <li key={x.key} className={x.done ? 'done' : ''}>
        <label className="soc-check"><input type="checkbox" checked={!!x.done} disabled={!edit || busy} onChange={e => step(x.key, { done: e.target.checked, date: e.target.checked ? (x.date || new Date().toISOString().slice(0, 10)) : null, note: x.note })} />
          <span className="soc-num">{i + 1}</span><span><b>{x.label}</b><span className="small muted"> – {x.help}</span>{x.done && x.date && <span className="small soc-when"> · done {x.date}{x.by ? ` by ${x.by}` : ''}</span>}</span></label>
      </li>)}</ol></div>

    <div className="card"><div className="card-h"><h3>Members – booked / sold units ({d.members.length})</h3><span className="small muted">Tick what each owner has given. Only copies are collected – ID numbers are not typed in here.</span></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Unit</th><th>Owner</th>{COLS.map(([k, l]) => <th key={k} className="c">{l}</th>)}<th>Remark</th></tr></thead>
        <tbody>{d.members.map((m: any) => <tr key={m.unit_id}><td><b>{m.unit}</b></td><td>{m.owner ?? <span className="muted">—</span>}</td>
          {COLS.map(([k, l]) => <td key={k} className="c"><input type="checkbox" aria-label={`${l} – ${m.unit}`} checked={!!m[k]} disabled={!editMem} onChange={e => mem(m.unit_id, { [k]: e.target.checked })} /></td>)}
          <td><input className="soc-remark" defaultValue={m.remark ?? ''} disabled={!editMem} aria-label={`Remark – ${m.unit}`} onBlur={e => e.target.value !== (m.remark ?? '') && mem(m.unit_id, { remark: e.target.value })} /></td></tr>)}
          {!d.members.length && <tr><td colSpan={8} className="empty">No booked units yet – members appear here as units are booked.</td></tr>}</tbody></table></div></div>
  </div>;
}

export function SocietyPage() {
  const P = useLoad<any[]>('/crm/projects'); const [pid, setPid] = useState<number | null>(null);
  const list = (P.data ?? []).filter((p: any) => Number(p.booked) + Number(p.sold) > 0 || Number(p.total) > 0);
  useEffect(() => { try { const v = Number(localStorage.getItem('sdi.invProject')); if (v) setPid(v); } catch {} }, []);
  useEffect(() => { if (P.data && list.length && (!pid || !list.some((p: any) => p.id === pid))) setPid(list[0].id); }, [P.data]);
  return <>
    <div className="pagehead"><div><h1>Society formation</h1><p>Co-operative housing society of each project: formation steps and every member&apos;s papers.</p></div></div>
    <ErrorBox e={P.error} />
    <div className="pjv-projects mb" role="tablist" aria-label="Project">{list.map((p: any) => <button key={p.id} role="tab" aria-selected={p.id === pid} className={p.id === pid ? 'on' : ''} onClick={() => { setPid(p.id); try { localStorage.setItem('sdi.invProject', String(p.id)); } catch {} }}>{p.name}<span>{Number(p.booked) + Number(p.sold)} owners</span></button>)}</div>
    {pid ? <SocietyPanel pid={pid} /> : <div className="empty">{P.loading ? 'Loading…' : 'No project yet.'}</div>}
  </>;
}
