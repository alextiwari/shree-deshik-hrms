'use client';
// Printable cost sheet (Print → Save as PDF): agreement value + project charges = total cost to the buyer.
import { useEffect, useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { apiBase, fmtDate, get, inr } from '@/lib/api';
import { useApp } from '@/lib/ctx';

function CostSheetPrint() {
  const { branding } = useApp(); const [b, setB] = useState<any>(null); const [err, setErr] = useState('');
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('id'); if (!id) { setErr('No booking'); return; } get(`/crm/bookings/${id}`).then(setB).catch(e => setErr(e.message)); }, []);
  if (err) return <div className="err">{err}</div>; if (!b) return <div className="empty">Loading…</div>;
  const cs = b.cost_sheet; const calc = (x: any) => x.explain ? x.explain : x.calc === 'pct' ? `${x.value}% of agreement value` : x.calc === 'per_sqft' ? `₹${x.value} × ${b.area_sqft ?? '—'} sq ft` : 'Fixed';
  const PT: Record<string, string> = { builder: 'Builder', government: 'Government', other: 'Other' };
  return <div className="cs-print" data-notr="1">
    <div className="no-print row mb" style={{ gap: 8 }}><button className="btn primary" onClick={() => window.print()}>Print / Save as PDF</button><button className="btn" onClick={() => history.back()}>Back</button></div>
    <div className="cs-sheet">
      <div className="cs-head"><img src={branding?.logo_url ? apiBase() + branding.logo_url.slice(4) : '/sdi-mark.png'} alt="" /><div><h2>{branding?.company_name ?? 'Shree Deshik Infra'}</h2><div className="small">Cost sheet · {fmtDate(new Date().toISOString())}</div></div></div>
      <table className="cs-info"><tbody><tr><td>Customer</td><td><b>{b.buyer_name}</b> · {b.phone}</td><td>Booking no.</td><td>#{b.id} · {fmtDate(b.booked_on)}</td></tr>
        <tr><td>Project</td><td><b>{b.project}</b></td><td>Unit</td><td><b>{b.unit}</b> {b.config ?? ''} {b.area_sqft ? `· ${b.area_sqft} sq ft` : ''}</td></tr></tbody></table>
      <table className="cs-tbl"><thead><tr><th>#</th><th>Particulars</th><th>Basis</th><th>Paid to</th><th style={{ textAlign: 'right' }}>Amount (₹)</th></tr></thead><tbody>
        <tr><td>1</td><td><b>Agreement value</b>{b.discount > 0 && <div className="small">Price {inr(b.price)} − discount {inr(b.discount)}</div>}</td><td>—</td><td>Builder</td><td style={{ textAlign: 'right' }}><b>{inr(cs?.agreement_value ?? b.net)}</b></td></tr>
        {(cs?.charges ?? []).map((x: any, i: number) => <tr key={i}><td>{i + 2}</td><td>{x.name}</td><td className="small">{calc(x)}</td><td>{PT[x.paid_to] ?? x.paid_to}</td><td style={{ textAlign: 'right' }}>{inr(x.amount)}</td></tr>)}
        <tr className="cs-total"><td colSpan={4}>TOTAL COST TO BUYER</td><td style={{ textAlign: 'right' }}>{inr(cs?.total ?? b.net)}</td></tr></tbody></table>
      {cs && <div className="small mt">Payable to builder: <b>{inr(cs.agreement_value + cs.builder_charges)}</b> · to government (stamp duty, registration, GST as applicable): <b>{inr(cs.government_charges)}</b>{cs.other_charges ? <> · other: <b>{inr(cs.other_charges)}</b></> : null}</div>}
      <div className="small mt">Received till date: {inr(b.received)} · Balance of agreement value: <b>{inr(b.net - b.received)}</b></div>
      <ol className="small cs-notes"><li>Government charges (GST, stamp duty, registration) are as per the rates in force on the date of payment / registration; any change is payable by the buyer.</li><li>Utility, local-body and society charges are estimates and will be charged at actuals where stated.</li><li>This cost sheet is for information and is not an agreement.</li></ol>
      <div className="cs-sign"><div>Customer signature</div><div>For {branding?.company_name ?? 'Shree Deshik Infra'}</div></div>
    </div></div>;
}
export default function Page() { return <AdminPage><CostSheetPrint /></AdminPage>; }
