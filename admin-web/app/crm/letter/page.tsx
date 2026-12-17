'use client';
// Letters on the company letterhead (Print → Save as PDF): receipt, allotment, demand, NOC, possession, welcome, cancellation, custom.
// The text comes from Sales → Letter formats (project's own format first, then the company format, else the built-in text).
import { useEffect, useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { apiBase, get } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { LetterBody, letterValues } from '@/components/LetterRender';
import QRCode from 'qrcode';

function Letter() {
  const { branding, can } = useApp(); const [d, setD] = useState<any>(null); const [err, setErr] = useState(''); const [pd, setPd] = useState('');
  const q = typeof window !== 'undefined' ? new URLSearchParams(location.search) : null; const kind = q?.get('kind') ?? 'receipt'; const id = q?.get('id'); const rid = Number(q?.get('receipt')); const tid = q?.get('template');
  useEffect(() => { if (!id) { setErr('No booking'); return; }
    (async () => { const [b, ps] = await Promise.all([get(`/crm/bookings/${id}`), get(`/crm/bookings/${id}/post-sales`).catch(() => null)]);
      const t = await get(`/letter-templates/for?kind=${kind}&project_id=${b.project_id ?? ''}${tid ? `&id=${tid}` : ''}`);
      let qr: string | null = null, upi: any = null; if (kind === 'demand') { try { upi = await get(`/crm/bookings/${id}/upi`); if (upi.upi_url && upi.amount > 0) qr = await QRCode.toDataURL(upi.upi_url, { margin: 1, width: 220 }); } catch {} }
      setD({ b, ps, t, qr, upi }); })().catch(e => setErr(e.message)); }, [id, kind, tid]);
  if (err) return <div className="err">{err}</div>; if (!d) return <div className="empty">Loading…</div>;
  const { b, ps, t } = d; const co = branding?.company_name ?? 'Shree Deshik Infra';
  const rc = b.receipts?.find((r: any) => r.id === rid) ?? b.receipts?.[b.receipts.length - 1];
  const { v, due } = letterValues(b, ps, rc, co, pd ? { possession_date: new Date(pd).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) } : {});
  if (kind === 'receipt' && !rc) return <div className="empty">No payment recorded yet.</div>;
  return <div className="cs-print" data-notr="1">
    <div className="no-print row mb" style={{ gap: 8, flexWrap: 'wrap' }}><button className="btn primary" onClick={() => window.print()}>Print / Save as PDF</button><button className="btn" onClick={() => history.back()}>Back</button>
      {kind === 'possession' && <label className="row small" style={{ gap: 6 }}>Possession date <input type="date" value={pd} onChange={e => setPd(e.target.value)} style={{ width: 'auto' }} /></label>}
      {can('settings.manage', 'crm.inventory.manage') && <a className="btn" href={`/crm/letter-formats/?kind=${kind}`}>Edit format</a>}
      <span className="small muted">{t.builtin ? 'Standard format' : t.project_id ? 'This project’s format' : 'Company format'}</span></div>
    <div className="cs-sheet">
      <div className="cs-head"><img src={branding?.logo_url ? apiBase() + branding.logo_url.slice(4) : '/sdi-mark.png'} alt="" /><div><h2>{co}</h2><div className="small">{branding?.tagline ?? ''}</div></div></div>
      <h3 style={{ textAlign: 'center', letterSpacing: '.08em', margin: '10px 0 14px' }}>{t.title}</h3>
      <div className="row between small mb"><span>Ref: {v.ref_no}</span><span>Date: {kind === 'receipt' && rc ? v.receipt_date : v.today}</span></div>
      <LetterBody body={t.body} v={v} due={due} />
      {d.qr && <div className="row mt" style={{ gap: 14, alignItems: 'center' }}><img src={d.qr} alt="UPI QR" width={110} height={110} /><div className="small"><b>Scan to pay by UPI</b><br />UPI ID: {d.upi.upi_id}<br />Amount: ₹{Number(d.upi.amount).toLocaleString('en-IN')}<br />Please share the UTR after paying.</div></div>}
      <div className="cs-sign"><div>{t.footer ? <>{t.footer}<br /><br />{['receipt', 'possession'].includes(kind) ? `${b.buyer_name}` : ''}</> : ''}</div><div>For {co}<br /><br />Authorised signatory</div></div>
    </div></div>;
}
export default function Page() { return <AdminPage><Letter /></AdminPage>; }
