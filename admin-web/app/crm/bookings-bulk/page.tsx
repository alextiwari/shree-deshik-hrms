'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { BulkDeals } from '@/components/BulkTools';
import { PageHead, useLoad } from '@/components/ui';

/** Bookings & payments of one project in one Excel: download, change any cell (payment date, amount, mode, agreement value …), upload – preview first. */
function BookingsBulk() {
  const P = useLoad<any[]>('/crm/all-projects'); const [pid, setPid] = useState(''); const [open, setOpen] = useState(false); const [done, setDone] = useState(0);
  return <>
    <PageHead title="Booking bulk update (Excel)" sub="Choose a project, download every booking and every payment in one Excel, change what you need and upload it back. You see each change before it is saved; every change keeps a history line." />
    <div className="card"><div className="card-b">
      <div className="form"><div className="fld"><label>Project</label><select value={pid} onChange={e => setPid(e.target.value)}><option value="">All projects</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div></div>
      <div className="pe-steps mt">
        <div><b>1</b><span>Download – sheet “Bookings” (customer + deal: agreement value, discount, dates, loan, CP) and sheet “Payments” (every receipt: date, amount, mode, UTR, bank).</span></div>
        <div><b>2</b><span>Change cells in Excel. New payment = new row in “Payments” with the Booking ID. Wrong date / amount / mode = just correct the cell.</span></div>
        <div><b>3</b><span>Upload – the preview shows every change and every problem. Press Save only when it looks right.</span></div></div>
      <button className="btn primary mt" onClick={() => setOpen(true)}><I.FileSpreadsheet size={15} />Open bulk update{pid ? ` – ${(P.data ?? []).find((p: any) => String(p.id) === pid)?.name ?? ''}` : ''}</button>
      {done > 0 && <div className="note mt">Saved. You can download the file again to check.</div>}
      <div className="small muted mt">One booking at a time: Sales → Bookings → open the booking → Edit (details, payment plan, payments – date, amount, mode, add or remove a receipt with a reason).</div>
    </div></div>
    {open && <BulkDeals projectId={pid} selected={[]} onClose={() => setOpen(false)} onDone={() => setDone(d => d + 1)} />}
  </>;
}
export default function Page() { return <AdminPage><BookingsBulk /></AdminPage>; }
