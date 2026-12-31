'use client';
import { useEffect, useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { PageHead } from '@/components/ui';
import { apiBase, token } from '@/lib/api';

/** Opened from the BILL column of the petty cash sheet: ?f=<file id>,<file id>. The server lets only Admin and Super Admin see them. */
function Bills() {
  const [items, setItems] = useState<{ url?: string; pdf?: boolean; error?: string }[] | null>(null);
  useEffect(() => {
    const ids = (new URLSearchParams(window.location.search).get('f') ?? '').split(',').filter(x => /^[0-9a-f-]{36}$/.test(x)).slice(0, 5); const urls: string[] = []; let alive = true;
    Promise.all(ids.map(async id => {
      const r = await fetch(`${apiBase()}/files/${id}`, { headers: { Authorization: `Bearer ${token() ?? ''}` } });
      if (!r.ok) return { error: r.status === 403 ? 'Only Admin and Super Admin can see this bill.' : 'This bill could not be opened.' };
      const b = await r.blob(); const url = URL.createObjectURL(b); urls.push(url); return { url, pdf: b.type.includes('pdf') };
    })).then(x => { if (alive) setItems(x); }).catch(() => { if (alive) setItems([{ error: 'This bill could not be opened.' }]); });
    return () => { alive = false; urls.forEach(u => URL.revokeObjectURL(u)); };
  }, []);
  return <>
    <PageHead title="Petty cash bill" sub="PTKS" />
    {items === null ? <div className="empty">Loading…</div> : !items.length ? <div className="empty">No bill</div> :
      items.map((x, i) => <div key={i} className="card" style={{ marginBottom: 14, textAlign: 'center' }}>
        {x.error ? <div className="empty">{x.error}</div> : x.pdf ? <iframe src={x.url} title={`Bill ${i + 1}`} style={{ width: '100%', height: '80vh', border: 0 }} /> : <a href={x.url} target="_blank" rel="noreferrer"><img src={x.url} alt={`Bill ${i + 1}`} style={{ maxWidth: '100%', maxHeight: '85vh' }} /></a>}
      </div>)}
  </>;
}
export default function Page() { return <AdminPage><Bills /></AdminPage>; }
