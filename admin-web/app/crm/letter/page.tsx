'use client';
// Letters on the company letterhead (Print → Save as PDF): payment receipt, allotment letter, demand letter, NOC (for bank / transfer).
import { useEffect, useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { apiBase, fmtDate, get, inr } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const words = (n: number): string => { // Indian numbering in words (rupees)
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x: number) => x < 20 ? a[x] : `${t[Math.floor(x / 10)]}${x % 10 ? ' ' + a[x % 10] : ''}`;
  const three = (x: number) => `${x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : ''}${x % 100 ? two(x % 100) : ''}`;
  n = Math.round(n); if (!n) return 'Zero'; const parts: string[] = [];
  const cr = Math.floor(n / 1e7), l = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1e3), rest = n % 1e3;
  if (cr) parts.push(`${words(cr)} Crore`); if (l) parts.push(`${two(l)} Lakh`); if (th) parts.push(`${two(th)} Thousand`); if (rest) parts.push(three(rest)); return parts.join(' ');
};
function Letter() {
  const { branding } = useApp(); const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  const q = typeof window !== 'undefined' ? new URLSearchParams(location.search) : null; const kind = q?.get('kind') ?? 'receipt'; const id = q?.get('id'); const rid = Number(q?.get('receipt'));
  useEffect(() => { if (!id) { setErr('No booking'); return; } Promise.all([get(`/crm/bookings/${id}`), get(`/crm/bookings/${id}/post-sales`).catch(() => null)]).then(([b, ps]) => setD({ b, ps })).catch(e => setErr(e.message)); }, [id]);
  if (err) return <div className="err">{err}</div>; if (!d) return <div className="empty">Loading…</div>;
  const { b, ps } = d; const co = branding?.company_name ?? 'Shree Deshik Infra'; const today = fmtDate(new Date().toISOString());
  const rc = b.receipts?.find((r: any) => r.id === rid) ?? b.receipts?.[b.receipts.length - 1];
  const due = (ps?.schedule ?? []).filter((s: any) => ['due', 'overdue', 'part'].includes(s.state)); const dueTotal = due.reduce((a: number, s: any) => a + Number(s.balance || 0), 0);
  const title = { receipt: 'PAYMENT RECEIPT', allotment: 'ALLOTMENT LETTER', demand: 'DEMAND LETTER', noc: 'NO OBJECTION CERTIFICATE' }[kind] ?? 'LETTER';
  const unit = `${b.unit}${b.config ? ` (${b.config})` : ''}${b.area_sqft ? `, ${b.area_sqft} sq ft` : ''}`;
  return <div className="cs-print" data-notr="1">
    <div className="no-print row mb" style={{ gap: 8 }}><button className="btn primary" onClick={() => window.print()}>Print / Save as PDF</button><button className="btn" onClick={() => history.back()}>Back</button></div>
    <div className="cs-sheet">
      <div className="cs-head"><img src={branding?.logo_url ? apiBase() + branding.logo_url.slice(4) : '/sdi-mark.png'} alt="" /><div><h2>{co}</h2><div className="small">{branding?.tagline ?? ''}</div></div></div>
      <h3 style={{ textAlign: 'center', letterSpacing: '.08em', margin: '10px 0 14px' }}>{title}</h3>
      <div className="row between small mb"><span>Ref: SDI/{b.project?.split(' ').map((w: string) => w[0]).join('')}/{b.id}{kind === 'receipt' && rc ? `/${rc.receipt_no ?? rc.id}` : ''}</span><span>Date: {kind === 'receipt' && rc ? fmtDate(rc.paid_on) : today}</span></div>
      {kind === 'receipt' && (rc ? <>
        <p>Received with thanks from <b>{b.buyer_name}</b> (mobile {b.phone}) a sum of <b>{inr(rc.amount)}</b> (Rupees {words(Number(rc.amount))} only) by <b>{rc.mode}</b>{rc.reference ? <> (ref. {rc.reference})</> : null} on {fmtDate(rc.paid_on)} towards unit <b>{unit}</b> in our project <b>{b.project}</b>.</p>
        <table className="cs-tbl"><tbody><tr><td>Agreement value</td><td style={{ textAlign: 'right' }}>{inr(b.net)}</td></tr><tr><td>Received till date (incl. this)</td><td style={{ textAlign: 'right' }}>{inr(b.received)}</td></tr><tr className="cs-total"><td>Balance</td><td style={{ textAlign: 'right' }}>{inr(b.net - b.received)}</td></tr></tbody></table>
        <p className="small">This receipt is valid subject to realisation of the cheque / transfer.</p></> : <p>No payment recorded yet.</p>)}
      {kind === 'allotment' && <>
        <p>To,<br /><b>{b.buyer_name}</b><br />Mobile: {b.phone}</p>
        <p>Dear Sir / Madam,</p>
        <p>We are pleased to allot you unit <b>{unit}</b> in our project <b>{b.project}</b> booked on {fmtDate(b.booked_on)}, for a total agreement value of <b>{inr(b.net)}</b> (Rupees {words(b.net)} only), under the <b>{b.plan}</b> payment plan.</p>
        <p>You have paid <b>{inr(b.received)}</b> till date. The balance is payable as per the payment schedule shared with you. Government charges (stamp duty, registration, GST as applicable) are payable separately as per the cost sheet.</p>
        <p>This allotment is subject to timely payment of the instalments and the terms of the agreement for sale. We thank you for choosing {co}.</p></>}
      {kind === 'demand' && <>
        <p>To,<br /><b>{b.buyer_name}</b><br />Unit {unit}, {b.project}</p>
        <p>Dear Sir / Madam,</p>
        <p>As per the payment schedule of your unit, the following amount{due.length > 1 ? 's are' : ' is'} now due. Kindly pay <b>{inr(dueTotal)}</b> (Rupees {words(dueTotal)} only) at the earliest.</p>
        <table className="cs-tbl"><thead><tr><th>Stage</th><th>Due date</th><th style={{ textAlign: 'right' }}>Amount</th><th style={{ textAlign: 'right' }}>Balance</th></tr></thead><tbody>{due.map((s: any, i: number) => <tr key={i}><td>{s.stage}</td><td>{fmtDate(s.due_date)}</td><td style={{ textAlign: 'right' }}>{inr(s.amount)}</td><td style={{ textAlign: 'right' }}><b>{inr(s.balance)}</b></td></tr>)}
          <tr className="cs-total"><td colSpan={3}>TOTAL DUE</td><td style={{ textAlign: 'right' }}>{inr(dueTotal)}</td></tr></tbody></table>
        {!due.length && <p><b>Nothing is due right now.</b></p>}
        <p className="small">Please ignore this letter if the payment has already been made. Delay may attract interest as per the agreement.</p></>}
      {kind === 'noc' && <>
        <p>To whomsoever it may concern,</p>
        <p>This is to certify that unit <b>{unit}</b> in our project <b>{b.project}</b> has been allotted to <b>{b.buyer_name}</b> for an agreement value of <b>{inr(b.net)}</b>, of which <b>{inr(b.received)}</b> has been received till date.</p>
        <p>We have <b>no objection</b> to the allottee availing a home loan{b.loan_bank ? <> from <b>{b.loan_bank}</b></> : null} against the said unit, and the bank's charge on the unit will be noted in our records. Disbursements may be made directly to our project account.</p>
        <p>This certificate is issued on the request of the allottee.</p></>}
      <div className="cs-sign"><div>{kind === 'noc' || kind === 'demand' || kind === 'allotment' ? '' : 'Customer signature'}</div><div>For {co}<br /><br />Authorised signatory</div></div>
    </div></div>;
}
export default function Page() { return <AdminPage><Letter /></AdminPage>; }
