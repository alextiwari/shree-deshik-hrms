/** Smart reminder scheduling (Modules 19, 20). Computes reminder times from the employee's own shift,
 *  and skips them for approved leave, holidays, weekly offs, or when attendance is already marked.
 *  Delivery uses FCM / local notifications; the OS may delay or block — never promise guaranteed alarms. */
export interface ReminderRule {
  event_key: string; anchor: 'shift_start' | 'shift_end' | 'fixed_time'; offset_minutes: number; fixed_time?: string | null;
  repeat_count: number; repeat_every_minutes: number; skip_if_punched: boolean; skip_on_leave: boolean; is_active: boolean;
}
export interface DayContext {
  date: string; shift_start?: string | null; shift_end?: string | null; on_leave: boolean; is_holiday: boolean; is_weekly_off: boolean;
  punched_in: boolean; punched_out: boolean; tz_offset_minutes?: number;
}
export interface PlannedReminder { event_key: string; scheduled_for: Date; status: 'scheduled' | 'skipped'; skip_reason?: string }

function at(date: string, hhmm: string, offsetMin: number, tz: number): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const base = Date.parse(date + 'T00:00:00Z') + ((h * 60 + m + offsetMin - tz) * 60000);
  return new Date(base);
}

export function planReminders(rules: ReminderRule[], ctx: DayContext): PlannedReminder[] {
  const tz = ctx.tz_offset_minutes ?? 330; const out: PlannedReminder[] = [];
  for (const r of rules) {
    if (!r.is_active) continue;
    const anchorTime = r.anchor === 'shift_start' ? ctx.shift_start : r.anchor === 'shift_end' ? ctx.shift_end : r.fixed_time;
    if (!anchorTime) continue;
    let skip: string | undefined;
    if (r.skip_on_leave && ctx.on_leave) skip = 'approved_leave';
    else if (ctx.is_holiday) skip = 'holiday';
    else if (ctx.is_weekly_off) skip = 'weekly_off';
    else if (r.skip_if_punched && r.anchor === 'shift_start' && ctx.punched_in) skip = 'already_punched_in';
    else if (r.skip_if_punched && r.anchor === 'shift_end' && ctx.punched_out) skip = 'already_punched_out';
    else if (r.anchor === 'shift_end' && !ctx.punched_in) skip = 'not_on_duty';
    for (let i = 0; i <= r.repeat_count; i++) {
      out.push({ event_key: r.event_key, scheduled_for: at(ctx.date, anchorTime, r.offset_minutes + i * r.repeat_every_minutes, tz), status: skip ? 'skipped' : 'scheduled', skip_reason: skip });
    }
  }
  return out.sort((a, b) => a.scheduled_for.getTime() - b.scheduled_for.getTime());
}

/** Greeting slot for the attendance-success sound. */
export function greetingFor(d: Date, tz = 330): 'good_morning' | 'good_afternoon' | 'good_evening' {
  const m = (d.getUTCHours() * 60 + d.getUTCMinutes() + tz) % 1440;
  return m < 720 ? 'good_morning' : m < 1020 ? 'good_afternoon' : 'good_evening';
}

/** Resolve which clip plays: employee preference → department/designation assignment → company default. */
export function resolveClip(eventKey: string, pref: { clip_id: number | null; enabled: boolean } | undefined,
  assignments: { event_key: string; clip_id: number; scope: string; department_id?: number | null; designation_id?: number | null }[],
  emp: { department_id?: number | null; designation_id?: number | null }): { clip_id: number | null; muted: boolean; source: string } {
  if (pref && !pref.enabled) return { clip_id: null, muted: true, source: 'employee_muted' };
  if (pref?.clip_id) return { clip_id: pref.clip_id, muted: false, source: 'employee' };
  const a = assignments.filter(x => x.event_key === eventKey);
  const des = a.find(x => x.scope === 'designation' && x.designation_id === emp.designation_id);
  if (des) return { clip_id: des.clip_id, muted: false, source: 'designation' };
  const dep = a.find(x => x.scope === 'department' && x.department_id === emp.department_id);
  if (dep) return { clip_id: dep.clip_id, muted: false, source: 'department' };
  const co = a.find(x => x.scope === 'company');
  return { clip_id: co?.clip_id ?? null, muted: false, source: co ? 'company' : 'system_default' };
}
