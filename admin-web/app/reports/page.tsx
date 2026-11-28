'use client';
import React, { useState } from 'react';
import { FileDown, FileSpreadsheet, FileText, Play } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, toast } from '@/components/ui';
import { api, download, fmtDT, inr, prevMonth, thisMonth, todayIST } from '@/lib/api';
import { useLoad } from '@/lib/hooks';

export default function Reports() {
  const [cat] = useLoad<any[]>('/reports');
  const [deps] = useLoad<any[]>('/departments'); const [projects] = useLoad<any[]>('/projects');
  const [sel, setSel] = useState<any>(null);
  const [q, setQ] = useState<any>({ month: prevMonth(), from: `${thisMonth()}-01`, to: todayIST(), date: todayIST(), departmentId: '', projectId: '' });
  const [res, setRes] = useState<any>(null); const [busy, setBusy] = useState(false);
  const qs = () => { if (!sel) return ''; const p = new URLSearchParams(); if (sel.params.includes('month')) p.set('month', q.month); if (sel.params.includes('range')) { p.set('from', q.from); p.set('to', q.to); } if (sel.params.includes('date')) p.set('date', q.date);
    if (q.departmentId) p.set('departmentId', q.departmentId); if (q.projectId) p.set('projectId', q.projectId); return p.toString(); };
  const run = async () => { setBusy(true); try { setRes(await api(`/reports/${sel.key}?${qs()}`)); } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); } };
  const exp = (f: string) => download(`/reports/${sel.key}?${qs()}&format=${f}`, `${sel.key}.${f}`).then(() => toast('Downloaded – the export is recorded in the audit log')).catch((e) => toast(e.message, 'bad'));
  const groups = [...new Set((cat || []).map((r: any) => r.group))];
  const cell = (c: any, v: any) => (v == null ? '—' : c.type === 'money' ? inr(v) : c.type === 'datetime' ? fmtDT(v) : c.type === 'date' ? String(v).slice(0, 10) : String(v));
  return (
    <Shell title="Reports & Exports">
      <Page title="Reports & Exports" sub="Module 24 · you only see reports and people you are allowed to see · Excel, PDF and CSV">
        <div className="grid g2" style={{ gridTemplateColumns: 'minmax(220px,280px) minmax(0,1fr)' }}>
          <Card title="Reports">{groups.map((g) => <div key={g as string} className="mb"><div className="small muted" style={{ textTransform: 'uppercase', letterSpacing: '.06em', margin: '8px 0 4px' }}>{g as string}</div>
            {(cat || []).filter((r: any) => r.group === g).map((r: any) => <button key={r.key} className={`rlink ${sel?.key === r.key ? 'on' : ''}`} onClick={() => { setSel(r); setRes(null); }}>{r.title}</button>)}</div>)}</Card>
          <div>{!sel ? <Card><div className="empty">Choose a report on the left.</div></Card> : <>
            <Card title={sel.title} right={<div className="row"><button className="btn" onClick={() => exp('xlsx')}><FileSpreadsheet size={16} />Excel</button><button className="btn" onClick={() => exp('pdf')}><FileText size={16} />PDF</button><button className="btn" onClick={() => exp('csv')}><FileDown size={16} />CSV</button></div>}>
              <div className="row wrap">
                {sel.params.includes('month') && <label className="small">Month <input className="inp sm" type="month" value={q.month} onChange={(e) => setQ({ ...q, month: e.target.value })} /></label>}
                {sel.params.includes('range') && <><label className="small">From <input className="inp sm" type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} /></label><label className="small">To <input className="inp sm" type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} /></label></>}
                {sel.params.includes('date') && <label className="small">Date <input className="inp sm" type="date" value={q.date} onChange={(e) => setQ({ ...q, date: e.target.value })} /></label>}
                {!['asset_register', 'headcount', 'allowance_register', 'audit_trail'].includes(sel.key) && <><select className="inp sm" value={q.departmentId} onChange={(e) => setQ({ ...q, departmentId: e.target.value })} aria-label="Department"><option value="">All departments</option>{(deps || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
                  <select className="inp sm" value={q.projectId} onChange={(e) => setQ({ ...q, projectId: e.target.value })} aria-label="Project"><option value="">All projects</option>{(projects || []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></>}
                <button className="btn primary" disabled={busy} onClick={run}><Play size={16} />{busy ? 'Running…' : 'Show'}</button></div></Card>
            {res && <Card title={`${res.total} row(s)${res.total > res.rows.length ? ` – first ${res.rows.length} shown, export for all` : ''}`}><Table pageSize={25} rows={res.rows.map((r: any, i: number) => ({ ...r, id: i }))} cols={res.columns.map((c: any) => ({ h: c.label, right: ['number', 'money'].includes(c.type), text: (r: any) => cell(c, r[c.key]), sort: (r: any) => (['number', 'money'].includes(c.type) ? Number(r[c.key]) : String(r[c.key] ?? '')) }))} /></Card>}
          </>}</div></div>
      </Page>
    </Shell>
  );
}
