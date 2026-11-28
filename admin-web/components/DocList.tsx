'use client';
import React, { useState } from 'react';
import { FileDown, Upload, CheckCircle2 } from 'lucide-react';
import { Table, Modal, Form, Badge, toast } from './ui';
import { api, download, fmtD } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const DOCS = [['id_proof', 'ID proof'], ['address_proof', 'Address proof'], ['pan_card', 'PAN card'], ['photo', 'Photo'], ['offer_letter', 'Offer letter'], ['appointment_letter', 'Appointment letter'], ['education', 'Education'], ['experience', 'Experience'], ['bank_proof', 'Bank proof'], ['contract', 'Contract'], ['relieving_letter', 'Relieving letter'], ['other', 'Other']];

export function DocList({ emp, self }: { emp: any; self?: boolean }) {
  const [docs, reload] = useLoad<any[]>(`/employees/${emp.id}/documents`, [emp.id]); const [up, setUp] = useState<any>(null);
  return (<>
    <Table search={false} rows={docs || []} empty="No documents" cols={[{ h: 'Document', render: (d: any) => <span className={d.removed_at ? 'muted' : ''}>{d.title}{d.removed_at && ' (removed)'}</span> }, { h: 'Type', text: (d: any) => d.doc_type.replace(/_/g, ' ') },
      { h: 'Expires', text: (d: any) => fmtD(d.expires_on) }, { h: 'Verified', render: (d: any) => (d.verified_at ? <span className="ok-t"><CheckCircle2 size={14} /> {d.verified_by_login}</span> : <Badge tone="warn">not verified</Badge>) },
      { h: '', nosort: true, render: (d: any) => <div className="row nowrap"><button className="btn sm" onClick={() => download(`/documents/${d.id}/file`, d.original_name).catch((e) => toast(e.message, 'bad'))}><FileDown size={14} /></button>
        {!self && !d.verified_at && !d.removed_at && <button className="btn sm" onClick={() => act(() => api(`/documents/${d.id}/verify`, { body: {} }), 'Verified', toast, reload)}>Verify</button>}
        {!self && !d.removed_at && <button className="btn sm" onClick={() => act(() => api(`/documents/${d.id}`, { method: 'DELETE' }), 'Removed (kept in history)', toast, reload)}>Remove</button>}</div> }]} />
    <button className="btn sm mt" onClick={() => setUp({ docType: 'id_proof', title: '' })}><Upload size={14} />Upload document</button>
    {up && <Modal title="Upload document" onClose={() => setUp(null)} footer={<button className="btn primary" onClick={async () => {
      if (!up.file) return toast('Choose a file', 'bad'); const fd = new FormData(); fd.append('docType', up.docType); fd.append('title', up.title); if (up.expiresOn) fd.append('expiresOn', up.expiresOn); fd.append('file', up.file);
      if (await act(() => api(`/employees/${emp.id}/documents`, { form: fd }), self ? 'Uploaded – HR will verify it' : 'Uploaded', toast, reload)) setUp(null);
    }}>Upload</button>}><Form value={up} onChange={setUp} fields={[{ k: 'docType', label: 'Type', type: 'select', empty: false, options: DOCS }, { k: 'title', label: 'Title', req: true }, { k: 'expiresOn', label: 'Valid until (optional)', type: 'date' }]} />
      <input type="file" accept=".pdf,image/png,image/jpeg" onChange={(e) => setUp({ ...up, file: e.target.files?.[0] })} aria-label="File" />
      <p className="small muted">Upload a scan only – don’t type ID numbers anywhere in the system.</p></Modal>}
  </>);
}

