'use client';
// JV report on the company letterhead – Print → Save as PDF.
import { useEffect, useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { apiBase, fmtDT, get, inr } from '@/lib/api';
import { useApp } from '@/lib/ctx';

function Report() {
  const { branding } = useApp(); const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  useEffect(() => { const id = new URLSearchParams(location.search).get('id'); if (!id) { setErr('No project'); return; } get(`/projects-hub/${id}/jv-report`).then(setD).catch(e => setErr(e.message)); }, []);
  if (err) return <div className="err">{err}</div>; if (!d) return <div className="empty">Loading…</div>;
  const co = branding?.company_name ?? 'Shree Deshik Infra'; const T = (k: string) => d.holders.reduce((a: number, g: any) => a + (g[k] ?? 0), 0);
  return <div className="cs-print" data-notr="1">
    <div className="no-print row mb" style={{ gap: 8 }}><button className="btn primary" onClick={() => window.print()}>Print / Save as PDF</button><button className="btn" onClick={() => history.back()}>Back</button></div>
    <div className="cs-sheet">
      <div className="cs-head"><img src={branding?.logo_url ? apiBase() + branding.logo_url.slice(4) : '/sdi-mark.png'} alt="" /><div><h2>{co}</h2><div className="small">{branding?.tagline ?? ''}</div></div></div>
      <h3 style={{ textAlign: 'center', letterSpacing: '.08em', margin: '10px 0 4px' }}>JV ALLOCATION REPORT</h3>
      <div style={{ textAlign: 'center' }} className="small mb">{d.project.name} · {d.project.code}{d.project.rera_no ? ` · RERA ${d.project.rera_no}` : ''} · {fmtDT(d.generated_at)}</div>
      <h4>Who holds the inventory</h4>
      <table className="cs-tbl"><thead><tr><th>Holder</th><th>Units</th><th>Free</th><th>Booked</th><th>Sold</th><th style={{ textAlign: 'right' }}>Area</th><th style={{ textAlign: 'right' }}>Agreement value</th><th style={{ textAlign: 'right' }}>Booked value</th><th style={{ textAlign: 'right' }}>Collected</th></tr></thead><tbody>
        {d.holders.map((g: any) => <tr key={g.holder}><td><b>{g.holder}</b></td><td>{g.units}</td><td>{g.available}</td><td>{g.booked}</td><td>{g.sold}</td><td style={{ textAlign: 'right' }}>{Math.round(g.area).toLocaleString('en-IN')}</td><td style={{ textAlign: 'right' }}>{inr(g.agreement_value)}</td><td style={{ textAlign: 'right' }}>{inr(g.booking_value)}</td><td style={{ textAlign: 'right' }}>{inr(g.received)}</td></tr>)}
        <tr className="cs-total"><td>Total</td><td>{T('units')}</td><td>{T('available')}</td><td>{T('booked')}</td><td>{T('sold')}</td><td style={{ textAlign: 'right' }}>{Math.round(T('area')).toLocaleString('en-IN')}</td><td style={{ textAlign: 'right' }}>{inr(T('agreement_value'))}</td><td style={{ textAlign: 'right' }}>{inr(T('booking_value'))}</td><td style={{ textAlign: 'right' }}>{inr(T('received'))}</td></tr></tbody></table>
      {d.deals.map((dl: any) => <div key={dl.id}><h4>Deal: {dl.name} <span className="small">({dl.status}, basis {dl.basis}{dl.ref_no ? `, ref ${dl.ref_no}` : ''})</span></h4>
        <table className="cs-tbl"><thead><tr><th>Partner</th><th style={{ textAlign: 'right' }}>As per agreement</th><th style={{ textAlign: 'right' }}>Allocated</th><th style={{ textAlign: 'right' }}>Difference</th></tr></thead><tbody>
          {dl.shares.map((x: any) => <tr key={x.partner_id}><td>{x.partner}</td><td style={{ textAlign: 'right' }}>{x.contract_pct}%</td><td style={{ textAlign: 'right' }}>{x.actual_pct}%</td><td style={{ textAlign: 'right' }}><b>{x.variance > 0 ? '+' : ''}{x.variance}%</b></td></tr>)}</tbody></table>
        {dl.terms && <p className="small">{dl.terms}</p>}</div>)}
      <h4>Unit-wise ownership</h4>
      <table className="cs-tbl small"><thead><tr><th>Unit</th><th>Type</th><th>Owner</th><th>Status</th><th style={{ textAlign: 'right' }}>Area</th><th style={{ textAlign: 'right' }}>Agreement value</th><th>Buyer</th></tr></thead><tbody>
        {d.units.map((x: any) => <tr key={x.id}><td>{x.label}</td><td>{x.config ?? x.category ?? ''}</td><td>{x.holder}</td><td>{x.status}</td><td style={{ textAlign: 'right' }}>{x.area ?? ''}</td><td style={{ textAlign: 'right' }}>{x.agreement_value ? inr(x.agreement_value) : ''}</td><td>{x.buyer_name ?? ''}</td></tr>)}</tbody></table>
      <div className="cs-sign"><div>Land owner / partner</div><div>For {co}<br /><br />Authorised signatory</div></div>
    </div></div>;
}
export default function Page() { return <AdminPage><Report /></AdminPage>; }
