'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import * as I from 'lucide-react';
import { Badge, Modal, Person, Selfie, MapLink } from '@/components/ui';
import { fmtTime, hm } from '@/lib/api';

export type DrillKey = 'total' | 'present' | 'absent' | 'on_leave' | 'late' | 'working' | 'off' | 'half_day' | 'not_punched_out';

const TITLES: Record<DrillKey, string> = {
  total: 'All employees', present: 'Present today', absent: 'Absent today', on_leave: 'On leave today', late: 'Late arrivals today',
  working: 'Currently working', off: 'Weekly off / holiday', half_day: 'Half-day today', not_punched_out: 'Shift over – not punched out',
};

/** Pick the employees behind a dashboard number, from the same daily register the dashboard counts. */
export function filterDaily(rows: any[], k: DrillKey) {
  const now = new Date();
  const shiftOver = (r: any) => { if (!r.shift_end) return false; const [h, m] = String(r.shift_end).split(':').map(Number); const t = new Date(now); t.setHours(h, m, 0, 0); return now > t; };
  switch (k) {
    case 'total': return rows;
    case 'present': return rows.filter(r => r.punch_in_at && !['on_leave', 'holiday', 'weekly_off'].includes(r.status));
    case 'absent': return rows.filter(r => !r.punch_in_at && !['on_leave', 'holiday', 'weekly_off', 'upcoming'].includes(r.status));
    case 'on_leave': return rows.filter(r => r.status === 'on_leave');
    case 'late': return rows.filter(r => r.late_minutes > 0 && !r.late_waived);
    case 'working': return rows.filter(r => r.currently_working);
    case 'off': return rows.filter(r => ['holiday', 'weekly_off'].includes(r.status));
    case 'half_day': return rows.filter(r => r.status === 'half_day');
    case 'not_punched_out': return rows.filter(r => r.currently_working && shiftOver(r));
  }
}

export function DrillDown({ k, rows, onClose }: { k: DrillKey; rows: any[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => filterDaily(rows, k).filter(r => !q || `${r.name} ${r.employee_code} ${r.department ?? ''} ${r.site ?? ''} ${r.phone ?? ''}`.toLowerCase().includes(q.toLowerCase())), [rows, k, q]);
  return <Modal size="xl" title={<>{TITLES[k]} <span className="muted" style={{ fontWeight: 500 }}>· {list.length}</span></>} onClose={onClose}
    footer={<><Link className="btn" href="/attendance/"><I.CalendarDays size={15} />Open full attendance register</Link><button className="btn primary" onClick={onClose}>Close</button></>}>
    <input placeholder="Search name, ID, department, site, phone…" value={q} onChange={e => setQ(e.target.value)} style={{ width: '100%', marginBottom: 10 }} />
    {list.length === 0 ? <div className="empty">Nobody in this list right now.</div> :
      <div className="drill-list">{list.map(r => <div key={r.id} className="drill-row">
        <Person name={r.name} photo={r.photo_file_id} sub={<>{r.employee_code}{r.designation ? ` · ${r.designation}` : ''}{r.department ? ` · ${r.department}` : ''}</>} />
        <div className="small"><div className="muted">Site</div><b>{r.in_site_name ?? r.site ?? '—'}</b>{r.phone && <div><a href={`tel:${r.phone}`}>{r.phone}</a></div>}</div>
        <div className="small"><div className="muted">In</div><div className="row" style={{ gap: 6 }}><Selfie id={r.in_selfie_file_id} label="Punch-in selfie" /><div><b>{fmtTime(r.punch_in_at)}</b>{r.late_minutes > 0 && <div style={{ color: 'var(--c-warning)' }}>late {r.late_minutes}m</div>}<MapLink lat={r.in_lat} lng={r.in_lng} acc={r.in_accuracy_m} /></div></div></div>
        <div className="small"><div className="muted">Out</div><div className="row" style={{ gap: 6 }}><Selfie id={r.out_selfie_file_id} label="Punch-out selfie" /><div><b>{r.currently_working ? 'working' : fmtTime(r.punch_out_at)}</b>{r.worked_minutes ? <div className="muted">{hm(r.worked_minutes)} worked</div> : null}{r.session_count > 1 && <div className="muted">{r.session_count} sessions</div>}</div></div></div>
        <div style={{ textAlign: 'right' }}>{r.currently_working ? <Badge s="in_progress">working</Badge> : <Badge s={r.status} />}
          {r.in_within_geofence === false && <div><Badge c="b-red">outside site{r.in_distance_m ? ` · ${r.in_distance_m > 999 ? (r.in_distance_m / 1000).toFixed(1) + ' km' : r.in_distance_m + ' m'}` : ''}</Badge></div>}
          {r.declaration && <div className="small" style={{ maxWidth: 220, marginTop: 4 }} title={r.declaration.reason ?? ''}>{r.declaration.action === 'still_working' ? '⏳ still working' : `📝 ${r.declaration.reason ?? r.declaration.action}`}</div>}</div>
      </div>)}</div>}
  </Modal>;
}
