'use client';
import { hm } from '@/lib/api';
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function AttendanceCalendar({ data }: { data: any }) {
  if (!data) return <div className="empty">Loading…</div>;
  const first = new Date(data.days[0].date + 'T00:00:00Z').getUTCDay();
  const s = data.summary;
  return <div>
    <div className="row wrap mb" style={{ gap: 6 }}>
      {[['present', s.present, 'b-green'], ['short hours', s.short_hours, 'b-amber'], ['half day', s.half_day, 'b-amber'], ['absent', s.absent, 'b-red'], ['on leave', s.on_leave, 'b-blue'], ['missed punch', s.missed_punch, 'b-red'], ['late', s.late, 'b-orange'], ['holiday / off', s.holiday + s.weekly_off, '']].map(([l, v, c]) => <span key={l as string} className={`badge ${c}`}>{l}: {v}</span>)}
      <span className="badge plain">OT {hm(s.overtime_minutes)}</span>
      <span className="muted small right">{data.policy ? `${data.policy.name} v${data.policy.version}` : 'No attendance policy'} · required {hm(data.required_daily_minutes)}/day</span>
    </div>
    <div className="cal">{DOW.map(d => <div key={d} className="dh">{d}</div>)}{Array.from({ length: first }).map((_, i) => <div key={'e' + i} />)}
      {data.days.map((d: any) => <div key={d.date} className={`d st-${d.status}`} title={d.notes?.join('\n')}>
        <div className="row between"><b>{Number(d.date.slice(8))}</b>{d.late_minutes > 0 && !d.late_waived && <span style={{ color: 'var(--c-warning)', fontWeight: 700 }}>L</span>}</div>
        <div style={{ textTransform: 'capitalize', fontWeight: 600, marginTop: 2 }}>{d.status.replace(/_/g, ' ')}{d.leave && d.status !== 'on_leave' ? ' + leave' : ''}</div>
        {d.worked_minutes > 0 && <div className="muted">{hm(d.worked_minutes)}</div>}{d.overtime_minutes > 0 && <div style={{ color: 'var(--c-success)' }}>OT {hm(d.overtime_minutes)}</div>}
      </div>)}</div>
  </div>;
}
