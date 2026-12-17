'use client';
// Public 3D for clients (link from "Client 3D link"): live status only – no names, no prices, no login.
import { useEffect, useState } from 'react';
import { Live3D } from '@/components/Live3D';
import { apiBase } from '@/lib/api';

export default function Page() {
  const [d, setD] = useState<any>(null); const [err, setErr] = useState(''); const [u, setU] = useState<any>(null); const [f, setF] = useState('');
  useEffect(() => { const t = new URLSearchParams(location.search).get('t') ?? '';
    fetch(`${apiBase()}/public/3d/${encodeURIComponent(t)}`).then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j?.message ?? 'Link not found'); setD(j); }).catch(e => setErr(e.message)); }, []);
  const n = (s: string) => (d?.units ?? []).filter((x: any) => x.status === s).length;
  return <div className="p3d">
    <header><img src="/sdi-mark.png" alt="" /><div><b>{d?.project?.name ?? 'Shree Deshik Infra'}</b><small>{d?.project?.location ?? 'Your Future, Our Foundation'}</small></div></header>
    {err ? <div className="p3d-err">{err}</div> : !d ? <div className="p3d-err">Loading…</div> : <>
      <div className="p3d-chips">{[['', 'All', d.units.length], ['available', 'Available', n('available')], ['hold', 'On hold', n('hold')], ['booked', 'Booked', n('booked')]].map(([k, l, c]) =>
        <button key={String(k)} className={f === k ? 'on' : ''} onClick={() => setF(String(k))}>{l} <b>{c}</b></button>)}</div>
      <Live3D units={d.units} plan={d.plan} filter={f} onPick={setU} height={typeof window !== 'undefined' && window.innerWidth < 600 ? 460 : 600} />
      {u && <div className="p3d-unit"><b>{u.label}</b>{u.block ? ` · ${u.block}` : ''}{u.floor != null ? ` · Floor ${u.floor === 0 ? 'G' : u.floor}` : ''}{u.config ? ` · ${u.config}` : ''}{u.area_sqft ? ` · ${u.area_sqft} sq ft` : ''}
        <span className={`p3d-st ${u.status}`}>{u.status === 'available' ? 'Available' : u.status === 'hold' ? 'On hold' : 'Booked'}</span>
        {u.status === 'available' && <a href={`https://wa.me/?text=${encodeURIComponent(`I am interested in ${d.project.name} – unit ${u.label}${u.config ? ` (${u.config})` : ''}.`)}`} target="_blank" rel="noreferrer">Ask on WhatsApp</a>}</div>}
      <p className="p3d-note">Status is live. Drawing is for understanding only, not to scale.</p></>}
  </div>;
}
