'use client';
import React from 'react';
import { Badge } from './ui';
const MAP: Record<string, [string, string]> = {
  pending: ['Pending', 'warn'], in_review: ['In review', 'warn'], approved: ['Approved', 'ok'], rejected: ['Rejected', 'bad'], cancelled: ['Cancelled', 'muted'],
  draft: ['Draft', 'muted'], pending_approval: ['Pending approval', 'warn'], calculated: ['Calculated', 'info'], locked: ['Locked', 'ok'],
  present: ['Present', 'ok'], late: ['Late', 'warn'], half_day: ['Half day', 'warn'], short_hours: ['Short hours', 'bad'], absent: ['Absent', 'bad'], leave: ['Leave', 'info'],
  unpaid_leave: ['Unpaid leave', 'bad'], holiday: ['Holiday', 'muted'], weekly_off: ['Weekly off', 'muted'], holiday_duty: ['Holiday duty', 'info'], working: ['Working', 'ok'],
  not_marked: ['Not marked', 'muted'], missed_punch: ['Missed punch', 'warn'], leave_pending: ['Leave pending', 'warn'], correction_pending: ['Correction pending', 'warn'],
  upcoming: ['Upcoming', 'muted'], not_joined: ['Not joined', 'muted'], wfh: ['Work from home', 'info'], within_window: ['Within window', 'ok'], exceeded: ['Exceeded', 'bad'], not_used: ['Not used', 'muted'],
  in_stock: ['In stock', 'ok'], assigned: ['Assigned', 'info'], in_repair: ['In repair', 'warn'], retired: ['Retired', 'muted'], lost: ['Lost', 'bad'],
  active: ['Active', 'ok'], paused: ['Paused', 'warn'], discontinued: ['Discontinued', 'muted'], closed: ['Closed', 'muted'],
  submitted: ['Submitted', 'warn'], under_review: ['Under review', 'warn'], info_requested: ['Info requested', 'warn'], payment_processing: ['Payment processing', 'info'], paid: ['Paid', 'ok'],
  open: ['Open', 'info'], in_progress: ['In progress', 'info'], completed: ['Completed', 'ok'], reopened: ['Reopened', 'bad'], shared: ['Shared', 'info'], acknowledged: ['Acknowledged', 'ok'],
  clearance: ['Clearance', 'warn'], settlement: ['Settlement', 'warn'], withdrawn: ['Withdrawn', 'muted'], on_hold: ['On hold', 'warn'],
  applied: ['Applied', 'muted'], screening: ['Screening', 'info'], interview: ['Interview', 'info'], offered: ['Offered', 'warn'], hired: ['Hired', 'ok'],
  cleared: ['Cleared', 'ok'], waived: ['Waived', 'muted'], proposed: ['Proposed', 'warn'], settled: ['Settled', 'ok'], none: ['—', 'muted'],
  nominated: ['Nominated', 'muted'], attended: ['Attended', 'info'], absent_training: ['Absent', 'bad'],
  Active: ['Active', 'ok'], Inactive: ['Inactive', 'muted'], Exited: ['Exited', 'muted'], 'Notice period': ['Notice period', 'warn'],
};
export const statusLabel = (s: string) => (MAP[s] || [s])[0];
export function Status({ s, emergency }: { s: string; emergency?: boolean }) {
  const [l, t] = MAP[s] || [s, 'muted'];
  return <>{emergency && <Badge tone="bad">EMERGENCY</Badge>}<Badge tone={t}>{l}</Badge></>;
}
