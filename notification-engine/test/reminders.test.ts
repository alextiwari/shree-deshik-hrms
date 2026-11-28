import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planReminders, greetingFor, resolveClip, ReminderRule } from '../src';
const rules: ReminderRule[] = [
  { event_key: 'attendance_reminder', anchor: 'shift_start', offset_minutes: -10, repeat_count: 2, repeat_every_minutes: 5, skip_if_punched: true, skip_on_leave: true, is_active: true },
  { event_key: 'duty_ending', anchor: 'shift_end', offset_minutes: -15, repeat_count: 0, repeat_every_minutes: 5, skip_if_punched: true, skip_on_leave: true, is_active: true },
];
test('reminders use the employee shift (10:00 IST → 09:50 IST = 04:20Z)', () => {
  const p = planReminders(rules, { date: '2026-11-02', shift_start: '10:00', shift_end: '16:00', on_leave: false, is_holiday: false, is_weekly_off: false, punched_in: true, punched_out: false });
  assert.equal(p[0].scheduled_for.toISOString(), '2026-11-02T04:20:00.000Z');
  assert.equal(p[0].status, 'skipped'); assert.equal(p[0].skip_reason, 'already_punched_in');
  assert.equal(p.find(x => x.event_key === 'duty_ending')!.status, 'scheduled');
  assert.equal(p.length, 4);
});
test('approved leave suppresses reminders', () => {
  const p = planReminders(rules, { date: '2026-11-02', shift_start: '09:00', shift_end: '18:00', on_leave: true, is_holiday: false, is_weekly_off: false, punched_in: false, punched_out: false });
  assert.ok(p.every(x => x.status === 'skipped' && x.skip_reason === 'approved_leave'));
});
test('greeting slots', () => { assert.equal(greetingFor(new Date('2026-11-02T03:30:00Z')), 'good_morning'); assert.equal(greetingFor(new Date('2026-11-02T08:30:00Z')), 'good_afternoon'); });
test('clip resolution order', () => {
  const asg = [{ event_key: 'x', clip_id: 1, scope: 'company' }, { event_key: 'x', clip_id: 2, scope: 'department', department_id: 5 }];
  assert.equal(resolveClip('x', undefined, asg, { department_id: 5 }).clip_id, 2);
  assert.equal(resolveClip('x', { clip_id: 9, enabled: true }, asg, { department_id: 5 }).clip_id, 9);
  assert.equal(resolveClip('x', undefined, asg, { department_id: 1 }).clip_id, 1);
  assert.equal(resolveClip('x', { clip_id: null, enabled: false }, asg, {}).muted, true);
});
