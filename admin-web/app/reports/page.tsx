'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { PageHead, useToast } from '@/components/ui';
import { download, thisPeriod, today } from '@/lib/api';
const R = [
  { k: 'attendance-monthly', t: 'Monthly attendance summary', d: 'Present, half-day, absent, leave, late, OT and worked hours per employee', icon: I.CalendarCheck, needs: 'period' },
  { k: 'payroll-register', t: 'Payroll register', d: 'Gross, deductions and net for a payroll period', icon: I.Calculator, needs: 'period' },
  { k: 'leave', t: 'Leave & permission register', d: 'All leave, hourly permission, late/early requests with paid/unpaid status', icon: I.Plane },
  { k: 'expenses', t: 'Expense & reimbursement report', d: 'Submitted, approved and paid amounts by employee, category and project', icon: I.Receipt },
  { k: 'assets', t: 'Asset register', d: 'Inventory with custodian, condition, warranty and value', icon: I.Laptop },
  { k: 'gps-daily', t: 'GPS daily tracking report', d: 'Work sessions, distance and points per employee for a date', icon: I.Navigation, needs: 'date' },
];
function Reports() {
  const toast = useToast(); const [period, setPeriod] = useState(thisPeriod()); const [date, setDate] = useState(today());
  const go = (k: string, f: string, needs?: string) => download(`/reports/${k}?format=${f}${needs === 'period' ? `&period=${period}` : needs === 'date' ? `&date=${date}` : ''}`).catch(e => toast(e.message, true));
  return <>
    <PageHead title="Reports & Analytics" sub="Every report is generated live from the single HRMS database. Export to Excel or CSV."><input type="month" className="btn" value={period} onChange={e => setPeriod(e.target.value)} /><input type="date" className="btn" value={date} onChange={e => setDate(e.target.value)} /></PageHead>
    <div className="grid g3">{R.map(r => { const Ico = r.icon; return <div key={r.k} className="card card-b"><div className="row"><div className="stat" style={{ padding: 0 }}><div className="ic" style={{ background: 'var(--tint)', color: 'var(--c-primary)' }}><Ico size={19} /></div></div><div><b>{r.t}</b><div className="small muted">{r.d}</div></div></div>
      <div className="row mt"><button className="btn sm" onClick={() => go(r.k, 'xlsx', r.needs)}><I.FileSpreadsheet size={13} />Excel</button><button className="btn sm" onClick={() => go(r.k, 'csv', r.needs)}><I.FileText size={13} />CSV</button>{r.needs && <span className="small muted right">{r.needs === 'period' ? period : date}</span>}</div></div>; })}</div>
    <div className="note mt">Salary slips are PDF (Salary Slips page). Employee master export/import is on the Employees page. Each table in the dashboard also has its own CSV export.</div>
  </>;
}
export default function Page() { return <AdminPage><Reports /></AdminPage>; }
