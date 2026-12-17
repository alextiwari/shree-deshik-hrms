import { Controller, Get } from '@nestjs/common';
import { Db } from '../core/db';
import { AuthUser, User, can } from '../core/auth';
import { IST_TODAY, scheduleOf } from './crm-lib';

/**
 * "Aaj ka kaam" – one list per person of what needs doing today, built from the rights the person has.
 * Sales: follow-ups and site visits, instalments of own clients. Accounts: receipts to verify, cheques to deposit,
 * bounces, overdue instalments. HR: leave to approve, people on leave, missed punch-outs, papers ending soon.
 * Everyone with an employee profile: own tasks. Nothing here changes data.
 */
@Controller()
export class TodayController {
  constructor(private db: Db) {}
  @Get('me/today') async today(@User() u: AuthUser) {
    const any = (...p: string[]) => p.some(x => can(u, x));
    const out: Record<string, any> = { sections: [] as any[] };
    const add = (key: string, title: string, items: any[], extra: any = {}) => { out.sections.push({ key, title, count: extra.count ?? items.length, items: items.slice(0, 25), ...extra }); };

    if (u.employeeId) {
      const t = await this.db.q(`SELECT t.id, t.title, t.priority, t.due_date, t.status, p.name project FROM tasks t LEFT JOIN projects p ON p.id=t.project_id
        WHERE t.assigned_to=$1 AND t.status IN ('open','in_progress','reopened') AND (t.due_date IS NULL OR t.due_date <= ${IST_TODAY} + 1)
        ORDER BY t.due_date NULLS LAST, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END LIMIT 40`, [u.employeeId]);
      add('tasks', 'My tasks', t, { link: '/tasks/' });
    }
    if (can(u, 'tasks.manage')) {
      const r = await this.db.one(`SELECT count(*)::int n FROM tasks WHERE status IN ('open','in_progress','reopened') AND due_date < ${IST_TODAY}`);
      out.team_tasks_late = r.n;
    }

    // ---- sales
    if (any('crm.leads.own', 'crm.leads.all')) {
      const f = await this.db.q(`SELECT l.id, l.name, l.phone, l.status, l.score, l.next_followup_at, p.name project, (l.next_followup_at < (${IST_TODAY})::timestamp AT TIME ZONE 'Asia/Kolkata') late
        FROM crm_leads l LEFT JOIN projects p ON p.id=l.project_id
        WHERE l.owner_user_id=$1 AND l.status NOT IN ('booked','lost') AND l.next_followup_at < ((${IST_TODAY} + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
        ORDER BY l.next_followup_at LIMIT 60`, [u.userId]);
      add('followups', 'Follow-up calls', f, { link: '/crm/leads/?tab=today', late: f.filter((x: any) => x.late).length });
      const v = await this.db.q(`SELECT v.id, v.lead_id, l.name, l.phone, v.visit_at, p.name project FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id LEFT JOIN projects p ON p.id=v.project_id
        WHERE v.status='scheduled' AND (v.by_user=$1 OR l.owner_user_id=$1) AND (v.visit_at AT TIME ZONE 'Asia/Kolkata')::date <= ${IST_TODAY} ORDER BY v.visit_at LIMIT 30`, [u.userId]);
      add('visits', 'Site visits', v, { link: '/crm/visits/' });
      if (can(u, 'crm.leads.all')) {
        const r = await this.db.one(`SELECT count(*)::int n FROM crm_leads WHERE status NOT IN ('booked','lost') AND next_followup_at < now() - interval '1 day'`);
        out.team_followups_late = r.n;
        const nl = await this.db.one(`SELECT count(*)::int n FROM crm_leads WHERE owner_user_id IS NULL AND status NOT IN ('booked','lost')`);
        out.leads_unassigned = nl.n;
      }
    }
    // ---- instalments: own clients for sales people, everybody's for accounts
    const allDues = any('crm.receipts');
    if (allDues || any('crm.bookings', 'crm.leads.own', 'crm.leads.all')) {
      const bs = await this.db.q(`SELECT b.id, b.buyer_name, b.phone, x.label unit, p.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id
        WHERE b.status='active' ${allDues ? '' : 'AND b.owner_user_id=$1'} AND EXISTS (SELECT 1 FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.due_date <= ${IST_TODAY} + 3) ORDER BY b.id LIMIT 150`, allDues ? [] : [u.userId]);
      const items: any[] = []; const soon = new Date(Date.now() + 5.5 * 36e5 + 3 * 864e5).toISOString().slice(0, 10);
      for (const b of bs) { let bal = 0, late = 0, next: string | null = null, stage = '';
        for (const s of await scheduleOf(this.db.pool, b.id)) if (['due', 'overdue', 'part'].includes(s.state) || (s.state === 'upcoming' && s.due_date && s.due_date <= soon)) { bal += Number(s.balance ?? s.amount); late = Math.max(late, s.late_days ?? 0); if (!next) { next = s.due_date; stage = s.stage; } }
        if (bal > 0) items.push({ ...b, balance: bal, late_days: late, due_date: next, stage }); }
      items.sort((a, b) => b.late_days - a.late_days || b.balance - a.balance);
      add('dues', allDues ? 'Instalments due (all clients)' : 'Instalments due (my clients)', items, { link: '/crm/dues/', total: items.reduce((a, x) => a + x.balance, 0) });
    }
    if (can(u, 'crm.receipts')) {
      const v = await this.db.q(`SELECT r.id, r.receipt_no, r.amount::float, r.mode, r.paid_on, b.buyer_name, b.id booking_id FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id WHERE r.verified_at IS NULL ORDER BY r.paid_on LIMIT 40`);
      add('verify', 'Receipts to verify', v, { link: '/crm/cheques/', total: v.reduce((a: number, x: any) => a + x.amount, 0) });
      const c = await this.db.q(`SELECT q.id, q.kind, q.instrument_no, q.instrument_date, q.amount::float, q.status, b.buyer_name, b.id booking_id FROM crm_cheques q JOIN crm_bookings b ON b.id=q.booking_id
        WHERE q.status IN ('pdc','in_hand') AND (q.instrument_date IS NULL OR q.instrument_date <= ${IST_TODAY}) ORDER BY q.instrument_date NULLS FIRST LIMIT 40`);
      add('deposit', 'Cheques to deposit today', c, { link: '/crm/cheques/', total: c.reduce((a: number, x: any) => a + x.amount, 0) });
      const w = await this.db.q(`SELECT q.id, q.instrument_no, q.amount::float, q.status, q.deposited_on, b.buyer_name, b.id booking_id FROM crm_cheques q JOIN crm_bookings b ON b.id=q.booking_id
        WHERE q.status='deposited' AND q.deposited_on <= ${IST_TODAY} - 3 ORDER BY q.deposited_on LIMIT 30`);
      add('waiting', 'Deposited 3+ days, not cleared', w, { link: '/crm/cheques/' });
      const bb = await this.db.q(`SELECT q.id, q.instrument_no, q.amount::float, q.reason, q.bounced_on, b.buyer_name, b.phone, b.id booking_id FROM crm_cheques q JOIN crm_bookings b ON b.id=q.booking_id
        WHERE q.status IN ('bounced','failed') AND COALESCE(q.bounced_on, q.created_at::date) >= ${IST_TODAY} - 7 ORDER BY q.id DESC LIMIT 30`);
      add('bounced', 'Bounced / failed this week', bb, { link: '/crm/cheques/' });
    }

    // ---- HR
    if (any('leave.manage', 'leave.team')) {
      const r = await this.db.one(`SELECT count(*)::int n FROM leave_requests WHERE status='pending'`);
      out.leave_pending = r.n;
    }
    if (any('attendance.read', 'leave.manage', 'employees.read')) {
      const l = await this.db.q(`SELECT e.id, e.first_name || ' ' || COALESCE(e.last_name,'') name, lr.request_kind, lr.to_date FROM leave_requests lr JOIN employees e ON e.id=lr.employee_id
        WHERE lr.status='approved' AND ${IST_TODAY} BETWEEN lr.from_date AND lr.to_date ORDER BY name LIMIT 40`);
      add('on_leave', 'On leave today', l, { link: '/leave/team/' });
    }
    if (can(u, 'attendance.read')) {
      const m = await this.db.q(`SELECT a.id, e.id employee_id, e.first_name || ' ' || COALESCE(e.last_name,'') name, a.work_date FROM attendance a JOIN employees e ON e.id=a.employee_id
        WHERE a.punch_in_at IS NOT NULL AND a.punch_out_at IS NULL AND a.work_date < ${IST_TODAY} AND a.work_date >= ${IST_TODAY} - 7 ORDER BY a.work_date DESC LIMIT 40`);
      add('missed', 'Missed punch-out (last 7 days)', m, { link: '/attendance/missed/' });
    }
    if (any('hr.lifecycle', 'org.manage')) {
      const d = await this.db.q(`SELECT d.id, d.doc_type, d.expiry_date, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM employee_documents d JOIN employees e ON e.id=d.employee_id
        WHERE d.expiry_date BETWEEN ${IST_TODAY} - 30 AND ${IST_TODAY} + 30 ORDER BY d.expiry_date LIMIT 30`).catch(() => []);
      add('papers', 'Papers ending in 30 days', d, { link: '/expiring/' });
    }
    out.sections = out.sections.filter((s: any) => s.count > 0 || ['tasks', 'followups', 'dues', 'verify'].includes(s.key));
    return out;
  }
}
