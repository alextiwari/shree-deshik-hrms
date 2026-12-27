'use client';
/** Top-bar search: project, unit, lead, customer / booking, document, employee (Ctrl+K). Results follow the person's rights. */
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as I from 'lucide-react';
import { useApp } from '@/lib/ctx';
import { get } from '@/lib/api';
import { BookingModal, LeadModal } from '@/components/Crm';

const ICON: Record<string, any> = { project: I.Building2, unit: I.Home, lead: I.UserPlus, booking: I.FileSignature, employee: I.User };
export function GlobalSearch() {
  const router = useRouter(); const [q, setQ] = useState(''); const [r, setR] = useState<any>(null); const [open, setOpen] = useState(false); const [sel, setSel] = useState(0);
  const [lead, setLead] = useState<number | null>(null); const [bk, setBk] = useState<number | null>(null); const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus(); setOpen(true); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  useEffect(() => { if (q.trim().length < 2) { setR(null); return; } const t = setTimeout(() => get(`/search?q=${encodeURIComponent(q.trim())}`).then(x => { setR(x); setSel(0); }).catch(() => setR({ groups: [] })), 220); return () => clearTimeout(t); }, [q]);
  const { can } = useApp(); const items: any[] = (r?.groups ?? []).flatMap((g: any) => g.items.map((i: any) => ({ ...i, group: g.label })));
  const go = (i: any) => { setOpen(false);
    if (i.kind === 'lead') setLead(i.id); else if (i.kind === 'booking') setBk(i.id);
    else if (i.kind === 'project' || i.kind === 'unit') { const id = i.project_id ?? i.id; router.push(can('crm.inventory', 'crm.leads.all', 'org.manage', 'construction.view', 'crm.bookings') ? `/projects-hub/view/?id=${id}${i.kind === 'unit' ? '&tab=live' : ''}` : `/crm/inventory/?project=${id}`); }
    else if (i.kind === 'employee') router.push(`/employees/?q=${encodeURIComponent(i.title)}`); };
  return <div className="search gsearch" style={{ position: 'relative' }}>
    <I.Search size={15} />
    <input ref={ref} value={q} placeholder="Search project, unit, customer, booking, document…" onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)} onChange={e => { setQ(e.target.value); setOpen(true); }}
      onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, items.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(sel - 1, 0)); } else if (e.key === 'Enter' && items[sel]) go(items[sel]); else if (e.key === 'Escape') setOpen(false); }} />
    <kbd className="small muted" style={{ border: '1px solid var(--c-border)', borderRadius: 5, padding: '0 5px' }}>Ctrl K</kbd>
    {open && q.trim().length >= 2 && <div className="gsearch-pop">
      {!r ? <div className="empty small">Searching…</div> : !items.length ? <div className="empty small">Nothing found for “{q}”.</div> :
        (r.groups as any[]).map(g => <div key={g.key}><div className="gsearch-h">{g.label}</div>{g.items.map((i: any) => { const n = items.findIndex(x => x === items.find(y => y.kind === i.kind && y.id === i.id && y.title === i.title)); const Ic = ICON[i.kind] ?? I.Dot;
          return <div key={`${i.kind}-${i.id}-${i.doc_id ?? ''}`} className={`gsearch-i${n === sel ? ' on' : ''}`} onMouseDown={() => go(i)}><Ic size={15} /><div><b>{i.title}</b><div className="small muted">{i.sub}</div></div></div>; })}</div>)}
    </div>}
    {lead && <LeadModal id={lead} onClose={() => setLead(null)} />}
    {bk && <BookingModal id={bk} onClose={() => setBk(null)} />}
  </div>;
}
