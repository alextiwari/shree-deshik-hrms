'use client';
import { useEffect, useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { PageHead } from '@/components/ui';
import { apiBase, token } from '@/lib/api';

/** Opened from the petty cash sheet: ?f=<file id>,<file id> (BILL column) or the first 8 letters of each (link in the remarks). The server lets only Admin and Super Admin see them. */
function Bills() {
  const [items, setItems] = useState<{ url?: string; pdf?: boolean; error?: string }[] | null>(null);
  useEffect(() => {
    const f = (new URLSearchParams(window.location.search).get('f') ?? '').split(','); const urls: string[] = []; let alive = true;
    const find = async (): Promise<string[]> => {
      const full = f.filter(x => /^[0-9a-f-]{36}$/.test(x)).slice(0, 5); if (full.length) return full;
      const short = f.filter(x => /^[0-9a-f]{8}$/.test(x)).slice(0, 5); if (!short.length) return [];
      const r = await fetch(`${apiBase()}/ptks/bill/ids?f=${short.join(',')}`, { headers: { Authorization: `Bearer ${token() ?? ''}` } });
      if (r.status === 403) throw new Error('Only Admin and Super Admin can see this bill.'); if (!r.ok) throw new Error(); return (await r.json()).ids;
    };
    find().then(ids => Promise.all(ids.map(async id => {
      const r = await fetch(`${apiBase()}/files/${id}`, { headers: { Authorization: `Bearer ${token() ?? ''}` } });
      if (!r.ok) return { error: r.status === 403 ? 'Only Admin and Super Admin can see this bill.' : 'This bill could not be opened.' };
      const b = await r.blob(); const url = URL.createObjectURL(b); urls.push(url); return { url, pdf: b.type.includes('pdf') };
    }))).then(x => { if (alive) setItems(x); }).catch(e => { if (alive) setItems([{ error: String(e?.message ?? '').startsWith('Only') ? e.message : 'This bill could not be opened.' }]); });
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
