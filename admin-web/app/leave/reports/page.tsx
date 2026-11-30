'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { ErrorBox, PageHead, useLoad } from '@/components/ui';
import { CATEGORY } from '@/components/Leave';
import { download, get, today } from '@/lib/api';

const NEEDS: Record<string, string[]> = { daily: ['date'], monthly: ['period'], lwp: ['period'], ledger: ['employee', 'year'], annual: ['year'], el_carry_forward: ['year'], department: ['from', 'to'], site: ['from', 'to'], unauthorized: ['from', 'to'], comp_off: ['from', 'to'], wfh: ['from', 'to'], pending: [] };

/** Leave reports (policy §17): view on screen, download Excel or PDF. Managers see their own team only. */
function Reports() {
  const list = useLoad<any[]>('/leave/reports'); const emps = useLoad<any[]>('/employees'); const depts = useLoad<any[]>('/m/departments'); const sites = useLoad<any[]>('/m/sites');
  const [key, setKey] = useState('daily');
  const [f, setF] = useState<any>({ date: today(), period: today().slice(0, 7), year: today().slice(0, 4), from: `${today().slice(0, 4)}-01-01`, to: today() });
  const [data, setData] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const need = NEEDS[key] ?? [];
  const qs = () => { const p = new URLSearchParams(); for (const n of need) { if (n === 'employee') { if (f.employee_id) p.set('employee_id', f.employee_id); } else p.set(n, f[n]); }
    for (const k of ['department_id', 'site_id', 'staff_category']) if (f[k]) p.set(k, f[k]); return p.toString(); };
  const run = async () => { setBusy(true); setErr(null); try { setData(await get(`/leave/reports/${key}?${qs()}`)); } catch (e) { setErr(e); setData(null); } setBusy(false); };
  const file = (fmt: string) => download(`/leave/reports/${key}?${qs()}&format=${fmt}`, `${key}-${f.period ?? f.year}.${fmt}`);
  return <>
    <PageHead title="Leave Reports" sub="Daily, monthly, ledger, department, site, annual, LWP & salary deduction, pending approvals, EL carry forward, unauthorized absence, comp-off, WFH" />
    <div className="grid" style={{ gridTemplateColumns: '300px 1fr' }}>
      <div className="card card-b">{(list.data ?? []).map(r => <button key={r.key} className={`btn ${key === r.key ? 'primary' : ''}`} style={{ width: '100%', justifyContent: 'flex-start', marginBottom: 6, textAlign: 'left' }} onClick={() => { setKey(r.key); setData(null); }}><I.FileText size={14} style={{ flexShrink: 0 }} />{r.title}</button>)}</div>
      <div>
        <div className="card card-b"><div className="row wrap">
          {need.includes('date') && <div className="fld"><label>Date</label><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></div>}
          {need.includes('period') && <div className="fld"><label>Month</label><input type="month" value={f.period} onChange={e => setF({ ...f, period: e.target.value })} /></div>}
          {need.includes('year') && <div className="fld"><label>Year</label><input type="number" value={f.year} onChange={e => setF({ ...f, year: e.target.value })} style={{ width: 100 }} /></div>}
          {need.includes('from') && <><div className="fld"><label>From</label><input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></div><div className="fld"><label>To</label><input type="date" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} /></div></>}
          {need.includes('employee') && <div className="fld"><label>Employee</label><select value={f.employee_id ?? ''} onChange={e => setF({ ...f, employee_id: e.target.value })}><option value="">Select…</option>{(emps.data ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}</select></div>}
          {!need.includes('employee') && <><div className="fld"><label>Department</label><select value={f.department_id ?? ''} onChange={e => setF({ ...f, department_id: e.target.value })}><option value="">All</option>{(depts.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
            <div className="fld"><label>Site</label><select value={f.site_id ?? ''} onChange={e => setF({ ...f, site_id: e.target.value })}><option value="">All</option>{(sites.data ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
            <div className="fld"><label>Staff</label><select value={f.staff_category ?? ''} onChange={e => setF({ ...f, staff_category: e.target.value })}><option value="">All</option>{CATEGORY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></>}
          <div className="row right" style={{ alignSelf: 'flex-end' }}><button className="btn primary" disabled={busy || (need.includes('employee') && !f.employee_id)} onClick={run}><I.Eye size={14} />Show</button>
            <button className="btn" disabled={need.includes('employee') && !f.employee_id} onClick={() => file('xlsx')}><I.FileSpreadsheet size={14} />Excel</button>
            <button className="btn" disabled={need.includes('employee') && !f.employee_id} onClick={() => file('pdf')}><I.FileDown size={14} />PDF</button></div>
        </div><ErrorBox e={err} /></div>
        {data && <div className="card mt"><div className="card-h"><h3>{data.title}</h3><span className="small muted right">{data.subtitle}</span></div>
          <DataTable rows={data.totals ? [...data.rows, { ...data.totals, [data.cols[0].key]: 'TOTAL', _total: true }] : data.rows} pageSize={50} cols={data.cols.map((c: any) => ({ key: c.key, label: c.label, num: c.num, render: c.num ? (r: any) => r[c.key] == null ? '' : <span style={{ fontWeight: r._total ? 700 : undefined }}>{Number(r[c.key]).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span> : undefined }))} /></div>}
      </div>
    </div>
  </>;
}
export default function Page() { return <AdminPage><Reports /></AdminPage>; }
