'use client';
import React, { useEffect, useState } from 'react';
import { Users, UserCheck, UserX, CalendarDays, Clock, ClipboardCheck, Siren, Wallet, MapPinned } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, KPI, Columns, Bars, Donut } from '@/components/ui';
import { api, can, fmtD, inr } from '@/lib/api';

export default function Dashboard() {
  const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  useEffect(() => { api('/dashboard/summary').then(setD).catch((e) => setErr(e.message)); }, []);
  return (
    <Shell title="Overview Dashboard">
      <Page title="Overview Dashboard" sub={d ? `Shree Deshik Infra · ${fmtD(d.date)} · live data` : 'Loading…'}>
        {err && <div className="alert bad">{err}</div>}
        {d && <>
          {d.emergencyPending > 0 && <a className="alert bad block" href="/leave?emergency=1"><Siren size={18} />{d.emergencyPending} emergency leave request(s) waiting for a decision</a>}
          <div className="kpis">
            <KPI icon={Users} label="Active employees" value={d.total} onClick={() => (location.href = '/employees')} />
            <KPI icon={UserCheck} label="Present today" value={d.present} tone="ok" sub={`${d.working} currently working`} onClick={() => (location.href = '/attendance')} />
            <KPI icon={UserX} label="Absent / not marked" value={d.absent} sub={d.offToday ? `${d.offToday} on weekly off / holiday` : undefined} tone="bad" onClick={() => (location.href = '/attendance')} />
            <KPI icon={CalendarDays} label="On leave" value={d.onLeave} tone="info" onClick={() => (location.href = '/leave')} />
            <KPI icon={Clock} label="Late today" value={d.late} tone="warn" />
            <KPI icon={ClipboardCheck} label="Pending leave approvals" value={d.pendingLeave} tone="warn" onClick={() => (location.href = '/leave')} />
            <KPI icon={ClipboardCheck} label="Pending attendance corrections" value={d.pendingCorrections} tone="warn" onClick={() => (location.href = '/attendance')} />
            {can('gps.view') && <KPI icon={MapPinned} label="GPS sessions on duty" value={d.gps?.sessions ?? 0} tone="info" sub={`${d.gps?.live ?? 0} sending live location`} onClick={() => (location.href = '/gps')} />}
            <KPI icon={Wallet} label={d.payroll ? `Payroll ${d.payroll.period} (${d.payroll.status})` : 'Payroll'} value={d.payroll ? inr(d.payroll.totals?.net) : '—'} onClick={() => (location.href = '/payroll')} />
          </div>
          {d.approvals && Object.values(d.approvals).some((v: any) => v > 0) && <Card title="Waiting for my decision"><div className="chips">
            {[['leave', 'Leave requests', '/leave'], ['expenses', 'Expense claims to review', '/expenses'], ['payments', 'Claims to pay', '/expenses'], ['allowances', 'Allowances / advances to approve', '/allowances'],
              ['tasks', 'Tasks submitted to me', '/tasks'], ['recoveries', 'Asset recoveries', '/assets'], ['exits', 'Resignations', '/hr']].filter(([k]) => d.approvals[k] > 0)
              .map(([k, l, href]) => <a key={k} className="chip on" href={href}><b>{d.approvals[k]}</b> {l}</a>)}</div></Card>}
          <div className="grid g3">
            <Card title="Today’s attendance">{d.total ? <Donut center={`${Math.round((d.present / d.total) * 100)}%`} sub="present" parts={[{ k: 'Present (on time)', v: d.present - d.late, c: '#16A34A' }, { k: 'Late', v: d.late, c: '#D97706' }, { k: 'On leave', v: d.onLeave, c: '#2563EB' }, { k: 'Weekly off / holiday', v: d.offToday || 0, c: '#94A3B8' }, { k: 'Absent / not marked', v: d.absent, c: '#DC2626' }]} /> : <p className="muted">No employees yet.</p>}</Card>
            <Card title="Attendance – last 7 days"><Columns data={d.week.map((w: any) => ({ k: new Date(`${w.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' }), v: w.present }))} /></Card>
            <Card title="Project-wise deployment">{d.projects.length ? <Bars data={d.projects.map((p: any) => ({ k: p.name, v: p.deployed }))} /> : <p className="muted">No projects yet.</p>}
              {d.projects.length > 0 && <p className="small muted mt">On site today: {d.projects.map((p: any) => `${p.name} ${p.present}/${p.deployed}`).join(' · ')}</p>}</Card>
          </div>
        </>}
      </Page>
    </Shell>
  );
}
