'use client';
import * as I from 'lucide-react';
import { Modal, useLoad } from './ui';
import { download, inr } from '@/lib/api';

export function Breakdown({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: it } = useLoad<any>(`/payroll/items/${id}`);
  if (!it) return <Modal title="Salary calculation" onClose={onClose}><div className="empty">Loading…</div></Modal>;
  const b = it.breakdown; const d = b.days;
  return <Modal size="lg" title={`${it.name} · ${it.period}`} onClose={onClose} footer={<button className="btn primary" onClick={() => download(`/payslips/${id}.pdf`)}><I.Download size={15} />Payslip PDF{it.run_status !== 'locked' && ' (draft)'}</button>}>
    <div className="grid g4 mb">{[['Payable days', d.payable], ['Present', d.present + d.short_hours], ['Absent / LOP', d.absent + d.unpaid_leave + d.missed_punch], ['Paid leave', d.paid_leave], ['Half days', d.half_day], ['Late (counted)', d.late_count], ['Overtime', `${Math.round(d.overtime_minutes / 6) / 10} h`], ['Day rate', inr(b.rates.day_rate)]].map(([l, v]) => <div key={l as string} className="card" style={{ padding: 12 }}><div className="small muted">{l}</div><b style={{ fontSize: 17 }}>{v}</b></div>)}</div>
    {b.warnings?.length > 0 && <div className="warn mb">{b.warnings.map((w: string) => <div key={w}>⚠ {w}</div>)}</div>}
    <div className="grid g2"><div className="card"><div className="card-h"><h3>Earnings</h3><b className="right">{inr(it.gross)}</b></div><div className="card-b">{b.earnings.map((l: any) => <div key={l.code} className="kv"><span>{l.label}<div className="small muted">{l.reason}</div></span><b>{inr(l.amount)}</b></div>)}</div></div>
      <div className="card"><div className="card-h"><h3>Deductions</h3><b className="right" style={{ color: 'var(--c-danger)' }}>{inr(it.total_deductions)}</b></div><div className="card-b">{b.deductions.length ? b.deductions.map((l: any) => <div key={l.code} className="kv"><span>{l.label}<div className="small muted">{l.reason}</div></span><b>{inr(l.amount)}</b></div>) : <div className="muted">None</div>}</div></div></div>
    <div className="card mt" style={{ background: 'var(--c-secondary)', color: '#fff', padding: 16 }}><div className="row"><b style={{ fontSize: 16 }}>Net pay</b><b className="right" style={{ fontSize: 22 }}>{inr(it.net)}</b></div><div className="small" style={{ opacity: .7 }}>Policies: {b.policies?.salary?.name} v{b.policies?.salary?.version} · {b.policies?.attendance?.name} v{b.policies?.attendance?.version} · divisor {b.rates.divisor}</div></div>
  </Modal>;
}

